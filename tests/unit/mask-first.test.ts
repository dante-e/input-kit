import { describe, expect, it } from 'vitest';
import { createPaymentExampleSources, createSource } from '../../src/core/input.ts';
import { createDefaultCleanupOptions, runPipeline } from '../../src/core/pipeline.ts';
import { createEmptyReplacementMap, createEmptyReviewRules, makeDecisionKey } from '../../src/core/review.ts';
import type { SourceItem } from '../../src/core/types.ts';

const source = (content: string, name = 'app.log') => createSource({ name, content, origin: 'paste' });

function run(sources: SourceItem[], rules = createEmptyReviewRules()) {
  return runPipeline({
    revision: 1,
    sources,
    rules,
    cleanup: createDefaultCleanupOptions(),
    outputFormat: 'plain',
    replacementMap: createEmptyReplacementMap(),
  });
}
const output = (content: string, name?: string) => run([source(content, name)]).outputText;

describe('mask first', () => {
  it('masks the example without a decision', () => {
    const { outputText, summary } = run(createPaymentExampleSources());
    expect(outputText).not.toMatch(/ORD-8841|maya/);
    expect(summary.unresolvedCount).toBe(0);
  });

  it('masks what the model finds, including passwords', () => {
    expect(output('INFO customer=cust_92a8f1b done')).toBe('INFO customer=CUSTOMER_1 done');
    expect(output('{"xSessionHash":"9f8e7d6c5b4a3210"}', 'a.json')).not.toContain('9f8e7d6c5b4a3210');
  });

  it('shows a value again when the user keeps it', () => {
    const rules = createEmptyReviewRules();
    rules.valueDecisions[makeDecisionKey('identifier', 'cust_92a8f1b')] = 'keep';
    const text = 'INFO customer=cust_92a8f1b done, cust_92a8f1b';
    expect(run([source(text)], rules).outputText).toBe(text);
  });

  it('masks copies that the model does not notice on their own', () => {
    const { outputText } = run([
      source('INFO customer=cust_92a8f1b done\nnothing to see at cust_92a8f1b today, xcust_92a8f1b'),
      source('{"note":"see cust_92a8f1b","n":1}', 'note.json'),
    ]);
    expect(outputText.match(/CUSTOMER_1/g)).toHaveLength(3);
    expect(outputText).toContain('xcust_92a8f1b');
  });

  it('keeps addresses of this machine', () => {
    for (const text of ['dial tcp 127.0.0.1:5432 refused', 'listening on 0.0.0.0:80', 'connect ::1 failed']) {
      expect(output(text)).toBe(text);
    }
    expect(output('dial tcp 10.0.0.4:5432 refused')).toBe('dial tcp IP_1:5432 refused');
  });

  it('asks about copies of a short password', () => {
    const { outputText, summary } = run([source('password=admin\nINFO opened the admin page')]);
    expect(outputText).toBe('password=PASSWORD_1\nINFO opened the admin page');
    expect(summary.unresolvedCount).toBe(1);
  });

  it('leaves settings readable', () => {
    expect(output('DB_PASSWORD_ENABLED=yes')).toBe('DB_PASSWORD_ENABLED=yes');
  });
});

describe('code', () => {
  const code = [
    'import { readFile } from "node:fs/promises";',
    'export async function load(customerId: string) {',
    '  const customer = "cust_92a8f1b";',
    '  const password = "hunter2222";',
    '  return text.charCodeAt(customer);',
    '}',
  ].join('\n');

  it('masks what the rules find and only suggests what the model finds', () => {
    const src = source(code, 'load.ts');
    expect(src.format).toBe('code');
    const { outputText, summary } = run([src]);
    expect(outputText).toBe(code.replace('hunter2222', 'PASSWORD_1'));
    expect(summary.unresolvedCount).toBeGreaterThan(0);
  });

  it('masks a value that the model also finds in a log', () => {
    const { outputText } = run([source(code, 'load.ts'), source('INFO customer=cust_92a8f1b done')]);
    expect(outputText).not.toContain('cust_92a8f1b');
    expect(outputText).toContain('text.charCodeAt(customer)');
  });
});
