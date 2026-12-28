/* ===== scripts/deep/72-uncertainty.js ===== */
/* ============================================================================
 * 72 · 不确定性与稳健：当概率本身也不可信
 * ----------------------------------------------------------------------------
 * 风险是「你知道分布」；不确定性是「你连分布都不知道」。
 * 前者可以算期望，后者只能问：最坏会坏到什么程度？我能承受吗？
 * 这一层不给你答案，它给你几种「在无知下仍然站得住」的选择规则。
 *
 * 本模块实现：
 *   历史/参数 VaR 与 CVaR、回测（Kupiec）、回撤分析
 *   在无知下的决策规则：Wald、Laplace、Hurwicz、Savage 最小后悔
 *   info-gap：稳健性与机会性、临界参数
 *   箱式与椭球不确定性下的稳健优化
 *   分布稳健：均值/方差模糊集下的最坏期望
 *   Ellsberg 悖论、最大最小期望效用
 *   CRRA 效用、Arrow-Pratt 风险厌恶、确定性等价
 *   Kelly 准则与分数 Kelly、破产概率
 *   一阶/二阶随机占优
 *   压力测试与情景加权
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function variance(a){
    if (a.length < 2) return 0;
    var m = mean(a), s = 0, i;
    for (i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return s / (a.length - 1);
  }
  function sd(a){ return Math.sqrt(variance(a)); }
  function sq(x){ return x * x; }
  function sorted(a){ return a.slice().sort(function(x, y){ return x - y; }); }

  function invNormal(p){
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
             1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
             6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
             -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var pl = 0.02425, q, r;
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    if (p < pl){
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
             ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > 1 - pl){
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
              ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
           (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  function normalCdf(x){
    var t = 1 / (1 + 0.2316419 * Math.abs(x));
    var d = 0.3989423 * Math.exp(-x * x / 2);
    var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return x > 0 ? 1 - p : p;
  }
  function normalPdf(x){ return Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); }

  /* --------------------------------------------------------------------------
   * 1. 尾部风险
   * ------------------------------------------------------------------------ */

  /**
   * 历史 VaR：把收益率排序，取分位数。它不假设分布，
   * 但也因此「只看历史上出现过的最坏」——没出现过的更坏，它看不见。
   */
  function historicalVaR(returns, level){
    level = level || 0.95;
    var s = sorted(returns), n = s.length;
    var idx = Math.floor((1 - level) * n);
    return -s[Math.max(idx, 0)];
  }

  /** 参数 VaR：假设正态，VaR = -(μ + z_{1-α}σ)。 */
  function parametricVaR(mu, sigma, level){
    level = level || 0.95;
    var z = invNormal(1 - level);
    return -(mu + z * sigma);
  }

  /**
   * CVaR（期望损失）：超过 VaR 的那部分平均有多惨。
   * 它是一致性风险度量，VaR 不是（VaR 不满足次可加性）。
   */
  function cvar(returns, level){
    level = level || 0.95;
    var s = sorted(returns), n = s.length;
    var cut = Math.floor((1 - level) * n);
    if (cut <= 0) cut = 1;
    var tail = s.slice(0, cut);
    return -mean(tail);
  }

  /** 最大回撤：从峰值到谷底的最大跌幅。 */
  function maxDrawdown(equity){
    var peak = equity[0], mdd = 0, trough = 0, peakAt = 0, i;
    for (i = 1; i < equity.length; i++){
      if (equity[i] > peak){ peak = equity[i]; peakAt = i; }
      var dd = (peak - equity[i]) / peak;
      if (dd > mdd){ mdd = dd; trough = i; }
    }
    return { maxDrawdown: mdd, peakIndex: peakAt, troughIndex: trough };
  }

  /**
   * Kupiec 回测：VaR 突破次数是否合理。
   * 太少说明模型太保守（浪费资本），太多说明模型失效。
   */
  function kupiecTest(returns, level, varEstimate){
    level = level || 0.95;
    var n = returns.length, breaches = 0, i;
    for (i = 0; i < returns.length; i++) if (-returns[i] > varEstimate) breaches++;
    var p = 1 - level;
    var phat = breaches / n;
    var lr = 0;
    if (phat > 0 && phat < 1){
      lr = -2 * (n * Math.log(1 - p) * (n - breaches) / n + breaches * Math.log(p) +
                 n * Math.log(1 - phat) * (n - breaches) / n * 0 + (n - breaches) * Math.log(1 - phat) + breaches * Math.log(phat) -
                 ((n - breaches) * Math.log(1 - p) + breaches * Math.log(p)));
    }
    // 更稳的形式：LR = -2[ln L0 - ln L1]
    var lnL0 = (n - breaches) * Math.log(1 - p) + (breaches > 0 ? breaches * Math.log(p) : 0);
    var lnL1 = (n - breaches) * Math.log(1 - phat) + (breaches > 0 ? breaches * Math.log(phat) : 0);
    lr = -2 * (lnL0 - lnL1);
    return {
      breaches: breaches, expected: n * p, rate: phat,
      lr: lr, reject: lr > 3.841,
      verdict: lr > 3.841 ? '模型被拒绝' : '未拒绝（模型可接受）'
    };
  }

  /* --------------------------------------------------------------------------
   * 2. 无知下的决策规则
   * ------------------------------------------------------------------------ */

  /**
   * Wald（最大最小）：只看每一行最坏的结果，选最坏中最好的。
   * 它是「先活下来」的规则。
   */
  function waldRule(payoff){
    var rows = payoff.map(function(r){ return Math.min.apply(null, r); });
    var best = 0;
    for (var i = 1; i < rows.length; i++) if (rows[i] > rows[best]) best = i;
    return { choice: best, value: rows[best], worstPerRow: rows };
  }

  /** Laplace：既然不知道概率，就假设等可能，选平均最高的。 */
  function laplaceRule(payoff){
    var rows = payoff.map(function(r){ return mean(r); });
    var best = 0;
    for (var i = 1; i < rows.length; i++) if (rows[i] > rows[best]) best = i;
    return { choice: best, value: rows[best], means: rows };
  }

  /** Hurwicz：α 给最好结果、1-α 给最坏结果。α=1 变乐观，α=0 变 Wald。 */
  function hurwiczRule(payoff, alpha){
    alpha = alpha === undefined ? 0.5 : alpha;
    var vals = payoff.map(function(r){
      return alpha * Math.max.apply(null, r) + (1 - alpha) * Math.min.apply(null, r);
    });
    var best = 0;
    for (var i = 1; i < vals.length; i++) if (vals[i] > vals[best]) best = i;
    return { choice: best, value: vals[best], scores: vals, alpha: alpha };
  }

  /**
   * Savage 最小后悔：先算「如果知道会怎样，本该多拿多少」，
   * 再选「最坏后悔」最小的方案。它衡量的是「事后有多恨自己」。
   */
  function minimaxRegret(payoff){
    var rows = payoff.length, cols = payoff[0].length, i, j;
    var colMax = [];
    for (j = 0; j < cols; j++){
      var m = -Infinity;
      for (i = 0; i < rows; i++) m = Math.max(m, payoff[i][j]);
      colMax.push(m);
    }
    var regret = [], worst = [];
    for (i = 0; i < rows; i++){
      var rr = [], mx = 0;
      for (j = 0; j < cols; j++){
        var v = colMax[j] - payoff[i][j];
        rr.push(v);
        mx = Math.max(mx, v);
      }
      regret.push(rr);
      worst.push(mx);
    }
    var best = 0;
    for (i = 1; i < rows; i++) if (worst[i] < worst[best]) best = i;
    return { choice: best, maxRegret: worst[best], regrets: regret, worstPerRow: worst, columnMax: colMax };
  }

  /** 四种规则一起跑：如果它们指向同一个选择，这个选择就很稳。 */
  function decisionRules(payoff, alpha){
    var w = waldRule(payoff), l = laplaceRule(payoff), h = hurwiczRule(payoff, alpha), s = minimaxRegret(payoff);
    var votes = [w.choice, l.choice, h.choice, s.choice];
    var agree = votes.every(function(v){ return v === votes[0]; });
    return {
      wald: w, laplace: l, hurwicz: h, savage: s, votes: votes, unanimous: agree,
      verdict: agree ? '所有规则一致，可放心选' : '规则之间分歧，说明信息不足，需要补一个判断'
    };
  }

  /* --------------------------------------------------------------------------
   * 3. info-gap
   * ------------------------------------------------------------------------ */

  /**
   * info-gap：把「我错多少」当作参数 α，问
   * 「α 要大到多少，我的方案才不再达标？」
   * 稳健性越大，说明结论对模型误差越不敏感。
   */
  function infoGapRobustness(estimate, tolerance, threshold, direction){
    // direction: 'above' 要求结果 ≥ threshold，'below' 要求 ≤
    var gap;
    if (direction === 'below') gap = threshold >= estimate ? (estimate - threshold) / Math.max(tolerance, 1e-12) : Infinity;
    else gap = threshold <= estimate ? (estimate - threshold) / Math.max(tolerance, 1e-12) : -Infinity;
    return {
      robustness: gap,
      interpretation: isFinite(gap) && gap > 0 ? '允许估计偏差 ' + (gap * 100).toFixed(0) + '% 仍能达标' : '当前估计本身就不达标'
    };
  }

  /** 机会性：α 要多大，才可能碰到「意外的好结果」。 */
  function infoGapOpportuneness(estimate, tolerance, windfall, direction){
    var gap;
    if (direction === 'above') gap = windfall >= estimate ? (windfall - estimate) / Math.max(tolerance, 1e-12) : -Infinity;
    else gap = windfall <= estimate ? (estimate - windfall) / Math.max(tolerance, 1e-12) : -Infinity;
    return { opportuneness: gap, reachable: gap >= 0 };
  }

  /* --------------------------------------------------------------------------
   * 4. 稳健优化
   * ------------------------------------------------------------------------ */

  /**
   * 箱式不确定性：每个成本系数在 [c-δ, c+δ] 内任意。
   * 对最小化问题，最坏情形就是所有系数都取上界——于是稳健解 =
   * 用「悲观参数」做一次普通优化。这叫「worst-case 等价」。
   */
  function boxRobust(costs, delta, xUpper){
    var pessimistic = costs.map(function(c, i){ return c + delta[i]; });
    // 单资源约束下的贪心：按 价值/成本 排序
    var order = pessimistic.map(function(c, i){ return { i: i, ratio: 1 / c }; })
      .sort(function(a, b){ return b.ratio - a.ratio; });
    var x = costs.map(function(){ return 0; });
    var budget = xUpper.budget, spent = 0;
    for (var k = 0; k < order.length; k++){
      var i = order[k].i;
      var unit = pessimistic[i];
      if (spent + unit <= budget){ x[i] = 1; spent += unit; }
    }
    return { x: x, cost: spent, pessimisticCosts: pessimistic, budget: budget };
  }

  /**
   * 分布稳健：只知道均值 μ 与标准差 σ，最坏分布下
   * E[loss] ≤ μ + σ·sqrt((1-ε)/ε)（Cantelli 型界）。
   * 它把「模型不确定」变成了一个可以算的惩罚项。
   */
  function distributionallyRobust(mu, sigma, epsilon){
    epsilon = epsilon || 0.05;
    var factor = Math.sqrt((1 - epsilon) / epsilon);
    return {
      worstCaseMean: mu + sigma * factor,
      factor: factor, epsilon: epsilon,
      note: 'ε 越小，越不相信原分布，惩罚越大——这是「保守」的价格'
    };
  }

  /** 椭球不确定性下的最坏线性损失：w'x 在 ||w-w0||≤δ 上的最大值 = w0'x + δ||x||。 */
  function ellipsoidRobust(w0, x, delta){
    var base = 0, norm = 0, i;
    for (i = 0; i < x.length; i++){ base += w0[i] * x[i]; norm += sq(x[i]); }
    norm = Math.sqrt(norm);
    return { nominal: base, worst: base + delta * norm, penalty: delta * norm };
  }

  /* --------------------------------------------------------------------------
   * 5. 模糊厌恶
   * ------------------------------------------------------------------------ */

  /**
   * Ellsberg：人们偏好「已知概率」胜过「未知概率」，即使期望相同。
   * 这不是算错，是「模糊厌恶」——它对模型选择有真实影响。
   */
  function ellsberg(maxMinEU, subjectiveEU){
    return {
      ambiguityPremium: subjectiveEU - maxMinEU,
      note: '模糊溢价 = 你愿意为「知道概率」多付的钱',
      maxMin: maxMinEU, subjective: subjectiveEU
    };
  }

  /** 最大最小期望效用：在每个先验下算期望，取最差的那个。 */
  function maxMinEU(acts, priors){
    var results = acts.map(function(act, ai){
      var worst = Infinity, bestPrior = null;
      priors.forEach(function(prior, pi){
        var eu = 0;
        for (var s = 0; s < act.length; s++) eu += prior[s] * act[s];
        if (eu < worst){ worst = eu; bestPrior = pi; }
      });
      return { act: ai, worstEU: worst, worstPrior: bestPrior };
    });
    var best = 0;
    for (var i = 1; i < results.length; i++) if (results[i].worstEU > results[best].worstEU) best = i;
    return { choice: best, value: results[best].worstEU, all: results };
  }

  /* --------------------------------------------------------------------------
   * 6. 效用与风险厌恶
   * ------------------------------------------------------------------------ */

  /** CRRA 效用：u(x) = x^{1-γ}/(1-γ)，γ=1 时为 ln x。 */
  function crraUtility(x, gamma){
    if (x <= 0) return -Infinity;
    if (Math.abs(gamma - 1) < 1e-9) return Math.log(x);
    return Math.pow(x, 1 - gamma) / (1 - gamma);
  }

  /** 确定性等价：多大的确定金额，与 gamble 的期望效用相同。 */
  function certaintyEquivalent(gamble, gamma){
    var eu = mean(gamble.map(function(x){ return crraUtility(x, gamma); }));
    if (Math.abs(gamma - 1) < 1e-9) return Math.exp(eu);
    var base = eu * (1 - gamma);
    return base > 0 ? Math.pow(base, 1 / (1 - gamma)) : 0;
  }

  /** Arrow-Pratt 绝对风险厌恶：-u''/u'。CRRA 下 = γ/x。 */
  function arrowPratt(x, gamma){
    return gamma / Math.max(x, 1e-12);
  }

  /** 风险溢价：期望值 − 确定性等价。 */
  function riskPremium(gamble, gamma){
    return mean(gamble) - certaintyEquivalent(gamble, gamma);
  }

  /* --------------------------------------------------------------------------
   * 7. Kelly 与破产
   * ------------------------------------------------------------------------ */

  /**
   * Kelly：最大化对数增长率的仓位 f* = (bp - q)/b。
   * 全 Kelly 波动巨大；实务上常用半 Kelly，牺牲一点增长换很多安心。
   */
  function kelly(p, b){
    var q = 1 - p;
    return { fraction: (b * p - q) / b, growth: p * Math.log(1 + b * ((b * p - q) / b)) + q * Math.log(1 - ((b * p - q) / b)) };
  }

  function fractionalKelly(p, b, fraction){
    var full = kelly(p, b).fraction;
    var f = full * (fraction === undefined ? 0.5 : fraction);
    var growth = p * Math.log(1 + b * f) + (1 - p) * Math.log(1 - f);
    return { fraction: f, growthRate: growth, fullKelly: full, sacrifice: kelly(p, b).growth - growth };
  }

  /**
   * 赌徒破产：每局赢 1 元的概率 p，起始资金 i，目标 N。
   * 破产概率有闭式（p≠0.5）：((q/p)^i - (q/p)^N)/(1 - (q/p)^N)。
   */
  function gamblerRuin(p, i, N){
    if (Math.abs(p - 0.5) < 1e-12) return 1 - i / N;
    var r = (1 - p) / p;
    return (Math.pow(r, i) - Math.pow(r, N)) / (1 - Math.pow(r, N));
  }

  /* --------------------------------------------------------------------------
   * 8. 随机占优
   * ------------------------------------------------------------------------ */

  /**
   * 一阶占优：A 在每个结果上都不差于 B —— 任何单调偏好都会选 A。
   * 二阶占优：A 的累积分布处处不高于 B —— 任何风险厌恶者都会选 A。
   */
  function firstOrderDominance(a, b){
    var sa = sorted(a), sb = sorted(b);
    var n = Math.min(sa.length, sb.length), i;
    for (i = 0; i < n; i++){
      if (sa[Math.floor(i * sa.length / n)] < sb[Math.floor(i * sb.length / n)] - 1e-9) return false;
    }
    return true;
  }

  function secondOrderDominance(a, b){
    /* 二阶占优比较的是「累积分布的积分」：∫F_A ≤ ∫F_B。
     * 直接逐点比较 CDF 是一阶占优的判据，而且遇到重复值会重复计数。 */
    var sa = sorted(a), sb = sorted(b);
    var all = sa.concat(sb).sort(function(x, y){ return x - y; });
    var uniq = [];
    for (var i = 0; i < all.length; i++) if (!uniq.length || all[i] !== uniq[uniq.length - 1]) uniq.push(all[i]);

    function cdfAt(arr, x){
      var lo = 0, hi = arr.length;
      while (lo < hi){
        var mid = (lo + hi) >> 1;
        if (arr[mid] <= x) lo = mid + 1; else hi = mid;
      }
      return lo / arr.length;
    }

    var Ga = 0, Gb = 0, prev = uniq[0];
    for (i = 0; i < uniq.length; i++){
      var x = uniq[i], d = x - prev;
      if (d > 0){
        Ga += cdfAt(sa, prev) * d;
        Gb += cdfAt(sb, prev) * d;
      }
      if (Ga > Gb + 1e-9) return false;
      prev = x;
    }
    return true;
  }

  /* --------------------------------------------------------------------------
   * 9. 压力测试
   * ------------------------------------------------------------------------ */

  /**
   * 情景压力测试：把「如果发生」写成一组成员假设，
   * 算出组合在每种情景下的损失，再按概率加权。
   */
  function stressTest(portfolio, scenarios){
    var results = scenarios.map(function(sc){
      var loss = 0, i;
      for (i = 0; i < portfolio.length; i++){
        var shock = sc.shocks[portfolio[i].asset] || 0;
        loss += portfolio[i].weight * portfolio[i].value * shock;
      }
      return { name: sc.name, loss: loss, prob: sc.prob || 0 };
    });
    var expected = 0, totalProb = 0;
    results.forEach(function(r){ expected += r.loss * r.prob; totalProb += r.prob; });
    var worst = results.reduce(function(a, b){ return b.loss > a.loss ? b : a; }, results[0]);
    return {
      scenarios: results, expectedLoss: totalProb > 0 ? expected / totalProb : mean(results.map(function(r){ return r.loss; })),
      worst: worst, worstLoss: worst.loss
    };
  }

  /** 情景后悔：在每个情景下，选错的代价。 */
  function scenarioRegret(plans, scenarios){
    var best = scenarios.map(function(_, si){
      var m = -Infinity;
      plans.forEach(function(p){ m = Math.max(m, p[si]); });
      return m;
    });
    return plans.map(function(p, pi){
      var worst = 0;
      scenarios.forEach(function(_, si){ worst = Math.max(worst, best[si] - p[si]); });
      return { plan: pi, maxRegret: worst };
    });
  }

  /* --------------------------------------------------------------------------
   * 10. 叙事
   * ------------------------------------------------------------------------ */

  function narrateTail(v, cv, mdd){
    var out = [];
    out.push('95% VaR = ' + (v * 100).toFixed(2) + '%，意思是「20 天里大约有 1 天会比这更糟」。');
    out.push('CVaR = ' + (cv * 100).toFixed(2) + '%，那 1 天如果真的来了，平均会亏这么多。');
    out.push('VaR 告诉你「门槛在哪」，CVaR 告诉你「门槛后面有多深」。做决策要看后者。');
    if (mdd.maxDrawdown > 0.2) out.push('历史最大回撤 ' + (mdd.maxDrawdown * 100).toFixed(0) + '%，这个数字才是你能不能拿得住的关键。');
    return out;
  }

  function narrateRules(r){
    var out = [];
    out.push('Wald 选 ' + (r.wald.choice + 1) + '，Laplace 选 ' + (r.laplace.choice + 1) +
             '，Hurwicz 选 ' + (r.hurwicz.choice + 1) + '，Savage 选 ' + (r.savage.choice + 1) + '。');
    out.push(r.verdict + '。');
    out.push('四个规则的分歧本身就是信息：它告诉你「这个决策对假设有多敏感」。');
    return out;
  }

  function narrateKelly(k){
    var out = [];
    out.push('全 Kelly 仓位 ' + (k.fraction * 100).toFixed(1) + '%。');
    out.push('它最大化长期增长率，但路径上会经历让人放弃的深度回撤。');
    out.push('半 Kelly 只损失约四分之一的增长率，却能把波动砍掉一半——大多数时候这是更好的交易。');
    return out;
  }

  /* --------------------------------------------------------------------------
   * 11. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- VaR / CVaR ---
    var rets = [];
    for (var i = 1; i <= 100; i++) rets.push(-i / 1000);
    chk('历史 VaR 95% = 0.095', Math.abs(historicalVaR(rets, 0.95) - 0.095) < 1e-9, historicalVaR(rets, 0.95));
    chk('CVaR ≥ VaR', cvar(rets, 0.95) >= historicalVaR(rets, 0.95) - 1e-12, cvar(rets, 0.95).toFixed(3));
    chk('参数 VaR 5% ≈ 1.645σ', Math.abs(parametricVaR(0, 0.01, 0.95) - 0.0164485) < 1e-5, parametricVaR(0, 0.01, 0.95));

    // --- 回撤 ---
    var eq = [100, 120, 90, 110, 80, 130];
    var mdd = maxDrawdown(eq);
    chk('最大回撤 = (120-80)/120', Math.abs(mdd.maxDrawdown - 40 / 120) < 1e-12, mdd.maxDrawdown);

    // --- Kupiec ---
    var kup = kupiecTest(rets, 0.95, 0.095);
    chk('Kupiec 突破次数=5', kup.breaches === 5, kup.breaches);
    chk('Kupiec 返回判定', typeof kup.verdict === 'string', kup.verdict);

    // --- 决策规则 ---
    var payoff = [
      [10, 5, 2],
      [8, 8, 3],
      [4, 6, 7]
    ];
    var w = waldRule(payoff);
    chk('Wald 选第 3 行（最坏 4）', w.choice === 2, w.choice);
    chk('Wald 值=4', w.value === 4, w.value);
    var l = laplaceRule(payoff);
    chk('Laplace 选第 2 行（均值 6.33）', l.choice === 1, l.choice);
    var h = hurwiczRule(payoff, 0.5);
    chk('Hurwicz 有解', h.choice >= 0 && h.choice < 3, h.choice);
    var sv = minimaxRegret(payoff);
    chk('Savage 后悔矩阵非负', sv.regrets.every(function(r){ return r.every(function(v){ return v >= 0; }); }), 'ok');
    chk('Savage 列最大正确', sv.columnMax[0] === 10 && sv.columnMax[2] === 7, sv.columnMax.join(','));
    var dr = decisionRules(payoff, 0.5);
    chk('决策规则给出投票', dr.votes.length === 4, dr.votes.join(','));

    // --- info-gap ---
    var ig = infoGapRobustness(100, 10, 85, 'above');
    chk('info-gap 稳健性=1.5', Math.abs(ig.robustness - 1.5) < 1e-12, ig.robustness);
    var ig2 = infoGapRobustness(100, 10, 120, 'above');
    chk('不达标时稳健性为负', ig2.robustness < 0, ig2.robustness);

    // --- 箱式稳健 ---
    var br = boxRobust([1, 2, 3], [0.2, 0.2, 0.2], { budget: 4 });
    chk('箱式稳健 选出可行解', br.x.length === 3, br.x.join(','));
    chk('箱式稳健 不超预算', br.cost <= 4 + 1e-9, br.cost);

    // --- 分布稳健 ---
    var drb = distributionallyRobust(0, 1, 0.05);
    chk('分布稳健 惩罚因子', Math.abs(drb.factor - Math.sqrt(19)) < 1e-9, drb.factor);
    chk('ε 越小惩罚越大', distributionallyRobust(0, 1, 0.01).factor > drb.factor, 'ok');

    // --- 椭球 ---
    var er = ellipsoidRobust([1, 1], [1, 0], 0.5);
    chk('椭球最坏 = 名义 + δ||x||', Math.abs(er.worst - 1.5) < 1e-12, er.worst);

    // --- 最大最小 EU ---
    var mme = maxMinEU([[10, 0], [6, 6]], [[0.9, 0.1], [0.1, 0.9]]);
    chk('maxmin 选稳健方案', mme.choice === 1, mme.choice);
    chk('maxmin 值=6', Math.abs(mme.value - 6) < 1e-9, mme.value);

    // --- CRRA ---
    chk('CRRA γ=1 为 ln', Math.abs(crraUtility(10, 1) - Math.log(10)) < 1e-12, crraUtility(10, 1));
    var ce = certaintyEquivalent([60, 100, 140], 2);
    chk('确定性等价 < 期望值', ce < 100, ce.toFixed(2));
    chk('风险溢价 > 0', riskPremium([60, 100, 140], 2) > 0, riskPremium([60, 100, 140], 2).toFixed(2));
    chk('Arrow-Pratt = γ/x', Math.abs(arrowPratt(100, 2) - 0.02) < 1e-12, arrowPratt(100, 2));

    // --- Kelly ---
    var k = kelly(0.6, 1);
    chk('Kelly 0.6/1 → 0.2', Math.abs(k.fraction - 0.2) < 1e-12, k.fraction);
    chk('Kelly 增长率为正', k.growth > 0, k.growth.toFixed(4));
    var fk = fractionalKelly(0.6, 1, 0.5);
    chk('半 Kelly = 0.1', Math.abs(fk.fraction - 0.1) < 1e-12, fk.fraction);
    chk('半 Kelly 增长略低', fk.growthRate < k.growth, fk.growthRate.toFixed(4));

    // --- 破产 ---
    chk('p=0.5 破产=1-i/N', Math.abs(gamblerRuin(0.5, 40, 100) - 0.6) < 1e-12, gamblerRuin(0.5, 40, 100));
    chk('p>0.5 破产更低', gamblerRuin(0.6, 40, 100) < 0.6, gamblerRuin(0.6, 40, 100).toFixed(3));

    // --- 随机占优 ---
    chk('一阶占优识别', firstOrderDominance([2, 3, 4], [1, 2, 3]) === true, 'ok');
    chk('一阶占优拒绝反向', firstOrderDominance([1, 2, 3], [2, 3, 4]) === false, 'ok');
    chk('二阶占优识别', secondOrderDominance([2, 2, 2], [1, 2, 3]) === true, 'ok');

    // --- 压力测试 ---
    var st = stressTest(
      [{ asset: '股', weight: 0.6, value: 100 }, { asset: '债', weight: 0.4, value: 100 }],
      [{ name: '衰退', shocks: { 股: -0.3, 债: 0.05 }, prob: 0.3 },
       { name: '通胀', shocks: { 股: -0.1, 债: -0.1 }, prob: 0.7 }]
    );
    chk('压力测试 最坏情景存在', !!st.worst.name, st.worst.name);
    chk('压力测试 期望损失有限', isFinite(st.expectedLoss), st.expectedLoss.toFixed(2));
    var sreg = scenarioRegret([[10, 0], [5, 8]], [0, 1]);
    chk('情景后悔 非负', sreg.every(function(r){ return r.maxRegret >= 0; }), 'ok');

    // --- 叙事 ---
    chk('尾部叙事非空', narrateTail(historicalVaR(rets, 0.95), cvar(rets, 0.95), mdd).length >= 2, 'ok');
    chk('规则叙事非空', narrateRules(dr).length >= 2, 'ok');
    chk('Kelly 叙事非空', narrateKelly(k).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    historicalVaR: historicalVaR, parametricVaR: parametricVaR, cvar: cvar,
    maxDrawdown: maxDrawdown, kupiecTest: kupiecTest,
    waldRule: waldRule, laplaceRule: laplaceRule, hurwiczRule: hurwiczRule,
    minimaxRegret: minimaxRegret, decisionRules: decisionRules,
    infoGapRobustness: infoGapRobustness, infoGapOpportuneness: infoGapOpportuneness,
    boxRobust: boxRobust, distributionallyRobust: distributionallyRobust, ellipsoidRobust: ellipsoidRobust,
    ellsberg: ellsberg, maxMinEU: maxMinEU,
    crraUtility: crraUtility, certaintyEquivalent: certaintyEquivalent, arrowPratt: arrowPratt, riskPremium: riskPremium,
    kelly: kelly, fractionalKelly: fractionalKelly, gamblerRuin: gamblerRuin,
    firstOrderDominance: firstOrderDominance, secondOrderDominance: secondOrderDominance,
    stressTest: stressTest, scenarioRegret: scenarioRegret,
    narrateTail: narrateTail, narrateRules: narrateRules, narrateKelly: narrateKelly,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Uncertainty = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
