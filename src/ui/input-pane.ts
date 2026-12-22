import { PREVIEW_CHAR_LIMIT } from '../core/types.ts';
import type { NoticeMessage, WorkspaceState, WorkspaceStore } from '../state/store.ts';
import { SourceListComponent } from './source-list.ts';

const MAX_SELECTION_LEN = 200;
const MAX_GUTTER_LINES = 8000;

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

function truncateDisplay(text: string, maxLen: number): string {
  const singleLine = text.replace(/[\r\n\t]+/g, ' ');
  if (singleLine.length <= maxLen) {
    return singleLine;
  }
  return `${singleLine.slice(0, maxLen - 1)}…`;
}

/** The first MAX_GUTTER_LINES lines. Later lines get no number. */
function splitGutterLines(text: string): string[] {
  const lines: string[] = [];
  let pos = 0;
  while (lines.length < MAX_GUTTER_LINES) {
    const end = text.indexOf('\n', pos);
    if (end === -1) {
      lines.push(text.slice(pos));
      break;
    }
    lines.push(text.slice(pos, end));
    pos = end + 1;
  }
  return lines;
}

export class InputPaneComponent {
  readonly element: HTMLElement;
  private readonly store: WorkspaceStore;
  private readonly sourceList: SourceListComponent;
  private readonly pasteHintEl: HTMLElement;
  private readonly maskSelectionBtn: HTMLButtonElement;
  private readonly fileInput: HTMLInputElement;
  private readonly pasteBtn: HTMLButtonElement;
  private readonly actionsSepEl: HTMLElement;
  private readonly noticesEl: HTMLElement;
  private readonly sourceBannerEl: HTMLElement;
  private readonly boundedBannerEl: HTMLElement;
  private readonly gutterEl: HTMLElement;
  private readonly boundedPreviewEl: HTMLElement;
  private readonly textarea: HTMLTextAreaElement;
  private readonly emptyOverlayEl: HTMLElement;

  private lastSourceId: string | null = null;
  private lastNoticesRef: NoticeMessage[] | null = null;
  private lastBoundedKey = '';
  private gutterText = '';
  private gutterLines: string[] = [];
  private selectedText = '';
  private lastSelectionRevision = -1;
  private pasteHintTimer: number | null = null;

