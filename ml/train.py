# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["scikit-learn==1.7.2", "numpy", "scipy"]
# ///
"""Step 2: train & quantize GBDT (weights.ts) + Two-Stage ContextNet (nn-weights.ts)."""
import base64
import csv
import json
import struct
from pathlib import Path

import numpy as np
from scipy.sparse import csr_matrix, hstack
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import precision_score, recall_score

HERE = Path(__file__).parent
WEIGHTS = HERE.parent / "src/core/detection/ml/weights.ts"
NN_WEIGHTS = HERE.parent / "src/core/detection/ml/nn-weights.ts"
PARITY = HERE.parent / "tests/fixtures/ml-parity.json"

NUM_BUCKETS = 1024
BUCKET_MASK = NUM_BUCKETS - 1
EMB_DIM = 8
H1 = 32
H2 = 16
NN_WEIGHT = 0.5
GBDT_WEIGHT = 0.5
GATE_PROB_THRESHOLD = 0.04
GATE_LOGIT_THRESHOLD = float(np.log(GATE_PROB_THRESHOLD / (1.0 - GATE_PROB_THRESHOLD)))


def fnv_prefix(prefix: str, seed: int) -> int:
    h = seed & 0xFFFFFFFF
    for ch in prefix:
        h ^= ord(ch)
        h = (h * 16777619) & 0xFFFFFFFF
    return h


def fnv_step(h: int, code: int) -> int:
    h ^= code
    return (h * 16777619) & 0xFFFFFFFF


def is_ascii_alnum(c: int) -> bool:
    return (48 <= c <= 57) or (65 <= c <= 90) or (97 <= c <= 122)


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


def gate_hashes(l_ctx: str, val: str, r_ctx: str):
    """Exact 6-hash fast gate feature set matching scoreContextGateSlice in TypeScript."""
    hs = []
    pos = len(l_ctx) - 1
    while pos >= 0 and not is_ascii_alnum(ord(l_ctx[pos])):
        pos -= 1
    if pos >= 0:
        we = pos + 1
        while pos >= 0 and is_ascii_alnum(ord(l_ctx[pos])):
            pos -= 1
        hs.append(fnv_slice_lower(H_L1, l_ctx, pos + 1, we) & BUCKET_MASK)

    ds = len(l_ctx)
    while ds > 0 and not is_ascii_alnum(ord(l_ctx[ds - 1])):
        ds -= 1
    if ds < len(l_ctx):
        s = len(l_ctx) - 6 if len(l_ctx) - ds > 6 else ds
        hs.append(fnv_slice_raw(H_LD, l_ctx, s, len(l_ctx)) & BUCKET_MASK)

    if len(val) <= 24:
        hs.append(fnv_slice_lower(H_V, val, 0, len(val)) & BUCKET_MASK)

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
        else:
            t = c
        if t != prev or t not in (65, 97, 100):
            h_sh = fnv_step(h_sh, t)
            prev = t
    hs.append(h_sh & BUCKET_MASK)

    rp = 0
    while rp < len(r_ctx) and not is_ascii_alnum(ord(r_ctx[rp])):
        rp += 1
    if rp < len(r_ctx):
        ws = rp
        while rp < len(r_ctx) and is_ascii_alnum(ord(r_ctx[rp])):
            rp += 1
        hs.append(fnv_slice_lower(H_R1, r_ctx, ws, rp) & BUCKET_MASK)

    de = 0
    while de < len(r_ctx) and not is_ascii_alnum(ord(r_ctx[de])):
        de += 1
    if de > 0:
        e = 6 if de > 6 else de
        hs.append(fnv_slice_raw(H_RD, r_ctx, 0, e) & BUCKET_MASK)

    return hs


