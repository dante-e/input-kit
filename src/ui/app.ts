import type { WorkspaceState, WorkspaceStore } from '../state/store.ts';
import { FooterComponent } from './footer.ts';
import { GuideModalComponent } from './guide-modal.ts';
import { HeaderComponent } from './header.ts';
import { InputPaneComponent } from './input-pane.ts';
import { OutputPaneComponent } from './output-pane.ts';
import { ReplyModalComponent } from './reply-modal.ts';
import { RevealToastComponent } from './reveal-toast.ts';
import { ReviewBarComponent } from './review-bar.ts';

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

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return true;
  }
  const editableAncestor = target.closest('[contenteditable]');
  if (editableAncestor !== null) {
    const attr = editableAncestor.getAttribute('contenteditable');
    if (attr !== 'false') {
      return true;
    }
  }
  return false;
}

function eventHasFiles(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  if (!types) return false;
  for (let i = 0; i < types.length; i += 1) {
    if (types[i] === 'Files') return true;
  }
  return false;
}

export class InputKitApp {
  private readonly store: WorkspaceStore;
  private readonly header: HeaderComponent;
  private readonly inputPane: InputPaneComponent;
  private readonly outputPane: OutputPaneComponent;
  private readonly reviewBar: ReviewBarComponent;
  private readonly footer: FooterComponent;
  private readonly guideModal: GuideModalComponent;
  private readonly replyModal: ReplyModalComponent;
  private readonly revealToast: RevealToastComponent;
  private readonly workspaceEl: HTMLElement;
  private readonly splitterEl: HTMLElement;
  private readonly mobileInputBtn: HTMLButtonElement;
  private readonly mobileOutputBtn: HTMLButtonElement;
  private readonly dropOverlayEl: HTMLElement;
  private readonly unsubscribe: () => void;
  private readonly mobileMedia: MediaQueryList;
  private readonly onMobileMediaChange: () => void;

  private readonly onPaste: (event: ClipboardEvent) => void;
  private readonly onKeydown: (event: KeyboardEvent) => void;
  private readonly onDragEnter: (event: DragEvent) => void;
  private readonly onDragOver: (event: DragEvent) => void;
  private readonly onDragLeave: (event: DragEvent) => void;
  private readonly onDrop: (event: DragEvent) => void;
  private readonly onPointerMove: (event: PointerEvent) => void;
  private readonly onPointerUp: () => void;
  private dragDepth = 0;
  private isDraggingSplit = false;
  private leftPct = 48;

