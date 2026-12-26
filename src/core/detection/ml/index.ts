import type { RawFinding } from '../../types.ts';
import { makeRawFindingFromJsonLeaf } from '../json.ts';
import type { SearchRegion, TextSpanMatch } from '../shared.ts';
import { forEachCandidate, type Candidate } from './candidates.ts';
import { predictContextNetLogitSlice, scoreContextGateSlice } from './context-net.ts';
import {
  FEATURE_NAMES,
  KEY_ID,
  KEY_NAME,
  KEY_OBJECT_PARENT,
  KEY_PERSONAL,
  KEY_SAFE,
  KEY_SECRET,
  extractFeaturesInto,
  getKeyFlags,
} from './features.ts';
import { predictIntScoreF32 } from './infer.ts';
import { inferMlLabel } from './label.ts';
import { CONTEXT_NET } from './nn-weights.ts';
import { MODEL } from './weights.ts';

/** Operating thresholds for the two-stage ContextNet + GBDT hybrid ensemble. */
export const mlCutoffs = {
  /** Mask a value with this score or more. */
  hide: 0.5,
  /** Between this score and `hide`, flag as `needsReview`: visible until the user clicks. */
  suggest: 0.04,
};
export const ML_REASON = 'Looks sensitive (experimental model)';

/** Fallback probability weights when calibrated logit blend weights are absent. */
export const NN_WEIGHT = 0.5;
export const GBDT_WEIGHT = 0.5;

const scratchFeatures = new Float32Array(FEATURE_NAMES.length);

function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

function blendScores(nnLogit: number, gbdtLogit: number): number {
  if (CONTEXT_NET.nnLogitWeight !== 0 || CONTEXT_NET.gbdtLogitWeight !== 0) {
    return sigmoid(
      CONTEXT_NET.nnLogitWeight * nnLogit +
        CONTEXT_NET.gbdtLogitWeight * gbdtLogit +
        CONTEXT_NET.blendBias,
    );
  }
  return NN_WEIGHT * sigmoid(nnLogit) + GBDT_WEIGHT * sigmoid(gbdtLogit);
}

/** Calibrated logit-space (or probability fallback) blend on slice indices (zero allocations). */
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
  return blendScores(nnLogit, gbdtLogit);
}

/** Calibrated blend from pre-sliced context strings (used by tests & eval). */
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
  extractFeaturesInto(
    c.value,
    getKeyFlags(c.key),
    c.explicit,
    scratchFeatures,
    c.leftCtx,
    0,
    c.leftCtx.length,
    c.rightCtx,
    0,
    c.rightCtx.length,
  );
  const gateScore = scoreContextGateSlice(
    CONTEXT_NET, c.leftCtx, 0, c.leftCtx.length, c.value, c.rightCtx, 0, c.rightCtx.length, scratchFeatures,
  );
  if (gateScore < CONTEXT_NET.gateLogitThreshold) {
    return sigmoid(gateScore);
  }
  return predictHybridProb(c.leftCtx, c.value, c.rightCtx, scratchFeatures);
}

/** Score everything the rules missed using the two-stage ContextNet + GBDT cascade. */
export function scanMlCandidates(
  regions: SearchRegion[],
  existing: RawFinding[],
  benignSkips: RawFinding[] = [],
  /** False where only confident finds are useful, such as code */
  canSuggest: (sourceId: string) => boolean = () => true,
): RawFinding[] {
  const known = new Map<string, RawFinding>();
  for (let i = 0; i < existing.length; i++) {
    const f = existing[i]!;
    if (!known.has(f.matchValue)) known.set(f.matchValue, f);
  }

  const coveredInput = benignSkips.length > 0 ? existing.concat(benignSkips) : existing;
  const gateThr = CONTEXT_NET.gateLogitThreshold;
  const features = new Float32Array(FEATURE_NAMES.length);
  const out: RawFinding[] = [];

  forEachCandidate(
    regions,
    coveredInput,
    (region, start, end, value, key, keyFlags, explicit, lText, lStart, lEnd, rText, rStart, rEnd) => {
      extractFeaturesInto(value, keyFlags, explicit, features, lText, lStart, lEnd, rText, rStart, rEnd);
      // Stage 1: fast linear context gate rejects harmless prose in ~100ns
      // A field name such as `customerName` always deserves the full model, whatever the quick gate thinks.
      const telling = explicit && (keyFlags & (KEY_PERSONAL | KEY_SECRET | KEY_NAME | KEY_ID)) !== 0 && (keyFlags & KEY_SAFE) === 0;
      if (!telling && scoreContextGateSlice(CONTEXT_NET, lText, lStart, lEnd, value, rText, rStart, rEnd, features) < gateThr) {
        return;
      }
      // Stage 2: deep ContextNet + quantized GBDT calibrated hybrid score
      const gbdtLogit = MODEL.base + predictIntScoreF32(MODEL, features) * MODEL.leafScale;
      const nnLogit = predictContextNetLogitSlice(
        CONTEXT_NET, lText, lStart, lEnd, value, rText, rStart, rEnd, features,
      );
      const prob = blendScores(nnLogit, gbdtLogit);

      // Unknown parent of a JSON `name` field (e.g. `{"acmeWidget":{"name":"Rose"}}`):
      // neither a recognized person parent nor a recognized object parent -> ask for review.
      const isUnknownNameParent =
        region.leaf?.parentKey !== undefined &&
        /^name$/i.test(region.leaf.keyName ?? '') &&
        (keyFlags & (KEY_NAME | KEY_OBJECT_PARENT)) === 0;

      // The name of a thing, such as `{"brand":{"name":"Linen Studio"}}`
      const isObjectName = region.leaf !== undefined && /^name$/i.test(region.leaf.keyName ?? '') && (keyFlags & (KEY_NAME | KEY_OBJECT_PARENT)) === KEY_OBJECT_PARENT;

      let needsReview = false;
      if (prob < mlCutoffs.hide) {
        if (prob < mlCutoffs.suggest || !(isUnknownNameParent || canSuggest(region.sourceId))) return;
        needsReview = true;
      } else if (isUnknownNameParent || isObjectName || (/^\d+$/.test(value) && /^id$/i.test(region.leaf?.keyName ?? key))) {
        // A number under a bare `id` is often an order number, and those must stay readable.
        needsReview = true;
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
        needsReview,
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
      // Only confident (non-review) detections seed `known` so uncertain sightings never downgrade later ones.
      if (!needsReview && (!seed || seed.needsReview)) known.set(value, finding);
      out.push(finding);
    },
  );
  return out;
}
