/**
 * Two-Stage Quantized ContextNet:
 *  - Stage 1 (Fast Linear Context Gate, ~1 KB int8): 6 FNV-1a context/shape hashes +
 *    17 standardized features. Rejects ~94% of boring prose tokens in ~100ns at 99.9% recall.
 *  - Stage 2 (Deep ContextNet MLP, ~10 KB int8): full bidirectional char 3/4-gram +
 *    subword + NER word-shape embeddings (1024x8) -> 2-layer ReLU MLP (41 -> 32 -> 16 -> 1).
 *
 * All hot-path functions operate directly on (text, start, end) slices with zero heap allocations.
 */

export interface PackedContextNetData {
  numBuckets: number;
  embDim: number;
  fDim: number;
  h1: number;
  h2: number;
  gateScale: number;
  gateF: number[];
  gateBias: number;
  gateLogitThreshold: number;
  eScale: number;
  w1Scale: number;
  w2Scale: number;
  w3Scale: number;
  b1: number[];
  b2: number[];
  b3: number;
  fMean: number[];
  fStd: number[];
  /** Optional calibrated logit-space blend parameters (with GBDT) */
  nnLogitWeight?: number;
  gbdtLogitWeight?: number;
  blendBias?: number;
  /** Base64 of concatenated int8 weights: [gateW][E][W1][W2][W3] */
  data: string;
}

export interface ContextNetModel {
  numBuckets: number;
  bucketMask: number;
  embDim: number;
  fDim: number;
  inDim: number;
  h1: number;
  h2: number;
  gateW: Float32Array;
  gateF: Float32Array;
  gateBias: number;
  gateLogitThreshold: number;
  E: Float32Array;
  W1: Float32Array;
  W2: Float32Array;
  W3: Float32Array;
  b1: Float32Array;
  b2: Float32Array;
  b3: number;
  fMean: Float32Array;
  fInvStd: Float32Array;
  nnLogitWeight: number;
  gbdtLogitWeight: number;
  blendBias: number;
}

/** Room in the shared buffers for the widest layer. */
const MAX_LAYER = 256;

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Decode int8 base64 weights once at startup into cache-friendly Float32Arrays. */
export function unpackContextNet(packed: PackedContextNetData): ContextNetModel {
  const {
    numBuckets, embDim, fDim, h1, h2,
    gateScale, gateF, gateBias, gateLogitThreshold,
    eScale, w1Scale, w2Scale, w3Scale,
    b1, b2, b3, fMean, fStd,
    nnLogitWeight = 0, gbdtLogitWeight = 0, blendBias = 0,
    data,
  } = packed;
  if (Math.max(3 * embDim + fDim, h1, h2) > MAX_LAYER) throw new Error('The model is too wide for its buffers');
  const inDim = 3 * embDim + fDim;
  const raw = decodeBase64(data);
  const i8 = new Int8Array(raw.buffer, raw.byteOffset, raw.byteLength);

  let off = 0;
  const dequant = (count: number, scale: number): Float32Array => {
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) out[i] = i8[off + i]! * scale;
    off += count;
    return out;
  };

  const gateW = dequant(numBuckets, gateScale);
  const E = dequant(numBuckets * embDim, eScale);
  const W1 = dequant(inDim * h1, w1Scale);
  const W2 = dequant(h1 * h2, w2Scale);
  const W3 = dequant(h2, w3Scale);

  const fMeanArr = Float32Array.from(fMean);
  const fInvStd = new Float32Array(fDim);
  for (let i = 0; i < fDim; i++) fInvStd[i] = 1.0 / (fStd[i]! > 1e-6 ? fStd[i]! : 1.0);

  return {
    numBuckets,
    bucketMask: numBuckets - 1,
    embDim,
    fDim,
    inDim,
    h1,
    h2,
    gateW,
    gateF: Float32Array.from(gateF),
    gateBias,
    gateLogitThreshold,
    E,
    W1,
    W2,
    W3,
    b1: Float32Array.from(b1),
    b2: Float32Array.from(b2),
    b3,
    fMean: fMeanArr,
    fInvStd,
    nnLogitWeight,
    gbdtLogitWeight,
    blendBias,
  };
}

function isContextWordChar(c: number): boolean {
  if (c < 128) return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  if (c >= 0x2000 && c <= 0x206f) return false;
  if (c >= 0x3000 && c <= 0x303f) return false;
  if (c >= 0xfe30 && c <= 0xfe6f) return false;
  if (c >= 0xff00 && c <= 0xff0f) return false;
  return c >= 0xc0;
}