  constructor(root: HTMLElement, store: WorkspaceStore) {
    this.store = store;

    const shell = createElement('div', 'app-shell');

    this.reviewBar = new ReviewBarComponent(store);

    this.inputPane = new InputPaneComponent(store);

    this.replyModal = new ReplyModalComponent(store);

    this.header = new HeaderComponent(store, {
      onPasteReply: () => {
        void this.replyModal.pasteReply();
      },
    });

    this.outputPane = new OutputPaneComponent(store, {
      onToggleCustomRules: () => {
        this.reviewBar.toggleCustomRules();
      },
      onOpenRecheck: () => {
        this.reviewBar.openRecheckTab();
      },
    });

    this.footer = new FooterComponent(store, {
      onToggleSummary: () => {
        this.reviewBar.toggleSummary();
      },
      onOpenFilters: () => {
        this.reviewBar.toggleFilters();
      },
      onPasteReply: () => {
        void this.replyModal.pasteReply();
      },
    });

    this.guideModal = new GuideModalComponent(store);

    this.revealToast = new RevealToastComponent(store);

    // Mobile tab switcher (< 860px)
    const mobileTabs = createElement('div', 'mobile-tabs');
    mobileTabs.setAttribute('role', 'tablist');
    mobileTabs.setAttribute('aria-label', 'Workspace view');

    this.mobileInputBtn = createElement('button', 'mobile-tab-btn', 'Input');
    this.mobileInputBtn.type = 'button';
    this.mobileInputBtn.setAttribute('role', 'tab');
    this.mobileInputBtn.dataset.testid = 'mobile-tab-input';
    this.mobileInputBtn.addEventListener('click', () => {
      this.store.setMobileTab('input');
    });

    this.mobileOutputBtn = createElement('button', 'mobile-tab-btn', 'Output');
    this.mobileOutputBtn.type = 'button';
    this.mobileOutputBtn.setAttribute('role', 'tab');
    this.mobileOutputBtn.dataset.testid = 'mobile-tab-output';
    this.mobileOutputBtn.addEventListener('click', () => {
      this.store.setMobileTab('output');
    });

    mobileTabs.append(this.mobileInputBtn, this.mobileOutputBtn);

    // Draggable 1px splitter between Input and Output panes
    this.splitterEl = createElement('div', 'pane-splitter');
    this.splitterEl.setAttribute('role', 'separator');
    this.splitterEl.setAttribute('aria-orientation', 'vertical');
    this.splitterEl.setAttribute('aria-label', 'Resize panes');
    this.splitterEl.setAttribute('aria-valuemin', '25');
    this.splitterEl.setAttribute('aria-valuemax', '75');
    this.splitterEl.setAttribute('aria-valuenow', String(this.leftPct));
    this.splitterEl.tabIndex = 0;

    this.onPointerMove = (event: PointerEvent) => {
      if (!this.isDraggingSplit) return;
      const rect = this.workspaceEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const nextPct = ((event.clientX - rect.left) / rect.width) * 100;
      this.setSplitPercent(nextPct);
    };

    this.onPointerUp = () => {
      if (!this.isDraggingSplit) return;
      this.isDraggingSplit = false;
      this.splitterEl.classList.remove('is-dragging');
      document.body.style.removeProperty('cursor');
      document.body.style.removeProperty('user-select');
    };

    this.splitterEl.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      this.isDraggingSplit = true;
      this.splitterEl.classList.add('is-dragging');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    });

    this.splitterEl.addEventListener('dblclick', () => {
      this.setSplitPercent(48);
    });

    this.splitterEl.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        this.setSplitPercent(this.leftPct - 2);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        this.setSplitPercent(this.leftPct + 2);
      }
    });

    // Split workspace: 48% Input | 1px draggable splitter | 52% Output
    this.workspaceEl = createElement('main', 'workspace');
    this.workspaceEl.dataset.mobileTab = 'input';
    this.workspaceEl.style.setProperty('--left-pct', `${this.leftPct}%`);
    this.workspaceEl.append(
      this.inputPane.element,
      this.splitterEl,
      this.outputPane.element,
    );

    // Drag-and-drop overlay
    this.dropOverlayEl = createElement('div', 'drop-overlay');
    this.dropOverlayEl.hidden = true;
    this.dropOverlayEl.dataset.testid = 'drop-overlay';
    const dropCard = createElement('div', 'drop-overlay-card');
    dropCard.append(
      createElement('strong', 'drop-overlay-title', 'Drop files to add inputs'),
      createElement('span', 'drop-overlay-hint', 'UTF-8 text files'),
    );
    this.dropOverlayEl.append(dropCard);

    shell.append(
      this.header.element,
      mobileTabs,
      this.workspaceEl,
      this.reviewBar.element,
      this.footer.element,
      this.revealToast.element,
      this.guideModal.element,
      this.replyModal.element,
      this.dropOverlayEl,
    );

    root.replaceChildren(shell);

    // Keep single Copy output button visible on narrow viewports (< 860px)
    // by moving it between the Output header slot (desktop) and Footer slot (mobile).
    this.mobileMedia = window.matchMedia('(max-width: 859px)');
    this.onMobileMediaChange = () => {
      this.placeCopyButton();
    };
    this.mobileMedia.addEventListener('change', this.onMobileMediaChange);
    this.placeCopyButton();

    this.unsubscribe = this.store.subscribe((state) => {
      this.render(state);
    });
    this.render(this.store.getState());

    // Global paste: only intercept outside editable inputs/textareas/contenteditable
    this.onPaste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target)) {
        return;
      }
      const text = event.clipboardData?.getData('text/plain');
      if (!text || text.length === 0) {
        return;
      }
      event.preventDefault();
      if (this.store.getState().reply !== null) {
        this.store.setReply(text);
        return;
      }
      this.store.pasteFromClipboard(text);
    };

    // Global Escape precedence: guide modal -> more menu -> floating popover
    this.onKeydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      const state = this.store.getState();
      if (state.reply !== null) {
        event.preventDefault();
        this.store.setReply(null);
        return;
      }
      if (state.showGuideModal) {
        event.preventDefault();
        this.store.setShowGuideModal(false);
        return;
      }
      if (this.header.isMenuOpen()) {
        event.preventDefault();
        this.header.closeMenu();
        return;
      }
      if (state.reviewPanelCategory !== null) {
        event.preventDefault();
        this.store.setReviewPanel(null);
      }
    };

    // Drag-and-drop file import
    this.onDragEnter = (event: DragEvent) => {
      if (!eventHasFiles(event)) return;
      event.preventDefault();
      this.dragDepth += 1;
      this.dropOverlayEl.hidden = false;
    };

    this.onDragOver = (event: DragEvent) => {
      if (!eventHasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'copy';
      }
      this.dropOverlayEl.hidden = false;
    };

    this.onDragLeave = (event: DragEvent) => {
      if (!eventHasFiles(event)) return;
      this.dragDepth = Math.max(0, this.dragDepth - 1);
      if (this.dragDepth === 0) {
        this.dropOverlayEl.hidden = true;
      }
    };

    this.onDrop = (event: DragEvent) => {
      if (!eventHasFiles(event)) return;
      event.preventDefault();
      this.dragDepth = 0;
      this.dropOverlayEl.hidden = true;
      const files = event.dataTransfer?.files;
      if (files && files.length > 0) {
        void this.store.importFiles(files);
        this.store.setMobileTab('input');
      }
    };

    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('paste', this.onPaste);
    window.addEventListener('keydown', this.onKeydown);
    window.addEventListener('dragenter', this.onDragEnter);
    window.addEventListener('dragover', this.onDragOver);
    window.addEventListener('dragleave', this.onDragLeave);
    window.addEventListener('drop', this.onDrop);
  }

  private placeCopyButton(): void {
    if (this.mobileMedia.matches) {
      this.outputPane.copySlot.hidden = true;
      this.footer.copySlot.hidden = false;
      this.footer.copySlot.append(this.outputPane.copyBtn);
    } else {
      this.footer.copySlot.hidden = true;
      this.outputPane.copySlot.hidden = false;
      this.outputPane.copySlot.append(this.outputPane.copyBtn);
    }
  }

  private setSplitPercent(pct: number): void {
    const clamped = Math.max(25, Math.min(75, Math.round(pct * 10) / 10));
    this.leftPct = clamped;
    this.workspaceEl.style.setProperty('--left-pct', `${clamped}%`);
    this.splitterEl.setAttribute('aria-valuenow', String(Math.round(clamped)));
  }

  private render(state: WorkspaceState): void {
    this.workspaceEl.dataset.mobileTab = state.mobileTab;
    this.workspaceEl.classList.toggle('is-wrapped', state.wrapLines);
    this.mobileInputBtn.classList.toggle('is-active', state.mobileTab === 'input');
    this.mobileInputBtn.setAttribute(
      'aria-selected',
      state.mobileTab === 'input' ? 'true' : 'false',
    );
    this.mobileOutputBtn.classList.toggle('is-active', state.mobileTab === 'output');
    this.mobileOutputBtn.setAttribute(
      'aria-selected',
      state.mobileTab === 'output' ? 'true' : 'false',
    );

    this.header.update(state);
    this.inputPane.update(state);
    this.outputPane.update(state);
    this.reviewBar.update(state);
    this.footer.update(state);
    this.guideModal.update(state);
    this.replyModal.update(state);
    this.revealToast.update(state);
  }

  destroy(): void {
    this.unsubscribe();
    this.mobileMedia.removeEventListener('change', this.onMobileMediaChange);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('paste', this.onPaste);
    window.removeEventListener('keydown', this.onKeydown);
    window.removeEventListener('dragenter', this.onDragEnter);
    window.removeEventListener('dragover', this.onDragOver);
    window.removeEventListener('dragleave', this.onDragLeave);
    window.removeEventListener('drop', this.onDrop);
    this.reviewBar.destroy();
    this.header.destroy();
    this.inputPane.destroy();
    this.outputPane.destroy();
    this.footer.destroy();
    this.guideModal.destroy();
    this.replyModal.destroy();
    this.revealToast.destroy();
  }
}
