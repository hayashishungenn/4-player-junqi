import { renderBoard } from "./board-view";
import type { AnalysisReportDto, BoardMetaDto, PlayerDto, ReplayDto, RoomDto } from "./dto";
import { boardViewModel } from "./u06-board-model";
import {
  ANALYSIS_STATUS_TEXT,
  analysisCurve,
  analysisMoveForFrame,
  analysisSummary,
  canDownload,
  downloadFileName,
  frameAt,
  replayLabel,
} from "./u08-replay-model";

export interface ReplayViewOptions {
  replay: ReplayDto;
  report: AnalysisReportDto | null;
  room: RoomDto;
  boardMeta: BoardMetaDto | null;
  index: number;
  onIndex(index: number): void;
  onStartAnalysis(): Promise<void>;
  onError(message: string): void;
}

export interface ReplayViewHandle {
  element: HTMLElement;
  destroy(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function action(label: string, onClick: () => void, className = "action"): HTMLButtonElement {
  const node = el("button", className, label);
  node.type = "button";
  node.onclick = onClick;
  return node;
}

function frameRoom(base: RoomDto, replay: ReplayDto, index: number): RoomDto {
  const frame = frameAt(replay, index);
  if (!frame) return base;
  const eliminated = new Set(frame.state.players.filter((player) => player.eliminated).map((player) => player.seat));
  const players: PlayerDto[] = base.players.map((player) => ({ ...player, eliminated: eliminated.has(player.seat) }));
  return {
    ...base,
    pieces: frame.state.pieces,
    turn: frame.state.turn,
    phase: frame.state.phase,
    lastMove: frame.state.lastMove,
    players,
  };
}

function curveSvg(points: ReturnType<typeof analysisCurve>): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 640 90");
  svg.setAttribute("class", "analysis-curve");
  svg.setAttribute("aria-label", "分差走势，越高越差");
  const max = Math.max(1000, ...points.flatMap((point) => (point.y === null ? [] : [point.y])));
  const maxX = Math.max(1, ...points.map((point) => (Number.isFinite(point.x) ? point.x : 0)));
  let segment: string[] = [];
  const flush = (): void => {
    if (segment.length < 2) { segment = []; return; }
    const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    line.setAttribute("points", segment.join(" "));
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", "#e74c3c");
    line.setAttribute("stroke-width", "2");
    svg.append(line);
    segment = [];
  };
  points.forEach((point, index) => {
    if (point.y === null) { flush(); return; }
    const rawX = typeof point.x === "number" && Number.isFinite(point.x) && point.x >= 0 ? point.x : index;
    const x = (rawX / maxX * 640).toFixed(1);
    const y = (90 - (point.y / max) * 82).toFixed(1);
    segment.push(`${x},${y}`);
  });
  flush();
  return svg;
}

export function renderReplay(host: HTMLElement, options: ReplayViewOptions): ReplayViewHandle {
  host.replaceChildren();
  const root = el("section", "replay-panel");
  root.append(el("h2", "", `复盘 ${options.replay.code}`));
  let index = Math.max(0, Math.min(options.replay.frames.length - 1, options.index));
  let timer: ReturnType<typeof setInterval> | null = null;
  let destroyed = false;

  const toolbar = el("div", "replay-toolbar");
  const label = el("span", "replay-label");
  const slider = el("input");
  slider.type = "range";
  slider.min = "0";
  slider.max = String(Math.max(0, options.replay.frames.length - 1));
  slider.value = String(index);

  const boardHost = el("div", "replay-board");
  const analysisInfo = el("p", "muted");
  const analysisPanel = el("div", "analysis-panel");
  const details = el("div", "analysis-details");

  function show(): void {
    if (destroyed) return;
    const frame = frameAt(options.replay, index);
    label.textContent = replayLabel(options.replay, index);
    const move = frame ? analysisMoveForFrame(options.report, frame) : null;
    if (move?.loss !== null && move?.loss !== undefined) label.textContent += ` ｜ 分差 ${move.loss}`;
    slider.value = String(index);
    options.onIndex(index);
    if (options.boardMeta && frame) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.classList.add("game-board", "replay-board-svg");
      boardHost.replaceChildren(svg);
      renderBoard(svg, boardViewModel(options.boardMeta, frameRoom(options.room, options.replay, index), {
        instanceId: `replay-${options.replay.code}`,
        selectedNode: null,
        marks: {},
        interactive: false,
      }), { onNode: () => {}, onMark: () => {} });
    } else {
      boardHost.replaceChildren(el("p", "muted", "暂无棋盘几何数据"));
    }
    analysisPanel.querySelectorAll(".replay-cur").forEach((node) => node.classList.remove("replay-cur"));
    const row = Array.from(analysisPanel.querySelectorAll<HTMLElement>("[data-frame-index]")).find((node) => {
      const ply = Number(node.dataset.moveNumber);
      return Number.isInteger(ply) ? frame?.moveNumber === ply : Number(node.dataset.frameIndex) === frame?.frameIndex;
    });
    row?.classList.add("replay-cur");
  }

