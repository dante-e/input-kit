# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["scikit-learn==1.7.2", "numpy", "scipy"]
# ///
"""Step 2: train & distill quantized leaf-wise HistGBDT (weights.ts) + Two-Stage ContextNet (nn-weights.ts).

Pipeline:
1. Offline high-capacity teacher ensemble (Wide ContextNet 16384x16 + 2^18 hashed n-gram LR +
   deep HistGradientBoosting on 38 features) with strict source-grouped K-fold OOF stacking.
2. FAST-DAD context-value transfer augmentation (~30,000 recombined pairs scored by the full
   teacher ensemble) to densely supervise the gray-area decision boundary.
3. Distill into compact browser students:
   - Regularized leaf-wise HistGradientBoostingClassifier (100 trees, max 15 leaves, l2=5.0)
     via soft cross-entropy distillation, exported directly to flat int8/u16 typed arrays.
   - 4096x4 int8 ContextNet MLP (50 -> 32 -> 16 -> 1) via soft-target BCE (T=1).
4. Fit calibrated logit-space blending weights on OOF + held-out validation rows.
"""
import base64
import csv
import json
import os
import struct
from pathlib import Path

import numpy as np
from scipy.sparse import csr_matrix, hstack
from sklearn.ensemble import GradientBoostingClassifier, HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, log_loss

HERE = Path(__file__).parent
WEIGHTS = HERE.parent / "src/core/detection/ml/weights.ts"
NN_WEIGHTS = HERE.parent / "src/core/detection/ml/nn-weights.ts"
PARITY = HERE.parent / "tests/fixtures/ml-parity.json"

NUM_BUCKETS = int(os.environ.get("BUCKETS", 8192))
BUCKET_MASK = NUM_BUCKETS - 1
EMB_DIM = int(os.environ.get("EMB", 8))
# Each seed trains the networks again, to measure how much results vary by luck. The first seed is written to the
# app, and the others to ml/out/seed-N. Only the final network differs between seeds of one run.
SEEDS = [int(n) for n in os.environ.get("SEEDS", "0").split(",")]
SEED = SEEDS[0]
H1 = int(os.environ.get("H1", 48))
H2 = int(os.environ.get("H2", 24))

WIDE_BUCKETS = 16384
WIDE_MASK = WIDE_BUCKETS - 1
WIDE_EMB = 16
WIDE_H1 = 64
WIDE_H2 = 32

TEACHER_BUCKETS = 1 << 18
TEACHER_MASK = TEACHER_BUCKETS - 1

GATE_PROB_THRESHOLD = 0.03
GATE_LOGIT_THRESHOLD = float(np.log(GATE_PROB_THRESHOLD / (1.0 - GATE_PROB_THRESHOLD)))

# Context/key feature indices preserved from context donor during FAST-DAD transfer augmentation
CTX_FEAT_IDXS = [5, 6, 7, 9, 10, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 37]


def sigmoid(x):
    return 1.0 / (1.0 + np.exp(-np.clip(x, -30.0, 30.0)))


def logit(p):
    pc = np.clip(p, 1e-6, 1.0 - 1e-6)
    return np.log(pc / (1.0 - pc))


def fnv_prefix(prefix: str, seed: int) -> int:
    h = seed & 0xFFFFFFFF
    for ch in prefix:
        h ^= ord(ch)
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def fnv_step(h: int, code: int) -> int:
    h ^= code
    return (h * 16777619) & 0xFFFFFFFF


def is_context_word_char(c: int) -> bool:
    if c < 128:
        return (48 <= c <= 57) or (65 <= c <= 90) or (97 <= c <= 122)
    if 0x2000 <= c <= 0x206F:
        return False
    if 0x3000 <= c <= 0x303F:
        return False
    if 0xFE30 <= c <= 0xFE6F:
        return False
    if 0xFF00 <= c <= 0xFF0F:
        return False
    return c >= 0xC0


def to_lower_ascii(c: int) -> int:
    return c + 32 if 65 <= c <= 90 else c


def collapse_digit_ascii(c: int) -> int:
    if 48 <= c <= 57:
        return 35
    return c + 32 if 65 <= c <= 90 else c


def fnv_slice_lower(h: int, text: str, start: int, end: int) -> int:
    for i in range(start, end):
        h = fnv_step(h, to_lower_ascii(ord(text[i])))
    return h


def fnv_slice_raw(h: int, text: str, start: int, end: int) -> int:
    for i in range(start, end):
        h = fnv_step(h, ord(text[i]))
    return h


H_L1 = fnv_prefix("L1:", 101)
H_L1S = fnv_prefix("L1S:", 101)
H_L1G = fnv_prefix("L1G:", 101)
H_L2 = fnv_prefix("L2:", 101)
H_L21 = fnv_prefix("L21:", 101)
H_L3 = fnv_prefix("L3:", 101)
H_LD = fnv_prefix("LD:", 101)
H_LC = fnv_prefix("LC:", 101)

H_V = fnv_prefix("V:", 202)
H_VS = fnv_prefix("VS:", 202)
H_VL = fnv_prefix("VL:", 202)
H_V3 = fnv_prefix("V3:", 202)
H_V4 = fnv_prefix("V4:", 202)

H_R1 = fnv_prefix("R1:", 303)
H_R2 = fnv_prefix("R2:", 303)
H_R12 = fnv_prefix("R12:", 303)
H_RD = fnv_prefix("RD:", 303)
H_RC = fnv_prefix("RC:", 303)


def gate_hashes(l_ctx: str, val: str, r_ctx: str, mask: int = BUCKET_MASK):
    """Exact 6-hash fast gate feature set matching scoreContextGateSlice in TypeScript."""
    hs = []
    pos = len(l_ctx) - 1
    while pos >= 0 and not is_context_word_char(ord(l_ctx[pos])):
        pos -= 1
    if pos >= 0:
        we = pos + 1
        while pos >= 0 and is_context_word_char(ord(l_ctx[pos])):
            pos -= 1
        hs.append(fnv_slice_lower(H_L1, l_ctx, pos + 1, we) & mask)

    ds = len(l_ctx)
    while ds > 0 and not is_context_word_char(ord(l_ctx[ds - 1])):
        ds -= 1
    if ds < len(l_ctx):
        s = len(l_ctx) - 6 if len(l_ctx) - ds > 6 else ds
        hs.append(fnv_slice_raw(H_LD, l_ctx, s, len(l_ctx)) & mask)

    if len(val) <= 24:
        hs.append(fnv_slice_lower(H_V, val, 0, len(val)) & mask)

    h_sh = H_VS
    prev = 0
    for i in range(min(len(val), 24)):
        c = ord(val[i])
        if 65 <= c <= 90:
            t = 65
        elif 97 <= c <= 122:
            t = 97
        elif 48 <= c <= 57:
            t = 100
        elif c >= 128:
            t = 117
        else:
            t = c
        if t != prev or t not in (65, 97, 100, 117):
            h_sh = fnv_step(h_sh, t)
            prev = t
    hs.append(h_sh & mask)

    rp = 0
    while rp < len(r_ctx) and not is_context_word_char(ord(r_ctx[rp])):
        rp += 1
    if rp < len(r_ctx):
        ws = rp
        while rp < len(r_ctx) and is_context_word_char(ord(r_ctx[rp])):
            rp += 1
        hs.append(fnv_slice_lower(H_R1, r_ctx, ws, rp) & mask)

    de = 0
    while de < len(r_ctx) and not is_context_word_char(ord(r_ctx[de])):
        de += 1
    if de > 0:
        e = 6 if de > 6 else de
        hs.append(fnv_slice_raw(H_RD, r_ctx, 0, e) & mask)

    return hs