def hash_left(l_ctx: str):
    out = []
    n = len(l_ctx)
    words = []
    pos = n - 1
    for _ in range(3):
        while pos >= 0 and not is_ascii_alnum(ord(l_ctx[pos])):
            pos -= 1
        if pos < 0:
            break
        we = pos + 1
        while pos >= 0 and is_ascii_alnum(ord(l_ctx[pos])):
            pos -= 1
        words.append((pos + 1, we))

    if len(words) >= 1:
        w1s, w1e = words[0]
        out.append(fnv_slice_lower(H_L1, l_ctx, w1s, w1e) & BUCKET_MASK)
        seg = w1s
        for i in range(w1s + 1, w1e + 1):
            split = i == w1e or (
                ((97 <= ord(l_ctx[i - 1]) <= 122) or (48 <= ord(l_ctx[i - 1]) <= 57))
                and (65 <= ord(l_ctx[i]) <= 90)
            )
            if split:
                if i - seg >= 2 and len(out) < 120:
                    out.append(fnv_slice_lower(H_L1S, l_ctx, seg, i) & BUCKET_MASK)
                seg = i
        for i in range(w1s, w1e - 3):
            if len(out) >= 120:
                break
            out.append(fnv_slice_lower(H_L1G, l_ctx, i, i + 4) & BUCKET_MASK)
    if len(words) >= 2:
        w2s, w2e = words[1]
        w1s, w1e = words[0]
        out.append(fnv_slice_lower(H_L2, l_ctx, w2s, w2e) & BUCKET_MASK)
        h = fnv_slice_lower(H_L21, l_ctx, w2s, w2e)
        h = fnv_step(h, 95)
        h = fnv_slice_lower(h, l_ctx, w1s, w1e)
        out.append(h & BUCKET_MASK)
    if len(words) >= 3:
        w3s, w3e = words[2]
        out.append(fnv_slice_lower(H_L3, l_ctx, w3s, w3e) & BUCKET_MASK)

    d_start = n
    while d_start > 0 and not is_ascii_alnum(ord(l_ctx[d_start - 1])):
        d_start -= 1
    if d_start < n:
        ds = n - 6 if n - d_start > 6 else d_start
        out.append(fnv_slice_raw(H_LD, l_ctx, ds, n) & BUCKET_MASK)

    t_start = n - 14 if n > 14 else 0
    for i in range(t_start, n - 2):
        if len(out) >= 126:
            break
        h = H_LC
        h = fnv_step(h, collapse_digit_ascii(ord(l_ctx[i])))
        h = fnv_step(h, collapse_digit_ascii(ord(l_ctx[i + 1])))
        h = fnv_step(h, collapse_digit_ascii(ord(l_ctx[i + 2])))
        out.append(h & BUCKET_MASK)
    return np.array(out, dtype=np.int32)


def hash_value(val: str):
    out = []
    n = len(val)
    if n <= 24:
        out.append(fnv_slice_lower(H_V, val, 0, n) & BUCKET_MASK)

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
        else:
            t = c
        if t != prev or t not in (65, 97, 100):
            shape.append(t)
            prev = t

    h = H_VS
    for code in shape:
        h = fnv_step(h, code)
    out.append(h & BUCKET_MASK)

    l_bucket = 6 if n >= 24 else (n >> 2)
    h = H_VL
    for code in shape[:6]:
        h = fnv_step(h, code)
    h = fnv_step(h, 95)
    h = fnv_step(h, 48 + l_bucket)
    out.append(h & BUCKET_MASK)

    pad = [94] + [to_lower_ascii(ord(val[i])) for i in range(min(n, 24))] + [36]
    p_len = len(pad)
    for i in range(p_len - 2):
        if len(out) >= 120:
            break
        h = fnv_step(fnv_step(fnv_step(H_V3, pad[i]), pad[i + 1]), pad[i + 2])
        out.append(h & BUCKET_MASK)
    for i in range(p_len - 3):
        if len(out) >= 126:
            break
        h = fnv_step(fnv_step(fnv_step(fnv_step(H_V4, pad[i]), pad[i + 1]), pad[i + 2]), pad[i + 3])
        out.append(h & BUCKET_MASK)
    return np.array(out, dtype=np.int32)


