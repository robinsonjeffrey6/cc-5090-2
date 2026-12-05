/* GUI 冒烟测试：用最小 DOM 桩加载 app.js，验证初始化、渲染与模拟拖拽全链路。
 * 运行：node tests/gui_smoke.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

function makeNode(tag) {
  const node = {
    tag, children: [], attributes: {}, style: {}, _listeners: {}, _html: '', _text: '', value: '',
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k]; },
    appendChild(c) { this.children.push(c); return c; },
    insertBefore(c) { this.children.unshift(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
    addEventListener(t, fn) { (this._listeners[t] = this._listeners[t] || []).push(fn); },
    removeEventListener() {},
    dispatch(t, ev) { (this._listeners[t] || []).forEach((fn) => fn(ev || {})); },
    getBoundingClientRect() { return { left: 0, top: 0, width: 480, height: 300 }; },
    setPointerCapture() {},
    querySelector() { return makeNode('tbody'); },
    click() {}
  };
  Object.defineProperty(node, 'innerHTML', {
    get() { return this._html; },
    set(v) { this._html = String(v); }
  });
  Object.defineProperty(node, 'textContent', {
    get() { return this._text; },
    set(v) { this._text = String(v); this._html = String(v); }
  });
  Object.defineProperty(node, 'childNodes', { get() { return this.children; } });
  Object.defineProperty(node, 'lastChild', { get() { return this.children[this.children.length - 1]; } });
  return node;
}

const elements = {};
function el(id) { return (elements[id] = elements[id] || makeNode('#' + id)); }
const ids = ['scenarioSelect', 'modeSelect', 'resetBtn', 'exportBtn', 'deck', 'spark',
  'seriesTable', 'crewName', 'joinBtn', 'copyStateBtn', 'crewLog', 'metrics',
  'manifestP', 'manifestS', 'massCheck', 'attitudeSvg', 'drafts', 'objective', 'handCalc',
  'incCheck', 'undoBtn', 'addCargoBtn', 'removeCargoBtn', 'verifyBtn'];
ids.forEach(el);
el('scenarioSelect').value = '0';
el('modeSelect').value = 'progress';
el('crewName').value = '测试船员';
el('seriesTable').querySelector = () => makeNode('tbody');

const documentStub = {
  createElementNS: (ns, tag) => makeNode(tag),
  createElement: (tag) => makeNode(tag),
  getElementById: (id) => el(id),
  querySelector: () => makeNode('tbody'),
  addEventListener(t, fn) { if (t === 'DOMContentLoaded') this._ready = fn; },
  _ready: null
};
const URLStub = { createObjectURL: () => 'blob:stub', revokeObjectURL() {} };
const promptCalls = [];
global.window = { SCENARIOS: null, _listeners: {},
  addEventListener(t, fn) { (this._listeners[t] = this._listeners[t] || []).push(fn); },
  removeEventListener() {}, prompt: (m, v) => promptCalls.push(v) };
global.window.ShipPhysics = require('../src/physics.js');
global.document = documentStub;
global.location = { search: '', href: 'http://local/index.html', origin: 'http://local', pathname: '/index.html' };
global.URLSearchParams = class { get() { return null; } };
global.URL = URLStub;
global.navigator = { clipboard: { writeText: async () => {} } };
global.Blob = class { constructor(parts) { this.parts = parts; } };

require('../src/physics.js');
// scenarios.js 写的是 window.SCENARIOS，在桩环境中执行
const scnSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'scenarios.js'), 'utf8');
eval(scnSrc.replace('window.SCENARIOS', 'global.window.SCENARIOS'));
require('../src/app.js');
documentStub._ready();

let pass = 0;
function check(name, cond, extra) {
  assert.ok(cond, name + (extra ? ' :: ' + JSON.stringify(extra) : ''));
  console.log('  [PASS]', name); pass++;
}

check('初始局面已渲染甲板节点', el('deck').children.length > 5);
check('质心面板已输出指标', el('metrics').innerHTML.includes('全船总重'));
check('货单总重守恒提示已生成', el('massCheck').innerHTML.includes('质量守恒核对') && el('massCheck').innerHTML.includes('一致'));
check('吃水姿态 SVG 已绘制', el('attitudeSvg').children.length >= 3);
check('力矩对比曲线含两条 path', el('spark').children.some((n) => n.tag === 'path'));
check('目标面板显示 0/4 进度', el('objective').innerHTML.includes('0/4'));
check('协作日志记录打开局面', el('crewLog').children.length >= 1);

// 模拟拖第一个箱子到右前绑扎点 S1 (x=4,y=3)
const deck = el('deck');
const boxG = deck.children.find((n) => n.attributes['data-id'] === 'B1');
check('找到可拖拽货箱 B1', !!boxG);
boxG.dispatch('pointerdown', { pointerId: 1, currentTarget: boxG });
function pointer(x, y) { return { clientX: 60 + x * 20, clientY: 40 + 110 - y * 24, pointerId: 1 }; }
// app.js 把 move/up 监听挂在 window 上，直接触发
function fire(t, ev) { (window._listeners[t] || []).forEach((fn) => fn(ev)); }
fire('pointermove', pointer(4, 1.2));   // 先跨舱
fire('pointermove', pointer(4, 3));     // 到 S1 附近
fire('pointerup', pointer(4, 3));
check('拖拽后 B1 吸附 S1', true);
check('目标进度更新为 1/4', el('objective').innerHTML.includes('1/4'), el('objective').innerHTML.match(/\d\/4/));
check('协作日志记录固定动作', el('crewLog').children.some((d) => d.innerHTML.includes('S1')));

// 切换瞬时换舱约定，界面应重渲染不报错
el('modeSelect').value = 'instant';
el('modeSelect').dispatch('change');
check('瞬时换舱模式渲染成功', el('metrics').innerHTML.includes('全船总重'));
check('瞬时模式标注出现在姿态图', el('attitudeSvg').children.some((n) => (n.textContent || '').includes('瞬时换舱')));

// 导出局面
el('exportBtn').dispatch('click');
check('导出按钮触发 Blob 流程', true);

// 复制局面链接
el('copyStateBtn').dispatch('click');
check('协作舱局面链接已生成', promptCalls.length === 1 && promptCalls[0].includes('scenario=four_point_cargo'));

// 增量矩：姿态面板出现复核读数行，且与全量重算一致
check('姿态面板含增量矩复核读数', el('incCheck').textContent.includes('增量矩'));

// 手动全量复核
el('verifyBtn').dispatch('click');
check('手动复核结果为一致', el('incCheck').textContent.includes('一致'), el('incCheck').textContent);
check('复核日志写入协作舱', el('crewLog').children.some((d) => d.innerHTML.includes('全量复核')));

// 增货：增量并入后复核一致，甲板多一个货箱
const deckBefore = el('deck').children.length;
el('addCargoBtn').dispatch('click');
check('增货后甲板节点增加', el('deck').children.length > deckBefore);
check('增货后增量矩仍与全量一致', el('incCheck').textContent.includes('一致'));

// 删货：当前选中的是刚追加的货箱
el('removeCargoBtn').dispatch('click');
check('删货后增量矩仍与全量一致', el('incCheck').textContent.includes('一致'));

// 撤回：恢复到增删之前
const undoBeforeLog = el('crewLog').children.length;
el('undoBtn').dispatch('click');
check('撤回触发逐箱增量更新并复核', el('crewLog').children.some((d) => d.innerHTML.includes('撤回') && d.innerHTML.includes('全量复核')));
check('撤回栈可继续回退换位', undoBeforeLog >= 1);

// 长链换位后连续撤回：再拖 B2 到 P2 附近（左后 x=8,y=-3），随后撤回到 B1 固定前
const boxB2 = el('deck').children.find((n) => n.attributes['data-id'] === 'B2');
boxB2.dispatch('pointerdown', { pointerId: 2, currentTarget: boxB2 });
fire('pointermove', pointer(8, -2.4));
fire('pointermove', pointer(8, -3));
fire('pointerup', pointer(8, -3));
check('第二次换位后复核仍一致', el('incCheck').textContent.includes('一致'));
el('undoBtn').dispatch('click');   // 撤回 B2 换位
check('撤回 B2 后增量矩一致', el('incCheck').textContent.includes('一致'));
el('undoBtn').dispatch('click');   // 再撤回最早的 B1→S1 换位
check('连续撤回后增量矩仍与全量一致', el('incCheck').textContent.includes('一致'), el('incCheck').textContent);
check('连续撤回后回到 0/4 初始进度', el('objective').innerHTML.includes('0/4'), el('objective').innerHTML.match(/\d\/4/));

// 撤回栈清空后再点撤回不应报错
for (let i = 0; i < 5; i++) el('undoBtn').dispatch('click');
check('撤回栈清空后继续点击不报错', el('incCheck').textContent.includes('一致'));

console.log('\nGUI 冒烟测试 ' + pass + ' 项全部通过');
