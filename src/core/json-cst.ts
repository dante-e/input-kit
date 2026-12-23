/**
 * Lightweight, O(n), RFC 8259 compliant JSON scanner / CST leaf parser.
 *
 * Does NOT use JSON.parse or JSON.stringify for structural parsing or compacting,
 * preserving exact UTF-16 source spans, duplicate object keys, large integers,
 * decimal notation, and escape sequences.
 */

export interface JsonValueNode {
  type: 'string' | 'number' | 'boolean' | 'null';
  /** Exact UTF-16 start offset in source (includes opening quote for strings) */
  rawStart: number;
  /** Exact UTF-16 end offset in source (includes closing quote for strings) */
  rawEnd: number;
  /** Raw source slice */
  raw: string;
  /** Decoded JS string for type === 'string', or raw lexeme for primitives */
  decodedValue: string;
  /** Nearest enclosing object property key name (also propagated into array items directly/nested under that key) */
  keyName?: string;
  /** For string values, the key of the containing object, ignoring array indices. */
  parentKey?: string;
}

export interface JsonParseResult {
  valid: boolean;
  /** Flat list of all primitive/string leaf nodes in source order */
  leaves: JsonValueNode[];
  errorMessage?: string;
  errorOffset?: number;
}

const enum ContainerKind {
  Object = 0,
  Array = 1,
}

const enum FrameState {
  ValueOrEnd = 0,
  KeyOrEnd = 1,
  Key = 2,
  Colon = 3,
  Value = 4,
  CommaOrEnd = 5,
}

interface StackFrame {
  kind: ContainerKind;
  state: FrameState;
  currentKey: string | undefined;
  parentKey?: string;
}

function isJsonWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function hexValue(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  return -1;
}

interface StringScanResult {
  ok: true;
  end: number;
  decoded: string;
}

interface ScanError {
  ok: false;
  message: string;
  offset: number;
}

/**
 * Scan an RFC 8259 string starting at the opening '"' quote.
 * When `decode` is false, skips building the decoded JS string for compaction speed.
 */
function scanJsonString(text: string, start: number, decode: boolean): StringScanResult | ScanError {
  const len = text.length;
  let pos = start + 1;
  let segmentStart = pos;
  let chunks: string[] | null = null;

  while (pos < len) {
    const code = text.charCodeAt(pos);

    if (code === 0x22 /* " */) {
      let decoded = '';
      if (decode) {
        if (chunks === null) {
          decoded = text.slice(segmentStart, pos);
        } else {
          if (pos > segmentStart) {
            chunks.push(text.slice(segmentStart, pos));
          }
          decoded = chunks.join('');
        }
      }
      return { ok: true, end: pos + 1, decoded };
    }

    if (code < 0x20) {
      return {
        ok: false,
        message: `Unescaped control character (0x${code.toString(16).padStart(2, '0')}) in string`,
        offset: pos,
      };
    }

    if (code === 0x5c /* \ */) {
      if (decode) {
        if (chunks === null) {
          chunks = [];
        }
        if (pos > segmentStart) {
          chunks.push(text.slice(segmentStart, pos));
        }
      }

      pos++;
      if (pos >= len) {
        return { ok: false, message: 'Unterminated escape sequence in string', offset: pos };
      }

      const esc = text.charCodeAt(pos);
      switch (esc) {
        case 0x22: // "
          if (decode) chunks!.push('"');
          pos++;
          break;
        case 0x5c: // \
          if (decode) chunks!.push('\\');
          pos++;
          break;
        case 0x2f: // /
          if (decode) chunks!.push('/');
          pos++;
          break;
        case 0x62: // b
          if (decode) chunks!.push('\b');
          pos++;
          break;
        case 0x66: // f
          if (decode) chunks!.push('\f');
          pos++;
          break;
        case 0x6e: // n
          if (decode) chunks!.push('\n');
          pos++;
          break;
        case 0x72: // r
          if (decode) chunks!.push('\r');
          pos++;
          break;
        case 0x74: // t
          if (decode) chunks!.push('\t');
          pos++;
          break;
        case 0x75: {
          // \uXXXX (surrogate pairs decode naturally via two consecutive UTF-16 code units)
          if (pos + 4 >= len) {
            return { ok: false, message: 'Incomplete \\uXXXX escape sequence in string', offset: pos - 1 };
          }
          const h1 = hexValue(text.charCodeAt(pos + 1));
          const h2 = hexValue(text.charCodeAt(pos + 2));
          const h3 = hexValue(text.charCodeAt(pos + 3));
          const h4 = hexValue(text.charCodeAt(pos + 4));
          if (h1 < 0 || h2 < 0 || h3 < 0 || h4 < 0) {
            return { ok: false, message: 'Invalid hexadecimal digit in \\uXXXX escape sequence', offset: pos - 1 };
          }
          if (decode) {
            const unit = (h1 << 12) | (h2 << 8) | (h3 << 4) | h4;
            chunks!.push(String.fromCharCode(unit));
          }
          pos += 5;
          break;
        }
        default:
          return {
            ok: false,
            message: `Invalid escape sequence \\${text.charAt(pos)} in string`,
            offset: pos - 1,
          };
      }
      segmentStart = pos;
      continue;
    }

    pos++;
  }

  return { ok: false, message: 'Unterminated string literal', offset: start };
}

