import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { setup, teardown } from '../../bench/figure/benchVault';
import { evalJson } from '../../bench/figure/obsidianCli';

let vault: string;

const inPage = <T>(body: string): Promise<T> => evalJson<T>(vault, `(async () => { const ui = window.__ui; ${body} })()`);
const at = async <T>(width: number, body: string): Promise<T> => {
  await inPage(`await ui.size(${width}); return null;`);
  return inPage<T>(body);
};

// Too many steps to list, so the figure takes the full player instead of a Play button under a list.
const FIGURE = `export default function () {
  const steps = Array.from({ length: 12 }, (_, i) => ({ text: 'Step ' + i }));
  return <Figure steps={steps} caption={(step) => step.text} render={() => <Text>A figure with a player</Text>} />;
}`;

const CARDS = `export default function () {
  const card = (id, title, a, b) => <Panel id={id} title={title}><Column gap="sm"><Node label={a} sub="private" state="dim" /><Node label={b} sub="shared key" group="the same key" /></Column></Panel>;
  const steps = [1, 2, 3, 4].map((n) => ({ text: 'Alice computes the key, and Bob computes the same key, in step ' + n + ' of the exchange.' }));
  return <Figure steps={steps} caption={(step) => step.text} render={() => <Row gap="lg">{card('a', 'Alice', 'a = 5', 'K = 16')}{card('e', 'Public channel (Eve)', 'p = 29, g = 2', 'A = 3, B = 7')}{card('b', 'Bob', 'b = 12', 'K = 16')}</Row>} />;
}`;

const MARKS = `export default function () {
  return <Figure steps={[0]} render={() => <Column>
    <Table id="t" columns={['a', 'b']} rows={[[1, 2], [3, 4]]} rowIds={['r0', 'r1']} groups={{ r0: 'a row', 'r1.1': 'a cell' }} states={{ 'r0.0': 'done', r1: 'active' }} />
    <Node id="n" label="n" group="a row" state="active" />
    <Graph id="g" nodes={[{ id: 'x' }, { id: 'y' }]} edges={[{ id: 'e', from: 'x', to: 'y', label: 'e' }]} groups={{ e: 'a row' }} states={{ e: 'active' }} />
  </Column>} />;
}`;

const POINTERS = `export default function () {
  const items = [3, 1, 4, 1, 5, 9, 2, 6].map((v, i) => ({ id: 'i' + i, label: v }));
  const long = Array.from({ length: 64 }, (_, i) => ({ id: 'j' + i, label: i }));
  return <Column>
    <Plot id="p" x={[0, 10]} y={[-2, 2]}><Fn id="f" f={(x) => Math.sin(x)} /></Plot>
    <Seq id="s" index items={items} /><Pointer to="i0" name="left" /><Pointer to="i1" name="right" /><Pointer to="i2" name="middle" />
    <Seq id="l" items={long} /><Pointer to="j0" name="a long name" />
  </Column>;
}`;

const OPEN = `(async () => {
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const leaf = app.workspace.openPopoutLeaf({ size: { width: 520, height: 760 } });
  await leaf.setViewState({ type: 'vicher-chat', active: true });
  for (let i = 0; i < 40 && !leaf.view.selected; i++) await wait(100);
  const view = leaf.view, root = view.contentEl, doc = root.ownerDocument, win = doc.defaultView, ew = win.electronWindow;
  // A window the OS is not drawing gets no frames, and a menu fading out then never leaves.
  ew.setAlwaysOnTop(true, 'screen-saver');
  ew.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  ew.show();
  const panel = () => root.querySelector('.vicher-chat-panel:not([hidden])');
  const size = async (width) => { ew.setSize(width, 760); await wait(500); };
  const key = (name) => doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  const press = () => doc.body.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true }));
  const step = (quote, comment) => ({ type: 'highlight', step: { path: 'note.md', quote, comment } });
  view.panes.get(view.selected).replayReply({ at: Date.now(), parts: [
    { type: 'text', text: 'Figure.\\n\\n\`\`\`figure\\n' + ${JSON.stringify(FIGURE)} + '\\n\`\`\`\\n\\n\`\`\`figure\\n' + ${JSON.stringify(CARDS)} + '\\n\`\`\`\\n\\n\`\`\`figure\\n' + ${JSON.stringify(MARKS)} + '\\n\`\`\`\\n\\n\`\`\`figure\\n' + ${JSON.stringify(POINTERS)} + '\\n\`\`\`\\n' },
    step('A quote', 'A comment long enough that it has to wrap in a narrow pane, so it must not run past the card'),
    step('Second stop'),
  ] }, 0);
  await wait(300);
  panel().querySelector('.vicher-reply-figure').scrollIntoView();
  for (let i = 0; i < 80 && !panel().querySelector('.vicher-player'); i++) await wait(100);
  if (!panel().querySelector('.vicher-player')) throw new Error(panel().querySelector('.vicher-reply-figure').textContent);
  window.__ui = { doc, win, root, panel, size, key, press, wait };
  return doc !== document;
})()`;

before(async () => {
  vault = await setup();
  assert.equal(await evalJson<boolean>(vault, OPEN), true, 'the chat should be in a popout window');
});

