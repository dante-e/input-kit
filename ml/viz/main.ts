// Four questions about the model, each answered with one picture of the real thing.
import { FEATURE_NAMES, extractFeatures } from '../../src/core/detection/ml/features.ts';
import { mlCutoffs } from '../../src/core/detection/ml/index.ts';
import { unpackTrees } from '../../src/core/detection/ml/infer.ts';
import { MODEL } from '../../src/core/detection/ml/weights.ts';
const MODEL_TREES = unpackTrees(MODEL);
import type { Pile } from './build.ts';
import { walk } from './walk.ts';

declare const DATA: {
  piles: Array<Record<number, Pile>>;
  sample: Array<{ path: number[]; sensitive: boolean }>;
  total: number;
  curve: { synthetic: number[]; dev: number[] };
};

const percent = (n: number) => `${Math.round(n * 100)}%`;
const signed = (n: number) => (n < 0 ? '−' : '+') + Math.abs(n).toFixed(2);
const sigmoid = (n: number) => 1 / (1 + Math.exp(-n));
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const ease = (n: number) => clamp(n) ** 2 * (3 - 2 * clamp(n));
const snap = (n: number) => Math.round(n / 2) * 2;

const ASK: Record<(typeof FEATURE_NAMES)[number], (t: number) => string> = {
  length: (t) => `Longer than ${Math.floor(t)}?`,
  digitRatio: (t) => `Over ${percent(t)} digits?`,
  entropy: (t) => `Randomness over ${t.toFixed(1)}?`,
  transitions: (t) => `Over ${percent(t)} character changes?`,
  hexOnly: () => 'Only hex characters?',
  keyHasSecretWord: () => 'Secret word in key?',
  keyHasIdWord: () => 'ID word in key?',
  keyHasSafeWord: () => 'Safe word in key?',
  keyHasNameWord: () => 'Key suggests a name?',
  keyIsExplicit: () => 'Is the key a clear label?',
  everydayWord: () => 'Is it an everyday log word?',
  oddLetters: (t) => `Letters odder than ${t.toFixed(1)}?`,
  slashesAndDots: (t) => (t < 1 ? 'Any slash or dot?' : `Over ${Math.floor(t)} slashes or dots?`),
  underscoreAndHyphen: (t) => `Over ${Math.floor(t)} underscores or dashes?`,
  prefixedIdShape: () => 'Prefixed random ID shape?',
  looksLikeCodeOrFile: () => 'Looks like code or a filename?',
  leadingZeroDigits: () => 'Digits starting with 0?',
  lEndsQuote: () => 'Preceded by a quote?',
  lEndsSlash: () => 'Preceded by a slash?',
  lEndsEq: () => 'Preceded by =?',
  lEndsBracket: () => 'Preceded by a bracket?',
  lEndsSpace: () => 'Preceded by a space?',
  rStartsQuote: () => 'Followed by a quote?',
  rStartsSlash: () => 'Followed by a slash?',
  rStartsBracket: () => 'Followed by a bracket?',
  rStartsSpace: () => 'Followed by a space?',
  rEmpty: () => 'At end of context?',
  leftWordCount: (t) => `Over ${Math.floor(t)} words on left?`,
  lastLeftWordLen: (t) => `Previous word longer than ${Math.floor(t)}?`,
  uniqueCharRatio: (t) => `Over ${percent(t)} distinct chars?`,
  startsWithUpper: () => 'Starts with capital letter?',
  isAllUpper: () => 'All uppercase letters?',
  upperRatio: (t) => `Over ${percent(t)} uppercase?`,
  maxDigitRun: (t) => `Over ${Math.floor(t)} digits in a row?`,
  maxLetterRun: (t) => `Over ${Math.floor(t)} letters in a row?`,
  hasNonAscii: () => 'Contains non-ASCII letters?',
  isAlgoOrRef: () => 'Has hash algorithm or git ref prefix?',
  parentIsObject: () => 'Inside an object/product parent?',
};
const ask = (t: number, n: number) => ASK[FEATURE_NAMES[MODEL_TREES[t]!.feature[n]!]!](MODEL_TREES[t]!.threshold[n]!);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const keyInput = $<HTMLInputElement>('key');
const valueInput = $<HTMLInputElement>('value');
const text = $('text');
const stage = $('stage');
const tools = $('tools');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const TREES = MODEL_TREES.length;
const HEIGHT = 320;

