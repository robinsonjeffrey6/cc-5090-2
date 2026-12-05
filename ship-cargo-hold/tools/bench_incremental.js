/* 增量矩 vs 全船重算 基准脚本：node tools/bench_incremental.js
 * 同一拖动工作负载分别跑两条路径：
 *   full：每个 pointermove 都对全船 boxes 做 fragments→moments→attitude→drafts（热点旧实现）
 *   inc ：每个 pointermove 只对单个货箱做一阶矩增量更新，再读 attitude/drafts
 * 输出各样本量下的每步耗时、总耗时、吃水姿态最大误差，并把四点固定小货舱的基准开销落盘。
 */
const fs = require('fs');
const path = require('path');
const P = require('../src/physics.js');

const SIZES = [4, 16, 64, 256, 1024];
const STEPS_PER_BOX = 12;
const ROUNDS = 5;

function cloneBox(b) { return JSON.parse(JSON.stringify(b)); }
function makeBoxes(n) {
  const boxes = [];
  for (let i = 0; i < n; i++) {
    boxes.push({
      id: 'E' + i, label: '货箱' + i, mass: 4 + (i % 5),
      x: 2 + (i % 4) * 2, y: i % 2 ? -1.2 : 1.2,
      attached: null, halfW: 0.6, transfer: null
    });
  }
  return boxes;
}

// 生成统一的拖动序列：每箱 12 步跨舱（含反向抖动），首尾各箱参数对两条路径完全相同
function planMoves(boxes) {
  const moves = [];
  boxes.forEach((b, idx) => {
    const toY = b.y < 0 ? 3 : -3;
    for (let k = 1; k <= STEPS_PER_BOX; k++) {
      let p = k / STEPS_PER_BOX;
      if (k === STEPS_PER_BOX - 2) p -= 0.08;   // 中途反向抖动一次
      const cy = b.y + (toY - b.y) * p;
      moves.push({ id: b.id, x: b.x, cy, toY, first: k === 1 });
    }
  });
  return moves;
}

function runFull(boxes0, moves) {
  const state = { boxes: boxes0.map(cloneBox) };
  const aimed = {};
  const t0 = process.hrtime.bigint();
  moves.forEach((mv) => {
    const b = P.findBox(state, mv.id);
    if (!b.transfer) b.transfer = { fromY: b.y, toY: mv.toY, p: 0 };
    else if (aimed[b.id] === undefined) { b.transfer.toY = mv.toY; aimed[b.id] = 1; }
    P.updateTransfer(state, b.id, mv.cy);
    const a = P.attitude(state, 'progress');
    const d = P.drafts(state, 'progress');
    void a; void d; // 全量路径每帧都要产出姿态与吃水，保持与增量路径同口径
  });
  const ns = Number(process.hrtime.bigint() - t0);
  return { ns, state };
}

function runIncremental(boxes0, moves) {
  const state = { boxes: boxes0.map(cloneBox) };
  const acc = P.createAccumulator(state, 'progress');
  const aimed = {};
  let maxDiff = 0, maxDraftDiff = 0;
  const t0 = process.hrtime.bigint();
  moves.forEach((mv) => {
    const b = P.findBox(state, mv.id);
    if (!b.transfer) b.transfer = { fromY: b.y, toY: mv.toY, p: 0 };
    else if (aimed[b.id] === undefined) { b.transfer.toY = mv.toY; aimed[b.id] = 1; }
    P.updateTransfer(state, b.id, mv.cy);
    acc.updateBox(b);
    const r = acc.verify(state);   // 误差采集本身不计入增量耗时（见下方纯计时轮）
    maxDiff = Math.max(maxDiff, r.diffs.heelDeg, r.diffs.trimDeg);
    maxDraftDiff = Math.max(maxDraftDiff,
      r.diffs['draft.portBow'], r.diffs['draft.stdBow'], r.diffs['draft.portStern'], r.diffs['draft.stdStern']);
  });
  const nsVerifyIncluded = Number(process.hrtime.bigint() - t0);
  // 纯增量计时（不含全量 verify），代表热点真实开销
  const state2 = { boxes: boxes0.map(cloneBox) };
  const acc2 = P.createAccumulator(state2, 'progress');
  const aimed2 = {};
  const t1 = process.hrtime.bigint();
  moves.forEach((mv) => {
    const b = P.findBox(state2, mv.id);
    if (!b.transfer) b.transfer = { fromY: b.y, toY: mv.toY, p: 0 };
    else if (aimed2[b.id] === undefined) { b.transfer.toY = mv.toY; aimed2[b.id] = 1; }
    P.updateTransfer(state2, b.id, mv.cy);
    acc2.updateBox(b);
    acc2.attitude(); acc2.drafts();
  });
  const ns = Number(process.hrtime.bigint() - t1);
  return { ns, nsVerifyIncluded, maxDiff, maxDraftDiff, state, state2 };
}

