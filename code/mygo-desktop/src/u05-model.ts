import type { Capabilities } from "./capabilities";
import type { RoomDto, Seat } from "./dto";

const SEAT_LABEL: Record<Seat, string> = { north: "北", east: "东", south: "南", west: "西" };

export interface PlayerCardModel {
  seat: Seat;
  name: string;
  tags: string[];
  rating: string | null;
  ratingDelta: string | null;
  activeTurn: boolean;
  eliminated: boolean;
}

export interface ControlItem {
  id: string;
  label: string;
  enabled: boolean;
  confirm?: string;
}

export interface ControlGroup {
  title: string;
  items: ControlItem[];
}

export function playerCards(room: RoomDto): PlayerCardModel[] {
  return room.players.map((player) => {
    const tags: string[] = [];
    if (player.seat === room.viewerSeat) tags.push("你");
    if (player.seat === room.hostSeat) tags.push("房主");
    if (player.empty) tags.push("空座");
    if (player.isBot) tags.push(player.online ? "BOT" : "BOT 离线");
    else if (!player.empty && !player.online) tags.push("掉线");
    if (player.ready) tags.push("已准备");
    if (player.eliminated) tags.push("已淘汰");
    if (room.mode === "landlord" && room.landlordSeat) tags.push(player.seat === room.landlordSeat ? "地主" : "农民");
    const delta = room.ratingChanges?.[player.seat];
    return {
      seat: player.seat,
      name: player.name || SEAT_LABEL[player.seat],
      tags,
      rating: player.empty ? null : player.rating === null ? "unrated" : `${player.isBot ? "BOT · " : ""}${player.ratingClass ?? ""} ${player.rating}`.trim(),
      ratingDelta: typeof delta === "number" ? `${delta >= 0 ? "+" : ""}${delta}` : null,
      activeTurn: room.turn === player.seat,
      eliminated: player.eliminated,
    };
  });
}

export function landlordPhase(room: RoomDto): "waiting" | "calling" | "setup" | "none" {
  if (room.mode !== "landlord") return "none";
  if (room.landlordCalling && !room.landlordSeat) return "calling";
  if (room.landlordSeat && room.phase === "setup") return "setup";
  return "waiting";
}

export function canAddBot(room: RoomDto): boolean {
  const hasEmpty = room.players.some((player) => player.empty);
  return room.visibility === "dark" && ["ffa", "alliance"].includes(room.mode) && hasEmpty && (!room.rated || room.phase === "setup");
}

export function seatChangeReason(room: RoomDto, seat: Seat): string | null {
  if (room.rated && room.phase === "playing") return "计分局开始后不能换座";
  if (room.mode === "landlord" && room.landlordCalling && !room.landlordSeat) return "抢地主阶段不能换座";
  if (room.players.find((player) => player.seat === seat)?.ready && room.phase === "setup") return "请先取消准备";
  return null;
}

function item(id: string, label: string, enabled: boolean, confirm?: string): ControlItem {
  return { id, label, enabled, confirm };
}

export function controlGroups(room: RoomDto, caps: Capabilities): ControlGroup[] {
  const groups: ControlGroup[] = [];
  const setup = room.phase === "setup";
  const playing = room.phase === "playing";

  if (setup) {
    const items = [
      item("take-seat", "落座", caps.takeSeat),
      item("leave-seat", "离座", caps.leaveSeat, "离座后你将失去当前席位，计分局开始后无法返回。"),
      item("randomize", "重随布阵", caps.randomizeSetup),
      item("mirror", "翻转布阵", caps.mirrorSetup),
      item("reroll", "机房重随", caps.rerollMachineSetup),
      item("ready", room.players.find((player) => player.seat === room.viewerSeat)?.ready ? "取消准备" : "准备", caps.ready),
      item("claim", "抢地主", caps.claimLandlord),
      item("start", "开始对局", caps.start),
    ];
    for (let index = 0; index < 3; index += 1) {
      const exists = room.layouts.some((layout) => layout.index === index);
      items.push(item(`save-layout-${index}`, exists ? `阵型 ${index + 1}（已保存）` : `保存阵型 ${index + 1}`, caps.saveLayout && !exists));
      items.push(item(`load-layout-${index}`, `加载阵型 ${index + 1}`, caps.loadLayout && exists));
      items.push(item(`delete-layout-${index}`, `删除阵型 ${index + 1}`, caps.deleteLayout && exists));
    }
    groups.push({ title: "布阵操作", items });
  }

  if (playing) {
    groups.push({
      title: "对局操作",
      items: [
        item("move", "走棋", caps.move),
        item("leave-seat", "离座", caps.leaveSeat, "离座后你将失去当前席位，计分局开始后无法返回。"),
        item("undo", "撤回", caps.undo),
        item("resign", "认输", caps.resign, "认输后本局立即结束并计分，无法撤销。"),
        item("draw", "求和", caps.draw),
        item("vote-draw", "同意和棋", caps.voteDraw),
        item("hint", "AI 提示", caps.hint),
      ],
    });
  }

  const hostItems = [
    item("configure", "房间设置", caps.configureRoom),
    item("kick", "踢出成员", caps.kick),
    item("close-room", "解散房间", caps.closeRoom, "解散后房间与未归档棋谱将不可恢复。"),
    item("admin-finish", "结束比赛", caps.adminFinish, "结束后按当前局面结算并计分。"),
    item("admin-reveal", "管理员明牌", caps.toggleAdminReveal),
    item("bot-debug", "BOT 调试", caps.toggleBotDebug),
    item("add-bot", "添加 BOT", canAddBot(room) && caps.configureRoom),
  ];
  if (hostItems.some((entry) => entry.enabled) || caps.kick) groups.push({ title: "房主与管理", items: hostItems });

  groups.push({
    title: "棋谱",
    items: [
      item("replay", "查看复盘", caps.replay),
      item("download", "下载棋谱", caps.downloadReplay),
    ],
  });
  return groups;
}

export function drawOfferText(room: RoomDto): string | null {
  if (!room.drawOffer) return null;
  const names = room.drawOffer.accepted.map((seat) => SEAT_LABEL[seat]).join("、") || "无人";
  return `和棋提议 ${room.drawOffer.id}：已同意 ${names}，需要 ${room.drawOffer.required} 人`;
}

export function settlementText(room: RoomDto): { title: string; detail: string } | null {
  if (room.phase !== "finished") return null;
  const title = room.aborted ? "比赛已中止" : room.drawn ? "和棋" : room.winner ? `${room.winner} 获胜` : "比赛结束";
  const changes = room.ratingChanges
    ? Object.entries(room.ratingChanges).map(([seat, delta]) => `${SEAT_LABEL[seat as Seat] ?? seat} ${delta >= 0 ? "+" : ""}${delta}`).join("，")
    : "";
  return { title, detail: `${room.rated ? "计分" : "不计分"}${changes ? ` · ${changes}` : ""}` };
}