let features: number[] = [];
let paths: number[][] = [];
let pushes: number[] = [];
let scores: number[] = [];
let question = 0;
let picked = 0; // tree shown in question 2
let count = TREES; // tree count shown in question 3
let animation = 0;

type Attributes = Record<string, string | number>;
function add(parent: Element, tag: string, attributes: Attributes = {}, content?: string): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, String(value));
  if (content !== undefined) el.textContent = content;
  parent.append(el);
  return el;
}

function picture(label: string, height = HEIGHT): { svg: SVGElement; w: number } {
  const w = stage.clientWidth;
  stage.replaceChildren();
  return { svg: add(stage, 'svg', { width: w, height, viewBox: `0 0 ${w} ${height}`, role: 'img', 'aria-label': label }), w };
}

/** Run a drawing function every frame for some seconds, or jump to its end. */
function play(seconds: number, draw: (t: number) => void, animate: boolean): void {
  cancelAnimationFrame(animation);
  if (!animate || still.matches) return draw(seconds);
  const start = performance.now();
  const frame = () => {
    const t = Math.min(seconds, (performance.now() - start) / 1000);
    draw(t);
    if (t < seconds) animation = requestAnimationFrame(frame);
  };
  frame();
}

const dot = (parent: Element, size: number, sensitive: boolean) =>
  add(parent, 'rect', { width: size, height: size, class: sensitive ? 'hot' : 'cold' });

