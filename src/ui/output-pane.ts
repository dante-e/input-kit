import { PREVIEW_CHAR_LIMIT } from '../core/types.ts';
import type { OutputFormat, OutputHighlight } from '../core/types.ts';
import type { WorkspaceState, WorkspaceStore } from '../state/store.ts';
import { countUnreviewed, formatBytes } from './footer.ts';

const MAX_HIGHLIGHT_MARKS = 2000;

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

export async function copyTextToClipboard(text: string): Promise<boolean> {
  const writeText = navigator.clipboard?.writeText;
  if (typeof writeText === 'function') {
    try {
      await writeText.call(navigator.clipboard, text);
      return true;
    } catch {
      // Fall back to hidden textarea copy below
    }
  }

  try {
    const temp = document.createElement('textarea');
    temp.value = text;
    temp.setAttribute('readonly', '');
    temp.className = 'sr-only';
    document.body.append(temp);
    temp.select();
    temp.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    temp.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Computes clean typographic Markdown/Plain-text token styling ranges
 * (headings, fences, plain section dividers) WITHOUT altering textContent
 * or adding boxed card borders.
 */
interface StyleSpan {
  start: number;
  end: number;
  className: string;
}

function collectMarkdownStyleSpans(
  text: string,
  format: OutputFormat,
  isMulti: boolean,
): StyleSpan[] {
  if (!isMulti || text.length === 0) return [];
  const spans: StyleSpan[] = [];
  let pos = 0;
  const len = text.length;
  let inFence: string | null = null;

  while (pos < len) {
    let lineEnd = text.indexOf('\n', pos);
    if (lineEnd === -1) lineEnd = len;
    const line = text.slice(pos, lineEnd);

    if (format === 'markdown') {
      if (inFence === null) {
        if (line.startsWith('## ')) {
          spans.push({ start: pos, end: pos + 3, className: 'md-hash' });
          if (lineEnd > pos + 3) {
            spans.push({ start: pos + 3, end: lineEnd, className: 'md-heading' });
          }
        } else if (line.startsWith('```')) {
          let ticks = 0;
          while (ticks < line.length && line.charCodeAt(ticks) === 0x60) ticks += 1;
          inFence = '`'.repeat(ticks);
          spans.push({ start: pos, end: lineEnd, className: 'md-fence' });
        }
      } else if (line === inFence) {
        spans.push({ start: pos, end: lineEnd, className: 'md-fence' });
        inFence = null;
      }
    } else if (line.startsWith('=== ') && line.endsWith(' ===') && line.length > 8) {
      spans.push({ start: pos, end: pos + 4, className: 'md-hash' });
      spans.push({ start: pos + 4, end: lineEnd - 4, className: 'md-heading' });
      spans.push({ start: lineEnd - 4, end: lineEnd, className: 'md-hash' });
    }

    pos = lineEnd + 1;
  }

  return spans;
}

export interface OutputPaneCallbacks {
  onToggleCustomRules: (anchor: HTMLElement) => void;
  onOpenRecheck: () => void;
}

export class OutputPaneComponent {
  readonly element: HTMLElement;
  readonly copySlot: HTMLElement;
  readonly copyBtn: HTMLButtonElement;
  readonly ruleBtn: HTMLButtonElement;
  private readonly store: WorkspaceStore;
  private readonly callbacks: OutputPaneCallbacks;

  private readonly processingTextEl: HTMLElement;
  private readonly processingBarEl: HTMLElement;
  private readonly repeatsLabel: HTMLElement;
  private readonly repeatsCheckbox: HTMLInputElement;
  private readonly ansiLabel: HTMLElement;
  private readonly ansiCheckbox: HTMLInputElement;
  private readonly compactLabel: HTMLElement;
  private readonly compactCheckbox: HTMLInputElement;
  private readonly formatSepEl: HTMLElement;
  private readonly formatGroupEl: HTMLElement;
  private readonly mdBtn: HTMLButtonElement;
  private readonly txtBtn: HTMLButtonElement;

  private readonly boundedBannerEl: HTMLElement;
  private readonly outputPre: HTMLPreElement;
  private readonly emptyEl: HTMLElement;
  private readonly loadingEl: HTMLElement;

  private lastRenderKey = '';
  private copyResetTimer: number | null = null;

  constructor(store: WorkspaceStore, callbacks: OutputPaneCallbacks) {
    this.store = store;
    this.callbacks = callbacks;

    const pane = createElement('section', 'pane pane-output');
    pane.setAttribute('aria-label', 'Output pane');

    // Crisp 38px Output header
    const header = createElement('div', 'pane-header');

    const leftGroup = createElement('div', 'output-head-left');
    leftGroup.append(createElement('span', 'pane-label', '→ Output'));

    this.processingTextEl = createElement('span', 'processing-text');
    this.processingTextEl.hidden = true;
    this.processingTextEl.setAttribute('role', 'status');
    this.processingTextEl.dataset.testid = 'processing-indicator';
    leftGroup.append(this.processingTextEl);

    this.processingBarEl = createElement('div', 'processing-bar');
    this.processingBarEl.hidden = true;

    const controls = createElement('div', 'output-controls');

    const makeTogglePill = (
      label: string,
      testId: string,
      onToggle: () => void,
    ): { wrapper: HTMLElement; input: HTMLInputElement } => {
      const wrapper = createElement('label', 'ctrl-toggle');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'sr-only';
      input.dataset.testid = testId;
      input.addEventListener('change', onToggle);
      wrapper.append(input, createElement('span', undefined, label));
      return { wrapper, input };
    };

    const repeats = makeTogglePill('Repeats', 'toggle-collapse-repeats', () => {
      this.store.toggleCleanupOption('collapseRepeats');
    });
    this.repeatsLabel = repeats.wrapper;
    this.repeatsCheckbox = repeats.input;

    const ansi = makeTogglePill('ANSI', 'toggle-strip-ansi', () => {
      this.store.toggleCleanupOption('stripAnsi');
    });
    this.ansiLabel = ansi.wrapper;
    this.ansiCheckbox = ansi.input;

    const compact = makeTogglePill('Compact', 'toggle-compact-json', () => {
      this.store.toggleCleanupOption('compactJson');
    });
    this.compactLabel = compact.wrapper;
    this.compactCheckbox = compact.input;
    this.compactLabel.hidden = true;

    this.ruleBtn = createElement('button', 'ctrl-toggle', '+ Rule');
    this.ruleBtn.type = 'button';
    this.ruleBtn.title = 'Add custom rule or rename labels';
    this.ruleBtn.dataset.testid = 'add-mask-rule-btn';
    this.ruleBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      this.callbacks.onToggleCustomRules(this.ruleBtn);
    });

    this.formatSepEl = createElement('span', 'ctrl-sep');
    this.formatSepEl.hidden = true;

    this.formatGroupEl = createElement('div', 'segmented-control');
    this.formatGroupEl.setAttribute('role', 'group');
    this.formatGroupEl.setAttribute('aria-label', 'Output format');
    this.formatGroupEl.hidden = true;

    this.mdBtn = createElement('button', 'segmented-btn', 'MD');
    this.mdBtn.type = 'button';
    this.mdBtn.title = 'Markdown output';
    this.mdBtn.dataset.testid = 'format-markdown';
    this.mdBtn.addEventListener('click', () => this.store.setOutputFormat('markdown'));

    this.txtBtn = createElement('button', 'segmented-btn', 'TXT');
    this.txtBtn.type = 'button';
    this.txtBtn.title = 'Plain text output';
    this.txtBtn.dataset.testid = 'format-plain';
    this.txtBtn.addEventListener('click', () => this.store.setOutputFormat('plain'));

    this.formatGroupEl.append(this.mdBtn, this.txtBtn);

    this.copySlot = createElement('div', 'output-copy-slot');
    this.copyBtn = createElement('button', 'btn btn-primary copy-output-btn', 'Copy output');
    this.copyBtn.type = 'button';
    this.copyBtn.disabled = true;
    this.copyBtn.dataset.testid = 'copy-output';
    this.copyBtn.addEventListener('click', () => {
      void this.handleCopy();
    });
    this.copySlot.append(this.copyBtn);

    controls.append(
      this.repeatsLabel,
      this.ansiLabel,
      this.compactLabel,
      this.ruleBtn,
      this.formatSepEl,
      this.formatGroupEl,
      this.copySlot,
    );

    header.append(leftGroup, controls, this.processingBarEl);

    this.boundedBannerEl = createElement('div', 'bounded-banner');
    this.boundedBannerEl.hidden = true;
    this.boundedBannerEl.dataset.testid = 'output-bounded-banner';

    const body = createElement('div', 'pane-body pane-output-body');

    this.outputPre = document.createElement('pre');
    this.outputPre.className = 'output-preview';
    this.outputPre.tabIndex = 0;
    this.outputPre.dataset.testid = 'output-preview';

    this.emptyEl = createElement('div', 'output-empty', 'Output appears here');
    this.loadingEl = createElement('div', 'output-empty', 'Processing…');
    this.loadingEl.hidden = true;

    body.append(this.outputPre, this.emptyEl, this.loadingEl);

    pane.append(header, this.boundedBannerEl, body);
    this.element = pane;
  }

  update(state: WorkspaceState): void {
    this.repeatsCheckbox.checked = state.cleanup.collapseRepeats;
    this.repeatsLabel.classList.toggle('is-on', state.cleanup.collapseRepeats);

    this.ansiCheckbox.checked = state.cleanup.stripAnsi;
    this.ansiLabel.classList.toggle('is-on', state.cleanup.stripAnsi);

    const activeSources = state.sources.filter((s) => !s.excluded);
    const hasValidJson = activeSources.some((s) => s.jsonValid);
    this.compactLabel.hidden = !hasValidJson;
    this.compactCheckbox.checked = state.cleanup.compactJson;
    this.compactLabel.classList.toggle('is-on', state.cleanup.compactJson);

    const showFormat = activeSources.length >= 2;
    this.formatSepEl.hidden = !showFormat;
    this.formatGroupEl.hidden = !showFormat;
    this.mdBtn.classList.toggle('is-active', state.outputFormat === 'markdown');
    this.mdBtn.setAttribute('aria-pressed', state.outputFormat === 'markdown' ? 'true' : 'false');
    this.txtBtn.classList.toggle('is-active', state.outputFormat === 'plain');
    this.txtBtn.setAttribute('aria-pressed', state.outputFormat === 'plain' ? 'true' : 'false');

    this.ruleBtn.classList.toggle('is-on', state.reviewPanelCategory === 'custom_literal');

    const canCopy =
      state.outputReady &&
      state.result !== null &&
      state.result.outputText.length > 0;
    this.copyBtn.disabled = !canCopy;

    // Say what is still visible, but never block the copy or ask for a second click.
    const unreviewed = canCopy && state.result ? countUnreviewed(state.result.summary) : 0;
    this.copyBtn.title =
      unreviewed > 0
        ? `${unreviewed} suggested ${unreviewed === 1 ? 'value is' : 'values are'} still visible in the output`
        : '';

    if (state.lastCopyStatus === 'Copied') {
      this.copyBtn.textContent = 'Copied';
      this.copyBtn.classList.add('is-copied');
    } else if (state.lastCopyStatus === 'Copy failed') {
      this.copyBtn.textContent = 'Copy failed';
      this.copyBtn.classList.remove('is-copied');
    } else {
      this.copyBtn.textContent =
        unreviewed > 0 ? `Copy · ${unreviewed.toLocaleString('en-US')} unreviewed` : 'Copy output';
      this.copyBtn.classList.remove('is-copied');
    }

    if (state.processing) {
      const pct = state.progress ? Math.round(state.progress.percent) : 0;
      this.processingTextEl.hidden = false;
      this.processingTextEl.textContent = state.progress
        ? `${state.progress.phase} ${pct}%`
        : 'Processing…';
      this.processingBarEl.hidden = false;
      this.processingBarEl.style.width = `${Math.max(8, Math.min(100, pct))}%`;
    } else {
      this.processingTextEl.hidden = true;
      this.processingBarEl.hidden = true;
    }

    if (state.sources.length === 0) {
      this.emptyEl.hidden = false;
      this.loadingEl.hidden = true;
      this.boundedBannerEl.hidden = true;
      if (this.lastRenderKey !== 'empty') {
        this.lastRenderKey = 'empty';
        this.outputPre.textContent = '';
      }
      return;
    }

    this.emptyEl.hidden = true;

    if (!state.result) {
      this.loadingEl.hidden = !state.processing;
      this.boundedBannerEl.hidden = true;
      if (this.lastRenderKey !== 'none') {
        this.lastRenderKey = 'none';
        this.outputPre.textContent = '';
      }
      return;
    }

    this.loadingEl.hidden = true;

    const { result } = state;
    const renderKey = `${result.revision}:${state.outputFormat}:${activeSources.length >= 2 ? 'multi' : 'single'}`;
    if (renderKey === this.lastRenderKey) {
      return;
    }
    this.lastRenderKey = renderKey;

    const fullText = result.outputText;
    const isBounded = fullText.length > PREVIEW_CHAR_LIMIT;
    const previewText = isBounded ? fullText.slice(0, PREVIEW_CHAR_LIMIT) : fullText;

    if (isBounded) {
      this.boundedBannerEl.hidden = false;
      this.boundedBannerEl.textContent = `Previewing first ${PREVIEW_CHAR_LIMIT.toLocaleString()} chars — Copy output copies all ${formatBytes(result.summary.outputBytes)}.`;
    } else {
      this.boundedBannerEl.hidden = true;
    }

    const mdSpans = collectMarkdownStyleSpans(
      previewText,
      state.outputFormat,
      activeSources.length >= 2,
    );

    this.renderAnnotatedText(
      previewText,
      result.outputHighlights,
      mdSpans,
    );
  }

  destroy(): void {
    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer);
      this.copyResetTimer = null;
    }
  }

  private renderAnnotatedText(
    previewText: string,
    highlights: OutputHighlight[],
    mdSpans: StyleSpan[],
  ): void {
    const limit = previewText.length;

    // Collect highlight marks (higher priority than structural Markdown spans)
    const relevant: OutputHighlight[] = [];
    for (let i = 0; i < highlights.length; i += 1) {
      const hl = highlights[i]!;
      if (hl.start >= limit) continue;
      if (hl.end <= 0 || hl.end <= hl.start) continue;
      relevant.push(hl);
    }

    type Token =
      | { start: number; end: number; type: 'hl'; hl: OutputHighlight }
      | { start: number; end: number; type: 'md'; className: string };

    const tokens: Token[] = [];
    for (let i = 0; i < relevant.length; i += 1) {
      const hl = relevant[i]!;
      tokens.push({
        start: Math.max(0, hl.start),
        end: Math.min(limit, hl.end),
        type: 'hl',
        hl,
      });
    }
    for (let i = 0; i < mdSpans.length; i += 1) {
      const sp = mdSpans[i]!;
      if (sp.start >= limit || sp.end <= sp.start) continue;
      tokens.push({
        start: Math.max(0, sp.start),
        end: Math.min(limit, sp.end),
        type: 'md',
        className: sp.className,
      });
    }

    if (tokens.length === 0) {
      const plain = document.createDocumentFragment();
      plain.append(previewText);
      this.setOutput(plain);
      return;
    }

    // Sort by start offset; split any md span intersected by an hl span
    tokens.sort((a, b) => {
      if (a.start !== b.start) return a.start - b.start;
      if (a.type !== b.type) return a.type === 'hl' ? -1 : 1;
      return b.end - a.end;
    });

    const frag = document.createDocumentFragment();
    let cursor = 0;
    let markCount = 0;

    // Helper: append plain or markdown-styled slice between [from, to)
    let mdIdx = 0;
    mdSpans.sort((a, b) => a.start - b.start);
    const appendPlainWithMd = (from: number, to: number): void => {
      let c = from;
      while (mdIdx < mdSpans.length && mdSpans[mdIdx]!.end <= c) {
        mdIdx += 1;
      }
      let k = mdIdx;
      while (k < mdSpans.length && mdSpans[k]!.start < to) {
        const sp = mdSpans[k]!;
        const s = Math.max(c, sp.start);
        const e = Math.min(to, sp.end);
        if (s > c) {
          frag.append(document.createTextNode(previewText.slice(c, s)));
        }
        if (e > s) {
          const span = createElement('span', sp.className, previewText.slice(s, e));
          frag.append(span);
          c = e;
        }
        if (sp.end <= to) {
          k += 1;
          mdIdx = k;
        } else {
          break;
        }
      }
      if (c < to) {
        frag.append(document.createTextNode(previewText.slice(c, to)));
      }
    };

    const sortedHls = relevant.sort((a, b) => a.start - b.start || b.end - a.end);

    for (let i = 0; i < sortedHls.length; i += 1) {
      if (markCount >= MAX_HIGHLIGHT_MARKS) break;
      const hl = sortedHls[i]!;
      const start = Math.max(cursor, hl.start);
      const end = Math.min(limit, hl.end);
      if (end <= start) continue;

      if (start > cursor) {
        appendPlainWithMd(cursor, start);
      }

      const mark = document.createElement('mark');
      mark.textContent = previewText.slice(start, end);

      if (hl.kind === 'repeat_count') {
        mark.className = 'hl-repeat';
        mark.title = 'Toggle repeat collapse';
        mark.tabIndex = 0;
        mark.setAttribute('role', 'button');
        const toggle = () => {
          this.store.toggleCleanupOption('collapseRepeats');
        };
        mark.addEventListener('click', toggle);
        mark.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggle();
          }
        });
      } else if (hl.kind === 'suggested') {
        // Direct 1-click toggle: masks everywhere immediately!
        mark.className = hl.userKept ? 'hl-kept' : 'hl-suggested';
        if (hl.category && hl.lookupKey) {
          const category = hl.category;
          const lookupKey = hl.lookupKey;
          mark.title = hl.userKept
            ? 'Kept. Click to mask.'
            : `${hl.reason ?? 'Suggested'}. Click to mask.`;
          mark.tabIndex = 0;
          mark.setAttribute('role', 'button');
          const applyMask = () => {
            this.store.setFindingValueDecision(category, lookupKey, 'mask');
          };
          mark.addEventListener('click', applyMask);
          mark.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              applyMask();
            }
          });
        }
      } else if (hl.kind === 'unresolved') {
        mark.className = 'hl-unresolved';
        mark.title = hl.reason ? `${hl.reason}. Click to inspect.` : 'Click to inspect.';
        mark.tabIndex = 0;
        mark.setAttribute('role', 'button');
        const inspect = () => {
          this.callbacks.onOpenRecheck();
        };
        mark.addEventListener('click', inspect);
        mark.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            inspect();
          }
        });
      } else {
        // Direct 1-click toggle: clicking a lavender masked token immediately keeps original!
        mark.className = 'hl-masked';
        if (hl.category && hl.lookupKey) {
          const category = hl.category;
          const lookupKey = hl.lookupKey;
          const orig = hl.matchValue ?? hl.lookupKey;
          mark.title = `${hl.replacementLabel ?? mark.textContent} replaces ${orig}. Click to keep original.`;
          mark.tabIndex = 0;
          mark.setAttribute('role', 'button');
          const toggleKeep = () => {
            this.store.setFindingValueDecision(category, lookupKey, 'keep');
          };
          mark.addEventListener('click', toggleKeep);
          mark.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              toggleKeep();
            }
          });
        } else if (hl.reason) {
          mark.title = hl.reason;
        }
      }

      frag.append(mark);
      cursor = end;
      markCount += 1;
    }

    if (cursor < limit) {
      appendPlainWithMd(cursor, limit);
    }

    this.setOutput(frag);
  }

  /**
   * Puts each line in its own block, so the rest of a wrapped line can be indented.
   * The text stays the same, line breaks included.
   */
  private setOutput(content: DocumentFragment): void {
    const out = document.createDocumentFragment();
    let line = createElement('span', 'out-line');
    const endLine = (): void => {
      out.append(line);
      line = createElement('span', 'out-line');
    };
    for (const node of Array.from(content.childNodes)) {
      const text = node.textContent ?? '';
      if (node.nodeType !== Node.TEXT_NODE) {
        // Marks and Markdown styles
        line.append(node);
        if (text.endsWith('\n')) endLine();
        continue;
      }
      let pos = 0;
      for (let nl = text.indexOf('\n'); nl !== -1; nl = text.indexOf('\n', pos)) {
        line.append(text.slice(pos, nl + 1));
        endLine();
        pos = nl + 1;
      }
      if (pos < text.length) line.append(text.slice(pos));
    }
    if (line.childNodes.length > 0) out.append(line);
    this.outputPre.replaceChildren(out);
  }

  private async handleCopy(): Promise<void> {
    const state = this.store.getState();
    if (!state.outputReady || !state.result?.outputText) {
      return;
    }
    const ok = await copyTextToClipboard(state.result.outputText);
    if (ok) this.store.setCopiedOutput(state.result.outputText);
    const statusText = ok ? 'Copied' : 'Copy failed';
    this.store.setCopyStatus(statusText);

    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer);
    }
    this.copyResetTimer = window.setTimeout(() => {
      this.copyResetTimer = null;
      if (this.store.getState().lastCopyStatus === statusText) {
        this.store.setCopyStatus(null);
      }
    }, 2000);
  }
}
