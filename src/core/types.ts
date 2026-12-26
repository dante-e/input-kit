/**
 * Core data contracts shared across Input, Detection, Review,
 * Transformation, Output, Worker, State, and UI modules.
 */

export type SourceFormat = 'json' | 'log' | 'code' | 'markdown' | 'text';

export type OutputFormat = 'markdown' | 'plain';

export type FindingSeverity = 'mask' | 'suggest';

export type FindingCategory =
  | 'credential'
  | 'possible_credential'
  | 'private_key'
  | 'api_key'
  | 'email'
  | 'json_secret'
  | 'ip_address'
  | 'user_dir'
  | 'hostname'
  | 'phone'
  | 'identifier'
  | 'custom_literal'
  | 'custom_field';

export type FindingTarget = 'content' | 'name';

export interface SourceItem {
  id: string;
  name: string;
  content: string;
  format: SourceFormat;
  /** True when detected as JSON syntax, false when invalid JSON fell back to text */
  jsonValid: boolean;
  /** True when the input looks like JSON (e.g. starts with { or [ or .json filename) but failed RFC 8259 parsing */
  invalidJsonNotice: boolean;
  excluded: boolean;
  /** Set when imported from a file whose name looks like .env, *.pem, *.key, etc. */
  sensitiveFileWarning?: string;
  origin: 'paste' | 'file' | 'example';
}

export interface JsonSpanInfo {
  /** Exact UTF-16 span of the JSON value token (including quotes for strings) */
  rawStart: number;
  rawEnd: number;
  /** Value type in the original JSON token */
  valueType: 'string' | 'number' | 'boolean' | 'null';
  /** Decoded string value (for strings) or raw lexeme (for primitives) */
  decodedValue: string;
  /** If inside a string token, offsets inside the decoded string */
  innerStart?: number;
  innerEnd?: number;
  /** Key name if this value is a direct object property value (or array item under a sensitive key) */
  keyName?: string;
}

export interface RawFinding {
  id: string;
  sourceId: string;
  target: FindingTarget;
  /** Start offset in the source's original text (or source.name when target === 'name') */
  start: number;
  /** End offset (exclusive) in original text (or source.name) */
  end: number;
  category: FindingCategory;
  severity: FindingSeverity;
  /** Human-readable explanation of why the rule matched */
  reason: string;
  /** Value used for session replacement map (decoded string for JSON strings) */
  matchValue: string;
  /** Normalized lookup key (e.g., lowercase email, exact string for secrets) */
  lookupKey: string;
  /** Label prefix such as EMAIL, ORDER, TOKEN, KEY, IP, etc. */
  labelPrefix: string;
  /** True when produced by a user-defined literal or field rule */
  userDefined: boolean;
  /** True to ask before masking, because the value is often an ordinary word or name */
  needsReview?: boolean;
  /** Present when detected inside a valid JSON token */
  jsonInfo?: JsonSpanInfo;
  /** Quote the label when replacing an embedded JSON number or boolean. */
  quoteReplacement?: boolean;
}

export type DecisionAction = 'mask' | 'keep';

export interface CustomLiteralRule {
  id: string;
  literal: string;
  labelPrefix: string;
}

export interface CustomFieldRule {
  id: string;
  fieldName: string;
  labelPrefix: string;
}

export interface ReviewRules {
  /** Keyed by `${category}:${lookupKey}` -> user's explicit override ('mask' | 'keep') */
  valueDecisions: Record<string, DecisionAction>;
  /** Category-level default overrides (e.g., user turns on/off all suggestions in a category) */
  categoryDecisions: Partial<Record<FindingCategory, DecisionAction>>;
  /** Keyed by `${category}:${lookupKey}` -> user-renamed replacement label (e.g. PORT_1) */
  customLabels?: Record<string, string>;
  /** Literal strings added via "Mask everywhere" or custom literal input */
  customLiterals: CustomLiteralRule[];
  /** Field names (JSON keys or key=value / key: value names) added by user */
  customFields: CustomFieldRule[];
}

