import { describe, expect, it } from "bun:test";
import { goContractSample } from "./fixtures/go-contract";
import type { AnalysisReportDto, ReplayDto } from "./dto";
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

const sample = goContractSample("RP1234");
const replay = sample.replay as ReplayDto;

describe("U08 复盘、时间轴与分析模型", () => {
  it("帧索引与着法编号分开显示，非着法帧有明确标签", () => {
    expect(frameAt(replay, 0)?.frameIndex).toBe(0);
    expect(frameAt(replay, 99)).toBeNull();
    expect(replayLabel(replay, 0)).toContain("开局");
    expect(replayLabel(replay, 1)).toContain("第 1 步");
    const withGap: ReplayDto = {
      ...replay,
      frames: [
        { frameIndex: 0, moveNumber: null, time: 0, state: replay.frames[0]!.state },
        { frameIndex: 7, moveNumber: 1, time: 10, state: replay.frames[1]!.state },
        { frameIndex: 9, moveNumber: null, time: 20, state: replay.frames[0]!.state },
      ],
    };
    expect(replayLabel(withGap, 2)).toContain("非着法事件");
  });

  it("分析按 frameIndex 对齐，缺帧不回退到 index-1", () => {
    const report: AnalysisReportDto = {
      code: "RP1234",
      status: "ready",
      moves: [
        { frameIndex: 7, moveNumber: 1, move: { from: "e1", to: "n1" }, score: 120, bestScore: 130, loss: 10, status: "analyzed" },
      ],
    };
    const withGap: ReplayDto = {
      ...replay,
      frames: [
        { frameIndex: 0, moveNumber: null, time: 0, state: replay.frames[0]!.state },
        { frameIndex: 7, moveNumber: 1, time: 10, state: replay.frames[1]!.state },
        { frameIndex: 9, moveNumber: null, time: 20, state: replay.frames[0]!.state },
      ],
    };
    expect(analysisMoveForFrame(report, withGap.frames[1]!)?.move?.from).toBe("e1");
    expect(analysisMoveForFrame(report, withGap.frames[2]!)).toBeNull();
    expect(analysisMoveForFrame(report, withGap.frames[0]!)).toBeNull();
  });

  it("曲线把缺失分差保留为空洞而不是画成零", () => {
    const report: AnalysisReportDto = {
      code: "RP1234",
      status: "partial",
      moves: [],
      curve: [{ loss: 10 }, { loss: null }, { loss: 30 }],
    };
    expect(analysisCurve(report)).toEqual([{ x: 0, y: 10 }, { x: 1, y: null }, { x: 2, y: 30 }]);
    expect(analysisCurve(null)).toEqual([]);
  });

  it("完整终局才允许下载，文件名只保留受控字符", () => {
    expect(canDownload({ ...replay, completed: true, live: false })).toBeTruthy();
    expect(canDownload({ ...replay, completed: false, live: true })).toBeFalsy();
    expect(canDownload({ ...replay, completed: true, live: true })).toBeFalsy();
    expect(downloadFileName("../RP-1234?.json")).toBe("junqi-RP-1234json.json");
  });

  it("分析状态区分未生成、分析中、部分完成、失败与完成", () => {
    expect(ANALYSIS_STATUS_TEXT.missing).toContain("尚未");
    expect(analysisSummary(null)).toContain("尚未");
    expect(analysisSummary({ code: "RP1234", status: "pending", moves: [] })).toContain("进行中");
    expect(analysisSummary({ code: "RP1234", status: "failed", moves: [], error: "预算耗尽" })).toContain("预算耗尽");
    const ready: AnalysisReportDto = {
      code: "RP1234",
      status: "ready",
      moves: [
        { frameIndex: 0, status: "analyzed", loss: 1 },
        { frameIndex: 1, status: "unknown", loss: null },
      ],
      blunders: [{ frameIndex: 0, errorClass: "blunder" }],
      summary: { totalMoves: 2, analyzedMoves: 1 },
    };
    expect(analysisSummary(ready)).toContain("1/2 步");
    expect(analysisSummary(ready)).toContain("关键失误 1");
  });
});
