import { tabName } from "./tab-name.js";
import { contains, dockTarget, DOCK_HEADER, DOCK_TERMINAL, find, layoutWithDock } from "./tab-dock.js";
import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, terminals, run, openOverlay, closeOverlay, theme, window, shared, setShared, layout, settings, nextCommand, props, checking } from "herdr";

// Where a panel menu opens: clear of the pointer, just under what was clicked (the bar or a
// button), like the terminal's menu. Event coordinates are window coordinates, as `at` is.
const menuAt = (e) => e.bounds ? { x: e.position.x + 2, y: e.bounds.y + e.bounds.height + 6 } : "pointer";

export default class Tabs extends View {
  init(_props, cx) {
    if (props()?.dockHeader || props()?.dockPreview) return;
    this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (checking()) return;
    // ctrl-tab / ctrl-shift-tab (keys.json) arrive here: open the switcher, or step it if open.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "switch-next" || c === "switch-prev") this.switcher(c === "switch-next" ? 1 : -1);
      }
    });
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  switcher(dir) {
    if (shared("tab-switcher.open")) {
      const n = (shared("tab-switcher.step")?.n ?? 0) + 1;
      setShared("tab-switcher.step", { n, dir });
      return;
    }
    const count = Math.min(5, spaces().reduce((n, s) => n + (s.tabs?.length ?? 0), 0));
    if (count < 2) return;
    // Centred in the window. viewport_size() is only readable while rendering, so render
    // records it (gpui's window, not herdr's window() imported above).
    const width = count * 234 - 10 + 24, height = 250, vp = this.viewport;
    // `at` is in window pixels; the popup's width/height are scaled by the app zoom.
    const z = settings().zoom || 1;
    const at = vp ? { x: Math.max(0, (vp.width - width * z) / 2), y: Math.max(0, (vp.height - height * z) / 2) } : "pointer";
    openOverlay({ mod: "tab-switcher", kind: "popup", frame: "none", at, width, height, props: { dir } });
  }

  // Recently used tabs across spaces, newest first, for the switcher.
  trackRecent() {
    const cur = spaces().find(s => s.active)?.tabs?.find(c => c.active)?.id;
    if (!cur || cur === this.lastTab) return;
    this.lastTab = cur;
    const mru = shared("tab-switcher.mru") ?? [];
    if (mru[0] !== cur) setShared("tab-switcher.mru", [cur, ...mru.filter(id => id !== cur)].slice(0, 40));
  }

  dragMove(e, cx) {
    const d = this.drag;
    if (!d) return;
    if (e.pressed_button !== "left") {
      this.drag = null;
      this.showDockPreview(null);
      cx.notify();
      return;
    }
    if (!d.active) {
      if (Math.hypot(e.position.x - d.startX, e.position.y - d.startY) < 4) return;
      d.active = true;
    }
    const { order, widths, gap } = this.groups[d.group];
    const target = d.terminal ? dockTarget(layout(), e.bounds, this.viewport, e.position, d.scale) : null;
    d.edge = target?.edge;
    this.showDockPreview(target);
    if (!contains(e.bounds, e.position) || !order.every(id => widths[id] > 0) || !order.includes(d.id)) {
      d.preview = order;
      d.ghostLeft = d.startLeft;
      cx.notify();
      return;
    }
    const w = widths[d.id], others = order.filter(id => id !== d.id);
    const total = order.reduce((n, id) => n + widths[id], 0) + gap * (order.length - 1);
    d.ghostLeft = Math.max(0, Math.min(total - w, d.startLeft + (e.position.x - d.startX) / d.scale));
    // The slot whose center is nearest the ghost's center.
    const center = d.ghostLeft + w / 2;
    let best = 0, bestDist = Infinity;
    for (let k = 0; k <= others.length; k++) {
      const left = others.slice(0, k).reduce((n, id) => n + widths[id] + gap, 0);
      const dist = Math.abs(left + w / 2 - center);
      if (dist < bestDist) { bestDist = dist; best = k; }
    }
    d.preview = [...others.slice(0, best), d.id, ...others.slice(best)];
    cx.notify();
  }

  dragEnd(e, cx) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.showDockPreview(null);
    cx.notify();
    const inBar = contains(e.bounds, e.position);
    if (d.group === "tab") {
      const space = spaces().find(s => s.active);
      if (space?.id !== d.space || !space.tabs.some(tab => tab.id === d.id)) return;
      if (!d.active && inBar) run("tab.select", { id: d.id });
      if (d.active && inBar) {
        const index = d.preview.indexOf(d.id) + 1;
        if (index > 0 && index !== this.groups.tab.order.indexOf(d.id) + 1) run("tab.move", { id: d.id, index });
      }
      if (d.active && !inBar && d.terminal && d.terminal === this.dockableTerminal(space, d.id)) {
        const root = layout();
        const target = dockTarget(root, e.bounds, this.viewport, e.position, d.scale);
        const next = target && layoutWithDock(root, { edge: target.edge, tab: d.id, space: d.space, terminal: d.terminal });
        if (next) {
          if (space.tabs.some(tab => tab.active && tab.id === d.id)) {
            const otherTabs = space.tabs.filter(tab => tab.id !== d.id);
            const mru = shared("tab-switcher.mru") ?? [];
            const nextTab = mru.find(id => otherTabs.some(tab => tab.id === id)) ?? otherTabs[0].id;
            run("tab.select", { id: nextTab });
          }
          run("layout.set", { layout: next });
        }
      }
    } else if (d.active && inBar) setShared("my-tabs.panelOrder", d.preview);
    else if (!d.active && inBar) {
      const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
      if (panel && !panel.hidden && body?.active === d.id) run("layout.hide", { id: "panel" });
      else { run("layout.select", { stack: "panel-body", child: d.id }); run("layout.show", { id: "panel" }); }
    }
  }

  dockableTerminal(space, id) {
    if (!space?.tabs.some(tab => tab.id !== id)) return null;
    const source = panes().filter(pane => pane.tab === id);
    return source.length === 1 ? source[0].terminal : null;
  }

  showDockPreview(target) {
    const zoom = settings().zoom || 1;
    const key = target && [target.x, target.y, target.width, target.height, zoom].join(":");
    if (key === (this.preview?.key ?? null)) return;
    if (this.preview) closeOverlay(this.preview.id);
    this.preview = null;
    if (!target) return;
    const id = openOverlay({
      kind: "window", frame: "none", mod: "my-tabs", props: { dockPreview: true },
      at: { x: target.x, y: target.y }, width: target.width / zoom, height: target.height / zoom,
    });
    this.preview = { key, id };
  }

  renderDockPreview() {
    const { accent } = theme();
    return div().id("dock-preview").size_full().relative().rounded(10).border(2).border_color(accent)
      .overflow_hidden().child(div().absolute().inset_0().rounded(8).bg(accent).opacity(0.08));
  }

  undock(root = layout()) {
    const next = layoutWithDock(root);
    if (next) run("layout.set", { layout: next });
  }

  renderDockHeader(tabId, spaceId) {
    const t = theme();
    const tab = spaces().find(space => space.id === spaceId)?.tabs.find(tab => tab.id === tabId);
    const name = tab && tabName(tab, panes(), new Map(terminals().map(k => [k.address, k.labels])));
    return h_flex().size_full().px(10).gap(8).items_center().bg(t.chrome).text_size(12).text_color(t.foreground)
      .child(div().flex_1().min_w(0).truncate().child(name || "Docked terminal"))
      .child(div().id("undock-tab").tooltip("Undock terminal").cursor_pointer().text_color(t.dim)
        .hover(s => s.text_color(t.foreground))
        .on_click(() => this.undock())
        .child(svg("mods/pane/close.svg").size(12)));
  }

  render() {
    const role = props();
    if (role?.dockHeader) return this.renderDockHeader(role.tab, role.space);
    if (role?.dockPreview) return this.renderDockPreview();
    this.trackRecent();
    try { this.viewport = globalThis.window.viewport_size(); } catch {}
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const stop = (_e, cx) => cx.stop_propagation();
    // Drag to reorder, for the tab pills and the panel buttons alike: once every item has a
    // measured width, items are absolutely placed so they can slide (transition on left);
    // while dragging, the item's own slot is a dashed box and a ghost follows the pointer.
    const GAP = 3, SLIDE = { duration: 140, easing: "ease-out" };
    this.groups ??= {};
    const drag = this.drag?.active ? this.drag : null;
    const lefts = (ids, widths, gap) => { const out = {}; let x = 0; for (const id of ids) { out[id] = x; x += widths[id] + gap; } return out; };
    const sortable = (group, order, h, face) => {
      const widths = (this.widthsBy ??= {})[group] ??= {};
      this.groups[group] = { order, widths, gap: GAP };
      const measured = order.length > 0 && order.every(id => widths[id] > 0);
      const total = order.reduce((n, id) => n + (widths[id] ?? 0), 0) + GAP * Math.max(0, order.length - 1);
      const mine = drag?.group === group ? drag : null;
      const at = lefts(mine ? mine.preview : order, widths, GAP);
      const item = (id) => {
        const slot = mine?.id === id;
        let el = slot ? h_flex().h(h).rounded(7).border(1).border_dashed().border_color(t.accent).bg(t.hover).w(widths[id]) : face(id, false);
        el = el.id(`${group}-${id}`).flex_none()
          .on_size_change((size, cx) => { const w = size.width / (settings().zoom || 1); if (!slot && Math.abs((widths[id] ?? 0) - w) > 0.5) { widths[id] = w; cx.notify(); } })
          .on_mouse_down("left", (e, cx) => {
            cx.stop_propagation();
            if (group === "tab" && e.click_count === 2) { this.drag = null; this.showDockPreview(null); run("tab.rename", { id }); return; }
            // Pointer units can differ from layout units (app zoom): the pressed item's event
            // width against its measured width gives the ratio.
            const scale = e.bounds?.width && widths[id] ? e.bounds.width / widths[id] : 1;
            this.drag = {
              group, id, scale, space: space?.id, terminal: group === "tab" ? this.dockableTerminal(space, id) : null,
              startX: e.position.x, startY: e.position.y, startLeft: lefts(order, widths, GAP)[id] ?? 0, active: false,
            };
          });
        return measured ? el.absolute().top(0).left(at[id]).transition("left", SLIDE) : el;
      };
      const ghost = mine && measured
        ? face(mine.id, true).id(`${group}-ghost`).absolute().top(0).left(mine.ghostLeft).opacity(0.85).bg(t.raised)
          .border_color(mine.edge ? t.accent : t.input).shadow_md().cursor_grabbing()
        : null;
      return h_flex().id(`${group}-group`).flex_none().items_center().gap(GAP)
        .when(measured, el => el.relative().w(total).h(h))
        .children(order.map(item))
        .when(Boolean(ghost), el => el.child(ghost));
    };
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    // A tab nobody named takes what its agent said it is doing (the agent.what label).
    const allPanes = panes();
    const labelsOf = new Map(terminals().map(k => [k.address, k.labels]));
    const tabFace = (id, ghost) => {
      const c = shown.find(x => x.id === id);
      const program = allPanes.find(p => p.tab === c.id && p.program?.agent)?.program ?? allPanes.find(p => p.tab === c.id)?.program;
      const name = tabName(c, allPanes, labelsOf);
      return h_flex().h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .when(!ghost, el => el.hover(s => s.bg(t.hover)))
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(ghost && drag?.edge ? `Dock ${drag.edge}` : c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !ghost, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    const dock = find(root, DOCK_HEADER)?.content?.props;
    if (dock && space && (dock.space !== space.id
      || shown.some(tab => tab.active && tab.id === dock.tab)
      || this.dockableTerminal(space, dock.tab) !== find(root, DOCK_TERMINAL)?.content?.terminal)) {
      this.undock(root);
    }
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const hiddenPanels = shared("my-tabs.panelHidden") ?? [];
    const enabled = [...new Set([...(shared("workspace.panels") ?? ["files", "changes"]), "skills"])].filter(id => !hiddenPanels.includes(id));
    this.syncPanel(space, panel, body, enabled);
    // Panel buttons. Click toggles a panel. Drag one (Firefox toolbar style): it follows the
    // pointer as a ghost, a dashed slot shows where it lands, and the others slide aside.
    const PANELS = { files: ["Files", "mods/files/file.svg"], skills: ["Skills", "mods/skills/skills.svg"], changes: ["Changes", "mods/changes/changes.svg"] };
    const saved = (shared("my-tabs.panelOrder") ?? []).filter(id => id in PANELS);
    const order = [...new Set([...saved, ...Object.keys(PANELS)])].filter(id => enabled.includes(id));
    const panelFace = (id, ghost) => {
      const [label, icon] = PANELS[id], on = !ghost && panel && !panel.hidden && body?.active === id;
      return h_flex().h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12)
        .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).border(1).border_color(on ? t.selected : t.chrome)
        .when(!ghost, el => el.hover(s => s.bg(t.hover))
          .on_mouse_down("right", (e, cx) => { cx.stop_propagation(); openOverlay({ mod: "panel-menu", kind: "popup", width: 200, at: menuAt(e), props: { panel: id } }); }))
        .child(svg(icon).size(14)).child(label);
    };
    const panelGroup = sortable("panel", order, 26, panelFace);
    return h_flex().id("my-tabs-bar").size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_mouse_down("right", (e) => { openOverlay({ mod: "panel-menu", kind: "popup", width: 200, at: menuAt(e), props: {} }); })
      .on_window_mouse_move((e, cx) => this.dragMove(e, cx))
      .on_window_mouse_up("left", (e, cx) => this.dragEnd(e, cx))
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().child(sortable("tab", shown.map(c => c.id), 29, tabFace)))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .child(panelGroup)
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/my-tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/my-tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/my-tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
