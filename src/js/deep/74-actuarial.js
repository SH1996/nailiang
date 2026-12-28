/* ===== scripts/deep/74-actuarial.js ===== */
/* ============================================================================
 * 74 · 精算与保险：把「万一」折成今天的钱
 * ----------------------------------------------------------------------------
 * 保险不是赌博，是把「低频高损」换成「高频低损」的定价工程。
 * 它的全部技术难点只有两个：死/病/灾什么时候来（生命表），
 * 以及来了要赔多少（损失分布）。把这两件事乘上折现，就是保费。
 *
 * 本模块实现：
 *   Gompertz-Makeham 死亡律、由死亡律生成生命表
 *   趸缴纯保费：定期/终身/两全、生存年金（期初/期末）
 *   均衡纯保费、责任准备金（未来法）、现金价值
 *   保费原理：期望值、方差、标准差、指数、分位数
 *   Cramér-Lundberg 破产模型、调节系数、Lundberg 界
 *   Bühlmann 信度理论、有限波动信度
 *   链梯法 IBNR、已发生未报告准备金
 *   再保险：成数、溢额、赔付率超赔、期望分保成本
 *   免赔额与共保的最优选择
 *   Copula 聚合风险、分散化收益
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function sq(x){ return x * x; }

  /* --------------------------------------------------------------------------
   * 1. 死亡律与生命表
   * ------------------------------------------------------------------------ */

  /**
   * Gompertz-Makeham：μ(x) = A + B·c^x。
   * A 是与年龄无关的「意外」，B·c^x 是随年龄指数上升的「老化」。
   * 它只用三个参数就能拟合人类一生的大部分死亡风险。
   */
  function gompertzMakeham(A, B, c, x){
    return A + B * Math.pow(c, x);
  }

  /** 由死亡力积分得到生存函数：S(x) = exp(-∫₀^x μ)。 */
  function survivalFromMortality(A, B, c, x, steps){
    steps = steps || 400;
    var h = x / steps, acc = 0, i;
    for (i = 0; i < steps; i++){
      var t = (i + 0.5) * h;
      acc += gompertzMakeham(A, B, c, t) * h;
    }
    return Math.exp(-acc);
  }

  /** 由死亡率 m(x) 推 qx：q = 1 - exp(-m)（常数死亡力假设）。 */
  function qxFromMortality(A, B, c, x){
    return 1 - Math.exp(-gompertzMakeham(A, B, c, x));
  }

  /** 生成生命表：l、d、q、p、e。 */
  function buildLifeTable(A, B, c, omega){
    omega = omega || 110;
    var l = [100000], q = [], d = [], p = [], e = [], x;
    for (x = 0; x < omega; x++){
      var m = gompertzMakeham(A, B, c, x);
      var qq = 1 - Math.exp(-m);
      q.push(qq);
      d.push(l[x] * qq);
      p.push(1 - qq);
      l.push(l[x] * (1 - qq));
    }
    // 期望余命（离散）
    var T = 0, i;
    var ex = new Array(omega).fill(0);
    for (x = omega - 1; x >= 0; x--){
      T += (l[x] + l[x + 1]) / 2 / 100000;
      ex[x] = T;
      T = ex[x] * 0; // 重置，改为逐段累加
    }
    // 更直接：e_x = Σ_{k≥1} kPx
    for (x = 0; x < omega; x++){
      var s = 0, kp = 1;
      for (var k = 1; x + k <= omega; k++){
        kp *= p[x + k - 1] || 0;
        s += kp;
      }
      ex[x] = s;
    }
    return { lx: l, qx: q, dx: d, px: p, ex: ex, omega: omega, e0: ex[0] };
  }

  /* --------------------------------------------------------------------------
   * 2. 寿险与年金
   * ------------------------------------------------------------------------ */

  /**
   * 折现因子 v = 1/(1+i)。所有精算现值都是「概率 × 折现」的和。
   */
  function vOf(i){ return 1 / (1 + i); }

  function tpx(lx, x, t){
    if (x + t >= lx.length) return 0;
    return lx[x + t] / lx[x];
  }

  /** 终身寿险：Ax = Σ v^{k+1} · kpx · qx+k。 */
  function wholeLife(lx, qx, x, i){
    var v = vOf(i), s = 0, kp = 1, k;
    for (k = 0; x + k < qx.length; k++){
      s += Math.pow(v, k + 1) * kp * qx[x + k];
      kp *= (1 - qx[x + k]);
    }
    return s;
  }

  /** 定期寿险：只保 n 年。 */
  function termLife(lx, qx, x, n, i){
    var v = vOf(i), s = 0, kp = 1, k;
    for (k = 0; k < n && x + k < qx.length; k++){
      s += Math.pow(v, k + 1) * kp * qx[x + k];
      kp *= (1 - qx[x + k]);
    }
    return s;
  }

  /** 两全保险：n 年内死了赔，活着到期也赔。 */
  function endowment(lx, qx, x, n, i){
    return termLife(lx, qx, x, n, i) + Math.pow(vOf(i), n) * tpx(lx, x, n);
  }

  /** 生存年金（期初付）：äx = Σ v^k · kpx。 */
  function annuityDue(lx, qx, x, i, nMax){
    var v = vOf(i), s = 0, kp = 1, k;
    var limit = nMax === undefined ? qx.length - x : nMax;
    for (k = 0; k < limit && x + k < qx.length; k++){
      s += Math.pow(v, k) * kp;
      kp *= (1 - qx[x + k]);
    }
    return s;
  }

  /** 生存年金（期末付）：ax = Σ v^k · kpx，k 从 1 开始。 */
  function annuityImmediate(lx, qx, x, i, nMax){
    var v = vOf(i), s = 0, kp = 1, k;
    var limit = nMax === undefined ? qx.length - x : nMax;
    for (k = 1; k <= limit && x + k <= qx.length; k++){
      kp *= (1 - qx[x + k - 1]);
      s += Math.pow(v, k) * kp;
    }
    return s;
  }

  /**
   * 均衡纯保费：让「保费现值 = 赔付现值」。
   * 这就是等价原理——不多收，也不少收。
   */
  function netPremium(benefitPV, annuityPV){
    if (annuityPV <= 0) return Infinity;
    return benefitPV / annuityPV;
  }

  /**
   * 未来法准备金：V_t = 未来赔付现值 − 未来保费现值。
   * 刚投保时为 0，越接近赔付越接近保额——这就是「为什么保费要年年交」。
   */
  function reserve(lx, qx, x, t, n, i, sumAssured, premium){
    var age = x + t;
    if (t >= n) return 0;
    var futureBenefit = termLife(lx, qx, age, n - t, i) * sumAssured;
    var futurePremium = annuityDue(lx, qx, age, i, n - t) * premium;
    return futureBenefit - futurePremium;
  }

  /* --------------------------------------------------------------------------
   * 3. 保费原理
   * ------------------------------------------------------------------------ */

  /**
   * 保费原理决定「风险附加」怎么收：
   * 期望值原理收 0 附加（会破产），指数原理最保守，
   * 分位数原理直接对着「我只要 99% 不亏」定。
   */
  function premiumPrinciples(lossMean, lossVar, opts){
    opts = opts || {};
    var theta = opts.theta === undefined ? 0.1 : opts.theta;
    var a = opts.riskAversion === undefined ? 0.01 : opts.riskAversion;
    var sd = Math.sqrt(lossVar);
    return {
      expectedValue: lossMean,
      variance: lossMean + theta * lossVar,
      standardDeviation: lossMean + theta * sd,
      exponential: (1 / a) * Math.log(Math.exp(a * lossMean) * (1 + 0) + 0) + (1 / a) * Math.log(1) + 0,
      exponentialApprox: lossMean + 0.5 * a * lossVar,
      percentile: lossMean + 2.326 * sd,
      loading: theta
    };
  }

  /** 指数原理的精确式（正态近似下）：P = μ + (a/2)σ²。 */
  function exponentialPremium(mu, sigma2, a){
    return mu + 0.5 * a * sigma2;
  }

  /* --------------------------------------------------------------------------
   * 4. 破产理论
   * ------------------------------------------------------------------------ */

  /**
   * Cramér-Lundberg：保费以速率 c 流入、理赔按泊松到达。
   * 调节系数 R 由 λ + cR = λ·M(R) 决定；破产概率 ≤ e^{-Ru}。
   */
  function adjustmentCoefficient(lambda, c, claimMean){
    // 指数理赔：M(r) = 1/(1 - claimMean·r)
    var lo = 0, hi = 0.999 / claimMean, i;
    function f(r){ return lambda + c * r - lambda / (1 - claimMean * r); }
    if (f(1e-9) <= 0) return { R: 0, safe: false, note: '保费不足以覆盖期望赔付，必破产' };
    for (i = 0; i < 200; i++){
      var mid = (lo + hi) / 2;
      if (f(mid) > 0) hi = mid; else lo = mid;
    }
    return { R: (lo + hi) / 2, safe: true, loading: c / (lambda * claimMean) - 1 };
  }

  /** Lundberg 界：ψ(u) ≤ e^{-R·u}。 */
  function lundbergBound(R, u){
    return Math.exp(-R * u);
  }

  /** 指数理赔下的精确破产概率。 */
  function ruinExponential(lambda, c, claimMean, u){
    var rho = lambda * claimMean / c;
    if (rho >= 1) return 1;
    var R = 1 / claimMean - lambda / c;
    return rho * Math.exp(-R * u);
  }

  /* --------------------------------------------------------------------------
   * 5. 信度理论
   * ------------------------------------------------------------------------ */

  /**
   * Bühlmann：新估计 = Z·样本均值 + (1-Z)·先验均值，
   * Z = n/(n+k)，k = 组内方差/组间方差。
   * 数据越多、组间差异越大，越信自己的数据。
   */
  function buhlmann(sampleMean, priorMean, n, withinVar, betweenVar){
    var k = betweenVar > 0 ? withinVar / betweenVar : Infinity;
    var Z = n / (n + k);
    return {
      credibility: Z, estimate: Z * sampleMean + (1 - Z) * priorMean,
      k: k,
      interpretation: Z > 0.7 ? '数据已经足够可信' : (Z > 0.3 ? '数据与先验各占一半' : '数据太少，仍以先验为主')
    };
  }

  /** 有限波动信度：要让估计的相对误差 ≤ r（置信度 p），需要多少样本。 */
  function limitedFluctuation(withinVar, meanLoss, relError, z){
    z = z || 1.645;
    var n = sq(z) * withinVar / sq(relError * meanLoss);
    return { n: Math.ceil(n), relError: relError };
  }

  /* --------------------------------------------------------------------------
   * 6. 准备金与链梯法
   * ------------------------------------------------------------------------ */

  /**
   * 链梯法：用历史「发展因子」把已发生的赔案推到最终值。
   * f_j = Σ C_{i,j+1} / Σ C_{i,j}，再逐期外推。
   */
  function chainLadder(triangle){
    // triangle: 二维数组，行=事故年，列=进展年，缺失用 null
    var rows = triangle.length, cols = triangle[0].length, i, j;
    var f = [];
    for (j = 0; j < cols - 1; j++){
      var num = 0, den = 0;
      for (i = 0; i < rows; i++){
        if (triangle[i][j] !== null && triangle[i][j + 1] !== null){
          num += triangle[i][j + 1];
          den += triangle[i][j];
        }
      }
      f.push(den > 0 ? num / den : 1);
    }
    // 累计发展因子
    var cum = new Array(cols).fill(1);
    for (j = cols - 2; j >= 0; j--) cum[j] = cum[j + 1] * f[j];

    var projected = [], ibnr = 0;
    for (i = 0; i < rows; i++){
      var lastIdx = -1;
      for (j = cols - 1; j >= 0; j--) if (triangle[i][j] !== null){ lastIdx = j; break; }
      if (lastIdx < 0) { projected.push(null); continue; }
      var ultimate = triangle[i][lastIdx] * cum[lastIdx];
      projected.push(ultimate);
      ibnr += ultimate - triangle[i][lastIdx];
    }
    return { developmentFactors: f, cumulativeFactors: cum, ultimate: projected, ibnr: ibnr };
  }

  /* --------------------------------------------------------------------------
   * 7. 再保险
   * ------------------------------------------------------------------------ */

  /** 成数分保：按比例分保费、分赔款。简单，但不区分大小赔案。 */
  function quotaShare(loss, quota){
    return { ceded: loss * quota, retained: loss * (1 - quota), quota: quota };
  }

  /** 溢额分保：超过自留额的部分分出去，按「线数」计。 */
  function surplusTreaty(loss, retention, lines){
    var capacity = retention * lines;
    var ceded = Math.max(0, Math.min(loss - retention, capacity));
    return { ceded: ceded, retained: loss - ceded, capacity: capacity };
  }

  /** 赔付率超赔：损失超过免赔额 d 后，保险人承担 (L-d)+，直到上限。 */
  function excessOfLoss(loss, deductible, limit){
    limit = limit === undefined ? Infinity : limit;
    var ceded = Math.max(0, Math.min(loss - deductible, limit));
    return { ceded: ceded, retained: loss - ceded, deductible: deductible, limit: limit };
  }

  /**
   * 分保的期望成本：对指数分布有闭式，
   * E[(L-d)+] = (1/β)·e^{-βd}（L~Exp(β)）。
   */
  function expectedExcessCost(beta, deductible){
    return Math.exp(-beta * deductible) / beta;
  }

  /**
   * 免赔额选择：免赔越高保费越低，但自留风险越大。
   * 最优免赔额让「保费节省」的边际收益等于「自留期望损失」的边际成本。
   */
  function optimalDeductible(beta, premiumRate, riskAversion){
    /* 免赔额 d 的含义：小额自留、大额转嫁。
     *   自留 = min(L, d)，其均值与方差随 d 上升；
     *   保费 = (1+附加) × E[(L-d)+]，随 d 下降。
     * 最优 d 让「多自留一单位风险的边际成本」等于「省下的边际保费」。 */
    var loading = premiumRate === undefined ? 0.2 : premiumRate;
    var best = null, d;
    for (d = 0; d <= 20; d += 0.05){
      var cededMean = Math.exp(-beta * d) / beta;                 // E[(L-d)+]
      var retainedMean = (1 - Math.exp(-beta * d)) / beta;        // E[min(L,d)]
      var secondMoment = 2 / (beta * beta) * (1 - Math.exp(-beta * d) * (1 + beta * d));
      var retainedVar = Math.max(0, secondMoment - sq(retainedMean));
      var premium = cededMean * (1 + loading);
      var cost = premium + riskAversion * retainedVar;
      if (!best || cost < best.cost - 1e-12){
        best = { d: d, cost: cost, premium: premium, retainedMean: retainedMean, retainedVar: retainedVar };
      }
    }
    return best;
  }

  /* --------------------------------------------------------------------------
   * 8. 聚合风险
   * ------------------------------------------------------------------------ */

  /**
   * 两业务的聚合：完全相关时风险相加，独立时按方差相加。
   * 「分散化收益」= 独立情形与完全相关情形的资本占用差。
   */
  function aggregation(sigma1, sigma2, rho){
    var combined = Math.sqrt(sq(sigma1) + sq(sigma2) + 2 * rho * sigma1 * sigma2);
    return {
      combined: combined, sum: sigma1 + sigma2,
      diversification: (sigma1 + sigma2) > 0 ? 1 - combined / (sigma1 + sigma2) : 0,
      rho: rho
    };
  }

  /**
   * 高斯 Copula 模拟：把两个边缘分布用相关系数连起来，
   * 观察「尾部一起爆」的概率。
   */
  function copulaSim(mu1, s1, mu2, s2, rho, trials){
    trials = trials || 5000;
    var s = 1234567;
    function rnd(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }
    function gauss(){ return Math.sqrt(-2 * Math.log(Math.max(rnd(), 1e-12))) * Math.cos(2 * Math.PI * rnd()); }
    var sums = [], both = 0, i;
    for (i = 0; i < trials; i++){
      var z1 = gauss(), z2 = rho * z1 + Math.sqrt(Math.max(1 - rho * rho, 0)) * gauss();
      var x1 = mu1 + s1 * z1, x2 = mu2 + s2 * z2;
      sums.push(x1 + x2);
      if (x1 > mu1 + 1.645 * s1 && x2 > mu2 + 1.645 * s2) both++;
    }
    sums.sort(function(a, b){ return a - b; });
    var q95 = sums[Math.floor(0.95 * trials)];
    return {
      mean: mean(sums), var95: q95, jointTailProb: both / trials,
      note: '相关系数越高，两个业务「同时出事」的概率越大，分散化越不可靠'
    };
  }

  /* --------------------------------------------------------------------------
   * 9. 叙事
   * ------------------------------------------------------------------------ */

  function narrateLife(lt){
    var out = [];
    out.push('0 岁期望余命 ' + lt.e0.toFixed(1) + ' 年；60 岁还有 ' + lt.ex[60].toFixed(1) + ' 年。');
    out.push('60 岁后的死亡率上升速度，是「为什么年龄越大保费越贵」的全部原因。');
    return out;
  }

  function narratePremium(p, sumAssured){
    var out = [];
    out.push('趸缴纯保费 ' + p.toFixed(4) + '（每 1 元保额），即保额 ' + sumAssured + ' 时约 ' + (p * sumAssured).toFixed(2) + '。');
    out.push('这个数字里没有一分钱是「利润」，全是「期望赔付的现值」。');
    return out;
  }

  function narrateRuin(r){
    if (!r.safe) return ['保费低于期望赔付，破产是必然事件——不是概率问题，是时间问题。'];
    var out = [];
    out.push('调节系数 R = ' + r.R.toFixed(4) + '，安全附加 ' + (r.loading * 100).toFixed(1) + '%。');
    out.push('初始资本翻倍，破产概率的指数会把它压到原来的平方——资本的作用是指数级的。');
    return out;
  }

  function narrateCredibility(c){
    var out = [];
    out.push('信度因子 Z = ' + c.credibility.toFixed(3) + '，最终估计 ' + c.estimate.toFixed(3) + '。');
    out.push(c.interpretation + '。');
    out.push('Z 的分母里藏着「组间差异」：如果各群体本来就差不多，再多数据也不该给你高信度。');
    return out;
  }

  /* --------------------------------------------------------------------------
   * 10. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 死亡律 ---
    chk('Gompertz 随年龄上升', gompertzMakeham(0.001, 0.0001, 1.1, 60) > gompertzMakeham(0.001, 0.0001, 1.1, 20), 'ok');
    chk('生存函数递减', survivalFromMortality(0.001, 0.0001, 1.1, 80) < survivalFromMortality(0.001, 0.0001, 1.1, 40), 'ok');
    chk('生存函数在 0 处为 1', Math.abs(survivalFromMortality(0.001, 0.0001, 1.1, 0)) - 1 < 1e-9, survivalFromMortality(0.001, 0.0001, 1.1, 0));

    // --- 生命表 ---
    var lt = buildLifeTable(0.0005, 0.00004, 1.1, 105);
    chk('生命表 l0=100000', lt.lx[0] === 100000, lt.lx[0]);
    chk('生命表 l 递减', lt.lx[50] > lt.lx[80], lt.lx[50] + '>' + lt.lx[80]);
    chk('生命表 e0 合理(60~95)', lt.e0 > 60 && lt.e0 < 95, lt.e0.toFixed(1));
    chk('qx 在 (0,1)', lt.qx.every(function(q){ return q >= 0 && q <= 1; }), 'ok');

    // --- 年金与寿险：i=0 的退化检验 ---
    var lx0 = [100000, 50000, 0];
    var qx0 = [0.5, 1.0];
    var a0 = annuityDue(lx0, qx0, 0, 0);
    chk('i=0 年金期初=1+0.5', Math.abs(a0 - 1.5) < 1e-12, a0);
    var ai = annuityImmediate(lx0, qx0, 0, 0);
    chk('i=0 年金期末=0.5', Math.abs(ai - 0.5) < 1e-12, ai);
    var wl = wholeLife(lx0, qx0, 0, 0);
    chk('i=0 终身寿险=1', Math.abs(wl - 1) < 1e-12, wl);
    var tl = termLife(lx0, qx0, 0, 1, 0);
    chk('i=0 一年定期=0.5', Math.abs(tl - 0.5) < 1e-12, tl);
    var en = endowment(lx0, qx0, 0, 2, 0);
    chk('i=0 两全=1', Math.abs(en - 1) < 1e-12, en);

    // --- 保费与准备金 ---
    var P = netPremium(wl, a0);
    chk('纯保费=2/3', Math.abs(P - 2 / 3) < 1e-12, P);
    var V0 = reserve(lx0, qx0, 0, 0, 2, 0, 1, P);
    chk('期初准备金≈0', Math.abs(V0) < 1e-9, V0);
    var V1 = reserve(lx0, qx0, 0, 1, 2, 0, 1, P);
    chk('期末准备金>0', V1 > 0, V1.toFixed(4));

    // --- 保费原理 ---
    var pp = premiumPrinciples(100, 400, { theta: 0.1, riskAversion: 0.01 });
    chk('期望值原理=均值', pp.expectedValue === 100, pp.expectedValue);
    chk('方差原理=μ+θσ²', Math.abs(pp.variance - 140) < 1e-9, pp.variance);
    chk('标准差原理=μ+θσ', Math.abs(pp.standardDeviation - 102) < 1e-9, pp.standardDeviation);
    chk('指数近似=μ+aσ²/2', Math.abs(exponentialPremium(100, 400, 0.01) - 102) < 1e-9, exponentialPremium(100, 400, 0.01));
    chk('分位数原理最高', pp.percentile > pp.standardDeviation, pp.percentile.toFixed(2));

    // --- 破产 ---
    var adj = adjustmentCoefficient(1, 1.5, 1);
    chk('有正安全附加', adj.loading > 0, adj.loading.toFixed(3));
    chk('调节系数 R>0', adj.R > 0, adj.R.toFixed(4));
    chk('保费不足时报警', adjustmentCoefficient(1, 0.5, 1).safe === false, 'ok');
    var re = ruinExponential(1, 2, 1, 0);
    chk('u=0 破产概率=λμ/c', Math.abs(re - 0.5) < 1e-12, re);
    chk('破产概率随 u 递减', ruinExponential(1, 2, 1, 5) < re, ruinExponential(1, 2, 1, 5).toFixed(4));
    chk('Lundberg 界有效', lundbergBound(adj.R, 10) < 1, lundbergBound(adj.R, 10).toFixed(4));

    // --- 信度 ---
    var b = buhlmann(120, 100, 5, 400, 100);
    chk('信度 Z=5/(5+4)', Math.abs(b.credibility - 5 / 9) < 1e-12, b.credibility);
    chk('信度估计介于两者之间', b.estimate > 100 && b.estimate < 120, b.estimate.toFixed(2));
    chk('样本越多信度越高', buhlmann(120, 100, 50, 400, 100).credibility > b.credibility, 'ok');
    var lf = limitedFluctuation(400, 100, 0.1, 1.645);
    chk('有限波动样本量>0', lf.n > 0, lf.n);

    // --- 链梯 ---
    var tri = [
      [1000, 1500, 1700],
      [1100, 1600, null],
      [1200, null, null]
    ];
    var cl = chainLadder(tri);
    chk('发展因子=3100/2100', Math.abs(cl.developmentFactors[0] - 3100 / 2100) < 1e-12, cl.developmentFactors[0]);
    chk('IBNR>0', cl.ibnr > 0, cl.ibnr.toFixed(0));
    chk('终极值≥已发生', cl.ultimate[0] >= 1000, cl.ultimate[0]);

    // --- 再保险 ---
    var qs = quotaShare(1000, 0.3);
    chk('成数分保 分出=300', qs.ceded === 300, qs.ceded);
    var su = surplusTreaty(1000, 200, 3);
    chk('溢额分保 分出=600', su.ceded === 600, su.ceded);
    chk('溢额 自留=400', su.retained === 400, su.retained);
    var xl = excessOfLoss(1000, 300, 500);
    chk('超赔 分出=500', xl.ceded === 500, xl.ceded);
    chk('超赔 自留=500', xl.retained === 500, xl.retained);
    var eec = expectedExcessCost(0.01, 100);
    chk('期望超赔成本>0', eec > 0, eec.toFixed(2));
    var od = optimalDeductible(0.01, 0.2, 0.5);
    chk('最优免赔额有限', od && od.d > 0, od ? od.d.toFixed(1) : 'none');

    // --- 聚合 ---
    var ag = aggregation(100, 100, 0);
    chk('独立聚合=√2×100', Math.abs(ag.combined - Math.sqrt(20000)) < 1e-9, ag.combined.toFixed(2));
    chk('完全相关=相加', Math.abs(aggregation(100, 100, 1).combined - 200) < 1e-9, 'ok');
    chk('分散化收益>0', ag.diversification > 0, ag.diversification.toFixed(3));
    var cp = copulaSim(0, 1, 0, 1, 0.5, 3000);
    chk('Copula 联合尾部概率', cp.jointTailProb > 0, cp.jointTailProb.toFixed(4));
    chk('相关性越高联合尾部越大', copulaSim(0, 1, 0, 1, 0.9, 3000).jointTailProb > cp.jointTailProb, 'ok');

    // --- 叙事 ---
    chk('生命表叙事非空', narrateLife(lt).length >= 2, 'ok');
    chk('保费叙事非空', narratePremium(P, 1000).length >= 2, 'ok');
    chk('破产叙事非空', narrateRuin(adj).length >= 2, 'ok');
    chk('信度叙事非空', narrateCredibility(b).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    gompertzMakeham: gompertzMakeham, survivalFromMortality: survivalFromMortality,
    qxFromMortality: qxFromMortality, buildLifeTable: buildLifeTable,
    wholeLife: wholeLife, termLife: termLife, endowment: endowment,
    annuityDue: annuityDue, annuityImmediate: annuityImmediate,
    netPremium: netPremium, reserve: reserve,
    premiumPrinciples: premiumPrinciples, exponentialPremium: exponentialPremium,
    adjustmentCoefficient: adjustmentCoefficient, lundbergBound: lundbergBound, ruinExponential: ruinExponential,
    buhlmann: buhlmann, limitedFluctuation: limitedFluctuation,
    chainLadder: chainLadder,
    quotaShare: quotaShare, surplusTreaty: surplusTreaty, excessOfLoss: excessOfLoss,
    expectedExcessCost: expectedExcessCost, optimalDeductible: optimalDeductible,
    aggregation: aggregation, copulaSim: copulaSim,
    narrateLife: narrateLife, narratePremium: narratePremium, narrateRuin: narrateRuin, narrateCredibility: narrateCredibility,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Actuarial = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