after(() => teardown());

test('Claude Code opens in a vault with no other plugin to patch Node', async () => {
  await inPage(`await ui.wait(4000); return null;`);

  const notices = await inPage<string[]>(`return [...document.querySelectorAll('.notice'), ...ui.doc.querySelectorAll('.notice')].map((el) => el.textContent);`);
  const set = await inPage<string>(`try { require('events').setMaxListeners(50, new AbortController().signal); return 'ok'; } catch (error) { return error.message; }`);

  assert.deepEqual(notices.filter((text) => text.includes('Could not open the agent')), []);
  assert.equal(set, 'ok');
});

test('the permission picker drops its chevron and name in a narrow composer', async () => {
  const shown = `const picker = ui.panel().querySelector('.vicher-permission-picker');
    return [picker.querySelector('.vicher-picker-chevron'), picker.querySelector('.vicher-picker-label > span:last-child')].map((el) => ui.win.getComputedStyle(el).display);`;

  assert.deepEqual(await at<string[]>(280, shown), ['none', 'none']);

  const wide = await at<string[]>(520, shown);
  assert.ok(wide.every((display) => display !== 'none'), `wide: ${wide.join()}`);
});

test('a walkthrough comment wraps instead of running past its card', async () => {
  const fits = await at<{ over: number; lines: number }>(280, `const card = ui.panel().querySelector('.vicher-walkthrough');
    const comment = card.querySelector('.vicher-walk-comment');
    return { over: card.scrollWidth - card.clientWidth, lines: Math.round(comment.offsetHeight / parseFloat(ui.win.getComputedStyle(comment).lineHeight)) };`);

  assert.ok(fits.over <= 1, `overflows by ${fits.over}px`);
  assert.ok(fits.lines > 1, 'the comment should take several lines');
});

test('the player drops its scrubber when its count would not fit', async () => {
  const measure = `const player = ui.panel().querySelector('.vicher-player');
    const edge = (el) => el.getBoundingClientRect().right;
    return { scrubber: ui.win.getComputedStyle(player.querySelector('input')).display, past: edge(player.querySelector('output')) - edge(player) };`;

  const narrow = await at<{ scrubber: string; past: number }>(280, measure);
  assert.equal(narrow.scrubber, 'none');
  assert.ok(narrow.past <= 0, `the count runs ${narrow.past}px past the player`);

  const wide = await at<{ scrubber: string; past: number }>(520, measure);
  assert.notEqual(wide.scrubber, 'none');
  assert.ok(wide.past <= 0, `the count runs ${wide.past}px past the player`);
});

test('a root Row of cards fills the pane and wraps once it cannot', async () => {
  const measure = `const row = ui.panel().querySelector('.vicher-figure-step.is-current > .vicher-figure-row');
    const step = row.parentElement.getBoundingClientRect();
    const boxes = [...row.children].map((el) => el.getBoundingClientRect());
    return { fill: boxes.at(-1).right - boxes[0].left, step: step.width, lines: new Set(boxes.map((box) => Math.round(box.top))).size, over: row.scrollWidth - row.clientWidth };`;

  const wide = await at<{ fill: number; step: number; lines: number }>(760, measure);
  assert.equal(wide.lines, 1);
  assert.ok(Math.abs(wide.fill - wide.step) < 2, `cards span ${wide.fill} of ${wide.step}`);

  const narrow = await at<{ lines: number; over: number }>(320, measure);
  assert.ok(narrow.lines > 1, 'cards should wrap in a narrow pane');
  assert.ok(narrow.over <= 0, `cards overflow by ${narrow.over}`);
});

test('a group and a state combine on cells, nodes and edges', async () => {
  const shown = await inPage<Record<string, string>>(`const figure = ui.panel().querySelectorAll('.vicher-figure')[2];
    for (let i = 0; i < 40 && !figure.querySelector('.vicher-network-edge'); i++) await ui.wait(100);
    const style = (selector) => ui.win.getComputedStyle(figure.querySelector(selector));
    const cell = (id) => style('[data-figure-id="' + id + '"]').backgroundColor;
    const node = style('.vicher-figure-node[data-figure-id="n"]');
    return { doneCell: cell('r0.0'), rowCell: cell('r0.1'), activeRowCell: cell('r1.0'), groupCell: cell('r1.1'), nodeFill: node.backgroundColor, nodeOutline: node.outlineStyle, edge: style('.vicher-network-edge[data-color]').strokeWidth };`);

  assert.equal(shown.doneCell, shown.rowCell, 'a cell state keeps its row group');
  assert.notEqual(shown.groupCell, shown.activeRowCell, 'a cell group shows in an active row');
  assert.equal(shown.nodeFill, shown.rowCell, 'an active node keeps its group fill');
  assert.equal(shown.nodeOutline, 'solid');
  assert.equal(shown.edge, '4.5px');
});