  constructor(store: WorkspaceStore) {
    this.store = store;

    const pane = createElement('section', 'pane pane-input');
    pane.setAttribute('aria-label', 'Input pane');

    // Unified 38px Input header: draggable tabs left | minimal Mask + Files + Paste right
    const header = createElement('div', 'pane-header');

    this.sourceList = new SourceListComponent(store, {
      onAddSource: () => {
        this.store.addEmptySource();
        this.store.setMobileTab('input');
        this.focusEditor();
      },
    });

    const rightControls = createElement('div', 'input-header-right');

    this.pasteHintEl = createElement('span', 'pane-hint', 'Press Ctrl/Cmd+V');
    this.pasteHintEl.hidden = true;
    this.pasteHintEl.setAttribute('role', 'status');
    this.pasteHintEl.dataset.testid = 'paste-hint';

    // Minimal resting-to-active "Mask" button (fits seamlessly with header controls)
    this.maskSelectionBtn = createElement('button', 'ctrl-toggle sel-mask-btn', 'Mask');
    this.maskSelectionBtn.type = 'button';
    this.maskSelectionBtn.disabled = true;
    this.maskSelectionBtn.title = 'Select text to mask everywhere';
    this.maskSelectionBtn.dataset.testid = 'mask-everywhere-btn';
    // Prevent mousedown from collapsing selection on Safari/WebKit before click fires
    this.maskSelectionBtn.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    this.maskSelectionBtn.addEventListener('click', () => {
      const literal = this.selectedText;
      if (literal.length === 0) return;
      this.store.addCustomLiteral(literal);
      this.clearSelectionState();
      if (!this.textarea.hidden) {
        this.textarea.focus();
      }
    });

    this.actionsSepEl = createElement('span', 'ctrl-sep');

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.multiple = true;
    this.fileInput.className = 'sr-only';
    this.fileInput.setAttribute('aria-hidden', 'true');
    this.fileInput.tabIndex = -1;
    this.fileInput.dataset.testid = 'file-input';
    this.fileInput.addEventListener('change', () => {
      const files = this.fileInput.files;
      if (files && files.length > 0) {
        void this.store.importFiles(files);
        this.store.setMobileTab('input');
      }
      this.fileInput.value = '';
    });

    const addFilesBtn = createElement('button', 'ctrl-toggle', 'Files');
    addFilesBtn.type = 'button';
    addFilesBtn.title = 'Add UTF-8 text files';
    addFilesBtn.dataset.testid = 'add-files-btn';
    addFilesBtn.addEventListener('click', () => {
      this.fileInput.click();
    });

    this.pasteBtn = createElement('button', 'ctrl-toggle', 'Paste');
    this.pasteBtn.type = 'button';
    this.pasteBtn.title = 'Paste from clipboard';
    this.pasteBtn.dataset.testid = 'header-paste-btn';
    this.pasteBtn.addEventListener('click', () => {
      void this.handlePasteClick();
    });

    rightControls.append(
      this.pasteHintEl,
      this.maskSelectionBtn,
      this.actionsSepEl,
      this.fileInput,
      addFilesBtn,
      this.pasteBtn,
    );
    header.append(this.sourceList.element, rightControls);

    // Dismissible workspace notices (skipped files, sensitive warnings, errors)
    this.noticesEl = createElement('div', 'notice-list');
    this.noticesEl.hidden = true;
    this.noticesEl.dataset.testid = 'notice-list';

    // Active source banners (invalid JSON / sensitive filename / excluded)
    this.sourceBannerEl = createElement('div', 'source-banners');
    this.sourceBannerEl.hidden = true;

    // Large source bounded preview banner
    this.boundedBannerEl = createElement('div', 'bounded-banner is-amber');
    this.boundedBannerEl.hidden = true;
    this.boundedBannerEl.dataset.testid = 'input-bounded-banner';

    // Editor body with line numbers. The gutter holds an invisible copy of each line that
    // wraps exactly like the editor, so every number stays beside the start of its line.
    const body = createElement('div', 'pane-body pane-input-body');
    const editorWrap = createElement('div', 'editor-wrap');

    this.gutterEl = createElement('div', 'editor-gutter');
    this.gutterEl.setAttribute('aria-hidden', 'true');

    this.textarea = document.createElement('textarea');
    this.textarea.className = 'code-editor';
    this.textarea.spellcheck = false;
    this.textarea.setAttribute('aria-label', 'Input text');
    this.textarea.setAttribute('placeholder', 'Paste logs, JSON, or code…');
    this.textarea.dataset.testid = 'input-editor';

    this.textarea.addEventListener('input', () => {
      const value = this.textarea.value;
      const currentState = this.store.getState();
      if (currentState.sources.length === 0) {
        this.store.updateActiveSourceContent(value);
        this.lastSourceId = this.store.getState().activeSourceId;
      } else {
        this.store.updateActiveSourceContent(value);
      }
      this.syncGutter(value);
      this.clearSelectionState();
    });

    this.textarea.addEventListener('scroll', () => {
      this.gutterEl.scrollTop = this.textarea.scrollTop;
    });

    const handleSelectionChange = () => {
      this.syncSelectionFromTextarea();
    };
    this.textarea.addEventListener('select', handleSelectionChange);
    this.textarea.addEventListener('mouseup', handleSelectionChange);
    this.textarea.addEventListener('keyup', handleSelectionChange);
    this.textarea.addEventListener('blur', (event) => {
      if (event.relatedTarget === this.maskSelectionBtn) {
        return;
      }
      this.clearSelectionState();
    });

    // Bounded read-only preview for very large inputs
    this.boundedPreviewEl = createElement('pre', 'code-editor code-editor-readonly');
    this.boundedPreviewEl.hidden = true;
    this.boundedPreviewEl.tabIndex = 0;
    this.boundedPreviewEl.dataset.testid = 'input-bounded-preview';
    this.boundedPreviewEl.addEventListener('scroll', () => {
      this.gutterEl.scrollTop = this.boundedPreviewEl.scrollTop;
    });
    this.boundedPreviewEl.addEventListener('mouseup', () => {
      this.syncSelectionFromBoundedPreview();
    });
    this.boundedPreviewEl.addEventListener('keyup', () => {
      this.syncSelectionFromBoundedPreview();
    });

    editorWrap.append(this.gutterEl, this.textarea, this.boundedPreviewEl);

    // Minimal centered empty state overlay (pointer-events pass through empty space)
    this.emptyOverlayEl = createElement('div', 'empty-state-overlay');
    this.emptyOverlayEl.dataset.testid = 'empty-state';

    const emptyCard = createElement('div', 'empty-state-card');
    const emptyTitle = createElement(
      'p',
      'empty-state-title',
      'Prepare logs, JSON, and code for AI',
    );
    const emptyHint = createElement(
      'p',
      'empty-state-hint',
      'Mask a value once to use the same label in all inputs.',
    );
    const emptyActions = createElement('div', 'empty-state-actions');

    const pasteBtn = createElement('button', 'btn btn-primary btn-lg', 'Paste');
    pasteBtn.type = 'button';
    pasteBtn.dataset.testid = 'empty-paste-btn';
    pasteBtn.addEventListener('click', () => {
      void this.handlePasteClick();
    });

    const exampleBtn = createElement('button', 'btn btn-link btn-lg', 'Try example');
    exampleBtn.type = 'button';
    exampleBtn.dataset.testid = 'try-example';
    exampleBtn.addEventListener('click', () => {
      this.store.loadExample();
    });

    emptyActions.append(pasteBtn, exampleBtn);
    emptyCard.append(emptyTitle, emptyHint, emptyActions);
    this.emptyOverlayEl.append(emptyCard);

    body.append(editorWrap, this.emptyOverlayEl);
    pane.append(
      header,
      this.noticesEl,
      this.sourceBannerEl,
      this.boundedBannerEl,
      body,
    );
    this.element = pane;
  }

