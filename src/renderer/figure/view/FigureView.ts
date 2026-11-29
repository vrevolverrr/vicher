import { flushSync, mount, unmount } from 'svelte';
import { BLOCK_CONTAINERS, isLink, NODE_DEFINITIONS } from '@/renderer/figure/components/registry';
import { computedColour, div, type Markdown, markData, type Marks, parseColour } from '@/renderer/figure/view/dom';
import type { DrawContext, Drawn, ElementView, Lane } from '@/renderer/figure/view/components/ElementView';
import { type DrawnType, VIEWS } from '@/renderer/figure/view/components/registry';
import { drawLinks, type Link } from '@/renderer/figure/view/drawLinks';
import type { FigureData, FigureNode, Param } from '@/renderer/figure/FigureData';
import { figureSandbox, type FigureSandbox } from '@/renderer/figure/view/FigureSandbox';
import type { Color, ColorOf } from '@/renderer/figure/marks';
import { drawTex, drawTexIn, mapMath, type Rgb, type TexColour, OBSIDIAN_INLINE_MATH } from '@/renderer/figure/figureTex';
import { isPlain, unlinkFigureText } from '@/renderer/figure/figureText';
import { formatFigure } from '@/renderer/figure/formatFigure';
import ParamControls from '@/renderer/figure/view/ParamControls.svelte';
import Playback from '@/renderer/figure/view/Playback.svelte';
import StepList from '@/renderer/figure/view/StepList.svelte';
import { validateFigure } from '@/renderer/figure/validateFigure';

export interface FigureHost {
  /** Renders Markdown into `el` with the chat's renderer; strings pass through `unlinkFigureText` first. Resolves once MathJax has finished. */
  renderMarkdown(el: HTMLElement, markdown: string): Promise<void>;
  /** Draws TeX with MathJax at once; a glyph MathJax has not used before shows once `finishRenderMath` resolves. */
  renderMath(tex: string, display: boolean): HTMLElement;
  finishRenderMath(): Promise<void>;
  /** Sends a Quiz answer as the student's next message; false when the chat cannot take one now. */
  send?(message: string): boolean;
}

export type FigureOutcome = { drawn: true } | { drawn: false; error: string; repairable: boolean };

const PLAY_STEP_MS = 2000;

const RESIZE_SETTLE_MS = 150;

export const MAX_LISTED_STEPS = 6;

const FALLBACK_WIDTH = 480;
const RENDER_CACHE_LIMIT = 500;
const BACKGROUND_DISTANCE = Number.MAX_SAFE_INTEGER;
const HIDDEN_DISTANCE = Infinity;

function instantMathParts(markdown: string): (string | { tex: string; display: boolean })[] | undefined {
  const parts: (string | { tex: string; display: boolean })[] = [];
  let plain = true;
  mapMath(markdown, (math) => {
    const display = math.startsWith('$$');
    parts.push({ tex: display ? math.slice(2, -2) : math.slice(1, -1), display });
    return '';
  }, (text) => {
    plain &&= isPlain(text);
    parts.push(text);
    return '';
  }, OBSIDIAN_INLINE_MATH);
  return plain ? parts : undefined;
}
const RANGE_SAMPLES_PER_PARAM = 12;
function rangeOf(param: Param): unknown[] {
  if (param.kind === 'choice') return [...param.options];
  if (param.kind === 'text') return [];
  const steps = Math.floor((param.max - param.min) / param.step);
  const count = Math.min(steps + 1, RANGE_SAMPLES_PER_PARAM);
  return Array.from({ length: count }, (_, i) => param.min + Math.round((i * steps) / Math.max(1, count - 1)) * param.step);
}
/** The px size of a Graph's text, as `styles.css` sets it. */
const GRAPH_FONT = 13;
const MIN_GRAPH_FONT = 9;

type ElementKey = string & { readonly brand: 'ElementKey' };

const elementKey = (node: FigureNode, ordinal: number): ElementKey => `${node.type}:${('id' in node && node.id) || `#${ordinal}`}` as ElementKey;
const keyType = (key: ElementKey): string => key.slice(0, key.indexOf(':'));

