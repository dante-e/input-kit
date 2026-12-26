/**
 * Input ingestion, basename sanitization, sensitive filename warnings,
 * binary/UTF-8 checks, format detection, and synthetic example loader.
 */

import type { SourceFormat, SourceItem } from './types.ts';
import { looksLikeJson, parseJsonCst } from './json-cst.ts';

export interface FileImportResult {
  added: SourceItem[];
  skipped: Array<{ name: string; reason: string }>;
  warnings: Array<{ sourceId: string; name: string; warning: string }>;
}

let fallbackIdCounter = 1;

function generateSourceId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `src-${Date.now()}-${fallbackIdCounter++}`;
}

/**
 * Strip directory prefixes (both `/` and `\`) and Windows drive letters
 * so absolute paths are never retained in source names or output.
 */
export function stripToBasename(rawName: string): string {
  const parts = rawName.split(/[/\\]+/);
  for (let i = parts.length - 1; i >= 0; i--) {
    let segment = parts[i] ?? '';
    // Remove Windows drive letter prefix such as "C:" or "C:file.txt"
    if (/^[A-Za-z]:/.test(segment)) {
      segment = segment.slice(2);
    }
    const trimmed = segment.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return 'Untitled';
}

const SENSITIVE_KEY_EXTENSIONS = ['.pem', '.key', '.p12', '.pfx', '.jks', '.kdbx'];
const SENSITIVE_EXACT_NAMES = new Set([
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  '.npmrc',
  '.netrc',
  '.pypirc',
  'kubeconfig',
]);

/**
 * Warn before including files whose basename suggests secrets or private keys.
 */
export function detectSensitiveFilenameWarning(basename: string): string | undefined {
  const lower = basename.trim().toLowerCase();
  if (lower.length === 0) return undefined;

  if (lower === '.env' || lower.startsWith('.env.')) {
    return `"${basename}" looks like an environment file that may contain secrets or API keys.`;
  }

  for (const ext of SENSITIVE_KEY_EXTENSIONS) {
    if (lower.endsWith(ext)) {
      return `"${basename}" looks like a key, certificate, or keystore file that may contain private credentials.`;
    }
  }

  if (SENSITIVE_EXACT_NAMES.has(lower)) {
    return `"${basename}" looks like a sensitive credential or configuration file.`;
  }

  if (lower === 'credentials' || lower.startsWith('credentials.')) {
    return `"${basename}" looks like a credentials file that may contain secrets.`;
  }

  if (lower.startsWith('secrets.')) {
    return `"${basename}" looks like a secrets file that may contain sensitive values.`;
  }

  if (lower.startsWith('service-account') && lower.endsWith('.json')) {
    return `"${basename}" looks like a service account credential file.`;
  }

  return undefined;
}

const CODE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.cs',
  '.cpp',
  '.cc',
  '.cxx',
  '.hpp',
  '.h',
  '.c',
  '.sh',
  '.bash',
  '.zsh',
  '.sql',
  '.yaml',
  '.yml',
  '.toml',
  '.xml',
  '.html',
  '.htm',
  '.css',
]);

const MARKDOWN_EXTENSIONS = new Set(['.md', '.mdx']);

function getLowerExtension(name?: string): string {
  if (!name) return '';
  const dot = name.lastIndexOf('.');
  if (dot < 0) return '';
  return name.slice(dot).trim().toLowerCase();
}

const LOG_LEVEL_LINE_RE =
  /^(?:\x1b\[[0-9;]*m)*(?:\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\]?\s+)?(?:\[?(?:TRACE|DEBUG|INFO|WARN|WARNING|ERROR|ERR|FATAL|CRITICAL|NOTICE)\]?(?:\s|:|-))/;
const ISO_TIMESTAMP_LINE_RE =
  /^(?:\x1b\[[0-9;]*m)*\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\]?\s+\S/;
