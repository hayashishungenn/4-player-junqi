import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeReplay, projectFrame } from '../bots/engine/replay-analysis.js';

const piece = (id, owner, type, position, extra = {}) => ({
  id, owner, type, position, revealed: true, moved: type !== 'flag' && type !== 'mine',
  initialPosition: position, ...extra,
});
const frame = (pieces, turn) => ({ time: 1, state: { pieces, turn, phase: 'playing', lastMove: null, players: [] } });

function winningReplay(revealed = true) {
  const open = [
    piece('a', 'north', 'engineer', 'south-4-1'),
    piece('own', 'north', 'flag', 'north-5-1'),
    piece('f', 'south', 'flag', 'south-5-1', { revealed }),
    piece('enemy', 'south', 'army', 'north-4-1', { revealed }),
  ];
  const after = [
    { ...open[0], position: 'south-5-1' }, open[1],
    { ...open[2], position: null, revealed: true }, open[3],
  ];
  return {
    version: 1, code: 'TEST01', mode: 'ffa', winner: 'north', completed: true, startedAt: 1,
    frames: [frame(open, 'north'), frame(after, 'south')],
    logs: [{ kind: 'move', seat: 'north', username: 'alice', from: 'south-4-1', to: 'south-5-1',
      attacker: { id: 'a', type: 'engineer' }, defender: { id: 'f', type: 'flag', owner: 'south' },
      outcome: 'attacker', engineerTurn: false, path: ['south-4-1', 'south-5-1'] }],
  };
}

test('旧棋谱缺少逐帧索引且含非走子帧时给出告警', () => {
  const replay = winningReplay();
  assert.ok(replay.frames.length > replay.logs.length, '样本应含非走子帧');
  const report = analyzeReplay(replay, { budgetMs: 50, mode: 'ffa', seed: 3 });
  assert.ok(report.warnings.some(warning => warning.includes('旧棋谱缺少逐帧索引')),
    `应提示评分可能错位，实际告警：${JSON.stringify(report.warnings)}`);
});

test('projectFrame 把对手暗子隐藏，己方与已公开子保留', () => {
  const replay = winningReplay(false);
  const view = projectFrame(replay.frames[0].state, 'north', 'ffa', ['north', 'south']);
  const own = view.pieces.find(p => p.id === 'own');
  const hidden = view.pieces.find(p => p.id === 'f');
  assert.equal(own.type, 'flag');
  assert.equal(hidden.type, null);
  assert.equal(view.records.find(p => p.id === 'a').type, 'engineer');
});

test('完整复盘报告：结构、评分曲线、明棋事实、视角标注', () => {
  const report = analyzeReplay(winningReplay(), { budgetMs: 350, seed: 3, mode: 'ffa' });
  assert.equal(report.summary.totalMoves, 1);
  assert.equal(report.moves.length, 1);
  assert.equal(report.curve.length, 1);
  assert.deepEqual(report.perspective, { analysis: 'dark', truth: 'open' });
  const move = report.moves[0];
  assert.equal(move.ply, 1);
  assert.equal(move.seat, 'north');
  assert.equal(move.analysis.best.from, 'south-4-1');
  assert.equal(move.analysis.best.to, 'south-5-1');
  assert.equal(move.analysis.errorClass, 'best');
  assert.equal(move.truth.defender.type, 'flag');
  assert.equal(move.truth.outcome, 'attacker');
  assert.ok(report.summary.perSeat.north.best >= 1);
  assert.ok(report.calibrationNote.includes('不是胜率'));
});

test('视角分离：分析字段不含真实兵种，明棋事实字段保留', () => {
  const report = analyzeReplay(winningReplay(false), { budgetMs: 300, seed: 5, mode: 'ffa' });
  const move = report.moves[0];
  const analysisText = JSON.stringify(move.analysis);
  assert.ok(!analysisText.includes('flag'), '分析字段不得出现真实兵种 flag');
  assert.ok(!analysisText.includes('engineer'), '分析字段不得出现真实兵种 engineer');
  assert.equal(move.truth.defender.type, 'flag', '明棋事实应保留真实兵种');
});