  async handlePasteClick(): Promise<void> {
    const readText = navigator.clipboard?.readText;
    if (typeof readText === 'function') {
      try {
        const text = await readText.call(navigator.clipboard);
        if (text.length > 0) {
          this.store.pasteText(text, 'replace-if-empty-else-add');
          this.store.setMobileTab('input');
          return;
        }
      } catch {
        // Permission denied or unavailable — fall back gracefully to editor focus hint
      }
    }
    this.store.setMobileTab('input');
    this.focusEditor();
    this.showPasteHint();
  }

  update(state: WorkspaceState): void {
    this.sourceList.update(state);
    this.renderNotices(state.notices);

    const hasSources = state.sources.length > 0;
    this.maskSelectionBtn.hidden = !hasSources;
    this.actionsSepEl.hidden = !hasSources;
    this.pasteBtn.classList.toggle('is-prominent', !hasSources);

    const activeSource =
      state.sources.find((s) => s.id === state.activeSourceId) ?? state.sources[0] ?? null;

    if (!activeSource) {
      this.emptyOverlayEl.hidden = false;
      this.textarea.hidden = false;
      this.boundedPreviewEl.hidden = true;
      this.boundedBannerEl.hidden = true;
      this.sourceBannerEl.hidden = true;
      this.sourceBannerEl.replaceChildren();
      this.lastBoundedKey = '';
      this.syncGutter('');

      if (this.lastSourceId !== null || this.textarea.value !== '') {
        this.lastSourceId = null;
        this.textarea.value = '';
      }
      this.clearSelectionState();
      return;
    }

    this.emptyOverlayEl.hidden = true;
    const contentLen = activeSource.content.length;

    this.renderSourceBanners(
      activeSource.invalidJsonNotice,
      activeSource.sensitiveFileWarning,
      activeSource.excluded,
    );

    const isLarge = contentLen > PREVIEW_CHAR_LIMIT;
    if (isLarge) {
      this.textarea.hidden = true;
      this.boundedBannerEl.hidden = false;
      this.boundedPreviewEl.hidden = false;

      const sizeText =
        contentLen < 1024 * 1024
          ? `${(contentLen / 1024).toFixed(1)} KiB`
          : `${(contentLen / (1024 * 1024)).toFixed(1)} MiB`;
      this.boundedBannerEl.textContent = `Large source (${sizeText}) — previewing first ${PREVIEW_CHAR_LIMIT.toLocaleString()} chars. Full text kept in memory.`;

      const boundedKey = `${activeSource.id}:${contentLen}`;
      if (boundedKey !== this.lastBoundedKey) {
        this.lastBoundedKey = boundedKey;
        const slice = activeSource.content.slice(0, PREVIEW_CHAR_LIMIT);
        this.boundedPreviewEl.textContent = slice;
        this.syncGutter(slice);
        this.gutterEl.scrollTop = this.boundedPreviewEl.scrollTop;
        this.clearSelectionState();
      }
      this.lastSourceId = activeSource.id;
    } else {
      this.boundedBannerEl.hidden = true;
      this.boundedPreviewEl.hidden = true;
      this.textarea.hidden = false;
      this.lastBoundedKey = '';

      if (activeSource.id !== this.lastSourceId) {
        this.lastSourceId = activeSource.id;
        this.clearSelectionState();
        if (this.textarea.value !== activeSource.content) {
          this.textarea.value = activeSource.content;
        }
        this.syncGutter(activeSource.content);
        this.gutterEl.scrollTop = this.textarea.scrollTop;
      } else if (this.textarea.value !== activeSource.content) {
        this.textarea.value = activeSource.content;
        this.syncGutter(activeSource.content);
      } else {
        this.syncGutter(activeSource.content);
      }
    }

    if (this.selectedText.length > 0 && state.revision !== this.lastSelectionRevision) {
      this.lastSelectionRevision = state.revision;
      this.updateMaskButtonLabel(this.selectedText);
    }
  }