def hash_left_raw(l_ctx: str):
    out = []
    n = len(l_ctx)
    words = []
    pos = n - 1
    for _ in range(3):
        while pos >= 0 and not is_context_word_char(ord(l_ctx[pos])):
            pos -= 1
        if pos < 0:
            break
        we = pos + 1
        while pos >= 0 and is_context_word_char(ord(l_ctx[pos])):
            pos -= 1
        words.append((pos + 1, we))

    if len(words) >= 1:
        w1s, w1e = words[0]
        out.append(fnv_slice_lower(H_L1, l_ctx, w1s, w1e))
        seg = w1s
        for i in range(w1s + 1, w1e + 1):
            split = i == w1e or (
                ((97 <= ord(l_ctx[i - 1]) <= 122) or (48 <= ord(l_ctx[i - 1]) <= 57))
                and (65 <= ord(l_ctx[i]) <= 90)
            )
            if split:
                if i - seg >= 2 and len(out) < 120:
                    out.append(fnv_slice_lower(H_L1S, l_ctx, seg, i))
                seg = i
        for i in range(w1s, w1e - 3):
            if len(out) >= 120:
                break
            out.append(fnv_slice_lower(H_L1G, l_ctx, i, i + 4))
    if len(words) >= 2:
        w2s, w2e = words[1]
        w1s, w1e = words[0]
        out.append(fnv_slice_lower(H_L2, l_ctx, w2s, w2e))
        h = fnv_slice_lower(H_L21, l_ctx, w2s, w2e)
        h = fnv_step(h, 95)
        h = fnv_slice_lower(h, l_ctx, w1s, w1e)
        out.append(h)
    if len(words) >= 3:
        w3s, w3e = words[2]
        out.append(fnv_slice_lower(H_L3, l_ctx, w3s, w3e))

    d_start = n
    while d_start > 0 and not is_context_word_char(ord(l_ctx[d_start - 1])):
        d_start -= 1
    if d_start < n:
        ds = n - 6 if n - d_start > 6 else d_start
        out.append(fnv_slice_raw(H_LD, l_ctx, ds, n))

    t_start = n - 14 if n > 14 else 0
    for i in range(t_start, n - 2):
        if len(out) >= 126:
            break
        h = H_LC
        h = fnv_step(h, collapse_digit_ascii(ord(l_ctx[i])))
        h = fnv_step(h, collapse_digit_ascii(ord(l_ctx[i + 1])))
        h = fnv_step(h, collapse_digit_ascii(ord(l_ctx[i + 2])))
        out.append(h)
    return np.array(out, dtype=np.uint32)


def hash_value_raw(val: str):
    out = []
    n = len(val)
    if n <= 24:
        out.append(fnv_slice_lower(H_V, val, 0, n))

    shape = []
    prev = 0
    for i in range(min(n, 32)):
        c = ord(val[i])
        if 65 <= c <= 90:
            t = 65
        elif 97 <= c <= 122:
            t = 97
        elif 48 <= c <= 57:
            t = 100
        elif c >= 128:
            t = 117
        else:
            t = c
        if t != prev or t not in (65, 97, 100, 117):
            shape.append(t)
            prev = t

    h = H_VS
    for code in shape:
        h = fnv_step(h, code)
    out.append(h)

    l_bucket = 6 if n >= 24 else (n >> 2)
    h = H_VL
    for code in shape[:6]:
        h = fnv_step(h, code)
    h = fnv_step(h, 95)
    h = fnv_step(h, 48 + l_bucket)
    out.append(h)

    pad = [94] + [to_lower_ascii(ord(val[i])) for i in range(min(n, 24))] + [36]
    p_len = len(pad)
    for i in range(p_len - 2):
        if len(out) >= 120:
            break
        h = fnv_step(fnv_step(fnv_step(H_V3, pad[i]), pad[i + 1]), pad[i + 2])
        out.append(h)
    for i in range(p_len - 3):
        if len(out) >= 126:
            break
        h = fnv_step(fnv_step(fnv_step(fnv_step(H_V4, pad[i]), pad[i + 1]), pad[i + 2]), pad[i + 3])
        out.append(h)
    return np.array(out, dtype=np.uint32)


def hash_right_raw(r_ctx: str):
    out = []
    n = len(r_ctx)
    words = []
    pos = 0
    for _ in range(2):
        while pos < n and not is_context_word_char(ord(r_ctx[pos])):
            pos += 1
        if pos >= n:
            break
        ws = pos
        while pos < n and is_context_word_char(ord(r_ctx[pos])):
            pos += 1
        words.append((ws, pos))

    if len(words) >= 1:
        r1s, r1e = words[0]
        out.append(fnv_slice_lower(H_R1, r_ctx, r1s, r1e))
    if len(words) >= 2:
        r1s, r1e = words[0]
        r2s, r2e = words[1]
        out.append(fnv_slice_lower(H_R2, r_ctx, r2s, r2e))
        h = fnv_slice_lower(H_R12, r_ctx, r1s, r1e)
        h = fnv_step(h, 95)
        h = fnv_slice_lower(h, r_ctx, r2s, r2e)
        out.append(h)

    d_end = 0
    while d_end < n and not is_context_word_char(ord(r_ctx[d_end])):
        d_end += 1
    if d_end > 0:
        de = 6 if d_end > 6 else d_end
        out.append(fnv_slice_raw(H_RD, r_ctx, 0, de))

    h_end = n if n < 14 else 14
    for i in range(h_end - 2):
        if len(out) >= 126:
            break
        h = H_RC
        h = fnv_step(h, collapse_digit_ascii(ord(r_ctx[i])))
        h = fnv_step(h, collapse_digit_ascii(ord(r_ctx[i + 1])))
        h = fnv_step(h, collapse_digit_ascii(ord(r_ctx[i + 2])))
        out.append(h)
    return np.array(out, dtype=np.uint32)


def build_teacher_sparse(L_raw, V_raw, R_raw, Fn_arr):
    """Build 2^18-bucket sparse n-gram + scaled dense matrix for the LR teacher."""
    indptr = [0]
    indices = []
    data = []
    for l_h, v_h, r_h in zip(L_raw, V_raw, R_raw):
        if len(l_h):
            w = float(1.0 / np.sqrt(len(l_h)))
            for h in (l_h & TEACHER_MASK).tolist():
                indices.append(h)
                data.append(w)
        if len(v_h):
            w = float(1.0 / np.sqrt(len(v_h)))
            for h in (v_h & TEACHER_MASK).tolist():
                indices.append(h)
                data.append(w)
        if len(r_h):
            w = float(1.0 / np.sqrt(len(r_h)))
            for h in (r_h & TEACHER_MASK).tolist():
                indices.append(h)
                data.append(w)
        indptr.append(len(indices))
    X_sp = csr_matrix((data, indices, indptr), shape=(len(L_raw), TEACHER_BUCKETS), dtype=np.float32)
    return hstack([X_sp, csr_matrix(Fn_arr * np.float32(0.25))]).tocsr()