test('失误被标注进关键失误列表', () => {
  const replay = winningReplay();
  replay.logs[0].from = 'south-4-1';
  replay.logs[0].to = 'south-4-0'; // 离开夺旗点
  const report = analyzeReplay(replay, { budgetMs: 400, seed: 7, mode: 'ffa' });
  assert.equal(report.moves[0].analysis.errorClass, 'blunder');
  assert.equal(report.blunders.length, 1);
  assert.equal(report.blunders[0].ply, 1);
});

test('空棋谱稳健返回', () => {
  const report = analyzeReplay({ version: 1, frames: [], logs: [] }, { budgetMs: 50 });
  assert.equal(report.summary.totalMoves, 0);
  assert.equal(report.moves.length, 0);
  assert.ok(report.warnings.some(w => w.includes('没有局面帧')));
});

test('已淘汰座位的死子留在帧里也不会让整局分析抛异常', () => {
  const replay = winningReplay();
  replay.frames[0].state.players = [{ seat: 'north' }, { seat: 'south', eliminated: true }];
  replay.frames[0].state.pieces.push(piece('dead', 'south', 'bomb', null, { revealed: false }));
  const report = analyzeReplay(replay, { budgetMs: 250, mode: 'ffa', seed: 13 });
  assert.equal(report.moves.length, 1);
  assert.notEqual(report.moves[0].analysis.errorClass, 'unknown');
});

test('报告带机器可读状态、告警码与覆盖度', () => {
  const complete = winningReplay();
  complete.frames = [complete.frames[0]];
  complete.logs[0].frameIndex = 0;
  const ready = analyzeReplay(complete, { budgetMs: 350, mode: 'ffa', seed: 3 });
  assert.equal(ready.status, 'ready');
  assert.deepEqual(ready.warningCodes, []);
  assert.equal(ready.coverage.limited, false);
  assert.equal(ready.coverage.totalMoves, 1);
  const partial = analyzeReplay(winningReplay(), { budgetMs: 50, mode: 'ffa', seed: 3 });
  assert.ok(['ready', 'partial'].includes(partial.status));
  assert.ok(Array.isArray(partial.warningCodes));
  const missing = analyzeReplay({ version: 1, frames: [], logs: [] }, { budgetMs: 10 });
  assert.equal(missing.status, 'missing');
  assert.ok(missing.warningCodes.includes('missing-frames'));
  assert.equal(missing.coverage.limited, false);
});

test('未比较步产生告警码、状态 partial 且从已分析步数扣除', () => {
  const replay = winningReplay();
  replay.frames = [replay.frames[0]];
  replay.logs[0].frameIndex = 0;
  // 己方军旗不能移动：走子记录与局面帧不匹配，采样能完成但无法比较实战着法。
  replay.logs[0].from = 'north-5-1';
  replay.logs[0].to = 'north-4-1';
  const report = analyzeReplay(replay, { budgetMs: 600, mode: 'ffa', seed: 3 });
  const move = report.moves[0];
  assert.equal(move.analysis.ok, false);
  assert.equal(move.analysis.errorClass, 'unanalyzed');
  assert.ok(move.analysis.samples > 0, '应已采样，才能与预算耗尽区分');
  assert.ok(report.warningCodes.includes('uncompared-move'));
  assert.ok(report.warnings.some(w => w.includes('未能比较实战着法')));
  assert.ok(!report.warningCodes.includes('budget-exhausted'), '不应误报为预算耗尽');
  assert.deepEqual(Object.keys(report.coverage).sort(), ['analyzedMoves', 'limited', 'totalMoves']);
  assert.equal(report.coverage.analyzedMoves, 0);
  assert.equal(report.coverage.totalMoves, 1);
  assert.equal(report.coverage.limited, true);
  assert.equal(report.status, 'partial');
});