def hash_right(r_ctx: str):
    out = []
    n = len(r_ctx)
    words = []
    pos = 0
    for _ in range(2):
        while pos < n and not is_ascii_alnum(ord(r_ctx[pos])):
            pos += 1
        if pos >= n:
            break
        ws = pos
        while pos < n and is_ascii_alnum(ord(r_ctx[pos])):
            pos += 1
        words.append((ws, pos))

    if len(words) >= 1:
        r1s, r1e = words[0]
        out.append(fnv_slice_lower(H_R1, r_ctx, r1s, r1e) & BUCKET_MASK)
    if len(words) >= 2:
        r1s, r1e = words[0]
        r2s, r2e = words[1]
        out.append(fnv_slice_lower(H_R2, r_ctx, r2s, r2e) & BUCKET_MASK)
        h = fnv_slice_lower(H_R12, r_ctx, r1s, r1e)
        h = fnv_step(h, 95)
        h = fnv_slice_lower(h, r_ctx, r2s, r2e)
        out.append(h & BUCKET_MASK)

    d_end = 0
    while d_end < n and not is_ascii_alnum(ord(r_ctx[d_end])):
        d_end += 1
    if d_end > 0:
        de = 6 if d_end > 6 else d_end
        out.append(fnv_slice_raw(H_RD, r_ctx, 0, de) & BUCKET_MASK)

    h_end = n if n < 14 else 14
    for i in range(h_end - 2):
        if len(out) >= 126:
            break
        h = H_RC
        h = fnv_step(h, collapse_digit_ascii(ord(r_ctx[i])))
        h = fnv_step(h, collapse_digit_ascii(ord(r_ctx[i + 1])))
        h = fnv_step(h, collapse_digit_ascii(ord(r_ctx[i + 2])))
        out.append(h & BUCKET_MASK)
    return np.array(out, dtype=np.int32)


def bags_to_dense(bag_list, idxs, rng=None, drop=0.0):
    M = np.zeros((len(idxs), NUM_BUCKETS), dtype=np.float32)
    for row_i, idx in enumerate(idxs):
        b = bag_list[idx]
        if len(b) == 0:
            continue
        if drop > 0.0 and rng is not None:
            b = b[rng.random(len(b)) >= drop]
            if len(b) == 0:
                continue
        np.add.at(M[row_i], b, np.float32(1.0 / np.sqrt(len(b))))
    return M


def load_csv(name):
    with open(HERE / "out" / name) as f:
        names, *rows = csv.reader(f)
    data = np.array(rows, dtype=float)
    return names[:-2], data[:, :-2], data[:, -2].astype(int), data[:, -1]


def flatten_tree(estimator, depth, learning_rate):
    t = estimator.tree_
    internal_n = (1 << depth) - 1
    leaf_n = 1 << depth
    feat = np.zeros(internal_n, dtype=np.uint8)
    thr = np.zeros(internal_n, dtype=np.float32)
    leaves = np.zeros(leaf_n, dtype=np.float64)

    def fill(sk_node, heap_idx, d):
        if d == depth:
            leaves[heap_idx - internal_n] = t.value[sk_node, 0, 0] * learning_rate
            return
        if t.children_left[sk_node] == -1:
            feat[heap_idx] = 0
            thr[heap_idx] = 0.0
            fill(sk_node, 2 * heap_idx + 1, d + 1)
            fill(sk_node, 2 * heap_idx + 2, d + 1)
        else:
            feat[heap_idx] = t.feature[sk_node]
            thr[heap_idx] = np.float32(t.threshold[sk_node])
            fill(t.children_left[sk_node], 2 * heap_idx + 1, d + 1)
            fill(t.children_right[sk_node], 2 * heap_idx + 2, d + 1)

    fill(0, 0, 0)
    return feat, thr, leaves


def quant_i8(arr: np.ndarray):
    scale = float(np.max(np.abs(arr))) / 127.0 if np.any(arr) else 1.0
    q = np.clip(np.round(arr / scale), -127, 127).astype(np.int8)
    return q, scale


# --- Load context-train.jsonl ---
rows = [json.loads(line) for line in open(HERE / "out/context-train.jsonl")]
L_all = [hash_left(r["l"]) for r in rows]
V_all = [hash_value(r["v"]) for r in rows]
R_all = [hash_right(r["r"]) for r in rows]
F_all = np.array([r["f"] for r in rows], dtype=np.float32)
Y_all = np.array([r["y"] for r in rows], dtype=np.float32)
S_all = np.array([r["s"] for r in rows], dtype=np.int32)
W_all = np.array([r["w"] for r in rows], dtype=np.float32)