interface StepView {
  el: HTMLElement;
  links: Link[];
  drawn: Drawn[];
  dirty: boolean;
}

type Instance = { view: StepView; drawn?: Drawn };

interface Drawing {
  markdown: Markdown;
  tex: (el: HTMLElement, tex: string) => void;
  prepared: Map<ElementKey, unknown>;
  lanes: Map<ElementKey, Lane>;
  colorOf: ColorOf;
  instances: Map<ElementKey, Instance[]>;
}

interface Renders {
  pending: Promise<unknown>[];
  instantMath: boolean;
}

interface Built {
  figure: FigureData;
  body: HTMLElement;
  steps: StepView[];
  markdown: Markdown;
  renders: Renders;
  narrate?: (index: number) => void;
  placeSide?: () => void;
  playback?: ReturnType<typeof Playback>;
  unmountSide(): void;
}

const live = new Set<FigureView>();
let themeObserver: MutationObserver | undefined;
let dark = false;

function watchTheme(view: FigureView): void {
  live.add(view);
  if (themeObserver || typeof MutationObserver === 'undefined') return;
  dark = document.body.classList.contains('theme-dark');
  themeObserver = new MutationObserver(() => {
    const now = document.body.classList.contains('theme-dark');
    if (now === dark) return;
    dark = now;
    for (const figure of live) figure.retheme();
  });
  themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
}

function unwatchTheme(view: FigureView): void {
  live.delete(view);
  if (live.size) return;
  themeObserver?.disconnect();
  themeObserver = undefined;
}

const blockChildren = (node: FigureNode): readonly FigureNode[] => (BLOCK_CONTAINERS.has(node.type) ? (node as { children: readonly FigureNode[] }).children : []);

function walk(root: FigureNode, visit: (node: FigureNode, key: ElementKey) => void): void {
  const counts = new Map<string, number>();
  const step = (node: FigureNode): void => {
    const ordinal = counts.get(node.type) ?? 0;
    counts.set(node.type, ordinal + 1);
    visit(node, elementKey(node, ordinal));
    for (const child of blockChildren(node)) step(child);
  };
  step(root);
}

/** Sets `is-under` where `under` holds, measured without the class: its full-width basis would keep `el` wrapped once the pane widens again. */
function toggleUnder(el: HTMLElement, under: () => boolean): boolean {
  el.classList.remove('is-under');
  const wrapped = under();
  el.classList.toggle('is-under', wrapped);
  return wrapped;
}

const viewOf = (type: string): ElementView<FigureNode> | undefined => (Object.hasOwn(VIEWS, type) ? VIEWS[type as DrawnType] : undefined);

export class FigureView {
  readonly el: HTMLElement;
  private readonly controller = new AbortController();
  private readonly observer?: ResizeObserver;
  private readonly values = new Map<string, unknown>();
  private source = '';
  private shown?: Built;
  private current = 0;
  private generation = 0;
  private settle?: number;
  private params?: HTMLElement;
  private paramControls?: ReturnType<typeof ParamControls>;
  private paramError?: HTMLElement;
  private rerunning = false;
  private again = false;
  private width = 0;
  private readonly colours = new Map<string, Rgb>();
  private readonly renderCache = new Map<string, DocumentFragment>();
  private readonly prepared = new Map<ElementKey, unknown>();
  private readonly keeps = new Map<string, unknown>();
  private colorsShown: ReadonlyMap<string, Color> = new Map();

  constructor(parent: HTMLElement, private readonly host: FigureHost, private readonly sandbox: FigureSandbox = figureSandbox) {
    this.el = parent.appendChild(div('vicher-figure'));
    // The figure's own window: the main window's observer reports a popout only when the main window paints.
    const Observer = this.el.ownerDocument.defaultView?.ResizeObserver;
    if (Observer) {
      this.observer = new Observer(() => this.resized());
      this.observer.observe(this.el);
    }
    watchTheme(this);
  }

