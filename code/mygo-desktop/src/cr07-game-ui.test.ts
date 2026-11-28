import { describe, expect, it } from "bun:test";
import { goContractRoom, GO_CONTRACT_BOARD } from "./fixtures/go-contract";
import { deriveCapabilities } from "./capabilities";
import { boardViewModel } from "./u06-board-model";
import { controlGroups, playerCards } from "./u05-model";
import type { RoomDto } from "./dto";

function setupRoom(): RoomDto {
  const room = goContractRoom("CR0701");
  room.phase = "setup";
  room.turn = null;
  room.mode = "ffa";
  room.players = room.players.map((player) => ({ ...player, ready: false }));
  return room;
}

describe("CR-07 对局 UI 与棋盘", () => {
  it("阵型槽位满时不提供必然被服务端拒绝的覆盖与新增", () => {
    const room = setupRoom();
    room.layouts = [{ name: "1", index: 0 }, { name: "2", index: 1 }, { name: "3", index: 2 }];
    const caps = deriveCapabilities(room, "connected");
    expect(caps.saveLayout).toBe(false);
    expect(caps.loadLayout).toBe(true);
    const items = controlGroups(room, caps).flatMap((group) => group.items);
    for (let index = 0; index < 3; index += 1) {
      expect(items.find((item) => item.id === `save-layout-${index}`)?.enabled).toBe(false);
      expect(items.find((item) => item.id === `load-layout-${index}`)?.enabled).toBe(true);
    }
    expect(items.some((item) => item.id === "save-layout-3")).toBe(false);
  });

  it("非房主也能删除本人阵型，未占槽位仍可保存", () => {
    const room = setupRoom();
    room.isHost = false;
    room.layouts = [{ name: "1", index: 0 }];
    const caps = deriveCapabilities(room, "connected");
    expect(caps.saveLayout).toBe(true);
    expect(caps.deleteLayout).toBe(true);
    const items = controlGroups(room, caps).flatMap((group) => group.items);
    expect(items.find((item) => item.id === "delete-layout-0")?.enabled).toBe(true);
    expect(items.find((item) => item.id === "save-layout-0")?.enabled).toBe(false);
    expect(items.find((item) => item.id === "save-layout-1")?.enabled).toBe(true);
  });

  it("求和要求席位坐满，翻转布阵排除两种随机模式", () => {
    const room = goContractRoom("CR0705");
    room.phase = "playing";
    room.turn = "north";
    expect(deriveCapabilities(room, "connected").draw).toBe(false);
    const full = { ...room, players: room.players.map((player) => player.empty ? { ...player, empty: false } : player) };
    expect(deriveCapabilities(full, "connected").draw).toBe(true);
    const setup = setupRoom();
    expect(deriveCapabilities(setup, "connected").mirrorSetup).toBe(true);
    expect(deriveCapabilities({ ...setup, mode: "machine_random" }, "connected").mirrorSetup).toBe(false);
  });

  it("观战与已淘汰玩家不显示同意和棋，回合外不显示走棋", () => {
    const room = goContractRoom("CR0702");
    room.phase = "playing";
    room.turn = "east";
    room.drawOffer = { id: "d1", proposer: "south", accepted: [], required: 2, time: 1 };
    const spectator = deriveCapabilities({ ...room, spectator: true, viewerSeat: null }, "connected");
    expect(spectator.voteDraw).toBe(false);
    expect(spectator.move).toBe(false);
    const eliminated = deriveCapabilities({
      ...room,
      players: room.players.map((player) => player.seat === "north" ? { ...player, eliminated: true } : player),
    }, "connected");
    expect(eliminated.voteDraw).toBe(false);
    expect(eliminated.resign).toBe(false);
    expect(deriveCapabilities(room, "connected").move).toBe(false);
  });

  it("走棋权限来自服务端回合与座位，棋盘只呈现只读投影", () => {
    const room = goContractRoom("CR0703");
    room.phase = "playing";
    room.turn = "north";
    room.pieces = room.pieces.map((piece) => piece.id === "p3" ? { ...piece, position: "e1" } : piece);
    const caps = deriveCapabilities(room, "connected");
    expect(caps.move).toBe(true);
    const view = boardViewModel(GO_CONTRACT_BOARD, room, {
      instanceId: "cr07",
      selectedNode: "n1",
      marks: { p3: "炸弹" },
      interactive: caps.move,
    });
    const hidden = view.pieces.find((piece) => piece.id === "p3");
    expect(hidden?.type).toBeNull();
    expect(hidden?.marked).toBe("炸弹");
    expect(hidden?.canMark).toBe(true);
    expect(view.lastMove).not.toBeNull();
    expect(view.interactive).toBe(true);
  });

  it("成员卡明确标出自己、房主、BOT 与已淘汰", () => {
    const cards = playerCards(goContractRoom("CR0704"));
    const north = cards.find((card) => card.seat === "north");
    expect(north?.tags).toContain("你");
    expect(north?.tags).toContain("房主");
    expect(cards.find((card) => card.seat === "west")?.tags).toContain("已淘汰");
    expect(cards.find((card) => card.seat === "south")?.tags).toContain("空座");
  });
});
