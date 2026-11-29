<script lang="ts">
  import { cubicOut, sineOut } from 'svelte/easing';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import type { AgentId, BackgroundTask, NoticeEvent } from '@/agents/types';
  import { agentIcon } from '@/chat/view/agentIcons';
  import Card from '@/chat/view/Card.svelte';
  import { ms } from '@/shared/view/motion';
  import { formatElapsed } from '@/chat/view/formatElapsed';
  import { icon, setIcon } from '@/shared/view/icon';

  interface Props {
    agent: () => AgentId;
    stop: (id: string) => Promise<void>;
  }

  const { agent, stop }: Props = $props();

  const CHECK_SHOWN_MS = 600;
  const RESULT_UNHOVERED_MS = 4000;
  const STOP_ERROR_MS = 3000;

  type Phase =
    | { kind: 'running'; stop: 'idle' | 'pending' | 'failed' }
    | { kind: 'ended'; took: number }
    | { kind: 'result'; status: NoticeEvent['status']; took?: number; msLeft: number; countdown?: { timer: number; from: number } };

  interface Line {
    key: number;
    taskId: string;
    description: string;
    since: number;
    phase: Phase;
    crossfadeIn: boolean;
    exit: 'fold' | 'crossfade' | 'none';
  }

  const lines = new SvelteMap<number, Line>();
  const timers = new SvelteSet<number>();
  let keys = 0;
  let visible = $state(false);
  let expanded = $state(false);
  let hovered = false;
  let now = $state(Date.now());

  const rows = $derived([...lines.values()].sort(resultsLastInArrivalOrder));
  const runningSlot = $derived(rows.find((line) => line.phase.kind !== 'result'));
  const visibleWhenCollapsed = $derived(new Set(rows.filter((line) => line.phase.kind === 'result' || line === runningSlot)));
  const others = $derived(rows.filter((line) => !visibleWhenCollapsed.has(line)));
  const open = $derived(expanded && others.length > 0);

  $effect.pre(() => {
    if (!others.length) expanded = false;
  });

  export function set(tasks: readonly BackgroundTask[]): void {
    now = Date.now();
    const live = new Set(tasks.map(({ id }) => id));
    for (const line of lines.values()) if (!live.has(line.taskId) && line.phase.kind === 'running') finish(line);
    for (const task of tasks) {
      const line = latestRow(task.id);
      if (line?.phase.kind === 'running') continue;
      if (line?.phase.kind === 'ended') {
        line.exit = 'none';
        lines.delete(line.key);
      }
      add(task, now, { kind: 'running', stop: 'idle' });
    }
    if (tasks.length) visible = true;
  }

  export function notice({ task, description, status }: NoticeEvent): void {
    now = Date.now();
    const before = visibleWhenCollapsed;
    const latest = latestRow(task);
    const ran = latest?.phase.kind === 'result' ? undefined : latest;
    if (ran) lines.delete(ran.key);
    const took = ran?.phase.kind === 'ended' ? ran.phase.took : ran ? seconds(ran) : undefined;
    const line = add({ id: task, description }, ran?.since ?? now, { kind: 'result', status, took, msLeft: RESULT_UNHOVERED_MS });
    countDown(line);
    if (ran) crossfadeRunningSlot(ran, before);
    visible = true;
  }

  function add(task: BackgroundTask, since: number, phase: Phase): Line {
    keys += 1;
    const line: Line = $state({ key: keys, taskId: task.id, description: task.description, since, phase, crossfadeIn: false, exit: 'fold' });
    lines.set(line.key, line);
    return line;
  }

  function latestRow(taskId: string): Line | undefined {
    return [...lines.values()].findLast((line) => line.taskId === taskId);
  }

  function resultsLastInArrivalOrder(a: Line, b: Line): number {
    return Number(a.phase.kind === 'result') - Number(b.phase.kind === 'result') || a.key - b.key;
  }

  function finish(line: Line): void {
    line.phase = { kind: 'ended', took: seconds(line) };
    later(CHECK_SHOWN_MS, () => {
      if (!lines.has(line.key)) return;
      const before = visibleWhenCollapsed;
      lines.delete(line.key);
      crossfadeRunningSlot(line, before);
      if (!lines.size) close();
    });
  }

  /** Takes a row already out of `lines`. */
  function crossfadeRunningSlot(ran: Line, before: Set<Line>): void {
    if (!expanded && runningSlot && !before.has(runningSlot) && before.has(ran)) {
      runningSlot.crossfadeIn = true;
      ran.exit = 'crossfade';
    }
  }

  function close(): void {
    visible = false;
    expanded = false;
  }

  function stopTask(line: Line): void {
    const { phase } = line;
    if (phase.kind !== 'running' || phase.stop === 'pending' || !lines.has(line.key)) return;
    phase.stop = 'pending';
    stop(line.taskId).catch(() => {
      phase.stop = 'failed';
      later(STOP_ERROR_MS, () => {
        if (phase.stop === 'failed') phase.stop = 'idle';
      });
    });
  }

  function dismiss(line: Line): void {
    if (line.phase.kind !== 'result' || !lines.delete(line.key)) return;
    if (!lines.size) close();
  }

  function countDown(line: Line): void {
    const { phase } = line;
    if (hovered || phase.kind !== 'result' || phase.countdown) return;
    phase.countdown = { timer: later(phase.msLeft, () => dismiss(line)), from: Date.now() };
  }

  function hover(on: boolean): void {
    hovered = on;
    for (const line of lines.values()) {
      const { phase } = line;
      if (!on) countDown(line);
      else if (phase.kind === 'result' && phase.countdown) {
        window.clearTimeout(phase.countdown.timer);
        timers.delete(phase.countdown.timer);
        phase.msLeft -= Date.now() - phase.countdown.from;
        phase.countdown = undefined;
      }
    }
  }

  function seconds(line: Line): number {
    return Math.floor((now - line.since) / 1000);
  }

  function timeText(line: Line): string {
    const { phase } = line;
    if (phase.kind === 'running') return formatElapsed(seconds(line));
    const took = phase.took === undefined ? '' : formatElapsed(phase.took);
    return phase.kind === 'result' && phase.status === 'completed' ? (took ? `Done in ${took}` : 'Done') : took;
  }

  function note({ phase }: Line): string {
    if (phase.kind === 'result' && phase.status === 'stopped') return 'Stopped';
    return phase.kind === 'running' && phase.stop === 'failed' ? 'Could not stop' : '';
  }

  function markIcon({ phase }: Line): string | undefined {
    if (phase.kind === 'ended') return 'circle-check';
    if (phase.kind === 'result') return phase.status === 'completed' ? 'circle-check' : phase.status === 'failed' ? 'circle-alert' : 'circle-stop';
    return undefined;
  }

  function later(ms: number, run: () => void): number {
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      run();
    }, ms);
    timers.add(timer);
    return timer;
  }

  $effect(() => {
    if (!visible) return;
    const ticker = window.setInterval(() => (now = Date.now()), 1000);
    return () => window.clearInterval(ticker);
  });

  $effect(() => () => {
    for (const timer of timers) window.clearTimeout(timer);
  });

  const mark = (name: string) => (el: HTMLElement) => {
    setIcon(el, name);
    if (name === 'circle-check') for (const shape of el.querySelectorAll('svg > *')) shape.setAttribute('pathLength', '1');
  };

  function slot(node: HTMLElement, line: Line, { direction }: { direction: 'in' | 'out' | 'both' }) {
    if (node.classList.contains('is-folded') || (direction === 'out' && line.exit === 'none')) return { duration: 0 };
    if (direction === 'out' && line.exit === 'crossfade') {
      node.classList.add('is-replaced');
      node.style.setProperty('top', `${node.offsetTop}px`);
      return { duration: ms(160), easing: sineOut, css: (t: number) => `opacity: ${t}` };
    }
    return { delay: direction === 'out' ? ms(140) : 0, duration: ms(220), easing: cubicOut, css: (t: number) => `grid-template-rows: ${t}fr` };
  }

  function content(node: HTMLElement, line: Line, { direction }: { direction: 'in' | 'out' | 'both' }) {
    const row = node.parentElement!;
    if (row.classList.contains('is-folded') || (direction === 'out' && line.exit !== 'fold')) return { duration: 0 };
    if (direction === 'out') {
      return { duration: ms(220), easing: cubicOut, css: (t: number) => `opacity: ${t}; transform: scale(${0.94 + 0.06 * t})` };
    }
    const rise = line.phase.kind === 'result' ? 6 : -6;
    return { delay: ms(40), duration: ms(220), easing: cubicOut, css: (t: number, u: number) => `opacity: ${t}; transform: translateY(${rise * u}px)` };
  }

  function clickCard(event: MouseEvent): void {
    if (!open && others.length && !(event.target as HTMLElement).closest('button')) expanded = true;
  }