  /**
   * Runs the program with its declared defaults, validates and draws it; does not show errors. `whenVisible` waits
   * until the figure is near the screen, so reopening a long chat runs only what the student can reach.
   */
  async run(source: string, { whenVisible = false } = {}): Promise<FigureOutcome> {
    this.source = source;
    if (whenVisible) await this.visible();
    const result = await this.execute();
    if (!result.ok) return { drawn: false, error: result.error, repairable: result.repairable };
    await this.draw(result.figure, false);
    void this.fitRange(result.figure);
    return { drawn: true };
  }

  showError(error: string, source: string): void {
    this.clear();
    this.params = undefined;
    const card = this.el.appendChild(div('vicher-figure-error'));
    card.setAttribute('role', 'note');
    card.appendChild(div('vicher-figure-error-message')).textContent = error;
    const details = card.appendChild(createEl('details'));
    details.appendChild(createEl('summary')).textContent = 'Figure source';
    details.appendChild(createEl('pre')).appendChild(createEl('code')).textContent = source;
  }

  destroy(): void {
    this.controller.abort();
    window.clearTimeout(this.settle);
    this.observer?.disconnect();
    unwatchTheme(this);
    this.clear();
  }

  retheme(): void {
    this.colours.clear();
    if (this.shown?.body.isConnected) void this.draw(this.shown.figure, true);
  }

  private get steps(): readonly StepView[] {
    return this.shown?.steps ?? [];
  }

  private async execute(params = Object.fromEntries(this.values), { background = false } = {}): Promise<{ ok: true; figure: FigureData } | { ok: false; error: string; repairable: boolean }> {
    const near = (): number => {
      const box = this.el.getBoundingClientRect();
      if (box.width === 0) return HIDDEN_DISTANCE;
      return background ? BACKGROUND_DISTANCE : Math.abs(box.top);
    };
    const result = await this.sandbox.run(this.source, params, near, this.controller.signal);
    if (!result.ok) return { ok: false, error: result.line ? `${result.error} (line ${result.line})` : result.error, repairable: result.repairable };
    const valid = validateFigure(result.payload, this.colorsShown);
    if (valid.ok) this.colorsShown = new Map([...this.colorsShown, ...valid.figure.colors]);
    return valid.ok ? { ok: true, figure: valid.figure } : { ok: false, error: valid.error, repairable: true };
  }

  private visible(): Promise<void> {
    const Observer = this.el.ownerDocument.defaultView?.IntersectionObserver;
    if (!Observer) return Promise.resolve();
    return new Promise((resolve) => {
      const observer = new Observer((entries) => {
        if (!entries.some((entry) => entry.isIntersecting) && !this.controller.signal.aborted) return;
        observer.disconnect();
        resolve();
      }, { rootMargin: '100% 0px' });
      observer.observe(this.el);
      this.controller.signal.addEventListener('abort', () => {
        observer.disconnect();
        resolve();
      });
    });
  }

  private render(el: HTMLElement, markdown: string, renders: Renders): void {
    const done = this.renderCache.get(markdown);
    if (done) {
      el.replaceChildren(done.cloneNode(true));
      return;
    }
    const remember = (): void => {
      if (this.renderCache.size >= RENDER_CACHE_LIMIT) this.renderCache.clear();
      const copy = createFragment();
      for (const node of el.childNodes) copy.append(node.cloneNode(true));
      this.renderCache.set(markdown, copy);
    };
    const parts = instantMathParts(markdown);
    if (parts) {
      try {
        el.replaceChildren(...parts.map((part) => (typeof part === 'string' ? part : this.host.renderMath(part.tex, part.display))));
        renders.instantMath = true;
        remember();
        return;
      } catch {
        // MathJax is not loaded yet; the Markdown render loads it.
      }
    }
    renders.pending.push(this.host.renderMarkdown(el, markdown).then(remember));
  }

  private async fitRange(figure: FigureData): Promise<void> {
    let ranged = false;
    for (const step of figure.steps) walk(step.root, (node) => (ranged ||= viewOf(node.type)?.holdsRange === true));
    if (!ranged) return;
    const rangedSnapshot = (): string => JSON.stringify([...this.prepared].filter(([key]) => viewOf(keyType(key))?.holdsRange));
    const before = rangedSnapshot();
    const runs = figure.params.flatMap((param) => rangeOf(param).map((value) => this.execute({ ...Object.fromEntries(this.values), [param.key]: value }, { background: true })));
    for (const result of await Promise.all(runs)) if (result.ok) this.prepare(result.figure, { rangedOnly: true });
    if (this.controller.signal.aborted || rangedSnapshot() === before) return;
    if (!this.rerunning && this.shown?.body.isConnected) void this.draw(this.shown.figure, true);
  }