# Viz curve on synthetic CSV
names, X_csv, y_csv, snippet_csv = load_csv("train.csv")
held_out_csv = snippet_csv % 5 == 0
DEPTH = 3
N_TREES = 36
LR = 0.15
settings = dict(max_depth=DEPTH, learning_rate=LR, min_samples_leaf=15, random_state=0)
_, dev_X, dev_y, _ = load_csv("dev.csv")
longer = GradientBoostingClassifier(n_estimators=60, **settings).fit(X_csv[~held_out_csv], y_csv[~held_out_csv])
curve = {
    name: [round(float(np.mean(p != labels)) * 100, 2) for p in longer.staged_predict(inputs)]
    for name, inputs, labels in [("synthetic", X_csv[held_out_csv], y_csv[held_out_csv]), ("dev", dev_X, dev_y)]
}
(HERE / "viz/curve.json").write_text(json.dumps(curve) + "\n")

is_real = W_all > 1.5
train_mask = is_real | ((S_all % 5) != 0)
val_mask = (~is_real) & ((S_all % 5) == 0)
tr_idxs = np.flatnonzero(train_mask)
val_idxs = np.flatnonzero(val_mask)

# --- Part 1: Train & Quantize GBDT (weights.ts) ---
gbdt = GradientBoostingClassifier(n_estimators=N_TREES, **settings)
gbdt.fit(F_all[train_mask].astype(float), Y_all[train_mask].astype(int), sample_weight=W_all[train_mask])
w_tr = W_all[train_mask].astype(np.float64)
y_tr = Y_all[train_mask].astype(np.float64)
share = float(np.sum(w_tr * y_tr) / np.sum(w_tr))
base = float(np.log(share / (1.0 - share)))

feats_list, thrs_list, leaves_list = zip(*(flatten_tree(est, DEPTH, LR) for (est,) in gbdt.estimators_))
feats = np.concatenate(feats_list)
thrs = np.concatenate(thrs_list)
leaves = np.concatenate(leaves_list)

num_features = F_all.shape[1]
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
raw_gb = feats.tobytes() + struct.pack(f"<{len(thr_codes)}H", *thr_codes.tolist()) + q_leaves.tobytes()
b64_gb = base64.b64encode(raw_gb).decode("ascii")

WEIGHTS.write_text(
    "// Generated by ml/train.py. Do not edit; run `npm run ml:train` instead.\n"
    "import { unpackModel } from './infer.ts';\n\n"
    "export const MODEL = unpackModel({\n"
    f"  treeCount: {N_TREES},\n"
    f"  depth: {DEPTH},\n"
    f"  base: {base!r},\n"
    f"  leafScale: {leaf_scale!r},\n"
    f"  thrLo: {json.dumps(thr_lo)},\n"
    f"  thrScale: {json.dumps(thr_scale)},\n"
    f"  data: {json.dumps(b64_gb)},\n"
    "});\n"
)


def predict_gbdt_quantized_logit(inputs):
    x32 = inputs.astype(np.float32)
    internal_n = (1 << DEPTH) - 1
    leaf_n = 1 << DEPTH
    int_scores = np.zeros(len(x32), dtype=np.int64)
    row_idx = np.arange(len(x32))
    for t in range(N_TREES):
        io = t * internal_n
        lo_idx = t * leaf_n
        n = np.zeros(len(x32), dtype=np.int32)
        for _ in range(DEPTH):
            fi = feats[io + n]
            ti = deq_thrs[io + n]
            n = (n << 1) + 1 + (x32[row_idx, fi] > ti).astype(np.int32)
        int_scores += q_leaves[lo_idx + n - internal_n]
    return base + int_scores * leaf_scale


# --- Part 2: Feature Normalization + Stage-1 Fast Linear Context Gate ---
F_tr = F_all[tr_idxs]
Y_tr = Y_all[tr_idxs]
W_tr = W_all[tr_idxs]

f_mean = F_tr.mean(axis=0).astype(np.float32)
f_std = np.where(F_tr.std(axis=0) > 1e-6, F_tr.std(axis=0), 1.0).astype(np.float32)
Fn_all = (F_all - f_mean) / f_std

indptr = [0]
indices = []
gdata = []
for r in rows:
    for h in gate_hashes(r["l"], r["v"], r["r"]):
        indices.append(h)
        gdata.append(1.0)
    indptr.append(len(indices))
X_gate_sp = csr_matrix((gdata, indices, indptr), shape=(len(rows), NUM_BUCKETS), dtype=np.float32)
X_gate_all = hstack([X_gate_sp, csr_matrix(Fn_all)]).tocsr()

