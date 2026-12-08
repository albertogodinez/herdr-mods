import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Render the actual mods against a small host snapshot, recording visible text and actions.
function render(mod, tab, pane, labels) {
  const text = [], handlers = new Map(), commands = [];
  const element = () => {
    let id;
    const proxy = new Proxy({}, { get: (_, key) => (...args) => {
      if (key === 'id') id = args[0];
      if (key === 'child' && typeof args[0] === 'string') text.push(args[0]);
      if (key === 'when' && args[0]) args[1](proxy);
      if (key === 'on_mouse_down' || key === 'on_click') handlers.set(`${id}:${key}`, args.at(-1));
      return proxy;
    }});
    return proxy;
  };
  let source = readFileSync(new URL(`../mods/${mod}/main.js`, import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replace(/export default class/, 'class').replace(/export function/g, 'function');
  // Load the shared naming rule when present.
  let helper = '';
  try { helper = readFileSync(new URL('../mods/my-tabs/tab-name.js', import.meta.url), 'utf8').replace(/export /g, ''); } catch {}
  const agent = { ...pane, address: pane.terminal, space: 's1', space_name: 'Project', status: 'idle', seq: 1 };
  const context = {
    View: class {}, div: element, svg: element, image: element, h_flex: element, v_flex: element,
    agents: () => [agent], panes: () => [pane], terminals: () => [{ address: pane.terminal, labels }],
    spaces: () => [{ id: 's1', active: true, tabs: [tab] }], focused: () => ({}),
    props: () => ({}), shared: () => null, setShared() {}, setAgentOrder() {},
    theme: () => ({}), layout: () => null, window: () => ({}), settings: () => ({ zoom: 1 }),
    run: (...args) => commands.push(args), localStorage: { setItem() {}, removeItem() {} },
  };
  const cls = mod === 'my-tabs' ? 'Tabs' : 'Agents';
  vm.runInNewContext(`${helper}\n${source}\n globalThis.instance = new ${cls}();`, context);
  Object.assign(context.instance, { panels: {}, pendingPins: [], migratingPins: new Set(), changed: {}, folded: new Set() });
  context.instance.render();
  return { text, handlers, commands };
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
