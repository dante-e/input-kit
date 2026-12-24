import type {
  CleanupOptions,
  DecisionAction,
  FindingCategory,
  OutputFormat,
  PipelineResult,
  ReplacementMapState,
  ReviewRules,
  SourceItem,
} from '../core/types.ts';
import {
  createPaymentExampleSources,
  createSource,
  importBrowserFiles,
  stripToBasename,
  updateSourceContent,
} from '../core/input.ts';
import {
  createEmptyReplacementMap,
  createEmptyReviewRules,
  makeDecisionKey,
} from '../core/review.ts';
import { createDefaultCleanupOptions } from '../core/pipeline.ts';
import { hasLabels } from '../core/restore.ts';
import {
  PipelineWorkerClient,
  type PipelineProgress,
} from '../worker/worker-client.ts';

export interface UndoEntry {
  label: string;
  sources: SourceItem[];
  activeSourceId: string | null;
  rules: ReviewRules;
  cleanup: CleanupOptions;
  outputFormat: OutputFormat;
}

export interface NoticeMessage {
  id: string;
  kind: 'info' | 'warning' | 'error';
  text: string;
}

/** A masked value that the user just made visible */
export interface RevealedValue {
  value: string;
  count: number;
}

export interface WorkspaceState {
  revision: number;
  sources: SourceItem[];
  activeSourceId: string | null;
  rules: ReviewRules;
  cleanup: CleanupOptions;
  outputFormat: OutputFormat;
  replacementMap: ReplacementMapState;
  /** Result for the current revision, or null while processing / stale */
  result: PipelineResult | null;
  /** True while the worker is computing the current revision */
  processing: boolean;
  progress: { phase: string; percent: number } | null;
  /** True when outputText is complete and matches current revision (governs Copy button enabled state) */
  outputReady: boolean;
  /** UI view states */
  showHighlights: boolean;
  mobileTab: 'input' | 'output';
  /** Wrap long lines in both panes instead of scrolling sideways */
  wrapLines: boolean;
  reviewPanelCategory: FindingCategory | 'all' | 'affected' | 'recheck' | null;
  showGuideModal: boolean;
  /** Text of the open reply dialog, or null when it is closed */
  reply: string | null;
  undoStack: UndoEntry[];
  lastRemovedSource: { source: SourceItem; index: number } | null;
  notices: NoticeMessage[];
  /** Only until the next change, so Undo always takes back this step */
  revealed: RevealedValue | null;
  lastCopyStatus: string | null;
}

const MAX_UNDO_ENTRIES = 50;
const MAX_NOTICES = 12;

function cloneRules(rules: ReviewRules): ReviewRules {
  return {
    valueDecisions: { ...rules.valueDecisions },
    categoryDecisions: { ...rules.categoryDecisions },
    customLabels: { ...(rules.customLabels ?? {}) },
    customLiterals: rules.customLiterals.map((item) => ({ ...item })),
    customFields: rules.customFields.map((item) => ({ ...item })),
  };
}

function normalizeLabelPrefix(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

function countOccurrencesInText(haystack: string, needle: string): number {
  if (needle.length === 0 || haystack.length < needle.length) {
    return 0;
  }
  let count = 0;
  let offset = 0;
  while (offset <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, offset);
    if (idx === -1) break;
    count += 1;
    offset = idx + needle.length;
  }
  return count;
}

function createInitialState(): WorkspaceState {
  return {
    revision: 0,
    sources: [],
    activeSourceId: null,
    rules: createEmptyReviewRules(),
    cleanup: createDefaultCleanupOptions(),
    outputFormat: 'markdown',
    replacementMap: createEmptyReplacementMap(),
    result: null,
    processing: false,
    progress: null,
    outputReady: false,
    showHighlights: true,
    mobileTab: 'input',
    wrapLines: true,
    reviewPanelCategory: null,
    showGuideModal: false,
    reply: null,
    undoStack: [],
    lastRemovedSource: null,
    notices: [],
    revealed: null,
    lastCopyStatus: null,
  };
}

