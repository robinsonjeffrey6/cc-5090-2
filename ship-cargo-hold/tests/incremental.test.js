/* 增量一阶质量矩累加器测试：node tests/incremental.test.js
 * 覆盖：基准与全量一致、快速拖动合并为增量更新、撤回长链逐箱回退、
 *       快速拖箱穿过中心线再撤回的倾斜方向、增删货物、等重对置、扩样耗时与误差。
 */
const assert = require('assert');
const P = require('../src/physics.js');

let n = 0;
function ok(name, cond, extra) {
  assert.ok(cond, name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''));
  console.log('  [PASS]', name); n++;
}

function cloneBox(b) { return JSON.parse(JSON.stringify(b)); }
function freshState(boxes) { return { boxes: boxes.map(cloneBox) }; }

// 1) 基准：累加器初始化即与全量求和逐项相等（含固定点清单）
const baseBoxes = [
  { id: 'B1', label: 'b1', mass: 12, x: 3, y: -1.2, attached: null, halfW: .6, transfer: null },
  { id: 'B2', label: 'b2', mass: 8,  x: 5, y: -1.2, attached: null, halfW: .6, transfer: null },
  { id: 'B3', label: 'b3', mass: 10, x: 7, y: -1.2, attached: null, halfW: .6, transfer: null },
  { id: 'B4', label: 'b4', mass: 6,  x: 9, y: -1.2, attached: null, halfW: .6, transfer: null }
];
const st = freshState(baseBoxes);
const acc = P.createAccumulator(st, 'progress');
let v = acc.verify(st);
ok('四点固定小货舱基准：增量与全量零偏差', v.ok && v.maxDiff < 1e-9, { maxDiff: v.maxDiff });
ok('基准总重一致（空船 80 + 货 36 = 116）', acc.totalMass() === P.totalMass(st) && acc.totalMass() === 116);

// 2) 快速拖动：把一连串 pointermove 合并成单箱增量更新，每步都与全量重算一致
P.beginTransfer(st, 'B1', 3);
let maxErr = 0;
const walk = [];
for (let i = 1; i <= 40; i++) {
  const y = -3 + (6 * i) / 40;                 // 左舷 → 右舷，快速穿过中心线 y=0
  P.updateTransfer(st, 'B1', y);
  acc.updateBox(st.boxes[0]);
  const r = acc.verify(st);
  maxErr = Math.max(maxErr, r.maxDiff);
  walk.push({ y, heel: r.incremental.heelDeg });
}
ok('快速拖动 40 帧合并增量，全程与全量零偏差', maxErr < 1e-9, { maxErr });
// 箱中心穿过 y=0 时该箱横向贡献过零；整船横倾随拖动单调增大并在途中由负转正
const nearCenter = walk.reduce((a, b) => (Math.abs(b.y) < Math.abs(a.y) ? b : a));
const heelStart = walk[0].heel, heelEnd = walk[walk.length - 1].heel;
const monotone = walk.every((w, i) => i === 0 || w.heel >= walk[i - 1].heel - 1e-12);
const signFlip = walk.some((w) => w.heel < 0) && walk.some((w) => w.heel > 0);
ok('穿中心线时该箱贡献过零（最近点 |y| 最小）', Math.abs(nearCenter.y) < 0.2, nearCenter);
ok('快速拖动中横倾单调增大、符号由负翻正、末态右舷沉',
  monotone && signFlip && heelStart < 0 && heelEnd > 0, { heelStart, heelEnd });

