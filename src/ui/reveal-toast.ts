import type { RevealedValue, WorkspaceState, WorkspaceStore } from '../state/store.ts';

const VISIBLE_MS = 10_000;

/**
 * One click on a label shows the real value everywhere, and it is easy to do by accident.
 * Say so, and offer the way back.
 */
export class RevealToastComponent {
  readonly element: HTMLElement;
  private readonly store: WorkspaceStore;
  private readonly toastEl: HTMLElement;
  private readonly valueEl: HTMLElement;
  private readonly restEl: HTMLElement;
  private shown: RevealedValue | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(store: WorkspaceStore) {
    this.store = store;

    // Screen readers only announce changes inside a region that is already on the page.
    this.element = document.createElement('div');
    this.element.className = 'reveal-toast-region';
    this.element.setAttribute('role', 'status');

    this.toastEl = document.createElement('div');
    this.toastEl.className = 'reveal-toast';
    this.toastEl.dataset.testid = 'reveal-toast';
    this.valueEl = document.createElement('span');
    this.valueEl.className = 'reveal-toast-value';
    this.restEl = document.createElement('span');
    this.restEl.className = 'reveal-toast-rest';

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'btn btn-xs btn-outline';
    undoBtn.textContent = 'Undo';
    undoBtn.dataset.testid = 'reveal-undo';
    undoBtn.addEventListener('click', () => {
      this.store.undo();
    });
    this.toastEl.append(this.valueEl, this.restEl, undoBtn);

    // Do not take the button away while someone is reaching for it.
    for (const type of ['pointerenter', 'focusin']) {
      this.toastEl.addEventListener(type, () => clearTimeout(this.timer));
    }
    for (const type of ['pointerleave', 'focusout']) {
      this.toastEl.addEventListener(type, () => this.startTimer());
    }
  }

  update(state: WorkspaceState): void {
    if (state.revealed === this.shown) return;
    this.shown = state.revealed;
    clearTimeout(this.timer);
    if (!this.shown) {
      this.element.replaceChildren();
      return;
    }
    const { value, count } = this.shown;
    this.valueEl.textContent = value.replace(/\s+/g, ' ').slice(0, 200);
    this.restEl.textContent = count === 1 ? ' is now visible' : ` is now visible in ${count} places`;
    this.element.replaceChildren(this.toastEl);
    this.startTimer();
  }

  private startTimer(): void {
    clearTimeout(this.timer);
    if (this.shown) this.timer = setTimeout(() => this.store.dismissRevealed(), VISIBLE_MS);
  }

  destroy(): void {
    clearTimeout(this.timer);
  }
}
