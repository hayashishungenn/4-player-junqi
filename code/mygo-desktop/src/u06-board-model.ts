import type { BoardMetaDto, PieceDto, RoomDto, Seat } from "./dto";

export interface Point { x: number; y: number }

/** Preserve the existing south-up board coordinates and four seat rotations. */
export function transformPoint(point: Point, viewerSeat: Seat | null): Point {
  const seat = viewerSeat ?? "south";
  if (seat === "north") return { x: 16 - point.x, y: 16 - point.y };
  if (seat === "east") return { x: 16 - point.y, y: point.x };
  if (seat === "west") return { x: point.y, y: 16 - point.x };
  return { x: point.x, y: point.y };
}

export interface BoardNodeView extends Point {
  id: string;
  kind: "station" | "camp" | "hq";
  seat: Seat | null;
}

export interface BoardPieceView extends Point {
  id: string;
  position: string;
  owner: Seat;
  type: string | null;
  label: string;
  ariaLabel: string;
  revealed: boolean;
  selected: boolean;
  marked: string | null;
  canMark: boolean;
}

export interface BoardViewModel {
  instanceId: string;
  nodes: BoardNodeView[];
  roads: Array<[Point, Point]>;
  rails: Array<[Point, Point]>;
  pieces: BoardPieceView[];
  lastMove: { from: Point; to: Point } | null;
  seatLabels: Array<{ seat: Seat; point: Point; label: string }>;
  interactive: boolean;
}

const SEAT_LABEL_POINTS: Record<Seat, Point> = {
  north: { x: 8, y: 2.5 },
  east: { x: 13.5, y: 8 },
  south: { x: 8, y: 13.5 },
  west: { x: 2.5, y: 8 },
};

function defaultPieceNames(): Record<string, string> {
  return { 司令: "司令", 军长: "军长", 师长: "师长", 旅长: "旅长", 团长: "团长", 营长: "营长", 连长: "连长", 排长: "排长", 工兵: "工兵", 地雷: "地雷", 炸弹: "炸弹", 军旗: "军旗" };
}

export function boardViewModel(
  meta: BoardMetaDto,
  room: RoomDto,
  options: { instanceId: string; selectedNode: string | null; marks: Record<string, string>; interactive: boolean },
): BoardViewModel {
  const viewer = room.viewerSeat;
  const byId = new Map(meta.nodes.map((node) => [node.id, node]));
  const point = (id: string | null | undefined): Point | null => {
    if (!id) return null;
    const node = byId.get(id);
    return node ? transformPoint(node, viewer) : null;
  };
  const pairs = (edges: string[][]): Array<[Point, Point]> => edges.flatMap((edge) => {
    const a = point(edge[0]);
    const b = point(edge[1]);
    return a && b ? [[a, b] as [Point, Point]] : [];
  });
  const names = { ...defaultPieceNames(), ...(meta.pieceNames ?? {}) };
  const pieces: BoardPieceView[] = room.pieces.flatMap((piece: PieceDto) => {
    const position = point(piece.position);
    if (!position) return [];
    const seatName = meta.seatNames[piece.owner] ?? piece.owner;
    const label = piece.type ? names[piece.type] ?? piece.type : "暗棋";
    return [{
      id: piece.id,
      position: piece.position ?? "",
      owner: piece.owner,
      type: piece.type,
      label,
      ariaLabel: piece.type ? `${seatName}${label}` : `${seatName}暗棋`,
      revealed: piece.revealed,
      selected: options.selectedNode === piece.position,
      marked: piece.owner === viewer ? null : options.marks[piece.id] ?? null,
      canMark: piece.owner !== viewer && !piece.type,
      x: position.x,
      y: position.y,
    }];
  });
  const from = point(room.lastMove?.from);
  const to = point(room.lastMove?.to);
  return {
    instanceId: options.instanceId,
    nodes: meta.nodes.map((node) => ({ ...transformPoint(node, viewer), id: node.id, kind: node.kind, seat: node.seat })),
    roads: pairs(meta.roads),
    rails: pairs(meta.rails),
    pieces,
    lastMove: from && to ? { from, to } : null,
    seatLabels: room.activeSeats.map((seat) => ({ seat, point: transformPoint(SEAT_LABEL_POINTS[seat], viewer), label: meta.seatNames[seat] ?? seat })),
    interactive: options.interactive,
  };
}

/** Arrow-key focus moves to the nearest node in that direction, never to a hidden piece. */
export function neighborNode(nodes: readonly BoardNodeView[], currentId: string, direction: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"): string | null {
  const current = nodes.find((node) => node.id === currentId);
  if (!current) return nodes[0]?.id ?? null;
  const candidates = nodes.filter((node) => {
    if (node.id === currentId) return false;
    if (direction === "ArrowUp") return node.y < current.y - 0.01;
    if (direction === "ArrowDown") return node.y > current.y + 0.01;
    if (direction === "ArrowLeft") return node.x < current.x - 0.01;
    return node.x > current.x + 0.01;
  });
  candidates.sort((a, b) => {
    const axis = direction === "ArrowUp" || direction === "ArrowDown" ? "y" : "x";
    const cross = axis === "y" ? "x" : "y";
    return Math.abs(a[axis] - current[axis]) - Math.abs(b[axis] - current[axis]) || Math.abs(a[cross] - current[cross]) - Math.abs(b[cross] - current[cross]);
  });
  return candidates[0]?.id ?? currentId;
}

/** Marks are viewer-local guesses and must never replace the true piece label in screen readers. */
export function markWidth(text: string): number {
  return Array.from(text).reduce((sum, char) => sum + (char.codePointAt(0)! < 128 ? 1 : 2), 0);
}
