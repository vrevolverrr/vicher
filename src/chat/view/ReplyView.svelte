<script lang="ts" module>
  const HOLD_FOR_NEXT_CALL_MS = 600;
  const NOTICEABLE_PAUSE_MS = 1000;

  const RATINGS = [
    ['up', 'thumbs-up', 'Good response'],
    ['down', 'thumbs-down', 'Poor response'],
  ] as const;
</script>

<script lang="ts">
  import { flushSync, untrack } from 'svelte';
  import type { Rating, ToolPart, TourStep } from '@/chat/ChatRecord';
  import type { FigureFailure } from '@/chat/figureRepair';
  import { countFigures } from '@/chat/splitReply';
  import { formatWhen } from '@/chat/view/chatList';
  import type { ReplyFeedback } from '@/chat/view/ReplyFeedback';
  import { type MarkdownTarget, ReplyFigures, TextBlock } from '@/chat/view/TextBlock';
  import ToolGroup from '@/chat/view/ToolGroup.svelte';
  import CopyButton from '@/shared/view/CopyButton.svelte';
  import { icon } from '@/shared/view/icon';
  import { canAnimate, ease } from '@/shared/view/motion';
  import Walkthrough from '@/tour/view/Walkthrough.svelte';
  import type { WalkthroughHost } from '@/tour/view/WalkthroughHost';

  interface Props {
    markdown: MarkdownTarget;
    walkthrough: WalkthroughHost;
    /** Sends a message a figure wrote for the student, such as a quiz answer; false when the chat cannot take one now. */
    ask?: (message: string) => boolean;
    copyRefused: (error: unknown) => void;
    /** True for a reply being written, false for a saved one drawn again. */
    live?: boolean;
    /** The working line takes over one already on screen, so it does not ease in again. */
    handover?: boolean;
  }

  const { markdown, walkthrough, ask, copyRefused, live = false, handover = false }: Props = $props();

  type ToolsBlock = { id: number; kind: 'tools'; startedAt: number; rows: ToolPart[]; phase: 'live' | 'holding' | 'finished'; entering: boolean };
  type TextBlockEntry = { id: number; kind: 'text'; firstFigureOrdinal: number; view?: TextBlock };
  type WalkBlock = { id: number; kind: 'walk'; start: number; count: number };
  type Block = ToolsBlock | TextBlockEntry | WalkBlock;

  const blocks = $state<Block[]>([]);
  const steps: TourStep[] = [];
  /** `steps.length`, kept in state so a lone stop's walkthrough redraws numbered when a second arrives. */
  let total = $state(0);
  const figures = untrack(() => new ReplyFigures(live, ask));
  let ids = 0;
  let heldToolRun: { block: ToolsBlock; timer: number } | null = null;
  type Footer = { at?: number; feedback?: ReplyFeedback; copy: () => string };
  let footer = $state<Footer | null>(null);
  let pendingFooter: Footer | null = null;
  let rating = $state<Rating | undefined>();

  untrack(() => follow(live && !handover));

  $effect(() => release);

  function follow(entering = live): ToolsBlock {
    blocks.push({ id: ++ids, kind: 'tools', startedAt: Date.now(), rows: [], phase: 'live', entering });
    return blocks.at(-1) as ToolsBlock;
  }

  function addTextBlock(firstFigureOrdinal: number): TextBlock {
    blocks.push({ id: ++ids, kind: 'text', firstFigureOrdinal });
    flushSync();
    return (blocks.at(-1) as TextBlockEntry).view!;
  }

  function discard(block: Block): void {
    blocks.splice(blocks.indexOf(block), 1);
  }

  function release(): void {
    if (!heldToolRun) return;
    window.clearTimeout(heldToolRun.timer);
    if (heldToolRun.block.phase === 'holding') heldToolRun.block.phase = 'live';
    heldToolRun = null;
  }

  function holdRunForNextCall(block: ToolsBlock): void {
    if (block.phase === 'live') block.phase = 'holding';
    const timer = window.setTimeout(() => {
      release();
      follow();
    }, HOLD_FOR_NEXT_CALL_MS);
    heldToolRun = { block, timer };
  }

  function keepsThoughtLine(workingLine: ToolsBlock): boolean {
    return Date.now() - workingLine.startedAt >= NOTICEABLE_PAUSE_MS && blocks.at(-2)?.kind !== 'tools';
  }

  const isWorkingLine = (block: Block | undefined): block is ToolsBlock => block?.kind === 'tools' && block.rows.length === 0;

  export function appendText(delta: string): void {
    const blank = delta.trim() === '';
    if (!blank) release();
    const block = blocks.at(-1);
    if (block?.kind === 'text') {
      block.view!.append(delta);
      return;
    }
    if (blank) return;
    if (isWorkingLine(block)) {
      if (keepsThoughtLine(block)) block.phase = 'finished';
      else discard(block);
    }
    const firstFigureOrdinal = blocks.reduce((count, previous) => count + (previous.kind === 'text' ? countFigures(previous.view!.text) : 0), 0);
    addTextBlock(firstFigureOrdinal).append(delta);
  }

  export function highlight(step: TourStep): void {
    release();
    const last = blocks.at(-1);
    if (isWorkingLine(last)) discard(last);
    steps.push(step);
    total = steps.length;
    const run = blocks.at(-1);
    if (run?.kind === 'walk') run.count += 1;
    else blocks.push({ id: ++ids, kind: 'walk', start: steps.length - 1, count: 1 });
    // The walkthrough hears the tour from the moment it mounts.
    flushSync();
  }

  export function thinking(): void {
    if (blocks.at(-1)?.kind === 'text') follow();
  }

  export function tool(event: ToolPart): void {
    release();
    let group = blocks.find((block): block is ToolsBlock => block.kind === 'tools' && block.rows.some((row) => row.id === event.id));
    if (!group) {
      const [previous, last] = blocks.slice(-2);
      if (isWorkingLine(last) && previous?.kind === 'tools') discard(last);
      const block = blocks.at(-1);
      group = block?.kind === 'tools' ? block : follow();
    }
    const at = group.rows.findIndex((row) => row.id === event.id);
    if (at < 0) group.rows.push(event);
    else group.rows[at] = event;
    if (group === blocks.at(-1) && group.rows.every((row) => row.status !== 'running') && live) holdRunForNextCall(group);
  }

  /**
   * `at` is when the turn ended; it shows beside the copy button, with a thumb pair when `feedback` is given. `copy` is
   * what the button copies, this reply's text unless the reply ends a run of several. The footer waits for `settle`.
   */
  export function finish(at?: number, feedback?: ReplyFeedback, copy: () => string = text): void {
    endWorkingLine();
    for (const block of blocks) if (block.kind === 'text') block.view!.finish();
    pendingFooter = { at, feedback, copy };
  }

  function endWorkingLine(): void {
    release();
    const last = blocks.at(-1);
    if (isWorkingLine(last)) discard(last);
  }

  /** Waits for every figure to finish running, and returns the repairable failures in figure order. */
  export async function failures(): Promise<FigureFailure[]> {
    await Promise.all(figures.outcomes);
    return [...figures.repairableFailures].map(([ordinal, { error }]) => ({ ordinal, error })).sort((a, b) => a.ordinal - b.ordinal);
  }

  /** Draws `fixes`, by figure number, and returns those that drew. */
  export async function repair(fixes: ReadonlyMap<number, string>): Promise<ReadonlyMap<number, string>> {
    const views = blocks.flatMap((block) => (block.kind === 'text' ? [block.view!] : []));
    return new Map((await Promise.all(views.map((view) => view.repair(fixes)))).flatMap((drawn) => [...drawn]));
  }

  export function settle(): void {
    endWorkingLine();
    for (const block of blocks) if (block.kind === 'tools') block.phase = 'finished';
    figures.holdsFailures = false;
    for (const failure of figures.repairableFailures.values()) failure.showError();
    figures.repairableFailures.clear();
    if (footer || !pendingFooter?.copy()) return;
    rating = pendingFooter.feedback?.rating;
    footer = pendingFooter;
  }

  export function text(): string {
    return blocks.flatMap((block) => (block.kind === 'text' ? [block.view!.text.trim()] : [])).join('\n\n');
  }

  const textBlock = (block: TextBlockEntry) => (node: HTMLElement) => {
    const view = new TextBlock(node, markdown, figures, block.firstFigureOrdinal);
    block.view = view;
    return () => view.destroy();
  };

  function rate(name: Rating, button: HTMLElement): void {
    rating = rating === name ? undefined : name;
    if (canAnimate(button)) {
      button.animate([
        { transform: 'scale(0.82)' },
        { transform: 'scale(1.16)', offset: 0.55 },
        { transform: 'scale(1)' },
      ], { duration: 260, easing: ease('out') });
    }
    footer!.feedback!.rate(rating);
  }
