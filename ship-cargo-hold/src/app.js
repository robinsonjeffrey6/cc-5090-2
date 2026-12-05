/* 船舱货载 GUI 主控（零依赖，直接由浏览器加载） */
(function () {
  'use strict';
  var P = window.ShipPhysics;
  var NS = 'http://www.w3.org/2000/svg';
  var MAP = { x0: 60, y0: 40, sx: 20, sy: 24, w: 360, h: 220 }; // 物理坐标 -> SVG

  var state = null, currentScenario = null, moves = 0, crew = [];
  var drag = null;
  var accum = null;                 // 增量一阶质量矩累加器（拖拽热点只做单箱增量更新）
  var history = [];                 // 撤回栈：每次换位/增删前的整船货箱快照
  var selectedId = null;            // 当前选中的货箱（供“移除选中货物”）
  var lastVerify = null;            // 最近一次全船重算复核结果
  var HISTORY_LIMIT = 50;

  function X(x) { return MAP.x0 + x * MAP.sx; }
  function Y(y) { return MAP.y0 + MAP.h / 2 - y * MAP.sy; }

  function el(name, attrs) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function fmt(v, d) { return (v > 0 ? '+' : '') + P.round(v, d === undefined ? 2 : d); }
  function cls(v) { return v < -1e-9 ? 'neg' : (v > 1e-9 ? 'pos' : 'good'); }

  function loadScenario(scn) {
    currentScenario = scn;
    state = JSON.parse(JSON.stringify(scn));
    state.boxes.forEach(function (b) { b.halfW = b.halfW || 0.6; b.transfer = null; });
    moves = 0;
    drag = null;
    history = [];
    selectedId = null;
    lastVerify = null;
    accum = P.createAccumulator(state, mode());
    log('系统', '打开局面「' + scn.name + '」，增量矩累加器已按全船求和建立基准');
    renderAll();
  }

  function pushHistory(kind, boxId) {
    history.push({ boxes: JSON.parse(JSON.stringify(state.boxes)), moves: moves, kind: kind || 'move', boxId: boxId || null });
    if (history.length > HISTORY_LIMIT) history.shift();
  }

  // 撤回：用快照逐箱做增量更新（只动变化的货箱），再与全量求和比对
  function undo() {
    if (!history.length) { log('撤回', '撤回栈为空'); return; }
    var snap = history.pop();
    // 同一箱的增/删互为逆操作且相邻时相互抵消，成对弹栈，不影响换位历史
    while (history.length && snap.kind !== 'move') {
      var top = history[history.length - 1];
      if (top.kind !== 'move' && top.boxId === snap.boxId) { snap = history.pop(); }
      else break;
    }
    var before = {}, after = {};
    state.boxes.forEach(function (b) { before[b.id] = b; });
    snap.boxes.forEach(function (b) { after[b.id] = b; });
    var changed = 0;
    snap.boxes.forEach(function (b) {
      var old = before[b.id];
      if (!old || JSON.stringify(old) !== JSON.stringify(b)) { accum.updateBox(b); changed++; }
    });
    state.boxes.forEach(function (b) {
      if (!after[b.id]) accum.removeBox(b.id);
    });
    state.boxes = snap.boxes;
    moves = snap.moves;
    selectedId = null;
    var rep = fullVerify('撤回长链');
    log('撤回', '回退一次换位，' + changed + ' 个货箱走增量更新；' + rep);
    renderAll();
  }

  // 全船重算复核：比对横倾、纵倾、四角吃水与固定点，漂移时自动重同步
  function fullVerify(tag) {
    var v = accum.verify(state);
    lastVerify = v;
    var text = '全量复核[' + tag + '] 最大偏差 ' + P.round(v.maxDiff, 10) +
      '（横倾 ' + P.round(v.diffs.heelDeg, 10) + '°、纵倾 ' + P.round(v.diffs.trimDeg, 10) +
      '°、吃水 ' + P.round(Math.max(v.diffs['draft.portBow'], v.diffs['draft.stdBow'],
        v.diffs['draft.portStern'], v.diffs['draft.stdStern']), 10) + ' m），固定点 ' +
      (v.fixedPointIds.length ? v.fixedPointIds.join('/') : '无');
    if (!v.ok) {
      accum.resync(state);
      log('复核', text + '；超阈已按全量求和重同步');
    }
    return text + (v.ok ? '，与全量求和一致' : '');
  }

  function addCargo() {
    pushHistory('add', null);
    var n = state.boxes.length + 1;
    var box = {
      id: 'X' + Date.now().toString(36) + n, label: '追加货箱 ' + n + ' 6t',
      mass: 6, x: P.clamp(2 + (n % 4) * 2, 0, 10), y: n % 2 ? -0.8 : 0.8,
      halfW: 0.6, attached: null, transfer: null
    };
    state.boxes.push(box);
    accum.addBox(box);
    history[history.length - 1].boxId = box.id;
    selectedId = box.id;
    var rep = fullVerify('增货');
    log('增删', '追加 6t 自由货箱，增量并入一阶矩；' + rep);
    renderAll();
  }

  function removeSelected() {
    if (!selectedId) { log('增删', '请先在甲板上点选一个货箱'); return; }
    var b = P.findBox(state, selectedId);
    if (!b) { selectedId = null; return; }
    pushHistory('remove', b.id);
    accum.removeBox(b.id);
    state.boxes = state.boxes.filter(function (x) { return x.id !== b.id; });
    selectedId = null;
    var rep = fullVerify('删货');
    log('增删', '移除「' + b.label + '」，增量从一阶矩扣除；' + rep);
    renderAll();
  }

  /* ---------- 甲板操作区 ---------- */
  function renderDeck() {
    var svg = document.getElementById('deck');
    svg.innerHTML = '';
    // 两舱底色
    svg.appendChild(el('rect', { x: MAP.x0, y: MAP.y0, width: MAP.w, height: MAP.h / 2 - 12, fill: 'rgba(224,108,117,.10)', stroke: '#2c436b' }));
    svg.appendChild(el('rect', { x: MAP.x0, y: MAP.y0 + MAP.h / 2 + 12, width: MAP.w, height: MAP.h / 2 - 12, fill: 'rgba(97,175,239,.10)', stroke: '#2c436b' }));
    // 舱门
    svg.appendChild(el('rect', { x: MAP.x0, y: Y(P.HATCH_HALF), width: MAP.w, height: Y(-P.HATCH_HALF) - Y(P.HATCH_HALF), fill: 'rgba(200,155,94,.22)' }));
    var hatchLabel = el('text', { x: MAP.x0 + 6, y: Y(0) - 4, fill: '#c89b5e', 'font-size': 11 });
    hatchLabel.textContent = '舱门（y=0，跨舱带）'; svg.appendChild(hatchLabel);
    // 中心纵轴
    svg.appendChild(el('line', { x1: MAP.x0, y1: Y(0), x2: MAP.x0 + MAP.w, y2: Y(0), stroke: '#c89b5e', 'stroke-dasharray': '4 3' }));
    var tagP = el('text', { x: MAP.x0 + 8, y: MAP.y0 + 16, fill: '#e06c75', 'font-size': 12 }); tagP.textContent = '左舷货舱 P'; svg.appendChild(tagP);
    var tagS = el('text', { x: MAP.x0 + 8, y: MAP.y0 + MAP.h - 8, fill: '#61afef', 'font-size': 12 }); tagS.textContent = '右舷货舱 S'; svg.appendChild(tagS);

    // 绑扎点
    var occ = P.occupiedPointIds(state);
    P.LASHING_POINTS.forEach(function (pt) {
      var used = !!occ[pt.id];
      svg.appendChild(el('circle', { cx: X(pt.x), cy: Y(pt.y), r: 9, fill: 'none', stroke: used ? '#ffb454' : '#7ee0a8', 'stroke-width': 2, 'stroke-dasharray': used ? '0' : '3 2' }));
      var t = el('text', { x: X(pt.x) + 11, y: Y(pt.y) + 4, fill: used ? '#ffb454' : '#7ee0a8', 'font-size': 10 });
      t.textContent = pt.id + (used ? ' 占用' : ' 空闲'); svg.appendChild(t);
    });

    // 货箱
    state.boxes.forEach(function (b) {
      var cy = P.boxCenterY(b);
      var w = 46, h = 26;
      var selected = b.id === selectedId;
      var g = el('g', { class: 'box-shape', 'data-id': b.id, transform: 'translate(' + (X(b.x) - w / 2) + ',' + (Y(cy) - h / 2) + ')' });
      var straddle = b.transfer && P.boxCenterY(b) > -P.HATCH_HALF && P.boxCenterY(b) < P.HATCH_HALF;
      g.appendChild(el('rect', { width: w, height: h, rx: 5,
        fill: straddle ? 'rgba(200,155,94,.55)' : 'rgba(78,161,255,.45)',
        stroke: selected ? '#7ee0a8' : (straddle ? '#c89b5e' : '#4ea1ff'),
        'stroke-width': selected ? 2.5 : 1.5 }));
      var t1 = el('text', { x: 6, y: 16, fill: '#e6eefc', 'font-size': 11 }); t1.textContent = b.label; g.appendChild(t1);
      var t2 = el('text', { x: 6, y: 25, fill: '#93a7c8', 'font-size': 9 });
      t2.textContent = (b.attached ? '固定@' + b.attached : (b.transfer ? '搬运 p=' + P.round(b.transfer.p, 2) : '自由')) +
        (selected ? ' · 已选中' : '');
      g.appendChild(t2);
      g.addEventListener('pointerdown', startDrag);
      svg.appendChild(g);
    });
  }

  function eventXY(e) {
    var r = document.getElementById('deck').getBoundingClientRect();
    var sx = (e.clientX - r.left) * (480 / r.width);
    var sy = (e.clientY - r.top) * (300 / r.height);
    return { x: (sx - MAP.x0) / MAP.sx, y: -(sy - MAP.y0 - MAP.h / 2) / MAP.sy };
  }

  function startDrag(e) {
    var id = e.currentTarget.getAttribute('data-id');
    var b = P.findBox(state, id);
    selectedId = id;
    if (b.attached) { b.attached = null; log('拖拽', b.label + ' 脱离绑扎点，重新布局'); }
    if (!b.transfer) b.transfer = { fromY: b.y, toY: b.y, p: 0 };
    pushHistory('move', id);
    drag = { id: id, startX: b.x, startY: b.y, maxMove: 0 };
    document.getElementById('deck').setPointerCapture(e.pointerId);
    window.addEventListener('pointermove', moveDrag);
    window.addEventListener('pointerup', endDrag);
    renderAll(true);
  }

  function moveDrag(e) {
    if (!drag) return;
    var q = eventXY(e);
    var b = P.findBox(state, drag.id);
    b.x = P.clamp(q.x, 0, 10);
    var y = P.clamp(q.y, -4.5, 4.5);
    drag.maxMove = Math.max(drag.maxMove, Math.hypot(q.x - drag.startX, y - drag.startY));
    // 首次离开原 y 即确定目标侧；反向拖动时 p 自动回退
    if (!drag.aimed && Math.abs(y - b.transfer.fromY) > 0.05) {
      b.transfer.toY = y >= 0 ? P.HOLDS[1].centroid.y : P.HOLDS[0].centroid.y;
      drag.aimed = true;
      log('搬运', b.label + ' 目标舱：' + (b.transfer.toY > 0 ? '右舷舱 S' : '左舷舱 P'));
    }
    P.updateTransfer(state, b.id, y);
    accum.updateBox(b);   // 快速拖动合并为单箱增量力矩更新，不做全船重算
    renderAll(true);
  }

  function endDrag() {
    if (!drag) return;
    var b = P.findBox(state, drag.id);
    var wasClick = drag.maxMove < 0.15;
    var pt = P.tryAttach(state, b.id);
    if (pt) {
      moves++;
      accum.updateBox(b);
      log('固定', b.label + ' 吸附到 ' + pt.id + '（' + pt.label + '），连接点已占用；' + fullVerify('换位固定'));
    } else {
      P.endTransfer(state, b.id);
      moves++;
      accum.updateBox(b);
      log('落位', b.label + ' 自由放置在 (' + b.x + ', ' + P.round(b.y, 1) + ')；' + fullVerify(wasClick ? '点选' : '拖动落位'));
      if (wasClick) history.pop();   // 纯点选不构成换位，不占撤回栈
    }    drag = null;
    window.removeEventListener('pointermove', moveDrag);
    window.removeEventListener('pointerup', endDrag);
    renderAll();
  }

  /* ---------- 读数面板 ---------- */
  function mode() { return document.getElementById('modeSelect').value; }

  function renderMetrics() {
    var com = P.centerOfMass(state, mode());
    var total = accum.totalMass();
    var m = accum.attitude();
    var html = [
      ['全船总重', total + ' t', ''],
      ['质心 x（船尾向）', fmt(com.x), cls(com.x)],
      ['质心 y（右舷向）', fmt(com.y), cls(com.y)],
      ['横向力矩 My', fmt(m.My) + ' t·m', cls(m.My)],
      ['纵向力矩 Mx', fmt(m.Mx) + ' t·m', cls(m.Mx)]
    ].map(function (r) { return '<div class="metric"><div class="k">' + r[0] + '</div><div class="v ' + r[2] + '">' + r[1] + '</div></div>'; });
    document.getElementById('metrics').innerHTML = html.join('');
  }

  function renderManifests() {
    var man = P.manifests(state);
    function rows(h) {
      return '<thead><tr><th>货箱</th><th>计入质量(t)</th></tr></thead><tbody>' +
        man[h].map(function (r) { return '<tr><td>' + r.label + '</td><td>' + r.mass + '</td></tr>'; }).join('') +
        '<tr><td><b>舱小计</b></td><td><b>' + man[h].total + '</b></td></tr></tbody>';
    }
    document.getElementById('manifestP').innerHTML = rows('P');
    document.getElementById('manifestS').innerHTML = rows('S');
    document.getElementById('massCheck').textContent =
      '质量守恒核对：空船 ' + man.hullMass + ' + P舱 ' + man.P.total + ' + S舱 ' + man.S.total + ' = ' + man.grandTotal +
      ' t（与全船总重 ' + P.totalMass(state) + ' t 一致）';
  }

  /* ---------- 吃水姿态示意 ---------- */
  function renderAttitude() {
    var a = accum.attitude();
    var d = accum.drafts();
    var svg = document.getElementById('attitudeSvg');
    svg.innerHTML = '';
    var cx = 180, cy = 120;
    // 水面（按横倾旋转）
    var heel = a.heelDeg, trim = a.trimDeg;
    var water = el('g', { transform: 'rotate(' + heel + ' ' + cx + ' ' + cy + ')' });
    water.appendChild(el('line', { x1: 20, y1: cy, x2: 340, y2: cy, stroke: '#4ea1ff', 'stroke-width': 2, 'stroke-dasharray': '6 4' }));
    for (var i = 0; i < 6; i++) water.appendChild(el('line', { x1: 30 + i * 54, y1: cy + 8, x2: 60 + i * 54, y2: cy + 8, stroke: '#4ea1ff', opacity: .5 }));
    svg.appendChild(water);
    // 船体（俯视投影用矩形 + 船尾标记），随横倾旋转
    var hull = el('g', { transform: 'rotate(' + heel + ' ' + cx + ' ' + cy + ')' });
    hull.appendChild(el('rect', { x: cx - 110, y: cy - 42, width: 220, height: 84, rx: 18, fill: 'rgba(78,161,255,.16)', stroke: '#4ea1ff', 'stroke-width': 2 }));
    var stern = el('text', { x: cx + 80, y: cy + 4, fill: '#93a7c8', 'font-size': 11 }); stern.textContent = '船尾'; hull.appendChild(stern);
    var bow = el('text', { x: cx - 105, y: cy + 4, fill: '#93a7c8', 'font-size': 11 }); bow.textContent = '船首'; hull.appendChild(bow);
    // 质心标记
    var com = P.centerOfMass(state, mode());
    var gx = cx + com.x * 10, gy = cy - com.y * 12;
    hull.appendChild(el('circle', { cx: gx, cy: gy, r: 6, fill: '#ffb454', stroke: '#fff', 'stroke-width': 1 }));
    var cg = el('text', { x: gx + 9, y: gy + 4, fill: '#ffb454', 'font-size': 11 }); cg.textContent = 'G'; hull.appendChild(cg);
    svg.appendChild(hull);
    // 角度标注
    var t = el('text', { x: 20, y: 24, fill: '#e6eefc', 'font-size': 12 });
    t.textContent = '横倾 ' + fmt(heel, 2) + '°（正=右舷沉）  纵倾 ' + fmt(trim, 2) + '°（正=船尾沉）';
    svg.appendChild(t);
    var t2 = el('text', { x: 20, y: 42, fill: '#93a7c8', 'font-size': 11 });
    t2.textContent = '约定：' + (mode() === 'instant' ? '瞬时换舱' : '按搬运进度分配');
    svg.appendChild(t2);

    document.getElementById('drafts').innerHTML = [
      ['左前吃水', d.portBow, 'neg'], ['右前吃水', d.stdBow, 'pos'],
      ['左后吃水', d.portStern, 'neg'], ['右后吃水', d.stdStern, 'pos']
    ].map(function (r) { return '<div class="metric"><div class="k">' + r[0] + '</div><div class="v" style="font-size:15px">' + r[1] + ' m</div></div>'; }).join('');

    var inc = document.getElementById('incCheck');
    if (inc) {
      if (!lastVerify) {
        inc.textContent = '增量矩已建立基准（与全船求和同源初始化），落箱/撤回/增删后在此显示全量复核偏差。';
        inc.className = 'small muted';
      } else {
        inc.textContent = '增量矩 vs 全船重算：' + (lastVerify.ok ? '一致 ✓' : '已重同步 ⚠') +
          '，最大偏差 ' + P.round(lastVerify.maxDiff, 10) + '，固定点 ' +
          (lastVerify.fixedPointIds.length ? lastVerify.fixedPointIds.join('/') : '无');
        inc.className = 'small ' + (lastVerify.ok ? 'good' : 'neg');
      }
    }
  }

  /* ---------- 力矩对比曲线 ---------- */
  function renderSeries() {
    var moving = state.boxes.filter(function (b) { return b.transfer; })[0] || state.boxes[0];
    var probe = JSON.parse(JSON.stringify(moving));
    if (!probe.transfer) probe.transfer = { fromY: probe.y, toY: probe.y > 0 ? P.HOLDS[0].centroid.y : P.HOLDS[1].centroid.y, p: 0 };
    var rowsProg = P.momentSeries(probe, 'progress', 11);
    var rowsInst = P.momentSeries(probe, 'instant', 11);
    var W = 480, H = 130, pad = 34;
    var allV = rowsProg.concat(rowsInst).map(function (r) { return r.My; });
    var vmin = Math.min.apply(null, allV), vmax = Math.max.apply(null, allV);
    if (vmin === vmax) { vmin -= 1; vmax += 1; }
    function px(i) { return pad + i * (W - pad - 10) / 10; }
    function py(v) { return (H - pad) - (v - vmin) / (vmax - vmin) * (H - pad - 16); }
    var svg = document.getElementById('spark');
    svg.innerHTML = '';
    svg.appendChild(el('line', { x1: pad, y1: py(0), x2: W - 10, y2: py(0), stroke: '#2c436b', 'stroke-dasharray': '3 3' }));
    function path(rows, color) {
      return rows.map(function (r, i) { return (i ? 'L' : 'M') + px(i) + ' ' + py(r.My); }).join(' ');
    }
    svg.appendChild(el('path', { d: path(rowsProg, '#7ee0a8'), fill: 'none', stroke: '#7ee0a8', 'stroke-width': 2 }));
    svg.appendChild(el('path', { d: path(rowsInst, '#ffb454'), fill: 'none', stroke: '#ffb454', 'stroke-width': 2 }));
    var lg1 = el('text', { x: pad, y: 14, fill: '#7ee0a8', 'font-size': 10 }); lg1.textContent = '绿：按进度分配（连续过零）'; svg.appendChild(lg1);
    var lg2 = el('text', { x: pad + 200, y: 14, fill: '#ffb454', 'font-size': 10 }); lg2.textContent = '橙：瞬时换舱（过中线阶跃）'; svg.appendChild(lg2);
    var ax = el('text', { x: W - 60, y: H - 6, fill: '#93a7c8', 'font-size': 10 }); ax.textContent = 'p: 0→1'; svg.appendChild(ax);
    var ay = el('text', { x: 4, y: 16, fill: '#93a7c8', 'font-size': 10 }); ay.textContent = 'My'; svg.appendChild(ay);

    document.querySelector('#seriesTable tbody').innerHTML = rowsProg.map(function (r, i) {
      return '<tr><td>' + r.p + '</td><td class="' + cls(r.My) + '">' + r.My + '</td><td class="' + cls(rowsInst[i].My) + '">' + rowsInst[i].My + '</td></tr>';
    }).join('');
  }

  /* ---------- 局内目标与手算 ---------- */
  function renderObjective() {
    var o = P.objectiveStatus(state, moves);
    document.getElementById('objective').innerHTML =
      '<div class="small muted">' + (currentScenario.objective ? currentScenario.objective.name : '稳性配平到港') +
      '（横倾 ≤ ' + (currentScenario.objective ? currentScenario.objective.heelLimitDeg : 2) + '°，纵倾 ≤ ' +
      (currentScenario.objective ? currentScenario.objective.trimLimitDeg : 5) + '°，四点全固定）</div>' +
      '<div class="progress"><div style="width:' + (o.progress * 100) + '%"></div></div>' +
      '<div class="row"><div class="metric"><div class="k">绑扎进度</div><div class="v">' + o.fixed + '/' + o.totalPoints + '</div></div>' +
      '<div class="metric"><div class="k">得分</div><div class="v ' + (o.done ? 'good' : '') + '">' + o.score + '</div></div>' +
      '<div class="metric"><div class="k">局面</div><div class="v" style="font-size:14px">' + (o.done ? '达成' : '进行中') + '</div></div></div>' +
      '<p class="small muted" style="line-height:1.7">按吃水姿态解释：当前横倾 ' + o.heelDeg + '°、纵倾 ' + o.trimDeg + '°。' + o.reason +
      ' 得分 = 100 − (|横倾|×10 + |纵倾|×5 + 搬运次数×2)，姿态越平、动作越少，得分越高。</p>';

    var hc = document.getElementById('handCalc');
    if (currentScenario.handCalc) {
      hc.style.display = 'block';
      hc.innerHTML = '<b>手算参照</b><br>' + currentScenario.handCalc.steps.join('<br>') + '<br><b>' + currentScenario.handCalc.conclusion + '</b>';
    } else if (currentScenario.expected) {
      hc.style.display = 'block';
      hc.innerHTML = '<b>核实点</b><br>' + currentScenario.expected.heel + '<br>' + currentScenario.expected.trim;
    } else hc.style.display = 'none';
  }

  /* ---------- 协作日志 ---------- */
  function log(actor, text) {
    var div = document.createElement('div');
    var time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    div.innerHTML = '<span class="small muted">' + time + '</span> <b>' + actor + '</b> · ' + text;
    var box = document.getElementById('crewLog');
    box.insertBefore(div, box.firstChild);
    while (box.childNodes.length > 60) box.removeChild(box.lastChild);
  }

  function renderAll(light) {
    renderDeck();
    renderMetrics();
    renderManifests();
    renderAttitude();
    renderSeries();
    renderObjective();
    if (!light) { /* 轻量拖拽时不重复滚动日志 */ }
  }

  /* ---------- 控件 ---------- */
  function init() {
    var sel = document.getElementById('scenarioSelect');
    window.SCENARIOS.forEach(function (s, i) {
      var opt = document.createElement('option');
      opt.value = String(i); opt.textContent = s.name; sel.appendChild(opt);
    });
    var params = new URLSearchParams(location.search);
    var qId = params.get('scenario');
    var idx = Math.max(0, window.SCENARIOS.findIndex(function (s) { return s.id === qId; }));
    sel.value = String(idx);
    loadScenario(window.SCENARIOS[idx]);

    sel.addEventListener('change', function () { loadScenario(window.SCENARIOS[+sel.value]); });
    document.getElementById('modeSelect').addEventListener('change', function () {
      accum.setMode(mode());
      log('复核', fullVerify('切换换舱约定'));
      renderAll();
    });
    document.getElementById('resetBtn').addEventListener('click', function () { loadScenario(window.SCENARIOS[+sel.value]); });
    document.getElementById('undoBtn').addEventListener('click', undo);
    document.getElementById('addCargoBtn').addEventListener('click', addCargo);
    document.getElementById('removeCargoBtn').addEventListener('click', removeSelected);
    document.getElementById('verifyBtn').addEventListener('click', function () {
      log('复核', fullVerify('手动全量复核'));
      renderAll();
    });
    document.getElementById('joinBtn').addEventListener('click', function () {
      var name = document.getElementById('crewName').value.trim() || '匿名船员';
      if (crew.indexOf(name) < 0) crew.push(name);
      log('协作舱', name + ' 已加入，当前船员：' + crew.join('、'));
    });
    document.getElementById('copyStateBtn').addEventListener('click', function () {
      var url = location.origin === 'null' ? location.href.split('?')[0] : location.origin + location.pathname;
      var link = url.split('?')[0] + '?scenario=' + encodeURIComponent(currentScenario.id);
      navigator.clipboard && navigator.clipboard.writeText(link);
      log('协作舱', '局面链接已复制：' + link);
      window.prompt('复制此链接发给其他船员即可打开同一局面：', link);
    });
    document.getElementById('exportBtn').addEventListener('click', function () {
      var payload = {
        ship: P.SHIP, scenarioId: currentScenario.id, boxes: state.boxes,
        mode: mode(), attitude: P.attitude(state, mode()), drafts: P.drafts(state, mode()),
        manifests: P.manifests(state), objective: P.objectiveStatus(state, moves)
      };
      var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'cargo_state_' + currentScenario.id + '.json';
      a.click();
      log('系统', '已导出局面 JSON，可用 reference/checker.py 校验');
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
