import type { Candidate } from '../src/core/detection/ml/candidates.ts';
import { hasIdWord, hasNameWord, hasSafeWord, hasSecretWord, isEverydayWord, keyWords } from '../src/core/detection/ml/features.ts';

const PREFIXED_ID_RE = /^(?:cust|ord|order|usr|user|acct|inv|txn|req|sess|pay|sub)_[a-z0-9]{3,}$/i;
const ULID_RE = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/** The opponent: hand-written rules using the same key words as the model. */
export function baselineSaysSensitive({ value, key }: Candidate): boolean {
  if (PREFIXED_ID_RE.test(value) || ULID_RE.test(value)) return true;
  const words = keyWords(key);
  if (!/\d/.test(value)) return !hasSafeWord(words) && !isEverydayWord(value) && (hasNameWord(words) || hasSecretWord(words));
  return !hasSafeWord(words) && (hasSecretWord(words) || hasIdWord(words));
}