</script>

{#each blocks as block (block.id)}
  {#if block.kind === 'tools'}
    <ToolGroup rows={block.rows} phase={block.phase} entering={block.entering} startedAt={block.startedAt} />
  {:else if block.kind === 'text'}
    <div class="vicher-reply-text" {@attach textBlock(block)}></div>
  {:else}
    <Walkthrough {steps} {total} start={block.start} count={block.count} host={walkthrough} />
  {/if}
{/each}{#if footer}
  <div class="vicher-reply-footer">
    {#if footer.at !== undefined}
      <span class="vicher-reply-time">{formatWhen(footer.at, Date.now())}</span>
    {/if}
    <CopyButton class="vicher-reply-copy" label="Copy response" text={footer.copy} refused={copyRefused} />
    {#if footer.feedback}
      {#each RATINGS as [name, iconName, label] (name)}
        <button
          class={['vicher-icon-action', 'clickable-icon', 'vicher-reply-rate', `is-${name}`, { 'is-active': rating === name }]}
          aria-label={label}
          aria-pressed={rating === name}
          onclick={(event) => rate(name, event.currentTarget)}
          {@attach icon(iconName)}
        ></button>
      {/each}
    {/if}
  </div>
{/if}

<style>
  :global(.vicher-reply.is-continued) > .vicher-reply-footer {
    display: none;
  }

  .vicher-reply-footer {
    display: flex;
    align-items: center;
    align-self: flex-start;
    gap: var(--size-2-2);
    animation: vicher-pop-in 200ms ease-out;
  }

  .vicher-reply-time {
    color: var(--text-faint);
    font-size: var(--font-ui-smaller);
    font-variant-numeric: tabular-nums;
  }

  .vicher-icon-action.clickable-icon.vicher-reply-rate {
    transition:
      color 150ms ease,
      background-color 150ms ease,
      transform 100ms ease;
  }

  .vicher-reply-rate.is-up {
    --vicher-rating-color: var(--color-green);
  }

  .vicher-reply-rate.is-down {
    --vicher-rating-color: var(--color-red);
  }

  .vicher-icon-action.clickable-icon.vicher-reply-rate:active {
    transform: scale(0.88);
  }

  .vicher-icon-action.clickable-icon.vicher-reply-rate.is-active {
    color: var(--vicher-rating-color);
    background-color: color-mix(in srgb, var(--vicher-rating-color) 14%, transparent);
  }

  .vicher-reply-rate.is-active :global(.svg-icon) {
    fill: currentColor;
  }

  @media (prefers-reduced-motion: reduce) {
    .vicher-icon-action.clickable-icon.vicher-reply-rate {
      transition: none;
    }

    .vicher-icon-action.clickable-icon.vicher-reply-rate:active {
      transform: none;
    }
  }
</style>
