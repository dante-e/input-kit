import type { SourceFormat, SourceItem } from '../core/types.ts';
import type { WorkspaceState, WorkspaceStore } from '../state/store.ts';

const FORMAT_LABELS: Record<SourceFormat, string> = {
  json: 'json',
  log: 'log',
  code: 'code',
  markdown: 'md',
  text: 'txt',
};

const SVG_NS = 'http://www.w3.org/2000/svg';
const TAB_DRAG_MIME = 'text/x-input-kit-tab';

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

function createSvgIcon(paths: ReadonlyArray<string>, strokeWidth = 1.4): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 12 12');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(strokeWidth));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

function createPencilIcon(): SVGSVGElement {
  return createSvgIcon(['M8.2 1.8l2 2L4 10H2V8l6.2-6.2z']);
}

function createEyeIcon(hidden: boolean): SVGSVGElement {
  if (hidden) {
    return createSvgIcon([
      'M1.5 6s1.8-3.2 4.5-3.2S10.5 6 10.5 6s-1.8 3.2-4.5 3.2S1.5 6 1.5 6z',
      'M2 2l8 8',
    ]);
  }
  return createSvgIcon([
    'M1.5 6s1.8-3.2 4.5-3.2S10.5 6 10.5 6s-1.8 3.2-4.5 3.2S1.5 6 1.5 6z',
    'M6 7.3a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6z',
  ]);
}

function isTabDragEvent(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  if (!types) return false;
  for (let i = 0; i < types.length; i += 1) {
    if (types[i] === TAB_DRAG_MIME) return true;
  }
  return false;
}

export interface SourceListCallbacks {
  onAddSource: () => void;
}

export class SourceListComponent {
  readonly element: HTMLElement;
  private readonly store: WorkspaceStore;
  private readonly callbacks: SourceListCallbacks;
  private renamingSourceId: string | null = null;
  private renameCommittedOrCancelled = false;
  private draggingSourceId: string | null = null;
  private lastSources: SourceItem[] | null = null;
  private lastActiveSourceId: string | null = null;

  constructor(store: WorkspaceStore, callbacks: SourceListCallbacks) {
    this.store = store;
    this.callbacks = callbacks;
    this.element = createElement('div', 'source-tabs');
    this.element.setAttribute('role', 'tablist');
    this.element.setAttribute('aria-label', 'Input sources');
    this.element.dataset.testid = 'source-list';
  }

  update(state: WorkspaceState): void {
    const { sources, activeSourceId } = state;

    if (sources.length === 0) {
      this.renamingSourceId = null;
      if (this.lastSources !== sources) {
        this.lastSources = sources;
        this.lastActiveSourceId = activeSourceId;
        this.element.replaceChildren(createElement('span', 'pane-label', 'Input'));
      }
      return;
    }

    // Preserve active rename input while editing
    if (
      this.renamingSourceId !== null &&
      sources.some((s) => s.id === this.renamingSourceId) &&
      this.lastSources !== null
    ) {
      const sameStructure =
        sources.length === this.lastSources.length &&
        sources.every((s, idx) => s.id === this.lastSources?.[idx]?.id);
      if (sameStructure) {
        return;
      }
    }

    if (
      this.lastSources === sources &&
      this.lastActiveSourceId === activeSourceId &&
      this.renamingSourceId === null
    ) {
      return;
    }

    this.lastSources = sources;
    this.lastActiveSourceId = activeSourceId;
    this.render(sources, activeSourceId);
  }

  private clearDropIndicators(): void {
    const tabs = this.element.querySelectorAll('.source-tab');
    for (const el of tabs) {
      el.classList.remove('is-drop-before', 'is-drop-after');
    }
  }