function median(xs) { const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }

const rows = [];
SIZES.forEach((size) => {
  const boxes = makeBoxes(size);
  const moves = planMoves(boxes);
  const fullNs = [], incNs = [];
  let last = null;
  for (let r = 0; r < ROUNDS; r++) {
    const f = runFull(boxes, moves);
    const i = runIncremental(boxes, moves);
    fullNs.push(f.ns); incNs.push(i.ns);
    last = i;
  }
  const fn = median(fullNs), inn = median(incNs);
  rows.push({
    boxes: size,
    pointerMoves: moves.length,
    fullTotalNs: fn,
    incrementalTotalNs: inn,
    fullNsPerMove: Math.round(fn / moves.length),
    incrementalNsPerMove: Math.round(inn / moves.length),
    speedup: Number((fn / inn).toFixed(2)),
    maxAttitudeDiffDeg: last.maxDiff,
    maxDraftDiffM: last.maxDraftDiff,
    verifyIncludedTotalNs: last.nsVerifyIncluded
  });
});

// 四点固定小货舱基准开销：真实局面 4 箱，记录一次完整跨舱拖动序列
const fourPoint = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scenarios', 'four_point_cargo.json'), 'utf8'));
const fpBoxes = fourPoint.boxes.map(cloneBox);
const fpMoves = planMoves(fpBoxes);
const fpRounds = [];
for (let r = 0; r < ROUNDS; r++) {
  fpRounds.push({ full: runFull(fpBoxes, fpMoves).ns, incremental: runIncremental(fpBoxes, fpMoves).ns });
}
const fpVerify = runIncremental(fpBoxes, fpMoves);
const baseline = {
  scenario: 'four_point_cargo',
  recordedAt: new Date().toISOString(),
  boxes: fpBoxes.length,
  pointerMoves: fpMoves.length,
  rounds: ROUNDS,
  medianFullTotalNs: median(fpRounds.map((x) => x.full)),
  medianIncrementalTotalNs: median(fpRounds.map((x) => x.incremental)),
  fullNsPerMove: Math.round(median(fpRounds.map((x) => x.full)) / fpMoves.length),
  incrementalNsPerMove: Math.round(median(fpRounds.map((x) => x.incremental)) / fpMoves.length),
  speedup: Number((median(fpRounds.map((x) => x.full)) / median(fpRounds.map((x) => x.incremental))).toFixed(2)),
  maxAttitudeDiffDeg: fpVerify.maxDiff,
  maxDraftDiffM: fpVerify.maxDraftDiff,
  note: '同一拖动序列下全船重算与增量矩的中位耗时；误差为增量路径相对全量求和的最大偏差。'
};

const outDir = path.join(__dirname, '..', 'benchmarks');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'four_point_baseline.json'), JSON.stringify(baseline, null, 2) + '\n');
fs.writeFileSync(path.join(outDir, 'incremental_benchmark.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), rounds: ROUNDS, rows }, null, 2) + '\n');

console.log('== 吃水姿态示意热点：全船重算 vs 增量矩（中位耗时，5 轮）==');
console.log('箱数  拖动帧   全量ns/帧   增量ns/帧   加速比   姿态最大误差(°)   吃水最大误差(m)');
rows.forEach((r) => {
  console.log(
    String(r.boxes).padStart(4) + '  ' +
    String(r.pointerMoves).padStart(5) + '   ' +
    String(r.fullNsPerMove).padStart(9) + '   ' +
    String(r.incrementalNsPerMove).padStart(9) + '   ' +
    String(r.speedup).padStart(5) + 'x   ' +
    String(r.maxAttitudeDiffDeg).padStart(14) + '   ' +
    String(r.maxDraftDiffM).padStart(14)
  );
});
console.log('\n== 四点固定小货舱基准（scenarios/four_point_cargo.json，已落盘 benchmarks/four_point_baseline.json）==');
console.log(JSON.stringify(baseline, null, 2));
