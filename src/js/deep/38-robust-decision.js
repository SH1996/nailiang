/* ===== scripts/deep/38-robust-decision.js ===== */
/* ============================================================================
 * 38 · 不确定性下的鲁棒决策
 * ----------------------------------------------------------------------------
 * 当概率本身都不可信时，就不该再算期望值。
 * 这时要换一套准则：最坏情况能接受吗？后悔值有多大？
 * 「我不知道概率」是一种诚实，也是一种更稳的决策姿态。
 *
 * 本模块实现：
 *   五大经典准则：Maximin / Maximax / Hurwicz / Laplace / Minimax Regret
 *   乐观系数连续谱（从极端悲观到极端乐观）
 *   情景树期望值与方差
 *   EVPI（完全信息价值）与 EVSI（样本信息价值）
 *   鲁棒对等（盒式不确定集下的最坏情况优化）
 *   信息缺口决策（IGDT：给定可接受损失，反推需要多大的不确定性余量）
 *   决策矩阵的支配关系与剔除
 *   后悔值的结构性分析
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  /* ------------------------------------------------------------------------
   * 决策矩阵约定：
   *   matrix[i][j] 表示第 i 个方案在第 j 个情景下的收益（越大越好）
   * ---------------------------------------------------------------------- */

  function maximin(matrix){
    var vals = matrix.map(function(row, i){ return { option: i, value: Math.min.apply(null, row) }; });
    vals.sort(function(a, b){ return b.value - a.value; });
    return { best: vals[0], all: vals, criterion: '悲观：先看每个方案最差能差到哪，再选最不坏的' };
  }

  function maximax(matrix){
    var vals = matrix.map(function(row, i){ return { option: i, value: Math.max.apply(null, row) }; });
    vals.sort(function(a, b){ return b.value - a.value; });
    return { best: vals[0], all: vals, criterion: '乐观：先看每个方案最好能好到哪，再选最好的' };
  }

  function hurwicz(matrix, alpha){
    alpha = alpha === undefined ? 0.5 : alpha;
    var vals = matrix.map(function(row, i){
      var mx = Math.max.apply(null, row), mn = Math.min.apply(null, row);
      return { option: i, value: alpha * mx + (1 - alpha) * mn, max: mx, min: mn };
    });
    vals.sort(function(a, b){ return b.value - a.value; });
    return { best: vals[0], all: vals, alpha: alpha,
             criterion: '折中：用乐观系数 α 在最好与最差之间加权，α 越大越敢赌' };
  }

  function laplace(matrix){
    var vals = matrix.map(function(row, i){
      var avg = row.reduce(function(s, x){ return s + x; }, 0) / row.length;
      return { option: i, value: avg };
    });
    vals.sort(function(a, b){ return b.value - a.value; });
    return { best: vals[0], all: vals, criterion: '等可能：假设每个情景概率相同，等价于取平均' };
  }

  /** 后悔矩阵与 Minimax Regret */
  function minimaxRegret(matrix){
    var nCols = matrix[0].length;
    var colMax = [];
    for (var j = 0; j < nCols; j++){
      var mx = -Infinity;
      for (var i = 0; i < matrix.length; i++) mx = Math.max(mx, matrix[i][j]);
      colMax.push(mx);
    }
    var regret = matrix.map(function(row){
      return row.map(function(v, j){ return colMax[j] - v; });
    });
    var vals = regret.map(function(row, i){ return { option: i, value: Math.max.apply(null, row) }; });
    vals.sort(function(a, b){ return a.value - b.value; });
    return { best: vals[0], all: vals, regretMatrix: regret, columnMax: colMax,
             criterion: '后悔最小：先算出「事后诸葛亮」的差距，选最大后悔最小的方案' };
  }

  /** 乐观系数连续谱：从 0 到 1 扫描，看最优方案如何切换 */
  function optimismSpectrum(matrix, steps){
    steps = steps || 10;
    var switches = [], prev = null;
    for (var k = 0; k <= steps; k++){
      var alpha = k / steps;
      var h = hurwicz(matrix, alpha);
      if (h.best.option !== prev){
        switches.push({ alpha: alpha, option: h.best.option });
        prev = h.best.option;
      }
    }
    return { switches: switches, note: '切换点就是「态度改变」的临界心理阈值' };
  }

  /* ------------------------------------------------------------------------
   * 情景树
   * ---------------------------------------------------------------------- */
  function scenarioTree(scenarios){
    // scenarios: [{ prob, payoff }]
    var totalP = scenarios.reduce(function(s, x){ return s + x.prob; }, 0);
    var ev = 0, v = 0;
    scenarios.forEach(function(s){
      ev += s.prob * s.payoff;
    });
    scenarios.forEach(function(s){
      v += s.prob * (s.payoff - ev) * (s.payoff - ev);
    });
    var worst = Math.min.apply(null, scenarios.map(function(s){ return s.payoff; }));
    var best = Math.max.apply(null, scenarios.map(function(s){ return s.payoff; }));
    return {
      expectedValue: ev,
      variance: v,
      sd: Math.sqrt(v),
      worst: worst, best: best,
      // 下行风险：只统计低于期望的部分
      downsideDeviation: Math.sqrt(scenarios.reduce(function(s, x){
        return s + (x.payoff < ev ? x.prob * Math.pow(x.payoff - ev, 2) : 0);
      }, 0)),
      probNormalized: Math.abs(totalP - 1) > 1e-6
    };
  }

  /* ------------------------------------------------------------------------
   * EVPI：完全信息的价值
   * 如果有个先知告诉你未来是哪个情景，你能多赚多少？
   * ---------------------------------------------------------------------- */
  function evpi(matrix, probs){
    // 无信息时选期望最大
    var nOptions = matrix.length, nScen = matrix[0].length;
    var evNoInfo = -Infinity;
    for (var i = 0; i < nOptions; i++){
      var e = 0;
      for (var j = 0; j < nScen; j++) e += probs[j] * matrix[i][j];
      if (e > evNoInfo) evNoInfo = e;
    }
    // 有完全信息时，每个情景都选该情景下最优
    var evWithInfo = 0;
    for (var j2 = 0; j2 < nScen; j2++){
      var bestInScen = -Infinity;
      for (var i2 = 0; i2 < nOptions; i2++) bestInScen = Math.max(bestInScen, matrix[i2][j2]);
      evWithInfo += probs[j2] * bestInScen;
    }
    return {
      evNoInfo: evNoInfo,
      evWithInfo: evWithInfo,
      evpi: evWithInfo - evNoInfo,
      // 占期望收益的比例：超过 20% 通常值得花钱调研
      relativeValue: evNoInfo !== 0 ? (evWithInfo - evNoInfo) / Math.abs(evNoInfo) : Infinity,
      worthGathering: (evWithInfo - evNoInfo) > 0
    };
  }

  /**
   * EVSI：样本信息（不完美的观测）的价值
   * 信号 s 与情景 h 的联合分布给出观测结果，观测后按贝叶斯更新再决策。
   */
  function evsi(matrix, prior, likelihood){
    // likelihood[s][h] = P(signal s | scenario h)
    var nScen = prior.length, nSig = likelihood.length, nOpt = matrix.length;
    // 各信号的边际概率
    var pSig = new Array(nSig).fill(0);
    for (var s = 0; s < nSig; s++) for (var h = 0; h < nScen; h++) pSig[s] += likelihood[s][h] * prior[h];
    // 观测到 s 后的期望收益（按后验选最优方案）
    var evAfter = 0;
    for (var s2 = 0; s2 < nSig; s2++){
      if (pSig[s2] < EPS) continue;
      var posterior = [];
      for (var h2 = 0; h2 < nScen; h2++) posterior.push(likelihood[s2][h2] * prior[h2] / pSig[s2]);
      var bestAfter = -Infinity;
      for (var o = 0; o < nOpt; o++){
        var e = 0;
        for (var h3 = 0; h3 < nScen; h3++) e += posterior[h3] * matrix[o][h3];
        bestAfter = Math.max(bestAfter, e);
      }
      evAfter += pSig[s2] * bestAfter;
    }
    // 无信息基线
    var evNoInfo = -Infinity;
    for (var o2 = 0; o2 < nOpt; o2++){
      var e2 = 0;
      for (var h4 = 0; h4 < nScen; h4++) e2 += prior[h4] * matrix[o2][h4];
      evNoInfo = Math.max(evNoInfo, e2);
    }
    return {
      evNoInfo: evNoInfo,
      evWithSample: evAfter,
      evsi: evAfter - evNoInfo,
      signalProbs: pSig,
      // 与 EVPI 的比值：信息有多完整
      efficiency: 0 // 由调用方结合 EVPI 计算
    };
  }

  /* ------------------------------------------------------------------------
   * 鲁棒对等（盒式不确定集）
   * 每个参数只知区间 [nominal - delta, nominal + delta]，求最坏情况最优。
   * ---------------------------------------------------------------------- */
  function robustCounterpart(options, budget){
    // options: [{ name, payoff(perturbation) }]，perturbation ∈ [-1,1]^k
    // 简化：对每个方案，在最坏扰动下评估；budget 为总扰动预算（L1 约束）
    var results = options.map(function(o){
      var worst = o.worstPayoff();
      var nominal = o.nominalPayoff();
      return {
        name: o.name,
        nominal: nominal,
        worstCase: worst,
        regret: nominal - worst,
        robustness: nominal !== 0 ? 1 - (nominal - worst) / Math.abs(nominal) : 0
      };
    });
    results.sort(function(a, b){ return b.worstCase - a.worstCase; });
    return { ranking: results, best: results[0],
             criterion: '不看期望，只看最坏情况——先保证不崩，再谈收益' };
  }

  /* ------------------------------------------------------------------------
   * IGDT 信息缺口决策
   * 给定「可接受的最低收益」，反推能容忍多大的不确定性偏差。
   * 容忍度越大，方案越鲁棒。
   * ---------------------------------------------------------------------- */
  function infoGapDecision(options, acceptableLoss){
    // options: [{ name, nominal, sensitivity }]，sensitivity 为每单位不确定性的收益变化
    var results = options.map(function(o){
      var allowedDrop = Math.abs(o.nominal) * acceptableLoss;
      var tolerance = o.sensitivity > EPS ? allowedDrop / o.sensitivity : Infinity;
      return {
        name: o.name,
        nominal: o.nominal,
        tolerance: tolerance,
        // 容忍度可以理解为「相对安全边际」
        margin: allowedDrop
      };
    });
    results.sort(function(a, b){ return b.tolerance - a.tolerance; });
    return { ranking: results, best: results[0],
             criterion: '先定「能亏多少」，再看哪个方案能扛住最大偏差' };
  }

  /* ------------------------------------------------------------------------
   * 决策矩阵的支配剔除
   * ---------------------------------------------------------------------- */
  function eliminateDominated(matrix){
    var n = matrix.length, m = matrix[0].length;
    var keep = [];
    for (var i = 0; i < n; i++){
      var dominated = false;
      for (var k = 0; k < n; k++){
        if (i === k) continue;
        var allBetter = true, strictlyBetter = false;
        for (var j = 0; j < m; j++){
          if (matrix[k][j] < matrix[i][j] - EPS){ allBetter = false; break; }
          if (matrix[k][j] > matrix[i][j] + EPS) strictlyBetter = true;
        }
        if (allBetter && strictlyBetter){ dominated = true; break; }
      }
      if (!dominated) keep.push(i);
    }
    return { remaining: keep, removed: n - keep.length,
             note: keep.length < n ? '被支配的方案在任何情景下都不占优，可以直接排除' : '没有可剔除的方案' };
  }

  /** 后悔值的结构性分析：哪个情景最容易让人后悔 */
  function regretStructure(matrix){
    var mm = minimaxRegret(matrix);
    var regret = mm.regretMatrix;
    var nScen = regret[0].length;
    var perScenario = [];
    for (var j = 0; j < nScen; j++){
      var col = regret.map(function(row){ return row[j]; });
      perScenario.push({
        scenario: j,
        maxRegret: Math.max.apply(null, col),
        avgRegret: col.reduce(function(s, x){ return s + x; }, 0) / col.length
      });
    }
    perScenario.sort(function(a, b){ return b.maxRegret - a.maxRegret; });
    return { perScenario: perScenario, worstScenario: perScenario[0],
             note: '最大后悔出现在情景 ' + perScenario[0].scenario + '，说明这个情景最容易让人事后摇头' };
  }

  var API = {
    maximin: maximin, maximax: maximax, hurwicz: hurwicz, laplace: laplace,
    minimaxRegret: minimaxRegret, optimismSpectrum: optimismSpectrum,
    scenarioTree: scenarioTree, evpi: evpi, evsi: evsi,
    robustCounterpart: robustCounterpart, infoGapDecision: infoGapDecision,
    eliminateDominated: eliminateDominated, regretStructure: regretStructure,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // 经典决策矩阵：三方案 × 三情景
      var M = [
        [10, 5, -2],   // 激进
        [7, 6, 3],     // 稳健
        [4, 4, 4]      // 保守
      ];

      var mm = maximin(M);
      chk('Maximin 选保守', mm.best.option === 2, String(mm.best.option));
      chk('Maximin 值=4', near(mm.best.value, 4, 1e-9));

      var mx = maximax(M);
      chk('Maximax 选激进', mx.best.option === 0, String(mx.best.option));
      chk('Maximax 值=10', near(mx.best.value, 10, 1e-9));

      var h0 = hurwicz(M, 0);   // α=0 退化为 maximin
      chk('Hurwicz α=0 = Maximin', h0.best.option === 2);
      var h1 = hurwicz(M, 1);   // α=1 退化为 maximax
      chk('Hurwicz α=1 = Maximax', h1.best.option === 0);
      var h5 = hurwicz(M, 0.5);
      chk('Hurwicz α=0.5 有解', h5.best.option !== undefined);

      var lp = laplace(M);
      // 均值：2+... 激进 (10+5-2)/3=4.33；稳健 (7+6+3)/3=5.33；保守 4
      chk('Laplace 选稳健', lp.best.option === 1, String(lp.best.option));
      chk('Laplace 均值=5.33', near(lp.best.value, 16/3, 1e-6), lp.best.value.toFixed(3));

      var mr = minimaxRegret(M);
      // 列最大 [10,6,4]，后悔矩阵：
      // 激进 [0,1,6] max=6；稳健 [3,0,1] max=3；保守 [6,2,0] max=6
      chk('MinimaxRegret 选稳健', mr.best.option === 1, String(mr.best.option));
      chk('MinimaxRegret 值=3', near(mr.best.value, 3, 1e-9));
      chk('后悔矩阵正确', mr.regretMatrix[0][2] === 6, JSON.stringify(mr.regretMatrix[0]));

      // 乐观谱
      var spec = optimismSpectrum(M, 10);
      chk('乐观谱有切换', spec.switches.length >= 2, String(spec.switches.length));

      // 情景树
      var st = scenarioTree([
        { prob: 0.5, payoff: 100 },
        { prob: 0.3, payoff: 20 },
        { prob: 0.2, payoff: -60 }
      ]);
      chk('情景树期望=44', near(st.expectedValue, 44, 1e-9), st.expectedValue.toFixed(2));
      chk('情景树方差>0', st.variance > 0);
      chk('情景树最差=-60', st.worst === -60);
      chk('下行偏差<总标准差', st.downsideDeviation < st.sd);

      // EVPI
      var probs = [0.4, 0.35, 0.25];
      var ev = evpi(M, probs);
      // 无信息：激进 0.4*10+0.35*5+0.25*(-2)=4+1.75-0.5=5.25；稳健 2.8+2.1+0.75=5.65；保守 4
      chk('EVPI 无信息最优=5.65', near(ev.evNoInfo, 5.65, 1e-6), ev.evNoInfo.toFixed(3));
      chk('EVPI≥0', ev.evpi >= 0, ev.evpi.toFixed(3));
      chk('EVPI 有信息价值', ev.worthGathering === (ev.evpi > 0));
      // 有完全信息：0.4*10 + 0.35*6 + 0.25*4 = 4+2.1+1 = 7.1
      chk('有信息价值=7.1', near(ev.evWithInfo, 7.1, 1e-6), ev.evWithInfo.toFixed(3));

      // EVSI：完美信号的 EVSI 应等于 EVPI
      var perfect = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
      var evsiPerfect = evsi(M, probs, perfect);
      chk('完美信号 EVSI=EVPI', near(evsiPerfect.evsi, ev.evpi, 1e-6),
          evsiPerfect.evsi.toFixed(4) + ' vs ' + ev.evpi.toFixed(4));
      // 无信息信号的 EVSI≈0
      var useless = [[0.4, 0.4, 0.4], [0.3, 0.3, 0.3], [0.3, 0.3, 0.3]];
      var evsiUseless = evsi(M, probs, useless);
      chk('无用信号 EVSI≈0', Math.abs(evsiUseless.evsi) < 0.01, evsiUseless.evsi.toFixed(4));
      // 部分信息介于 0 与 EVPI 之间
      var partial = [[0.7, 0.2, 0.1], [0.2, 0.6, 0.2], [0.1, 0.2, 0.7]];
      var evsiPartial = evsi(M, probs, partial);
      chk('部分信息 EVSI 在中间', evsiPartial.evsi > 0 && evsiPartial.evsi <= ev.evpi + 1e-9,
          evsiPartial.evsi.toFixed(4));

      // 鲁棒对等
      var rc = robustCounterpart([
        { name: '稳健方案', nominalPayoff: function(){ return 6; }, worstPayoff: function(){ return 4; } },
        { name: '激进方案', nominalPayoff: function(){ return 9; }, worstPayoff: function(){ return 1; } }
      ]);
      chk('鲁棒对等选稳健', rc.best.name === '稳健方案', rc.best.name);
      chk('鲁棒性在[0,1]', rc.ranking.every(function(r){ return r.robustness >= 0 && r.robustness <= 1; }));

      // IGDT
      var ig = infoGapDecision([
        { name: 'A', nominal: 100, sensitivity: 10 },
        { name: 'B', nominal: 100, sensitivity: 2 }
      ], 0.2);
      chk('IGDT 选容忍度大的', ig.best.name === 'B', ig.best.name);
      chk('IGDT 容忍度=10', near(ig.best.tolerance, 10, 1e-6), ig.best.tolerance.toFixed(2));

      // 支配剔除
      var el = eliminateDominated([
        [5, 5, 5],
        [3, 3, 3],
        [5, 5, 5]
      ]);
      chk('剔除被支配方案', el.removed === 1, String(el.removed));
      chk('保留两个相同方案', el.remaining.length === 2, JSON.stringify(el.remaining));

      // 后悔结构
      var rs = regretStructure(M);
      chk('后悔结构有情景', rs.perScenario.length === 3);
      chk('最坏情景有标识', rs.worstScenario.maxRegret >= 0);

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.RobustDecision = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
