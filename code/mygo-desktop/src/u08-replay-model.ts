import { ANALYSIS_STATUSES, ANALYSIS_WARNING_CODES, type AnalysisMoveDto, type AnalysisReportDto, type ReplayDto, type ReplayFrameDto } from "./dto";

export const ANALYSIS_STATUS_TEXT: Record<AnalysisReportDto["status"], string> = {
  missing: "尚未生成分析报告",
  pending: "分析进行中，请稍候",
  partial: "报告仅覆盖部分着法",
  ready: "分析已完成",
  failed: "分析失败",
};

export interface CurvePoint {
  x: number;
  y: number | null;
}

export function frameAt(replay: ReplayDto, index: number): ReplayFrameDto | null {
  return replay.frames[index] ?? null;
}

/** Old server replays only carry {time,state}; give them usable frame metadata. */
export function normalizeReplay(raw: unknown): ReplayDto | null {
  const source = record(raw);
  if (!source || !Array.isArray(source.frames)) return null;
  let inferredMove = 0;
  let previousMove: string | null = null;
  const frames: ReplayFrameDto[] = source.frames.flatMap((value, index) => {
    const item = record(value);
    if (!item) return [];
    const state = record(item.state) ?? {};
    const last = record(state.lastMove);
    const signature = last && typeof last.from === "string" && typeof last.to === "string"
      ? `${last.from}>${last.to}` : null;
    const changed = Boolean(signature && signature !== previousMove);
    if (changed) inferredMove += 1;
    previousMove = signature;
    const ply = finiteNumber(last?.ply);
    return [{
      frameIndex: finiteNumber(item.frameIndex) ?? index,
      moveNumber: finiteNumber(item.moveNumber) ?? (changed ? ply ?? inferredMove : null),
      time: finiteNumber(item.time) ?? 0,
      state: state as ReplayFrameDto["state"],
    }];
  });
  return {
    code: typeof source.code === "string" ? source.code : "",
    completed: source.completed === true,
    winner: typeof source.winner === "string" ? source.winner : null,
    live: source.live === true ? true : undefined,
    frames,
  };
}

/** Analysis is keyed by ply/frameIndex; index-1 is wrong for non-move frames. */
export function analysisMoveForFrame(report: AnalysisReportDto | null, frame: ReplayFrameDto): AnalysisMoveDto | null {
  if (!report) return null;
  if (typeof frame.moveNumber === "number") {
    const byPly = report.moves.find((move) => move.moveNumber === frame.moveNumber && move.move);
    if (byPly) return byPly;
  }
  const exact = report.moves.find((move) => move.frameIndex === frame.frameIndex && move.move);
  if (exact) return exact;
  if (frame.moveNumber === null) return null;
  return report.moves.find((move) => move.moveNumber === frame.moveNumber && move.move) ?? null;
}

/** Null scores become gaps instead of being drawn as zero. */
export function analysisCurve(report: AnalysisReportDto | null): CurvePoint[] {
  const source = report?.curve ?? report?.moves ?? [];
  return source.map((point, index) => {
    const raw = "loss" in point ? point.loss : null;
    return {
      x: "frameIndex" in point && typeof point.frameIndex === "number" ? point.frameIndex : index,
      y: typeof raw === "number" && Number.isFinite(raw) ? raw : null,
    };
  });
}

export function downloadFileName(code: string): string {
  const safe = code.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || "replay";
  return `junqi-${safe}.json`;
}

export function canDownload(replay: ReplayDto): boolean {
  return replay.completed && !replay.live;
}

export function replayLabel(replay: ReplayDto, index: number): string {
  const frame = frameAt(replay, index);
  if (!frame) return "无棋谱";
  const step = frame.moveNumber === null ? "非着法事件" : `第 ${frame.moveNumber} 步`;
  return `${index === 0 ? "开局" : step} · ${index + 1}/${replay.frames.length}`;
}

