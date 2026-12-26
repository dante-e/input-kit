import type {
  AffectedLine,
  FindingCategory,
  RecheckFinding,
  ResolvedFinding,
} from '../core/types.ts';
import type { WorkspaceState, WorkspaceStore } from '../state/store.ts';

const AFFECTED_REASON_LABELS: Record<AffectedLine['reason'], string> = {
  debug_filtered: 'debug',
  timestamp_stripped: 'timestamp',
  ansi_stripped: 'ansi',
  repeat_collapsed: 'repeat',
};

interface FindingGroup {
  category: FindingCategory;
  lookupKey: string;
  displayValue: string;
  reason: string;
  count: number;
  action: 'mask' | 'keep';
  severity: 'mask' | 'suggest';
  userOverride: boolean;
  replacementLabel?: string;
  jsonTypeChanged: boolean;
}

function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) {
    el.className = className;
  }
  if (text !== undefined) {
    el.textContent = text;
  }
  return el;
}

function truncateText(text: string, maxLen: number): string {
  const cleaned = text.replace(/[\r\n]+/g, ' ');
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

/** Values that wait for a decision come first, then the masks that are most likely to be wrong. */
function reviewRank(group: FindingGroup): number {
  if (group.userOverride || group.severity === 'mask') return 2;
  return group.action === 'keep' ? 0 : 1;
}

function groupFindings(findings: ResolvedFinding[]): FindingGroup[] {
  const map = new Map<string, FindingGroup>();

  for (const f of findings) {
    const key = `${f.category}:${f.lookupKey}`;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      if (f.jsonTypeChanged) existing.jsonTypeChanged = true;
      if (f.userOverride) existing.userOverride = true;
      else if (f.action === 'keep') {
        // One copy is hidden and another waits for a decision: ask about the value.
        existing.action = 'keep';
        existing.severity = f.severity;
      }
      if (f.action === 'mask' && !existing.replacementLabel && f.replacementLabel) {
        existing.replacementLabel = f.replacementLabel;
      }
      continue;
    }

    map.set(key, {
      category: f.category,
      lookupKey: f.lookupKey,
      displayValue: f.matchValue,
      reason: f.reason,
      count: 1,
      action: f.action,
      severity: f.severity,
      userOverride: f.userOverride,
      replacementLabel: f.replacementLabel,
      jsonTypeChanged: Boolean(f.jsonTypeChanged),
    });
  }

  return Array.from(map.values()).sort((a, b) => {
    const byRank = reviewRank(a) - reviewRank(b);
    if (byRank !== 0) return byRank;
    if (a.action !== b.action) return a.action === 'mask' ? -1 : 1;
    if (b.count !== a.count) return b.count - a.count;
    return a.displayValue.localeCompare(b.displayValue);
  });
}

const MAX_UNRESOLVED_ROWS = 6;

interface UnresolvedGroup {
  snippet: string;
  reason: string;
  count: number;
}

