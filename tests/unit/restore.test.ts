import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { createPaymentExampleSources, createSource } from '../../src/core/input.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import { restoreReply } from '../../src/core/restore.ts';
import { createEmptyReplacementMap, createEmptyReviewRules } from '../../src/core/review.ts';
import type { FindingCategory, ReplacementMapState, ReviewRules } from '../../src/core/types.ts';

const SUGGESTED: FindingCategory[] = [
  'possible_credential', 'ip_address', 'user_dir', 'hostname', 'phone', 'identifier',
];

function maskEverything(): ReviewRules {
  const rules = createEmptyReviewRules();
  for (const category of SUGGESTED) rules.categoryDecisions[category] = 'mask';
  return rules;
}

function mask(content: string, rules = maskEverything(), map?: ReplacementMapState) {
  return runPipeline({
    revision: 1,
    sources: [createSource({ content, origin: 'paste' })],
    rules,
    cleanup: createDefaultCleanupOptions(),
    outputFormat: 'plain',
    replacementMap: map ?? createEmptyReplacementMap(),
  });
}

function mapOf(values: Record<string, string>): ReplacementMapState {
  const map = createEmptyReplacementMap();
  for (const [label, value] of Object.entries(values)) map.originals![label] = { value };
  return map;
}

const restore = (reply: string, map: ReplacementMapState) => restoreReply(reply, map).text;

describe('restoreReply', () => {
  test('finds labels in prose, code and Markdown', () => {
    const map = mapOf({ ORDER_1: 'ORD-8841', EMAIL_1: 'maya@example.com' });
    expect(restore('`ORDER_1` failed. **ORDER_1**, ORDER\\_1 and ORDER_1\'s owner EMAIL_1.', map)).toBe(
      '`ORD-8841` failed. **ORD-8841**, ORD-8841 and ORD-8841\'s owner maya@example.com.',
    );
  });

  test('leaves other words alone', () => {
    const map = mapOf({ ORDER_1: 'ORD-8841' });
    const text = 'ORDER_10 ORDER_2 MY_ORDER_1 order_1 constructor __proto__ toString';
    expect(restoreReply(text, map)).toEqual({ text, restored: [] });
  });

  test('does not scan restored values again', () => {
    expect(restore('A_1 B_1', mapOf({ A_1: 'B_1 $& $1', B_1: 'A_1' }))).toBe('B_1 $& $1 A_1');
  });

  test('reports where the values are', () => {
    const { text, restored } = restoreReply('x ORDER_1 y ORDER_1', mapOf({ ORDER_1: 'ORD-8841' }));
    expect(restored.map(({ start, end }) => text.slice(start, end))).toEqual(['ORD-8841', 'ORD-8841']);
  });

  test('restores a renamed label with spaces, and the label it had before', () => {
    const first = mask('contact maya@example.com');
    const rules = maskEverything();
    rules.customLabels = { 'email:maya@example.com': 'the customer (1)' };
    const second = mask('contact maya@example.com', rules, first.replacementMap);
    expect(second.outputText).toBe('contact the customer (1)');
    expect(restore('Tell the customer (1), EMAIL_1.', second.replacementMap)).toBe(
      'Tell maya@example.com, maya@example.com.',
    );
  });

  test('does not guess when one label stands for two values', () => {
    const rules = maskEverything();
    rules.customLabels = { 'email:a@example.com': 'PERSON', 'email:b@example.com': 'PERSON' };
    const { replacementMap } = mask('a@example.com b@example.com a@example.com', rules);
    expect(restore('Ask PERSON', replacementMap)).toBe('Ask PERSON');
  });

  test('keeps JSON valid', () => {
    const json = '{"customer_id":88412345,"note":"password=\\"a b\\"","private_key":"line 1\\nline 2"}';
    const rules = maskEverything();
    rules.customFields = [{ id: '1', fieldName: 'customer_id', labelPrefix: 'CUSTOMER' }];
    const { outputText, replacementMap } = mask(json, rules);
    expect(outputText).toContain('"customer_id":"CUSTOMER_1"');
    expect(JSON.parse(restore(outputText, replacementMap))).toEqual(JSON.parse(json));
    // The label also needs its value in a sentence.
    expect(restore('Look up CUSTOMER_1.', replacementMap)).toBe('Look up 88412345.');
  });

  test('gives back values without the color codes that were inside them', () => {
    const { replacementMap } = mask('user=\x1b[32mmaya\x1b[0m@example.com');
    expect(Object.values(replacementMap.originals!).map((o) => o.value).join()).not.toContain('\x1b');
  });

  test('stays fast with many labels', () => {
    const values: Record<string, string> = {};
    for (let i = 1; i <= 20_000; i++) values[`ID_${i}`] = `value-${i}`;
    const reply = Array.from({ length: 20_000 }, (_, i) => `see ID_${i + 1}`).join('\n');
    const start = performance.now();
    expect(restoreReply(reply, mapOf(values)).restored).toHaveLength(20_000);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('masking and restoring gives back the input', () => {
  const samples: Record<string, string> = {
    log: 'at=10.1.2.3 user=/Users/maya/app host=pay.example.com order=ORD-8841\nAuthorization: Bearer abc.def-ghi_123456\npostgres://maya:s3cr3t-pass@db.example.com:5432/shop',
    overlap: 'GET https://maya:hunter2pass@pay.example.com/orders/ORD-8841?token=abcdef123456 from 10.1.2.3',
    dev: readFileSync(new URL('../../ml/data/dev.txt', import.meta.url), 'utf8').replace(/[«»]/g, ''),
  };
  for (const source of createPaymentExampleSources()) samples[source.name] = source.content;

  test.each(Object.entries(samples))('%s', (_name, content) => {
    const { outputText, replacementMap, summary } = mask(content);
    expect(summary.totalReplacements).toBeGreaterThan(0);
    expect(outputText).not.toBe(content);
    expect(restore(outputText, replacementMap)).toBe(content);
  });
});