def bags_to_csr(bag_list, n_buckets):
    """One row of hashed buckets per bag. Values are filled in per batch."""
    indptr = np.concatenate([[0], np.cumsum([len(b) for b in bag_list])])
    indices = np.concatenate(bag_list) if len(bag_list) else np.zeros(0, dtype=np.int32)
    return csr_matrix((np.ones(len(indices), dtype=np.float32), indices, indptr), shape=(len(bag_list), n_buckets))


def batch_bags(bags, idxs, rng=None, drop=0.0):
    """Take a minibatch, drop some buckets, and scale each row by 1/sqrt(buckets left)."""
    m = bags[idxs]
    keep = rng.random(len(m.indices)) >= drop if drop > 0.0 and rng is not None else np.ones(len(m.indices), dtype=bool)
    left = np.concatenate([[0], np.cumsum(keep)])[m.indptr]
    counts = np.diff(left)
    data = np.repeat(1.0 / np.sqrt(np.maximum(counts, 1)), counts).astype(np.float32)
    return csr_matrix((data, m.indices[keep], left), shape=m.shape)


def load_csv(name):
    with open(HERE / "out" / name) as f:
        names, *rows = csv.reader(f)
    data = np.array(rows, dtype=float)
    return names[:-2], data[:, :-2], data[:, -2].astype(int), data[:, -1]


def quant_i8(arr: np.ndarray):
    scale = float(np.max(np.abs(arr))) / 127.0 if np.any(arr) else 1.0
    q = np.clip(np.round(arr / scale), -127, 127).astype(np.int8)
    return q, scale


def recall_at_precision(y_true, scores, min_prec=0.90):
    order = np.argsort(-scores)
    yy = y_true[order]
    tp = np.cumsum(yy)
    prec = tp / np.arange(1, len(yy) + 1)
    rec = tp / max(yy.sum(), 1)
    valid = rec[prec >= min_prec]
    return float(valid.max()) if len(valid) else 0.0


def train_context_net(
    L_list, V_list, R_list, Fn_mat, Y_targets, W_vec,
    n_buckets=NUM_BUCKETS, emb_dim=EMB_DIM, h1=H1, h2=H2,
    seed=0, epochs=14, base_lr=6e-3, wd=1e-3, dropout=0.22, emb_drop=0.12,
):
    in_dim = 3 * emb_dim + Fn_mat.shape[1]
    rng = np.random.default_rng(seed)
    p = {
        "E": rng.normal(0, 0.05, (n_buckets, emb_dim)).astype(np.float32),
        "W1": rng.normal(0, np.sqrt(2.0 / in_dim), (in_dim, h1)).astype(np.float32),
        "b1": np.zeros(h1, dtype=np.float32),
        "W2": rng.normal(0, np.sqrt(2.0 / h1), (h1, h2)).astype(np.float32),
        "b2": np.zeros(h2, dtype=np.float32),
        "W3": rng.normal(0, np.sqrt(2.0 / h2), (h2, 1)).astype(np.float32),
        "b3": np.zeros(1, dtype=np.float32),
    }
    L_bags, V_bags, R_bags = (bags_to_csr(b, n_buckets) for b in (L_list, V_list, R_list))
    BATCH = 256
    m_opt = {k: np.zeros_like(v) for k, v in p.items()}
    v_opt = {k: np.zeros_like(v) for k, v in p.items()}
    step = 0
    N = len(Y_targets)

    for ep in range(epochs):
        perm = rng.permutation(N)
        cur_lr = base_lr * 0.5 * (1.0 + np.cos(np.pi * ep / epochs))
        for start in range(0, N, BATCH):
            b_idx = perm[start:start + BATCH]
            if len(b_idx) < 8:
                continue
            step += 1
            ML = batch_bags(L_bags, b_idx, rng, emb_drop)
            MV = batch_bags(V_bags, b_idx, rng, emb_drop)
            MR = batch_bags(R_bags, b_idx, rng, emb_drop)
            fb = Fn_mat[b_idx]
            yb = Y_targets[b_idx, None]
            wb = W_vec[b_idx, None]

            E = p["E"]
            X_in = np.concatenate([ML @ E, MV @ E, MR @ E, fb], axis=1)
            z1 = X_in @ p["W1"] + p["b1"]
            a1 = np.maximum(0.0, z1)
            mask1 = (rng.random(a1.shape) >= dropout).astype(np.float32) / (1.0 - dropout)
            a1_d = a1 * mask1
            z2 = a1_d @ p["W2"] + p["b2"]
            a2 = np.maximum(0.0, z2)
            logits = a2 @ p["W3"] + p["b3"]
            probs = 1.0 / (1.0 + np.exp(-np.clip(logits, -20.0, 20.0)))

            d_logits = (probs - yb) * wb / len(b_idx)
            gW3 = a2.T @ d_logits
            gb3 = d_logits.sum(axis=0)
            da2 = d_logits @ p["W3"].T
            dz2 = da2 * (z2 > 0)
            gW2 = a1_d.T @ dz2
            gb2 = dz2.sum(axis=0)
            da1 = (dz2 @ p["W2"].T) * mask1
            dz1 = da1 * (z1 > 0)
            gW1 = X_in.T @ dz1
            gb1 = dz1.sum(axis=0)
            dX = dz1 @ p["W1"].T
            gE = (
                ML.T @ dX[:, :emb_dim]
                + MV.T @ dX[:, emb_dim:2 * emb_dim]
                + MR.T @ dX[:, 2 * emb_dim:3 * emb_dim]
            )

            grads = {"E": gE, "W1": gW1, "b1": gb1, "W2": gW2, "b2": gb2, "W3": gW3, "b3": gb3}
            for k, g in grads.items():
                if k[0] != "b":
                    p[k] *= (1.0 - cur_lr * wd)
                m_opt[k] = 0.9 * m_opt[k] + 0.1 * g
                v_opt[k] = 0.999 * v_opt[k] + 0.001 * (g * g)
                mh = m_opt[k] / (1.0 - 0.9 ** step)
                vh = v_opt[k] / (1.0 - 0.999 ** step)
                p[k] -= cur_lr * mh / (np.sqrt(vh) + 1e-8)
    return p


def eval_context_net_fp(p, L_list, V_list, R_list, Fn_mat, idxs, n_buckets=NUM_BUCKETS):
    ML = batch_bags(bags_to_csr([L_list[i] for i in idxs], n_buckets), slice(None))
    MV = batch_bags(bags_to_csr([V_list[i] for i in idxs], n_buckets), slice(None))
    MR = batch_bags(bags_to_csr([R_list[i] for i in idxs], n_buckets), slice(None))
    E = p["E"]
    X_in = np.concatenate([ML @ E, MV @ E, MR @ E, Fn_mat[idxs]], axis=1)
    a1 = np.maximum(0.0, X_in @ p["W1"] + p["b1"])
    a2 = np.maximum(0.0, a1 @ p["W2"] + p["b2"])
    return (a2 @ p["W3"] + p["b3"]).ravel().astype(np.float64)


