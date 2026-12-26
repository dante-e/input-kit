import { describe, expect, it } from 'vitest';
import { checkLog, readLogs } from '../composition/logs.ts';

describe('invented logs', () => {
  it('hides every value marked «…» and keeps nearly every part marked ‹…›', () => {
    const results = readLogs().map((c) => ({ name: c.name, ...checkLog(c) }));
    expect(results.length).toBeGreaterThan(250);
    expect(results.filter((r) => r.leaked.length).map((r) => `${r.name}: ${r.leaked.join(', ')}`)).toEqual([]);
    expect(results.filter((r) => r.hidden.length).map((r) => r.name).length).toBeLessThanOrEqual(3);
  });

  it('finds the same values inside a long text, which is read in parts', () => {
    const filler = '2026-03-04T10:00:00Z INFO worker heartbeat ok seq=1 took 12ms\n'.repeat(40);
    const leaks = readLogs().flatMap((c) => checkLog({ ...c, text: `${filler}${c.text}\n${filler}` }).leaked.map((v) => `${c.name}: ${v}`));
    expect(leaks).toEqual([]);
  });
});