/**
 * Scan an RFC 8259 number starting at `start`.
 */
function scanJsonNumber(text: string, start: number): { ok: true; end: number } | ScanError {
  const len = text.length;
  let pos = start;

  // Optional minus sign
  if (pos < len && text.charCodeAt(pos) === 0x2d /* - */) {
    pos++;
  }

  if (pos >= len) {
    return { ok: false, message: 'Expected digit after minus sign', offset: pos };
  }

  // Integer part: single '0' or '[1-9][0-9]*'
  const first = text.charCodeAt(pos);
  if (first === 0x30 /* 0 */) {
    pos++;
    if (pos < len && isDigit(text.charCodeAt(pos))) {
      return { ok: false, message: 'Leading zeros are not allowed in JSON numbers', offset: start };
    }
  } else if (first >= 0x31 && first <= 0x39) {
    pos++;
    while (pos < len && isDigit(text.charCodeAt(pos))) {
      pos++;
    }
  } else {
    return { ok: false, message: 'Invalid number literal', offset: start };
  }

  // Optional fraction part
  if (pos < len && text.charCodeAt(pos) === 0x2e /* . */) {
    pos++;
    if (pos >= len || !isDigit(text.charCodeAt(pos))) {
      return { ok: false, message: 'Expected digit after decimal point in number', offset: pos };
    }
    while (pos < len && isDigit(text.charCodeAt(pos))) {
      pos++;
    }
  }

  // Optional exponent part
  if (pos < len) {
    const exp = text.charCodeAt(pos);
    if (exp === 0x65 /* e */ || exp === 0x45 /* E */) {
      pos++;
      if (pos < len) {
        const sign = text.charCodeAt(pos);
        if (sign === 0x2b /* + */ || sign === 0x2d /* - */) {
          pos++;
        }
      }
      if (pos >= len || !isDigit(text.charCodeAt(pos))) {
        return { ok: false, message: 'Expected digit in number exponent', offset: pos };
      }
      while (pos < len && isDigit(text.charCodeAt(pos))) {
        pos++;
      }
    }
  }

  return { ok: true, end: pos };
}

function matchLiteral(text: string, pos: number, literal: string): boolean {
  const litLen = literal.length;
  if (pos + litLen > text.length) return false;
  for (let i = 0; i < litLen; i++) {
    if (text.charCodeAt(pos + i) !== literal.charCodeAt(i)) return false;
  }
  return true;
}