  private async rerun(): Promise<void> {
    if (this.rerunning) {
      this.again = true;
      return;
    }
    this.rerunning = true;
    try {
      do {
        this.again = false;
        const result = await this.execute();
        if (this.controller.signal.aborted) return;
        if (this.again) continue;
        if (this.paramError) this.paramError.textContent = result.ok ? '' : result.error;
        if (result.ok) await this.draw(result.figure, result.figure.steps.length === this.shown?.figure.steps.length);
      } while (this.again);
    } finally {
      this.rerunning = false;
    }
  }

  private clear(): void {
    this.generation += 1;
    this.keeps.clear();
    this.shown?.unmountSide();
    this.releaseParams();
    destroy(this.steps);
    this.shown = undefined;
    this.el.replaceChildren();
  }

  private releaseParams(): void {
    if (this.paramControls) void unmount(this.paramControls);
    this.paramControls = undefined;
  }

  private async draw(figure: FigureData, keepStep: boolean): Promise<void> {
    const generation = (this.generation += 1);
    const swap = this.shown?.body.isConnected === true;
    if (!swap) this.el.replaceChildren();
    const built = this.build(figure, { hidden: swap });
    if (!swap) this.commit(built, keepStep);
    await Promise.allSettled(built.renders.pending);
    if (generation !== this.generation) {
      if (built !== this.shown) {
        built.body.remove();
        built.unmountSide();
        destroy(built.steps);
      }
      return;
    }
    if (swap) this.commit(built, keepStep);
    this.settleLayout(built, generation);
  }

