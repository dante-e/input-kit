import type { Tree } from '../../src/core/detection/ml/infer.ts';

/** Every node visited on the way down, ending at a leaf. Same rule as infer.ts. */
export function walk(tree: Tree, features: number[]): number[] {
  const path = [0];
  for (let n = 0; tree.feature[n]! >= 0; path.push(n)) {
    n = Math.fround(features[tree.feature[n]!]!) <= tree.threshold[n]! ? tree.left[n]! : tree.right[n]!;
  }
  return path;
}