function runJsonScanner(
  text: string,
  collectLeaves: boolean,
  compactParts: string[] | null,
): JsonParseResult {
  const len = text.length;
  const leaves: JsonValueNode[] = [];
  const stack: StackFrame[] = [];

  let pos = 0;
  let rootDone = false;
  let compactRunStart = 0;

  const fail = (message: string, offset: number): JsonParseResult => ({
    valid: false,
    leaves: [],
    errorMessage: message,
    errorOffset: offset,
  });

  const skipWs = (): void => {
    const wsStart = pos;
    while (pos < len && isJsonWhitespace(text.charCodeAt(pos))) {
      pos++;
    }
    if (compactParts !== null && pos > wsStart) {
      if (wsStart > compactRunStart) {
        compactParts.push(text.slice(compactRunStart, wsStart));
      }
      compactRunStart = pos;
    }
  };

  const currentValueKey = (): string | undefined => {
    if (stack.length === 0) return undefined;
    const top = stack[stack.length - 1]!;
    return top.currentKey;
  };

  const afterValue = (): void => {
    if (stack.length === 0) {
      rootDone = true;
    } else {
      stack[stack.length - 1]!.state = FrameState.CommaOrEnd;
    }
  };

  while (true) {
    skipWs();

    if (rootDone) {
      if (pos < len) {
        return fail('Unexpected trailing content after JSON value', pos);
      }
      if (compactParts !== null && pos > compactRunStart) {
        compactParts.push(text.slice(compactRunStart, pos));
      }
      return { valid: true, leaves };
    }

    if (pos >= len) {
      return fail(
        stack.length === 0 ? 'Unexpected end of JSON input' : 'Unexpected end of JSON input inside container',
        pos,
      );
    }

    const code = text.charCodeAt(pos);

    if (stack.length > 0) {
      const frame = stack[stack.length - 1]!;

      if (frame.kind === ContainerKind.Object) {
        if (frame.state === FrameState.KeyOrEnd) {
          if (code === 0x7d /* } */) {
            pos++;
            stack.pop();
            afterValue();
            continue;
          }
          frame.state = FrameState.Key;
        }

        if (frame.state === FrameState.Key) {
          if (code !== 0x22 /* " */) {
            return fail('Expected double-quoted object property key', pos);
          }
          const keyScan = scanJsonString(text, pos, collectLeaves);
          if (!keyScan.ok) {
            return fail(keyScan.message, keyScan.offset);
          }
          frame.currentKey = collectLeaves ? keyScan.decoded : undefined;
          pos = keyScan.end;
          frame.state = FrameState.Colon;
          continue;
        }

        if (frame.state === FrameState.Colon) {
          if (code !== 0x3a /* : */) {
            return fail('Expected colon after object property key', pos);
          }
          pos++;
          frame.state = FrameState.Value;
          continue;
        }

        if (frame.state === FrameState.CommaOrEnd) {
          if (code === 0x2c /* , */) {
            pos++;
            frame.state = FrameState.Key;
            continue;
          }
          if (code === 0x7d /* } */) {
            pos++;
            stack.pop();
            afterValue();
            continue;
          }
          return fail("Expected ',' or '}' in object", pos);
        }
        // FrameState.Value falls through to parse value
      } else {
        // ContainerKind.Array
        if (frame.state === FrameState.ValueOrEnd) {
          if (code === 0x5d /* ] */) {
            pos++;
            stack.pop();
            afterValue();
            continue;
          }
          frame.state = FrameState.Value;
        }

        if (frame.state === FrameState.CommaOrEnd) {
          if (code === 0x2c /* , */) {
            pos++;
            frame.state = FrameState.Value;
            continue;
          }
          if (code === 0x5d /* ] */) {
            pos++;
            stack.pop();
            afterValue();
            continue;
          }
          return fail("Expected ',' or ']' in array", pos);
        }
        // FrameState.Value falls through to parse value
      }
    }

    // Parse a JSON value at `pos`
    if (code === 0x7b /* { */) {
      pos++;
      // Nested objects reset keyName to their own property keys
      stack.push({
        kind: ContainerKind.Object, state: FrameState.KeyOrEnd, currentKey: undefined,
        parentKey: currentValueKey(),
      });
      continue;
    }

    if (code === 0x5b /* [ */) {
      // Propagate enclosing keyName into nested arrays
      const inheritedKey = collectLeaves ? currentValueKey() : undefined;
      pos++;
      stack.push({
        kind: ContainerKind.Array, state: FrameState.ValueOrEnd, currentKey: inheritedKey,
        parentKey: stack.at(-1)?.parentKey,
      });
      continue;
    }

    if (code === 0x22 /* " */) {
      const strScan = scanJsonString(text, pos, collectLeaves);
      if (!strScan.ok) {
        return fail(strScan.message, strScan.offset);
      }
      if (collectLeaves) {
        const raw = text.slice(pos, strScan.end);
        const keyName = currentValueKey();
        const node: JsonValueNode = {
          type: 'string',
          rawStart: pos,
          rawEnd: strScan.end,
          raw,
          decodedValue: strScan.decoded,
        };
        if (keyName !== undefined) node.keyName = keyName;
        const parentKey = stack.at(-1)?.parentKey;
        if (parentKey !== undefined) node.parentKey = parentKey;
        leaves.push(node);
      }
      pos = strScan.end;
      afterValue();
      continue;
    }

    if (code === 0x2d /* - */ || isDigit(code)) {
      const numScan = scanJsonNumber(text, pos);
      if (!numScan.ok) {
        return fail(numScan.message, numScan.offset);
      }
      if (collectLeaves) {
        const raw = text.slice(pos, numScan.end);
        const keyName = currentValueKey();
        const node: JsonValueNode = {
          type: 'number',
          rawStart: pos,
          rawEnd: numScan.end,
          raw,
          decodedValue: raw,
        };
        if (keyName !== undefined) node.keyName = keyName;
        leaves.push(node);
      }
      pos = numScan.end;
      afterValue();
      continue;
    }

    if (code === 0x74 /* t */ && matchLiteral(text, pos, 'true')) {
      if (collectLeaves) {
        const keyName = currentValueKey();
        const node: JsonValueNode = {
          type: 'boolean',
          rawStart: pos,
          rawEnd: pos + 4,
          raw: 'true',
          decodedValue: 'true',
        };
        if (keyName !== undefined) node.keyName = keyName;
        leaves.push(node);
      }
      pos += 4;
      afterValue();
      continue;
    }

    if (code === 0x66 /* f */ && matchLiteral(text, pos, 'false')) {
      if (collectLeaves) {
        const keyName = currentValueKey();
        const node: JsonValueNode = {
          type: 'boolean',
          rawStart: pos,
          rawEnd: pos + 5,
          raw: 'false',
          decodedValue: 'false',
        };
        if (keyName !== undefined) node.keyName = keyName;
        leaves.push(node);
      }
      pos += 5;
      afterValue();
      continue;
    }

    if (code === 0x6e /* n */ && matchLiteral(text, pos, 'null')) {
      if (collectLeaves) {
        const keyName = currentValueKey();
        const node: JsonValueNode = {
          type: 'null',
          rawStart: pos,
          rawEnd: pos + 4,
          raw: 'null',
          decodedValue: 'null',
        };
        if (keyName !== undefined) node.keyName = keyName;
        leaves.push(node);
      }
      pos += 4;
      afterValue();
      continue;
    }

    return fail(`Unexpected token '${text.charAt(pos)}'`, pos);
  }
}