  private render(sources: SourceItem[], activeSourceId: string | null): void {
    const isMulti = sources.length >= 2;
    const frag = document.createDocumentFragment();
    let inputToFocus: HTMLInputElement | null = null;

    sources.forEach((source, idx) => {
      const isActive = source.id === activeSourceId;
      const isRenaming = this.renamingSourceId === source.id;

      const tab = createElement('div', 'source-tab');
      if (isActive) tab.classList.add('is-active');
      if (source.excluded) tab.classList.add('is-excluded');
      if (isMulti && !isRenaming) {
        tab.draggable = true;
        tab.classList.add('is-draggable');
        tab.title = 'Drag to reorder';
      }
      tab.dataset.testid = `source-item-${idx}`;
      tab.dataset.sourceId = source.id;

      if (isMulti && !isRenaming) {
        tab.addEventListener('dragstart', (event) => {
          this.draggingSourceId = source.id;
          tab.classList.add('is-dragging');
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData(TAB_DRAG_MIME, source.id);
            event.dataTransfer.setData('text/plain', source.name);
          }
        });

        tab.addEventListener('dragend', () => {
          this.draggingSourceId = null;
          tab.classList.remove('is-dragging');
          this.clearDropIndicators();
        });

        tab.addEventListener('dragover', (event) => {
          if (!this.draggingSourceId && !isTabDragEvent(event)) return;
          const draggedId = this.draggingSourceId;
          if (draggedId === source.id) return;
          event.preventDefault();
          event.stopPropagation();
          if (event.dataTransfer) {
            event.dataTransfer.dropEffect = 'move';
          }
          const rect = tab.getBoundingClientRect();
          const insertAfter = event.clientX > rect.left + rect.width / 2;
          this.clearDropIndicators();
          tab.classList.add(insertAfter ? 'is-drop-after' : 'is-drop-before');
        });

        tab.addEventListener('dragleave', (event) => {
          const related = event.relatedTarget;
          if (related instanceof Node && tab.contains(related)) return;
          tab.classList.remove('is-drop-before', 'is-drop-after');
        });

        tab.addEventListener('drop', (event) => {
          const draggedId =
            this.draggingSourceId || event.dataTransfer?.getData(TAB_DRAG_MIME) || '';
          if (!draggedId || draggedId === source.id) {
            this.clearDropIndicators();
            return;
          }
          event.preventDefault();
          event.stopPropagation();

          const rect = tab.getBoundingClientRect();
          const insertAfter = event.clientX > rect.left + rect.width / 2;
          const currentSources = this.store.getState().sources;
          const fromIdx = currentSources.findIndex((s) => s.id === draggedId);
          const overIdx = currentSources.findIndex((s) => s.id === source.id);
          this.clearDropIndicators();
          this.draggingSourceId = null;

          if (fromIdx === -1 || overIdx === -1) return;
          let targetIdx = insertAfter ? overIdx + 1 : overIdx;
          if (fromIdx < targetIdx) {
            targetIdx -= 1;
          }
          this.store.reorderSourceTo(draggedId, targetIdx);
        });
      }

      if (isRenaming) {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'source-rename-input';
        input.value = source.name;
        input.setAttribute('aria-label', `Rename ${source.name}`);
        input.dataset.testid = 'source-rename-input';
        this.renameCommittedOrCancelled = false;

        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            this.finishRename(source.id, input.value, true);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.finishRename(source.id, source.name, false);
          }
        });

        input.addEventListener('blur', () => {
          if (!this.renameCommittedOrCancelled) {
            this.finishRename(source.id, input.value, true);
          }
        });

