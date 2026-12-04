/* 引擎测试：node tests/engine.test.js */
const assert = require('assert');
const P = require('../src/physics.js');

let n = 0;
function ok(name, cond, extra) {
  assert.ok(cond, name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''));
  console.log('  [PASS]', name); n++;
}

// 1) 船尾等重对置：横倾抵消、纵倾保留
const stern = { boxes: [
  { id: 'L1', label: 'l', mass: 10, x: 8, y: -3, attached: 'P2', halfW: .6, transfer: null },
  { id: 'R1', label: 'r', mass: 10, x: 8, y:  3, attached: 'S2', halfW: .6, transfer: null }
]};
const aStern = P.attitude(stern);
ok('等重对置 My=0（横倾抵消）', Math.abs(aStern.My) < 1e-9, aStern);
ok('等重对置 Mx=400（纵倾保留）', aStern.Mx === 80 * 3 + 20 * 8, aStern);
ok('横倾角为 0', aStern.heelDeg === 0);
ok('纵倾角非 0（绕漂心净偏心矩）', Math.abs(aStern.trimDeg) > 1e-6 && aStern.trimM === 400 - 100 * P.SHIP.LCF);

// 2) 等质量不等距：符号手算
const arm = { boxes: [
  { id: 'UL', label: 'ul', mass: 8, x: 4, y: -3, halfW: .6, transfer: null },
  { id: 'UR', label: 'ur', mass: 8, x: 4, y:  1, halfW: .6, transfer: null }
]};
const mArm = P.moments(arm);
ok('My = 8*(-3)+8*(+1) = -16', mArm.My === -16, mArm);
ok('横倾角为负（左舷倾）', P.attitude(arm).heelDeg < 0);

// 3) 跨舱搬运：两种约定对比
const moving = { boxes: [
  { id: 'B', label: 'b', mass: 10, x: 4, y: -3, halfW: .6, attached: null,
    transfer: { fromY: -3, toY: 3, p: 0 } }
]};
const prog = P.momentSeries(moving.boxes[0], 'progress', 11);
const inst = P.momentSeries(moving.boxes[0], 'instant', 11);
ok('进度法起点等于瞬时法起点', prog[0].My === inst[0].My);
ok('进度法终点等于瞬时法终点', prog[10].My === inst[10].My);
const crossesZero = prog.some(r => Math.abs(r.My) < 1e-9);
ok('进度法中途过零（连续）', crossesZero, prog);
const maxJump = Math.max(...inst.slice(1).map((r, i) => Math.abs(r.My - inst[i].My)));
ok('瞬时法存在阶跃', maxJump > 20, { maxJump });
ok('进度法无阶跃（相邻差都较小）', Math.max(...prog.slice(1).map((r, i) => Math.abs(r.My - prog[i].My))) < maxJump);

// 4) 反向拖动：p 回退，货单与质心随实际位置变化，总重恒等
P.beginTransfer(moving, 'B', 3);
P.updateTransfer(moving, 'B', 0);           // 箱中心回到舱门中线
ok('中心在 y=0 时 p=0.5', Math.abs(moving.boxes[0].transfer.p - 0.5) < 1e-9);
const manMid = P.manifests(moving);
ok('跨舱中两舱各计入 5t', manMid.P.total === 5 && manMid.S.total === 5, manMid);
ok('跨舱中总重恒等 90t', manMid.grandTotal === P.totalMass(moving) && manMid.grandTotal === 90);
P.updateTransfer(moving, 'B', -1.5);        // 反向拖回左舷
ok('反向拖动 p 回退', moving.boxes[0].transfer.p < 0.5, moving.boxes[0].transfer.p);
ok('回退后右舷计入质量减少', P.manifests(moving).S.total < 5);
P.endTransfer(moving, 'B');
ok('搬运结束 transfer 清空', moving.boxes[0].transfer === null);

// 5) 绑扎点占用
const st = { boxes: JSON.parse(JSON.stringify(stern.boxes)) };
const occ = P.occupiedPointIds(st);
ok('P2/S2 被占用', occ.P2 === 'L1' && occ.S2 === 'R1');
const extra = { id: 'X', label: 'x', mass: 4, x: 8, y: -3, halfW: .6, attached: null, transfer: null };
st.boxes.push(extra);
ok('占用点不能再吸附（返回 null）', P.tryAttach(st, 'X') === null);
extra.x = 4; extra.y = -3;
const pt = P.tryAttach(st, 'X');
ok('空闲点 P1 可吸附固定', pt && pt.id === 'P1' && extra.attached === 'P1');

// 6) 目标进度
const st2 = { boxes: [
  { id: 'B1', label: '1', mass: 5, x: 4, y: -3, attached: 'P1', halfW: .6, transfer: null },
  { id: 'B2', label: '2', mass: 5, x: 8, y: -3, attached: 'P2', halfW: .6, transfer: null },
  { id: 'B3', label: '3', mass: 5, x: 4, y:  3, attached: 'S1', halfW: .6, transfer: null },
  { id: 'B4', label: '4', mass: 5, x: 8, y:  3, attached: 'S2', halfW: .6, transfer: null }
]};
const obj = P.objectiveStatus(st2, 3);
const aSym = P.attitude(st2);
ok('四点全固定进度=1', obj.progress === 1, obj);
ok('对称布局横倾归零', Math.abs(aSym.heelDeg) < 1e-9);
ok('纵倾在 5° 达标线内，目标达成', Math.abs(aSym.trimDeg) <= 5 && obj.done, { obj, trim: aSym.trimDeg });
const obj0 = P.objectiveStatus({ boxes: st2.boxes.slice(0, 1) }, 1);
ok('单点固定进度=0.25 未达成', obj0.progress === .25 && !obj0.done);

// 7) 吃水四角对称
const dr = P.drafts(st2);
ok('对称布局左右吃水相等', dr.portBow === dr.stdBow && dr.portStern === dr.stdStern, dr);

console.log('\n全部 ' + n + ' 项断言通过');