</script>

<Card
  open={visible}
  class={['vicher-task-row', { 'is-expanded': open, 'is-more': others.length > 0 }]}
  onpointerenter={() => hover(true)}
  onpointerleave={() => hover(false)}
  onclick={clickCard}
>
    <div class="vicher-task-list">
      {#each rows as line (line.key)}
        {@const folded = !open && !visibleWhenCollapsed.has(line)}
        {@const phase = line.phase}
        {@const stopping = phase.kind === 'running' && phase.stop === 'pending'}
        {@const markName = markIcon(line)}
        <div
          class={['vicher-task', {
            'is-folded': folded,
            'is-top': line === runningSlot,
            'is-result': phase.kind === 'result',
            'is-instant': line.crossfadeIn,
            'is-running': phase.kind === 'running',
            'is-done': phase.kind !== 'running',
            'is-stopping': stopping,
          }]}
          data-status={phase.kind === 'result' ? phase.status : undefined}
          inert={folded}
          in:slot={line}
          out:slot={line}
          onoutroend={() => { if (runningSlot) runningSlot.crossfadeIn = false; }}
        >
          <div class="vicher-task-inner" in:content={line} out:content={line}>
            {#if markName}
              <span class={['vicher-task-mark', { 'is-drawing': markName === 'circle-check' }]} {@attach mark(markName)}></span>
            {:else}
              <span class="vicher-task-mark"><svg {@attach agentIcon(agent())}></svg></span>
            {/if}
            <div class="vicher-task-main">
              <div class="vicher-task-head">
                <span class="vicher-task-description" title={line.description}>{line.description}</span>
                <span class="vicher-task-time">
                  {#if stopping}
                    <span>Stopping</span><span class="vicher-task-spinner" {@attach icon('loader-circle')}></span>
                  {:else}
                    {timeText(line)}
                  {/if}
                </span>
                {#if note(line)}
                  <span class={['vicher-task-note', { 'is-pill': phase.kind === 'result' }]}>{note(line)}</span>
                {/if}
              </div>
            </div>
            <button
              class="vicher-icon-action clickable-icon vicher-task-stop"
              aria-label={`Stop ${line.description}`}
              disabled={stopping}
              onclick={() => stopTask(line)}
              {@attach icon('circle-stop')}
            ></button>
            <button
              class="vicher-icon-action clickable-icon vicher-task-dismiss"
              aria-label={`Dismiss ${line.description}`}
              onclick={() => dismiss(line)}
              {@attach icon('x')}
            ></button>
          </div>
        </div>
      {/each}
    </div>
    <div class="vicher-task-controls">
      <span class="vicher-task-more" title={others.map((line) => line.description).join('\n')}>
        {!open && others.length ? `+\u2009${others.length} ${others.length === 1 ? 'other' : 'others'}` : ''}
      </span>
      <button
        class="vicher-icon-action clickable-icon vicher-task-toggle"
        aria-label={open ? 'Show fewer tasks' : 'Show all tasks'}
        aria-expanded={open}
        hidden={!others.length}
        onclick={() => (expanded = !open)}
        {@attach icon('chevron-down')}
      ></button>
    </div>
</Card>

<style>
  :global(.vicher-task-row) {
    position: relative;
    grid-row: 2;
    /* Clears the floating chat tabs, as the approval card does; with the card below it, the card clears them. */
    margin-bottom: 38px;
    color: var(--text-muted);
    --vicher-task-duration: 280ms;
    --vicher-task-controls-width: 100px;
    --vicher-task-line: 32px;
    --vicher-task-pad: 4px;
  }

  :global(.vicher-task-row:has(+ .vicher-approval-card)) {
    margin-bottom: 6px;
  }

  :global(.vicher-task-row.is-more:not(.is-expanded)) {
    cursor: pointer;
  }

  .vicher-task-list {
    position: relative;
    padding: var(--vicher-task-pad) 0;
    max-height: calc(8 * var(--vicher-task-line) + 2 * var(--vicher-task-pad));
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: var(--scrollbar-thumb-bg) transparent;
  }

  .vicher-task {
    display: grid;
    grid-template-rows: 1fr;
    transition: grid-template-rows 220ms var(--vicher-ease-emphasized);
  }

  .vicher-task.is-folded {
    grid-template-rows: 0fr;
  }

  .vicher-task-inner {
    position: relative;
    display: flex;
    gap: var(--size-2-3);
    min-height: 0;
    padding: 0 var(--size-4-4) 0 var(--size-4-3);
    overflow: hidden;
    transition:
      opacity 160ms ease-out 70ms,
      transform 220ms var(--vicher-ease-emphasized) 40ms;
  }

  .vicher-task.is-folded .vicher-task-inner {
    opacity: 0;
    transform: translateY(-6px);
    transition:
      opacity 100ms ease-out,
      transform 220ms var(--vicher-ease-emphasized);
  }

  .vicher-task.is-instant {
    transition: none;
  }

  .vicher-task.is-instant .vicher-task-inner {
    transform: none;
    transition: opacity 160ms ease-out;
  }

  .vicher-task:global(.is-replaced) {
    position: absolute;
    right: 0;
    left: 0;
    pointer-events: none;
  }

  .vicher-task-mark {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: var(--vicher-task-line);
  }

  .vicher-task-mark :global(:is(.svg-icon, .vicher-agent-icon)) {
    width: 14px;
    height: 14px;
  }

  .vicher-task.is-done .vicher-task-mark {
    color: var(--color-green);
  }

  .vicher-task[data-status='failed'] .vicher-task-mark {
    color: var(--text-error);
  }

  .vicher-task[data-status='stopped'] .vicher-task-mark {
    color: var(--text-muted);
  }

  .vicher-task-mark.is-drawing :global(svg > *) {
    stroke-dasharray: 1;
    stroke-dashoffset: 1;
    animation: vicher-task-draw 420ms var(--vicher-ease-in-out) forwards;
  }

  .vicher-task-mark.is-drawing :global(svg > :last-child) {
    animation-duration: 260ms;
    animation-delay: 320ms;
  }

  @keyframes vicher-task-draw {
    to { stroke-dashoffset: 0; }
  }

  .vicher-task-main {
    flex: 1;
    min-width: 0;
  }

  .vicher-task-head {
    display: flex;
    align-items: center;
    gap: var(--size-4-2);
    height: var(--vicher-task-line);
    min-width: 0;
    padding-right: calc(var(--vicher-task-controls-width) + 20px);
  }

  .vicher-task-description {
    min-width: 0;
    overflow: hidden;
    color: var(--text-normal);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .vicher-task.is-done:not(.is-result) .vicher-task-description {
    color: var(--text-faint);
    transition: color 200ms ease;
  }

  .vicher-task-time {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: var(--size-2-2);
    color: var(--text-faint);
    font-variant-numeric: tabular-nums;
  }

  .vicher-task-time :global(.svg-icon) {
    width: 12px;
    height: 12px;
  }

  .vicher-task-spinner {
    display: flex;
    animation: vicher-spin 900ms linear infinite;
  }

  .vicher-task-note {
    flex-shrink: 0;
    color: var(--text-error);
  }

  .vicher-task-note.is-pill {
    padding: 1px var(--size-4-2);
    border-radius: 999px;
    background: var(--background-modifier-hover);
    color: var(--text-muted);
    font-size: var(--font-ui-smaller);
  }

  .vicher-task :is(.vicher-task-stop, .vicher-task-dismiss).clickable-icon {
    position: absolute;
    top: calc((var(--vicher-task-line) - 24px) / 2);
    right: var(--size-4-2);
    height: 24px;
    padding: 0 var(--size-2-1);
    border-radius: var(--radius-s);
    background: transparent;
    color: var(--text-muted);
    opacity: 0;
    transition:
      opacity 180ms ease-out,
      color 150ms ease,
      background-color 150ms ease;
  }

  .vicher-task :is(.vicher-task-stop, .vicher-task-dismiss).clickable-icon:hover {
    background: var(--background-modifier-hover);
    color: var(--text-normal);
  }

  .vicher-task-inner:is(:hover, :focus-within) :is(.vicher-task-stop, .vicher-task-dismiss) {
    opacity: 1;
  }

  .vicher-task:is(.is-stopping, .is-done) .vicher-task-stop,
  .vicher-task:not(.is-result) .vicher-task-dismiss {
    display: none;
  }

  :global(.vicher-task-row.is-more) .vicher-task.is-top .vicher-task-stop.clickable-icon {
    right: calc(var(--size-4-2) + var(--vicher-task-controls-width));
  }

  :global(.vicher-task-row.is-expanded) .vicher-task.is-top .vicher-task-stop.clickable-icon {
    right: calc(var(--size-4-2) + 28px);
  }

  :global(.vicher-task-row.is-expanded) .vicher-task-inner:hover {
    background: var(--background-modifier-hover);
  }

  .vicher-task-controls {
    position: absolute;
    top: var(--vicher-task-pad);
    right: var(--size-4-2);
    display: flex;
    align-items: center;
    gap: 2px;
    height: var(--vicher-task-line);
  }

  .vicher-task-more {
    padding-right: var(--size-2-1);
    color: var(--text-faint);
    font-variant-numeric: tabular-nums;
  }

  .vicher-task-controls .clickable-icon {
    padding: var(--size-2-1);
    color: var(--text-faint);
    transition:
      color 150ms ease,
      background-color 150ms ease;
  }

  .vicher-task-controls .clickable-icon:hover {
    color: var(--text-normal);
  }

  .vicher-task-controls .clickable-icon[hidden] {
    display: none;
  }

  .vicher-task-toggle :global(.svg-icon) {
    transition: transform var(--vicher-task-duration) var(--vicher-ease-out);
  }

  :global(.vicher-task-row.is-expanded) .vicher-task-toggle :global(.svg-icon) {
    transform: rotate(180deg);
  }

  .vicher-task.is-running:not(.is-folded) .vicher-task-description {
    background: linear-gradient(90deg, var(--text-muted) 40%, color-mix(in srgb, var(--text-muted) 45%, white) 50%, var(--text-muted) 60%) 0 0 / 250% 100%;
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    animation: vicher-shimmer 1.6s linear infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .vicher-task-spinner,
    .vicher-task-mark.is-drawing :global(svg > *) {
      animation-duration: 1ms;
      animation-delay: 0ms;
    }

    .vicher-task,
    .vicher-task-toggle :global(.svg-icon) {
      transition: none;
    }
  }
</style>