// 1. What is a tree?
function showTree(animate: boolean): void {
  const tree = MODEL_TREES[0]!;
  const { svg, w } = picture('Training examples falling through the first tree into piles');
  const leaves: number[] = [];
  const spots: Array<{ x: number; y: number }> = [];
  const floor = HEIGHT - 42;
  const place = (n: number, depth: number): number => {
    let x: number;
    if (tree.feature[n]! < 0) {
      leaves.push(n);
      x = leaves.length - 0.5;
    } else x = (place(tree.left[n]!, depth + 1) + place(tree.right[n]!, depth + 1)) / 2;
    spots[n] = { x, y: tree.feature[n]! < 0 ? floor - 86 : 24 + depth * 58 };
    return x;
  };
  place(0, 0);
  const bin = w / leaves.length;
  for (const s of spots) s.x = snap(s.x * bin);

  tree.feature.forEach((f, n) => {
    if (f < 0) return;
    [tree.left[n]!, tree.right[n]!].forEach((child, yes) => {
      const a = spots[n]!, b = spots[child]!;
      add(svg, 'path', { d: `M${a.x} ${a.y + 8}V${a.y + 26}H${b.x}V${b.y - (tree.feature[child]! < 0 ? 0 : 14)}`, class: 'edge' });
      add(svg, 'text', { x: b.x + (yes ? -5 : 5), y: a.y + 40, class: 'faint', 'text-anchor': yes ? 'end' : 'start' }, yes ? 'yes' : 'no');
    });
  });
  tree.feature.forEach((f, n) => {
    if (f < 0) return;
    const label = add(svg, 'text', { x: spots[n]!.x, y: spots[n]!.y, 'text-anchor': 'middle', class: 'halo' }, ask(0, n));
    const half = (label as SVGTextElement).getBBox().width / 2;
    label.setAttribute('x', String(Math.min(w - half, Math.max(half, spots[n]!.x))));
  });
  for (const leaf of leaves) {
    const x = spots[leaf]!.x;
    add(svg, 'path', { d: `M${x - bin / 2 + 5} ${floor + 2}H${x + bin / 2 - 5}`, class: 'edge' });
    add(svg, 'text', { x, y: floor + 20, 'text-anchor': 'middle' }, percent(DATA.piles[0]![leaf]!.sensitive));
    add(svg, 'text', { x, y: floor + 36, 'text-anchor': 'middle', class: 'faint' }, bin > 100 ? 'sensitive' : 'sens.');
  }

  // Each example follows its own answers, then settles on its pile.
  const columns = Math.max(3, Math.floor((bin - 16) / 6));
  const stacked = new Map<number, number>();
  const settle = (leaf: number) => {
    const i = stacked.get(leaf) ?? 0;
    stacked.set(leaf, i + 1);
    return { x: spots[leaf]!.x - (columns * 6) / 2 + (i % columns) * 6, y: floor - 5 - Math.floor(i / columns) * 6 };
  };
  // Lines run 26px below each question; leaves have no line of their own.
  const lane = (n: number) => spots[n]!.y + (tree.feature[n]! < 0 ? 0 : 26);
  const falling = DATA.sample.map(({ path, sensitive }, i) => ({
    el: dot(svg, 4, sensitive), start: i * 0.022,
    stops: [...path.map((n) => ({ x: spots[n]!.x - 2, y: lane(n) - 2 })), settle(path.at(-1)!)],
  }));
  const mine = paths[0]!;
  const last = settle(mine.at(-1)!);
  const top = Math.floor((stacked.get(mine.at(-1)!)! - 1) / columns) * 6;
  const arrival = 200 * 0.022 + 1;
  falling.push({
    el: add(svg, 'rect', { width: 10, height: 10, class: 'mine' }), start: arrival,
    stops: [...mine.map((n) => ({ x: spots[n]!.x - 5, y: lane(n) - 5 })), { x: spots[mine.at(-1)!]!.x - 5, y: Math.min(last.y, floor - top - 14) }],
  });
  play(arrival + 2.6, (t) => {
    falling.forEach(({ el, start, stops }, i) => {
      const pace = i === 200 ? 0.6 : 0.3;
      const p = Math.min(stops.length - 1, Math.max(0, (t - start) / pace));
      const a = stops[Math.floor(p)]!, b = stops[Math.min(stops.length - 1, Math.floor(p) + 1)]!;
      const part = p % 1;
      // Move sideways first, then drop, along the drawn lines.
      el.setAttribute('x', String(snap(a.x + (b.x - a.x) * ease(part * 2))));
      el.setAttribute('y', String(snap(a.y + (b.y - a.y) * ease(part * 2 - (a.x === b.x ? 0 : 1)))));
      el.style.visibility = t >= start ? 'visible' : 'hidden';
    });
  }, animate);

  const pile = DATA.piles[0]![mine.at(-1)!]!;
  text.innerHTML = `A tree is a few yes/no questions that sort values into piles. Training tried many possible questions and kept the ones that best split <b class="hot">sensitive</b> examples from <b class="cold">harmless</b> ones. This is tree 1. <b>Your value</b> lands in a pile that's <b>${percent(pile.sensitive)} sensitive</b>.`;
}