const MARKDOWN_HEADING_RE = /^#{1,6}\s+\S/;
const MARKDOWN_FENCE_RE = /^(`{3,}|~{3,})/;
const MARKDOWN_LINK_RE = /\[[^\]\r\n]+\]\([^)\s]+\)/;
const CODE_SYNTAX_RE =
  /^(?:#!\/|import\s+(?:\{[^}]*\}|\*\s+as\s+\w+|\w+)(?:\s+from\s+)?|export\s+(?:default\s+|const\s+|let\s+|function\s+|class\s+|interface\s+|type\s+)|(?:async\s+)?function\s+\w+\s*\(|def\s+\w+\s*\(|class\s+\w+|(?:public|private|protected)\s+(?:static\s+)?(?:class|void|int|string|def|fn|func)\b|fn\s+\w+\s*\(|func\s+(?:\([^)]*\)\s*)?\w+\s*\(|package\s+[\w.]+;?|const\s+\w+\s*=|let\s+\w+\s*=|SELECT\s+.+\s+FROM\s+|<!DOCTYPE\s+html|<html\b)/i;

/**
 * Detect input format while preserving invalid-JSON fallback notices.
 * Samples only the first 64 KiB for O(1) latency on huge files.
 */
export function detectFormat(
  content: string,
  name?: string,
): {
  format: SourceFormat;
  jsonValid: boolean;
  invalidJsonNotice: boolean;
} {
  if (looksLikeJson(content, name)) {
    const parsed = parseJsonCst(content);
    if (parsed.valid) {
      return {
        format: 'json',
        jsonValid: true,
        invalidJsonNotice: false,
      };
    }
    return {
      format: 'text',
      jsonValid: false,
      invalidJsonNotice: true,
    };
  }

  const ext = getLowerExtension(name);
  if (MARKDOWN_EXTENSIONS.has(ext)) {
    return { format: 'markdown', jsonValid: false, invalidJsonNotice: false };
  }
  if (ext === '.log') {
    return { format: 'log', jsonValid: false, invalidJsonNotice: false };
  }
  if (CODE_EXTENSIONS.has(ext)) {
    return { format: 'code', jsonValid: false, invalidJsonNotice: false };
  }

  // Content heuristics on a bounded prefix
  const sample = content.length > 65_536 ? content.slice(0, 65_536) : content;
  const lines = sample.split(/\r?\n/);

  let nonEmpty = 0;
  let logLines = 0;
  let mdHeadings = 0;
  let mdFences = 0;
  let mdLinks = 0;
  let codeHits = 0;
  let hasShebang = false;

  const maxLines = Math.min(lines.length, 120);
  for (let i = 0; i < maxLines; i++) {
    const rawLine = lines[i] ?? '';
    const line = rawLine.trimStart();
    if (line.length === 0) continue;
    nonEmpty++;

    if (i === 0 && line.startsWith('#!/')) {
      hasShebang = true;
    }
    if (LOG_LEVEL_LINE_RE.test(line) || ISO_TIMESTAMP_LINE_RE.test(line)) {
      logLines++;
    }
    if (MARKDOWN_FENCE_RE.test(line)) {
      mdFences++;
    } else if (MARKDOWN_HEADING_RE.test(line)) {
      mdHeadings++;
    }
    if (MARKDOWN_LINK_RE.test(line)) {
      mdLinks++;
    }
    if (CODE_SYNTAX_RE.test(line)) {
      codeHits++;
    }
  }

  if (nonEmpty === 0) {
    return { format: 'text', jsonValid: false, invalidJsonNotice: false };
  }

  if (hasShebang) {
    return { format: 'code', jsonValid: false, invalidJsonNotice: false };
  }

  if (logLines >= 2 || (logLines === 1 && nonEmpty <= 3 && codeHits === 0)) {
    return { format: 'log', jsonValid: false, invalidJsonNotice: false };
  }

  if (mdFences >= 2 || mdHeadings >= 2 || (mdHeadings >= 1 && mdLinks >= 1) || (mdHeadings >= 1 && mdFences >= 1)) {
    return { format: 'markdown', jsonValid: false, invalidJsonNotice: false };
  }

  if (codeHits >= 2 || (codeHits === 1 && logLines === 0 && mdHeadings === 0)) {
    return { format: 'code', jsonValid: false, invalidJsonNotice: false };
  }

  if (logLines >= 1) {
    return { format: 'log', jsonValid: false, invalidJsonNotice: false };
  }

  return { format: 'text', jsonValid: false, invalidJsonNotice: false };
}

export function createSource(params: {
  id?: string;
  name?: string;
  content: string;
  origin: 'paste' | 'file' | 'example';
  existingCount?: number;
}): SourceItem {
  const defaultName = `Input ${(params.existingCount ?? 0) + 1}`;
  let name: string;
  let sensitiveFileWarning: string | undefined;

  if (params.origin === 'file') {
    name = stripToBasename(params.name ?? '');
    sensitiveFileWarning = detectSensitiveFilenameWarning(name);
  } else {
    const provided = params.name ?? '';
    name = provided.trim().length > 0 ? provided : defaultName;
  }

  const detection = detectFormat(params.content, name);
  const item: SourceItem = {
    id: params.id ?? generateSourceId(),
    name,
    content: params.content,
    format: detection.format,
    jsonValid: detection.jsonValid,
    invalidJsonNotice: detection.invalidJsonNotice,
    excluded: false,
    origin: params.origin,
  };

  if (sensitiveFileWarning !== undefined) {
    item.sensitiveFileWarning = sensitiveFileWarning;
  }

  return item;
}

export function updateSourceContent(source: SourceItem, content: string): SourceItem {
  const detection = detectFormat(content, source.name);
  return {
    ...source,
    content,
    format: detection.format,
    jsonValid: detection.jsonValid,
    invalidJsonNotice: detection.invalidJsonNotice,
  };
}

function checkBinaryControlBytes(bytes: Uint8Array): { binary: boolean; reason?: string } {
  const sampleLen = Math.min(bytes.length, 8192);
  if (sampleLen === 0) {
    return { binary: false };
  }

  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i]!;
    if (b === 0x00) {
      return { binary: true, reason: 'Contains NUL bytes (binary file).' };
    }
    // Allow tab (0x09), LF (0x0A), FF (0x0C), CR (0x0D), and ESC (0x1B for ANSI logs)
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0c && b !== 0x0d && b !== 0x1b) {
      suspicious++;
    }
  }

  if (suspicious / sampleLen > 0.05) {
    return { binary: true, reason: 'Contains a high ratio of non-text control bytes (binary file).' };
  }

  return { binary: false };
}

/**
 * Check whether bytes appear binary (NUL bytes, excessive control bytes, or invalid UTF-8).
 */
export function isLikelyBinaryBytes(bytes: Uint8Array): { binary: boolean; reason?: string } {
  const controlCheck = checkBinaryControlBytes(bytes);
  if (controlCheck.binary) {
    return controlCheck;
  }

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { binary: true, reason: 'Invalid UTF-8 byte sequence.' };
  }

  return { binary: false };
}

/**
 * Validate and decode a file's raw bytes as UTF-8 text.
 */
export function decodeUtf8File(
  bytes: Uint8Array,
  rawName: string,
): { ok: true; text: string } | { ok: false; reason: string } {
  const safeName = stripToBasename(rawName);
  const controlCheck = checkBinaryControlBytes(bytes);
  if (controlCheck.binary) {
    return { ok: false, reason: `${safeName}: ${controlCheck.reason ?? 'Binary file skipped.'}` };
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { ok: true, text };
  } catch {
    return { ok: false, reason: `${safeName}: Invalid UTF-8 encoding.` };
  }
}

export async function importBrowserFiles(
  files: FileList | File[],
  existingCount: number,
): Promise<FileImportResult> {
  const list = Array.from(files);
  const added: SourceItem[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];
  const warnings: Array<{ sourceId: string; name: string; warning: string }> = [];

  for (const file of list) {
    const safeName = stripToBasename(file.name);
    let buffer: ArrayBuffer;
    try {
      buffer = await file.arrayBuffer();
    } catch {
      skipped.push({ name: safeName, reason: 'Could not read file contents.' });
      continue;
    }

    const bytes = new Uint8Array(buffer);
    const decoded = decodeUtf8File(bytes, safeName);
    if (!decoded.ok) {
      skipped.push({ name: safeName, reason: decoded.reason });
      continue;
    }

    const source = createSource({
      name: safeName,
      content: decoded.text,
      origin: 'file',
      existingCount: existingCount + added.length,
    });
    added.push(source);

    if (source.sensitiveFileWarning !== undefined) {
      warnings.push({
        sourceId: source.id,
        name: source.name,
        warning: source.sensitiveFileWarning,
      });
    }
  }

  return { added, skipped, warnings };
}

/**
 * Load the two synthetic example sources from Input-Kit-Plan.md.
 */
export function createPaymentExampleSources(): SourceItem[] {
  const serviceLog = createSource({
    name: 'Service log',
    content: [
      'INFO retry customer=CUST-8841 email=maya@example.com',
      'INFO retry customer=CUST-8841 email=maya@example.com',
      'ERROR customer=CUST-8841 payment timeout',
    ].join('\n'),
    origin: 'example',
    existingCount: 0,
  });

  const apiResponse = createSource({
    name: 'API response',
    content: '{"customerId":"CUST-8841","email":"maya@example.com","payment":{"result":"timeout"}}',
    origin: 'example',
    existingCount: 1,
  });

  return [serviceLog, apiResponse];
}
