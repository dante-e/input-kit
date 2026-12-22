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

export class GuideModalComponent {
  readonly element: HTMLElement;
  private readonly store: WorkspaceStore;
  private readonly closeBtn: HTMLButtonElement;
  private isOpen = false;
  private previouslyFocused: HTMLElement | null = null;

  constructor(store: WorkspaceStore) {
    this.store = store;

    const backdrop = createElement('div', 'modal-backdrop');
    backdrop.hidden = true;
    backdrop.dataset.testid = 'guide-modal-backdrop';

    const dialog = createElement('div', 'modal-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'guide-modal-title');
    dialog.dataset.testid = 'guide-modal';

    // Header
    const header = createElement('div', 'modal-header');
    const title = createElement('h2', 'modal-title', 'User guide');
    title.id = 'guide-modal-title';

    this.closeBtn = createElement('button', 'btn btn-icon btn-ghost', '×');
    this.closeBtn.type = 'button';
    this.closeBtn.setAttribute('aria-label', 'Close user guide');
    this.closeBtn.dataset.testid = 'guide-modal-close';
    this.closeBtn.addEventListener('click', () => {
      this.store.setShowGuideModal(false);
    });

    header.append(title, this.closeBtn);

    // Body
    const body = createElement('div', 'modal-body');

    const howSection = createElement('section', 'modal-section');
    howSection.append(createElement('h3', 'modal-section-title', 'How it works'));
    const steps = createElement('ol', 'modal-list');
    const stepTexts = [
      'Paste logs, JSON, or code into the Input pane. Or drop UTF-8 text files.',
      'Click + to add an input. Drag tabs to reorder them. Identical values keep one label across all inputs.',
      'Click a highlighted value in the Output pane to toggle between masked and original. Click the summary count to rename a mask label.',
      'Select text in the Input pane and click Mask to mask every occurrence. Click + Rule to add a literal value or field name.',
      'Toggle Repeats, ANSI, or Compact. Open Filters to remove debug lines or timestamps. Click Copy output when ready.',
      'Paste the reply from your AI assistant outside a text field, or click Paste reply. The labels change back to your values.',
    ];
    for (const stepText of stepTexts) {
      steps.append(createElement('li', undefined, stepText));
    }
    howSection.append(steps);

    const privacySection = createElement('section', 'modal-section');
    privacySection.append(createElement('h3', 'modal-section-title', 'Privacy'));
    const privacyList = createElement('ul', 'modal-list');
    const privacyItems = [
      'Your browser processes the inputs locally. Input Kit does not send them to a server.',
      'For large inputs, the browser can load a worker script from the Input Kit site.',
      'The app uses no analytics, no remote logs, and no model downloads.',
      'Input text never writes to URLs, localStorage, sessionStorage, cookies, or console logs.',
      'HTML, terminal sequences, and Markdown fences render as plain text. They do not execute.',
    ];
    for (const item of privacyItems) {
      privacyList.append(createElement('li', undefined, item));
    }
    privacySection.append(privacyList);

    const keysSection = createElement('section', 'modal-section');
    keysSection.append(createElement('h3', 'modal-section-title', 'Shortcuts'));
    const keyList = createElement('dl', 'shortcut-list');
    const shortcuts: Array<[string, string]> = [
      ['Ctrl / Cmd + V', 'Paste inside an editor or text field. Outside editable fields, fill an empty workspace, add an input, or open a reply.'],
      ['Escape', 'Close the reply, user guide, More menu, or open popover.'],
      ['Ctrl / Cmd + Z', 'Undo text edits inside text fields. Use Undo in the bottom bar for workspace actions.'],
      ['Ctrl / Cmd + C', 'Copy selected text normally.'],
    ];
    for (const [combo, desc] of shortcuts) {
      const dt = createElement('dt');
      dt.append(createElement('kbd', 'kbd', combo));
      const dd = createElement('dd', undefined, desc);
      keyList.append(dt, dd);
    }
    keysSection.append(keyList);

    const clearCallout = createElement('div', 'modal-callout modal-callout-warning');
    clearCallout.setAttribute('role', 'note');
    clearCallout.append(
      createElement('strong', 'modal-callout-title', 'Limits of Clear'),
      createElement(
        'p',
        'modal-callout-text',
        'Clear removes all inputs, matches, undo history, label maps, replies, and worker references from memory. It cannot erase text already copied to your clipboard. It cannot guarantee physical erasure of freed RAM. Close this tab after you handle sensitive data.',
      ),
    );

    body.append(howSection, privacySection, keysSection, clearCallout);

    // Footer
    const footer = createElement('div', 'modal-footer');
    const exampleBtn = createElement('button', 'btn btn-outline', 'Try example');
    exampleBtn.type = 'button';
    exampleBtn.dataset.testid = 'guide-try-example';
    exampleBtn.addEventListener('click', () => {
      this.store.setShowGuideModal(false);
      this.store.loadExample();
    });

    const doneBtn = createElement('button', 'btn btn-primary', 'Close');
    doneBtn.type = 'button';
    doneBtn.addEventListener('click', () => {
      this.store.setShowGuideModal(false);
    });

    footer.append(exampleBtn, doneBtn);
    dialog.append(header, body, footer);
    backdrop.append(dialog);

    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) {
        this.store.setShowGuideModal(false);
      }
    });

    this.element = backdrop;
  }

  update(state: WorkspaceState): void {
    if (state.showGuideModal === this.isOpen) {
      return;
    }
    this.isOpen = state.showGuideModal;
    this.element.hidden = !this.isOpen;

    if (this.isOpen) {
      this.previouslyFocused =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.closeBtn.focus();
    } else if (this.previouslyFocused && this.previouslyFocused.isConnected) {
      this.previouslyFocused.focus();
      this.previouslyFocused = null;
    }
  }

  destroy(): void {
    this.previouslyFocused = null;
  }
}