gate_clf = LogisticRegression(C=1.0, max_iter=300, class_weight={0: 1.0, 1: 3.0}, random_state=0)
gate_clf.fit(X_gate_all[tr_idxs], Y_tr.astype(int), sample_weight=W_tr)
gate_w_full = gate_clf.coef_[0].astype(np.float32)
gate_w_raw = gate_w_full[:NUM_BUCKETS]
gate_f_raw = gate_w_full[NUM_BUCKETS:]
gate_bias_raw = float(gate_clf.intercept_[0])
qGateW, gate_scale = quant_i8(gate_w_raw)

# Verify Stage-1 gate recall & rejection rate on held-out synthetic split
dGateW = qGateW.astype(np.float32) * np.float32(gate_scale)
gate_f_r = np.array([round(float(x), 6) for x in gate_f_raw], dtype=np.float32)
gate_b_r = np.float32(round(gate_bias_raw, 6))
val_gate_logits = (X_gate_sp[val_idxs] @ dGateW + Fn_all[val_idxs] @ gate_f_r + gate_b_r)
gate_rec = float((val_gate_logits[Y_all[val_idxs] == 1] >= GATE_LOGIT_THRESHOLD).mean())
gate_rej = float((val_gate_logits[Y_all[val_idxs] == 0] < GATE_LOGIT_THRESHOLD).mean())
print(f"Stage-1 gate (int8, 1KB): held-out recall {gate_rec:.2%}, harmless rejected {gate_rej:.1%}")

# --- Part 3: Stage-2 Deep ContextNet (1024x8 + 41->32->16->1, int8) ---
L_tr = [L_all[i] for i in tr_idxs]
V_tr = [V_all[i] for i in tr_idxs]
R_tr = [R_all[i] for i in tr_idxs]
Fn_tr = Fn_all[tr_idxs]

in_dim = 3 * EMB_DIM + num_features
rng = np.random.default_rng(0)
params = {
    "E": rng.normal(0, 0.06, (NUM_BUCKETS, EMB_DIM)).astype(np.float32),
    "W1": rng.normal(0, np.sqrt(2.0 / in_dim), (in_dim, H1)).astype(np.float32),
    "b1": np.zeros(H1, dtype=np.float32),
    "W2": rng.normal(0, np.sqrt(2.0 / H1), (H1, H2)).astype(np.float32),
    "b2": np.zeros(H2, dtype=np.float32),
    "W3": rng.normal(0, np.sqrt(2.0 / H2), (H2, 1)).astype(np.float32),
    "b3": np.zeros(1, dtype=np.float32),
}

EPOCHS = 14
BATCH = 256
BASE_LR = 5e-3
WD = 8e-4
POS_WEIGHT = 2.5
DROPOUT = 0.25
EMB_DROP = 0.15
LABEL_SMOOTH = 0.04

sw = W_tr * np.where(Y_tr > 0.5, POS_WEIGHT, 1.0)
Ys = Y_tr * (1.0 - LABEL_SMOOTH) + 0.5 * LABEL_SMOOTH
m_opt = {k: np.zeros_like(v) for k, v in params.items()}
v_opt = {k: np.zeros_like(v) for k, v in params.items()}
step = 0
N_tr = len(Y_tr)