def pack_hist_gbdt(hgb, num_features):
    """Export HistGradientBoostingClassifier leaf-wise trees to flat u8/u16/i8 arrays."""
    base = float(hgb._baseline_prediction[0, 0])
    node_counts = []
    feats_list = []
    lefts_list = []
    rights_list = []
    thrs_list = []
    leaves_list = []

    for pred_row in hgb._predictors:
        nodes = pred_row[0].nodes
        n_nodes = len(nodes)
        node_counts.append(n_nodes)
        f_arr = np.full(n_nodes, 255, dtype=np.uint8)
        l_arr = np.zeros(n_nodes, dtype=np.uint8)
        r_arr = np.zeros(n_nodes, dtype=np.uint8)
        t_arr = np.zeros(n_nodes, dtype=np.float32)
        v_arr = np.zeros(n_nodes, dtype=np.float64)
        for i in range(n_nodes):
            if nodes["is_leaf"][i]:
                v_arr[i] = float(nodes["value"][i])
            else:
                f_arr[i] = int(nodes["feature_idx"][i])
                l_arr[i] = int(nodes["left"][i])
                r_arr[i] = int(nodes["right"][i])
                t_arr[i] = np.float32(nodes["num_threshold"][i])
        feats_list.append(f_arr)
        lefts_list.append(l_arr)
        rights_list.append(r_arr)
        thrs_list.append(t_arr)
        leaves_list.append(v_arr)

    feats = np.concatenate(feats_list)
    lefts = np.concatenate(lefts_list)
    rights = np.concatenate(rights_list)
    thrs = np.concatenate(thrs_list)
    leaves = np.concatenate(leaves_list)

    thr_lo = [0.0] * num_features
    thr_scale = [0.0] * num_features
    thr_codes = np.zeros(len(thrs), dtype=np.uint16)
    deq_thrs = np.zeros(len(thrs), dtype=np.float32)
    for f in range(num_features):
        mask = feats == f
        if not mask.any():
            continue
        vals = thrs[mask].astype(np.float64)
        lo, hi = float(vals.min()), float(vals.max())
        thr_lo[f] = lo
        if hi == lo:
            thr_scale[f] = 0.0
            thr_codes[mask] = 0
            deq_thrs[mask] = np.float32(lo)
        else:
            scale = (hi - lo) / 65535.0
            thr_scale[f] = scale
            codes = np.clip(np.round((vals - lo) / scale), 0, 65535).astype(np.uint16)
            thr_codes[mask] = codes
            deq_thrs[mask] = np.float32(lo + codes.astype(np.float64) * scale)

    leaf_scale = float(np.max(np.abs(leaves))) / 127.0 if np.any(leaves) else 1.0
    q_leaves = np.clip(np.round(leaves / leaf_scale), -127, 127).astype(np.int8)
    raw = (
        feats.tobytes()
        + lefts.tobytes()
        + rights.tobytes()
        + struct.pack(f"<{len(thr_codes)}H", *thr_codes.tolist())
        + q_leaves.tobytes()
    )
    return {
        "treeCount": len(node_counts),
        "nodeCounts": node_counts,
        "base": base,
        "leafScale": leaf_scale,
        "thrLo": thr_lo,
        "thrScale": thr_scale,
        "feats": feats,
        "lefts": lefts,
        "rights": rights,
        "deqThrs": deq_thrs,
        "qLeaves": q_leaves,
        "raw": raw,
    }


def predict_leafwise_quantized_logit(packed, inputs):
    x32 = inputs.astype(np.float32)
    feats = packed["feats"]
    lefts = packed["lefts"]
    rights = packed["rights"]
    deq_thrs = packed["deqThrs"]
    q_leaves = packed["qLeaves"]
    node_counts = packed["nodeCounts"]
    int_scores = np.zeros(len(x32), dtype=np.int64)
    off = 0
    for count in node_counts:
        for row_i in range(len(x32)):
            n = 0
            while True:
                idx = off + n
                fi = feats[idx]
                if fi == 255:
                    int_scores[row_i] += int(q_leaves[idx])
                    break
                n = int(lefts[idx]) if x32[row_i, fi] <= deq_thrs[idx] else int(rights[idx])
        off += count
    return packed["base"] + int_scores * packed["leafScale"]


# --- Load context-train.jsonl ---
rows = [json.loads(line) for line in open(HERE / "out/context-train.jsonl")]
L_raw = [hash_left_raw(r["l"]) for r in rows]
V_raw = [hash_value_raw(r["v"]) for r in rows]
R_raw = [hash_right_raw(r["r"]) for r in rows]

L_all = [(h & BUCKET_MASK).astype(np.int32) for h in L_raw]
V_all = [(h & BUCKET_MASK).astype(np.int32) for h in V_raw]
R_all = [(h & BUCKET_MASK).astype(np.int32) for h in R_raw]

L_wide = [(h & WIDE_MASK).astype(np.int32) for h in L_raw]
V_wide = [(h & WIDE_MASK).astype(np.int32) for h in V_raw]
R_wide = [(h & WIDE_MASK).astype(np.int32) for h in R_raw]

F_all = np.array([r["f"] for r in rows], dtype=np.float32)
Y_all = np.array([r["y"] for r in rows], dtype=np.float32)
S_all = np.array([r["s"] for r in rows], dtype=np.int32)
W_all = np.array([r["w"] for r in rows], dtype=np.float32)
# Real logs are split by product, so that no product is on both sides
SRC_all = np.array([r.get("p") or r["src"] for r in rows])

num_features = F_all.shape[1]

# Viz curve on synthetic CSV (unchanged contract for ml/viz)
if os.environ.get("QUICK") != "1":
    names, X_csv, y_csv, snippet_csv = load_csv("train.csv")
    held_out_csv = snippet_csv % 5 == 0
    _, dev_X, dev_y, _ = load_csv("dev.csv")
    longer = GradientBoostingClassifier(n_estimators=60, max_depth=3, learning_rate=0.15, min_samples_leaf=15, random_state=0).fit(
        X_csv[~held_out_csv], y_csv[~held_out_csv]
    )
    curve = {
        name: [round(float(np.mean(p != labels)) * 100, 2) for p in longer.staged_predict(inputs)]
        for name, inputs, labels in [("synthetic", X_csv[held_out_csv], y_csv[held_out_csv]), ("dev", dev_X, dev_y)]
    }
    (HERE / "viz/curve.json").write_text(json.dumps(curve) + "\n")

# By source, not by weight: W_LOGS=1 must not turn a real log into a made-up one
is_real = np.array([r["g"] not in ("syn", "bnd", "tpl", "layout") for r in rows])
train_mask = is_real | ((S_all % 5) != 0)
val_mask = (~is_real) & ((S_all % 5) == 0)
tr_idxs = np.flatnonzero(train_mask)
val_idxs = np.flatnonzero(val_mask)

F_tr = F_all[tr_idxs]
Y_tr = Y_all[tr_idxs]
W_tr = W_all[tr_idxs]

f_mean = F_tr.mean(axis=0).astype(np.float32)
f_std = np.where(F_tr.std(axis=0) > 1e-6, F_tr.std(axis=0), 1.0).astype(np.float32)
Fn_all = (F_all - f_mean) / f_std