/** One row per value, most frequent first, so a repeated value does not crowd out the others. */
function groupUnresolved(findings: RecheckFinding[]): UnresolvedGroup[] {
  const map = new Map<string, UnresolvedGroup>();
  for (const { snippet, reason } of findings) {
    const key = JSON.stringify([snippet, reason]);
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(key, { snippet, reason, count: 1 });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

/**
 * Lightweight, contextual floating popovers — NO full-width bottom drawer,
 * NO 4-tab bar. Each popover opens right next to the button that triggered it:
 *   - `summary-btn` (bottom-left)  -> compact mask/review list + label rename
 *   - `+ Rule`      (top-right)    -> add custom literal or field name
 *   - `Filters`     (bottom-right) -> Filter debug, Strip timestamps, affected lines
 */
export class ReviewBarComponent {
  readonly element: HTMLElement;
  private readonly store: WorkspaceStore;

  private readonly popoverEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly bodyEl: HTMLElement;

  // Persistent custom-rules view so typing never loses focus on worker updates
  private readonly rulesWrapEl: HTMLElement;
  private readonly literalInput: HTMLInputElement;
  private readonly literalPrefixInput: HTMLInputElement;
  private readonly fieldInput: HTMLInputElement;
  private readonly fieldPrefixInput: HTMLInputElement;
  private readonly customListEl: HTMLElement;

  // Persistent filters view
  private readonly filtersWrapEl: HTMLElement;
  private readonly debugCheckbox: HTMLInputElement;
  private readonly tsCheckbox: HTMLInputElement;
  private readonly affectedListEl: HTMLElement;

  // Summary / findings view
  private readonly summaryWrapEl: HTMLElement;

  private mode: 'summary' | 'rules' | 'filters' | null = null;
  private lastSummaryKey = '';
  private lastCustomKey = '';
  private lastAffectedKey = '';
  private readonly onDocumentClick: (event: MouseEvent) => void;

  constructor(store: WorkspaceStore) {
    this.store = store;

    const root = createElement('div', 'popover-layer');
    root.hidden = true;

    this.popoverEl = createElement('div', 'floating-popover');
    this.popoverEl.setAttribute('role', 'dialog');
    this.popoverEl.dataset.testid = 'review-panel';

    const header = createElement('div', 'fpop-header');
    this.titleEl = createElement('span', 'fpop-title');
    const closeBtn = createElement('button', 'btn btn-xs btn-icon btn-ghost', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.dataset.testid = 'review-panel-close';
    closeBtn.addEventListener('click', () => {
      this.store.setReviewPanel(null);
    });
    header.append(this.titleEl, closeBtn);

    this.bodyEl = createElement('div', 'fpop-body');

    // --- 1. Summary / Findings list ---
    this.summaryWrapEl = createElement('div', 'fpop-section');
    this.summaryWrapEl.hidden = true;

    // --- 2. Custom rules ---
    this.rulesWrapEl = createElement('div', 'fpop-section');
    this.rulesWrapEl.hidden = true;

    const litForm = createElement('form', 'fpop-form');
    this.literalInput = document.createElement('input');
    this.literalInput.type = 'text';
    this.literalInput.className = 'fpop-input';
    this.literalInput.placeholder = 'Mask value (e.g. 5002)';
    this.literalInput.spellcheck = false;
    this.literalInput.dataset.testid = 'custom-literal-input';

    this.literalPrefixInput = document.createElement('input');
    this.literalPrefixInput.type = 'text';
    this.literalPrefixInput.className = 'fpop-input fpop-input-sm';
    this.literalPrefixInput.placeholder = 'Label';
    this.literalPrefixInput.spellcheck = false;
    this.literalPrefixInput.dataset.testid = 'custom-literal-prefix';

    const litAddBtn = createElement('button', 'btn btn-xs btn-primary', 'Add');
    litAddBtn.type = 'submit';
    litAddBtn.dataset.testid = 'add-custom-literal-btn';
    litForm.append(this.literalInput, this.literalPrefixInput, litAddBtn);
    litForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const val = this.literalInput.value;
      if (val.length === 0) return;
      this.store.addCustomLiteral(val, this.literalPrefixInput.value.trim() || undefined);
      this.literalInput.value = '';
      this.literalPrefixInput.value = '';
      this.literalInput.focus();
    });

    const fldForm = createElement('form', 'fpop-form');
    this.fieldInput = document.createElement('input');
    this.fieldInput.type = 'text';
    this.fieldInput.className = 'fpop-input';
    this.fieldInput.placeholder = 'Mask field (e.g. secret)';
    this.fieldInput.spellcheck = false;
    this.fieldInput.dataset.testid = 'custom-field-input';

    this.fieldPrefixInput = document.createElement('input');
    this.fieldPrefixInput.type = 'text';
    this.fieldPrefixInput.className = 'fpop-input fpop-input-sm';
    this.fieldPrefixInput.placeholder = 'Label';
    this.fieldPrefixInput.spellcheck = false;
    this.fieldPrefixInput.dataset.testid = 'custom-field-prefix';

    const fldAddBtn = createElement('button', 'btn btn-xs btn-primary', 'Add');
    fldAddBtn.type = 'submit';
    fldAddBtn.dataset.testid = 'add-custom-field-btn';
    fldForm.append(this.fieldInput, this.fieldPrefixInput, fldAddBtn);
    fldForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const val = this.fieldInput.value.trim();
      if (val.length === 0) return;
      this.store.addCustomField(val, this.fieldPrefixInput.value.trim() || undefined);
      this.fieldInput.value = '';
      this.fieldPrefixInput.value = '';
      this.fieldInput.focus();
    });

    this.customListEl = createElement('div', 'fpop-list');
    this.rulesWrapEl.append(litForm, fldForm, this.customListEl);

    // --- 3. Filters ---
    this.filtersWrapEl = createElement('div', 'fpop-section');
    this.filtersWrapEl.hidden = true;

    const makeFilterRow = (
      label: string,
      testId: string,
      onChange: () => void,
    ): HTMLInputElement => {
      const row = createElement('label', 'fpop-check-row');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.testid = testId;
      cb.addEventListener('change', onChange);
      row.append(cb, createElement('span', undefined, label));
      this.filtersWrapEl.append(row);
      return cb;
    };

    this.debugCheckbox = makeFilterRow('Filter debug lines', 'toggle-filter-debug', () => {
      this.store.toggleCleanupOption('filterDebugLines');
    });
    this.tsCheckbox = makeFilterRow('Strip timestamps', 'toggle-strip-timestamps', () => {
      this.store.toggleCleanupOption('stripTimestamps');
    });

    this.affectedListEl = createElement('div', 'fpop-affected');
    this.filtersWrapEl.append(this.affectedListEl);

    this.bodyEl.append(this.summaryWrapEl, this.rulesWrapEl, this.filtersWrapEl);
    this.popoverEl.append(header, this.bodyEl);
    root.append(this.popoverEl);
    this.element = root;

    this.onDocumentClick = (event: MouseEvent) => {
      if (this.mode === null) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (event.composedPath().includes(this.popoverEl)) return;
      if (this.popoverEl.contains(target) || !target.isConnected) return;
      // Ignore clicks on the trigger buttons themselves so they toggle cleanly
      if (
        target.closest('[data-testid="summary-btn"]') ||
        target.closest('[data-testid="add-mask-rule-btn"]') ||
        target.closest('[data-testid="more-filters-btn"]')
      ) {
        return;
      }
      this.store.setReviewPanel(null);
    };
    document.addEventListener('click', this.onDocumentClick);
  }

  toggleSummary(): void {
    if (this.mode === 'summary') {
      this.store.setReviewPanel(null);
    } else {
      this.store.setReviewPanel('all');
    }
  }

  toggleCustomRules(): void {
    if (this.mode === 'rules') {
      this.store.setReviewPanel(null);
    } else {
      this.store.setReviewPanel('custom_literal');
      window.setTimeout(() => this.literalInput.focus(), 0);
    }
  }

  toggleFilters(): void {
    if (this.mode === 'filters') {
      this.store.setReviewPanel(null);
    } else {
      this.store.setReviewPanel('affected');
    }
  }

  openRecheckTab(): void {
    this.store.setReviewPanel('recheck');
  }

  update(state: WorkspaceState): void {
    const panel = state.reviewPanelCategory;
    if (panel === null) {
      this.mode = null;
      this.element.hidden = true;
      return;
    }

    const nextMode: 'summary' | 'rules' | 'filters' =
      panel === 'custom_literal' || panel === 'custom_field'
        ? 'rules'
        : panel === 'affected'
          ? 'filters'
          : 'summary';

    this.mode = nextMode;
    this.element.hidden = false;
    this.popoverEl.dataset.anchor = nextMode;

    this.summaryWrapEl.hidden = nextMode !== 'summary';
    this.rulesWrapEl.hidden = nextMode !== 'rules';
    this.filtersWrapEl.hidden = nextMode !== 'filters';

    if (nextMode === 'rules') {
      this.titleEl.textContent = 'Custom rules';
      this.renderCustomRules(state);
    } else if (nextMode === 'filters') {
      this.titleEl.textContent = 'Filters';
      this.renderFilters(state);
    } else {
      this.titleEl.textContent = panel === 'recheck' ? 'Final recheck' : 'Findings';
      this.renderSummary(state);
    }
  }

  destroy(): void {
    document.removeEventListener('click', this.onDocumentClick);
  }

  private renderSummary(state: WorkspaceState): void {
    const rev = state.result?.revision ?? 0;
    const key = `${rev}:${state.reviewPanelCategory ?? ''}`;
    if (key === this.lastSummaryKey) return;
    this.lastSummaryKey = key;

    if (!state.result) {
      this.summaryWrapEl.replaceChildren(
        createElement('div', 'fpop-empty', 'No matches found'),
      );
      return;
    }

    const frag = document.createDocumentFragment();
    const groups = groupFindings(state.result.resolvedFindings);

    if (groups.length === 0) {
      frag.append(createElement('div', 'fpop-empty', 'No matches found'));
    } else {
      const allMasked = groups.every((g) => g.action === 'mask');
      const allUnmasked = groups.every((g) => g.action === 'keep');
      const bulkBar = createElement('div', 'fpop-bulk-actions');
      const maskAllBtn = createElement('button', 'btn btn-xs btn-secondary', 'Mask all');
      maskAllBtn.type = 'button';
      maskAllBtn.dataset.testid = 'mask-all-btn';
      maskAllBtn.disabled = allMasked;
      maskAllBtn.addEventListener('click', () => {
        this.store.setAllFindingDecisions('mask');
      });
      const unmaskAllBtn = createElement('button', 'btn btn-xs btn-ghost', 'Unmask all');
      unmaskAllBtn.type = 'button';
      unmaskAllBtn.dataset.testid = 'unmask-all-btn';
      unmaskAllBtn.disabled = allUnmasked;
      unmaskAllBtn.addEventListener('click', () => {
        this.store.setAllFindingDecisions('keep');
      });
      bulkBar.append(maskAllBtn, unmaskAllBtn);
      frag.append(bulkBar);

      for (const group of groups) {
        const row = createElement('div', 'fpop-finding-row');

        const toggleBtn = createElement('button', 'fpop-toggle-btn');
        toggleBtn.type = 'button';
        const isMasked = group.action === 'mask';
        toggleBtn.classList.add(
          isMasked
            ? 'is-masked'
            : group.userOverride
              ? 'is-kept'
              : 'is-review',
        );
        toggleBtn.textContent = isMasked ? 'Mask' : group.userOverride ? 'Kept' : 'Review';
        toggleBtn.title = isMasked ? 'Click to keep original.' : 'Click to mask everywhere.';
        toggleBtn.dataset.testid = isMasked ? 'decision-keep' : 'decision-mask';
        toggleBtn.addEventListener('click', () => {
          this.store.setFindingValueDecision(
            group.category,
            group.lookupKey,
            isMasked ? 'keep' : 'mask',
          );
        });

        const valWrap = createElement('div', 'fpop-finding-main');
        const origEl = createElement('code', 'fpop-orig', truncateText(group.displayValue, 28));
        origEl.title = group.displayValue;
        valWrap.append(origEl);

        if (isMasked && group.replacementLabel) {
          const arrow = createElement('span', 'fpop-arrow', '→');
          const lblInput = document.createElement('input');
          lblInput.type = 'text';
          lblInput.className = 'fpop-label-input';
          lblInput.value = group.replacementLabel;
          lblInput.spellcheck = false;
          lblInput.setAttribute('aria-label', `Label for ${group.displayValue}`);
          lblInput.title = 'Edit label. Press Enter to save.';
          const commit = () => {
            this.store.setCustomLabel(group.category, group.lookupKey, lblInput.value);
          };
          lblInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
              lblInput.blur();
            } else if (event.key === 'Escape') {
              event.stopPropagation();
              lblInput.value = group.replacementLabel ?? '';
              lblInput.blur();
            }
          });
          lblInput.addEventListener('blur', commit);
          valWrap.append(arrow, lblInput);
        } else {
          valWrap.append(
            createElement('span', 'fpop-count', `${group.count}×`),
          );
        }

        if (group.jsonTypeChanged) {
          valWrap.append(createElement('span', 'fpop-warn-tag', 'JSON type'));
        }

        row.append(valWrap, toggleBtn);
        frag.append(row);
      }
    }

    const unresolved = state.result.recheckFindings.filter((r) => !r.keptByUser);
    if (unresolved.length > 0) {
      const unresolvedGroups = groupUnresolved(unresolved);
      const warnBlock = createElement('div', 'fpop-recheck');
      warnBlock.append(
        createElement('div', 'fpop-recheck-title', `${unresolvedGroups.length} unresolved in output`),
      );
      for (const group of unresolvedGroups.slice(0, MAX_UNRESOLVED_ROWS)) {
        const line = createElement('div', 'fpop-recheck-item');
        line.dataset.testid = 'unresolved-row';
        const value = createElement('div', 'fpop-finding-main');
        value.append(createElement('code', 'fpop-orig', truncateText(group.snippet, 26)));
        if (group.count > 1) {
          value.append(createElement('span', 'fpop-count', `${group.count}×`));
        }
        const reason = createElement('span', 'fpop-recheck-reason', group.reason);
        reason.title = group.reason;
        line.append(value, reason);
        warnBlock.append(line);
      }
      const hiddenCount = unresolvedGroups.length - MAX_UNRESOLVED_ROWS;
      if (hiddenCount > 0) {
        warnBlock.append(createElement('div', 'fpop-count', `+${hiddenCount} more`));
      }
      frag.append(warnBlock);
    }

    this.summaryWrapEl.replaceChildren(frag);
  }

  private renderCustomRules(state: WorkspaceState): void {
    const key = `${state.rules.customLiterals.map((l) => `${l.id}:${l.literal}:${l.labelPrefix}`).join('|')}#${state.rules.customFields.map((f) => `${f.id}:${f.fieldName}:${f.labelPrefix}`).join('|')}`;
    if (key === this.lastCustomKey) return;
    this.lastCustomKey = key;

    const { customLiterals, customFields } = state.rules;
    if (customLiterals.length === 0 && customFields.length === 0) {
      this.customListEl.replaceChildren();
      this.customListEl.hidden = true;
      return;
    }

    this.customListEl.hidden = false;
    const frag = document.createDocumentFragment();

    for (const rule of customLiterals) {
      const row = createElement('div', 'fpop-rule-row');
      row.append(createElement('code', 'fpop-orig', truncateText(rule.literal, 20)));
      const prefix = document.createElement('input');
      prefix.type = 'text';
      prefix.className = 'fpop-label-input';
      prefix.value = rule.labelPrefix;
      prefix.spellcheck = false;
      prefix.title = 'Edit label prefix. Press Enter to save.';
      const save = () => this.store.updateCustomLiteralPrefix(rule.id, prefix.value);
      prefix.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          save();
          prefix.blur();
        }
      });
      prefix.addEventListener('blur', save);
      const del = createElement('button', 'btn btn-xs btn-icon btn-ghost', '×');
      del.type = 'button';
      del.setAttribute('aria-label', `Remove rule ${rule.literal}`);
      del.addEventListener('click', () => this.store.removeCustomLiteral(rule.id));
      row.append(prefix, del);
      frag.append(row);
    }

    for (const rule of customFields) {
      const row = createElement('div', 'fpop-rule-row');
      row.append(createElement('code', 'fpop-orig', `${truncateText(rule.fieldName, 18)}:`));
      const prefix = document.createElement('input');
      prefix.type = 'text';
      prefix.className = 'fpop-label-input';
      prefix.value = rule.labelPrefix;
      prefix.spellcheck = false;
      prefix.title = 'Edit label prefix. Press Enter to save.';
      const save = () => this.store.updateCustomFieldPrefix(rule.id, prefix.value);
      prefix.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          save();
          prefix.blur();
        }
      });
      prefix.addEventListener('blur', save);
      const del = createElement('button', 'btn btn-xs btn-icon btn-ghost', '×');
      del.type = 'button';
      del.setAttribute('aria-label', `Remove field rule ${rule.fieldName}`);
      del.addEventListener('click', () => this.store.removeCustomField(rule.id));
      row.append(prefix, del);
      frag.append(row);
    }

    this.customListEl.replaceChildren(frag);
  }

  private renderFilters(state: WorkspaceState): void {
    this.debugCheckbox.checked = state.cleanup.filterDebugLines;
    this.tsCheckbox.checked = state.cleanup.stripTimestamps;

    const affected: AffectedLine[] = [];
    if (state.result) {
      for (const sr of state.result.sourceResults) {
        for (const item of sr.affectedLines) {
          affected.push(item);
        }
      }
    }

    const key = `${state.result?.revision ?? 0}:${affected.length}`;
    if (key === this.lastAffectedKey) return;
    this.lastAffectedKey = key;

    if (affected.length === 0) {
      this.affectedListEl.hidden = true;
      this.affectedListEl.replaceChildren();
      return;
    }

    this.affectedListEl.hidden = false;
    const frag = document.createDocumentFragment();
    frag.append(
      createElement('div', 'fpop-affected-head', `${affected.length} affected lines`),
    );
    for (const line of affected.slice(0, 8)) {
      const row = createElement('div', 'fpop-affected-row');
      row.append(
        createElement('span', 'fpop-count', AFFECTED_REASON_LABELS[line.reason]),
        createElement('code', 'fpop-orig', truncateText(line.originalText, 30)),
      );
      frag.append(row);
    }
    this.affectedListEl.replaceChildren(frag);
  }
}
