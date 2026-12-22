import { restoreReply } from '../core/restore.ts';
import { PREVIEW_CHAR_LIMIT, type ReplacementMapState } from '../core/types.ts';
import type { WorkspaceState, WorkspaceStore } from '../state/store.ts';
import { copyTextToClipboard } from './output-pane.ts';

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

function createButton(className: string, text: string, testid: string): HTMLButtonElement {
  const button = createElement('button', className, text);
  button.type = 'button';
  button.dataset.testid = testid;
  return button;
}

/** Shows the reply of an AI assistant with the real values in place of the labels. */
export class ReplyModalComponent {
  readonly element: HTMLElement;
  private readonly store: WorkspaceStore;
  private readonly closeBtn: HTMLButtonElement;
  private readonly inputEl: HTMLTextAreaElement;
  private readonly resultEl: HTMLPreElement;
  private readonly footerEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly addInputBtn: HTMLButtonElement;
  private readonly anotherBtn: HTMLButtonElement;
  private readonly copyBtn: HTMLButtonElement;
  private shownReply: string | null = null;
  private shownOriginals: ReplacementMapState['originals'];
  private restoredText = '';
  private previouslyFocused: HTMLElement | null = null;

  constructor(store: WorkspaceStore) {
    this.store = store;

    const backdrop = createElement('div', 'modal-backdrop');
    backdrop.hidden = true;

    const dialog = createElement('div', 'modal-dialog reply-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'reply-modal-title');
    dialog.dataset.testid = 'reply-modal';

    const header = createElement('div', 'modal-header');
    const title = createElement('h2', 'modal-title', 'Reply');
    title.id = 'reply-modal-title';
    this.closeBtn = createButton('btn btn-icon btn-ghost', '×', 'reply-close');
    this.closeBtn.setAttribute('aria-label', 'Close reply');
    this.closeBtn.addEventListener('click', () => this.store.setReply(null));
    header.append(title, this.closeBtn);

    this.inputEl = createElement('textarea', 'reply-text reply-input');
    this.inputEl.placeholder =
      'Paste the reply from your AI assistant. The labels change back to your values.';
    this.inputEl.setAttribute('aria-label', 'Reply from your AI assistant');
    this.inputEl.spellcheck = false;
    this.inputEl.dataset.testid = 'reply-input';
    this.inputEl.addEventListener('input', (event) => {
      // Wait for a paste. A single typed letter must not switch the view.
      // Some keyboards report a paste as typed text, so look at the length too.
      if (event instanceof InputEvent && event.data?.length === 1) return;
      this.store.setReply(this.inputEl.value);
    });

    this.resultEl = createElement('pre', 'reply-text');
    this.resultEl.tabIndex = 0;
    this.resultEl.dataset.testid = 'reply-result';

    this.footerEl = createElement('div', 'modal-footer');
    this.statusEl = createElement('span', 'reply-status');
    this.statusEl.setAttribute('role', 'status');
    this.statusEl.dataset.testid = 'reply-status';
    this.addInputBtn = createButton('btn btn-ghost', 'Add as input', 'reply-add-input');
    this.addInputBtn.addEventListener('click', () => {
      const reply = this.store.getState().reply;
      this.store.setReply(null);
      if (reply) this.store.pasteText(reply, 'replace-if-empty-else-add');
    });
    this.anotherBtn = createButton('btn btn-ghost', 'Paste another', 'reply-another');
    this.anotherBtn.addEventListener('click', () => this.store.setReply(''));
    this.copyBtn = createButton('btn btn-primary', 'Copy', 'reply-copy');
    this.copyBtn.addEventListener('click', () => void this.handleCopy());
    this.footerEl.append(this.statusEl, this.addInputBtn, this.anotherBtn, this.copyBtn);

    dialog.append(header, this.inputEl, this.resultEl, this.footerEl);
    backdrop.append(dialog);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) this.store.setReply(null);
    });
    this.element = backdrop;
  }

  /** Read the clipboard when the browser allows it. Otherwise open an empty field to paste into. */
  async pasteReply(): Promise<void> {
    let text = '';
    try {
      text = (await navigator.clipboard?.readText?.()) ?? '';
    } catch {
      // Permission denied. The empty field still works.
    }
    this.store.setReply(this.store.isReply(text) ? text : '');
  }

  update(state: WorkspaceState): void {
    const { reply } = state;
    const { originals } = state.replacementMap;
    if (reply === this.shownReply && (reply === null || originals === this.shownOriginals)) return;
    const wasOpen = this.shownReply !== null;
    this.shownReply = reply;
    this.shownOriginals = originals;
    this.element.hidden = reply === null;

    if (reply === null) {
      // Do not keep real values in the page after the dialog closes.
      this.restoredText = '';
      this.inputEl.value = '';
      this.resultEl.replaceChildren();
      if (this.previouslyFocused?.isConnected) this.previouslyFocused.focus();
      this.previouslyFocused = null;
      return;
    }
    if (!wasOpen) {
      this.previouslyFocused =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }

    const isEmpty = reply.length === 0;
    this.inputEl.hidden = !isEmpty;
    this.resultEl.hidden = isEmpty;
    this.footerEl.hidden = isEmpty;
    this.copyBtn.textContent = 'Copy';
    if (isEmpty) {
      this.restoredText = '';
      this.resultEl.replaceChildren();
      this.inputEl.value = '';
      this.inputEl.focus();
      return;
    }

    const { text, restored } = restoreReply(reply, state.replacementMap);
    this.restoredText = text;
    this.renderResult(text, restored);
    const count = restored.length;
    this.statusEl.textContent =
      count === 0
        ? 'No labels found'
        : `${count} ${count === 1 ? 'value' : 'values'} restored. Do not paste this back into a chat.`;
    this.copyBtn.focus();
  }

  destroy(): void {
    this.previouslyFocused = null;
  }

  private renderResult(
    text: string,
    restored: ReturnType<typeof restoreReply>['restored'],
  ): void {
    const frag = document.createDocumentFragment();
    let cursor = 0;
    for (const { start, end, label } of restored) {
      if (end > PREVIEW_CHAR_LIMIT) break;
      frag.append(text.slice(cursor, start));
      const mark = createElement('mark', 'hl-restored', text.slice(start, end));
      mark.title = label;
      frag.append(mark);
      cursor = end;
    }
    frag.append(text.slice(cursor, Math.max(cursor, PREVIEW_CHAR_LIMIT)));
    if (text.length > PREVIEW_CHAR_LIMIT) frag.append('\n… Copy includes the full reply.');
    this.resultEl.replaceChildren(frag);
    this.resultEl.scrollTop = 0;
  }

  private async handleCopy(): Promise<void> {
    const ok = await copyTextToClipboard(this.restoredText);
    this.copyBtn.textContent = ok ? 'Copied' : 'Copy failed';
  }
}