  private build(figure: FigureData, { hidden }: { hidden: boolean }): Built {
    const renders: Renders = { pending: [], instantMath: false };
    const colour: TexColour = (color, paint) => this.colour(color, paint);
    const drawing: Drawing = {
      markdown: (el, text) => {
        if (typeof text === 'number' || isPlain(text)) {
          el.textContent = typeof text === 'number' ? formatFigure(text) : text;
          return;
        }
        this.render(el, unlinkFigureText(drawTexIn(text, colour)), renders);
      },
      tex: (el, tex) => {
        this.render(el, unlinkFigureText(`$$\n${drawTex(tex, colour)}\n$$`), renders);
      },
      prepared: this.prepare(figure),
      lanes: pointerLanes(figure),
      colorOf: (name) => (name ? figure.colors.get(name) : undefined),
      instances: new Map(),
    };

    if (figure.params.length && !this.params?.isConnected) this.mountParams(figure, drawing.markdown);
    const body = this.el.appendChild(div('vicher-figure-body'));
    if (hidden) body.classList.add('is-pending');
    if (figure.title) drawing.markdown(body.appendChild(div('vicher-figure-title')), figure.title);
    const main = body.appendChild(div('vicher-figure-main'));
    const scroll = main.appendChild(div('vicher-figure-scroll'));
    const stack = scroll.appendChild(div('vicher-figure-stack'));
    this.width = this.canvasWidth();
    const steps = figure.steps.map((step) => {
      const view: StepView = { el: stack.appendChild(div('vicher-figure-step')), links: [], drawn: [], dirty: false };
      const groups = new Map<string, string>();
      const states = new Map<string, string>();
      const keys = new Map<FigureNode, ElementKey>();
      walk(step.root, (node, key) => {
        keys.set(node, key);
        if ('groups' in node && node.groups) for (const [id, name] of node.groups) groups.set(id, name);
        if ('states' in node && node.states) for (const [id, state] of node.states) states.set(id, state);
      });
      const marksOf = (id: string): Marks => {
        const group = groups.get(id);
        return { group, color: drawing.colorOf(group), state: states.get(id) };
      };
      this.drawBlocks([step.root], view.el, view, drawing, marksOf, keys);
      return view;
    });

    const side = main.appendChild(div('vicher-figure-side'));
    let playback: ReturnType<typeof Playback> | undefined;
    let list: ReturnType<typeof StepList> | undefined;
    const listed = figure.steps.length > 1 && figure.steps.length <= MAX_LISTED_STEPS;
    let narrate: ((index: number) => void) | undefined;
    let placeSide: (() => void) | undefined;
    if (figure.steps.some((step) => step.caption || step.heading)) {
      const stepList = mount(StepList, {
        target: side,
        props: {
          steps: figure.steps,
          write: drawing.markdown,
          pick: (index) => {
            this.shown?.playback?.stop();
            this.show(index);
          },
        },
      });
      list = stepList;
      stepList.single(!listed);
      // The captions render through effects, which must run now for `renders` to hold them.
      flushSync();
      narrate = (index) => stepList.show(index);
      if (listed) {
        placeSide = () => {
          const under = toggleUnder(side, () => side.offsetLeft <= scroll.offsetLeft + 1);
          stepList.single(under);
          playback?.playOnly(!under);
          flushSync();
        };
      }
    }
    if (figure.key.length) {
      const key = scroll.appendChild(div('vicher-figure-key'));
      for (const name of figure.key) {
        const item = key.appendChild(div('vicher-figure-key-item'));
        const mark = item.appendChild(createSpan());
        mark.className = `vicher-figure-key-mark${figure.lineOnlyGroups.has(name) ? ' is-line' : ''}`;
        markData(mark, { color: drawing.colorOf(name) });
        mark.textContent = ' ';
        drawing.markdown(item.appendChild(createSpan()), name);
      }
    }
    if (figure.steps.length > 1) {
      playback = mount(Playback, { target: side, props: { change: (index) => this.show(index) } });
      playback.playOnly(listed);
      flushSync();
    }
    side.classList.toggle('is-player', figure.steps.length > 1 && !listed);

    this.fitGraphs(body);

    return {
      figure,
      body,
      steps,
      markdown: drawing.markdown,
      renders,
      narrate,
      placeSide,
      playback,
      unmountSide: () => {
        if (list) void unmount(list);
        if (playback) void unmount(playback);
      },
    };
  }

  private mountParams(figure: FigureData, label: Markdown): void {
    this.releaseParams();
    this.params = this.el.appendChild(div('vicher-figure-params'));
    this.paramControls = mount(ParamControls, {
      target: this.params,
      props: {
        params: figure.params,
        values: this.values,
        label,
        change: (key, value) => {
          this.values.set(key, value);
          void this.rerun();
        },
      },
    });
    // The labels render through effects, which must run now for `renders` to hold them.
    flushSync();
    this.paramError = this.el.appendChild(div('vicher-figure-param-error'));
  }

  private commit(built: Built, keepStep: boolean): void {
    this.shown?.unmountSide();
    destroy(this.steps);
    this.shown?.body.remove();
    built.body.classList.remove('is-pending');
    this.shown = built;
    this.show(keepStep ? Math.min(this.current, built.figure.steps.length - 1) : 0);
  }

  private settleLayout(built: Built, generation: number): void {
    const { renders } = built;
    const linkLabelsFrom = renders.pending.length;
    if (linkLabelsFrom) this.remeasureLabels();
    else this.remeasure();
    // Links are placed again once the fonts and their own labels have loaded: a rendered label is copied, so this second draw measures it whole.
    void Promise.allSettled([...renders.pending.slice(linkLabelsFrom), document.fonts?.ready]).then(() => {
      if (generation === this.generation) for (const step of this.steps) this.placeLinks(step);
    });
    if (renders.instantMath) {
      void this.host.finishRenderMath().then(() => {
        if (generation === this.generation) this.remeasureLabels();
      });
    }
  }

  private remeasureLabels(): void {
    for (const step of this.steps) for (const drawn of step.drawn) drawn.repaint?.();
    for (const step of this.steps) if (step.dirty) this.repaint(step);
    this.remeasure();
  }