export class WorkspaceStore {
  /** On unless the address has ?ml=0 */
  experimentalMl = true;
  private state: WorkspaceState = createInitialState();
  private readonly listeners = new Set<(state: WorkspaceState) => void>();
  private readonly workerClient: PipelineWorkerClient;
  private idCounter = 0;
  /** Incremented on clearWorkspace() to cancel in-flight async file imports */
  private sessionEpoch = 0;
  /** Last output that the user copied. Labels in a later paste mean that it is a reply. */
  private copiedOutput: string | null = null;

  constructor(workerClient?: PipelineWorkerClient) {
    this.workerClient =
      workerClient ??
      new PipelineWorkerClient({
        onProgress: (progress: PipelineProgress) => {
          this.handleProgress(progress);
        },
      });
  }

  getState(): WorkspaceState {
    return this.state;
  }

  subscribe(listener: (state: WorkspaceState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  loadExample(): void {
    const undoStack =
      this.state.sources.length > 0
        ? this.pushUndo('Load example')
        : this.state.undoStack;
    const exampleSources = createPaymentExampleSources();
    const firstSource = exampleSources[0];
    this.commitPipelineChange({
      sources: exampleSources,
      activeSourceId: firstSource ? firstSource.id : null,
      rules: createEmptyReviewRules(),
      cleanup: createDefaultCleanupOptions(),
      outputFormat: 'markdown',
      undoStack,
      lastRemovedSource: null,
      notices: [],
      reviewPanelCategory: null,
      lastCopyStatus: null,
    });
  }

  pasteText(
    text: string,
    mode: 'replace-if-empty-else-add' | 'add' | 'replace-active',
  ): void {
    if (text.length === 0 && mode !== 'replace-active') {
      return;
    }

    const { sources, activeSourceId } = this.state;
    const onlyEmptyPaste =
      sources.length === 1 &&
      sources[0] !== undefined &&
      sources[0].content.length === 0 &&
      sources[0].origin !== 'file';
    const isWorkspaceEmpty = sources.length === 0 || onlyEmptyPaste;

    if (mode === 'replace-active') {
      const activeIdx = sources.findIndex((s) => s.id === activeSourceId);
      if (activeIdx !== -1) {
        const current = sources[activeIdx]!;
        if (current.content === text) return;
        const undoStack =
          current.content.length > 0
            ? this.pushUndo('Replace active input')
            : this.state.undoStack;
        const updated = updateSourceContent(current, text);
        const nextSources = [...sources];
        nextSources[activeIdx] = updated;
        this.commitPipelineChange({
          sources: nextSources,
          activeSourceId: updated.id,
          undoStack,
          lastCopyStatus: null,
        });
        return;
      }
      // Fall through to creating a source when no active source exists
      const created = createSource({
        content: text,
        origin: 'paste',
        existingCount: sources.length,
      });
      this.commitPipelineChange({
        sources: [...sources, created],
        activeSourceId: created.id,
        lastCopyStatus: null,
      });
      return;
    }

    if (mode === 'replace-if-empty-else-add' && isWorkspaceEmpty) {
      if (onlyEmptyPaste) {
        const target = sources[0]!;
        const updated = updateSourceContent(target, text);
        this.commitPipelineChange({
          sources: [updated],
          activeSourceId: updated.id,
          lastCopyStatus: null,
        });
      } else {
        const created = createSource({
          content: text,
          origin: 'paste',
          existingCount: 0,
        });
        this.commitPipelineChange({
          sources: [created],
          activeSourceId: created.id,
          lastCopyStatus: null,
        });
      }
      return;
    }

    // Add a new source
    const undoStack = !isWorkspaceEmpty
      ? this.pushUndo('Add pasted input')
      : this.state.undoStack;
    const created = createSource({
      content: text,
      origin: 'paste',
      existingCount: sources.length,
    });
    this.commitPipelineChange({
      sources: [...sources, created],
      activeSourceId: created.id,
      undoStack,
      lastCopyStatus: null,
    });
  }

  /** Paste from outside a text field. A reply to the copied output opens in the reply dialog. */
  pasteFromClipboard(text: string): void {
    if (this.copiedOutput !== null && this.isReply(text)) {
      this.setReply(text);
      return;
    }
    this.pasteText(text, 'replace-if-empty-else-add');
    this.setMobileTab('input');
  }

  /** True when the text uses labels of this session and is not the output itself. */
  isReply(text: string): boolean {
    return text !== this.copiedOutput && hasLabels(text, this.state.replacementMap);
  }

  setReply(reply: string | null): void {
    if (this.state.reply === reply) return;
    this.setState({ reply });
  }

  setCopiedOutput(text: string): void {
    this.copiedOutput = text;
  }

  addEmptySource(name?: string): SourceItem {
    const undoStack = this.pushUndo('Add input');
    const created = createSource({
      name,
      content: '',
      origin: 'paste',
      existingCount: this.state.sources.length,
    });
    this.commitPipelineChange({
      sources: [...this.state.sources, created],
      activeSourceId: created.id,
      undoStack,
      lastCopyStatus: null,
    });
    return created;
  }

  updateActiveSourceContent(content: string): void {
    const { sources, activeSourceId } = this.state;
    const activeIdx = sources.findIndex((s) => s.id === activeSourceId);
    if (activeIdx === -1) {
      if (sources.length === 0) {
        const created = createSource({
          content,
          origin: 'paste',
          existingCount: 0,
        });
        this.commitPipelineChange({
          sources: [created],
          activeSourceId: created.id,
          lastCopyStatus: null,
        });
      }
      return;
    }

    const current = sources[activeIdx]!;
    if (current.content === content) {
      return;
    }

    // Intentionally do NOT record on workspace undoStack so native textarea Ctrl/Cmd+Z works cleanly.
    const updated = updateSourceContent(current, content);
    const nextSources = [...sources];
    nextSources[activeIdx] = updated;
    this.commitPipelineChange({
      sources: nextSources,
      lastCopyStatus: null,
    });
  }

  selectSource(id: string): void {
    if (this.state.activeSourceId === id) return;
    if (!this.state.sources.some((s) => s.id === id)) return;
    this.setState({ activeSourceId: id });
  }

  renameSource(id: string, name: string): void {
    const idx = this.state.sources.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const current = this.state.sources[idx]!;
    const stripped = stripToBasename(name).trim();
    const nextName = stripped.length > 0 ? stripped : 'Untitled';
    if (current.name === nextName) return;

    const undoStack = this.pushUndo('Rename input');
    const nextSources = [...this.state.sources];
    nextSources[idx] = { ...current, name: nextName };
    this.commitPipelineChange({
      sources: nextSources,
      undoStack,
      lastCopyStatus: null,
    });
  }

  reorderSource(id: string, direction: 'up' | 'down'): void {
    const idx = this.state.sources.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    this.reorderSourceTo(id, targetIdx);
  }

  reorderSourceTo(id: string, targetIndex: number): void {
    const idx = this.state.sources.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const clampedTarget = Math.max(0, Math.min(this.state.sources.length - 1, targetIndex));
    if (clampedTarget === idx) return;

    const undoStack = this.pushUndo('Reorder inputs');
    const nextSources = [...this.state.sources];
    const [moving] = nextSources.splice(idx, 1);
    if (!moving) return;
    nextSources.splice(clampedTarget, 0, moving);

    // Preserves session replacementMap so placeholder labels never renumber.
    this.commitPipelineChange({
      sources: nextSources,
      undoStack,
      lastCopyStatus: null,
    });
  }

  toggleExcludeSource(id: string): void {
    const idx = this.state.sources.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const current = this.state.sources[idx]!;
    const undoStack = this.pushUndo(
      current.excluded ? 'Include input' : 'Exclude input',
    );
    const nextSources = [...this.state.sources];
    nextSources[idx] = { ...current, excluded: !current.excluded };
    this.commitPipelineChange({
      sources: nextSources,
      undoStack,
      lastCopyStatus: null,
    });
  }

  removeSource(id: string): void {
    const idx = this.state.sources.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const removed = this.state.sources[idx]!;
    const undoStack = this.pushUndo(`Remove ${removed.name}`);
    const nextSources = this.state.sources.filter((s) => s.id !== id);
    let nextActiveId = this.state.activeSourceId;
    if (nextActiveId === id) {
      const fallback = nextSources[Math.min(idx, nextSources.length - 1)];
      nextActiveId = fallback ? fallback.id : null;
    }

    this.commitPipelineChange({
      sources: nextSources,
      activeSourceId: nextActiveId,
      undoStack,
      lastRemovedSource: { source: removed, index: idx },
      lastCopyStatus: null,
    });
  }

  restoreLastRemovedSource(): void {
    const removed = this.state.lastRemovedSource;
    if (!removed) return;

    const undoStack = this.pushUndo(`Restore ${removed.source.name}`);
    const insertIdx = Math.min(removed.index, this.state.sources.length);
    const nextSources = [...this.state.sources];
    nextSources.splice(insertIdx, 0, removed.source);

    this.commitPipelineChange({
      sources: nextSources,
      activeSourceId: removed.source.id,
      undoStack,
      lastRemovedSource: null,
      lastCopyStatus: null,
    });
  }

  async importFiles(files: FileList | File[]): Promise<void> {
    const epoch = this.sessionEpoch;
    const { added, skipped, warnings } = await importBrowserFiles(
      files,
      this.state.sources.length,
    );

    // Discard if Clear was invoked while files were being read
    if (epoch !== this.sessionEpoch) {
      return;
    }

    const newNotices: NoticeMessage[] = [];
    for (const item of skipped) {
      newNotices.push({
        id: this.nextId('notice'),
        kind: 'error',
        text: `Skipped ${item.name}: ${item.reason}`,
      });
    }
    for (const item of warnings) {
      newNotices.push({
        id: this.nextId('notice'),
        kind: 'warning',
        text: `${item.name}: ${item.warning}`,
      });
    }

    const mergedNotices = [...this.state.notices, ...newNotices].slice(-MAX_NOTICES);

    if (added.length === 0) {
      if (newNotices.length > 0) {
        this.setState({ notices: mergedNotices });
      }
      return;
    }

    const undoStack = this.pushUndo(
      added.length === 1 ? `Import ${added[0]!.name}` : `Import ${added.length} files`,
    );
    const firstAdded = added[0]!;
    this.commitPipelineChange({
      sources: [...this.state.sources, ...added],
      activeSourceId: firstAdded.id,
      undoStack,
      notices: mergedNotices,
      lastCopyStatus: null,
    });
  }

  setFindingValueDecision(
    category: FindingCategory,
    lookupKey: string,
    action: DecisionAction,
  ): void {
    const key = makeDecisionKey(category, lookupKey);
    if (this.state.rules.valueDecisions[key] === action) {
      return;
    }
    const undoStack = this.pushUndo(
      action === 'mask' ? 'Mask value' : 'Keep value',
    );
    const nextRules = cloneRules(this.state.rules);
    nextRules.valueDecisions[key] = action;
    const hidden = (this.state.result?.resolvedFindings ?? []).filter(
      (f) => f.action === 'mask' && f.category === category && f.lookupKey === lookupKey,
    );
    this.commitPipelineChange({
      rules: nextRules,
      revealed: action === 'keep' && hidden.length > 0
        ? { value: hidden[0]!.matchValue, count: hidden.length }
        : null,
      undoStack,
      lastCopyStatus: null,
    });
  }

  setAllFindingDecisions(action: DecisionAction): void {
    const findings = this.state.result?.resolvedFindings;
    if (!findings || findings.length === 0) return;

    const nextRules = cloneRules(this.state.rules);
    let changed = false;
    for (const f of findings) {
      const key = makeDecisionKey(f.category, f.lookupKey);
      if (f.action !== action || nextRules.valueDecisions[key] !== action) {
        nextRules.valueDecisions[key] = action;
        changed = true;
      }
    }
    if (!changed) return;

    const undoStack = this.pushUndo(
      action === 'mask' ? 'Mask all' : 'Unmask all',
    );
    this.commitPipelineChange({
      rules: nextRules,
      undoStack,
      lastCopyStatus: null,
    });
  }

  setCustomLabel(
    category: FindingCategory,
    lookupKey: string,
    newLabel: string,
  ): void {
    const trimmed = newLabel.trim();
    const key = makeDecisionKey(category, lookupKey);
    const current = this.state.rules.customLabels?.[key] ?? '';
    if (trimmed === current) return;

    const undoStack = this.pushUndo('Rename mask label');
    const nextRules = cloneRules(this.state.rules);
    if (!nextRules.customLabels) {
      nextRules.customLabels = {};
    }
    if (trimmed.length === 0) {
      delete nextRules.customLabels[key];
    } else {
      nextRules.customLabels[key] = trimmed;
    }
    this.commitPipelineChange({
      rules: nextRules,
      undoStack,
      lastCopyStatus: null,
    });
  }

  updateCustomLiteralPrefix(id: string, labelPrefix: string): void {
    const idx = this.state.rules.customLiterals.findIndex((item) => item.id === id);
    if (idx === -1) return;
    const normalized = normalizeLabelPrefix(labelPrefix, 'VALUE');
    if (this.state.rules.customLiterals[idx]!.labelPrefix === normalized) return;

    const undoStack = this.pushUndo('Rename custom rule');
    const nextRules = cloneRules(this.state.rules);
    nextRules.customLiterals[idx] = {
      ...nextRules.customLiterals[idx]!,
      labelPrefix: normalized,
    };
    this.commitPipelineChange({
      rules: nextRules,
      undoStack,
      lastCopyStatus: null,
    });
  }

  updateCustomFieldPrefix(id: string, labelPrefix: string): void {
    const idx = this.state.rules.customFields.findIndex((item) => item.id === id);
    if (idx === -1) return;
    const normalized = normalizeLabelPrefix(labelPrefix, 'FIELD');
    if (this.state.rules.customFields[idx]!.labelPrefix === normalized) return;

    const undoStack = this.pushUndo('Rename custom field');
    const nextRules = cloneRules(this.state.rules);
    nextRules.customFields[idx] = {
      ...nextRules.customFields[idx]!,
      labelPrefix: normalized,
    };
    this.commitPipelineChange({
      rules: nextRules,
      undoStack,
      lastCopyStatus: null,
    });
  }

  setCategoryDecision(
    category: FindingCategory,
    action: DecisionAction | null,
  ): void {
    const current = this.state.rules.categoryDecisions[category];
    if (action === null && current === undefined) return;
    if (action !== null && current === action) return;

    const undoStack = this.pushUndo(`Update ${category} rule`);
    const nextRules = cloneRules(this.state.rules);
    if (action === null) {
      delete nextRules.categoryDecisions[category];
    } else {
      nextRules.categoryDecisions[category] = action;
    }
    this.commitPipelineChange({
      rules: nextRules,
      undoStack,
      lastCopyStatus: null,
    });
  }

  addCustomLiteral(literal: string, labelPrefix?: string): void {
    if (literal.length === 0) return;
    // Case-sensitive deduplication so distinct secrets never collide
    if (this.state.rules.customLiterals.some((item) => item.literal === literal)) {
      return;
    }

    const undoStack = this.pushUndo('Add custom mask value');
    const nextRules = cloneRules(this.state.rules);
    nextRules.customLiterals.push({
      id: this.nextId('lit'),
      literal,
      labelPrefix: normalizeLabelPrefix(labelPrefix, 'VALUE'),
    });
    this.commitPipelineChange({
      rules: nextRules,
      undoStack,
      lastCopyStatus: null,
    });
  }

  removeCustomLiteral(id: string): void {
    if (!this.state.rules.customLiterals.some((item) => item.id === id)) {
      return;
    }
    const undoStack = this.pushUndo('Remove custom mask value');
    const nextRules = cloneRules(this.state.rules);
    nextRules.customLiterals = nextRules.customLiterals.filter(
      (item) => item.id !== id,
    );
    this.commitPipelineChange({
      rules: nextRules,
      undoStack,
      lastCopyStatus: null,
    });
  }

  addCustomField(fieldName: string, labelPrefix?: string): void {
    const trimmed = fieldName.trim();
    if (trimmed.length === 0) return;
    const lower = trimmed.toLowerCase();
    if (
      this.state.rules.customFields.some(
        (item) => item.fieldName.toLowerCase() === lower,
      )
    ) {
      return;
    }

    const undoStack = this.pushUndo('Add custom mask field');
    const nextRules = cloneRules(this.state.rules);
    nextRules.customFields.push({
      id: this.nextId('fld'),
      fieldName: trimmed,
      labelPrefix: normalizeLabelPrefix(labelPrefix, 'FIELD'),
    });
    this.commitPipelineChange({
      rules: nextRules,
      undoStack,
      lastCopyStatus: null,
    });
  }

  removeCustomField(id: string): void {
    if (!this.state.rules.customFields.some((item) => item.id === id)) {
      return;
    }
    const undoStack = this.pushUndo('Remove custom mask field');
    const nextRules = cloneRules(this.state.rules);
    nextRules.customFields = nextRules.customFields.filter(
      (item) => item.id !== id,
    );
    this.commitPipelineChange({
      rules: nextRules,
      undoStack,
      lastCopyStatus: null,
    });
  }

  countLiteralOccurrences(literal: string): {
    total: number;
    sourcesCount: number;
  } {
    if (literal.length === 0) {
      return { total: 0, sourcesCount: 0 };
    }
    let total = 0;
    let sourcesCount = 0;
    for (const source of this.state.sources) {
      if (source.excluded) continue;
      const inContent = countOccurrencesInText(source.content, literal);
      const inName = countOccurrencesInText(source.name, literal);
      const found = inContent + inName;
      if (found > 0) {
        total += found;
        sourcesCount += 1;
      }
    }
    return { total, sourcesCount };
  }

  toggleCleanupOption(key: keyof CleanupOptions): void {
    const undoStack = this.pushUndo(`Toggle ${key}`);
    const nextCleanup: CleanupOptions = {
      ...this.state.cleanup,
      [key]: !this.state.cleanup[key],
    };
    this.commitPipelineChange({
      cleanup: nextCleanup,
      undoStack,
      lastCopyStatus: null,
    });
  }

  setOutputFormat(format: OutputFormat): void {
    if (this.state.outputFormat === format) return;
    const undoStack = this.pushUndo(`Switch output to ${format}`);
    this.commitPipelineChange({
      outputFormat: format,
      undoStack,
      lastCopyStatus: null,
    });
  }

  toggleHighlights(): void {
    this.setState({ showHighlights: !this.state.showHighlights });
  }

  setMobileTab(tab: 'input' | 'output'): void {
    if (this.state.mobileTab === tab) return;
    this.setState({ mobileTab: tab });
  }

  setReviewPanel(panel: WorkspaceState['reviewPanelCategory']): void {
    if (this.state.reviewPanelCategory === panel) return;
    this.setState({ reviewPanelCategory: panel });
  }

  setShowGuideModal(open: boolean): void {
    if (this.state.showGuideModal === open) return;
    this.setState({ showGuideModal: open });
  }

  dismissNotice(id: string): void {
    const nextNotices = this.state.notices.filter((n) => n.id !== id);
    if (nextNotices.length === this.state.notices.length) return;
    this.setState({ notices: nextNotices });
  }

  dismissRevealed(): void {
    if (this.state.revealed === null) return;
    this.setState({ revealed: null });
  }

  undo(): void {
    if (this.state.undoStack.length === 0) return;
    const entry = this.state.undoStack[this.state.undoStack.length - 1]!;
    const remainingStack = this.state.undoStack.slice(0, -1);

    let nextActiveId = entry.activeSourceId;
    if (
      nextActiveId !== null &&
      !entry.sources.some((s) => s.id === nextActiveId)
    ) {
      const first = entry.sources[0];
      nextActiveId = first ? first.id : null;
    }

    const lastRemoved = this.state.lastRemovedSource;
    const clearLastRemoved =
      lastRemoved !== null &&
      entry.sources.some((s) => s.id === lastRemoved.source.id);

    // Preserves session replacementMap so placeholder labels never renumber
    this.commitPipelineChange({
      sources: [...entry.sources],
      activeSourceId: nextActiveId,
      rules: cloneRules(entry.rules),
      cleanup: { ...entry.cleanup },
      outputFormat: entry.outputFormat,
      undoStack: remainingStack,
      lastRemovedSource: clearLastRemoved ? null : lastRemoved,
      lastCopyStatus: null,
    });
  }

  clearWorkspace(): void {
    this.sessionEpoch += 1;
    this.workerClient.terminateAndReset();
    this.copiedOutput = null;
    const nextRevision = this.state.revision + 1;
    this.state = {
      ...createInitialState(),
      revision: nextRevision,
      showHighlights: this.state.showHighlights,
      wrapLines: this.state.wrapLines,
    };
    this.emit();
  }

  setWrapLines(wrapLines: boolean): void {
    if (this.state.wrapLines === wrapLines) return;
    this.setState({ wrapLines });
  }

  setCopyStatus(status: string | null): void {
    if (this.state.lastCopyStatus === status) return;
    this.setState({ lastCopyStatus: status });
  }

  private nextId(prefix: string): string {
    this.idCounter += 1;
    return `${prefix}_${this.idCounter}`;
  }

  private pushUndo(label: string): UndoEntry[] {
    const entry: UndoEntry = {
      label,
      sources: [...this.state.sources],
      activeSourceId: this.state.activeSourceId,
      rules: cloneRules(this.state.rules),
      cleanup: { ...this.state.cleanup },
      outputFormat: this.state.outputFormat,
    };
    const next = [...this.state.undoStack, entry];
    if (next.length > MAX_UNDO_ENTRIES) {
      return next.slice(next.length - MAX_UNDO_ENTRIES);
    }
    return next;
  }

  private setState(partial: Partial<WorkspaceState>): void {
    this.state = { ...this.state, ...partial };
    this.emit();
  }

  private commitPipelineChange(partial: Partial<WorkspaceState>): void {
    const nextRevision = this.state.revision + 1;
    const nextSources = partial.sources ?? this.state.sources;
    const hasSources = nextSources.length > 0;

    this.state = {
      ...this.state,
      revealed: null,
      ...partial,
      revision: nextRevision,
      result: null,
      outputReady: false,
      processing: hasSources,
      progress: hasSources ? { phase: 'Starting…', percent: 0 } : null,
    };
    this.emit();

    if (!hasSources) {
      return;
    }

    const request = {
      revision: nextRevision,
      sources: this.state.sources,
      rules: cloneRules(this.state.rules),
      cleanup: { ...this.state.cleanup },
      outputFormat: this.state.outputFormat,
      experimentalMl: this.experimentalMl,
      replacementMap: {
        entries: { ...this.state.replacementMap.entries },
        nextIndex: { ...this.state.replacementMap.nextIndex },
        originals: { ...this.state.replacementMap.originals },
      },
    };

    const dispatchedRevision = nextRevision;
    this.workerClient.process(request).then(
      (result) => {
        if (result === null || result.revision !== this.state.revision) {
          return;
        }
        this.setState({
          result,
          replacementMap: result.replacementMap,
          processing: false,
          progress: null,
          outputReady: true,
        });
      },
      (err: unknown) => {
        if (dispatchedRevision !== this.state.revision) {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Unexpected processing error';
        const errNotice: NoticeMessage = {
          id: this.nextId('notice'),
          kind: 'error',
          text: `Processing error: ${message}`,
        };
        const nextNotices: NoticeMessage[] = [
          ...this.state.notices,
          errNotice,
        ].slice(-MAX_NOTICES);
        this.setState({
          result: null,
          processing: false,
          progress: null,
          outputReady: false,
          notices: nextNotices,
        });
      },
    );
  }

  private handleProgress(progress: PipelineProgress): void {
    if (progress.revision !== this.state.revision) return;
    this.setState({
      processing: true,
      progress: { phase: progress.phase, percent: progress.percent },
    });
  }

  private emit(): void {
    const snapshot = this.state;
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
