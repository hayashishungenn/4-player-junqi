import { describe, expect, it } from "bun:test";
import { GO_CONTRACT_BOARD, goContractRoom } from "./fixtures/go-contract";
import { boardViewModel } from "./u06-board-model";
import { frameAt } from "./u08-replay-model";
import { goContractSample } from "./fixtures/go-contract";
import type { ReplayDto } from "./dto";

function view(overrides: Partial<ReturnType<typeof goContractRoom>>) {
  const room = { ...goContractRoom("CR0401"), ...overrides };
  return boardViewModel(GO_CONTRACT_BOARD, room, {
    instanceId: "cr04",
    selectedNode: null,
    marks: { p2: "炸弹" },
    interactive: false,
  }).pieces;
}

describe("CR-04 暗棋、盟友与观战投影", () => {
  it("未公开的盟友棋子不显示真实兵种，标记只作为本地猜测", () => {
    const room = goContractRoom("CR0401");
    room.pieces = room.pieces.map((piece) => piece.id === "p4"
      ? { ...piece, owner: "west", type: null, revealed: false }
      : piece);
    const pieces = view({ pieces: room.pieces, mode: "alliance", viewerSeat: "north" });
    const ally = pieces.find((piece) => piece.id === "p4");
    expect(ally?.type).toBeNull();
    expect(ally?.label).toBe("暗棋");
    expect(ally?.ariaLabel).toContain("暗棋");
    expect(ally?.ariaLabel).not.toContain("工兵");
    expect(ally?.marked).toBeNull();
    expect(ally?.canMark).toBe(true);
  });

  it("观战视角下己方归属也不构成豁免", () => {
    const room = goContractRoom("CR0401");
    room.pieces = room.pieces.map((piece) => ({ ...piece, type: null, revealed: false }));
    const pieces = view({ pieces: room.pieces, spectator: true, viewerSeat: null });
    expect(pieces.length > 0).toBe(true);
    expect(pieces.every((piece) => piece.type === null && piece.label === "暗棋")).toBe(true);
    expect(pieces.every((piece) => !piece.ariaLabel.includes("司令"))).toBe(true);
  });

  it("进行中复盘沿用同一暗棋投影，不把真实兵种带入帧", () => {
    const sample = goContractSample("CR0401");
    const replay: ReplayDto = {
      ...(sample.replay as ReplayDto),
      frames: (sample.replay as ReplayDto).frames.map((frame) => ({
        ...frame,
        state: {
          ...frame.state,
          pieces: frame.state.pieces.map((piece) => ({ ...piece, type: null, revealed: false })),
        },
      })),
    };
    const frame = frameAt(replay, 1);
    expect(frame?.state.pieces.some((piece) => piece.type !== null)).toBe(false);
    const pieces = view({ pieces: frame!.state.pieces, viewerSeat: "north" });
    expect(pieces.every((piece) => piece.label === "暗棋")).toBe(true);
  });
});
