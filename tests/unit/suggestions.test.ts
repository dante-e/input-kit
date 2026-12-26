import { afterEach, describe, expect, it } from 'vitest';
import { mlCutoffs } from '../../src/core/detection/ml/index.ts';
import { createSource } from '../../src/core/input.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import { createEmptyReplacementMap, createEmptyReviewRules, makeDecisionKey } from '../../src/core/review.ts';
import type { ResolvedFinding } from '../../src/core/types.ts';

const saved = { ...mlCutoffs };
afterEach(() => Object.assign(mlCutoffs, saved));

function run(texts: string | string[], rules = createEmptyReviewRules(), name = 'app.log') {
  return runPipeline({
    revision: 1,
    sources: [texts].flat().map((content, i) => createSource({ name: `${i}-${name}`, content, origin: 'paste' })),
    rules,
    cleanup: createDefaultCleanupOptions(),
    outputFormat: 'plain',
    replacementMap: createEmptyReplacementMap(),
  });
}
const waiting = (findings: ResolvedFinding[]) => findings.filter((f) => f.action === 'keep' && !f.userOverride);
const keyOf = (f: ResolvedFinding) => makeDecisionKey(f.category, f.lookupKey);

/** Nothing is hidden by the model, so every model find is a suggestion. This does not depend on the exact scores. */
const suggestAll = () => Object.assign(mlCutoffs, { hide: 2, suggest: 0.15 });

describe('suggestions', () => {
  it('suggests a value that the model is unsure about, and leaves it visible', () => {
    suggestAll();
    const { outputText, resolvedFindings } = run('INFO customer=cust_92a8f1b done');
    expect(outputText).toContain('cust_92a8f1b');
    expect(waiting(resolvedFindings).map((f) => f.matchValue)).toEqual(['cust_92a8f1b']);
  });

  it('does not suggest unsure values in code', () => {
    suggestAll();
    expect(waiting(run('const customer = "cust_92a8f1b";\nexport function a() {\n  return customer;\n}\n', undefined, 'a.ts').resolvedFindings)).toEqual([]);
  });

  it('counts a repeated value once', () => {
    suggestAll();
    const { summary, resolvedFindings } = run('INFO customer=cust_92a8f1b done\nWARN customer=cust_92a8f1b done');
    expect(waiting(resolvedFindings)).toHaveLength(2);
    expect(summary.unreviewedValues).toBe(1);
  });

  it('gives one value one identity when the model labels its copies differently', () => {
    suggestAll();
    const { resolvedFindings } = run('INFO customer=qx92a8f1b done\nINFO session=qx92a8f1b done');
    expect(resolvedFindings).toHaveLength(2);
    expect(new Set(resolvedFindings.map(keyOf)).size).toBe(1);
  });

  it('hides every copy after one click, also where the model found nothing', () => {
    suggestAll();
    const texts = [
      'INFO customer=cust_92a8f1b done\nnothing to see at cust_92a8f1b today, xcust_92a8f1b',
      'lonely cust_92a8f1b, here',
    ];
    const before = run(texts);
    const rules = createEmptyReviewRules();
    rules.valueDecisions[keyOf(waiting(before.resolvedFindings)[0]!)] = 'mask';
    const { outputText, resolvedFindings } = run(texts, rules);
    expect(outputText.replace('xcust_92a8f1b', '')).not.toContain('cust_92a8f1b');
    expect(outputText.match(/CUSTOMER_1/g)).toHaveLength(3);
    // Another value that contains the chosen one keeps its own suggestion.
    expect(outputText).toContain('xcust_92a8f1b');
    expect(waiting(resolvedFindings).filter((f) => f.matchValue === 'cust_92a8f1b')).toEqual([]);
  });

  it('hides short values and names with accents after a click', () => {
    suggestAll();
    for (const name of ['bob', 'Élodie']) {
      const text = `session opened for user ${name} by cron\nbye ${name}. ${name}x`;
      const found = waiting(run(text).resolvedFindings).find((f) => f.matchValue === name);
      expect(found, name).toBeDefined();
      const rules = createEmptyReviewRules();
      rules.valueDecisions[keyOf(found!)] = 'mask';
      expect(run(text, rules).outputText).toMatch(new RegExp(`user USER_1 by cron\\nbye USER_1\\. ${name}x$`));
    }
  });

  it('keeps a decision when a later input labels the value differently', () => {
    suggestAll();
    const text = 'INFO session=qx92a8f1b done';
    const rules = createEmptyReviewRules();
    rules.valueDecisions[keyOf(waiting(run(text).resolvedFindings)[0]!)] = 'keep';
    const { summary, outputText } = run(['INFO customer=qx92a8f1b done', text], rules);
    expect(outputText).toContain('customer=qx92a8f1b');
    expect(summary.unreviewedValues).toBe(0);
  });

  it('never lets a suggestion block a mask', () => {
    // The password is first seen encoded. The model is unsure about its plain copy.
    Object.assign(mlCutoffs, { suggest: 0 });
    const payload = Buffer.from('{"name":"Oskar Nyman","password":"Fjord!2291x"}').toString('base64');
    expect(run(`token=${payload}\nretry with Fjord!2291x failed`).outputText).not.toContain('Fjord');
    expect(run('INFO customer=cust_92a8f1b done\nnothing to see at cust_92a8f1b today').outputText).not.toContain('cust_92a8f1b');
  });
});