  private remeasure(): void {
    for (const step of this.steps) this.markWrappedColumns(step.el);
    this.reserveWidths();
    for (const step of this.steps) this.placeLinks(step);
    this.shown?.placeSide?.();
  }

  private markWrappedColumns(root: HTMLElement): void {
    for (const column of root.querySelectorAll<HTMLElement>('.vicher-figure-row > .vicher-figure-column')) {
      toggleUnder(column, () => {
        const before = column.previousElementSibling as HTMLElement | null;
        return !!before?.offsetHeight && column.offsetTop >= before.offsetTop + before.offsetHeight;
      });
    }
  }

  private placeLinks(step: StepView): void {
    if (this.shown) drawLinks(step.el, step.links, this.shown.markdown);
  }

  private show(index: number): void {
    this.current = index;
    this.steps.forEach((step, k) => {
      step.el.classList.toggle('is-current', k === index);
      for (const drawn of step.drawn) drawn.active?.(k === index);
    });
    const step = this.steps[index];
    if (step?.dirty) this.repaint(step);
    this.shown?.narrate?.(index);
    this.shown?.playback?.update(this.steps.length - 1, index, { ms: PLAY_STEP_MS, offset: 1 });
    flushSync();
  }

  private resized(): void {
    const width = this.canvasWidth();
    const shown = this.shown;
    if (!shown?.steps.length || width === this.width) return;
    this.width = width;
    shown.placeSide?.();
    this.fitGraphs(shown.body);
    shown.steps.forEach((step, k) => {
      if (k === this.current) this.repaint(step);
      else step.dirty = true;
    });
    // A reserved width was measured at the old width, and a box that fills the figure would hold the figure at it.
    this.releaseWidths();
    window.clearTimeout(this.settle);
    this.settle = window.setTimeout(() => {
      if (this.controller.signal.aborted) return;
      for (const step of this.steps) if (step.dirty) this.repaint(step);
      this.reserveWidths();
    }, RESIZE_SETTLE_MS);
  }

  private repaint(step: StepView): void {
    step.dirty = false;
    for (const drawn of step.drawn) drawn.repaint?.();
    this.markWrappedColumns(step.el);
    this.placeLinks(step);
  }

  private fitGraphs(root: HTMLElement): void {
    for (const graph of root.querySelectorAll<HTMLElement>('.vicher-figure-graph')) {
      graph.style.zoom = String(Math.min(1, Math.max(MIN_GRAPH_FONT / GRAPH_FONT, this.width / parseFloat(graph.style.width))));
    }
  }

  private canvasWidth(): number {
    const probe = this.el.appendChild(div('vicher-figure-canvas'));
    const style = getComputedStyle(probe);
    const inset = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    probe.remove();
    return (Math.floor(this.el.clientWidth) || FALLBACK_WIDTH) - (inset || 0);
  }

  private colour(color: Color, paint: 'fill' | 'ink'): Rgb {
    const name = `--vicher-figure-${paint === 'fill' ? 'fill' : 'color'}-${color}`;
    let rgb = this.colours.get(name);
    if (!rgb) {
      rgb = parseColour(computedColour(this.el, `var(${name})`));
      this.colours.set(name, rgb);
    }
    return rgb;
  }

  private prepare(figure: FigureData, { rangedOnly = false } = {}): Map<ElementKey, unknown> {
    const uses = new Map<ElementKey, FigureNode[]>();
    for (const step of figure.steps) {
      walk(step.root, (node, key) => {
        const nodes = uses.get(key);
        if (nodes) nodes.push(node);
        else uses.set(key, [node]);
      });
    }
    for (const [key, nodes] of uses) {
      const view = viewOf(nodes[0].type);
      if (view?.prepare && (!rangedOnly || view.holdsRange)) this.prepared.set(key, view.prepare(nodes, view.holdsRange ? this.prepared.get(key) : undefined));
    }
    return this.prepared;
  }

