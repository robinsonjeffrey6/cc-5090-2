/* 练习场景脚本：两组等重货分置船尾两侧，用增量矩复核“横倾抵消、纵倾保留”。
 * 运行：node tools/stern_pair_check.js
 */
const fs = require('fs');
const path = require('path');
const P = require('../src/physics.js');

const scn = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scenarios', 'stern_pair.json'), 'utf8'));
const state = { boxes: scn.boxes.map((b) => JSON.parse(JSON.stringify(b))) };
state.boxes.forEach((b) => { b.halfW = b.halfW || 0.6; b.transfer = null; });
const acc = P.createAccumulator(state, 'progress');
const v = acc.verify(state);
const a = v.incremental;

const heelCanceled = Math.abs(a.heelDeg) < 1e-9 && Math.abs(a.My) < 1e-9;
const trimKept = Math.abs(a.trimDeg) > 1e-6 && a.trimM === 400 - 100 * P.SHIP.LCF;
const fixedOk = JSON.stringify(v.fixedPointIds) === JSON.stringify(['P2', 'S2']);

const result = {
  scenario: 'stern_pair',
  增量姿态: a,
  全量姿态: v.full,
  四角吃水_增量: v.draftsIncremental,
  固定点: v.fixedPointIds,
  最大偏差: v.maxDiff,
  横倾抵消: heelCanceled,
  纵倾保留: trimKept,
  固定点正确: fixedOk,
  满足既有要求: heelCanceled && trimKept && fixedOk && v.ok
};
console.log('== 船尾等重对置：增量矩复核横倾抵消 / 纵倾保留 ==');
console.log(JSON.stringify(result, null, 2));

const outDir = path.join(__dirname, '..', 'benchmarks');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'stern_pair_check.json'), JSON.stringify(result, null, 2) + '\n');
if (!result.满足既有要求) process.exit(1);
console.log('\n结论：满足既有要求（横倾抵消而纵倾保留）✓');