export function analysisSummary(report: AnalysisReportDto | null): string {
  if (!report) return ANALYSIS_STATUS_TEXT.missing;
  const analyzed = report.coverage?.analyzedMoves
    ?? report.moves.filter((move) => move.status === "analyzed").length;
  const total = report.coverage?.totalMoves ?? finiteNumber(report.summary?.totalMoves) ?? report.moves.length;
  const blunders = report.blunders?.length ?? 0;
  return `${ANALYSIS_STATUS_TEXT[report.status]} · ${analyzed}/${total} 步 · 关键失误 ${blunders}${report.error ? ` · ${report.error}` : ""}`;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nestedScore(value: unknown): number | null {
  return finiteNumber(record(value)?.score);
}

/** Map the server's ply-based report onto the replay's frameIndex-based DTO. */
export function normalizeAnalysisReport(raw: unknown): AnalysisReportDto | null {
  const source = record(raw);
  if (!source) return null;
  const rawMoves = Array.isArray(source.moves) ? source.moves : [];
  let unanalyzed = 0;
  const moves: AnalysisMoveDto[] = rawMoves.map((value, index) => {
    const item = record(value) ?? {};
    const analysis = record(item.analysis);
    const errorClass = typeof analysis?.errorClass === "string" ? analysis.errorClass : "";
    const status: AnalysisMoveDto["status"] = errorClass === "unanalyzed"
      ? "unanalyzed"
      : errorClass === "unknown" ? "unknown" : "analyzed";
    if (status === "unanalyzed") unanalyzed += 1;
    const frameIndex = finiteNumber(item.frameIndex);
    const moveNumber = finiteNumber(item.ply) ?? finiteNumber(item.moveNumber);
    const from = typeof item.from === "string" ? item.from : null;
    const to = typeof item.to === "string" ? item.to : null;
    return {
      frameIndex: frameIndex ?? -1,
      moveNumber,
      move: from && to ? { from, to } : undefined,
      score: nestedScore(analysis?.actual),
      bestScore: nestedScore(analysis?.best),
      loss: finiteNumber(analysis?.scoreLoss),
      status,
      explanation: typeof analysis?.explanation === "string" ? analysis.explanation : undefined,
      samples: finiteNumber(analysis?.samples) ?? undefined,
      depth: finiteNumber(analysis?.depth) ?? undefined,
      candidates: Array.isArray(analysis?.candidates) ? analysis.candidates.flatMap((candidate) => {
        const entry = record(candidate);
        const candidateMove = record(entry?.move);
        if (typeof candidateMove?.from !== "string" || typeof candidateMove.to !== "string") return [];
        return [{ move: { from: candidateMove.from, to: candidateMove.to }, score: finiteNumber(entry?.score) }];
      }) : undefined,
    };
  });
  const curve = Array.isArray(source.curve) ? source.curve.flatMap((value) => {
    const point = record(value);
    if (!point) return [];
    return [{
      frameIndex: finiteNumber(point.frameIndex) ?? undefined,
      ply: finiteNumber(point.ply) ?? undefined,
      loss: finiteNumber(point.loss),
    }];
  }) : undefined;
  const blunders = Array.isArray(source.blunders) ? source.blunders.flatMap((value) => {
    const item = record(value);
    if (!item) return [];
    return [{
      frameIndex: finiteNumber(item.frameIndex) ?? undefined,
      ply: finiteNumber(item.ply) ?? undefined,
      seat: typeof item.seat === "string" ? item.seat : undefined,
      errorClass: typeof item.errorClass === "string" ? item.errorClass : undefined,
      loss: finiteNumber(item.loss) ?? undefined,
      explanation: typeof item.explanation === "string" ? item.explanation : undefined,
    }];
  }) : undefined;
  const warnings = Array.isArray(source.warnings) ? source.warnings.map(String).join(" ") : "";
  const warningCodes = Array.isArray(source.warningCodes) ? source.warningCodes.map(String) : [];
  const validStatus: AnalysisReportDto["status"][] = [...ANALYSIS_STATUSES];
  const reported = validStatus.find((status) => status === source.status);
  const partialCodes: readonly string[] = ANALYSIS_WARNING_CODES;
  const status = reported ?? (typeof source.error === "string" ? "failed"
    : warningCodes.some(code => partialCodes.includes(code)) || warnings.includes("预算耗尽")
      || warnings.includes("旧棋谱缺少逐帧索引") || /局面帧\(\d+\)少于棋步/.test(warnings) ? "partial"
      : moves.length ? "ready" : "missing");
  const reportedCoverage = record(source.coverage);
  const coverage = reportedCoverage && Number.isFinite(reportedCoverage.totalMoves)
    ? {
      analyzedMoves: finiteNumber(reportedCoverage.analyzedMoves) ?? moves.length - unanalyzed,
      totalMoves: finiteNumber(reportedCoverage.totalMoves) ?? moves.length,
      limited: reportedCoverage.limited === true,
    }
    : undefined;
  return {
    code: typeof source.code === "string" ? source.code : "",
    status,
    moves,
    warningCodes,
    coverage,
    error: typeof source.error === "string" ? source.error : warnings || undefined,
    curve,
    blunders,
    summary: {
      totalMoves: finiteNumber(record(source.summary)?.totalMoves) ?? moves.length,
      analyzedMoves: moves.length - unanalyzed,
    },
  };
}