        tab.append(input);
        inputToFocus = input;
      } else {
        const selectBtn = createElement('button', 'source-select-btn');
        selectBtn.type = 'button';
        selectBtn.setAttribute('role', 'tab');
        selectBtn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        selectBtn.dataset.testid = 'source-select';

        const nameSpan = createElement('span', 'source-name', source.name);
        nameSpan.title = isMulti ? `${source.name}. Drag to reorder.` : source.name;
        selectBtn.append(nameSpan);

        if (source.invalidJsonNotice) {
          const warnTag = createElement('span', 'source-format-tag is-warn', 'Invalid JSON');
          warnTag.title =
            'Invalid JSON. Treated as plain text. JSON checks are disabled.';
          selectBtn.append(warnTag);
        } else if (source.sensitiveFileWarning) {
          const warnTag = createElement('span', 'source-format-tag is-warn', 'Sensitive');
          warnTag.title = source.sensitiveFileWarning;
          selectBtn.append(warnTag);
        } else {
          selectBtn.append(
            createElement('span', 'source-format-tag', FORMAT_LABELS[source.format]),
          );
        }

        selectBtn.addEventListener('click', () => {
          this.store.selectSource(source.id);
        });
        selectBtn.addEventListener('dblclick', (event) => {
          event.preventDefault();
          this.startRename(source.id);
        });

        tab.append(selectBtn);

        // Smoothly expanding inline tab actions (no arrow buttons — drag to reorder!)
        const actions = createElement('div', 'tab-actions');

        const renameBtn = createElement('button', 'tab-act');
        renameBtn.type = 'button';
        renameBtn.title = 'Rename';
        renameBtn.setAttribute('aria-label', `Rename ${source.name}`);
        renameBtn.dataset.testid = 'source-rename-btn';
        renameBtn.append(createPencilIcon());
        renameBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          this.startRename(source.id);
        });
        actions.append(renameBtn);

        const excludeBtn = createElement('button', 'tab-act');
        excludeBtn.type = 'button';
        if (source.excluded) excludeBtn.classList.add('is-excluded');
        excludeBtn.title = source.excluded ? 'Include in output' : 'Exclude from output';
        excludeBtn.setAttribute('aria-pressed', source.excluded ? 'true' : 'false');
        excludeBtn.setAttribute(
          'aria-label',
          source.excluded ? `Include ${source.name}` : `Exclude ${source.name}`,
        );
        excludeBtn.dataset.testid = 'source-toggle-exclude';
        excludeBtn.append(createEyeIcon(source.excluded));
        excludeBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          this.store.toggleExcludeSource(source.id);
        });

        const removeBtn = createElement('button', 'tab-act', '×');
        removeBtn.type = 'button';
        removeBtn.title = 'Remove';
        removeBtn.setAttribute('aria-label', `Remove ${source.name}`);
        removeBtn.dataset.testid = 'source-remove';
        removeBtn.addEventListener('click', (event) => {
          event.stopPropagation();
          this.store.removeSource(source.id);
        });

        actions.append(excludeBtn, removeBtn);
        tab.append(actions);
      }

      frag.append(tab);
    });

    // Quick "+" button to add a new source tab
    const addBtn = createElement('button', 'tab-add-btn', '+');
    addBtn.type = 'button';
    addBtn.title = 'Add input';
    addBtn.setAttribute('aria-label', 'Add input');
    addBtn.dataset.testid = 'tab-add-btn';
    addBtn.addEventListener('click', () => {
      this.callbacks.onAddSource();
    });
    frag.append(addBtn);

    this.element.replaceChildren(frag);

    if (inputToFocus) {
      const targetInput: HTMLInputElement = inputToFocus;
      targetInput.focus();
      targetInput.select();
    }
  }

  private startRename(id: string): void {
    this.renamingSourceId = id;
    const state = this.store.getState();
    this.render(state.sources, state.activeSourceId);
  }

  private finishRename(id: string, value: string, commit: boolean): void {
    if (this.renameCommittedOrCancelled) return;
    this.renameCommittedOrCancelled = true;
    this.renamingSourceId = null;

    if (commit) {
      this.store.renameSource(id, value);
    }

    const state = this.store.getState();
    this.lastSources = state.sources;
    this.lastActiveSourceId = state.activeSourceId;
    this.render(state.sources, state.activeSourceId);
  }
}