// 2. Why does it push?
function showPush(): void {
  const path = paths[picked]!;
  const leaf = path.at(-1)!;
  const pile = DATA.piles[picked]![leaf]!;
  const push = pushes[picked]!;
  const { svg, w } = picture(`The pile your value lands in for tree ${picked + 1}`);
  const tree = MODEL_TREES[picked]!;
  path.slice(0, -1).forEach((n, i) => {
    add(svg, 'text', { x: 0, y: 14 + i * 20 }, `${ask(picked, n)} `).append(Object.assign(document.createElementNS('http://www.w3.org/2000/svg', 'tspan'), { textContent: path[i + 1] === tree.right[n] ? 'yes' : 'no' }));
    svg.lastElementChild!.lastElementChild!.setAttribute('class', 'strong');
  });

  const top = 92;
  const cell = w < 500 ? 11 : 16;
  const hot = Math.round(pile.sensitive * 100);
  for (let i = 0; i < 100; i++) {
    const el = dot(svg, cell - 4, i < hot);
    el.setAttribute('x', String((i % 10) * cell));
    el.setAttribute('y', String(top + Math.floor(i / 10) * cell));
  }
  add(svg, 'text', { x: 0, y: top + cell * 10 + 18, class: 'faint' }, w < 500 ? 'your pile' : 'your pile, as 100 dots');

  const left = cell * 10 + (w < 500 ? 24 : 56);
  const span = w - left;
  const bar = (y: number, label: string, share: number, kind: string) => {
    add(svg, 'text', { x: left, y: y - 8 }, label);
    add(svg, 'rect', { x: left, y, width: span, height: 18, class: 'track' });
    add(svg, 'rect', { x: left, y, width: snap(span * share), height: 18, class: kind });
  };
  bar(top + 14, `guess so far: ${percent(pile.guess)}`, pile.guess, 'dither');
  bar(top + 74, `truth: ${percent(pile.sensitive)}`, pile.sensitive, 'hot');
  const from = left + span * pile.guess, to = left + span * pile.sensitive;
  if (Math.abs(to - from) > 8) {
    const y = top + 112, tip = to > from ? -5 : 5;
    add(svg, 'path', { d: `M${from} ${y}H${to}M${to + tip} ${y - 5}L${to} ${y}L${to + tip} ${y + 5}`, class: 'arrow' });
  }
  add(svg, 'text', { x: left, y: top + 142, class: `big ${push > 0 ? 'hot' : ''}` }, `${signed(push)} push ${push > 0 ? 'up' : 'down'}`);

  text.innerHTML = `Because of what's in the pile. <b>${pile.count.toLocaleString('en')}</b> training examples landed here. The model's guess for them so far averaged <b>${percent(pile.guess)}</b>, but <b class="hot">${percent(pile.sensitive)}</b> were really sensitive. ${percent(pile.guess) === percent(pile.sensitive) ? 'Slightly t' : 'T'}oo ${push > 0 ? 'low, so this tree pushes up' : 'high, so this tree pushes down'}. It only fixes part of the gap, and the next tree works on what's left.`;
}

// 3. Why this many trees?
function showCount(): void {
  const { svg, w } = picture('Mistakes for 1 to 60 trees, on practice data and on hand-written examples');
  const left = 34, right = w - 8, bottom = HEIGHT - 34, top = 16;
  const x = (n: number) => left + ((n - 1) / 59) * (right - left);
  const y = (n: number) => bottom - (n / 30) * (bottom - top);
  for (const n of [0, 10, 20, 30]) {
    add(svg, 'path', { d: `M${left} ${y(n)}H${right}`, class: 'grid' });
    add(svg, 'text', { x: left - 6, y: y(n) + 4, 'text-anchor': 'end', class: 'faint' }, `${n}%`);
  }
  for (const n of [1, 10, 20, 30, 40, 50, 60]) add(svg, 'text', { x: x(n), y: bottom + 18, 'text-anchor': n === 60 ? 'end' : 'middle', class: 'faint' }, String(n));
  add(svg, 'path', { d: `M${x(count)} ${top}V${bottom}`, class: 'edge' });
  for (const [series, kind] of [[DATA.curve.dev, 'hot'], [DATA.curve.synthetic, 'ink']] as const) {
    series.forEach((v, i) => add(svg, 'rect', { x: snap(x(i + 1)) - 2, y: snap(y(v)) - 2, width: 4, height: 4, class: kind }));
    add(svg, 'rect', { x: snap(x(count)) - 5, y: snap(y(series[count - 1]!)) - 5, width: 10, height: 10, class: kind });
  }
  add(svg, 'text', { x: right, y: y(28), 'text-anchor': 'end', class: 'hot' }, 'hand-written logs: % wrong');
  add(svg, 'text', { x: right, y: y(3), 'text-anchor': 'end' }, 'made-up practice data: % wrong');
  text.innerHTML = `We picked it. The number of trees is a setting you choose before training, and we tried several. With <b>${count} ${count === 1 ? 'tree' : 'trees'}</b>, the model gets <b>${DATA.curve.synthetic[count - 1]!.toFixed(1)}%</b> of practice values wrong, but <b class="hot">${DATA.curve.dev[count - 1]!.toFixed(0)}%</b> of the hand-written ones. The first few trees help a lot, then it levels off. On real logs, going past 30 trees only added false alarms, because the model starts memorizing its practice data. So we stopped at ${TREES}.`;
}