# QUICK=1 skips the teachers and trains on the plain labels. It is for comparing ideas, not for release.
QUICK = os.environ.get("QUICK") == "1"
if QUICK:
    has_real = False
    K_FOLDS = N_XFER = 0
    p_teacher_oof = Y_all.astype(np.float64)
    F_xf = Fn_xf = np.zeros((0, num_features), dtype=np.float32)
    q_xf = np.zeros(0, dtype=np.float32)
    L_xf = V_xf = R_xf = []
else:
    # ==============================================================================
    # Step 1: Offline High-Capacity Teacher Ensemble (Source-Grouped 4-Fold OOF)
    #   Teachers: Wide ContextNet (16384x16, 64->32->1) + 2^18 Hashed LR + Deep HistGB
    # ==============================================================================
    X_teacher_all = build_teacher_sparse(L_raw, V_raw, R_raw, Fn_all)

    K_FOLDS = 4
    fold_id = np.full(len(rows), -1, dtype=np.int32)
    real_sources = sorted(set(SRC_all[is_real]))
    src_to_fold = {src: i % K_FOLDS for i, src in enumerate(real_sources)}
    for idx in tr_idxs:
        if is_real[idx]:
            fold_id[idx] = src_to_fold[SRC_all[idx]]
        else:
            fold_id[idx] = int(S_all[idx]) % K_FOLDS

    z_lr_oof = np.zeros(len(rows), dtype=np.float64)
    z_hgb_oof = np.zeros(len(rows), dtype=np.float64)
    z_wide_oof = np.zeros(len(rows), dtype=np.float64)

    HGB_TEACHER_KW = dict(
        max_iter=180,
        max_leaf_nodes=23,
        learning_rate=0.07,
        l2_regularization=4.0,
        min_samples_leaf=25,
        early_stopping=False,
    )

    for k in range(K_FOLDS):
        f_tr = tr_idxs[fold_id[tr_idxs] != k]
        f_va = tr_idxs[fold_id[tr_idxs] == k]

        t_lr = LogisticRegression(C=0.4, solver="liblinear", max_iter=300, random_state=k)
        t_lr.fit(X_teacher_all[f_tr], Y_all[f_tr].astype(int), sample_weight=W_all[f_tr])
        z_lr_oof[f_va] = t_lr.decision_function(X_teacher_all[f_va])

        t_hgb = HistGradientBoostingClassifier(**HGB_TEACHER_KW, random_state=k)
        t_hgb.fit(F_all[f_tr], Y_all[f_tr].astype(int), sample_weight=W_all[f_tr])
        z_hgb_oof[f_va] = logit(t_hgb.predict_proba(F_all[f_va])[:, 1])

        p_wide = train_context_net(
            [L_wide[i] for i in f_tr],
            [V_wide[i] for i in f_tr],
            [R_wide[i] for i in f_tr],
            Fn_all[f_tr],
            Y_all[f_tr],
            W_all[f_tr],
            n_buckets=WIDE_BUCKETS,
            emb_dim=WIDE_EMB,
            h1=WIDE_H1,
            h2=WIDE_H2,
            seed=100 + k + 1000 * SEED,
            epochs=9,
            base_lr=5e-3,
            wd=2e-3,
            dropout=0.25,
            emb_drop=0.15,
        )
        z_wide_oof[f_va] = eval_context_net_fp(p_wide, L_wide, V_wide, R_wide, Fn_all, f_va, WIDE_BUCKETS)

    real_tr_idxs = tr_idxs[is_real[tr_idxs]]
    has_real = len(real_tr_idxs) > 0
    cal_idxs = real_tr_idxs if len(real_tr_idxs) >= 200 else tr_idxs
    teacher_stacker = LogisticRegression(C=5.0, max_iter=300, random_state=0)
    teacher_stacker.fit(
        np.column_stack([z_lr_oof[cal_idxs], z_hgb_oof[cal_idxs], z_wide_oof[cal_idxs]]),
        Y_all[cal_idxs].astype(int),
    )
    z_teacher_oof = teacher_stacker.decision_function(np.column_stack([z_lr_oof, z_hgb_oof, z_wide_oof]))
    p_teacher_oof = sigmoid(z_teacher_oof)

    if has_real:
        y_r = Y_all[real_tr_idxs]
        print(
            f"Source-grouped OOF Teacher (real, n={len(real_tr_idxs)}): "
            f"LR={average_precision_score(y_r, sigmoid(z_lr_oof[real_tr_idxs])):.3f}, "
            f"HGB={average_precision_score(y_r, sigmoid(z_hgb_oof[real_tr_idxs])):.3f}, "
            f"WideNN={average_precision_score(y_r, sigmoid(z_wide_oof[real_tr_idxs])):.3f}, "
            f"Stack={average_precision_score(y_r, p_teacher_oof[real_tr_idxs]):.3f}, "
            f"R@90P={recall_at_precision(y_r, p_teacher_oof[real_tr_idxs]):.2%}, "
            f"LogLoss={log_loss(y_r, np.clip(p_teacher_oof[real_tr_idxs], 1e-6, 1 - 1e-6)):.3f}"
        )

    # Fit full-data teachers to label FAST-DAD transfer rows
    full_t_lr = LogisticRegression(C=0.4, solver="liblinear", max_iter=300, random_state=0)
    full_t_lr.fit(X_teacher_all[tr_idxs], Y_tr.astype(int), sample_weight=W_tr)
    full_t_hgb = HistGradientBoostingClassifier(**HGB_TEACHER_KW, random_state=0)
    full_t_hgb.fit(F_tr, Y_tr.astype(int), sample_weight=W_tr)
    full_t_wide_a = train_context_net(
        [L_wide[i] for i in tr_idxs], [V_wide[i] for i in tr_idxs], [R_wide[i] for i in tr_idxs],
        Fn_all[tr_idxs], Y_tr, W_tr,
        n_buckets=WIDE_BUCKETS, emb_dim=WIDE_EMB, h1=WIDE_H1, h2=WIDE_H2,
        seed=201 + 1000 * SEED, epochs=10, base_lr=5e-3, wd=2e-3, dropout=0.25, emb_drop=0.15,
    )
    full_t_wide_b = train_context_net(
        [L_wide[i] for i in tr_idxs], [V_wide[i] for i in tr_idxs], [R_wide[i] for i in tr_idxs],
        Fn_all[tr_idxs], Y_tr, W_tr,
        n_buckets=WIDE_BUCKETS, emb_dim=WIDE_EMB, h1=WIDE_H1, h2=WIDE_H2,
        seed=202 + 1000 * SEED, epochs=10, base_lr=5e-3, wd=2e-3, dropout=0.25, emb_drop=0.15,
    )

    # ==============================================================================
    # Step 2: FAST-DAD Context-Value Transfer Augmentation (~30,000 soft-labeled rows)
    # ==============================================================================
    rng_xfer = np.random.default_rng(7)
    N_XFER = 30000
    non_real_tr = tr_idxs[~is_real[tr_idxs]]

    def sample_donors(n):
        if not has_real:
            return rng_xfer.choice(non_real_tr, size=n, replace=True)
        n_r = n // 2
        n_s = n - n_r
        out = np.concatenate([
            rng_xfer.choice(real_tr_idxs, size=n_r, replace=True),
            rng_xfer.choice(non_real_tr, size=n_s, replace=True),
        ])
        rng_xfer.shuffle(out)
        return out

    ctx_donors = sample_donors(N_XFER)
    val_donors = sample_donors(N_XFER)

    L_xf_raw = [L_raw[i] for i in ctx_donors]
    R_xf_raw = [R_raw[i] for i in ctx_donors]
    V_xf_raw = [V_raw[i] for i in val_donors]

    L_xf = [L_all[i] for i in ctx_donors]
    R_xf = [R_all[i] for i in ctx_donors]
    V_xf = [V_all[i] for i in val_donors]

    L_xf_w = [L_wide[i] for i in ctx_donors]
    R_xf_w = [R_wide[i] for i in ctx_donors]
    V_xf_w = [V_wide[i] for i in val_donors]

    F_xf = F_all[val_donors].copy()
    F_xf[:, CTX_FEAT_IDXS] = F_all[ctx_donors][:, CTX_FEAT_IDXS]
    Fn_xf = (F_xf - f_mean) / f_std

    X_teacher_xf = build_teacher_sparse(L_xf_raw, V_xf_raw, R_xf_raw, Fn_xf)
    z_lr_xf = full_t_lr.decision_function(X_teacher_xf)
    z_hgb_xf = logit(full_t_hgb.predict_proba(F_xf)[:, 1])
    xf_all_idx = np.arange(N_XFER)
    z_wide_xf = 0.5 * (
        eval_context_net_fp(full_t_wide_a, L_xf_w, V_xf_w, R_xf_w, Fn_xf, xf_all_idx, WIDE_BUCKETS)
        + eval_context_net_fp(full_t_wide_b, L_xf_w, V_xf_w, R_xf_w, Fn_xf, xf_all_idx, WIDE_BUCKETS)
    )
    q_xf = sigmoid(
        teacher_stacker.decision_function(np.column_stack([z_lr_xf, z_hgb_xf, z_wide_xf]))
    ).astype(np.float32)
    mid_share = float(((q_xf > 0.1) & (q_xf < 0.9)).mean())
    print(f"FAST-DAD transfer rows: {N_XFER} (gray-area 0.1<q<0.9 share: {mid_share:.1%})")

    # --- Born-Again Gen-2 Teacher refinement: use Gen-1 OOF soft targets to train a stronger OOF teacher ---
    z_gen2_oof = np.zeros(len(rows), dtype=np.float64)
    for k in range(K_FOLDS):
        f_tr = tr_idxs[fold_id[tr_idxs] != k]
        f_va = tr_idxs[fold_id[tr_idxs] == k]
        q_g2 = (0.55 * Y_all[f_tr] + 0.45 * p_teacher_oof[f_tr]).astype(np.float32)
        p_g2 = train_context_net(
            [L_all[i] for i in f_tr],
            [V_all[i] for i in f_tr],
            [R_all[i] for i in f_tr],
            Fn_all[f_tr],
            q_g2,
            W_all[f_tr],
            seed=300 + k + 1000 * SEED,
            epochs=11,
        )
        z_gen2_oof[f_va] = eval_context_net_fp(p_g2, L_all, V_all, R_all, Fn_all, f_va)

    teacher2_stacker = LogisticRegression(C=5.0, max_iter=300, random_state=0)
    teacher2_stacker.fit(
        np.column_stack([z_teacher_oof[cal_idxs], z_gen2_oof[cal_idxs]]),
        Y_all[cal_idxs].astype(int),
    )
    z_teacher2_oof = teacher2_stacker.decision_function(np.column_stack([z_teacher_oof, z_gen2_oof]))
    p_teacher2_oof = sigmoid(z_teacher2_oof)
    if has_real:
        y_r = Y_all[real_tr_idxs]
        print(
            f"Born-Again Gen-2 OOF Teacher (real): Gen2NN={average_precision_score(y_r, sigmoid(z_gen2_oof[real_tr_idxs])):.3f}, "
            f"Stack2={average_precision_score(y_r, p_teacher2_oof[real_tr_idxs]):.3f}, "
            f"R@90P={recall_at_precision(y_r, p_teacher2_oof[real_tr_idxs]):.2%}, "
            f"LogLoss={log_loss(y_r, np.clip(p_teacher2_oof[real_tr_idxs], 1e-6, 1 - 1e-6)):.3f}"
        )

    # Fit full-data Gen-2 teacher NN to upgrade transfer-row soft labels
    q_full_g2 = (0.55 * Y_tr + 0.45 * p_teacher_oof[tr_idxs]).astype(np.float32)
    full_t_g2 = train_context_net(
        [L_all[i] for i in tr_idxs], [V_all[i] for i in tr_idxs], [R_all[i] for i in tr_idxs],
        Fn_all[tr_idxs], q_full_g2, W_tr, seed=310 + 1000 * SEED, epochs=12,
    )
    z_t1_xf = teacher_stacker.decision_function(np.column_stack([z_lr_xf, z_hgb_xf, z_wide_xf]))
    z_g2_xf = eval_context_net_fp(full_t_g2, L_xf, V_xf, R_xf, Fn_xf, xf_all_idx, NUM_BUCKETS)
    q_xf = sigmoid(teacher2_stacker.decision_function(np.column_stack([z_t1_xf, z_g2_xf]))).astype(np.float32)
    p_teacher_oof = p_teacher2_oof
    mid_share2 = float(((q_xf > 0.1) & (q_xf < 0.9)).mean())
    print(f"Born-Again Gen-2 transfer rows: {N_XFER} (gray-area 0.1<q<0.9 share: {mid_share2:.1%})")

