/* 练习场景脚本：快速拖箱穿过中心线再撤回，核对最终倾斜方向。
 * 运行：node tools/drag_across_centerline.js
 * 同时用增量矩与全船重算两条路径记录横倾/纵倾/四角吃水/固定点，便于人工复核。
 */
const fs = require('fs');
const path = require('path');
const P = require('../src/physics.js');

const scn = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scenarios', 'four_point_cargo.json'), 'utf8'));
const state = { boxes: scn.boxes.map((b) => JSON.parse(JSON.stringify(b))) };
state.boxes.forEach((b) => { b.halfW = b.halfW || 0.6; b.transfer = null; });
const acc = P.createAccumulator(state, 'progress');

function row(tag) {
  const v = acc.verify(state);
  const a = v.incremental, f = v.full, d = v.draftsIncremental;
  return {
    阶段: tag,
    增量横倾deg: a.heelDeg, 全量横倾deg: f.heelDeg,
    增量纵倾deg: a.trimDeg, 全量纵倾deg: f.trimDeg,
    左前吃水: d.portBow, 右前吃水: d.stdBow, 左后吃水: d.portStern, 右后吃水: d.stdStern,
    固定点: v.fixedPointIds.join('/') || '无',
    最大偏差: v.maxDiff,
    倾斜方向: a.heelDeg < -1e-9 ? '左舷沉' : (a.heelDeg > 1e-9 ? '右舷沉' : '无横倾')
  };
}

const trace = [];
trace.push(row('初始（四箱全在左舷舱门）'));

// 快速拖动 B1 穿过中心线到右舷（合并 24 个 pointermove 为增量更新）
P.beginTransfer(state, 'B1', 3);
for (let i = 1; i <= 24; i++) {
  P.updateTransfer(state, 'B1', -1.2 + 4.2 * i / 24);
  acc.updateBox(state.boxes[0]);
}
trace.push(row('快速拖到右舷（已穿过 y=0 中心线）'));

// 沿原路快速撤回：p 回退到 0，再结束搬运
for (let i = 24; i >= 0; i--) {
  P.updateTransfer(state, 'B1', -1.2 + 4.2 * i / 24);
  acc.updateBox(state.boxes[0]);
}
P.endTransfer(state, 'B1');
acc.updateBox(state.boxes[0]);
trace.push(row('撤回后（B1 回到左舷原位）'));

const start = trace[0], end = trace[trace.length - 1];
const directionRestored = end.增量横倾deg === start.增量横倾deg && end.倾斜方向 === start.倾斜方向;
const allConsistent = trace.every((r) => r.最大偏差 < 1e-9 &&
  r.增量横倾deg === r.全量横倾deg && r.增量纵倾deg === r.全量纵倾deg);

console.log('== 快速拖箱穿过中心线并撤回（four_point_cargo，B1）==');
console.table(trace);
console.log('最终倾斜方向：', end.倾斜方向, '（初始：', start.倾斜方向 + '）');
console.log('方向核对：', directionRestored ? '通过 ✓ 撤回后回到左舷沉' : '失败 ✗');
console.log('增量 vs 全量全程一致：', allConsistent ? '通过 ✓ 零偏差' : '失败 ✗');

const outDir = path.join(__dirname, '..', 'benchmarks');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'drag_across_centerline.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), directionRestored, allConsistent, trace }, null, 2) + '\n');
if (!directionRestored || !allConsistent) process.exit(1);