// 4. Why this number?
function showScore(animate: boolean): void {
  const { svg, w } = picture('Pushes adding up to a score, and the curve that turns the score into a percentage', 190 + TREES * 12);
  const low = Math.min(-4, ...scores), high = Math.max(4, ...scores);
  const left = 56, right = w - 8, top = 12, bottom = 164;
  const x = (s: number) => left + ((s - low) / (high - low)) * (right - left);
  const y = (p: number) => bottom - p * (bottom - top);
  for (const p of [0, mlCutoffs.hide, 1]) {
    add(svg, 'path', { d: `M${left} ${y(p)}H${right}`, class: p === mlCutoffs.hide ? 'edge dashed' : 'grid' });
    add(svg, 'text', { x: left - 6, y: y(p) + 4, 'text-anchor': 'end', class: 'faint' }, percent(p));
  }
  add(svg, 'text', { x: left + 4, y: y(mlCutoffs.hide) - 6, class: 'faint' }, 'suggest above this line');
  for (let px = left; px <= right; px += 6) {
    const s = low + ((px - left) / (right - left)) * (high - low);
    add(svg, 'rect', { x: snap(px) - 1, y: snap(y(sigmoid(s))) - 1, width: 3, height: 3, class: 'cold' });
  }
  const guide = add(svg, 'path', { class: 'edge' });
  const marker = add(svg, 'rect', { width: 12, height: 12, class: 'mine' });
  const reading = add(svg, 'text', { class: 'big halo' });

  const row = (i: number) => bottom + 14 + i * 12;
  add(svg, 'text', { x: left - 6, y: row(0) + 8, 'text-anchor': 'end', class: 'faint' }, 'start');
  add(svg, 'text', { x: left - 6, y: row(TREES) + 8, 'text-anchor': 'end', class: 'faint' }, String(TREES));
  add(svg, 'text', { x: left - 6, y: row(1) + 8, 'text-anchor': 'end', class: 'faint' }, 'tree 1');
  const start = add(svg, 'rect', { x: snap(x(scores[0]!)) - 2, y: row(0), width: 4, height: 8, class: 'ink' });
  const bars = pushes.map((push, i) => ({
    push, from: scores[i]!,
    bar: add(svg, 'rect', { y: row(i + 1), height: 8, class: push > 0 ? 'hot' : 'dither' }),
    label: add(svg, 'text', { y: row(i + 1) + 8, class: 'faint small' }, signed(push)),
  }));
  start.setAttribute('visibility', 'visible');
  play(1 + TREES * 0.25, (t) => {
    let score = scores[0]!;
    bars.forEach(({ push, from, bar, label }, i) => {
      const part = ease((t - 0.8 - i * 0.25) / 0.2);
      const a = x(from), b = x(from + push * part);
      bar.setAttribute('x', String(Math.min(a, b)));
      bar.setAttribute('width', String(Math.abs(b - a)));
      const outside = Math.max(a, b) + 6;
      label.setAttribute('x', String(outside + 34 > right ? Math.min(a, b) - 6 : outside));
      label.setAttribute('text-anchor', outside + 34 > right ? 'end' : 'start');
      label.style.visibility = part > 0 ? 'visible' : 'hidden';
      score += push * part;
    });
    const p = sigmoid(score), px = snap(x(score)), py = snap(y(p));
    marker.setAttribute('x', String(px - 6));
    marker.setAttribute('y', String(py - 6));
    guide.setAttribute('d', `M${px} ${py}V${bottom + 8}`);
    const flip = px > w - 90;
    reading.textContent = percent(p);
    reading.setAttribute('x', String(flip ? px - 14 : px + 14));
    reading.setAttribute('y', String(flip ? py + 24 : py + 5));
    reading.setAttribute('text-anchor', flip ? 'end' : 'start');
  }, animate);

  const total = scores.at(-1)!;
  text.innerHTML = `It's addition, then a conversion. The score starts at ${signed(scores[0]!)}, which means <b>${percent(sigmoid(scores[0]!))}</b>: the share of training examples that were sensitive. The ${TREES} pushes bring it to <b>${signed(total)}</b>, and the curve turns that into <b>${percent(sigmoid(total))}</b>. The curve flattens at the ends, so a push matters less once the model is sure.`;
}

