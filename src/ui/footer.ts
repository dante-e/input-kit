import type { PipelineSummary } from '../core/types.ts';
import type { WorkspaceState, WorkspaceStore } from '../state/store.ts';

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

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/** How many values in the output still wait for a decision. The footer and Copy button share it. */
export function countUnreviewed(summary: PipelineSummary): number {
  let suggested = 0;
  for (const category of Object.values(summary.byCategory)) {
    suggested += category.suggested;
  }
  return Math.max(summary.unresolvedCount, suggested);
}

export interface FooterCallbacks {
  onToggleSummary: () => void;
  onOpenFilters: () => void;
  onPasteReply: () => void;
}

export class FooterComponent {
  readonly element: HTMLElement;
  readonly copySlot: HTMLElement;
  private readonly store: WorkspaceStore;
  private readonly summaryBtn: HTMLButtonElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly restoreBtn: HTMLButtonElement;
  private readonly replyBtn: HTMLButtonElement;
  private readonly filtersBtn: HTMLButtonElement;
  private readonly metaEl: HTMLElement;

  constructor(store: WorkspaceStore, callbacks: FooterCallbacks) {
    this.store = store;

    const footer = createElement('footer', 'app-footer');

    // Left: factual summary + conditional Undo + conditional Restore
    const left = createElement('div', 'footer-left');

    this.summaryBtn = createElement('button', 'footer-summary-btn');
    this.summaryBtn.type = 'button';
    this.summaryBtn.hidden = true;
    this.summaryBtn.dataset.testid = 'summary-btn';
    this.summaryBtn.addEventListener('click', () => {
      callbacks.onToggleSummary();
    });

    this.undoBtn = createElement('button', 'btn btn-xs btn-ghost', 'Undo');
    this.undoBtn.type = 'button';
    this.undoBtn.hidden = true;
    this.undoBtn.dataset.testid = 'undo-btn';
    this.undoBtn.addEventListener('click', () => {
      this.store.undo();
    });

    this.restoreBtn = createElement('button', 'btn btn-xs btn-ghost');
    this.restoreBtn.type = 'button';
    this.restoreBtn.hidden = true;
    this.restoreBtn.dataset.testid = 'restore-source-btn';
    this.restoreBtn.addEventListener('click', () => {
      this.store.restoreLastRemovedSource();
    });

    left.append(this.summaryBtn, this.undoBtn, this.restoreBtn);

    // Right: Filters + byte delta + ? + mobile Copy slot
    const right = createElement('div', 'footer-right');

    this.replyBtn = createElement('button', 'btn btn-xs btn-ghost footer-reply-btn', 'Paste reply');
    this.replyBtn.type = 'button';
    this.replyBtn.hidden = true;
    this.replyBtn.title = 'Turn the labels in a reply back into your values';
    this.replyBtn.dataset.testid = 'paste-reply-btn';
    this.replyBtn.addEventListener('click', () => {
      callbacks.onPasteReply();
    });

    this.filtersBtn = createElement('button', 'btn btn-xs btn-ghost', 'Filters');
    this.filtersBtn.type = 'button';
    this.filtersBtn.dataset.testid = 'more-filters-btn';
    this.filtersBtn.addEventListener('click', () => {
      callbacks.onOpenFilters();
    });

    this.metaEl = createElement('span', 'footer-meta');
    this.metaEl.dataset.testid = 'footer-meta';

    const guideBtn = createElement('button', 'footer-guide-btn', '?');
    guideBtn.type = 'button';
    guideBtn.title = 'User guide';
    guideBtn.setAttribute('aria-label', 'User guide');
    guideBtn.dataset.testid = 'guide-btn';
    guideBtn.addEventListener('click', () => {
      this.store.setShowGuideModal(true);
    });

    this.copySlot = createElement('div', 'footer-copy-slot');
    this.copySlot.hidden = true;

    right.append(this.replyBtn, this.filtersBtn, this.metaEl, guideBtn, this.copySlot);
    footer.append(left, right);
    this.element = footer;
  }

  update(state: WorkspaceState): void {
    // Summary button (NEVER shows "all safe")
    if (state.sources.length === 0) {
      this.summaryBtn.hidden = true;
      this.summaryBtn.textContent = '';
      this.summaryBtn.classList.remove('is-review', 'is-active');
    } else if (state.processing && !state.result) {
      this.summaryBtn.hidden = false;
      this.summaryBtn.textContent = state.progress
        ? `Scanning ${Math.round(state.progress.percent)}%`
        : 'Scanning…';
      this.summaryBtn.classList.remove('is-review');
      this.summaryBtn.classList.toggle('is-active', state.reviewPanelCategory !== null);
    } else if (state.result) {
      const {
        totalFindings,
        totalReplacements,
        totalRepeatedLinesCollapsed,
        keptCount,
      } = state.result.summary;

      const reviewCount = countUnreviewed(state.result.summary);
      this.summaryBtn.hidden = false;
      this.summaryBtn.classList.toggle('is-active', state.reviewPanelCategory !== null);

      if (totalFindings === 0 && totalRepeatedLinesCollapsed === 0) {
        this.summaryBtn.textContent = 'No matches found';
        this.summaryBtn.classList.remove('is-review');
      } else {
        const parts: string[] = [];
        if (totalReplacements > 0) {
          parts.push(`${totalReplacements} masked`);
        }
        if (reviewCount > 0) {
          parts.push(`${reviewCount} review`);
        }
        if (totalRepeatedLinesCollapsed > 0) {
          parts.push(
            totalRepeatedLinesCollapsed === 1
              ? '1 repeat'
              : `${totalRepeatedLinesCollapsed} repeats`,
          );
        }
        if (parts.length === 0 && keptCount > 0) {
          parts.push(`${keptCount} kept`);
        }
        this.summaryBtn.textContent = parts.join(' · ') || 'No matches found';
        this.summaryBtn.classList.toggle('is-review', reviewCount > 0);
      }
    } else {
      this.summaryBtn.hidden = true;
    }

    // Undo button
    const undoTop = state.undoStack[state.undoStack.length - 1];
    if (undoTop) {
      this.undoBtn.hidden = false;
      this.undoBtn.title = `Undo: ${undoTop.label}`;
      this.undoBtn.setAttribute('aria-label', `Undo ${undoTop.label}`);
    } else {
      this.undoBtn.hidden = true;
    }

    // Restore button
    if (state.lastRemovedSource) {
      const removedName = truncateText(state.lastRemovedSource.source.name, 18);
      this.restoreBtn.hidden = false;
      this.restoreBtn.textContent = `Restore ${removedName}`;
      this.restoreBtn.title = `Restore ${state.lastRemovedSource.source.name}`;
    } else {
      this.restoreBtn.hidden = true;
    }

    this.replyBtn.hidden = Object.keys(state.replacementMap.originals ?? {}).length === 0;

    // Filters button active indicator
    this.filtersBtn.classList.toggle(
      'btn-outline',
      state.reviewPanelCategory === 'affected' ||
        state.cleanup.filterDebugLines ||
        state.cleanup.stripTimestamps,
    );

    // Byte delta
    if (state.sources.length === 0) {
      this.metaEl.textContent = '';
    } else if (state.result) {
      const { inputBytes, outputBytes, outputLines } = state.result.summary;
      const lineLabel = outputLines === 1 ? '1 line' : `${outputLines} lines`;
      this.metaEl.textContent = `${formatBytes(inputBytes)} → ${formatBytes(outputBytes)} · ${lineLabel}`;
    } else {
      this.metaEl.textContent = '';
    }
  }

  destroy(): void {
    // Copy timer is owned by OutputPaneComponent
  }
}