for ep in range(EPOCHS):
    perm = rng.permutation(N_tr)
    cur_lr = BASE_LR * 0.5 * (1.0 + np.cos(np.pi * ep / EPOCHS))
    for start in range(0, N_tr, BATCH):
        b_idx = perm[start:start + BATCH]
        if len(b_idx) < 8:
            continue
        step += 1
        ML = bags_to_dense(L_tr, b_idx, rng, EMB_DROP)
        MV = bags_to_dense(V_tr, b_idx, rng, EMB_DROP)
        MR = bags_to_dense(R_tr, b_idx, rng, EMB_DROP)
        fb = Fn_tr[b_idx]
        yb = Ys[b_idx, None]
        wb = sw[b_idx, None]

        E = params["E"]
        X_in = np.concatenate([ML @ E, MV @ E, MR @ E, fb], axis=1)
        z1 = X_in @ params["W1"] + params["b1"]
        a1 = np.maximum(0.0, z1)
        mask1 = (rng.random(a1.shape) >= DROPOUT).astype(np.float32) / (1.0 - DROPOUT)
        a1_d = a1 * mask1
        z2 = a1_d @ params["W2"] + params["b2"]
        a2 = np.maximum(0.0, z2)
        logits = a2 @ params["W3"] + params["b3"]
        probs = 1.0 / (1.0 + np.exp(-np.clip(logits, -20, 20)))

        d_logits = (probs - yb) * wb / len(b_idx)
        gW3 = a2.T @ d_logits
        gb3 = d_logits.sum(axis=0)
        da2 = d_logits @ params["W3"].T
        dz2 = da2 * (z2 > 0)
        gW2 = a1_d.T @ dz2
        gb2 = dz2.sum(axis=0)
        da1 = (dz2 @ params["W2"].T) * mask1
        dz1 = da1 * (z1 > 0)
        gW1 = X_in.T @ dz1
        gb1 = dz1.sum(axis=0)
        dX = dz1 @ params["W1"].T
        gE = ML.T @ dX[:, :EMB_DIM] + MV.T @ dX[:, EMB_DIM:2 * EMB_DIM] + MR.T @ dX[:, 2 * EMB_DIM:3 * EMB_DIM]

        grads = {"E": gE, "W1": gW1, "b1": gb1, "W2": gW2, "b2": gb2, "W3": gW3, "b3": gb3}
        for k, g in grads.items():
            if k[0] != "b":
                params[k] *= (1.0 - cur_lr * WD)
            m_opt[k] = 0.9 * m_opt[k] + 0.1 * g
            v_opt[k] = 0.999 * v_opt[k] + 0.001 * (g * g)
            mh = m_opt[k] / (1.0 - 0.9 ** step)
            vh = v_opt[k] / (1.0 - 0.999 ** step)
            params[k] -= cur_lr * mh / (np.sqrt(vh) + 1e-8)

qE, e_scale = quant_i8(params["E"])
qW1, w1_scale = quant_i8(params["W1"])
qW2, w2_scale = quant_i8(params["W2"])
qW3, w3_scale = quant_i8(params["W3"].ravel())

raw_nn = qGateW.tobytes() + qE.tobytes() + qW1.tobytes() + qW2.tobytes() + qW3.tobytes()
b64_nn = base64.b64encode(raw_nn).decode("ascii")

NN_WEIGHTS.write_text(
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

    ML = bags_to_dense(L_all, idxs)
    MV = bags_to_dense(V_all, idxs)
    MR = bags_to_dense(R_all, idxs)
    Fn = (F_all[idxs] - fm) / fs
    X_in = np.concatenate([ML @ dE, MV @ dE, MR @ dE, Fn], axis=1)
    a1 = np.maximum(0.0, X_in @ dW1 + b1)
    a2 = np.maximum(0.0, a1 @ dW2 + b2)
    return (a2 @ dW3 + b3).astype(np.float64)


val_nn_logit = predict_nn_quantized_logit(val_idxs)
val_gb_logit = predict_gbdt_quantized_logit(F_all[val_idxs])
val_nn_prob = 1.0 / (1.0 + np.exp(-val_nn_logit))
val_gb_prob = 1.0 / (1.0 + np.exp(-val_gb_logit))
val_hyb_prob = NN_WEIGHT * val_nn_prob + GBDT_WEIGHT * val_gb_prob
print(
    f"Hybrid held-out synthetic: precision {precision_score(Y_all[val_idxs], val_hyb_prob >= 0.5):.0%}, "
    f"recall {recall_score(Y_all[val_idxs], val_hyb_prob >= 0.5):.0%}"
)

sample_idxs = val_idxs[:200]
s_gb_logit = predict_gbdt_quantized_logit(F_all[sample_idxs])
s_nn_logit = predict_nn_quantized_logit(sample_idxs)
s_gb_prob = 1.0 / (1.0 + np.exp(-s_gb_logit))
s_nn_prob = 1.0 / (1.0 + np.exp(-s_nn_logit))
s_hyb_prob = NN_WEIGHT * s_nn_prob + GBDT_WEIGHT * s_gb_prob

PARITY.write_text(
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
    f"Wrote {WEIGHTS.name} ({len(raw_gb)}B) + {NN_WEIGHTS.name} ({len(raw_nn)}B raw, {len(b64_nn)} base64)"
)