  focusEditor(): void {
    if (!this.textarea.hidden) {
      this.textarea.focus();
    } else {
      this.boundedPreviewEl.focus();
    }
  }

  showPasteHint(): void {
    this.pasteHintEl.hidden = false;
    if (this.pasteHintTimer !== null) {
      window.clearTimeout(this.pasteHintTimer);
    }
    this.pasteHintTimer = window.setTimeout(() => {
      this.pasteHintTimer = null;
      this.pasteHintEl.hidden = true;
    }, 3500);
  }

  destroy(): void {
    if (this.pasteHintTimer !== null) {
      window.clearTimeout(this.pasteHintTimer);
      this.pasteHintTimer = null;
    }
  }

  private syncGutter(text: string): void {
    if (text === this.gutterText) return;
    this.gutterText = text;
    const prev = this.gutterLines;
    const next = text.length === 0 ? [] : splitGutterLines(text);
    this.gutterLines = next;

    // Typing changes one line, so replace only the rows between the unchanged ends.
    let head = 0;
    while (head < prev.length && head < next.length && prev[head] === next[head]) head += 1;
    let tail = 0;
    while (
      tail < prev.length - head &&
      tail < next.length - head &&
      prev[prev.length - 1 - tail] === next[next.length - 1 - tail]
    ) {
      tail += 1;
    }

    const rows = this.gutterEl.children;
    for (let i = prev.length - tail - 1; i >= head; i -= 1) rows[i]!.remove();
    const frag = document.createDocumentFragment();
    for (let i = head; i < next.length - tail; i += 1) {
      // A zero-width space keeps the height of an empty line.
      frag.append(createElement('div', 'gutter-line', next[i] || '\u200b'));
    }
    this.gutterEl.insertBefore(frag, rows[head] ?? null);
  }

