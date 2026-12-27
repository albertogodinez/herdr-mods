export const DOCK_SPLIT = "my-tabs-dock-split";
export const DOCK_HEADER = "my-tabs-dock-header";
export const DOCK_TERMINAL = "my-tabs-dock-terminal";

export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export function contains(bounds, { x, y }) {
  return !!bounds && x >= bounds.x && x < bounds.x + bounds.width
    && y >= bounds.y && y < bounds.y + bounds.height;
}

export function dockTarget(root, bar, viewport, position, scale) {
  const work = find(root, "work-body");
  if (!work || !bar || !viewport) return null;
  const [vertical, horizontal] = Array.isArray(work.padding)
    ? work.padding : [work.padding ?? 0, work.padding ?? 0];
  const panel = find(work, "panel");
  const panelWidth = panel && !panel.hidden ? (panel.size?.px ?? 0) + (work.gap ?? 0) : 0;
  const status = find(root, "status");
  const footerHeight = status && !status.hidden ? status.size?.px ?? 0 : 0;
  const x = bar.x + horizontal * scale;
  const y = bar.y + bar.height + vertical * scale;
  const width = bar.width - (2 * horizontal + panelWidth) * scale;
  const height = viewport.height - y - (footerHeight + vertical) * scale;
  if (!contains({ x, y, width, height }, position)) return null;
  const left = (position.x - x) / width;
  const top = (position.y - y) / height;
  const edges = [["left", left], ["right", 1 - left], ["top", top], ["bottom", 1 - top]];
  const [edge, distance] = edges.reduce((nearest, candidate) => candidate[1] < nearest[1] ? candidate : nearest);
  if (distance >= 0.30) return null;

  const horizontalSplit = edge === "left" || edge === "right";
  const gap = (work.gap ?? 8) * scale;
  const w = horizontalSplit ? (width - gap) / 2 : width;
  const h = horizontalSplit ? height : (height - gap) / 2;
  if (w <= 0 || h <= 0) return null;
  return {
    edge,
    x: edge === "right" ? x + width - w : x,
    y: edge === "bottom" ? y + height - h : y,
    width: w,
    height: h,
  };
}

export function layoutWithDock(root, dock = null) {
  const work = find(root, "work-body");
  const current = work?.children?.find(node => node.id === "main" || node.id === DOCK_SPLIT);
  const main = find(current, "main");
  if (!main || (!dock && main === current)) return null;

  let replacement = main;
  if (dock) {
    const view = {
      id: "my-tabs-dock", type: "column", background: "background",
      border: { width: 1, color: "border" }, radius: 10,
      children: [
        { id: DOCK_HEADER, type: "block", size: { px: 30 },
          content: { mod: "my-tabs", props: { dockHeader: true, tab: dock.tab, space: dock.space } } },
        { id: DOCK_TERMINAL, type: "block", content: { terminal: dock.terminal } },
      ],
    };
    replacement = {
      id: DOCK_SPLIT, type: dock.edge === "left" || dock.edge === "right" ? "row" : "column",
      gap: work.gap ?? 8, ...(main.size ? { size: main.size } : {}),
      children: dock.edge === "left" || dock.edge === "top" ? [view, main] : [main, view],
    };
  }
  const replace = node => node === work
    ? { ...node, children: node.children.map(child => child === current ? replacement : child) }
    : node.children ? { ...node, children: node.children.map(replace) } : node;
  return replace(root);
}