  private reserveWidths(): void {
    this.releaseWidths();
    const widest = new Map<string, number>();
    const boxes: [string, HTMLElement][] = [];
    for (const step of this.steps) {
      for (const el of step.el.querySelectorAll<HTMLElement>('[data-figure-id]')) {
        if (!(el.instanceOf(HTMLElement)) || el.tagName === 'TR' || el.closest('.vicher-figure-graph, .vicher-figure-plot, .vicher-figure-diagram, mjx-container')) continue;
        const id = el.dataset.figureId!;
        const width = el.getBoundingClientRect().width;
        if (!width) continue;
        boxes.push([id, el]);
        widest.set(id, Math.max(widest.get(id) ?? 0, width));
      }
    }
    for (const [id, el] of boxes) el.style.minWidth = `${widest.get(id)}px`;
  }

  private releaseWidths(): void {
    for (const step of this.steps) for (const el of step.el.querySelectorAll<HTMLElement>('[data-figure-id]')) el.style.removeProperty('min-width');
  }

  private drawBlocks(nodes: readonly FigureNode[], parent: HTMLElement, view: StepView, drawing: Drawing, marksOf: (id: string) => Marks, keys: ReadonlyMap<FigureNode, ElementKey>): void {
    for (const node of nodes) {
      if (isLink(node)) {
        view.links.push({ ...node, color: drawing.colorOf(node.group) });
        continue;
      }
      const key = keys.get(node)!;
      const instance: Instance = { view };
      const instances = drawing.instances.get(key);
      if (instances) instances.push(instance);
      else drawing.instances.set(key, [instance]);
      const width = (): number => this.width;
      const ctx: DrawContext = {
        get width() {
          return width();
        },
        prepared: drawing.prepared.get(key),
        lane: drawing.lanes.get(key),
        markdown: drawing.markdown,
        tex: drawing.tex,
        mark: (el, id, own = {}) => {
          if (id) el.dataset.figureId = id;
          const given = id ? marksOf(id) : {};
          const group = own.group ?? given.group;
          const shown = { group, color: drawing.colorOf(group), state: own.state ?? given.state };
          markData(el, shown);
          return el;
        },
        marksOf,
        colorOf: drawing.colorOf,
        child: (className, into) => into.appendChild(div(className)),
        blocks: (children, into) => this.drawBlocks(children, into, view, drawing, marksOf, keys),
        keep: <T>(name: string) => ({ get: () => this.keeps.get(`${key}/${name}`) as T | undefined, set: (value: T) => void this.keeps.set(`${key}/${name}`, value) }),
        stale: () => {
          for (const other of drawing.instances.get(key) ?? []) {
            if (other === instance || !other.drawn) continue;
            if (other.view.el.classList.contains('is-current')) other.drawn.repaint?.();
            else other.view.dirty = true;
          }
        },
        send: this.host.send?.bind(this.host),
      };
      const drawn = viewOf(node.type)!.draw(parent.appendChild(div('')), node, ctx);
      if (drawn) {
        instance.drawn = drawn;
        view.drawn.push(drawn);
      }
    }
  }
}

function destroy(steps: readonly StepView[]): void {
  for (const step of steps) for (const drawn of step.drawn) drawn.destroy?.();
}

function pointerLanes(figure: FigureData): Map<ElementKey, Lane> {
  const lanes = new Map<ElementKey, Lane>();
  for (const step of figure.steps) {
    const owner = new Map<string, ElementKey>();
    const counts = new Map<string, number>();
    const pointers: Extract<FigureNode, { type: 'Pointer' }>[] = [];
    walk(step.root, (node, key) => {
      if (node.type === 'Pointer') pointers.push(node);
      for (const id of NODE_DEFINITIONS.get(node.type)?.pointerLaneIds?.(node) ?? []) owner.set(id, key);
    });
    for (const pointer of pointers) {
      const key = owner.get(pointer.to);
      if (key === undefined) continue;
      const count = (counts.get(pointer.to) ?? 0) + 1;
      counts.set(pointer.to, count);
      const lane = lanes.get(key) ?? { maxPointers: 0, longestNameChars: 0, names: [] };
      const names = lane.names.includes(pointer.name) ? lane.names : [...lane.names, pointer.name];
      lanes.set(key, { maxPointers: Math.max(lane.maxPointers, count), longestNameChars: Math.max(lane.longestNameChars, pointer.name.length), names });
    }
  }
  return lanes;
}