  private renderNotices(notices: NoticeMessage[]): void {
    if (notices === this.lastNoticesRef) {
      return;
    }
    this.lastNoticesRef = notices;
    if (notices.length === 0) {
      this.noticesEl.hidden = true;
      this.noticesEl.replaceChildren();
      return;
    }

    const frag = document.createDocumentFragment();
    for (const notice of notices) {
      const row = createElement('div', `notice-item notice-${notice.kind}`);
      row.setAttribute('role', notice.kind === 'error' ? 'alert' : 'status');
      row.append(createElement('span', 'notice-text', notice.text));

      const dismissBtn = createElement('button', 'btn btn-xs btn-icon btn-ghost', '×');
      dismissBtn.type = 'button';
      dismissBtn.setAttribute('aria-label', 'Dismiss notice');
      dismissBtn.addEventListener('click', () => {
        this.store.dismissNotice(notice.id);
      });
      row.append(dismissBtn);
      frag.append(row);
    }
    this.noticesEl.hidden = false;
    this.noticesEl.replaceChildren(frag);
  }

  private renderSourceBanners(
    invalidJsonNotice: boolean,
    sensitiveFileWarning: string | undefined,
    excluded: boolean,
  ): void {
    const banners: HTMLElement[] = [];
    if (excluded) {
      banners.push(
        createElement('div', 'source-banner is-muted', 'Excluded from output.'),
      );
    }
    if (invalidJsonNotice) {
      banners.push(
        createElement(
          'div',
          'source-banner is-amber',
          'Invalid JSON — treated as plain text. JSON-aware checks are unavailable.',
        ),
      );
    }
    if (sensitiveFileWarning) {
      banners.push(
        createElement('div', 'source-banner is-amber', sensitiveFileWarning),
      );
    }

    if (banners.length === 0) {
      this.sourceBannerEl.hidden = true;
      this.sourceBannerEl.replaceChildren();
      return;
    }
    this.sourceBannerEl.hidden = false;
    this.sourceBannerEl.replaceChildren(...banners);
  }

  private syncSelectionFromTextarea(): void {
    const start = this.textarea.selectionStart;
    const end = this.textarea.selectionEnd;
    if (end <= start || end - start > MAX_SELECTION_LEN) {
      this.clearSelectionState();
      return;
    }
    const candidate = this.textarea.value.slice(start, end);
    if (candidate.trim().length === 0) {
      this.clearSelectionState();
      return;
    }
    this.activateMaskButton(candidate);
  }

  private syncSelectionFromBoundedPreview(): void {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      this.clearSelectionState();
      return;
    }
    const candidate = sel.toString();
    if (
      candidate.length === 0 ||
      candidate.length > MAX_SELECTION_LEN ||
      candidate.trim().length === 0
    ) {
      this.clearSelectionState();
      return;
    }
    this.activateMaskButton(candidate);
  }

  private activateMaskButton(candidate: string): void {
    const rev = this.store.getState().revision;
    if (candidate === this.selectedText && rev === this.lastSelectionRevision) {
      return;
    }
    this.selectedText = candidate;
    this.lastSelectionRevision = rev;
    this.maskSelectionBtn.disabled = false;
    this.maskSelectionBtn.classList.add('is-active');
    this.updateMaskButtonLabel(candidate);
  }

  private updateMaskButtonLabel(literal: string): void {
    const { total } = this.store.countLiteralOccurrences(literal);
    const short = truncateDisplay(literal, 14);
    this.maskSelectionBtn.textContent = `Mask "${short}" (${total}×)`;
    this.maskSelectionBtn.title = `Mask all "${truncateDisplay(literal, 80)}" (${total})`;
  }

  private clearSelectionState(): void {
    if (this.selectedText.length === 0 && this.maskSelectionBtn.disabled) {
      return;
    }
    this.selectedText = '';
    this.lastSelectionRevision = -1;
    this.maskSelectionBtn.disabled = true;
    this.maskSelectionBtn.classList.remove('is-active');
    this.maskSelectionBtn.textContent = 'Mask';
    this.maskSelectionBtn.title = 'Select text to mask everywhere';
  }
}