# ==============================================================================
# Step 3: Distill Regularized Leaf-Wise HistGB Student (weights.ts)
# ==============================================================================
HGB_STUDENT_KW = dict(
    max_iter=int(os.environ.get("TREES", 160)),
    max_leaf_nodes=15,
    learning_rate=0.075,
    l2_regularization=4.0,
    min_samples_leaf=25,
    early_stopping=False,
)
LAMBDA_GBDT = 0.55
POS_WEIGHT_LABELED = float(os.environ.get("POSW", 3.0))
W_tr_bal = W_tr * np.where(Y_tr > 0.5, POS_WEIGHT_LABELED, 1.0)
q_tr_gb = (LAMBDA_GBDT * Y_tr + (1.0 - LAMBDA_GBDT) * p_teacher_oof[tr_idxs]).astype(np.float64)

X_gb_soft = np.vstack([F_tr, F_tr, F_xf, F_xf]).astype(np.float32)
y_gb_soft = np.concatenate([
    np.ones(len(tr_idxs), dtype=int),
    np.zeros(len(tr_idxs), dtype=int),
    np.ones(N_XFER, dtype=int),
    np.zeros(N_XFER, dtype=int),
])
w_xf_gb = np.full(N_XFER, 0.4, dtype=np.float64)
w_gb_soft = np.concatenate([
    W_tr_bal * q_tr_gb,
    W_tr_bal * (1.0 - q_tr_gb),
    w_xf_gb * q_xf,
    w_xf_gb * (1.0 - q_xf),
])
keep_gb = w_gb_soft > 1e-6

