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

export interface HeaderCallbacks {
  onPasteReply: () => void;
}

export class HeaderComponent {
  readonly element: HTMLElement;
  private readonly store: WorkspaceStore;
  private readonly moreBtn: HTMLButtonElement;
  private readonly menuEl: HTMLElement;
  private readonly menuAnchor: HTMLElement;
  private readonly outsideClickHandler: (event: MouseEvent) => void;
  private readonly wrapItem: HTMLButtonElement;
  private menuOpen = false;

  constructor(store: WorkspaceStore, callbacks: HeaderCallbacks) {
    this.store = store;

    const header = createElement('header', 'app-header');

    // Brand (left) — crisp 20x20 icon + Input Kit
    const brand = createElement('div', 'brand');
    const icon = document.createElement('img');
    icon.src = './icon.svg';
    icon.alt = '';
    icon.width = 20;
    icon.height = 20;
    icon.className = 'brand-icon';
    const heading = createElement('h1', 'brand-title', 'Input Kit');
    brand.append(icon, heading);

    // Minimal right side: More menu only (input actions live directly on the Input pane)
    const actions = createElement('div', 'header-actions');

    this.menuAnchor = createElement('div', 'menu-anchor');
    this.moreBtn = createElement('button', 'btn btn-ghost', 'More');
    this.moreBtn.type = 'button';
    this.moreBtn.setAttribute('aria-haspopup', 'menu');
    this.moreBtn.setAttribute('aria-expanded', 'false');
    this.moreBtn.setAttribute('aria-label', 'More options');
    this.moreBtn.dataset.testid = 'more-options-btn';
    this.moreBtn.addEventListener('click', () => {
      this.setMenuOpen(!this.menuOpen);
    });

    this.menuEl = createElement('div', 'dropdown-menu');
    this.menuEl.setAttribute('role', 'menu');
    this.menuEl.hidden = true;
    this.menuEl.dataset.testid = 'more-options-menu';

    const tryExampleItem = createElement('button', 'dropdown-item', 'Try example');
    tryExampleItem.type = 'button';
    tryExampleItem.setAttribute('role', 'menuitem');
    tryExampleItem.dataset.testid = 'menu-try-example';
    tryExampleItem.addEventListener('click', () => {
      this.closeMenu();
      this.store.loadExample();
    });

    const replyItem = createElement('button', 'dropdown-item', 'Paste reply');
    replyItem.type = 'button';
    replyItem.setAttribute('role', 'menuitem');
    replyItem.dataset.testid = 'menu-paste-reply';
    replyItem.addEventListener('click', () => {
      this.closeMenu();
      callbacks.onPasteReply();
    });

    this.wrapItem = createElement('button', 'dropdown-item', 'Wrap long lines');
    this.wrapItem.type = 'button';
    this.wrapItem.setAttribute('role', 'menuitemcheckbox');
    this.wrapItem.dataset.testid = 'menu-wrap-lines';
    this.wrapItem.addEventListener('click', () => {
      this.closeMenu();
      this.store.setWrapLines(!this.store.getState().wrapLines);
    });

    const guideItem = createElement('button', 'dropdown-item', 'User guide');
    guideItem.type = 'button';
    guideItem.setAttribute('role', 'menuitem');
    guideItem.dataset.testid = 'menu-user-guide';
    guideItem.addEventListener('click', () => {
      this.closeMenu();
      this.store.setShowGuideModal(true);
    });

    const sourceLink = createElement('a', 'dropdown-item', 'GitHub ↗');
    sourceLink.href = 'https://github.com/dante-e/input-kit';
    sourceLink.target = '_blank';
    sourceLink.rel = 'noopener noreferrer';
    sourceLink.setAttribute('role', 'menuitem');
    sourceLink.addEventListener('click', () => this.closeMenu());

    const divider = createElement('div', 'dropdown-divider');
    divider.setAttribute('role', 'separator');

    const clearItem = createElement('button', 'dropdown-item dropdown-item-danger', 'Clear');
    clearItem.type = 'button';
    clearItem.setAttribute('role', 'menuitem');
    clearItem.dataset.testid = 'menu-clear';
    clearItem.addEventListener('click', () => {
      this.closeMenu();
      this.store.clearWorkspace();
    });

    this.menuEl.append(
      tryExampleItem,
      replyItem,
      this.wrapItem,
      guideItem,
      sourceLink,
      divider,
      clearItem,
    );
    this.menuAnchor.append(this.moreBtn, this.menuEl);

    actions.append(this.menuAnchor);
    header.append(brand, actions);
    this.element = header;

    this.outsideClickHandler = (event: MouseEvent) => {
      if (!this.menuOpen) return;
      const target = event.target;
      if (target instanceof Node && !this.menuAnchor.contains(target)) {
        this.closeMenu();
      }
    };
    document.addEventListener('click', this.outsideClickHandler);
  }

  isMenuOpen(): boolean {
    return this.menuOpen;
  }

  closeMenu(): void {
    this.setMenuOpen(false);
  }

  update(state: WorkspaceState): void {
    this.wrapItem.setAttribute('aria-checked', state.wrapLines ? 'true' : 'false');
  }

  destroy(): void {
    document.removeEventListener('click', this.outsideClickHandler);
  }

  private setMenuOpen(open: boolean): void {
    this.menuOpen = open;
    this.menuEl.hidden = !open;
    this.moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
}
