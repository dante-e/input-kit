// Usage: tsx ml/bench/latency.ts   (run it alone: other work skews the timing)
import { createSource } from '../../src/core/input.ts';
import { runPipeline, createDefaultCleanupOptions } from '../../src/core/pipeline.ts';
import { createEmptyReplacementMap, createEmptyReviewRules } from '../../src/core/review.ts';

function makeDenseLog(kb: number): string {
  let t = '';
  let i = 0;
  while (t.length < kb * 1024) {
    i++;
    t += `2026-12-19T21:55:${String(i % 60).padStart(2, '0')}Z INFO retry order=ORD-${1000 + (i % 250)} email=user${i % 100}@example.com customer=cust_${(i * 7919).toString(36)}a1 duration=142ms\n`;
  }
  return t;
}

function makeWordyLog(kb: number): string {
  const templates = [
    (i: number) => `2026-12-19T21:55:${String(i % 60).padStart(2, '0')}Z INFO [http-nio-8080-exec-${(i % 40) + 1}] com.acme.checkout.OrderService: Processing checkout request for store gateway, retrying upstream connection after timeout duration=${100 + (i % 900)}ms status=200\n`,
    (i: number) => `2026-12-19T21:55:${String(i % 60).padStart(2, '0')}Z WARN [worker-pool-${(i % 8) + 1}] org.example.auth.SessionValidator: Modifying existing session preferences for anonymous visitor on /docs/getting-started-with-oauth user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari/605.1.15"\n`,
    (i: number) => `2026-12-19T21:55:${String(i % 60).padStart(2, '0')}Z INFO [billing-exec-${(i % 16) + 1}] Finished batch job_1726408799000_${String(i % 9999).padStart(4, '0')} wrote ${100000 + i * 17} bytes commit=${(i * 2654435761 >>> 0).toString(16).padStart(8, '0')} event=updatePassword kind=YARN_AM_RM_TOKEN\n`,
    (i: number) => `2026-12-19T21:55:${String(i % 60).padStart(2, '0')}Z ERROR [main] order.go:${200 + (i % 500)} failed to load asset /static/assets/bundle_${i % 20}.js for customer=cust_${(i * 7919).toString(36)}a1 parent=${(i * 1234567).toString(16).padStart(12, '0')}abcd\n`,
  ];
  let t = '';
  let i = 0;
  while (t.length < kb * 1024) {
    t += templates[i % templates.length]!(i);
    i++;
  }
  return t;
}

const bench = (label: string, content: string) => {
  const run = (ml: boolean) => {
    const s = [createSource({ name: 'a.log', content, origin: 'paste' })];
    const a = performance.now();
    runPipeline({
      revision: 1,
      sources: s,
      rules: createEmptyReviewRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      replacementMap: createEmptyReplacementMap(),
      experimentalMl: ml,
    });
    return performance.now() - a;
  };
  for (let k = 0; k < 5; k++) {
    run(false);
    run(true);
  }
  const off: number[] = [];
  const on: number[] = [];
  for (let k = 0; k < 25; k++) {
    off.push(run(false));
    on.push(run(true));
  }
  const med = (a: number[]) => a.sort((x, y) => x - y)[12]!;
  const mOff = med(off);
  const mOn = med(on);
  const delta = mOn - mOff;
  const pct = (delta / mOff) * 100;
  console.log(
    `${label.padEnd(14)} off ${mOff.toFixed(1).padStart(5)}ms  on ${mOn.toFixed(1).padStart(5)}ms  +${delta.toFixed(1)}ms (+${pct.toFixed(1)}%)`,
  );
};

for (const kb of [60, 1024]) bench(`dense ${kb}KB`, makeDenseLog(kb));
for (const kb of [60, 1024]) bench(`wordy ${kb}KB`, makeWordyLog(kb));