hgb_student = HistGradientBoostingClassifier(**HGB_STUDENT_KW, random_state=0)
hgb_student.fit(X_gb_soft[keep_gb], y_gb_soft[keep_gb], sample_weight=w_gb_soft[keep_gb])
packed_gb = pack_hist_gbdt(hgb_student, num_features)
b64_gb = base64.b64encode(packed_gb["raw"]).decode("ascii")

WEIGHTS.write_text(
    "// Generated by ml/train.py. Do not edit; run `npm run ml:train` instead.\n"
    "import { unpackModel } from './infer.ts';\n\n"
    "export const MODEL = unpackModel({\n"
    f"  treeCount: {packed_gb['treeCount']},\n"
    f"  nodeCounts: {json.dumps(packed_gb['nodeCounts'])},\n"
    f"  base: {packed_gb['base']!r},\n"
    f"  leafScale: {packed_gb['leafScale']!r},\n"
    f"  thrLo: {json.dumps(packed_gb['thrLo'])},\n"
    f"  thrScale: {json.dumps(packed_gb['thrScale'])},\n"
    f"  data: {json.dumps(b64_gb)},\n"
    "});\n"
)

# ==============================================================================
# Step 4: Stage-1 Fast Linear Context Gate (4096 buckets, int8, ~4 KB)
# ==============================================================================
indptr = [0]
indices = []
gdata = []
for r in rows:
    for h in gate_hashes(r["l"], r["v"], r["r"], BUCKET_MASK):
        indices.append(h)
        gdata.append(1.0)
    indptr.append(len(indices))
X_gate_sp = csr_matrix((gdata, indices, indptr), shape=(len(rows), NUM_BUCKETS), dtype=np.float32)
X_gate_all = hstack([X_gate_sp, csr_matrix(Fn_all)]).tocsr()

gate_clf = LogisticRegression(C=1.0, max_iter=300, class_weight={0: 1.0, 1: 4.5}, random_state=0)
gate_clf.fit(X_gate_all[tr_idxs], Y_tr.astype(int), sample_weight=W_tr)
gate_w_full = gate_clf.coef_[0].astype(np.float32)
gate_w_raw = gate_w_full[:NUM_BUCKETS]
gate_f_raw = gate_w_full[NUM_BUCKETS:]
gate_bias_raw = float(gate_clf.intercept_[0])
qGateW, gate_scale = quant_i8(gate_w_raw)

dGateW = qGateW.astype(np.float32) * np.float32(gate_scale)
gate_f_r = np.array([round(float(x), 6) for x in gate_f_raw], dtype=np.float32)
gate_b_r = np.float32(round(gate_bias_raw, 6))


def gate_report(name, logits, labels):
    recall = float((logits[labels == 1] >= GATE_LOGIT_THRESHOLD).mean())
    rejected = float((logits[labels == 0] < GATE_LOGIT_THRESHOLD).mean())
    print(f"Stage-1 gate, {name}: recall {recall:.2%} of {int(labels.sum())}, harmless rejected {rejected:.1%}")


gate_report("held-out made-up logs", X_gate_sp[val_idxs] @ dGateW + Fn_all[val_idxs] @ gate_f_r + gate_b_r, Y_all[val_idxs])

# The released gate learns from every real log. Fit another without some products, to see how it does on unfamiliar ones.
if is_real.any():
    products = sorted(set(SRC_all[is_real]))
    held_out = is_real & np.isin(SRC_all, products[::5])
    fit = np.flatnonzero(train_mask & ~held_out)
    check = LogisticRegression(C=1.0, max_iter=300, class_weight={0: 1.0, 1: 4.5}, random_state=0)
    check.fit(X_gate_all[fit], Y_all[fit].astype(int), sample_weight=W_all[fit])
    gate_report(f"{len(products[::5])} unfamiliar real products", check.decision_function(X_gate_all[held_out]), Y_all[held_out])

# ==============================================================================
# Step 5: Source-Grouped OOF Evaluation & Calibration of Distilled Students
# ==============================================================================
z_nn_oof = np.zeros(len(rows), dtype=np.float64)
z_gb_oof = np.zeros(len(rows), dtype=np.float64)
LAMBDA_NN = 0.55

for k in range(K_FOLDS):
    f_tr = tr_idxs[fold_id[tr_idxs] != k]
    f_va = tr_idxs[fold_id[tr_idxs] == k]

    w_f = W_all[f_tr] * np.where(Y_all[f_tr] > 0.5, POS_WEIGHT_LABELED, 1.0)
    q_fold = (LAMBDA_NN * Y_all[f_tr] + (1.0 - LAMBDA_NN) * p_teacher_oof[f_tr]).astype(np.float32)
    p_fold = train_context_net(
        [L_all[i] for i in f_tr],
        [V_all[i] for i in f_tr],
        [R_all[i] for i in f_tr],
        Fn_all[f_tr],
        q_fold,
        w_f,
        seed=k + 1000 * SEED,
        epochs=11,
    )
    z_nn_oof[f_va] = eval_context_net_fp(p_fold, L_all, V_all, R_all, Fn_all, f_va)

    X_g = np.vstack([F_all[f_tr], F_all[f_tr]]).astype(np.float32)
    y_g = np.concatenate([np.ones(len(f_tr), dtype=int), np.zeros(len(f_tr), dtype=int)])
    w_g = np.concatenate([w_f * q_fold, w_f * (1.0 - q_fold)])
    kg = w_g > 1e-6
    hgb_f = HistGradientBoostingClassifier(**HGB_STUDENT_KW, random_state=k).fit(
        X_g[kg], y_g[kg], sample_weight=w_g[kg]
    )
    z_gb_oof[f_va] = logit(hgb_f.predict_proba(F_all[f_va])[:, 1])

best_alpha = 0.58
if has_real:
    y_r = Y_all[real_tr_idxs]
    ap_nn_r = average_precision_score(y_r, sigmoid(z_nn_oof[real_tr_idxs]))
    ap_gb_r = average_precision_score(y_r, sigmoid(z_gb_oof[real_tr_idxs]))
    best_ap = -1.0
    for alpha in (0.55, 0.58, 0.62):
        z_try = alpha * z_nn_oof[real_tr_idxs] + (1.0 - alpha) * z_gb_oof[real_tr_idxs]
        ap_try = average_precision_score(y_r, sigmoid(z_try))
        if ap_try > best_ap:
            best_ap = ap_try
            best_alpha = alpha
    z_avg_r = best_alpha * z_nn_oof[real_tr_idxs] + (1.0 - best_alpha) * z_gb_oof[real_tr_idxs]
    ap_avg_r = average_precision_score(y_r, sigmoid(z_avg_r))
    print(
        f"Source-grouped OOF Student (real): NN AP={ap_nn_r:.3f}, LeafGBDT AP={ap_gb_r:.3f}, "
        f"LogitMix({best_alpha:.2f}/{1-best_alpha:.2f}) AP={ap_avg_r:.3f}, "
        f"R@90P={recall_at_precision(y_r, sigmoid(z_avg_r)):.2%}"
    )

# Pure zero-bias temperature scaling on ALL OOF rows (keeps balanced experts & calibrated probabilities)
if QUICK:
    best_alpha, temp_scale = 0.62, 1.0
