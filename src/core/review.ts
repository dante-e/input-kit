import { stripAnsiForScan } from './cleanup.ts';
import type {
  DecisionAction,
  FindingCategory,
  RawFinding,
  ReplacementMapState,
  ResolvedFinding,
  ReviewRules,
  SourceItem,
} from './types.ts';

const PLACEHOLDER_COLLISION_RE = /\b[A-Z][A-Z0-9_]*_\d+\b/g;

interface SpanInterval {
  start: number;
  end: number;
}

export function createEmptyReviewRules(): ReviewRules {
  return {
    valueDecisions: {},
    categoryDecisions: {},
    customLabels: {},
    customLiterals: [],
    customFields: [],
  };
}

export function createEmptyReplacementMap(): ReplacementMapState {
  return {
    entries: {},
    nextIndex: {},
    originals: {},
  };
}

export function makeDecisionKey(category: FindingCategory, lookupKey: string): string {
  return `${category}:${lookupKey}`;
}

export function makeMapKey(labelPrefix: string, lookupKey: string): string {
  return `${labelPrefix}:${lookupKey}`;
}

function effectiveSpan(finding: RawFinding): SpanInterval {
  if (finding.jsonInfo) {
    const start = finding.jsonInfo.innerStart ?? 0;
    const end = finding.jsonInfo.innerEnd ?? finding.jsonInfo.decodedValue.length;
    return { start, end };
  }
  return { start: finding.start, end: finding.end };
}

function comparePrecedence(a: RawFinding, b: RawFinding): number {
  // 1. User-defined rules beat automatic rules
  if (a.userDefined !== b.userDefined) {
    return a.userDefined ? -1 : 1;
  }
  // 2. severity 'mask' beats 'suggest'
  if (a.severity !== b.severity) {
    return a.severity === 'mask' ? -1 : 1;
  }
  // 3. Longer span beats shorter span
  const aSpan = effectiveSpan(a);
  const bSpan = effectiveSpan(b);
  const aLen = aSpan.end - aSpan.start;
  const bLen = bSpan.end - bSpan.start;
  if (aLen !== bLen) {
    return bLen - aLen;
  }
  // 4. Earlier start offset beats later start offset
  if (a.start !== b.start) {
    return a.start - b.start;
  }
  if (aSpan.start !== bSpan.start) {
    return aSpan.start - bSpan.start;
  }
  return 0;
}

function compareDisplayOrder(a: RawFinding, b: RawFinding): number {
  if (a.sourceId !== b.sourceId) {
    return a.sourceId < b.sourceId ? -1 : 1;
  }
  if (a.target !== b.target) {
    return a.target < b.target ? -1 : 1;
  }
  if (a.start !== b.start) {
    return a.start - b.start;
  }
  const aRaw = a.jsonInfo?.rawStart ?? -1;
  const bRaw = b.jsonInfo?.rawStart ?? -1;
  if (aRaw !== bRaw) {
    return aRaw - bRaw;
  }
  const aInner = a.jsonInfo?.innerStart ?? 0;
  const bInner = b.jsonInfo?.innerStart ?? 0;
  return aInner - bInner;
}

interface WrappedFinding {
  mask: boolean;
  finding: RawFinding;
  start: number;
  end: number;
}

/**
 * Iterative-safe coordinate-compressed segment tree over M elementary intervals
 * [coords[i], coords[i + 1]) supporting O(log M) occupancy query and range fill.
 * Guarantees worst-case O(k log k) even for huge adversarial overlap clusters.
 */
class IntervalOccupancyTree {
  private readonly size: number;
  private readonly hasAny: Uint8Array;
  private readonly full: Uint8Array;

  constructor(elementaryCount: number) {
    let size = 1;
    while (size < elementaryCount) size <<= 1;
    this.size = size;
    this.hasAny = new Uint8Array(size * 2);
    this.full = new Uint8Array(size * 2);
  }

  private queryNode(node: number, nl: number, nr: number, ql: number, qr: number): boolean {
    if (ql >= nr || qr <= nl || this.hasAny[node] === 0) return false;
    if (this.full[node] === 1 || (ql <= nl && nr <= qr)) return true;
    const mid = (nl + nr) >>> 1;
    return (
      this.queryNode(node * 2, nl, mid, ql, qr) ||
      this.queryNode(node * 2 + 1, mid, nr, ql, qr)
    );
  }