  function stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
    play.textContent = "自动播放";
  }

  const play = action("自动播放", () => {
    if (timer) { stop(); return; }
    if (index >= options.replay.frames.length - 1) index = 0;
    play.textContent = "暂停";
    show();
    timer = setInterval(() => {
      if (index >= options.replay.frames.length - 1) { stop(); return; }
      index += 1;
      show();
    }, 700);
  });

  slider.oninput = () => { stop(); index = Number(slider.value); show(); };
  toolbar.append(
    action("第一帧", () => { stop(); index = 0; show(); }),
    action("上一帧", () => { stop(); index = Math.max(0, index - 1); show(); }),
    slider,
    action("下一帧", () => { stop(); index = Math.min(options.replay.frames.length - 1, index + 1); show(); }),
    action("末帧", () => { stop(); index = options.replay.frames.length - 1; show(); }),
    play,
    label,
  );
  root.append(toolbar, boardHost);

  const analysisHeader = el("div", "analysis-header");
  analysisInfo.textContent = analysisSummary(options.report);
  analysisHeader.append(analysisInfo);
  if (!options.replay.completed || options.replay.live) {
    analysisHeader.append(el("span", "muted", "对局中棋谱只做投影，不能生成完整分析"));
  } else if (!options.report || options.report.status === "missing" || options.report.status === "failed") {
    analysisHeader.append(action("分析本局", () => {
      const button = analysisHeader.querySelector("button");
      if (button) (button as HTMLButtonElement).disabled = true;
      void options.onStartAnalysis().catch((error) => options.onError(error instanceof Error ? error.message : String(error)));
    }, "action subtle"));
  }
  root.append(analysisHeader);

  if (options.report) {
    if (options.report.status === "pending") analysisPanel.append(el("p", "muted", ANALYSIS_STATUS_TEXT.pending));
    if (options.report.error) analysisPanel.append(el("p", "notice", options.report.error));
    analysisPanel.append(el("p", "muted", "分差曲线（越高越差）· 引擎分为未校准启发式分，不是胜率"));
    analysisPanel.append(curveSvg(analysisCurve(options.report)));
    for (const move of options.report.moves) {
      const row = el("button", "analysis-row");
      row.type = "button";
      row.dataset.frameIndex = String(move.frameIndex);
      if (typeof move.moveNumber === "number") row.dataset.moveNumber = String(move.moveNumber);
      const moveText = move.move ? `${move.move.from}→${move.move.to}` : "无着法";
      const score = move.score === null || move.score === undefined ? "暂无评分" : String(move.score);
      row.textContent = `帧 ${move.frameIndex} · ${moveText} · ${move.status ?? "未分析"} · 分差 ${score}`;
      row.onclick = () => {
        const target = typeof move.moveNumber === "number"
          ? options.replay.frames.findIndex((candidate) => candidate.moveNumber === move.moveNumber)
          : -1;
        const indexTarget = target >= 0 ? target : options.replay.frames.findIndex((frame) => frame.frameIndex === move.frameIndex);
        if (indexTarget >= 0) { stop(); index = indexTarget; show(); }
      };
      details.append(row);
    }
    analysisPanel.append(details);
    root.append(analysisPanel);
  }

  if (canDownload(options.replay)) {
    root.append(action("下载完整棋谱 JSON", () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(options.replay, null, 2)], { type: "application/json" }));
      const link = el("a");
      link.href = url;
      link.download = downloadFileName(options.replay.code);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, "action subtle"));
  }

  host.append(root);
  show();

  return {
    element: root,
    destroy: () => {
      destroyed = true;
      stop();
      root.remove();
    },
  };
}