// 3) 撤回长链中的一次换位：逐箱增量回退后与全量求和比对横倾、纵倾、固定点
const chain = freshState([
  { id: 'C1', label: 'c1', mass: 9, x: 4, y: -3, attached: 'P1', halfW: .6, transfer: null },
  { id: 'C2', label: 'c2', mass: 7, x: 8, y: -3, attached: 'P2', halfW: .6, transfer: null },
  { id: 'C3', label: 'c3', mass: 5, x: 4, y:  3, attached: 'S1', halfW: .6, transfer: null },
  { id: 'C4', label: 'c4', mass: 6, x: 8, y:  3, attached: 'S2', halfW: .6, transfer: null }
]);
const acc2 = P.createAccumulator(chain, 'progress');
const snapshots = [];
function snap() { snapshots.push(chain.boxes.map(cloneBox)); }
snap();
// 长链：C1 换到 S 舱自由位、C2 改到 x=6、C3 搬回左舷
P.beginTransfer(chain, 'C1', 3); P.updateTransfer(chain, 'C1', 2.6); P.endTransfer(chain, 'C1');
chain.boxes[0].attached = null; acc2.updateBox(chain.boxes[0]); snap();
chain.boxes[1].x = 6; acc2.updateBox(chain.boxes[1]); snap();
P.beginTransfer(chain, 'C3', -3); P.updateTransfer(chain, 'C3', -2.6); P.endTransfer(chain, 'C3');
acc2.updateBox(chain.boxes[2]);
ok('长链结束增量仍与全量一致', acc2.verify(chain).ok);
// 撤回长链中间那次换位（恢复到第 2 个快照：C2 未动时）
const target = snapshots[1];
const before = {};
chain.boxes.forEach((b) => { before[b.id] = b; });
target.forEach((b) => { if (JSON.stringify(before[b.id]) !== JSON.stringify(b)) acc2.updateBox(b); });
chain.boxes = target.map(cloneBox);
const rv = acc2.verify(chain);
ok('撤回一次换位后横倾/纵倾/吃水与全量求和一致', rv.ok, { maxDiff: rv.maxDiff });
ok('撤回后固定点清单正确（P1/P2/S1/S2 中 C1 已脱钩）',
  JSON.stringify(rv.fixedPointIds) === JSON.stringify(['P2', 'S1', 'S2']), rv.fixedPointIds);

// 4) 快速拖箱穿过中心线再撤回：最终倾斜方向必须回到原始左舷侧
const st3 = freshState(baseBoxes);
const acc3 = P.createAccumulator(st3, 'progress');
const heel0 = acc3.attitude().heelDeg;
ok('初始局面横倾为负（货全在左舷）', heel0 < 0, { heel0 });
P.beginTransfer(st3, 'B1', 3);
for (let i = 1; i <= 20; i++) { P.updateTransfer(st3, 'B1', -3 + 6 * i / 20); acc3.updateBox(st3.boxes[0]); }
const heelRight = acc3.attitude().heelDeg;
ok('拖到右舷后横倾转正（倾斜方向翻转）', heelRight > 0, { heelRight });
// 沿原路撤回：p 回退到 0
for (let i = 20; i >= 0; i--) { P.updateTransfer(st3, 'B1', -3 + 6 * i / 20); acc3.updateBox(st3.boxes[0]); }
P.endTransfer(st3, 'B1'); acc3.updateBox(st3.boxes[0]);
const heelBack = acc3.attitude().heelDeg;
ok('撤回后倾斜方向恢复为左舷（heel<0）且与初值一致',
  heelBack < 0 && Math.abs(heelBack - heel0) < 1e-9, { heel0, heelBack });
ok('撤回后增量与全量零偏差', acc3.verify(st3).ok);

// 5) 增删货物：增量并入/扣除后与全量一致
const st4 = freshState(baseBoxes);
const acc4 = P.createAccumulator(st4, 'progress');
const added = { id: 'X9', label: 'x9', mass: 6, x: 2, y: 0.8, attached: null, halfW: .6, transfer: null };
st4.boxes.push(added); acc4.addBox(added);
ok('增货后总重与全量一致', acc4.totalMass() === P.totalMass(st4));
ok('增货后姿态与全量零偏差', acc4.verify(st4).ok);
acc4.removeBox('X9'); st4.boxes = st4.boxes.filter((b) => b.id !== 'X9');
ok('删货后恢复基准姿态', acc4.verify(st4).ok && Math.abs(acc4.attitude().heelDeg - P.attitude(st4).heelDeg) < 1e-9);

// 5b) 对已存在 id 调 addBox 应退化为 updateBox，不能重复计入
const dup = cloneBox(st4.boxes[0]);
dup.y = -2.0;
acc4.addBox(dup);
st4.boxes[0].y = -2.0;
ok('同 id 重复 addBox 不重复计入（退化为更新）', acc4.verify(st4).ok, acc4.verify(st4));

// 6) 船尾两组等重货分置两侧：横倾抵消、纵倾保留，增量路径同样满足
const stern = freshState([
  { id: 'L1', label: 'l', mass: 10, x: 8, y: -3, attached: 'P2', halfW: .6, transfer: null },
  { id: 'R1', label: 'r', mass: 10, x: 8, y:  3, attached: 'S2', halfW: .6, transfer: null }
]);
const accS = P.createAccumulator(stern, 'progress');
const aS = accS.attitude();
const vS = accS.verify(stern);
ok('等重对置：增量路径 My=0 横倾抵消', aS.My === 0 && aS.heelDeg === 0, aS);
ok('等重对置：纵倾保留（trimM=250，trimDeg>0）', aS.trimM === 400 - 100 * P.SHIP.LCF && aS.trimDeg > 0, aS);
ok('等重对置：增量与全量零偏差', vS.ok);
ok('等重对置固定点为 P2/S2', JSON.stringify(vS.fixedPointIds) === JSON.stringify(['P2', 'S2']), vS.fixedPointIds);