  private markNode(node: number, nl: number, nr: number, ql: number, qr: number): void {
    if (ql >= nr || qr <= nl || this.full[node] === 1) return;
    if (ql <= nl && nr <= qr) {
      this.hasAny[node] = 1;
      this.full[node] = 1;
      return;
    }
    const mid = (nl + nr) >>> 1;
    this.markNode(node * 2, nl, mid, ql, qr);
    this.markNode(node * 2 + 1, mid, nr, ql, qr);
    this.hasAny[node] = 1;
    if (this.full[node * 2] === 1 && this.full[node * 2 + 1] === 1) {
      this.full[node] = 1;
    }
  }

  hasOverlap(l: number, r: number): boolean {
    if (l >= r) return false;
    return this.queryNode(1, 0, this.size, l, r);
  }

  markOccupied(l: number, r: number): void {
    if (l >= r) return;
    this.markNode(1, 0, this.size, l, r);
  }
}

function binarySearchCoord(coords: number[], target: number): number {
  let lo = 0;
  let hi = coords.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = coords[mid]!;
    if (v === target) return mid;
    if (v < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return lo;
}

export function reviewDecision(finding: RawFinding, rules: ReviewRules) {
  const decisionKey = makeDecisionKey(finding.category, finding.lookupKey);
  const valueDecision = rules.valueDecisions[decisionKey];
  const categoryDecision = rules.categoryDecisions[finding.category];

  let action: DecisionAction;
  let userOverride: boolean;

  if (finding.userDefined) {
    if (valueDecision === 'keep') {
      action = 'keep';
      userOverride = true;
    } else {
      action = 'mask';
      userOverride = true;
    }
  } else if (valueDecision !== undefined) {
    action = valueDecision;
    userOverride = true;
  } else if (categoryDecision !== undefined) {
    action = categoryDecision;
    userOverride = true;
  } else {
    // Mask what looks sensitive without asking. A reply can be restored, and one click
    // shows a value again.
    action = finding.needsReview ? 'keep' : 'mask';
    userOverride = false;
  }

  return { action, userOverride };
}

// Walk in start order. Only masks can extend coverage or connect two ranges.
// Keep the winning rule's identity for decisions and stable replacement labels.
function mergeMasks(cluster: WrappedFinding[]): WrappedFinding[] {
  const result: WrappedFinding[] = [];
  let current: WrappedFinding | undefined;
  for (const item of cluster) {
    if (!item.mask) {
      result.push(item);
    } else if (!current || item.start >= current.end) {
      current = item;
      result.push(current);
    } else {
      current.end = Math.max(current.end, item.end);
      if (comparePrecedence(item.finding, current.finding) < 0) {
        current.finding = item.finding;
      }
    }
  }
  for (const item of result) {
    if (!item.mask) continue;
    const { finding, start, end } = item;
    const span = effectiveSpan(finding);
    if (start === span.start && end === span.end) continue;
    item.finding = finding.jsonInfo
      ? { ...finding, jsonInfo: { ...finding.jsonInfo, innerStart: start, innerEnd: end } }
      : { ...finding, start, end };
  }
  return result;
}

function resolveCluster(cluster: WrappedFinding[], accepted: RawFinding[]): void {
  cluster = mergeMasks(cluster);
  const k = cluster.length;
  if (k === 1) {
    accepted.push(cluster[0]!.finding);
    return;
  }

  cluster.sort((a, b) => Number(b.mask) - Number(a.mask) || comparePrecedence(a.finding, b.finding));

  if (k <= 64) {
    const chosen: SpanInterval[] = [];
    for (let i = 0; i < k; i++) {
      const item = cluster[i]!;
      let overlaps = false;
      for (let j = 0; j < chosen.length; j++) {
        const c = chosen[j]!;
        if (item.start < c.end && c.start < item.end) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        chosen.push({ start: item.start, end: item.end });
        accepted.push(item.finding);
      }
    }
    return;
  }

  // Coordinate-compress all endpoints in the cluster for O(k log k) worst-case resolution
  const rawCoords = new Array<number>(k * 2);
  for (let i = 0; i < k; i++) {
    rawCoords[i * 2] = cluster[i]!.start;
    rawCoords[i * 2 + 1] = cluster[i]!.end;
  }
  rawCoords.sort((a, b) => a - b);
  const coords: number[] = [];
  for (let i = 0; i < rawCoords.length; i++) {
    const v = rawCoords[i]!;
    if (coords.length === 0 || coords[coords.length - 1] !== v) {
      coords.push(v);
    }
  }

  if (coords.length < 2) {
    accepted.push(cluster[0]!.finding);
    return;
  }

  const tree = new IntervalOccupancyTree(coords.length - 1);
  for (let i = 0; i < k; i++) {
    const item = cluster[i]!;
    const l = binarySearchCoord(coords, item.start);
    const r = binarySearchCoord(coords, item.end);
    if (!tree.hasOverlap(l, r)) {
      tree.markOccupied(l, r);
      accepted.push(item.finding);
    }
  }
}

function resolveGroupOverlaps(
  list: RawFinding[],
  useEffectiveSpan: boolean,
  rules: ReviewRules,
  accepted: RawFinding[],
): void {
  const n = list.length;
  if (n === 0) return;
  if (n === 1) {
    accepted.push(list[0]!);
    return;
  }

  const wrapped = new Array<WrappedFinding>(n);
  for (let i = 0; i < n; i++) {
    const f = list[i]!;
    const mask = reviewDecision(f, rules).action === 'mask';
    if (useEffectiveSpan) {
      const sp = effectiveSpan(f);
      wrapped[i] = { finding: f, mask, start: sp.start, end: sp.end };
    } else {
      wrapped[i] = { finding: f, mask, start: f.start, end: f.end };
    }
  }

  // Sort by start ASC, end DESC to split into independent connected overlap clusters in O(n)
  wrapped.sort((a, b) => a.start - b.start || b.end - a.end);

  let clusterStart = 0;
  let maxEnd = wrapped[0]!.end;

  for (let i = 1; i < n; i++) {
    const item = wrapped[i]!;
    if (item.start >= maxEnd) {
      if (i - clusterStart === 1) {
        accepted.push(wrapped[clusterStart]!.finding);
      } else {
        resolveCluster(wrapped.slice(clusterStart, i), accepted);
      }
      clusterStart = i;
      maxEnd = item.end;
    } else if (item.end > maxEnd) {
      maxEnd = item.end;
    }
  }

  if (n - clusterStart === 1) {
    accepted.push(wrapped[clusterStart]!.finding);
  } else {
    resolveCluster(wrapped.slice(clusterStart, n), accepted);
  }
}

export function resolveOverlaps(findings: RawFinding[], rules = createEmptyReviewRules()): RawFinding[] {
  if (findings.length <= 1) {
    return findings.slice();
  }

  // Group by (sourceId, target), and within each group partition JSON leaves
  // by jsonInfo.rawStart so inner spans compare accurately against each other
  // and against whole-leaf replacements.
  const plainGroups = new Map<string, RawFinding[]>();
  const jsonLeafGroups = new Map<string, RawFinding[]>();

  for (const f of findings) {
    if (f.jsonInfo !== undefined) {
      const leafKey = `${f.sourceId}\0${f.target}\0${f.jsonInfo.rawStart}`;
      let list = jsonLeafGroups.get(leafKey);
      if (!list) {
        list = [];
        jsonLeafGroups.set(leafKey, list);
      }
      list.push(f);
    } else {
      const groupKey = `${f.sourceId}\0${f.target}`;
      let list = plainGroups.get(groupKey);
      if (!list) {
        list = [];
        plainGroups.set(groupKey, list);
      }
      list.push(f);
    }
  }

  const accepted: RawFinding[] = [];

  for (const list of plainGroups.values()) {
    resolveGroupOverlaps(list, false, rules, accepted);
  }

  for (const list of jsonLeafGroups.values()) {
    resolveGroupOverlaps(list, true, rules, accepted);
  }

  accepted.sort(compareDisplayOrder);
  return accepted;
}

function scanPlaceholderCollisions(text: string, collisions: Set<string>): void {
  if (!text.includes('_')) return;
  PLACEHOLDER_COLLISION_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PLACEHOLDER_COLLISION_RE.exec(text)) !== null) {
    collisions.add(m[0]);
  }
}

