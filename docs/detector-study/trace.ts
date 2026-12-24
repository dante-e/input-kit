// Prints what each detector stage does with the walkthrough examples in index.html, as JSON.
// npx tsx docs/detector-study/trace.ts <checkout>   (a directory that contains src/)
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.argv[2] ?? '.');
const load = (path: string) => import(pathToFileURL(resolve(root, 'src/core', path)).href);

const { createSource } = await load('input.ts');
const { collectRuleFindings } = await load('detection/orchestration.ts');
const { extractCandidates } = await load('detection/ml/candidates.ts');
const { scoreContextGateSlice, predictContextNet } = await load('detection/ml/context-net.ts');
const { extractFeatures } = await load('detection/ml/features.ts');
const { predictHybridProb, ML_THRESHOLD } = await load('detection/ml/index.ts');
const { predict } = await load('detection/ml/infer.ts');
const { CONTEXT_NET } = await load('detection/ml/nn-weights.ts');
const { MODEL } = await load('detection/ml/weights.ts');
const { createDefaultCleanupOptions, runPipeline } = await load('pipeline.ts');
const { createEmptyReplacementMap, createEmptyReviewRules } = await load('review.ts');

const examples: Array<[name: string, content: string]> = [
  ['returns.json', '{"customerName":"王小明","status":"退货申请","itemCount":3}'],
  ['case.log', 'INFO request street=45 Walnut Rd confirmed=true'],
  ['login.log', 'INFO user=Alice Login Failed status=500'],
  ['customer.json', '{"customer":{"name":"Rose"}}'],
  ['product.json', '{"product":{"name":"Rose"}}'],
  ['store.json', '{"store":{"name":"Rose"}}'],
  ['courier.json', '{"recipient":"سلمى حسن","message":"تم التوصيل","attempt":2}'],
  ['change.ts', 'export const customer = "cust_92a8f1b";'],
];

const round = (x: number) => Math.round(x * 1000) / 1000;

console.log(JSON.stringify(examples.map(([name, content]) => {
  const source = createSource({ id: name, name, content, origin: 'paste' });
  const { findings, regions } = collectRuleFindings([source], createEmptyReviewRules());
  const candidates = extractCandidates(
    regions.filter((r: { target: string }) => r.target === 'content'), findings,
  ).map((c: { value: string; key: string; leftCtx: string; rightCtx: string }) => {
    const features = Float32Array.from(extractFeatures(c));
    const { value, key, leftCtx: left, rightCtx: right } = c;
    const gate = scoreContextGateSlice(CONTEXT_NET, left, 0, left.length, value, right, 0, right.length, features);
    if (gate < CONTEXT_NET.gateLogitThreshold) return { value, key, stage: 'filter' };
    const score = predictHybridProb(left, value, right, features);
    return {
      value, key, stage: score < ML_THRESHOLD ? 'cutoff' : 'found',
      network: round(predictContextNet(CONTEXT_NET, left, value, right, features)),
      trees: round(predict(MODEL, [...features])),
      score: round(score),
    };
  });
  const result = runPipeline({
    revision: 1, sources: [source], rules: createEmptyReviewRules(), outputFormat: 'plain',
    cleanup: createDefaultCleanupOptions(), replacementMap: createEmptyReplacementMap(), experimentalMl: true,
  });
  return {
    name, content, rules: findings.length, candidates, output: result.outputText,
    marks: result.outputHighlights.map((h: { start: number; end: number; kind: string }) => [h.start, h.end, h.kind]),
  };
}), null, 1));
