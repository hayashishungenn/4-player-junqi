import { describe, expect, it } from "bun:test";
import type { BoardMetaDto, RoomDto } from "./dto";
import { boardViewModel, markWidth, neighborNode, transformPoint } from "./u06-board-model";

const meta: BoardMetaDto = {
  nodes: [
    { id: "n1", seat: "north", row: 0, col: 2, x: 4, y: 2, kind: "hq" },
    { id: "e1", seat: "east", row: 2, col: 5, x: 8, y: 4, kind: "camp" },
    { id: "s1", seat: "south", row: 5, col: 2, x: 4, y: 8, kind: "hq" },
    { id: "w1", seat: "west", row: 2, col: 0, x: 2, y: 4, kind: "camp" },
    { id: "c1", seat: null, row: 3, col: 3, x: 6, y: 6, kind: "station" },
  ],
  roads: [["n1", "e1"], ["e1", "s1"]],
  rails: [["n1", "s1"], ["w1", "c1"]],
  seatNames: { north: "北", east: "东", south: "南", west: "西" },
  pieceNames: { 司令: "司令", 工兵: "工兵" },
};

function room(viewerSeat: RoomDto["viewerSeat"]): RoomDto {
  return {
    code: "BD1234", name: "几何测试", capacity: 4, mode: "ffa", visibility: "dark",
    landlordSeat: null, landlordCalling: false, chatMuted: [], rated: false, phase: "playing",
    turn: viewerSeat, ply: 2, winner: null, hostSeat: "north", hostName: "北", viewerName: "我",
    viewerSeat, viewerIsAdmin: false, canUndo: false, canRerollMachineSetup: false, drawOffer: null,
    drawn: false, aborted: false, layouts: [], adminRevealEnabled: false, canToggleAdminReveal: false,
    spectator: false, activeSeats: ["north", "east", "south", "west"], lastMove: { from: "n1", to: "e1" },
    ratingChanges: null, botDebugEnabled: false, canToggleBotDebug: false,
    pieces: [
      { id: "p1", owner: "north", type: "司令", position: "n1", revealed: true },
      { id: "p2", owner: "east", type: null, position: "e1", revealed: false },
      { id: "p3", owner: "west", type: "工兵", position: "w1", revealed: true },
    ],
    players: [], logs: [], isHost: false,
  };
}

describe("U06 棋盘几何与独立渲染模型", () => {
  it("四方向使用既有坐标旋转，起终点一致", () => {
    const point = { x: 4, y: 2 };
    expect(transformPoint(point, "south")).toEqual({ x: 4, y: 2 });
    expect(transformPoint(point, "north")).toEqual({ x: 12, y: 14 });
    expect(transformPoint(point, "east")).toEqual({ x: 14, y: 4 });
    expect(transformPoint(point, "west")).toEqual({ x: 2, y: 12 });
    const path = ["n1", "e1", "s1"];
    for (const seat of ["north", "east", "south", "west"] as const) {
      const points = path.map((id) => transformPoint(meta.nodes.find((node) => node.id === id)!, seat));
      expect(points).toHaveLength(3);
      expect(points[0]).not.toEqual(points[2]);
    }
  });

  it("暗子用明确标签和 aria-label，己方棋子不可标记", () => {
    const view = boardViewModel(meta, room("north"), {
      instanceId: "room-BD1234", selectedNode: "e1", marks: { p2: "炸弹" }, interactive: true,
    });
    const hidden = view.pieces.find((piece) => piece.id === "p2")!;
    const own = view.pieces.find((piece) => piece.id === "p1")!;
    expect(hidden.label).toBe("暗棋");
    expect(hidden.ariaLabel).toBe("东暗棋");
    expect(hidden.canMark).toBeTruthy();
    expect(hidden.marked).toBe("炸弹");
    expect(hidden.selected).toBeTruthy();
    expect(own.canMark).toBeFalsy();
    expect(own.label).toBe("司令");
    expect(view.lastMove?.from).toEqual(transformPoint(meta.nodes[0]!, "north"));
  });

  it("两个棋盘实例使用不同 ID 前缀，图层数据不共享", () => {
    const options = { selectedNode: null, marks: {}, interactive: false };
    const first = boardViewModel(meta, room("south"), { ...options, instanceId: "a" });
    const second = boardViewModel(meta, room("north"), { ...options, instanceId: "b" });
    expect(first.instanceId).not.toBe(second.instanceId);
    expect(first.nodes[0]).toEqual({ x: 4, y: 2, id: "n1", kind: "hq", seat: "north" });
    expect(second.nodes[0]).toEqual({ x: 12, y: 14, id: "n1", kind: "hq", seat: "north" });
  });

  it("方向键按当前视角选择最近节点", () => {
    const view = boardViewModel(meta, room("south"), { instanceId: "keys", selectedNode: null, marks: {}, interactive: true });
    expect(neighborNode(view.nodes, "c1", "ArrowUp")).toBe("e1");
    expect(neighborNode(view.nodes, "n1", "ArrowDown")).toBe("w1");
    expect(neighborNode(view.nodes, "c1", "ArrowLeft")).toBe("s1");
    expect(neighborNode(view.nodes, "w1", "ArrowRight")).toBe("n1");
    expect(neighborNode(view.nodes, "missing", "ArrowUp")).toBe("n1");
  });

  it("标记宽度区分 ASCII 与中文，避免长文本溢出", () => {
    expect(markWidth("军")).toBe(2);
    expect(markWidth("ab")).toBe(2);
    expect(markWidth("军旗ab")).toBe(6);
  });
});