export interface CleanupOptions {
  /** Default true: remove ANSI color & control escape codes on logs/plain text */
  stripAnsi: boolean;
  /** Default false: collapse consecutive identical lines before masking */
  collapseRepeats: boolean;
  /** Default false: filter DEBUG / TRACE log lines */
  filterDebugLines: boolean;
  /** Default false: strip leading timestamps from log lines */
  stripTimestamps: boolean;
  /** Default false: compact whitespace outside JSON strings */
  compactJson: boolean;
}

export interface OriginalValue {
  value: string;
  /** True for a JSON number or boolean, whose label has quotes that the value did not have */
  unquoted?: boolean;
}

export interface ReplacementMapState {
  /** Map from `${labelPrefix}:${lookupKey}` -> assigned placeholder label (e.g. EMAIL_1) */
  entries: Record<string, string>;
  /** Next counter per prefix */
  nextIndex: Record<string, number>;
  /** Map from each label used in this session to the text it replaced. Labels keep their value after a rename. */
  originals?: Record<string, OriginalValue>;
}

export interface ResolvedFinding extends RawFinding {
  /** Effective action after combining default severity, category decision, and value decision */
  action: DecisionAction;
  /** Whether the user explicitly chose 'keep' or 'mask' for this finding */
  userOverride: boolean;
  /** Assigned placeholder label when action === 'mask' (e.g., EMAIL_1) */
  replacementLabel?: string;
  /** True when masking a JSON number/boolean converts it to a JSON string */
  jsonTypeChanged?: boolean;
}

export interface AffectedLine {
  sourceId: string;
  lineNumber: number;
  reason: 'debug_filtered' | 'timestamp_stripped' | 'ansi_stripped' | 'repeat_collapsed';
  originalText: string;
  resultingText?: string;
}

export interface OutputHighlight {
  start: number;
  end: number;
  kind: 'masked' | 'suggested' | 'repeat_count' | 'unresolved';
  category?: FindingCategory;
  reason?: string;
  lookupKey?: string;
  matchValue?: string;
  replacementLabel?: string;
  /** True when the user explicitly toggled a value to keep original */
  userKept?: boolean;
}

export interface SourceTransformResult {
  sourceId: string;
  originalName: string;
  transformedName: string;
  transformedContent: string;
  format: SourceFormat;
  jsonValid: boolean;
  invalidJsonNotice: boolean;
  replacementCount: number;
  repeatedLinesCollapsed: number;
  jsonTypeChanges: number;
  affectedLines: AffectedLine[];
  /** Spans within transformedContent for optional change highlighting */
  contentHighlights: OutputHighlight[];
  /** Spans within transformedName */
  nameHighlights: OutputHighlight[];
}

export interface RecheckFinding {
  start: number;
  end: number;
  category: FindingCategory;
  severity: FindingSeverity;
  reason: string;
  snippet: string;
  /** True if the user explicitly chose Keep on this value; false if unreviewed or newly surfaced */
  keptByUser: boolean;
}

export interface PipelineSummary {
  totalReplacements: number;
  totalRepeatedLinesCollapsed: number;
  totalJsonTypeChanges: number;
  unresolvedCount: number;
  /** How many different values wait for a decision. A repeated value counts once. */
  unreviewedValues: number;
  keptCount: number;
  totalFindings: number;
  inputBytes: number;
  outputBytes: number;
  inputLines: number;
  outputLines: number;
  byCategory: Record<
    FindingCategory,
    {
      total: number;
      masked: number;
      suggested: number;
      kept: number;
    }
  >;
}

export interface PipelineResult {
  revision: number;
  outputText: string;
  outputHighlights: OutputHighlight[];
  sourceResults: SourceTransformResult[];
  resolvedFindings: ResolvedFinding[];
  recheckFindings: RecheckFinding[];
  replacementMap: ReplacementMapState;
  summary: PipelineSummary;
  processingMs: number;
}

export interface PipelineRequest {
  revision: number;
  sources: SourceItem[];
  rules: ReviewRules;
  cleanup: CleanupOptions;
  outputFormat: OutputFormat;
  /** Carry forward the session-sticky replacement map so labels remain stable across edits/reorders */
  replacementMap: ReplacementMapState;
  /** False turns off the on-device model */
  experimentalMl?: boolean;
}

export const PREVIEW_BYTE_LIMIT = 256 * 1024; // 256 KiB bounded view threshold
export const PREVIEW_CHAR_LIMIT = 180_000;
