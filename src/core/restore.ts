import type { OriginalValue, ReplacementMapState } from './types.ts';

export interface RestoredReply {
  text: string;
  /** Spans of the real values within `text`, in order */
  restored: Array<{ start: number; end: number; label: string }>;
}

const WORD_RE = /^\w+$/;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Match whole words, so ORDER_1 never matches inside ORDER_12. Markdown may write `_` as `\_`. */
function buildLabelPattern(originals: Record<string, OriginalValue>): RegExp {
  // Renamed labels can hold spaces or symbols, which the word pattern cannot match.
  const renamed = Object.keys(originals)
    .filter((label) => !WORD_RE.test(label))
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  return new RegExp([...renamed, '(?:\\w|\\\\_)+'].join('|'), 'g');
}

/** Replace the labels of this session with their real values. Restored text is not scanned again. */
export function restoreReply(reply: string, map: ReplacementMapState): RestoredReply {
  const originals = map.originals ?? {};
  const restored: RestoredReply['restored'] = [];
  const chunks: string[] = [];
  let cursor = 0;
  let length = 0;
  const push = (chunk: string) => {
    chunks.push(chunk);
    length += chunk.length;
  };

  for (const match of reply.matchAll(buildLabelPattern(originals))) {
    const exact = Object.hasOwn(originals, match[0]);
    const label = exact ? match[0] : match[0].replaceAll('\\_', '_');
    if (!exact && !Object.hasOwn(originals, label)) continue;
    const original = originals[label]!;

    let start = match.index;
    let end = start + match[0].length;
    let { value } = original;
    if (reply[start - 1] === '"' && reply[end] === '"') {
      if (original.unquoted) {
        // A masked JSON number is a quoted label. Remove those quotes again.
        start -= 1;
        end += 1;
      } else if (/["\n\r]/.test(value)) {
        value = JSON.stringify(value).slice(1, -1);
      }
    }

    push(reply.slice(cursor, start));
    restored.push({ start: length, end: length + value.length, label });
    push(value);
    cursor = end;
  }
  push(reply.slice(cursor));
  return { text: chunks.join(''), restored };
}

export function hasLabels(text: string, map: ReplacementMapState): boolean {
  return restoreReply(text, map).restored.length > 0;
}
