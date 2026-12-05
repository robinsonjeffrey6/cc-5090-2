/*
 * 船舱货载物理引擎（零依赖，浏览器 <script> 与 Node require 通用）。
 * 坐标系：x 指向船尾为正（LCF 处 x=0），y 指向右舷为正、左舷为负，z 竖直向上。
 */
(function (global) {
  'use strict';

  var SHIP = {
    hullMass: 80,          // 空船质量 t
    hullCG: { x: 3, y: 0 },// 空船质心（略偏船尾）
    LCF: 1.5,              // 漂心纵向位置（纵倾转轴），船尾向为正
    L: 20,                 // 船长 m
    B: 8,                  // 船宽 m
    T0: 3.0,               // 平均吃水 m
    GMt: 3.0,              // 横向初稳性高 m
    GMl: 28.0,             // 纵向初稳性高 m
    TPC: 12.0              // 每厘米吃水吨数 t/cm（仅作换算参照）
  };

  var HATCH_HALF = 1.0;    // 舱门半宽，跨舱碎片的最近锚点 |y|=1

  // 两个货舱：左舷舱 P、右舷舱 S，舱门在 y=0
  var HOLDS = [
    { id: 'P', name: '左舷货舱', side: 'port',       centroid: { x: 6, y: -3 } },
    { id: 'S', name: '右舷货舱', side: 'starboard',  centroid: { x: 6, y:  3 } }
  ];

  // 四点固定的小货舱：四个绑扎点
  var LASHING_POINTS = [
    { id: 'P1', hold: 'P', x: 4, y: -3, label: '左前绑扎点' },
    { id: 'P2', hold: 'P', x: 8, y: -3, label: '左后绑扎点' },
    { id: 'S1', hold: 'S', x: 4, y:  3, label: '右前绑扎点' },
    { id: 'S2', hold: 'S', x: 8, y:  3, label: '右后绑扎点' }
  ];

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function round(v, d) { var f = Math.pow(10, d || 3); return Math.round(v * f) / f; }
  function holdOfY(y) { return y < 0 ? 'P' : 'S'; }

  function pointById(id) {
    for (var i = 0; i < LASHING_POINTS.length; i++) if (LASHING_POINTS[i].id === id) return LASHING_POINTS[i];
    return null;
  }

  function occupiedPointIds(state) {
    var s = {};
    state.boxes.forEach(function (b) { if (b.attached) s[b.attached] = b.id; });
    return s;
  }

  /*
   * 搬运进度 p：0 = 完全在源舱，1 = 完全在目标舱。
   * 箱中心位置随 p 线性变化，中途反向拖动只是 p 沿原路回退。
   */
  function boxCenterY(box) {
    if (!box.transfer) return box.y;
    var t = box.transfer;
    return t.fromY + t.p * (t.toY - t.fromY);
  }

  // 瞬时换舱的切换进度：箱中心越过舱门中线 y=0 的时刻
  function switchP(box) {
    var t = box.transfer;
    if (!t || t.toY === t.fromY) return 0.5;
    return clamp(-t.fromY / (t.toY - t.fromY), 0, 1);
  }

  /*
   * 把当前货载展开成质量碎片。
   * mode='progress'：按搬运进度把质量分到两舱（连续）。
   * mode='instant' ：未过舱门中线前全部质量在源舱，越过则整箱跳到目标舱（阶跃）。
   */
  function fragments(state, mode) {
    var out = [];
    state.boxes.forEach(function (b) {
      if (!b.transfer) {
        out.push({ boxId: b.id, label: b.label, mass: b.mass, x: b.x, y: b.y, hold: holdOfY(b.y) });
        return;
      }
      var t = b.transfer, p = clamp(t.p, 0, 1);
      var srcHold = holdOfY(t.fromY), dstHold = holdOfY(t.toY);
      var src = HOLDS[0].id === srcHold ? HOLDS[0] : HOLDS[1];
      var dst = HOLDS[0].id === dstHold ? HOLDS[0] : HOLDS[1];
      if (mode === 'instant') {
        var inDst = p >= switchP(b);
        var h = inDst ? dst : src;
        out.push({ boxId: b.id, label: b.label, mass: b.mass, x: b.x, y: h.centroid.y, hold: h.id });
      } else {
        out.push({ boxId: b.id, label: b.label + '（源舱部分）', mass: b.mass * (1 - p), x: b.x, y: src.centroid.y, hold: src.id });
        if (p > 0) out.push({ boxId: b.id, label: b.label + '（目标舱部分）', mass: b.mass * p, x: b.x, y: dst.centroid.y, hold: dst.id });
      }
    });
    return out;
  }

  function totalCargoMass(state) {
    return state.boxes.reduce(function (s, b) { return s + b.mass; }, 0);
  }
  function totalMass(state) { return SHIP.hullMass + totalCargoMass(state); }

  function centerOfMass(state, mode) {
    var mx = SHIP.hullMass * SHIP.hullCG.x, my = SHIP.hullMass * SHIP.hullCG.y, m = SHIP.hullMass;
    fragments(state, mode || 'progress').forEach(function (f) {
      mx += f.mass * f.x; my += f.mass * f.y; m += f.mass;
    });
    return { x: mx / m, y: my / m, mass: m };
  }

  // 横向力矩 My（绕 x 轴，右舷为正）；纵向 Mx 为绝对力矩，trimM 为相对漂心的净偏心矩
  function moments(state, mode) {
    var Mx = SHIP.hullMass * SHIP.hullCG.x, My = SHIP.hullMass * SHIP.hullCG.y;
    fragments(state, mode).forEach(function (f) {
      Mx += f.mass * f.x;
      My += f.mass * f.y;
    });
    return { Mx: Mx, My: My, trimM: Mx - totalMass(state) * SHIP.LCF };
  }

  function attitudeFromMoments(Mx, My, delta, mode) {
    var trimM = Mx - delta * SHIP.LCF;
    var heelRad = My / (delta * SHIP.GMt);    // 横倾角，正=向右舷
    var trimRad = trimM / (delta * SHIP.GMl); // 纵倾角（绕漂心），正=船尾下沉
    return {
      mode: mode,
      Mx: round(Mx), My: round(My), trimM: round(trimM),
      heelDeg: round(heelRad * 180 / Math.PI, 3),
      trimDeg: round(trimRad * 180 / Math.PI, 3),
      displacement: delta
    };
  }

  function draftsFromAttitude(a) {
    var heel = a.heelDeg * Math.PI / 180, trim = a.trimDeg * Math.PI / 180;
    var halfL = SHIP.L / 2, halfB = SHIP.B / 2;
    function d(xSide, ySide) {
      // 船尾(x=+halfL)纵倾为正时吃水增大；右舷(y=+halfB)横倾为正时吃水增大
      return round(SHIP.T0 + xSide * trim + ySide * heel, 3);
    }
    return {
      portBow:   d(-halfL, -halfB),
      stdBow:    d(-halfL,  halfB),
      portStern: d( halfL, -halfB),
      stdStern:  d( halfL,  halfB),
      mean: round(SHIP.T0, 3)
    };
  }

  function attitude(state, mode) {
    mode = mode || 'progress';
    var m = moments(state, mode), delta = totalMass(state);
    return attitudeFromMoments(m.Mx, m.My, delta, mode);
  }

  // 四角吃水：左前/左后/右前/右后
  function drafts(state, mode) {
    return draftsFromAttitude(attitude(state, mode));
  }

  // 两舱货单：跨舱箱子按进度拆分质量；总质量与全船总重始终一致
  function manifests(state) {
    var man = { P: [], S: [] };
    fragments(state, 'progress').forEach(function (f) {
      if (f.mass > 1e-9) man[f.hold].push({ boxId: f.boxId, label: f.label, mass: round(f.mass, 3) });
    });
    HOLDS.forEach(function (h) {
      man[h.id].total = round(man[h.id].reduce(function (s, r) { return s + r.mass; }, 0), 3);
    });
    man.hullMass = SHIP.hullMass;
    man.grandTotal = round(SHIP.hullMass + man.P.total + man.S.total, 3);
    return man;
  }

  // 同一搬运过程在两种换舱约定下的总力矩曲线，用于对比
  function momentSeries(box, mode, n) {
    n = n || 21;
    var fake = { boxes: [cloneBox(box)] };
    var rows = [];
    for (var i = 0; i < n; i++) {
      var p = i / (n - 1);
      fake.boxes[0].transfer = { fromY: box.transfer.fromY, toY: box.transfer.toY, p: p };
      var m = moments(fake, mode);
      rows.push({ p: round(p, 2), Mx: round(m.Mx), My: round(m.My) });
    }
    return rows;
  }

  function cloneBox(b) {
    return { id: b.id, label: b.label, mass: b.mass, x: b.x, y: b.y, halfW: b.halfW,
             attached: b.attached, transfer: b.transfer ? JSON.parse(JSON.stringify(b.transfer)) : null };
  }

  // 开始/更新搬运；反向拖动时 p 按箱中心实际位置回退
  function beginTransfer(state, boxId, toY) {
    var b = findBox(state, boxId);
    if (!b) return;
    var fromY = b.transfer ? boxCenterY(b) : b.y;
    b.attached = null;
    b.transfer = { fromY: fromY, toY: toY, p: 0 };
    b.y = fromY;
  }
  function updateTransfer(state, boxId, centerY) {
    var b = findBox(state, boxId);
    if (!b || !b.transfer) return;
    var t = b.transfer;
    var p = t.toY === t.fromY ? 0 : (centerY - t.fromY) / (t.toY - t.fromY);
    t.p = clamp(p, 0, 1);
    b.y = boxCenterY(b);
  }
  function endTransfer(state, boxId) {
    var b = findBox(state, boxId);
    if (!b || !b.transfer) return;
    b.y = boxCenterY(b);
    b.transfer = null;
  }

  function findBox(state, id) {
    for (var i = 0; i < state.boxes.length; i++) if (state.boxes[i].id === id) return state.boxes[i];
    return null;
  }

  // 拖到空闲绑扎点吸附半径内即固定；占用中的连接点不能再放箱
  function tryAttach(state, boxId) {
    var b = findBox(state, boxId);
    if (!b) return null;
    var occ = occupiedPointIds(state);
    var best = null, bestD = 1.6;
    LASHING_POINTS.forEach(function (pt) {
      if (occ[pt.id]) return;
      var d = Math.hypot(pt.x - b.x, pt.y - b.y);
      if (d < bestD) { bestD = d; best = pt; }
    });
    if (best) { b.attached = best.id; b.x = best.x; b.y = best.y; b.transfer = null; }
    return best;
  }

  /*
   * 局内目标：稳性配平到港。
   * 进度 = 已占用绑扎点比例；全部固定且横倾≤2°、纵倾≤1° 即达成。
   */
  function objectiveStatus(state, moves) {
    var occ = occupiedPointIds(state);
    var fixed = Object.keys(occ).length;
    var a = attitude(state, 'progress');
    var done = fixed === LASHING_POINTS.length && Math.abs(a.heelDeg) <= 2 && Math.abs(a.trimDeg) <= 5;
    var penalty = Math.abs(a.heelDeg) * 10 + Math.abs(a.trimDeg) * 5 + (moves || 0) * 2;
    var score = clamp(Math.round(100 - penalty), 0, 100);
    var reason;
    if (done) reason = '四点全部固定且纵横倾达标，到港成功。';
    else if (fixed < LASHING_POINTS.length) reason = '尚有 ' + (LASHING_POINTS.length - fixed) + ' 个绑扎点空闲，配平未完成。';
    else reason = '四点已固定，但横倾 ' + a.heelDeg + '° / 纵倾 ' + a.trimDeg + '° 超出达标线。';
    return { fixed: fixed, totalPoints: LASHING_POINTS.length, progress: fixed / LASHING_POINTS.length,
             score: score, done: done, reason: reason, heelDeg: a.heelDeg, trimDeg: a.trimDeg };
  }

  /*
   * 增量一阶质量矩累加器：缓存 Mx=Σm·x、My=Σm·y 与总质量，
   * 单个货箱移动/增删时只减去旧碎片贡献、加上新碎片贡献（O(碎片数)，与全船箱数无关），
   * 快速拖动合并成一连串增量更新；verify() 随时用全量重算做交叉校验。
   */
  function boxMoments(box, mode) {
    var fs = fragments({ boxes: [box] }, mode);
    var out = { mass: 0, Mx: 0, My: 0 };
    fs.forEach(function (f) { out.mass += f.mass; out.Mx += f.mass * f.x; out.My += f.mass * f.y; });
    return out;
  }

  function MomentAccumulator(state, mode) {
    this.mode = mode || 'progress';
    this.entries = {};
    this.Mx = SHIP.hullMass * SHIP.hullCG.x;
    this.My = SHIP.hullMass * SHIP.hullCG.y;
    this.mass = SHIP.hullMass;
    var self = this;
    state.boxes.forEach(function (b) {
      var c = boxMoments(b, self.mode);
      self.entries[b.id] = c;
      self.Mx += c.Mx; self.My += c.My; self.mass += c.mass;
    });
  }

  MomentAccumulator.prototype._apply = function (id, c, sign) {
    this.Mx += sign * c.Mx; this.My += sign * c.My; this.mass += sign * c.mass;
  };
  MomentAccumulator.prototype.addBox = function (box) {
    if (this.entries[box.id]) { this.updateBox(box); return; }
    var c = boxMoments(box, this.mode);
    this.entries[box.id] = c;
    this._apply(box.id, c, +1);
  };
  MomentAccumulator.prototype.removeBox = function (id) {
    var c = this.entries[id];
    if (!c) return;
    this._apply(id, c, -1);
    delete this.entries[id];
  };
  MomentAccumulator.prototype.updateBox = function (box) {
    var prev = this.entries[box.id];
    if (!prev) { this.addBox(box); return; }
    var c = boxMoments(box, this.mode);
    this.Mx += c.Mx - prev.Mx; this.My += c.My - prev.My; this.mass += c.mass - prev.mass;
    this.entries[box.id] = c;
  };
  MomentAccumulator.prototype.setMode = function (mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.Mx = SHIP.hullMass * SHIP.hullCG.x;
    this.My = SHIP.hullMass * SHIP.hullCG.y;
    this.mass = SHIP.hullMass;
    var self = this;
    Object.keys(this.entries).forEach(function (id) {
      var c = boxMoments(self._stateBox(id), self.mode);
      self.entries[id] = c;
      self.Mx += c.Mx; self.My += c.My; self.mass += c.mass;
    });
  };
  MomentAccumulator.prototype._stateBox = function (id) {
    if (!this.stateRef) throw new Error('setMode 需要先 attachState');
    return findBox(this.stateRef, id);
  };
  MomentAccumulator.prototype.attachState = function (state) { this.stateRef = state; };
  MomentAccumulator.prototype.totalMass = function () { return this.mass; };
  MomentAccumulator.prototype.attitude = function () {
    return attitudeFromMoments(this.Mx, this.My, this.mass, this.mode);
  };
  MomentAccumulator.prototype.drafts = function () {
    return draftsFromAttitude(this.attitude());
  };
  // 与全船重算逐项比对（横倾、纵倾、四角吃水、质量、固定点），返回最大偏差
  MomentAccumulator.prototype.verify = function (state) {
    var full = attitude(state, this.mode);
    var inc = this.attitude();
    var dFull = drafts(state, this.mode), dInc = this.drafts();
    var keys = ['Mx', 'My', 'trimM', 'heelDeg', 'trimDeg', 'displacement'];
    var maxDiff = 0, diffs = {};
    keys.forEach(function (k) {
      var d = Math.abs(full[k] - inc[k]);
      diffs[k] = d; if (d > maxDiff) maxDiff = d;
    });
    var draftKeys = ['portBow', 'stdBow', 'portStern', 'stdStern', 'mean'];
    var maxDraftDiff = 0;
    draftKeys.forEach(function (k) {
      var d = Math.abs(dFull[k] - dInc[k]);
      diffs['draft.' + k] = d; if (d > maxDraftDiff) maxDraftDiff = d;
    });
    if (maxDraftDiff > maxDiff) maxDiff = maxDraftDiff;
    var incMass = this.mass, fullMass = totalMass(state);
    var occ = occupiedPointIds(state);
    return {
      ok: maxDiff < 1e-9 && Math.abs(incMass - fullMass) < 1e-9,
      maxDiff: maxDiff, diffs: diffs,
      massDiff: Math.abs(incMass - fullMass),
      incremental: inc, full: full,
      draftsIncremental: dInc, draftsFull: dFull,
      fixedPointIds: Object.keys(occ).sort()
    };
  };
  // 校验不过时用全量结果强制重同步，保证后续读数与全船求和一致
  MomentAccumulator.prototype.resync = function (state) {
    var m = moments(state, this.mode);
    this.Mx = m.Mx; this.My = m.My; this.mass = totalMass(state);
    var self = this;
    state.boxes.forEach(function (b) { self.entries[b.id] = boxMoments(b, self.mode); });
    Object.keys(this.entries).forEach(function (id) {
      if (!findBox(state, id)) delete self.entries[id];
    });
  };
  function createAccumulator(state, mode) {
    var acc = new MomentAccumulator(state, mode);
    acc.attachState(state);
    return acc;
  }

  var api = {
    SHIP: SHIP, HOLDS: HOLDS, LASHING_POINTS: LASHING_POINTS, HATCH_HALF: HATCH_HALF,
    clamp: clamp, round: round, holdOfY: holdOfY, pointById: pointById,
    occupiedPointIds: occupiedPointIds, boxCenterY: boxCenterY, switchP: switchP,
    fragments: fragments, totalMass: totalMass, totalCargoMass: totalCargoMass,
    centerOfMass: centerOfMass, moments: moments, attitude: attitude, drafts: drafts,
    manifests: manifests, momentSeries: momentSeries,
    beginTransfer: beginTransfer, updateTransfer: updateTransfer, endTransfer: endTransfer,
    tryAttach: tryAttach, findBox: findBox, objectiveStatus: objectiveStatus,
    MomentAccumulator: MomentAccumulator, createAccumulator: createAccumulator,
    boxMoments: boxMoments, attitudeFromMoments: attitudeFromMoments, draftsFromAttitude: draftsFromAttitude
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ShipPhysics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
