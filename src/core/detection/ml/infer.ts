/**
 * Quantized gradient-boosted trees packed into flat typed arrays.
 * Each tree is a complete binary tree of `depth` (heap order: left = 2i+1, right = 2i+2).
 * Internal nodes store uint8 feature index and uint16-quantized float32 thresholds;
 * leaves store int8 values scaled by a single `leafScale`.
 */
export interface PackedModelData {
  treeCount: number;
  depth: number;
  base: number;
  leafScale: number;
  /** Per-feature dequantization [lo, scale] for uint16 thresholds */
  thrLo: number[];
  thrScale: number[];
  /** Base64 bytes: [feat: u8 * N*I] [thrCode: u16le * N*I] [leaf: i8 * N*L] */
  data: string;
}

export interface Model {
  treeCount: number;
  depth: number;
  internalCount: number;
  leafCount: number;
  base: number;
  leafScale: number;
  feat: Uint8Array;
  thr: Float32Array;
  leaves: Int8Array;
}

/** Legacy node-array tree view used only by the learning visualization (tree-shaken from app). */
export interface Tree {
  feature: number[];
  threshold: number[];
  left: number[];
  right: number[];
  value: number[];
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Unpack quantized weights once at startup into cache-friendly flat typed arrays. */
export function unpackModel(packed: PackedModelData): Model {
  const { treeCount, depth, base, leafScale, thrLo, thrScale, data } = packed;
  const internalCount = (1 << depth) - 1;
  const leafCount = 1 << depth;
  const totalInternal = treeCount * internalCount;
  const totalLeaves = treeCount * leafCount;

  const bytes = decodeBase64(data);
  const feat = bytes.subarray(0, totalInternal);
  const thr = new Float32Array(totalInternal);
  let p = totalInternal;
  for (let i = 0; i < totalInternal; i++) {
    const code = bytes[p]! | (bytes[p + 1]! << 8);
    p += 2;
    const f = feat[i]!;
    thr[i] = Math.fround(thrLo[f]! + code * thrScale[f]!);
  }
  const leaves = new Int8Array(bytes.buffer, bytes.byteOffset + p, totalLeaves);

  return { treeCount, depth, internalCount, leafCount, base, leafScale, feat, thr, leaves };
}

/** Convert packed flat trees back into parallel-array Tree objects for visualization. */
export function unpackTrees(model: Model): Tree[] {
  const { treeCount, internalCount, leafCount, leafScale, feat, thr, leaves } = model;
  const nodeCount = internalCount + leafCount;
  const trees: Tree[] = [];
  for (let t = 0; t < treeCount; t++) {
    const iOff = t * internalCount;
    const lOff = t * leafCount;
    const feature = new Array<number>(nodeCount);
    const threshold = new Array<number>(nodeCount);
    const left = new Array<number>(nodeCount);
    const right = new Array<number>(nodeCount);
    const value = new Array<number>(nodeCount);
    for (let i = 0; i < internalCount; i++) {
      feature[i] = feat[iOff + i]!;
      threshold[i] = thr[iOff + i]!;
      left[i] = (i << 1) + 1;
      right[i] = (i << 1) + 2;
      value[i] = 0;
    }
    for (let i = 0; i < leafCount; i++) {
      const idx = internalCount + i;
      feature[idx] = -1;
      threshold[idx] = 0;
      left[idx] = 0;
      right[idx] = 0;
      value[idx] = leaves[lOff + i]! * leafScale;
    }
    trees.push({ feature, threshold, left, right, value });
  }
  return trees;
}

/** Fast integer leaf sum on pre-rounded Float32Array features (zero Math.fround, zero Math.exp). */
export function predictIntScoreF32(model: Model, f: Float32Array): number {
  const { treeCount, depth, internalCount, leafCount, feat, thr, leaves } = model;
  let intScore = 0;
  if (depth === 3) {
    for (let t = 0, iOff = 0, lOff = 0; t < treeCount; t++, iOff += 7, lOff += 8) {
      let n = f[feat[iOff]!]! > thr[iOff]! ? 2 : 1;
      n = (n << 1) + 1 + (f[feat[iOff + n]!]! > thr[iOff + n]! ? 1 : 0);
      n = (n << 1) + 1 + (f[feat[iOff + n]!]! > thr[iOff + n]! ? 1 : 0);
      intScore += leaves[lOff + n - 7]!;
    }
    return intScore;
  }
  if (depth === 4) {
    for (let t = 0, iOff = 0, lOff = 0; t < treeCount; t++, iOff += 15, lOff += 16) {
      let n = f[feat[iOff]!]! > thr[iOff]! ? 2 : 1;
      n = (n << 1) + 1 + (f[feat[iOff + n]!]! > thr[iOff + n]! ? 1 : 0);
      n = (n << 1) + 1 + (f[feat[iOff + n]!]! > thr[iOff + n]! ? 1 : 0);
      n = (n << 1) + 1 + (f[feat[iOff + n]!]! > thr[iOff + n]! ? 1 : 0);
      intScore += leaves[lOff + n - 15]!;
    }
    return intScore;
  }
  for (let t = 0, iOff = 0, lOff = 0; t < treeCount; t++, iOff += internalCount, lOff += leafCount) {
    let n = 0;
    for (let d = 0; d < depth; d++) {
      n = (n << 1) + 1 + (f[feat[iOff + n]!]! > thr[iOff + n]! ? 1 : 0);
    }
    intScore += leaves[lOff + n - internalCount]!;
  }
  return intScore;
}

const f32Scratch = new Float32Array(32);

/** Raw log-odds score before sigmoid. */
export function predictLogit(model: Model, features: ArrayLike<number>): number {
  let f: Float32Array;
  if (features instanceof Float32Array) {
    f = features;
  } else {
    for (let i = 0; i < features.length; i++) f32Scratch[i] = features[i]!;
    f = f32Scratch;
  }
  return model.base + predictIntScoreF32(model, f) * model.leafScale;
}

/** Probability from 0 to 1 that the candidate is sensitive. */
export function predict(model: Model, features: ArrayLike<number>): number {
  return 1 / (1 + Math.exp(-predictLogit(model, features)));
}
