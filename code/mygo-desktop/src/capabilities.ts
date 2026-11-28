import type { RoomDto } from "./dto";

export type CapabilityId =
  | "takeSeat"
  | "leaveSeat"
  | "randomizeSetup"
  | "mirrorSetup"
  | "rerollMachineSetup"
  | "saveLayout"
  | "loadLayout"
  | "deleteLayout"
  | "ready"
  | "start"
  | "claimLandlord"
  | "move"
  | "undo"
  | "resign"
  | "draw"
  | "voteDraw"
  | "hint"
  | "replay"
  | "downloadReplay"
  | "configureRoom"
  | "kick"
  | "closeRoom"
  | "adminFinish"
  | "toggleAdminReveal"
  | "toggleBotDebug";

export type Capabilities = Record<CapabilityId, boolean>;

const FIXED_MODES = new Set(["ffa", "alliance"]);

export function deriveCapabilities(room: RoomDto | null, connectionStatus: string): Capabilities {
  const connected = connectionStatus === "connected";
  const off = (): Capabilities => {
    const all = {} as Capabilities;
    for (const id of Object.keys(CAPABILITY_IDS) as CapabilityId[]) all[id] = false;
    return all;
  };
  if (!connected || !room) return off();

  const me = room.players.find((player) => player.seat === room.viewerSeat);
  const full = room.players.every((player) => !player.empty);
  const allReady = full && room.players.every((player) => player.ready);
  const setup = room.phase === "setup";
  const playing = room.phase === "playing";
  const fixedSetup = setup && !!me && FIXED_MODES.has(room.mode) && !me.ready;
  const hostLike = room.isHost || room.viewerIsAdmin;
  const landlordCalling = room.mode === "landlord" && room.landlordCalling && !room.landlordSeat;

  return {
    takeSeat: setup && room.spectator && room.players.some((player) => player.empty),
    leaveSeat: !!me && !room.spectator && (!room.rated || setup),
    randomizeSetup: fixedSetup,
    mirrorSetup: setup && !!me && !me.ready && !["random", "machine_random"].includes(room.mode),
    rerollMachineSetup: room.canRerollMachineSetup,
    // The server only appends layouts, never overwrites an occupied slot.
    saveLayout: fixedSetup && room.layouts.length < 3,
    loadLayout: fixedSetup && room.layouts.length > 0,
    deleteLayout: setup && !!me && room.layouts.length > 0,
    ready: setup && !!me && !room.spectator,
    start: hostLike && setup && (landlordCalling ? full : allReady),
    claimLandlord: !!me && !room.spectator && landlordCalling,
    move: playing && !!me && !room.spectator && !me.eliminated && room.turn === room.viewerSeat,
    undo: playing && room.canUndo,
    resign: playing && !!me && !room.spectator && !me.eliminated,
    draw: playing && full && !!me && !room.spectator && !me.eliminated && !room.drawOffer,
    voteDraw: playing && !!me && !room.spectator && !me.eliminated && !!room.drawOffer && !room.drawOffer.accepted.includes(room.viewerSeat as never),
    hint: playing && !!me && !me.isBot && !room.spectator && room.turn === room.viewerSeat && room.visibility === "dark",
    replay: room.phase !== "setup",
    downloadReplay: room.phase === "finished",
    configureRoom: hostLike && setup,
    kick: hostLike,
    closeRoom: hostLike && room.phase !== "finished",
    adminFinish: room.viewerIsAdmin && playing,
    toggleAdminReveal: room.canToggleAdminReveal,
    toggleBotDebug: room.canToggleBotDebug,
  };
}

export const CAPABILITY_IDS: Record<CapabilityId, true> = {
  takeSeat: true,
  leaveSeat: true,
  randomizeSetup: true,
  mirrorSetup: true,
  rerollMachineSetup: true,
  saveLayout: true,
  loadLayout: true,
  deleteLayout: true,
  ready: true,
  start: true,
  claimLandlord: true,
  move: true,
  undo: true,
  resign: true,
  draw: true,
  voteDraw: true,
  hint: true,
  replay: true,
  downloadReplay: true,
  configureRoom: true,
  kick: true,
  closeRoom: true,
  adminFinish: true,
  toggleAdminReveal: true,
  toggleBotDebug: true,
};
