import type { RawFinding } from '../../types.ts';
import { makeRawFindingFromJsonLeaf } from '../json.ts';
import type { SearchRegion, TextSpanMatch } from '../shared.ts';
import { forEachCandidate, type Candidate } from './candidates.ts';
import { predictContextNetLogitSlice, scoreContextGateSlice } from './context-net.ts';
import { FEATURE_NAMES, extractFeaturesInto, getKeyFlags } from './features.ts';
import { predictIntScoreF32 } from './infer.ts';
import { inferMlLabel } from './label.ts';
import { CONTEXT_NET } from './nn-weights.ts';
import { MODEL } from './weights.ts';

/** Operating threshold for the two-stage ContextNet + GBDT hybrid ensemble. */
export const ML_THRESHOLD = 0.4;
export const ML_REASON = 'Looks sensitive (experimental model)';

/** Equal probability blend so either expert's strong confidence isn't vetoed by the other. */
export const NN_WEIGHT = 0.5;
export const GBDT_WEIGHT = 0.5;

const scratchFeatures = new Float32Array(FEATURE_NAMES.length);

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** Calibrated 50/50 probability blend on slice indices (zero string allocations). */
export function predictHybridProbSlice(
  lText: string,
  lStart: number,
  lEnd: number,
  value: string,
  rText: string,
  rStart: number,
  rEnd: number,
  features: Float32Array,
): number {
  const gbdtLogit = MODEL.base + predictIntScoreF32(MODEL, features) * MODEL.leafScale;
  const nnLogit = predictContextNetLogitSlice(
    CONTEXT_NET, lText, lStart, lEnd, value, rText, rStart, rEnd, features,
  );
  return NN_WEIGHT * sigmoid(nnLogit) + GBDT_WEIGHT * sigmoid(gbdtLogit);
}

/** Calibrated 50/50 probability blend from pre-sliced context strings (used by tests & eval). */
export function predictHybridProb(
  leftCtx: string,
  value: string,
  rightCtx: string,
  features: Float32Array,
): number {
  return predictHybridProbSlice(
    leftCtx, 0, leftCtx.length, value, rightCtx, 0, rightCtx.length, features,
  );
}

/** End-to-end two-stage hybrid probability for one candidate (matches scanMlCandidates). */
export function predictHybrid(
  c: Pick<Candidate, 'value' | 'key' | 'explicit' | 'leftCtx' | 'rightCtx'>,
): number {
  extractFeaturesInto(c.value, getKeyFlags(c.key), c.explicit, scratchFeatures);
  const gateScore = scoreContextGateSlice(
    CONTEXT_NET, c.leftCtx, 0, c.leftCtx.length, c.value, c.rightCtx, 0, c.rightCtx.length, scratchFeatures,
  );
  if (gateScore < CONTEXT_NET.gateLogitThreshold) {
    return sigmoid(gateScore);
  }
  return predictHybridProb(c.leftCtx, c.value, c.rightCtx, scratchFeatures);
}

/** Score everything the rules missed using the two-stage ContextNet + GBDT cascade. */
export function scanMlCandidates(regions: SearchRegion[], existing: RawFinding[]): RawFinding[] {
  const known = new Map<string, RawFinding>();
  for (let i = 0; i < existing.length; i++) {
    const f = existing[i]!;
    if (!known.has(f.matchValue)) known.set(f.matchValue, f);
  }

  const gateThr = CONTEXT_NET.gateLogitThreshold;
  const features = new Float32Array(FEATURE_NAMES.length);
  const out: RawFinding[] = [];

  forEachCandidate(
    regions,
    existing,
    (region, start, end, value, key, keyFlags, explicit, lText, lStart, lEnd, rText, rStart, rEnd) => {
      extractFeaturesInto(value, keyFlags, explicit, features);
      // Stage 1: fast linear context gate rejects ~93% of harmless prose in ~100ns
      if (scoreContextGateSlice(CONTEXT_NET, lText, lStart, lEnd, value, rText, rStart, rEnd, features) < gateThr) {
        return;
      }
      // Stage 2: deep ContextNet + quantized GBDT hybrid probability blend
      if (predictHybridProbSlice(lText, lStart, lEnd, value, rText, rStart, rEnd, features) < ML_THRESHOLD) {
        return;
      }
      const seed = known.get(value);
      const inferred = seed
        ? undefined
        : inferMlLabel(value, key, keyFlags, lText.slice(lStart, lEnd), rText.slice(rStart, rEnd));
      const match: TextSpanMatch = {
        start,
        end,
        category: seed?.category ?? inferred!.category,
        severity: 'suggest',
        needsReview: seed?.needsReview,
        reason: ML_REASON,
        matchValue: value,
        lookupKey: seed?.lookupKey ?? value,
        labelPrefix: seed?.labelPrefix ?? inferred!.labelPrefix,
        userDefined: false,
      };
      const id = `ml:${out.length}`;
      const { sourceId, target, leaf } = region;
      const finding = leaf
        ? makeRawFindingFromJsonLeaf(id, sourceId, target, leaf, match)
        : { ...match, id, sourceId, target };
      if (!seed) known.set(value, finding);
      out.push(finding);
    },
  );
  return out;
}
