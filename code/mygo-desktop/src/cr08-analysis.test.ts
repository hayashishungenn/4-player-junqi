import { describe, expect, it } from "bun:test";
import { NodeAdapter } from "./adapters/node";
import { analysisCurve, analysisMoveForFrame, analysisSummary, normalizeAnalysisReport, normalizeReplay } from "./u08-replay-model";
import { goContractSample } from "./fixtures/go-contract";
import type { ReplayDto } from "./dto";

const serverReport = {
  code: "CR0802",
  perspective: { analysis: "dark", truth: "open" },
  moves: [
    { ply: 1, frameIndex: 7, seat: "north", from: "e1", to: "n1",
      analysis: { ok: true, actual: { score: 110 }, best: { score: 130 }, scoreLoss: 20, errorClass: "mistake", samples: 4, depth: 3, explanation: "错失较好着法" } },
    { ply: 2, frameIndex: 9, seat: "east", from: "n1", to: "e1",
      analysis: { ok: false, errorClass: "unanalyzed", explanation: "预算耗尽", scoreLoss: null } },
  ],
  curve: [
    { ply: 1, frameIndex: 7, loss: 20 },
    { ply: 2, frameIndex: 9, loss: null },
  ],
  blunders: [{ ply: 1, frameIndex: 7, seat: "north", errorClass: "mistake", loss: 20, explanation: "错失较好着法" }],
  summary: { totalMoves: 2, perSeat: {}, errorOrder: [] },
  warnings: ["整局计算预算耗尽，1 步未完成分析。"],
};

describe("CR-08 复盘评分对齐", () => {
  it("把服务端 ply 报告映射为 frameIndex 报告的 DTO", () => {
    const report = normalizeAnalysisReport(serverReport);
    expect(report).not.toBeNull();
    expect(report!.status).toBe("partial");
    expect(report!.moves[0]?.frameIndex).toBe(7);
    expect(report!.moves[0]?.moveNumber).toBe(1);
    expect(report!.moves[0]?.move).toEqual({ from: "e1", to: "n1" });
    expect(report!.moves[0]?.score).toBe(110);
    expect(report!.moves[0]?.bestScore).toBe(130);
    expect(report!.moves[0]?.loss).toBe(20);
    expect(report!.moves[0]?.status).toBe("analyzed");
    expect(report!.moves[1]?.status).toBe("unanalyzed");
    expect(report!.summary?.analyzedMoves).toBe(1);
    expect(report!.blunders?.[0]?.frameIndex).toBe(7);
    expect(analysisSummary(report)).toContain("1/2 步");
  });

  it("非走子帧插在中间时仍按 frameIndex 对齐，不取 index-1", () => {
    const report = normalizeAnalysisReport(serverReport)!;
    const sample = goContractSample("CR0802");
    const base = sample.replay as ReplayDto;
    const replay: ReplayDto = {
      ...base,
      frames: [
        { frameIndex: 0, moveNumber: null, time: 0, state: base.frames[0]!.state },
        { frameIndex: 7, moveNumber: 1, time: 10, state: base.frames[1]!.state },
        { frameIndex: 8, moveNumber: null, time: 20, state: base.frames[0]!.state },
      ],
    };
    expect(analysisMoveForFrame(report, replay.frames[1]!)?.move?.from).toBe("e1");
    expect(analysisMoveForFrame(report, replay.frames[2]!)).toBeNull();
    expect(analysisMoveForFrame(report, replay.frames[0]!)).toBeNull();
    expect(analysisCurve(report)).toEqual([{ x: 7, y: 20 }, { x: 9, y: null }]);
  });

  it("服务端原始帧只有 time/state 时仍能按 ply 对齐评分", () => {
    const report = normalizeAnalysisReport(serverReport)!;
    const base = goContractSample("CR0803").replay as ReplayDto;
    const raw = {
      code: "CR0803",
      completed: true,
      winner: null,
      frames: [
        { time: 1, state: base.frames[0]!.state },
        { time: 2, state: { ...base.frames[1]!.state, lastMove: { from: "e1", to: "n1", ply: 1 } as { from: string; to: string } } },
        { time: 3, state: { ...base.frames[0]!.state, lastMove: { from: "e1", to: "n1", ply: 1 } as { from: string; to: string } } },
      ],
    };
    const replay = normalizeReplay(raw)!;
    expect(replay.frames.map((frame) => [frame.frameIndex, frame.moveNumber])).toEqual([[0, null], [1, 1], [2, null]]);
    expect(analysisMoveForFrame(report, replay.frames[1]!)?.move?.from).toBe("e1");
    expect(analysisMoveForFrame(report, replay.frames[2]!)).toBeNull();
  });

  it("Node 适配器读取真实棋谱形状，旧棋谱告警标记为部分分析", async () => {
    const raw = { code: "CR0804", completed: true, winner: null, frames: [{ time: 1, state: { pieces: [], turn: null, phase: "setup", lastMove: null, players: [] } }] };
    const adapter = new NodeAdapter({
      fetch: async (input) => {
        if (input.includes("/replay")) return new Response(JSON.stringify(raw), { status: 200, headers: { "content-type": "application/json" } });
        return new Response(JSON.stringify({ ...serverReport, warnings: ["旧棋谱缺少逐帧索引且含非走子帧，评分可能对应错误局面。"] }), { status: 200, headers: { "content-type": "application/json" } });
      },
      createSocket: () => { throw new Error("不应创建 socket"); },
    });
    const replay = await adapter.requestReplay("CR0804", true);
    expect(replay.frames[0]?.frameIndex).toBe(0);
    expect(replay.frames[0]?.moveNumber).toBeNull();
    expect((await adapter.requestAnalysis("CR0804")).status).toBe("partial");
  });

  it("Node 适配器把真实报告形状转成同一 DTO", async () => {
    const adapter = new NodeAdapter({
      fetch: async (input) => {
        expect(input).toBe("/api/rooms/CR0802/analysis");
        return new Response(JSON.stringify(serverReport), { status: 200, headers: { "content-type": "application/json" } });
      },
      createSocket: () => { throw new Error("不应创建 socket"); },
    });
    const report = await adapter.requestAnalysis("CR0802");
    expect(report.code).toBe("CR0802");
    expect(report.moves[0]?.frameIndex).toBe(7);
    expect(report.status).toBe("partial");
  });
});
