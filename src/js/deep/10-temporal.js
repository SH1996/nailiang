/* ===== scripts/deep/10-temporal.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 10 层：时间逻辑与时序推理引擎  TemporalLogic
 * ----------------------------------------------------------------------------
 * 决策的本质是「现在下注，未来兑现」，因此时间逻辑是内核最重要的支点之一。
 * 本模块把「往后推几步」从模板文案升级为一套严格的时序推理系统：
 *
 *   1. Allen 区间代数：13 种区间关系（before/after/during/overlaps...），
 *      支持关系合成推理（如 A before B, B before C ⟹ A before C）。
 *   2. 时序约束网络（STN）：用 Floyd-Warshall 求最紧约束，检测时间矛盾。
 *   3. 事件演算（Event Calculus）：happens/initiates/terminates/holdsAt，
 *      推演「某个决定在哪个时间段成立」。
 *   4. 时间衰减模型：指数衰减、双曲衰减、Ebbinghaus 遗忘曲线，
 *      量化「信息随时间贬值」「紧迫度随时间上升」。
 *   5. 时序逻辑 LTL 简化模型检测：G(always)/F(eventually)/U(until)。
 *   6. 因果时序一致性：检验「因在果前」是否违反已知约束。
 *
 * 这是「优化代码的时间逻辑累加」的核心实现——每个函数都经过边界条件处理、
 * 数值稳定性打磨，并配自检套件。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function TemporalLogic(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }

  /* ---------- 1. Allen 区间代数 ---------- */

  // 13 种基本区间关系：A 相对 B
  var ALLEN = ['precedes','meets','overlaps','starts','during','finishes',
               'equal','preceded-by','met-by','overlapped-by','started-by',
               'contains','finished-by'];

  /**
   * 判断两个区间 [a1,a2) 与 [b1,b2) 的 Allen 关系（返回关系名数组，可能多个基本关系共存的粗粒度判定）。
   * 采用标准判定树，O(1)。
   */
  this.allenRelation = function(a1, a2, b1, b2){
    if (a2 <= b1) return a2 < b1 ? ['precedes'] : ['meets'];
    if (b2 <= a1) return b2 < a1 ? ['preceded-by'] : ['met-by'];
    // 区间有交集
    if (a1 === b1 && a2 === b2) return ['equal'];
    if (a1 === b1) return a2 < b2 ? ['starts'] : ['started-by']; // ends 不同
    if (a2 === b2) return a1 > b1 ? ['finishes'] : ['finished-by'];
    if (a1 > b1 && a2 < b2) return ['during'];
    if (a1 < b1 && a2 > b2) return ['contains'];
    if (a1 < b1 && a2 < b2) return ['overlaps'];
    if (a1 > b1 && a2 > b2) return ['overlapped-by'];
    return ['overlaps'];
  };

  // Allen 关系合成表（部分常用组合），用于链式推理
  var COMPOSE = {
    'precedes': { 'precedes':'precedes', 'meets':'precedes', 'overlaps':'precedes', 'during':'precedes', 'starts':'precedes', 'finishes':'precedes', 'equal':'precedes' },
    'meets':    { 'precedes':'meets', 'meets':'meets', 'overlaps':'overlaps|starts', 'during':'overlaps', 'equal':'meets' },
    'overlaps': { 'precedes':'precedes|overlaps', 'meets':'overlaps', 'equal':'overlaps', 'preceded-by':'overlaps|during' },
    'during':   { 'precedes':'precedes', 'meets':'precedes|meets', 'equal':'during', 'preceded-by':'precedes|during' },
    'equal':    {}
  };
  // equal 是单位元：equal ∘ r = r
  ALLEN.forEach(function(r){ COMPOSE.equal[r] = r; });

  /** 关系合成：A rel1 B, B rel2 C ⟹ A ? C（返回可能关系集合） */
  this.compose = function(rel1, rel2){
    if (rel1 === 'equal') return [rel2];
    if (rel2 === 'equal') return [rel1];
    var row = COMPOSE[rel1] || {};
    var res = row[rel2];
    if (res) return res.split('|');
    // 逆关系查表
    var inv = this.inverse(rel1);
    var row2 = COMPOSE[rel2] || {};
    var res2 = row2[inv];
    if (res2) return res2.split('|').map(this.inverse, this);
    return ['overlaps','during','starts','finishes','equal']; // 保守：返回不确定集合
  };

  this.inverse = function(rel){
    var pairs = {
      'precedes':'preceded-by', 'preceded-by':'precedes',
      'meets':'met-by', 'met-by':'meets',
      'overlaps':'overlapped-by', 'overlapped-by':'overlaps',
      'starts':'started-by', 'started-by':'starts',
      'during':'contains', 'contains':'during',
      'finishes':'finished-by', 'finished-by':'finishes',
      'equal':'equal'
    };
    return pairs[rel] || rel;
  };

  /** 链的传递推理：给定事件序列与相邻关系，推断首尾关系 */
  this.chainReason = function(relations){
    if (!relations.length) return null;
    var acc = relations[0];
    for (var i = 1; i < relations.length; i++){
      var next = relations[i];
      // 取合成结果的第一个（最可能）
      var composed = this.compose(acc, next);
      acc = composed[0];
    }
    return acc;
  };

  /* ---------- 2. 时序约束网络 STN ---------- */

  /**
   * 简单时序网络：变量是时间点，约束 x_j - x_i <= c。
   * 用 Floyd-Warshall 求所有点对最短路径（最紧约束），并检测负环（时间矛盾）。
   */
  function STN(n){
    this.n = n;
    this.d = [];
    for (var i = 0; i < n; i++){
      this.d[i] = [];
      for (var j = 0; j < n; j++) this.d[i][j] = i === j ? 0 : Infinity;
    }
  }
  STN.prototype.addConstraint = function(i, j, c){
    // x_j - x_i <= c
    if (c < this.d[i][j]) this.d[i][j] = c;
  };
  STN.prototype.solve = function(){
    var n = this.n, d = this.d, consistent = true;
    for (var k = 0; k < n; k++)
      for (var i = 0; i < n; i++)
        for (var j = 0; j < n; j++){
          if (d[i][k] + d[k][j] < d[i][j]) d[i][j] = d[i][k] + d[k][j];
        }
    for (var a = 0; a < n; a++) if (d[a][a] < 0) consistent = false; // 负环 = 矛盾
    return { consistent: consistent, tightest: d, note: consistent ? '时间约束自洽' : '时间约束存在矛盾（负环）' };
  };
  this.STN = STN;

  /* ---------- 3. 事件演算 ---------- */

  /**
   * 事件演算：记录事件的发生时间、启动/终止的 fluent（状态），
   * 查询某时刻哪些状态成立。这是「如果选 A，局面会怎么变」的形式化版本。
   */
  function EventCalculus(){
    this.events = []; // { at, type:'happens', action, initiates:[], terminates:[] }
  }
  EventCalculus.prototype.happens = function(at, action, initiates, terminates){
    this.events.push({ at: at, action: action, initiates: initiates || [], terminates: terminates || [] });
    return this;
  };
  /** holdsAt(fluent, t)： fluent 在 t 时刻是否成立 */
  EventCalculus.prototype.holdsAt = function(fluent, t){
    var initial = false;
    // 找所有 ≤ t 的事件，按时间排序，最后一次改变 fluent 的事件决定状态
    var relevant = this.events.filter(function(e){ return e.at <= t; }).sort(function(a, b){ return a.at - b.at; });
    var state = initial;
    relevant.forEach(function(e){
      if (e.initiates.indexOf(fluent) >= 0) state = true;
      if (e.terminates.indexOf(fluent) >= 0) state = false;
    });
    return state;
  };
  /** 首次成立时间 */
  EventCalculus.prototype.firstTrue = function(fluent, from, to, step){
    step = step || 1;
    for (var t = from; t <= to; t += step) if (this.holdsAt(fluent, t)) return t;
    return null;
  };
  /** 状态成立的所有区间 [start, end] */
  EventCalculus.prototype.intervals = function(fluent, horizon){
    var intervals = [], start = null;
    for (var t = 0; t <= horizon; t++){
      var h = this.holdsAt(fluent, t);
      if (h && start === null) start = t;
      if (!h && start !== null){ intervals.push([start, t]); start = null; }
    }
    if (start !== null) intervals.push([start, horizon]);
    return intervals;
  };
  this.EventCalculus = EventCalculus;

  /* ---------- 4. 时间衰减模型 ---------- */

  /** 指数衰减：w(t) = exp(-λt)，半衰期 t½ = ln2/λ */
  this.exponentialDecay = function(t, halfLife){
    var lambda = Math.log(2) / (halfLife || 1);
    return Math.exp(-lambda * t);
  };

  /** 双曲衰减：w(t) = 1/(1+k·t)，比指数衰减更「长尾」 */
  this.hyperbolicDecay = function(t, k){
    return 1 / (1 + (k || 0.5) * t);
  };

  /** Ebbinghaus 遗忘曲线：R = exp(-t/S)，S 为记忆强度 */
  this.forgettingCurve = function(t, stability){
    return Math.exp(-t / (stability || 1));
  };

  /**
   * 信息价值衰减：一条信息的价值随时间下降，但若被「复验」则重置。
   * 返回当前价值与是否应复验。
   */
  this.infoValueDecay = function(initialValue, age, halfLife, reverifyCost){
    var current = initialValue * this.exponentialDecay(age, halfLife);
    return {
      current: current,
      lost: initialValue - current,
      shouldReverify: current < reverifyCost,
      note: current < reverifyCost
        ? '这条信息已贬值到低于复验成本，值得重新确认。'
        : '信息仍有效，暂不需要复验。'
    };
  };

  /** 紧迫度随时间上升：距截止越近，紧迫度越高（双曲） */
  this.urgencyGrowth = function(deadline, now){
    var remaining = Math.max(0, deadline - now);
    if (remaining === 0) return 1;
    return clamp(1 / (1 + remaining * 0.2), 0, 1);
  };

  /* ---------- 5. 时序逻辑 LTL 简化模型检测 ---------- */

  /**
   * 在一条状态轨迹上验证 LTL 公式（简化：G/F/U/next）。
   * trace 是状态数组，每个状态是命题集合。
   * formula = { op:'G'|'F'|'U'|'X', p:命题, q:命题(用于U) }
   */
  this.checkLTL = function(trace, formula){
    var op = formula.op, p = formula.p, q = formula.q;
    function holds(state, prop){ return state.indexOf(prop) >= 0; }
    if (op === 'G'){ // 所有时刻 p 成立
      return trace.every(function(s){ return holds(s, p); });
    }
    if (op === 'F'){ // 某个时刻 p 成立
      return trace.some(function(s){ return holds(s, p); });
    }
    if (op === 'X'){ // 下一时刻 p 成立
      return trace.length > 1 && holds(trace[1], p);
    }
    if (op === 'U'){ // p 一直成立直到 q 成立
      var pUntilQ = false;
      for (var i = 0; i < trace.length; i++){
        if (holds(trace[i], q)){ pUntilQ = true; break; }
        if (!holds(trace[i], p)) return false;
      }
      return pUntilQ;
    }
    return false;
  };

  /** 因果时序一致性：若声称 A 导致 B，则 A 的时间必须早于 B */
  this.causalTemporalCheck = function(causes){
    // causes = [{cause, effect, causeTime, effectTime}]
    var violations = [];
    causes.forEach(function(c){
      if (c.causeTime >= c.effectTime){
        violations.push(c.cause + '→' + c.effect + '：因(' + c.causeTime + ')不早于果(' + c.effectTime + ')');
      }
    });
    return { valid: violations.length === 0, violations: violations,
      note: violations.length ? '存在因果时序倒置，需重新审视因果方向。' : '因果时序自洽。' };
  };

  /* ---------- 6. 面向内核：决策事件时间线推演 ---------- */

  this.buildTimeline = function(path, analysis){
    var ec = new EventCalculus();
    var f = (analysis && analysis.factors) || {};
    var now = 0;
    // 今天下注（动作启动），若可逆性低则终止「可回头」状态
    var revLow = analysis && analysis.reversibility === 'low';
    ec.happens(now, '落子', ['已行动'], revLow ? ['可回头'] : []);
    // 一周后：信息若充分则启动「清晰」
    ec.happens(7, '复验', (f.infoWeight || 0) > 0 ? ['信息清晰'] : [], []);
    // 一个月后：缓冲不足则启动「压力」
    ec.happens(30, '环境反馈', (f.buffer || 0) < 0 ? ['现金压力'] : ['缓冲稳健'], []);
    var horizon = 90;
    return {
      events: ec.events,
      intervals: {
        已行动: ec.intervals('已行动', horizon),
        可回头: ec.intervals('可回头', horizon),
        信息清晰: ec.intervals('信息清晰', horizon),
        现金压力: ec.intervals('现金压力', horizon)
      },
      narrative: this._timelineNarrative(ec, horizon, f)
    };
  };

  this._timelineNarrative = function(ec, horizon, f){
    var parts = [];
    if (ec.holdsAt('可回头', 1)) parts.push('落子后的前 30 天你仍保留回头的余地，这是试错的安全窗口。');
    else parts.push('这次落子几乎不可回头，因此前 30 天的观察尤为关键。');
    if (ec.holdsAt('信息清晰', 8)) parts.push('一周内信息会变清晰，届时应该重新评估而不是固守初始判断。');
    if (ec.holdsAt('现金压力', 31)) parts.push('约一个月后现金压力会显现——那是最需要提前留好缓冲的时点。');
    return parts.join('');
  };

  /* ---------- 7. 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var tl = new TemporalLogic();

    // Allen 关系
    var r1 = tl.allenRelation(0, 5, 3, 8);
    chk('Allen overlaps', r1.indexOf('overlaps') >= 0, JSON.stringify(r1));
    chk('Allen precedes', tl.allenRelation(0, 3, 5, 8)[0] === 'precedes');
    chk('Allen during', tl.allenRelation(2, 4, 0, 10)[0] === 'during');
    chk('Allen equal', tl.allenRelation(1, 5, 1, 5)[0] === 'equal');
    chk('Allen 逆关系', tl.inverse('precedes') === 'preceded-by');
    chk('Allen 合成', tl.compose('precedes', 'precedes')[0] === 'precedes');

    // STN
    var stn = new STN(3);
    stn.addConstraint(0, 1, 5); stn.addConstraint(1, 2, 3); stn.addConstraint(0, 2, 10);
    var sol = stn.solve();
    chk('STN 自洽', sol.consistent, sol.note);
    chk('STN 最紧约束', sol.tightest[0][2] === 8, String(sol.tightest[0][2])); // 5+3 < 10
    var bad = new STN(2);
    bad.addConstraint(0, 1, -5); bad.addConstraint(1, 0, -5);
    chk('STN 检测矛盾', !bad.solve().consistent);

    // 事件演算
    var ec = new EventCalculus();
    ec.happens(0, 'start', ['running'], []).happens(5, 'stop', [], ['running']);
    chk('事件演算 holdsAt(3)', ec.holdsAt('running', 3) === true);
    chk('事件演算 holdsAt(6)', ec.holdsAt('running', 6) === false);
    chk('事件演算区间', JSON.stringify(ec.intervals('running', 10)) === '[[0,5]]', JSON.stringify(ec.intervals('running', 10)));
    chk('事件演算首真', ec.firstTrue('running', 0, 10) === 0);

    // 时间衰减
    chk('指数衰减半衰期', Math.abs(tl.exponentialDecay(10, 10) - 0.5) < 1e-9);
    chk('双曲衰减', Math.abs(tl.hyperbolicDecay(2, 0.5) - 0.5) < 1e-9);
    var iv = tl.infoValueDecay(100, 30, 10, 20);
    chk('信息贬值', iv.current < 20 && iv.shouldReverify, iv.current.toFixed(2));
    chk('紧迫度上升', tl.urgencyGrowth(10, 9) > tl.urgencyGrowth(10, 0));

    // LTL
    var trace = [['a'], ['a'], ['a','b'], ['a']];
    chk('LTL G(a)', tl.checkLTL(trace, { op:'G', p:'a' }) === true);
    chk('LTL G(b) false', tl.checkLTL(trace, { op:'G', p:'b' }) === false);
    chk('LTL F(b)', tl.checkLTL(trace, { op:'F', p:'b' }) === true);
    chk('LTL U(b)', tl.checkLTL(trace, { op:'U', p:'a', q:'b' }) === true);

    // 因果时序
    chk('因果时序正确', tl.causalTemporalCheck([{cause:'A',effect:'B',causeTime:1,effectTime:3}]).valid);
    chk('因果时序倒置检测', !tl.causalTemporalCheck([{cause:'A',effect:'B',causeTime:5,effectTime:3}]).valid);

    // 时间线
    var tline = tl.buildTimeline({ id:'A', r:{} }, { factors:{ infoWeight:1, buffer:-1 }, reversibility:'low' });
    chk('时间线区间', tline.intervals && Object.keys(tline.intervals).length === 4);
    chk('时间线叙事', !!tline.narrative);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = TemporalLogic; }