export function parseJsonCst(text: string): JsonParseResult {
  return runJsonScanner(text, true, null);
}

/**
 * Remove JSON whitespace outside string literals without altering
 * large integers, duplicate keys, escapes, or decimal notation.
 * If text is not valid JSON, returns text unchanged.
 */
export function compactJsonRaw(text: string): string {
  const parts: string[] = [];
  const result = runJsonScanner(text, false, parts);
  if (!result.valid) {
    return text;
  }
  return parts.join('');
}

/**
 * Escape a plain JS string for inclusion inside a JSON double-quoted string
 * (returns content WITHOUT surrounding double quotes).
 */
export function escapeJsonStringContent(value: string): string {
  const len = value.length;
  let lastEnd = 0;
  let out: string[] | null = null;

  for (let i = 0; i < len; i++) {
    const code = value.charCodeAt(i);
    let replacement: string | null = null;

    if (code === 0x22 /* " */) {
      replacement = '\\"';
    } else if (code === 0x5c /* \ */) {
      replacement = '\\\\';
    } else if (code === 0x08) {
      replacement = '\\b';
    } else if (code === 0x0c) {
      replacement = '\\f';
    } else if (code === 0x0a) {
      replacement = '\\n';
    } else if (code === 0x0d) {
      replacement = '\\r';
    } else if (code === 0x09) {
      replacement = '\\t';
    } else if (code < 0x20) {
      replacement = `\\u${code.toString(16).padStart(4, '0')}`;
    }

    if (replacement !== null) {
      if (out === null) {
        out = [];
      }
      if (i > lastEnd) {
        out.push(value.slice(lastEnd, i));
      }
      out.push(replacement);
      lastEnd = i + 1;
    }
  }

  if (out === null) {
    return value;
  }
  if (lastEnd < len) {
    out.push(value.slice(lastEnd));
  }
  return out.join('');
}

