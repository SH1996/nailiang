/* ===== scripts/deep/11-decision-tree.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 11 层：决策树、信息价值与最优停止  DecisionTree
 * ----------------------------------------------------------------------------
 * 「今天该做什么」「要不要再等等看」——这两个问题在决策论里有严格答案：
 *
 *   1. 决策树回滚（roll-back）：从叶子往根倒推期望效用，找出最优策略。
 *   2. 信息价值 VOI（Value of Information）：
 *      - EVPI（完全信息期望价值）：若预知未来，最多值多少钱？
 *      - EVSI（样本信息期望价值）：一次调研/咨询值不值它的成本？
 *      这直接回答「先验证再决定」这条路径是否划算。
 *   3. 最优停止（Optimal Stopping）：
 *      - 秘书问题（37% 法则）：什么时候该停止观望、锁定选择？
 *      - 带成本的动态停止：等待有成本时，何时落子最优。
 *   4. 后悔最小化（Minimax Regret）：在不确定下选择最大后悔最小的方案。
 *
 * 这是「冷静下棋」里「落子建议」的理论内核：不是拍脑袋说「去做」，
 * 而是算出「现在做」比「再等等」多值多少。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function DecisionTreeEngine(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }

  /* ---------- 1. 决策树回滚 ---------- */

  /**
   * 决策树节点：{ type:'decision'|'chance'|'leaf', children, probs, value }
   * decision 节点取子节点最大价值；chance 节点取概率加权期望。
   */
  this.rollback = function(node){
    if (node.type === 'leaf') return { value: node.value, choice: null };
    if (node.type === 'chance'){
      var v = 0;
      node.children.forEach(function(c, i){ v += (node.probs[i] || 0) * this.rollback(c).value; }, this);
      return { value: v, choice: null };
    }
    // decision
    var best = -Infinity, bestIdx = 0, vals = [];
    node.children.forEach(function(c, i){
      var r = this.rollback(c);
      vals.push(r.value);
      if (r.value > best){ best = r.value; bestIdx = i; }
    }, this);
    return { value: best, choice: bestIdx, childValues: vals, label: node.label };
  };

  /* ---------- 2. 信息价值 ---------- */

  /**
   * EVPI：完全信息期望价值 = E[max 收益 | 知道结果] - max E[收益 | 不知道]
   * states: 自然状态数组；probs: 状态概率；actions: 各行动在各状态下的收益矩阵。
   */
  this.evpi = function(states, probs, actions){
    // 不知道信息时：每个行动的期望收益，取最大
    var expValues = actions.map(function(payoffs){
      return sum(payoffs.map(function(v, i){ return v * probs[i]; }));
    });
    var bestWithout = Math.max.apply(null, expValues);
    // 知道状态时：每个状态下取最优行动的收益，再按状态概率加权
    var withInfo = 0;
    for (var s = 0; s < states.length; s++){
      var bestInState = -Infinity;
      actions.forEach(function(payoffs){ if (payoffs[s] > bestInState) bestInState = payoffs[s]; });
      withInfo += probs[s] * bestInState;
    }
    return {
      expectedWithoutInfo: bestWithout,
      expectedWithPerfectInfo: withInfo,
      evpi: withInfo - bestWithout,
      note: withInfo - bestWithout > 0
        ? '完全信息值 ' + (withInfo - bestWithout).toFixed(2) + '——这是「如果先知先觉」能多拿的价值上限，任何调研都不该超过它。'
        : '当前最优行动在每种状态下都已是最佳，信息没有额外价值。'
    };
  };

  /**
   * EVSI：样本信息期望价值。
   * 一个信号（如咨询/试水）以一定准确率预示真实状态，计算它对决策的改善。
   * signalAccuracy: 信号正确率；signalCost: 信号成本。
   */
  this.evsi = function(states, probs, actions, signalAccuracy, signalCost){
    var self = this;
    var acc = clamp(signalAccuracy || 0.7, 0.5, 1);
    // 模拟两组信号：positive（指示状态0更好）、negative（指示状态1更好）
    // 用贝叶斯更新后验，计算各信号下的最优行动
    var totalGain = 0;
    var signalProb = [0.5, 0.5]; // 简化：信号正负各半
    for (var sig = 0; sig < 2; sig++){
      // 信号 sig 下的后验（用似然更新）
      var posterior = states.map(function(_, s){
        var like = (s === sig) ? acc : (1 - acc);
        return probs[s] * like;
      });
      var ps = sum(posterior);
      posterior = posterior.map(function(p){ return p / ps; });
      // 后验下最优行动期望收益
      var expVals = actions.map(function(payoffs){
        return sum(payoffs.map(function(v, i){ return v * posterior[i]; }));
      });
      totalGain += signalProb[sig] * Math.max.apply(null, expVals);
    }
    // 无信息时的最优
    var exp0 = actions.map(function(payoffs){ return sum(payoffs.map(function(v, i){ return v * probs[i]; })); });
    var without = Math.max.apply(null, exp0);
    var evsi = totalGain - without;
    return {
      evsi: evsi, cost: signalCost, net: evsi - signalCost,
      worthIt: evsi > signalCost,
      note: evsi > signalCost
        ? '这次「信号」（咨询/试水）的期望价值 ' + evsi.toFixed(2) + ' 高于成本 ' + signalCost + '，值得做。'
        : '信号价值 ' + evsi.toFixed(2) + ' 低于成本 ' + signalCost + '，直接决策更划算。'
    };
  };

  /* ---------- 3. 最优停止 ---------- */

  /**
   * 秘书问题：n 个候选，依次观察不可回头，求最优停止策略。
   * 经典结果：观察前 r≈n/e（约 37%）不选，之后遇到比之前都好的就选；成功概率≈1/e。
   */
  this.secretaryProblem = function(n){
    var r = Math.max(1, Math.round(n / Math.E));
    // 经典公式：P = (r/n)·Σ_{j=r}^{n-1} 1/j
    // 推导：最优候选在第 k 位(k>r)的概率 1/n，且前 k-1 位最优者须落在前 r 位(概率 r/(k-1))。
    var p = 0;
    for (var j = r; j < n; j++) p += 1 / j;
    var successProb = (r / n) * p;
    return {
      n: n, observeCount: r, observeRatio: r / n,
      successProbability: successProb,
      rule: '先观察 ' + r + ' 个 (~' + Math.round(r/n*100) + '%) 不做选择，之后遇到比前面都好的就锁定。',
      note: '这是「观望多久」的基准线：当选项会消失且不能回头时，过早锁定和无限观望都不优。'
    };
  };

  /**
   * 带成本的动态停止：等待 t 期，每期有成本 c，成功概率随路面积累信息上升。
   * 求使「收益 - 成本」最大的停止时点。
   */
  this.optimalStoppingWithCost = function(maxT, valueFn, costPerPeriod, infoGainRate){
    var bestT = 0, bestNet = -Infinity, curve = [];
    for (var t = 0; t <= maxT; t++){
      // 信息随时间积累，决策质量提升（收益递增但边际递减）
      var quality = 1 - Math.exp(-(infoGainRate || 0.3) * t);
      var gross = valueFn(quality);
      var cost = costPerPeriod * t;
      var net = gross - cost;
      curve.push({ t: t, quality: quality, gross: gross, cost: cost, net: net });
      if (net > bestNet){ bestNet = net; bestT = t; }
    }
    return {
      bestPeriod: bestT, bestNet: bestNet, curve: curve,
      note: bestT === 0
        ? '等待成本超过信息收益——现在就做决定更优。'
        : '最优策略是再观察 ' + bestT + ' 期：这段时间信息价值的增长刚好超过等待成本。'
    };
  };

  /* ---------- 4. 后悔最小化 ---------- */

  this.minimaxRegret = function(states, probs, actions){
    // 构建后悔矩阵：每个状态下，各行动相对该状态最优行动的差距
    var regrets = actions.map(function(payoffs){
      return payoffs.map(function(v, s){
        var bestInState = -Infinity;
        actions.forEach(function(other){ if (other[s] > bestInState) bestInState = other[s]; });
        return bestInState - v;
      });
    });
    var maxRegrets = regrets.map(function(r){ return Math.max.apply(null, r); });
    var minIdx = 0;
    for (var i = 1; i < maxRegrets.length; i++) if (maxRegrets[i] < maxRegrets[minIdx]) minIdx = i;
    return {
      chosenAction: minIdx, maxRegrets: maxRegrets,
      expectedRegrets: regrets.map(function(r){ return sum(r.map(function(v, i){ return v * probs[i]; })); }),
      note: '按「最大后悔最小化」准则，应选择行动 ' + minIdx + '——它保证在最坏情况下的后悔也最小。'
    };
  };

  /* ---------- 5. 面向内核：把「等 vs 做」变成信息价值问题 ---------- */

  this.analyzeWaitVsAct = function(path, analysis){
    var f = (analysis && analysis.factors) || {};
    var infoGap = Math.max(0, f.infoWeight || 0);
    var hasDeadline = (f.deadline || 0) > 0;
    var buffer = f.buffer || 0;

    // 两种行动：A=现在做，B=先验证；两种状态：顺利/受挫
    var probSuccess = 0.6;
    var actions = [
      [5, -3],  // 现在做：顺利+5，受挫-3
      [3, -1]   // 先验证：上限低些但下行也小
    ];
    var evpiR = this.evpi(['顺利','受挫'], [probSuccess, 1-probSuccess], actions);

    // 一次「验证」信号的准确率与成本（现金薄则成本高）
    var acc = 0.68 + infoGap * 0.05;
    var cost = buffer < 0 ? 1.5 : 0.6;
    var evsiR = this.evsi(['顺利','受挫'], [probSuccess, 1-probSuccess], actions, acc, cost);

    // 等待成本：有截止点时高
    var waitCost = hasDeadline ? 0.8 : 0.25;
    var osr = this.optimalStoppingWithCost(6, function(q){ return 2 + 4*q; }, waitCost, 0.5 + infoGap*0.2);

    return {
      pathId: path.id,
      evpi: evpiR, evsi: evsiR, stopping: osr,
      recommendation: evsiR.worthIt && osr.bestPeriod > 0 ? 'verify-first'
                     : hasDeadline ? 'act-now' : 'act-now',
      narrative: this._narrative(evpiR, evsiR, osr, hasDeadline)
    };
  };

  this._narrative = function(evpi, evsi, osr, deadline){
    var parts = [];
    parts.push(evpi.note);
    parts.push(evsi.note);
    if (deadline) parts.push('由于存在明确截止点，等待成本上升：' + osr.note);
    return parts.join(' ');
  };

  /* ---------- 6. 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var d = new DecisionTreeEngine();

    // 决策树回滚
    var tree = { type:'decision', children:[
      { type:'chance', probs:[0.6,0.4], children:[{type:'leaf',value:10},{type:'leaf',value:-5}] },
      { type:'leaf', value:3 }
    ]};
    var rb = d.rollback(tree);
    chk('决策树回滚', Math.abs(rb.value - 4) < 1e-9 && rb.choice === 0, JSON.stringify(rb)); // 0.6*10+0.4*(-5)=4 > 3

    // EVPI
    var e = d.evpi(['好','坏'], [0.5,0.5], [[10,-5],[-2,3]]);
    // 无信息：max(2.5, 0.5)=2.5；有信息：0.5*10+0.5*3=6.5；EVPI=4
    chk('EVPI 计算', Math.abs(e.evpi - 4) < 1e-9, JSON.stringify(e));
    chk('EVPI 非负', e.evpi >= 0);

    // EVSI
    var es = d.evsi(['好','坏'], [0.5,0.5], [[10,-5],[-2,3]], 0.8, 1);
    chk('EVSI 有结果', isFinite(es.evsi) && typeof es.worthIt === 'boolean', JSON.stringify(es));

    // 秘书问题
    var sp = d.secretaryProblem(100);
    chk('秘书 37% 法则', Math.abs(sp.observeRatio - 0.37) < 0.02, sp.observeRatio.toFixed(3));
    chk('秘书成功概率≈0.37', Math.abs(sp.successProbability - 0.368) < 0.02, sp.successProbability.toFixed(3));

    // 最优停止
    var os = d.optimalStoppingWithCost(10, function(q){ return 5*q; }, 0.3, 0.5);
    chk('最优停止有时点', os.bestPeriod >= 0 && os.bestPeriod <= 10, String(os.bestPeriod));
    chk('最优停止曲线', os.curve.length === 11);

    // 后悔最小化
    var mr = d.minimaxRegret(['好','坏'], [0.5,0.5], [[10,0],[0,10]]);
    chk('后悔最小化', mr.chosenAction === 0 || mr.chosenAction === 1);

    // 内核应用
    var app = d.analyzeWaitVsAct({ id:'A' }, { factors:{ infoWeight:1, deadline:1, buffer:-1 }, urgency:'medium' });
    chk('等待vs行动有结论', !!app.recommendation && !!app.narrative, app.recommendation);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = DecisionTreeEngine; }
