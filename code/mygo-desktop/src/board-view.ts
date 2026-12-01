import type { BoardViewModel } from "./u06-board-model";
import { markWidth, neighborNode } from "./u06-board-model";

export interface BoardHandlers {
  onNode(id: string): void;
  onMark(pieceId: string): void;
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function moveArrow(model: BoardViewModel): SVGGElement {
  const layer = svgEl("g", { class: "board-move-layer" });
  if (!model.lastMove) return layer;
  const { from, to } = model.lastMove;
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length < 0.01) return layer;
  const end = length > 0.57
    ? { x: to.x - ((to.x - from.x) * 0.52) / length, y: to.y - ((to.y - from.y) * 0.52) / length }
    : to;
  layer.append(svgEl("polyline", {
    points: `${from.x},${from.y} ${end.x},${end.y}`,
    class: "last-move-path",
    "marker-end": `url(#move-arrow-${model.instanceId})`,
  }));
  return layer;
}

/** Each SVG instance owns its defs/layers; two boards on one page never share IDs. */
export function renderBoard(svg: SVGSVGElement, model: BoardViewModel, handlers: BoardHandlers): void {
  svg.replaceChildren();
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("role", "group");
  svg.setAttribute("aria-label", "军棋棋盘");

  const defs = svgEl("defs");
  const marker = svgEl("marker", {
    id: `move-arrow-${model.instanceId}`,
    viewBox: "0 0 10 10",
    refX: 9,
    refY: 5,
    markerWidth: 0.62,
    markerHeight: 0.62,
    markerUnits: "userSpaceOnUse",
    orient: "auto",
  });
  marker.append(svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", class: "last-move-arrow" }));
  defs.append(marker);

  const staticLayer = svgEl("g", { class: "board-static" });
  // Merge road/rail segments into single paths to cut DOM node count (P03).
  const roadD = model.roads.map(([a, b]) => `M ${a.x} ${a.y} L ${b.x} ${b.y}`).join(" ");
  if (roadD) staticLayer.append(svgEl("path", { d: roadD, class: "road" }));
  const railBaseD = model.rails.map(([a, b]) => `M ${a.x} ${a.y} L ${b.x} ${b.y}`).join(" ");
  if (railBaseD) staticLayer.append(svgEl("path", { d: railBaseD, class: "rail-base" }));
  const railD = model.rails.map(([a, b]) => `M ${a.x} ${a.y} L ${b.x} ${b.y}`).join(" ");
  if (railD) staticLayer.append(svgEl("path", { d: railD, class: "rail" }));
  for (const label of model.seatLabels) {
    const text = svgEl("text", { x: label.point.x, y: label.point.y, class: "sector-label" });
    text.textContent = label.label;
    staticLayer.append(text);
  }

  const nodeLayer = svgEl("g", { class: "board-nodes" });
  for (const node of model.nodes) {
    const group = svgEl("g", {
      class: `node ${model.interactive ? "clickable" : "readonly"}`,
      "data-node": node.id,
      tabindex: model.interactive ? 0 : -1,
      role: "button",
      "aria-label": `节点 ${node.id}`,
    });
    if (node.kind === "camp") {
      group.append(svgEl("rect", {
        x: node.x - 0.23, y: node.y - 0.23, width: 0.46, height: 0.46,
        transform: `rotate(45 ${node.x} ${node.y})`, class: "node-camp",
      }));
      const mark = svgEl("text", { x: node.x, y: node.y + 0.01, class: "node-mark" });
      mark.textContent = "营";
      group.append(mark);
    } else if (node.kind === "hq") {
      group.append(svgEl("rect", { x: node.x - 0.29, y: node.y - 0.22, width: 0.58, height: 0.44, rx: 0.06, class: "node-hq" }));
      const mark = svgEl("text", { x: node.x, y: node.y + 0.01, class: "node-mark" });
      mark.textContent = "本营";
      group.append(mark);
    } else {
      group.append(svgEl("circle", { cx: node.x, cy: node.y, r: 0.14, class: "node-station" }));
    }
    if (model.interactive) {
      group.addEventListener("click", () => handlers.onNode(node.id));
      group.addEventListener("keydown", (event) => {
        const key = event.key;
        if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key)) {
          event.preventDefault();
          const next = neighborNode(model.nodes, node.id, key as "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight");
          const target = Array.from(svg.querySelectorAll<SVGGElement>("g[data-node]")).find((item) => item.getAttribute("data-node") === next);
          target?.focus();
        } else if (key === "Enter" || key === " ") {
          event.preventDefault();
          handlers.onNode(node.id);
        } else if (key === "Escape") {
          handlers.onNode("");
        }
      });
    }
    nodeLayer.append(group);
  }

  const pieceLayer = svgEl("g", { class: "board-pieces" });
  for (const piece of model.pieces) {
    const group = svgEl("g", {
      class: [
        "piece",
        piece.type ? "" : "owner-hidden",
        piece.selected ? "selected" : "",
        piece.revealed ? "revealed" : "",
        piece.marked ? "marked" : "",
      ].filter(Boolean).join(" "),
      "data-piece": piece.id,
      tabindex: model.interactive ? 0 : -1,
      role: "button",
      "aria-label": piece.ariaLabel,
    });
    group.append(svgEl("rect", { x: piece.x - 0.47, y: piece.y - 0.36, width: 0.94, height: 0.72, class: "piece-border" }));
    group.append(svgEl("rect", { x: piece.x - 0.45, y: piece.y - 0.34, width: 0.90, height: 0.68, class: `piece-body seat-${piece.owner}` }));
    if (piece.type) {
      const label = svgEl("text", { x: piece.x, y: piece.y + 0.018, class: "piece-label" });
      label.textContent = piece.label;
      group.append(label);
    }
    if (piece.marked) {
      const guess = svgEl("text", { x: piece.x, y: piece.y + 0.018, class: "piece-guess" });
      guess.textContent = piece.marked;
      if (markWidth(piece.marked) > 4) {
        guess.setAttribute("textLength", "0.76");
        guess.setAttribute("lengthAdjust", "spacingAndGlyphs");
      }
      group.append(guess);
    }
    if (model.interactive) {
      group.addEventListener("click", (event) => { event.stopPropagation(); handlers.onNode(piece.position); });
      group.addEventListener("contextmenu", (event) => {
        if (!piece.canMark) return;
        event.preventDefault();
        handlers.onMark(piece.id);
      });
      group.addEventListener("keydown", (event) => {
        if (event.key === "m" || event.key === "M" || event.key === "F10") {
          event.preventDefault();
          handlers.onMark(piece.id);
        }
      });
    }
    pieceLayer.append(group);
  }

  svg.append(defs, staticLayer, moveArrow(model), nodeLayer, pieceLayer);
}
