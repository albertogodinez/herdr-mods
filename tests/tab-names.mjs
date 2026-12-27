import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Render the actual mods against a small host snapshot, recording visible text and actions.
function render(mod, tab, pane, labels, host = {}) {
  const text = [], handlers = new Map(), commands = [], overlays = [];
  const element = () => {
    let id;
    const proxy = new Proxy({}, { get: (_, key) => (...args) => {
      if (key === 'id') id = args[0];
      if (key === 'child' && typeof args[0] === 'string') text.push(args[0]);
      if (key === 'when' && args[0]) args[1](proxy);
      if (key.startsWith('on_')) handlers.set(`${id}:${key}`, args.at(-1));
      return proxy;
    }});
    return proxy;
  };
  let source = readFileSync(new URL(`../mods/${mod}/main.js`, import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/export default class/, 'class').replace(/export function/g, 'function');
  // Load the shared naming rule when present.
  const helpers = ['tab-name.js', 'tab-dock.js'].map(file =>
    readFileSync(new URL(`../mods/my-tabs/${file}`, import.meta.url), 'utf8').replace(/^export /gm, ''),
  ).join('\n');
  const agent = { ...pane, address: pane.terminal, space: 's1', space_name: 'Project', status: 'idle', seq: 1 };
  const context = {
    View: class {}, div: element, svg: element, image: element, h_flex: element, v_flex: element,
    agents: () => [agent], panes: () => [pane], terminals: () => [{ address: pane.terminal, labels }],
    spaces: () => [{ id: 's1', active: true, tabs: [tab] }], focused: () => ({}),
    props: () => ({}), shared: () => null, setShared() {}, setAgentOrder() {},
    theme: () => ({}), layout: () => null, window: () => ({}), settings: () => ({ zoom: 1 }),
    run: (...args) => commands.push(args), localStorage: { setItem() {}, removeItem() {} },
    openOverlay: (spec) => { overlays.push(['open', spec]); return 'preview'; },
    closeOverlay: (id) => overlays.push(['close', id]),
    ...host,
  };
  const cls = mod === 'my-tabs' ? 'Tabs' : 'Agents';
  vm.runInNewContext(`${helpers}\n${source}\n globalThis.instance = new ${cls}();`, context);
  Object.assign(context.instance, { panels: {}, pendingPins: [], migratingPins: new Set(), changed: {}, folded: new Set() });
  context.instance.render();
  return { text, handlers, commands, overlays };
}
assert.equal(readFileSync(new URL('../mods/my-tabs/tab-name.js', import.meta.url), 'utf8'), readFileSync(new URL('../mods/my-agents/tab-name.js', import.meta.url), 'utf8'), 'Mod-local naming helpers must stay identical');
const pane = { id: 'p1', pane: 'p1', tab: 'tb1', terminal: 't1', title: '✦ Fix login', program: { agent: true, name: 'Claude', key: 'claude' } };
for (const [tab, labels, expected] of [
  [{ id: 'tb1', name: 'Manual name', named: true }, { 'agent.what': 'Old task' }, 'Manual name'],
  [{ id: 'tb1', name: 'tb1', named: false }, { 'agent.what': 'Updated task' }, 'Updated task'],
  [{ id: 'tb1', name: 'tb1', named: false }, {}, 'Fix login'],
  [{ id: 'tb1', name: 'Claude', named: true }, {}, 'Claude'],
]) {
  for (const mod of ['my-tabs', 'my-agents']) {
    assert.ok(render(mod, tab, pane, labels).text.includes(expected), `${mod} should show ${expected}`);
  }
}
// Agent topic titles: slash commands are kept, Codex's " | <branch>" is dropped, paths still fall back.
const unnamed = { id: 'tb1', name: 'tb1', named: false };
for (const [title, expected] of [
  ['✳ /daily-recap and /weekly-recap commands', '/daily-recap and /weekly-recap commands'],
  ['Implement PROJ-1 | feat-branch', 'Implement PROJ-1'],
  ['~/Documents/repos/x', 'Claude'],
  ['/Users/me/repo', 'Claude'],
  ['Claude Code', 'Claude Code'],
]) {
  for (const mod of ['my-tabs', 'my-agents']) {
    const p = { ...pane, title, program: { agent: true, name: 'Claude', key: 'claude' } };
    const shown = render(mod, unnamed, p, {}).text;
    assert.ok(shown.includes(expected), `${mod}: "${title}" should show ${expected}, got ${JSON.stringify(shown)}`);
  }
}
console.log('Tab and sidebar names match for manual names, live labels, and title fallbacks.');

const renamed = { id: 'tb1', name: 'Rename from sidebar', named: true };
const sidebar = render('my-agents', renamed, pane, {});
sidebar.handlers.get('ag-t1:on_mouse_down')({ click_count: 2 }, { stop_propagation() {} });
assert.equal(JSON.stringify(sidebar.commands.at(-1)), JSON.stringify(['tab.rename', { id: 'tb1' }]));

const source = { id: 'tb1', name: 'Running agent', named: true };
const destination = { id: 'tb2', name: 'Current tab', named: true, active: true };
const layout = JSON.parse(readFileSync(new URL('../layouts/my-main.json', import.meta.url), 'utf8'));
const bounds = { x: 268, y: 0, width: 932, height: 42 };
const size = { width: 1200, height: 800 };
const cx = { notify() {}, stop_propagation() {} };
const press = { click_count: 1, position: { x: 300, y: 20 } };
const host = {
  spaces: () => [{ id: 's1', active: true, tabs: [source, destination] }],
  layout: () => layout,
  window: Object.assign(() => ({}), { viewport_size: () => size }),
};

function gesture(position, overrides = {}, pressedButton = 'left') {
  const { handlers, commands, overlays } = render('my-tabs', source, pane, {}, { ...host, ...overrides });
  handlers.get('tab-tb1:on_mouse_down')(press, cx);
  if (position !== press.position) handlers.get('my-tabs-bar:on_window_mouse_move')({ pressed_button: pressedButton, position, bounds }, cx);
  handlers.get('my-tabs-bar:on_window_mouse_up')({ position, bounds }, cx);
  return { commands, overlays };
}

const find = (node, id) => node.id === id ? node : node.children?.map(child => find(child, id)).find(Boolean);
for (const [edge, x, y] of [['left', 290, 420], ['right', 1180, 420], ['top', 720, 66], ['bottom', 720, 750]]) {
  const { commands, overlays } = gesture({ x, y });
  assert.deepEqual(overlays.map(event => event[0]), ['open', 'close']);
  const spec = overlays[0][1];
  assert.equal(spec.props.dockPreview, true);
  assert.equal(spec.frame, 'none');
  assert.equal(spec.kind, 'window');
  assert.equal(spec.at.x, edge === 'right' ? 738 : 276);
  assert.equal(spec.at.y, edge === 'bottom' ? 411 : 50);
  assert.equal(spec.width, ['left', 'right'].includes(edge) ? 454 : 916);
  assert.equal(spec.height, ['top', 'bottom'].includes(edge) ? 353 : 714);
  assert.deepEqual(commands.map(command => command[0]), ['layout.set']);
  const docked = commands[0][1].layout;
  const split = find(docked, 'my-tabs-dock-split');
  assert.equal(split.type, ['left', 'right'].includes(edge) ? 'row' : 'column');
  assert.equal(split.children[0].id, ['left', 'top'].includes(edge) ? 'my-tabs-dock' : 'main');
  assert.equal(find(docked, 'my-tabs-dock-terminal').content.terminal, pane.terminal);
  assert.equal(find(docked, 'panel').hidden, true);

  const header = render('my-tabs', source, pane, {}, {
    ...host, layout: () => docked, props: () => ({ dockHeader: true, space: 's1', tab: source.id }),
  });
  assert.ok(header.text.includes(source.name));
  header.handlers.get('undock-tab:on_click')();
  assert.equal(JSON.stringify(header.commands.at(-1)), JSON.stringify(['layout.set', { layout }]));
}
assert.equal(JSON.stringify(gesture(press.position).commands), JSON.stringify([['tab.select', { id: source.id }]]));
assert.equal(gesture({ x: 720, y: 420 }).commands.length, 0, 'Center drops cancel');
assert.equal(gesture({ x: 30, y: 420 }).commands.length, 0, 'Sidebar drops cancel');
assert.equal(gesture({ x: 290, y: 420 }, {}, 'right').commands.length, 0, 'A lost left-button release cancels');
assert.equal(gesture({ x: 290, y: 420 }, { panes: () => [pane, { ...pane, pane: 'p2', terminal: 't2' }] }).overlays.length, 0, 'A split source is ineligible');
const activeDrop = gesture({ x: 290, y: 420 }, {
  spaces: () => [{ id: 's1', active: true, tabs: [{ ...source, active: true }, { ...destination, active: false }] }],
}).commands;
assert.deepEqual(activeDrop.map(command => command[0]), ['tab.select', 'layout.set']);
assert.equal(activeDrop[0][1].id, destination.id);
console.log('Tab dragging docks to all four edges and undocks without replacing the running terminal.');

const { handlers, commands, overlays } = render('my-tabs', source, pane, {}, host);
handlers.get('tab-tb1:on_mouse_down')(press, cx);
const move = handlers.get('my-tabs-bar:on_window_mouse_move');
move({ position: { x: 290, y: 420 }, bounds, pressed_button: 'left' }, cx);
move({ position: { x: 295, y: 410 }, bounds, pressed_button: 'left' }, cx);
assert.deepEqual(overlays.map(event => event[0]), ['open'], 'Moving within an edge keeps the existing preview');
move({ position: { x: 720, y: 420 }, bounds, pressed_button: 'left' }, cx);
assert.deepEqual(overlays.map(event => event[0]), ['open', 'close'], 'Returning to the center clears the preview');
move({ position: { x: 1180, y: 410 }, bounds, pressed_button: 'left' }, cx);
move({ position: { x: 1180, y: 410 }, bounds }, cx);
assert.deepEqual(overlays.map(event => event[0]), ['open', 'close', 'open', 'close'], 'Losing the left button clears the preview');
assert.equal(commands.length, 0, 'Showing a preview does not change the layout');