function show(animate = false): void {
  cancelAnimationFrame(animation);
  const final = percent(sigmoid(scores.at(-1)!));
  $('final').textContent = `Why ${final}?`;
  document.querySelectorAll('[data-question]').forEach((b, i) => b.setAttribute('aria-pressed', String(i === question)));
  $('replay').hidden = still.matches || question === 1 || question === 2;
  $('range').hidden = question !== 1 && question !== 2;
  const slider = $<HTMLInputElement>('slider');
  slider.max = String(question === 1 ? TREES : 60);
  slider.value = String(question === 1 ? picked + 1 : count);
  $('range-label').textContent = question === 1 ? `Tree ${picked + 1} of ${TREES}` : `${count} ${count === 1 ? 'tree' : 'trees'}`;
  tools.dataset.question = String(question);
  [() => showTree(animate), showPush, showCount, () => showScore(animate)][question]!();
}

function load(): void {
  features = extractFeatures({ key: keyInput.value, value: valueInput.value || ' ', explicit: true });
  paths = MODEL_TREES.map((tree) => walk(tree, features));
  pushes = MODEL_TREES.map((tree, i) => tree.value[paths[i]!.at(-1)!]!);
  scores = [MODEL.base];
  for (const push of pushes) scores.push(scores.at(-1)! + push);
  const seen = Object.fromEntries(FEATURE_NAMES.map((name, i) => [name, features[i]!])) as Record<(typeof FEATURE_NAMES)[number], number>;
  const words = [seen.keyHasSecretWord && 'a secret word', seen.keyHasIdWord && 'an ID word', seen.keyHasNameWord && 'a name word', seen.keyHasSafeWord && 'a safe word'].filter(Boolean).join(' and ') || 'no known words';
  $('seen').textContent = `The model sees: length ${seen.length}, ${percent(seen.digitRatio)} digits, randomness ${seen.entropy.toFixed(1)}, ${percent(seen.transitions)} character changes, ${seen.hexOnly ? 'only hex' : 'not only hex'}, ${seen.slashesAndDots} slashes or dots, letter oddness ${seen.oddLetters.toFixed(1)} of 9, ${seen.everydayWord ? 'an everyday word' : 'not an everyday word'}, ${words} in the key.`;
  document.querySelectorAll<HTMLButtonElement>('[data-key]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.key === keyInput.value && b.dataset.value === valueInput.value)));
}

document.querySelectorAll<HTMLButtonElement>('[data-question]').forEach((button, i) =>
  button.addEventListener('click', () => {
    question = i;
    show(true);
  }));
document.querySelectorAll<HTMLButtonElement>('[data-key]').forEach((button) =>
  button.addEventListener('click', () => {
    keyInput.value = button.dataset.key!;
    valueInput.value = button.dataset.value!;
    load();
    show(question === 3);
  }));
for (const input of [keyInput, valueInput]) input.addEventListener('input', () => {
  load();
  show();
});
$('slider').addEventListener('input', (event) => {
  const n = Number((event.target as HTMLInputElement).value);
  if (question === 1) picked = n - 1;
  else count = n;
  show();
});
$('replay').addEventListener('click', () => show(true));
let width = 0;
new ResizeObserver(() => {
  if (stage.clientWidth === width) return;
  const first = width === 0;
  width = stage.clientWidth;
  show(first && !location.hash);
}).observe(stage);

if (window === window.top) document.documentElement.style.colorScheme = 'light dark';
question = Math.min(3, Number(location.hash.slice(1)) || 0); // #2 opens the third question, already finished
load();