test('a figure in a popout redraws at the new width, and its pointers neither cover each other nor clip', async () => {
  const measure = `const figure = ui.panel().querySelectorAll('.vicher-figure')[3];
    figure.scrollIntoView();
    for (let i = 0; i < 40 && !figure.querySelector('.vicher-figure-pointer'); i++) await ui.wait(100);
    const box = (el) => el.getBoundingClientRect();
    const pointers = [...figure.querySelectorAll('.vicher-figure-pointer')].map(box);
    const seq = figure.querySelector('[data-figure-id="s"]');
    const overlaps = pointers.filter((a, i) => pointers.some((b, j) => j > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)).length;
    const scroller = box(figure.querySelector('.vicher-figure-scroll'));
    const lowest = Math.max(...pointers.slice(0, 3).map((p) => p.bottom));
    return { plot: box(figure.querySelector('.vicher-figure-plot')).width, pane: scroller.width, overlaps, clipped: scroller.left - pointers[3].left, spill: lowest - box(seq).bottom };`;

  const wide = await at<{ plot: number; pane: number; overlaps: number; clipped: number; spill: number }>(620, measure);
  const narrow = await at<typeof wide>(340, measure);

  assert.ok(wide.plot > narrow.plot, `the plot stayed ${narrow.plot} px wide`);
  assert.ok(narrow.plot <= narrow.pane, `the plot is ${narrow.plot} px in a ${narrow.pane} px pane`);
  for (const shown of [wide, narrow]) {
    assert.equal(shown.overlaps, 0);
    assert.ok(shown.clipped < 1, `a pointer clips by ${shown.clipped} px`);
    assert.ok(shown.spill <= 0, `pointers run ${shown.spill} px below their Seq`);
  }
});

test('a menu in a popout window opens on a click and closes on Escape or a press outside', async () => {
  const menus = `ui.panel().querySelectorAll('.vicher-picker-menu').length`;
  const open = `ui.panel().querySelector('.vicher-picker').click(); await ui.wait(350); return ${menus};`;

  await inPage(`await ui.size(520); return null;`);

  assert.equal(await inPage<number>(open), 1);
  assert.equal(await inPage<number>(`ui.key('Escape'); await ui.wait(350); return ${menus};`), 0);
  assert.equal(await inPage<number>(open), 1);
  assert.equal(await inPage<number>(`ui.press(); await ui.wait(350); return ${menus};`), 0);
});

test('a formula in a Mermaid label draws as maths', async () => {
  const shown = await inPage<{ maths: number; text: string }>(`const pane = app.workspace.getLeavesOfType('vicher-chat')[0].view;
    pane.panes.get(pane.selected).replayReply({ at: Date.now(), parts: [{ type: 'text', text: 'Diagram.\\n\\n\`\`\`mermaid\\nflowchart LR\\n  A["$$x^2$$"] --> B[plain]\\n\`\`\`\\n' }] }, 0);
    let diagram;
    for (let i = 0; i < 50 && !(diagram = [...ui.panel().querySelectorAll('.vicher-reply-mermaid')].at(-1))?.querySelector('.vicher-mermaid svg'); i++) await ui.wait(200);
    return { maths: diagram.querySelectorAll('.pele-math mjx-container').length, text: diagram.textContent };`);

  assert.equal(shown.maths, 1, shown.text);
  assert.ok(!shown.text.includes('$$'), shown.text);
});

test('a folder dragged from the file explorer can be dropped on the composer', async () => {
  const drop = await inPage<{ over: boolean; attached: string[] }>(`const folder = app.vault.getFolderByPath('dropped') ?? await app.vault.createFolder('dropped');
    const composer = ui.panel().querySelector('.vicher-composer');
    const event = (type) => new ui.win.DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: new ui.win.DataTransfer() });
    app.dragManager.draggable = { source: 'file-explorer', type: 'folder', file: folder, title: 'dropped' };
    const over = event('dragover');
    composer.dispatchEvent(over);
    composer.dispatchEvent(event('drop'));
    app.dragManager.draggable = null;
    await ui.wait(500);
    return { over: over.defaultPrevented, attached: [...ui.panel().querySelectorAll('.vicher-attachment-chip')].map((chip) => chip.textContent) };`);

  assert.equal(drop.over, true, 'the composer should accept the drag');
  assert.ok(drop.attached.some((text) => text.includes('dropped')), `attached: ${drop.attached.join()}`);
});

test('a chat tab shows its title under it, inside the window', async () => {
  const placed = await inPage<{ gap: number; left: number; right: number; width: number }>(`const pane = app.workspace.getLeavesOfType('vicher-chat')[0].view;
    await pane.openChat({ fresh: true });
    await ui.wait(500);
    const tab = ui.root.querySelector('.vicher-chat-tab:not([hidden])');
    tab.dispatchEvent(new ui.win.PointerEvent('pointerenter'));
    const title = tab.querySelector('.vicher-chat-tab-title').getBoundingClientRect();
    const anchor = tab.getBoundingClientRect();
    return { gap: title.top - anchor.bottom, left: title.left, right: title.right, width: ui.win.innerWidth };`);

  assert.ok(Math.abs(placed.gap - 4) < 1, `the title sits ${placed.gap}px below its tab`);
  assert.ok(placed.left >= 0 && placed.right <= placed.width, `the title spans ${placed.left} to ${placed.right} in a ${placed.width}px window`);
});
