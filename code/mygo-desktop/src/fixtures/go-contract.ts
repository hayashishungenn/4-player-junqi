import type { AppEvent } from "../app-state";
import type { BoardMetaDto, RoomDto } from "../dto";
import type { SnapshotSample } from "../adapters/snapshot";

const seats = ["north", "east", "south", "west"] as const;

export const GO_CONTRACT_BOARD: BoardMetaDto = {
  nodes: [
    { id: "n1", seat: "north", row: 0, col: 2, x: 120, y: 20, kind: "hq" },
    { id: "e1", seat: "east", row: 2, col: 5, x: 300, y: 120, kind: "camp" },
    { id: "s1", seat: "south", row: 5, col: 2, x: 120, y: 300, kind: "hq" },
    { id: "w1", seat: "west", row: 2, col: 0, x: 20, y: 120, kind: "camp" },
  ],
  roads: [["n1", "e1"], ["e1", "s1"], ["s1", "w1"], ["w1", "n1"]],
  rails: [["n1", "s1"]],
  seatNames: { north: "北", east: "东", south: "南", west: "西" },
};

export function goContractRoom(code = "GO1234"): RoomDto {
  return {
    code,
    name: "Go 纵切样本",
    capacity: 4,
    mode: "alliance",
    visibility: "dark",
    landlordSeat: null,
    landlordCalling: false,
    chatMuted: [],
    rated: false,
    phase: "playing",
    turn: "north",
    ply: 3,
    winner: null,
    hostSeat: "north",
    hostName: "北家",
    viewerName: "北家",
    viewerSeat: "north",
    viewerIsAdmin: false,
    canUndo: false,
    canRerollMachineSetup: false,
    drawOffer: null,
    drawn: false,
    aborted: false,
    layouts: [],
    adminRevealEnabled: false,
    canToggleAdminReveal: false,
    spectator: false,
    activeSeats: [...seats],
    lastMove: { from: "e1", to: "n1" },
    ratingChanges: null,
    botDebugEnabled: false,
    canToggleBotDebug: false,
    pieces: [
      { id: "p1", owner: "north", type: "司令", position: "n1", revealed: true },
      { id: "p2", owner: "east", type: null, position: null, revealed: false },
      { id: "p3", owner: "south", type: null, position: null, revealed: false },
      { id: "p4", owner: "west", type: "工兵", position: "w1", revealed: true },
    ],
    players: [
      { seat: "north", name: "北家", username: "north", empty: false, ready: true, isBot: false, online: true, eliminated: false, rating: null },
      { seat: "east", name: "东家", username: "east", empty: false, ready: true, isBot: false, online: true, eliminated: false, rating: null },
      { seat: "south", name: "空位", username: "", empty: true, ready: false, isBot: false, online: false, eliminated: false, rating: null },
      { seat: "west", name: "西家", username: "west", empty: false, ready: true, isBot: true, online: false, eliminated: true, rating: null },
    ],
    logs: [{ text: "东家行棋", tone: "move" }],
    isHost: true,
  };
}

/** A synthetic session: no real token, no real chat, no private replay. */
export function goContractSample(code = "GO1234"): SnapshotSample {
  const room = goContractRoom(code);
  return {
    account: { username: "north", name: "北家", admin: false, accountType: "human", rating: null },
    session: { code, token: "synthetic-seat", seat: "north" },
    room,
    boardMeta: GO_CONTRACT_BOARD,
    lobby: [{
      code, name: room.name, capacity: 4, players: 3, spectators: 0, mode: "alliance",
      visibility: "dark", bots: 1, rated: false, phase: "playing", createdAt: 1, finishedAt: null,
    }],
    chat: { lobby: [{ id: "c1", name: "系统", text: "欢迎", time: 1 }], [code]: [] },
    replay: {
      code,
      completed: false,
      winner: null,
      frames: [
        { frameIndex: 0, moveNumber: null, time: 0, state: { pieces: room.pieces, turn: null, phase: "setup", lastMove: null, players: [] } },
        { frameIndex: 1, moveNumber: 1, time: 10, state: { pieces: room.pieces, turn: "east", phase: "playing", lastMove: { from: "e1", to: "n1" }, players: [] } },
      ],
    },
    analysis: {
      code,
      status: "partial",
      moves: [
        { frameIndex: 0, status: "unanalyzed", score: null },
        { frameIndex: 1, status: "unknown", score: null, bestScore: null, loss: null },
      ],
    },
  };
}

/** Same sample expressed as network events, used to boot the Node adapter in tests. */
export function goContractEvents(code = "GO1234"): AppEvent[] {
  const sample = goContractSample(code);
  return [
    { type: "connection", data: { status: "connected", transport: "websocket", connectionId: "snapshot-conn-1" } },
    { type: "room-list", data: sample.lobby ?? [] },
    { type: "board-meta", data: sample.boardMeta! },
    { type: "lobby-auth", data: sample.account! },
    { type: "session", roomCode: code, connectionId: "snapshot-conn-1", data: sample.session! },
    { type: "room-state", roomCode: code, connectionId: "snapshot-conn-1", data: sample.room! },
    { type: "chat", scope: "lobby", data: sample.chat?.lobby ?? [] },
    { type: "chat", scope: code, data: [] },
  ];
}
