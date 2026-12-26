import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluatePipeline } from '../../ml/pipeline-eval.ts';
import { labelSnippet, parseSnippets, readAnnotations } from '../../ml/snippets.ts';

describe('end-to-end masking evaluation', () => {
  it('counts each occurrence and requires every marked value for a complete snippet', () => {
    const report = evaluatePipeline([
      { name: 'a.log', text: '«a@example.net»\n«a@example.net»\n«ok»' },
      { name: 'b.log', text: '«a@example.net b@example.net»' },
    ]);
    expect(report).toMatchObject({
      positives: 2, marked: 4, gained: 0, lost: 0,
      rules: { masked: 3, missed: 1, complete: 1 },
      model: { masked: 3, missed: 1, complete: 1 },
      misses: { noCandidate: 1 },
    });
    expect(report.details).toEqual(['a.log:3:1 missed (no candidate)']);
  });

  it('distinguishes incomplete masks, excess characters, and unrelated masks', () => {
    const report = evaluatePipeline([
      { name: 'a.log', text: 'email=«ops@example.net suffix»' },
      { name: 'b.log', text: 'email=«ops»@example.net' },
      { name: 'c.log', text: 'email=one@example.net email=two@example.net' },
      { name: 'file@example.net', text: 'INFO status=200' },
    ]);
    expect(report.model).toMatchObject({
      masked: 1, partial: 1, complete: 1, extraMasks: 2, controlsMasked: 1, overreach: 1,
    });
  });

  it('does not count a visible suggestion in code as protected', () => {
    const report = evaluatePipeline([{ name: 'a.ts', text: 'export const customer = "«cust_92a8f1b»";' }]);
    expect(report.rules.missed).toBe(1);
    expect(report.model).toMatchObject({ review: 1, masked: 0, missed: 0, complete: 0 });
    expect(report.details).toEqual(['a.ts:1:26 review']);
  });

  it('uses raw source offsets for JSON escapes before and inside labels, JSON numbers and ANSI', () => {
    const json = {
      name: 'a.json',
      text: String.raw`{"note":"line\n«tom\u0040example.com» and «anna@example.com»","customerName":"«\u5f20\u4f1f»","id":«783151»}`,
    };
    const log = { name: 'b.log', text: 'INFO email=«sa\x1b[31mm\x1b[0m@example.com»' };
    // A rule finds the name by its field, so only the number is left for the model
    expect(labelSnippet(json).candidates.filter((c) => c.hit >= 0).map((c) => c.candidate.value))
      .toEqual(['783151']);
    const report = evaluatePipeline([json, log]);
    expect(report.model).toMatchObject({ masked: 4, review: 1, partial: 0, missed: 0, complete: 1, extraMasks: 0, overreach: 0 });
    // A bare id beside a customer name is often an order ID, so it is only suggested
    expect(report.details).toEqual(['a.json:1:94 review']);
  });

  it('accepts either result for a value marked as a judgment call', () => {
    const report = evaluatePipeline([
      { name: 'a.log', text: 'email=⟦one@example.net⟧ status=⟦200⟧' },
      { name: 'b.log', text: 'email=«ops»⟦@example.net⟧' },
    ]);
    expect(report).toMatchObject({ positives: 1, marked: 1, details: [] });
    expect(report.model).toMatchObject({ masked: 1, extraMasks: 0, overreach: 0, controlsMasked: 0 });
  });

  it('rejects ambiguous or empty training labels', () => {
    for (const text of ['«oops', 'oops»', '«»', '«  »', '«a«b»c»', '⟦oops', '⟦⟧', '«a⟦b⟧c»']) {
      expect(() => readAnnotations({ name: 'x.log', text })).toThrow(/annotation/);
    }
    expect(() => parseSnippets('### broken.log')).toThrow(/filename/);
  });

  it('limits misses and unnecessary masks on the public diagnostic cases', () => {
    const cases = parseSnippets(readFileSync(new URL('../../ml/data/challenge.txt', import.meta.url), 'utf8'));
    const report = evaluatePipeline(cases);
    expect(report.marked).toBeGreaterThanOrEqual(48);
    expect(report.lost).toBe(0);
    expect(report.model.partial).toBe(0);
    expect(report.model.missed).toBeLessThanOrEqual(1);
    expect(report.model.masked).toBeGreaterThanOrEqual(report.marked - 3);
    expect(report.model.extraMasks).toBeLessThanOrEqual(3);
    expect(report.model.overreach).toBe(0);
  });

  it('handles complex log formats and gray-area benign controls cleanly', () => {
    const cases = parseSnippets(readFileSync(new URL('../../ml/data/complex.txt', import.meta.url), 'utf8'));
    const report = evaluatePipeline(cases);
    expect(report.marked).toBeGreaterThanOrEqual(45);
    expect(report.lost).toBe(0);
    expect(report.model.partial).toBe(0);
    expect(report.model.missed).toBeLessThanOrEqual(2);
    expect(report.model.controlsMasked).toBe(0);
    expect(report.model.extraMasks).toBeLessThanOrEqual(2);
    expect(report.model.overreach).toBe(0);
  });
});