else:
    z_mix_all = best_alpha * z_nn_oof[tr_idxs] + (1.0 - best_alpha) * z_gb_oof[tr_idxs]
    temp_clf = LogisticRegression(C=10.0, fit_intercept=False, max_iter=300, random_state=0)
    temp_clf.fit(z_mix_all.reshape(-1, 1), Y_tr.astype(int), sample_weight=W_tr)
    temp_scale = float(np.clip(temp_clf.coef_[0][0], 0.55, 1.05))
nn_logit_weight = round(best_alpha * temp_scale, 6)
gbdt_logit_weight = round((1.0 - best_alpha) * temp_scale, 6)
blend_bias = 0.0
print(f"Calibrated logit blend: nnW={nn_logit_weight}, gbdtW={gbdt_logit_weight}, bias={blend_bias}")

# Train final distilled ContextNet on labeled training rows + FAST-DAD soft transfer rows
L_nn_tr = [L_all[i] for i in tr_idxs] + L_xf
V_nn_tr = [V_all[i] for i in tr_idxs] + V_xf
R_nn_tr = [R_all[i] for i in tr_idxs] + R_xf
Fn_nn_tr = np.vstack([Fn_all[tr_idxs], Fn_xf])
q_nn_labeled = (LAMBDA_NN * Y_tr + (1.0 - LAMBDA_NN) * p_teacher_oof[tr_idxs]).astype(np.float32)
Y_nn_tr = np.concatenate([q_nn_labeled, q_xf])
W_nn_tr = np.concatenate([W_tr_bal, np.full(N_XFER, 0.65, dtype=np.float32)])

for seed in SEEDS:
    nn_weights_path, parity_path = NN_WEIGHTS, PARITY
    if seed != SEED:
        seed_dir = HERE / f"out/seed-{seed}"
        seed_dir.mkdir(exist_ok=True)
        nn_weights_path, parity_path = seed_dir / "nn-weights.ts", seed_dir / "ml-parity.json"
    params = train_context_net(L_nn_tr, V_nn_tr, R_nn_tr, Fn_nn_tr, Y_nn_tr, W_nn_tr, seed=seed, epochs=15)

    qE, e_scale = quant_i8(params["E"])
    qW1, w1_scale = quant_i8(params["W1"])
    qW2, w2_scale = quant_i8(params["W2"])
    qW3, w3_scale = quant_i8(params["W3"].ravel())

    raw_nn = qGateW.tobytes() + qE.tobytes() + qW1.tobytes() + qW2.tobytes() + qW3.tobytes()
    b64_nn = base64.b64encode(raw_nn).decode("ascii")

    nn_weights_path.write_text(
        "// Generated by ml/train.py. Do not edit; run `npm run ml:train` instead.\n"
        "import { unpackContextNet } from './context-net.ts';\n\n"
        "export const CONTEXT_NET = unpackContextNet({\n"
        f"  numBuckets: {NUM_BUCKETS},\n"
        f"  embDim: {EMB_DIM},\n"
        f"  fDim: {num_features},\n"
        f"  h1: {H1},\n"
        f"  h2: {H2},\n"
        f"  gateScale: {gate_scale!r},\n"
        f"  gateF: {json.dumps([round(float(x), 6) for x in gate_f_raw])},\n"
        f"  gateBias: {round(gate_bias_raw, 6)!r},\n"
        f"  gateLogitThreshold: {round(GATE_LOGIT_THRESHOLD, 6)!r},\n"
        f"  eScale: {e_scale!r},\n"
        f"  w1Scale: {w1_scale!r},\n"
        f"  w2Scale: {w2_scale!r},\n"
        f"  w3Scale: {w3_scale!r},\n"
        f"  b1: {json.dumps([round(float(x), 6) for x in params['b1']])},\n"
        f"  b2: {json.dumps([round(float(x), 6) for x in params['b2']])},\n"
        f"  b3: {round(float(params['b3'][0]), 6)!r},\n"
        f"  fMean: {json.dumps([round(float(x), 6) for x in f_mean])},\n"
        f"  fStd: {json.dumps([round(float(x), 6) for x in f_std])},\n"
        f"  nnLogitWeight: {nn_logit_weight!r},\n"
        f"  gbdtLogitWeight: {gbdt_logit_weight!r},\n"
        f"  blendBias: {blend_bias!r},\n"
        f"  data: {json.dumps(b64_nn)},\n"
        "});\n"
    )


    def predict_nn_quantized_logit(idxs):
        dE = qE.astype(np.float32) * np.float32(e_scale)
        dW1 = qW1.astype(np.float32) * np.float32(w1_scale)
        dW2 = qW2.astype(np.float32) * np.float32(w2_scale)
        dW3 = qW3.astype(np.float32) * np.float32(w3_scale)
        b1 = np.array([round(float(x), 6) for x in params["b1"]], dtype=np.float32)
        b2 = np.array([round(float(x), 6) for x in params["b2"]], dtype=np.float32)
        b3 = np.float32(round(float(params["b3"][0]), 6))
        fm = np.array([round(float(x), 6) for x in f_mean], dtype=np.float32)
        fs = np.array([round(float(x), 6) for x in f_std], dtype=np.float32)

        ML = batch_bags(bags_to_csr([L_all[i] for i in idxs], NUM_BUCKETS), slice(None))
        MV = batch_bags(bags_to_csr([V_all[i] for i in idxs], NUM_BUCKETS), slice(None))
        MR = batch_bags(bags_to_csr([R_all[i] for i in idxs], NUM_BUCKETS), slice(None))
        Fn = (F_all[idxs] - fm) / fs
        X_in = np.concatenate([ML @ dE, MV @ dE, MR @ dE, Fn], axis=1)
        a1 = np.maximum(0.0, X_in @ dW1 + b1)
        a2 = np.maximum(0.0, a1 @ dW2 + b2)
        return (a2 @ dW3 + b3).astype(np.float64)


    # Parity fixture (matches predict, predictContextNet, predictHybridProb in TS)
    sample_idxs = val_idxs[:200]
    s_gb_logit = predict_leafwise_quantized_logit(packed_gb, F_all[sample_idxs])
    s_nn_logit = predict_nn_quantized_logit(sample_idxs)
    s_gb_prob = sigmoid(s_gb_logit)
    s_nn_prob = sigmoid(s_nn_logit)
    s_hyb_prob = sigmoid(nn_logit_weight * s_nn_logit + gbdt_logit_weight * s_gb_logit + blend_bias)

    parity_path.write_text(
        json.dumps(
            [
                {
                    "features": [float(x) for x in F_all[i]],
                    "leftCtx": rows[i]["l"],
                    "value": rows[i]["v"],
                    "rightCtx": rows[i]["r"],
                    "probability": float(gp),
                    "nnProbability": float(np_),
                    "hybridProbability": float(hp),
                }
                for i, gp, np_, hp in zip(sample_idxs, s_gb_prob, s_nn_prob, s_hyb_prob)
            ]
        )
        + "\n"
    )
    print(
        f"Wrote {WEIGHTS.name} ({len(packed_gb['raw'])}B raw, {len(b64_gb)} b64) + "
        f"{NN_WEIGHTS.name} ({len(raw_nn)}B raw, {len(b64_nn)} b64)"
    )