// 7) 瞬时换舱约定切换：setMode 后仍与全量一致
accS.setMode('instant');
ok('切到瞬时换舱后增量与全量一致', accS.verify(stern).ok);
accS.setMode('progress');
ok('切回进度分配后增量与全量一致', accS.verify(stern).ok);

// 8) 扩样：样本量从 4 扩到 N，逐箱随机游走，记录最大误差与每次增量耗时
function expanded(nBoxes) {
  const boxes = [];
  for (let i = 0; i < nBoxes; i++) {
    boxes.push({
      id: 'E' + i, label: 'e' + i, mass: 4 + (i % 5),
      x: 2 + (i % 4) * 2, y: i % 2 ? -1.2 : 1.2,
      attached: null, halfW: .6, transfer: null
    });
  }
  return { boxes };
}
const sizes = [4, 16, 64, 256, 1024];
function median(xs) { return xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)]; }
const report = sizes.map((sz) => {
  const big = expanded(sz);
  const accN = P.createAccumulator(big, 'progress');
  let worst = 0;
  let steps = 0;
  big.boxes.forEach((b) => {
    P.beginTransfer(big, b.id, b.y < 0 ? 3 : -3);
    for (let k = 1; k <= 12; k++) {
      const target = b.y < 0 ? -3 + 6 * k / 12 : 3 - 6 * k / 12;
      P.updateTransfer(big, b.id, target);
      accN.updateBox(b);
      steps++;
      if (k % 4 === 0) worst = Math.max(worst, accN.verify(big).maxDiff);
    }
    P.endTransfer(big, b.id); accN.updateBox(b);
  });
  const finalOk = accN.verify(big).ok;
  // 纯增量单步计时（不含全量 verify），5 轮取中位数
  const perStep = [];
  for (let r = 0; r < 5; r++) {
    const t = expanded(sz);
    const a = P.createAccumulator(t, 'progress');
    const t0 = process.hrtime.bigint();
    let s = 0;
    t.boxes.forEach((b) => {
      P.beginTransfer(t, b.id, b.y < 0 ? 3 : -3);
      for (let k = 1; k <= 12; k++) {
        P.updateTransfer(t, b.id, b.y < 0 ? -3 + 6 * k / 12 : 3 - 6 * k / 12);
        a.updateBox(b); s++;
      }
      P.endTransfer(t, b.id); a.updateBox(b);
    });
    perStep.push(Number(process.hrtime.bigint() - t0) / s);
  }
  // 同口径全量重算单步计时，用于对照随样本量的增长趋势
  const tf = expanded(sz);
  const t0f = process.hrtime.bigint();
  let sf = 0;
  tf.boxes.forEach((b) => {
    P.beginTransfer(tf, b.id, b.y < 0 ? 3 : -3);
    for (let k = 1; k <= 12; k++) {
      P.updateTransfer(tf, b.id, b.y < 0 ? -3 + 6 * k / 12 : 3 - 6 * k / 12);
      P.attitude(tf, 'progress'); sf++;
    }
    P.endTransfer(tf, b.id);
  });
  const fullPerStep = Number(process.hrtime.bigint() - t0f) / sf;
  return { size: sz, steps, worst, nsPerStep: median(perStep), fullPerStep, finalOk };
});
report.forEach((r) => {
  ok('扩样 N=' + r.size + '：增量全程零偏差', r.worst < 1e-9 && r.finalOk, r);
});
// 增量单步近似 O(1)：1024 箱的单步开销不应比 4 箱高出一个数量级；全量重算则随箱数明显增长
const incGrowth = report[4].nsPerStep / report[0].nsPerStep;
const fullGrowth = report[4].fullPerStep / report[0].fullPerStep;
ok('增量单步近似 O(1)（1024/4 箱单步耗时增长 < 5×）', incGrowth < 5,
  report.map((r) => ({ size: r.size, incNs: Math.round(r.nsPerStep), fullNs: Math.round(r.fullPerStep) })));
ok('全量重算随样本量增长快于增量（对照成立）', fullGrowth > incGrowth, { incGrowth, fullGrowth });

console.log('\n增量矩 ' + n + ' 项断言全部通过');
console.log('扩样耗时报告（ns/增量步）：');
report.forEach((r) => console.log('  N=' + String(r.size).padStart(4) +
  '  steps=' + r.steps + '  maxErr=' + r.worst + '  ' + Math.round(r.nsPerStep) + ' ns/step'));
