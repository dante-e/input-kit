/**
 * Quantized gradient-boosted trees packed into flat typed arrays.
 * Supports both leaf-wise trees (HistGradientBoostingClassifier: flat node arrays
 * with per-node feature/left/right/threshold/leaf) and legacy complete depth-D trees.
 */
export interface PackedModelData {
  treeCount: number;
  depth?: number;
  /** Number of nodes in each tree (present for leaf-wise trees). */
  nodeCounts?: number[];
  base: number;
  leafScale: number;
  /** Per-feature dequantization [lo, scale] for uint16 thresholds */
  thrLo: number[];
  thrScale: number[];
  /**
   * Leaf-wise Base64 bytes: [feat: u8 * N] [left: u8 * N] [right: u8 * N] [thrCode: u16le * N] [leaf: i8 * N]
   * Complete-tree Base64 bytes: [feat: u8 * T*I] [thrCode: u16le * T*I] [leaf: i8 * T*L]
   */
  data: string;
}

export interface Model {
  treeCount: number;
  leafWise: boolean;
  depth: number;
  internalCount: number;
  leafCount: number;
  treeOffsets: Uint32Array;
  nodeCounts: Uint8Array;
  base: number;
  leafScale: number;
  feat: Uint8Array;
  left: Uint8Array;
  right: Uint8Array;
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
  const { treeCount, base, leafScale, thrLo, thrScale, data } = packed;
  const bytes = decodeBase64(data);

  if (packed.nodeCounts) {
    const nodeCounts = Uint8Array.from(packed.nodeCounts);
    const treeOffsets = new Uint32Array(treeCount);
    let totalNodes = 0;
    for (let t = 0; t < treeCount; t++) {
      treeOffsets[t] = totalNodes;
      totalNodes += nodeCounts[t]!;
    }
    const feat = bytes.subarray(0, totalNodes);
    const left = bytes.subarray(totalNodes, totalNodes * 2);
    const right = bytes.subarray(totalNodes * 2, totalNodes * 3);
    const thr = new Float32Array(totalNodes);
    let p = totalNodes * 3;
    for (let i = 0; i < totalNodes; i++) {
      const code = bytes[p]! | (bytes[p + 1]! << 8);
      p += 2;
      const f = feat[i]!;
      thr[i] = f === 255 ? 0 : Math.fround(thrLo[f]! + code * thrScale[f]!);
    }
    const leaves = new Int8Array(bytes.buffer, bytes.byteOffset + p, totalNodes);
    return {
      treeCount,
      leafWise: true,
      depth: 0,
      internalCount: 0,
      leafCount: 0,
      treeOffsets,
      nodeCounts,
      base,
      leafScale,
      feat,
      left,
      right,
      thr,
      leaves,
    };
  }

  const depth = packed.depth ?? 3;
  const internalCount = (1 << depth) - 1;
  const leafCount = 1 << depth;
  const totalInternal = treeCount * internalCount;
  const totalLeaves = treeCount * leafCount;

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

  return {
    treeCount,
    leafWise: false,
    depth,
    internalCount,
    leafCount,
    treeOffsets: new Uint32Array(0),
    nodeCounts: new Uint8Array(0),
    base,
    leafScale,
    feat,
    left: new Uint8Array(0),
    right: new Uint8Array(0),
    thr,
    leaves,
  };
}

/** Convert packed flat trees back into parallel-array Tree objects for visualization. */
export function unpackTrees(model: Model): Tree[] {
  const { treeCount, leafWise, leafScale, feat, left, right, thr, leaves } = model;
  const trees: Tree[] = [];
  if (leafWise) {
    for (let t = 0; t < treeCount; t++) {
      const off = model.treeOffsets[t]!;
      const count = model.nodeCounts[t]!;
      const feature = new Array<number>(count);
      const threshold = new Array<number>(count);
      const lArr = new Array<number>(count);
      const rArr = new Array<number>(count);
      const value = new Array<number>(count);
      for (let i = 0; i < count; i++) {
        const idx = off + i;
        const fi = feat[idx]!;
        if (fi === 255) {
          feature[i] = -1;
          threshold[i] = 0;
          lArr[i] = 0;
          rArr[i] = 0;
          value[i] = leaves[idx]! * leafScale;
        } else {
          feature[i] = fi;
          threshold[i] = thr[idx]!;
          lArr[i] = left[idx]!;
          rArr[i] = right[idx]!;
          value[i] = 0;
        }
      }
      trees.push({ feature, threshold, left: lArr, right: rArr, value });
    }
    return trees;
  }

  const { internalCount, leafCount } = model;
  const nodeCount = internalCount + leafCount;
  for (let t = 0; t < treeCount; t++) {
    const iOff = t * internalCount;
    const lOff = t * leafCount;
    const feature = new Array<number>(nodeCount);
    const threshold = new Array<number>(nodeCount);
    const lArr = new Array<number>(nodeCount);
    const rArr = new Array<number>(nodeCount);
    const value = new Array<number>(nodeCount);
    for (let i = 0; i < internalCount; i++) {
      feature[i] = feat[iOff + i]!;
      threshold[i] = thr[iOff + i]!;
      lArr[i] = (i << 1) + 1;
      rArr[i] = (i << 1) + 2;
      value[i] = 0;
    }
    for (let i = 0; i < leafCount; i++) {
      const idx = internalCount + i;
      feature[idx] = -1;
      threshold[idx] = 0;
      lArr[idx] = 0;
      rArr[idx] = 0;
      value[idx] = leaves[lOff + i]! * leafScale;
    }
    trees.push({ feature, threshold, left: lArr, right: rArr, value });
  }
  return trees;
}

/** Fast integer leaf sum on pre-rounded Float32Array features (zero Math.fround, zero Math.exp). */
export function predictIntScoreF32(model: Model, f: Float32Array): number {
  const { treeCount, leafWise, feat, thr, leaves } = model;
  let intScore = 0;

  if (leafWise) {
    const { treeOffsets, left, right } = model;
    for (let t = 0; t < treeCount; t++) {
      const off = treeOffsets[t]!;
      let n = 0;
      while (true) {
        const idx = off + n;
        const fi = feat[idx]!;
        if (fi === 255) {
          intScore += leaves[idx]!;
          break;
        }
        n = f[fi]! <= thr[idx]! ? left[idx]! : right[idx]!;
      }
    }
    return intScore;
  }

  const { depth, internalCount, leafCount } = model;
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

const f32Scratch = new Float32Array(64);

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
