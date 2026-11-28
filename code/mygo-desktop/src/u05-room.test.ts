import { describe, expect, it } from "bun:test";
import { deriveCapabilities } from "./capabilities";
import { goContractRoom } from "./fixtures/go-contract";
import type { RoomDto } from "./dto";
import {
  canAddBot,
  controlGroups,
  drawOfferText,
  landlordPhase,
  playerCards,
  seatChangeReason,
  settlementText,
} from "./u05-model";

function playingRoom(overrides: Partial<RoomDto> = {}): RoomDto {
  return { ...goContractRoom("RM1234"), ...overrides };
}

describe("U05 房间阶段、席位和权限模型", () => {
  it("席位卡覆盖空座、BOT、掉线、准备、淘汰与地主", () => {
    const room = playingRoom({
      phase: "setup",
      mode: "landlord",
      landlordSeat: "north",
      landlordCalling: false,
      turn: null,
    });
    const cards = playerCards(room);
    const north = cards.find((card) => card.seat === "north")!;
    const south = cards.find((card) => card.seat === "south")!;
    const west = cards.find((card) => card.seat === "west")!;
    expect(north.tags).toContain("你");
    expect(north.tags).toContain("房主");
    expect(north.tags).toContain("已准备");
    expect(north.tags).toContain("地主");
    expect(south.tags).toContain("空座");
    expect(west.tags).toContain("BOT 离线");
    expect(west.tags).toContain("已淘汰");
    expect(west.rating).toBe("unrated");
  });

  it("斗地主拆成等待、抢地主和布阵三个子状态", () => {
    expect(landlordPhase(goContractRoom())).toBe("none");
    expect(landlordPhase(playingRoom({ mode: "landlord", landlordCalling: true, landlordSeat: null }))).toBe("calling");
    expect(landlordPhase(playingRoom({ mode: "landlord", landlordCalling: false, landlordSeat: "east", phase: "setup" }))).toBe("setup");
    expect(landlordPhase(playingRoom({ mode: "landlord", landlordCalling: false, landlordSeat: "east", phase: "playing" }))).toBe("waiting");
  });

  it("BOT 只加入暗棋混战或结盟且保留空座约束", () => {
    expect(canAddBot(goContractRoom())).toBeTruthy();
    expect(canAddBot(playingRoom({ visibility: "semi" }))).toBeFalsy();
    expect(canAddBot(playingRoom({ mode: "ffa", players: goContractRoom().players.map((p) => ({ ...p, empty: false })) }))).toBeFalsy();
    expect(canAddBot(playingRoom({ rated: true, phase: "playing" }))).toBeFalsy();
  });

  it("计分局开始后与准备锁定期间说明换座限制", () => {
    expect(seatChangeReason(playingRoom({ rated: true, phase: "playing" }), "north")).toContain("计分局");
    expect(seatChangeReason(playingRoom({ phase: "setup" }), "north")).toContain("取消准备");
    expect(seatChangeReason(playingRoom(), "north")).toBeNull();
  });

  it("操作清单按服务端能力出现，确认文案区分离座、认输和解散", () => {
    const setup = playingRoom({ phase: "setup", turn: null, canUndo: false });
    const setupGroups = controlGroups(setup, deriveCapabilities(setup, "connected"));
    const setupIds = setupGroups.flatMap((group) => group.items).map((item) => item.id);
    expect(setupIds).toContain("ready");
    expect(setupIds).toContain("start");
    expect(setupIds).toContain("save-layout-0");
    expect(setupIds).not.toContain("undo");

    const room = playingRoom({ isHost: true, canUndo: true, viewerIsAdmin: true, drawOffer: null });
    const groups = controlGroups(room, deriveCapabilities(room, "connected"));
    const items = groups.flatMap((group) => group.items);
    expect(items.find((item) => item.id === "undo")?.enabled).toBeTruthy();
    expect(items.find((item) => item.id === "close-room")?.confirm).toContain("不可恢复");
    expect(items.find((item) => item.id === "resign")?.confirm).toContain("无法撤销");
    expect(items.find((item) => item.id === "leave-seat")?.confirm).toContain("失去当前席位");

    const disconnected = controlGroups(room, deriveCapabilities(room, "disconnected"));
    expect(disconnected.flatMap((group) => group.items).every((item) => !item.enabled)).toBeTruthy();
  });

  it("和棋投票与结算文本保留服务端结果和计分信息", () => {
    const room = playingRoom({
      phase: "finished",
      drawOffer: { id: "offer-1", proposer: "north", accepted: ["north"], required: 2, time: 1 },
      ratingChanges: { north: 12, east: -12, south: 0, west: 0 },
    });
    expect(drawOfferText(room)).toContain("已同意 北");
    expect(settlementText(room)?.detail).toContain("不计分");
    const rated = playingRoom({ phase: "finished", rated: true, winner: "north", ratingChanges: { north: 12, east: -12, south: 0, west: 0 } });
    expect(settlementText(rated)?.title).toBe("north 获胜");
    expect(settlementText(rated)?.detail).toContain("计分");
    expect(settlementText(rated)?.detail).toContain("北 +12");
  });
});