function isBracketedLogPrefix(text: string, afterOpenBracket: number): boolean {
  const len = text.length;
  // Check for [YYYY-MM-DD... or [YYYY/MM/DD... or [HH:MM:SS...
  let d = 0;
  while (afterOpenBracket + d < len && isDigit(text.charCodeAt(afterOpenBracket + d)) && d < 5) {
    d++;
  }
  if (d >= 1 && afterOpenBracket + d < len) {
    const sep = text.charCodeAt(afterOpenBracket + d);
    if (sep === 0x3a /* : */ && d <= 2) {
      // e.g. [12:34:56]
      return true;
    }
    if ((sep === 0x2d /* - */ || sep === 0x2f /* / */) && d === 4) {
      // e.g. [2026-12-19] or [2026/12/19]
      return true;
    }
  }
  return false;
}

/**
 * Quick heuristic: does text look like it was intended to be JSON?
 * (e.g., trimmed starts with '{' or '[' or filename ends with .json)
 */
export function looksLikeJson(text: string, filename?: string): boolean {
  if (filename !== undefined && filename.trim().toLowerCase().endsWith('.json')) {
    return true;
  }

  const len = text.length;
  let pos = 0;
  while (pos < len && isJsonWhitespace(text.charCodeAt(pos))) {
    pos++;
  }
  if (pos >= len) {
    return false;
  }

  const first = text.charCodeAt(pos);
  if (first === 0x7b /* { */) {
    return true;
  }

  if (first === 0x5b /* [ */) {
    let next = pos + 1;
    while (next < len && isJsonWhitespace(text.charCodeAt(next))) {
      next++;
    }
    if (next >= len) {
      return true;
    }
    const second = text.charCodeAt(next);
    // Avoid classifying bracketed log lines like [INFO] or [ERROR] or [2026-12-19] as broken JSON
    if (
      second === 0x5d /* ] */ ||
      second === 0x7b /* { */ ||
      second === 0x5b /* [ */ ||
      second === 0x22 /* " */ ||
      second === 0x27 /* ' */ ||
      second === 0x2c /* , */ ||
      second === 0x2d /* - */
    ) {
      return true;
    }
    if (isDigit(second)) {
      return !isBracketedLogPrefix(text, next);
    }
    if (second === 0x74 /* t */) {
      return matchLiteral(text, next, 'true');
    }
    if (second === 0x66 /* f */) {
      return matchLiteral(text, next, 'false');
    }
    if (second === 0x6e /* n */) {
      return matchLiteral(text, next, 'null');
    }
    return false;
  }

  return false;
}
