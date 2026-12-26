/** `npm run test:logs`: checks logs.txt, where «…» must be hidden and ‹…› must stay readable. */
import { readFileSync } from 'node:fs';
import { check } from './report.ts';
import type { Case } from './cases.ts';

const find = (body: string, re: RegExp): string[] => [...new Set([...body.matchAll(re)].map((m) => m[1]!))];

export function readLogs(): Case[] {
  return readFileSync(new URL('./logs.txt', import.meta.url), 'utf8').split(/^### /m).slice(1).map((block) => {
    const newline = block.indexOf('\n');
    const body = block.slice(newline + 1).trimEnd();
    return {
      name: block.slice(0, newline), text: body.replace(/[«»‹›]/g, ''),
      leaks: find(body, /«([^»]+)»/g), keeps: find(body, /‹([^›]+)›/g),
    };
  });
}

/** Each word of a marked value counts, so a half-hidden name is a leak. */
export function checkLog(c: Case) {
  const words = c.leaks.flatMap((v) => v.split(/[\s,;]+/)).filter((w) => w.length > 2 || /[^\x00-\u02ff]{2}/.test(w));
  const { out, leaked, hidden } = check({ ...c, leaks: [...new Set(words)] });
  return { out, leaked, hidden, total: new Set(words).size };
}

if (process.argv[1]?.endsWith('logs.ts')) {
  let leaks = 0; let hides = 0; let total = 0;
  for (const c of readLogs()) {
    const r = checkLog(c);
    leaks += r.leaked.length; hides += r.hidden.length; total += r.total;
    if (r.leaked.length || r.hidden.length) console.log(`${c.name}\n   LEAK ${JSON.stringify(r.leaked)}  HID ${JSON.stringify(r.hidden)}\n${process.argv[2] ? r.out + '\n' : ''}`);
  }
  console.log(`${leaks} of ${total} values leak, ${hides} harmless parts hidden, ${readLogs().length} logs`);
}