function toLowerAscii(c: number): number {
  return c >= 65 && c <= 90 ? c + 32 : c;
}

function collapseDigitAscii(c: number): number {
  if (c >= 48 && c <= 57) return 35; // '#'
  return c >= 65 && c <= 90 ? c + 32 : c;
}

function fnvPrefix(prefix: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < prefix.length; i++) {
    h ^= prefix.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function fnvStep(h: number, code: number): number {
  h ^= code;
  return Math.imul(h, 16777619) >>> 0;
}

function fnvSliceLower(prefixHash: number, text: string, start: number, end: number): number {
  let h = prefixHash;
  for (let i = start; i < end; i++) {
    h = fnvStep(h, toLowerAscii(text.charCodeAt(i)));
  }
  return h;
}

function fnvSliceRaw(prefixHash: number, text: string, start: number, end: number): number {
  let h = prefixHash;
  for (let i = start; i < end; i++) {
    h = fnvStep(h, text.charCodeAt(i));
  }
  return h;
}

// Precomputed FNV-1a prefix hashes (bit-for-bit identical with Python).
const H_L1 = fnvPrefix('L1:', 101);
const H_L1S = fnvPrefix('L1S:', 101);
const H_L1G = fnvPrefix('L1G:', 101);
const H_L2 = fnvPrefix('L2:', 101);
const H_L21 = fnvPrefix('L21:', 101);
const H_L3 = fnvPrefix('L3:', 101);
const H_LD = fnvPrefix('LD:', 101);
const H_LC = fnvPrefix('LC:', 101);
const H_LB = fnvPrefix('LB:', 101);

const H_V = fnvPrefix('V:', 202);
const H_VS = fnvPrefix('VS:', 202);
const H_VL = fnvPrefix('VL:', 202);
const H_V3 = fnvPrefix('V3:', 202);
const H_V4 = fnvPrefix('V4:', 202);

const H_R1 = fnvPrefix('R1:', 303);
const H_R2 = fnvPrefix('R2:', 303);
const H_R12 = fnvPrefix('R12:', 303);
const H_RD = fnvPrefix('RD:', 303);
const H_RC = fnvPrefix('RC:', 303);
const H_RB = fnvPrefix('RB:', 303);

// Reusable scratch buffers (single-threaded JS).
const bBuf = new Int32Array(128);
const shapeBuf = new Uint16Array(32);
const padBuf = new Uint16Array(26);
const xBuf = new Float32Array(MAX_LAYER);
const h1Buf = new Float32Array(MAX_LAYER);
const h2Buf = new Float32Array(MAX_LAYER);

/**
 * Stage 1: ultra-fast linear context gate directly on text slice indices (zero string allocations).
 * Evaluates <= 6 key/delimiter/shape hashes + 17 dense features in ~100ns.
 */
export function scoreContextGateSlice(
  model: ContextNetModel,
  lText: string,
  lStart: number,
  lEnd: number,
  val: string,
  rText: string,
  rStart: number,
  rEnd: number,
  features: ArrayLike<number>,
): number {
  const { bucketMask, fDim, gateW, gateF, gateBias, fMean, fInvStd } = model;
  let score = gateBias;

  // Dense feature dot product
  for (let i = 0; i < fDim; i++) {
    score += ((features[i]! - fMean[i]!) * fInvStd[i]!) * gateF[i]!;
  }

  // L1 word (last word in lText[lStart..lEnd))
  let pos = lEnd - 1;
  while (pos >= lStart && !isContextWordChar(lText.charCodeAt(pos))) pos--;
  if (pos >= lStart) {
    const we = pos + 1;
    while (pos >= lStart && isContextWordChar(lText.charCodeAt(pos))) pos--;
    score += gateW[fnvSliceLower(H_L1, lText, pos + 1, we) & bucketMask]!;
  }

  // LD trailing delimiter (up to 6 non-word chars before lEnd)
  let ds = lEnd;
  while (ds > lStart && !isContextWordChar(lText.charCodeAt(ds - 1))) ds--;
  if (ds < lEnd) {
    const s = lEnd - ds > 6 ? lEnd - 6 : ds;
    score += gateW[fnvSliceRaw(H_LD, lText, s, lEnd) & bucketMask]!;
  }

  // V exact + VS compressed shape (first 24 chars)
  const vLen = val.length;
  if (vLen <= 24) {
    score += gateW[fnvSliceLower(H_V, val, 0, vLen) & bucketMask]!;
  }
  const sLim = vLen < 24 ? vLen : 24;
  let hSh = H_VS;
  let prev = 0;
  for (let i = 0; i < sLim; i++) {
    const c = val.charCodeAt(i);
    let t: number;
    if (c >= 65 && c <= 90) t = 65;
    else if (c >= 97 && c <= 122) t = 97;
    else if (c >= 48 && c <= 57) t = 100;
    else if (c >= 128) t = 117; // 'u' non-ASCII letter class
    else t = c;
    if (t !== prev || (t !== 65 && t !== 97 && t !== 100 && t !== 117)) {
      hSh = fnvStep(hSh, t);
      prev = t;
    }
  }
  score += gateW[hSh & bucketMask]!;

  // R1 word (first word in rText[rStart..rEnd))
  let rp = rStart;
  while (rp < rEnd && !isContextWordChar(rText.charCodeAt(rp))) rp++;
  if (rp < rEnd) {
    const ws = rp;
    while (rp < rEnd && isContextWordChar(rText.charCodeAt(rp))) rp++;
    score += gateW[fnvSliceLower(H_R1, rText, ws, rp) & bucketMask]!;
  }

  // RD leading delimiter (up to 6 non-word chars from rStart)
  let de = rStart;
  while (de < rEnd && !isContextWordChar(rText.charCodeAt(de))) de++;
  if (de > rStart) {
    const e = de - rStart > 6 ? rStart + 6 : de;
    score += gateW[fnvSliceRaw(H_RD, rText, rStart, e) & bucketMask]!;
  }

  return score;
}

function poolBuckets(E: Float32Array, embDim: number, count: number, destOffset: number): void {
  for (let d = 0; d < embDim; d++) xBuf[destOffset + d] = 0;
  if (count === 0) return;
  const invSqrt = 1.0 / Math.sqrt(count);
  for (let i = 0; i < count; i++) {
    const rowOff = bBuf[i]! * embDim;
    for (let d = 0; d < embDim; d++) {
      xBuf[destOffset + d]! += E[rowOff + d]! * invSqrt;
    }
  }
}

/** Words farther away count without their position. Keep in step with train.py. */
const FAR_LEFT_WORDS = 5;
const FAR_RIGHT_WORDS = 3;

function hashLeftSlice(lText: string, lStart: number, lEnd: number, mask: number): number {
  let n = 0;
  let w1s = -1, w1e = -1, w2s = -1, w2e = -1, w3s = -1, w3e = -1;
  let pos = lEnd - 1;
  for (let k = 0; k < 3 && pos >= lStart; k++) {
    while (pos >= lStart && !isContextWordChar(lText.charCodeAt(pos))) pos--;
    if (pos < lStart) break;
    const we = pos + 1;
    while (pos >= lStart && isContextWordChar(lText.charCodeAt(pos))) pos--;
    const ws = pos + 1;
    if (k === 0) { w1s = ws; w1e = we; }
    else if (k === 1) { w2s = ws; w2e = we; }
    else { w3s = ws; w3e = we; }
  }

  if (w1s >= 0) {
    bBuf[n++] = fnvSliceLower(H_L1, lText, w1s, w1e) & mask;
    let segStart = w1s;
    for (let i = w1s + 1; i <= w1e; i++) {
      const split =
        i === w1e ||
        (((lText.charCodeAt(i - 1) >= 97 && lText.charCodeAt(i - 1) <= 122) ||
          (lText.charCodeAt(i - 1) >= 48 && lText.charCodeAt(i - 1) <= 57)) &&
          lText.charCodeAt(i) >= 65 &&
          lText.charCodeAt(i) <= 90);
      if (split) {
        if (i - segStart >= 2 && n < 120) {
          bBuf[n++] = fnvSliceLower(H_L1S, lText, segStart, i) & mask;
        }
        segStart = i;
      }
    }
    for (let i = w1s; i + 4 <= w1e && n < 120; i++) {
      bBuf[n++] = fnvSliceLower(H_L1G, lText, i, i + 4) & mask;
    }
  }
  if (w2s >= 0) {
    bBuf[n++] = fnvSliceLower(H_L2, lText, w2s, w2e) & mask;
    let h = fnvSliceLower(H_L21, lText, w2s, w2e);
    h = fnvStep(h, 95);
    h = fnvSliceLower(h, lText, w1s, w1e);
    bBuf[n++] = h & mask;
  }
  if (w3s >= 0) {
    bBuf[n++] = fnvSliceLower(H_L3, lText, w3s, w3e) & mask;
  }
  for (let k = 0; k < FAR_LEFT_WORDS && pos >= lStart; k++) {
    while (pos >= lStart && !isContextWordChar(lText.charCodeAt(pos))) pos--;
    if (pos < lStart) break;
    const we = pos + 1;
    while (pos >= lStart && isContextWordChar(lText.charCodeAt(pos))) pos--;
    bBuf[n++] = fnvSliceLower(H_LB, lText, pos + 1, we) & mask;
  }

  let dStart = lEnd;
  while (dStart > lStart && !isContextWordChar(lText.charCodeAt(dStart - 1))) dStart--;
  if (dStart < lEnd) {
    const ds = lEnd - dStart > 6 ? lEnd - 6 : dStart;
    bBuf[n++] = fnvSliceRaw(H_LD, lText, ds, lEnd) & mask;
  }

  const tailStart = lEnd - lStart > 14 ? lEnd - 14 : lStart;
  for (let i = tailStart; i + 3 <= lEnd && n < 126; i++) {
    let h = H_LC;
    h = fnvStep(h, collapseDigitAscii(lText.charCodeAt(i)));
    h = fnvStep(h, collapseDigitAscii(lText.charCodeAt(i + 1)));
    h = fnvStep(h, collapseDigitAscii(lText.charCodeAt(i + 2)));
    bBuf[n++] = h & mask;
  }
  return n;
}

function hashValueChannel(val: string, mask: number): number {
  let n = 0;
  const len = val.length;
  if (len <= 24) {
    bBuf[n++] = fnvSliceLower(H_V, val, 0, len) & mask;
  }

  const sLim = len < 32 ? len : 32;
  let shLen = 0;
  let prev = 0;
  for (let i = 0; i < sLim; i++) {
    const c = val.charCodeAt(i);
    let t: number;
    if (c >= 65 && c <= 90) t = 65;
    else if (c >= 97 && c <= 122) t = 97;
    else if (c >= 48 && c <= 57) t = 100;
    else if (c >= 128) t = 117;
    else t = c;
    if (t !== prev || (t !== 65 && t !== 97 && t !== 100 && t !== 117)) {
      shapeBuf[shLen++] = t;
      prev = t;
    }
  }
  let hSh = H_VS;
  for (let i = 0; i < shLen; i++) hSh = fnvStep(hSh, shapeBuf[i]!);
  bBuf[n++] = hSh & mask;

  const shPre = shLen < 6 ? shLen : 6;
  const lBucket = len >= 24 ? 6 : len >> 2;
  let hVl = H_VL;
  for (let i = 0; i < shPre; i++) hVl = fnvStep(hVl, shapeBuf[i]!);
  hVl = fnvStep(hVl, 95);
  hVl = fnvStep(hVl, 48 + lBucket);
  bBuf[n++] = hVl & mask;

  const vLim = len < 24 ? len : 24;
  padBuf[0] = 94;
  for (let i = 0; i < vLim; i++) padBuf[i + 1] = toLowerAscii(val.charCodeAt(i));
  padBuf[vLim + 1] = 36;
  const pLen = vLim + 2;

  for (let i = 0; i + 3 <= pLen && n < 120; i++) {
    let h = H_V3;
    h = fnvStep(h, padBuf[i]!);
    h = fnvStep(h, padBuf[i + 1]!);
    h = fnvStep(h, padBuf[i + 2]!);
    bBuf[n++] = h & mask;
  }
  for (let i = 0; i + 4 <= pLen && n < 126; i++) {
    let h = H_V4;
    h = fnvStep(h, padBuf[i]!);
    h = fnvStep(h, padBuf[i + 1]!);
    h = fnvStep(h, padBuf[i + 2]!);
    h = fnvStep(h, padBuf[i + 3]!);
    bBuf[n++] = h & mask;
  }
  return n;
}

function hashRightSlice(rText: string, rStart: number, rEnd: number, mask: number): number {
  let n = 0;
  let r1s = -1, r1e = -1, r2s = -1, r2e = -1;
  let pos = rStart;
  for (let k = 0; k < 2 && pos < rEnd; k++) {
    while (pos < rEnd && !isContextWordChar(rText.charCodeAt(pos))) pos++;
    if (pos >= rEnd) break;
    const ws = pos;
    while (pos < rEnd && isContextWordChar(rText.charCodeAt(pos))) pos++;
    const we = pos;
    if (k === 0) { r1s = ws; r1e = we; }
    else { r2s = ws; r2e = we; }
  }

  if (r1s >= 0) {
    bBuf[n++] = fnvSliceLower(H_R1, rText, r1s, r1e) & mask;
  }
  if (r2s >= 0) {
    bBuf[n++] = fnvSliceLower(H_R2, rText, r2s, r2e) & mask;
    let h = fnvSliceLower(H_R12, rText, r1s, r1e);
    h = fnvStep(h, 95);
    h = fnvSliceLower(h, rText, r2s, r2e);
    bBuf[n++] = h & mask;
  }
  for (let k = 0; k < FAR_RIGHT_WORDS && pos < rEnd; k++) {
    while (pos < rEnd && !isContextWordChar(rText.charCodeAt(pos))) pos++;
    if (pos >= rEnd) break;
    const ws = pos;
    while (pos < rEnd && isContextWordChar(rText.charCodeAt(pos))) pos++;
    bBuf[n++] = fnvSliceLower(H_RB, rText, ws, pos) & mask;
  }

  let dEnd = rStart;
  while (dEnd < rEnd && !isContextWordChar(rText.charCodeAt(dEnd))) dEnd++;
  if (dEnd > rStart) {
    const de = dEnd - rStart > 6 ? rStart + 6 : dEnd;
    bBuf[n++] = fnvSliceRaw(H_RD, rText, rStart, de) & mask;
  }

  const headEnd = rEnd - rStart < 14 ? rEnd : rStart + 14;
  for (let i = rStart; i + 3 <= headEnd && n < 126; i++) {
    let h = H_RC;
    h = fnvStep(h, collapseDigitAscii(rText.charCodeAt(i)));
    h = fnvStep(h, collapseDigitAscii(rText.charCodeAt(i + 1)));
    h = fnvStep(h, collapseDigitAscii(rText.charCodeAt(i + 2)));
    bBuf[n++] = h & mask;
  }
  return n;
}

/** Stage 2: deep ContextNet log-odds score directly on text slices (zero heap allocations). */
export function predictContextNetLogitSlice(
  model: ContextNetModel,
  lText: string,
  lStart: number,
  lEnd: number,
  value: string,
  rText: string,
  rStart: number,
  rEnd: number,
  features: ArrayLike<number>,
): number {
  const { bucketMask, embDim, fDim, inDim, h1, h2, E, W1, W2, W3, b1, b2, b3, fMean, fInvStd } = model;

  const nL = hashLeftSlice(lText, lStart, lEnd, bucketMask);
  poolBuckets(E, embDim, nL, 0);

  const nV = hashValueChannel(value, bucketMask);
  poolBuckets(E, embDim, nV, embDim);

  const nR = hashRightSlice(rText, rStart, rEnd, bucketMask);
  poolBuckets(E, embDim, nR, embDim * 2);

  const fOff = embDim * 3;
  for (let i = 0; i < fDim; i++) {
    xBuf[fOff + i] = (features[i]! - fMean[i]!) * fInvStd[i]!;
  }

  // Layer 1: ReLU(x @ W1 + b1)
  for (let j = 0; j < h1; j++) h1Buf[j] = b1[j]!;
  for (let i = 0; i < inDim; i++) {
    const xi = xBuf[i]!;
    if (xi === 0) continue;
    const wOff = i * h1;
    for (let j = 0; j < h1; j++) h1Buf[j]! += xi * W1[wOff + j]!;
  }
  for (let j = 0; j < h1; j++) if (h1Buf[j]! < 0) h1Buf[j] = 0;

  // Layer 2: ReLU(h1 @ W2 + b2)
  for (let k = 0; k < h2; k++) h2Buf[k] = b2[k]!;
  for (let j = 0; j < h1; j++) {
    const aj = h1Buf[j]!;
    if (aj === 0) continue;
    const wOff = j * h2;
    for (let k = 0; k < h2; k++) h2Buf[k]! += aj * W2[wOff + k]!;
  }

  let logit = b3;
  for (let k = 0; k < h2; k++) {
    const ak = h2Buf[k]!;
    if (ak > 0) logit += ak * W3[k]!;
  }
  return logit;
}

export function predictContextNetLogit(
  model: ContextNetModel,
  leftCtx: string,
  value: string,
  rightCtx: string,
  features: ArrayLike<number>,
): number {
  return predictContextNetLogitSlice(
    model, leftCtx, 0, leftCtx.length, value, rightCtx, 0, rightCtx.length, features,
  );
}

export function predictContextNet(
  model: ContextNetModel,
  leftCtx: string,
  value: string,
  rightCtx: string,
  features: ArrayLike<number>,
): number {
  return 1 / (1 + Math.exp(-predictContextNetLogit(model, leftCtx, value, rightCtx, features)));
}