export function collectLiteralPlaceholderCollisions(sources: SourceItem[]): Set<string> {
  const collisions = new Set<string>();
  for (const source of sources) {
    scanPlaceholderCollisions(source.content, collisions);
    scanPlaceholderCollisions(source.name, collisions);
  }
  return collisions;
}

/** The exact text that a mask replaces. An overlap can make it longer than `matchValue`. */
function maskedText(finding: RawFinding, source: SourceItem | undefined): string {
  if (finding.jsonInfo) {
    const { start, end } = effectiveSpan(finding);
    return finding.jsonInfo.decodedValue.slice(start, end);
  }
  const text = source?.[finding.target].slice(finding.start, finding.end) ?? finding.matchValue;
  return stripAnsiForScan(text)?.text ?? text;
}

export function assignReplacementLabels(params: {
  findings: RawFinding[];
  sources: SourceItem[];
  rules: ReviewRules;
  existingMap: ReplacementMapState;
}): {
  resolved: ResolvedFinding[];
  nextMap: ReplacementMapState;
} {
  const { findings, sources, rules, existingMap } = params;

  const nextMap: ReplacementMapState = {
    entries: { ...existingMap.entries },
    nextIndex: { ...existingMap.nextIndex },
    originals: { ...existingMap.originals },
  };
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  /** Value of each label in this run, or null when one label stands for two values */
  const labelKeys = new Map<string, string | null>();

  const collisions = collectLiteralPlaceholderCollisions(sources);
  const usedLabels = new Set<string>();
  for (const key in nextMap.entries) {
    if (Object.prototype.hasOwnProperty.call(nextMap.entries, key)) {
      const label = nextMap.entries[key];
      if (label !== undefined) {
        usedLabels.add(label);
      }
    }
  }

  const resolved: ResolvedFinding[] = [];

  for (const finding of findings) {
    const decisionKey = makeDecisionKey(finding.category, finding.lookupKey);
    const { action, userOverride } = reviewDecision(finding, rules);

    if (action === 'mask') {
      const mapKey = makeMapKey(finding.labelPrefix, finding.lookupKey);
      const customLabel = rules.customLabels?.[decisionKey]?.trim();
      let label: string;
      if (customLabel && customLabel.length > 0) {
        label = customLabel;
        nextMap.entries[mapKey] = label;
        usedLabels.add(label);
      } else {
        const existing = nextMap.entries[mapKey];
        if (existing !== undefined) {
          label = existing;
        } else {
          let n = nextMap.nextIndex[finding.labelPrefix] ?? 1;
          if (n < 1) n = 1;
          let candidate = `${finding.labelPrefix}_${n}`;
          while (collisions.has(candidate) || usedLabels.has(candidate)) {
            n += 1;
            candidate = `${finding.labelPrefix}_${n}`;
          }
          label = candidate;
          nextMap.entries[mapKey] = label;
          nextMap.nextIndex[finding.labelPrefix] = n + 1;
          usedLabels.add(label);
        }
      }

      const jsonTypeChanged = Boolean(
        finding.jsonInfo &&
          (finding.jsonInfo.valueType === 'number' || finding.jsonInfo.valueType === 'boolean'),
      );

      const unquoted = jsonTypeChanged || finding.quoteReplacement === true;
      const labelKey = labelKeys.get(label);
      if (labelKey === undefined) {
        labelKeys.set(label, finding.lookupKey);
        nextMap.originals![label] = {
          value: maskedText(finding, sourceById.get(finding.sourceId)),
          unquoted,
        };
      } else if (labelKey !== null && labelKey !== finding.lookupKey) {
        // The user gave two values the same label, so it cannot be turned back.
        labelKeys.set(label, null);
        delete nextMap.originals![label];
      } else if (labelKey !== null && !unquoted) {
        // The value also occurs as text, so quotes around the label can be real.
        nextMap.originals![label]!.unquoted = false;
      }

      resolved.push({
        ...finding,
        action,
        userOverride,
        replacementLabel: label,
        jsonTypeChanged,
      });
    } else {
      resolved.push({
        ...finding,
        action,
        userOverride,
        jsonTypeChanged: false,
      });
    }
  }

  return { resolved, nextMap };
}

export function isGeneratedPlaceholder(value: string, map: ReplacementMapState): boolean {
  for (const key in map.entries) {
    if (Object.prototype.hasOwnProperty.call(map.entries, key) && map.entries[key] === value) {
      return true;
    }
  }
  return false;
}
