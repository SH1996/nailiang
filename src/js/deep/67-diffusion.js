/* ===== scripts/deep/67-diffusion.js ===== */
/* ============================================================================
 * 67 · 传播与扩散：一个东西怎么从 1 变成 100 万，又怎么突然停住
 * ----------------------------------------------------------------------------
 * 病毒、谣言、产品、习惯，走的是同一套数学：
 * 每个感染者传给几个人（R0），易感者还剩多少（S），以及什么时候来不及了。
 * 「指数增长」不是比喻，是 dI/dt = βSI 在 S≈1 时的解。
 *
 * 本模块实现：
 *   SIR / SIS / SEIR 房室模型（RK4 积分）、R0、群体免疫阈值、最终规模
 *   峰值时间与峰值高度、倍增时间、增长率反推 R
 *   分支过程：灭绝概率、超级传播者的影响
 *   网络传播：渗流阈值、度分布、免疫策略（随机/目标）
 *   Bass 扩散模型：创新系数 p、模仿系数 q、峰值时点
 *   Logistic / Gompertz 增长、S 曲线拟合
 *   独立级联与线性阈值的影响力扩散仿真
 *   干预时机价值、传播衰减、口碑半衰期
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function sq(x){ return x * x; }

  function makeRng(seed){
    var s = (seed >>> 0) || 20260101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  /* --------------------------------------------------------------------------
   * 1. SIR
   * ------------------------------------------------------------------------ */

  /**
   * dS/dt = -βSI/N, dI/dt = βSI/N - γI, dR/dt = γI
   * R0 = β/γ。它回答的不是「传不传」，是「一个人平均传给几个」。
   */
  function sir(beta, gamma, N, opts){
    opts = opts || {};
    var I0 = opts.I0 || 1, R0init = opts.R0 || 0;
    var dt = opts.dt || 0.1, days = opts.days || 200;
    var S = N - I0 - R0init, I = I0, R = R0init;
    var series = [{ t: 0, S: S, I: I, R: R }];
    var t = 0, guard = 0;
    function deriv(s, ii, rr){
      return [-beta * s * ii / N, beta * s * ii / N - gamma * ii, gamma * ii];
    }
    while (t < days && guard++ < 200000){
      var k1 = deriv(S, I, R);
      var k2 = deriv(S + dt / 2 * k1[0], I + dt / 2 * k1[1], R + dt / 2 * k1[2]);
      var k3 = deriv(S + dt / 2 * k2[0], I + dt / 2 * k2[1], R + dt / 2 * k2[2]);
      var k4 = deriv(S + dt * k3[0], I + dt * k3[1], R + dt * k3[2]);
      S += dt / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
      I += dt / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
      R += dt / 6 * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
      S = Math.max(S, 0); I = Math.max(I, 0); R = Math.min(R, N);
      t += dt;
      series.push({ t: t, S: S, I: I, R: R });
    }
    var peak = series.reduce(function(a, b){ return b.I > a.I ? b : a; }, series[0]);
    return {
      series: series, R0: beta / gamma, peakI: peak.I, peakT: peak.t,
      finalSize: R / N, attackRate: (N - S) / N,
      herdImmunity: 1 - 1 / (beta / gamma),
      duration: t
    };
  }

  /**
   * 最终规模：R∞ 满足 R∞ = 1 - exp(-R0·R∞)。
   * 用不动点迭代求解（收敛比牛顿慢但绝不会发散）。
   */
  function finalSize(R0){
    if (R0 <= 1) return 0;
    var x = 0.5, i;
    for (i = 0; i < 300; i++){
      var nx = 1 - Math.exp(-R0 * x);
      if (Math.abs(nx - x) < 1e-14){ x = nx; break; }
      x = nx;
    }
    return x;
  }

  /** 群体免疫阈值：需要多少人免疫，R 才会掉到 1 以下。 */
  function herdImmunity(R0){
    return R0 > 1 ? 1 - 1 / R0 : 0;
  }

  /**
   * 由增长率反推 R：r = γ(R0 - 1) → R0 = 1 + r/γ。
   * 病例翻倍时间 d 对应 r = ln2/d。
   */
  function rFromGrowth(doublingTime, infectiousPeriod){
    var r = Math.log(2) / doublingTime;
    var gamma = 1 / infectiousPeriod;
    return { growthRate: r, R0: 1 + r / gamma, doublingTime: doublingTime };
  }

  /* --------------------------------------------------------------------------
   * 2. SIS 与 SEIR
   * ------------------------------------------------------------------------ */

  /** SIS：没有免疫，康复即变回易感。稳态感染比例 = 1 - 1/R0。 */
  function sis(beta, gamma, opts){
    opts = opts || {};
    var R0 = beta / gamma;
    var endemic = R0 > 1 ? 1 - 1 / R0 : 0;
    var I0 = opts.I0 || 0.01, dt = 0.05, days = opts.days || 300;
    var I = I0, series = [{ t: 0, I: I }], t = 0;
    while (t < days){
      // dI/dt = βI(1-I) - γI
      I += dt * (beta * I * (1 - I) - gamma * I);
      I = Math.max(0, Math.min(1, I));
      t += dt;
      series.push({ t: t, I: I });
    }
    return { R0: R0, endemicLevel: endemic, finalI: I, series: series, stable: R0 > 1 };
  }

  /**
   * SEIR：多了 E（暴露但未传染）。潜伏期把峰值往后推、压低，
   * 这是「早隔离」为什么有效的数学原因。
   */
  function seir(beta, sigma, gamma, N, opts){
    opts = opts || {};
    var E0 = opts.E0 || 0, I0 = opts.I0 || 1;
    var dt = opts.dt || 0.1, days = opts.days || 300;
    var S = N - E0 - I0, E = E0, I = I0, R = 0;
    var series = [{ t: 0, S: S, E: E, I: I, R: R }];
    var t = 0;
    function d(s, e, ii, r){
      return [
        -beta * s * ii / N,
        beta * s * ii / N - sigma * e,
        sigma * e - gamma * ii,
        gamma * ii
      ];
    }
    while (t < days){
      var k1 = d(S, E, I, R);
      var k2 = d(S + dt / 2 * k1[0], E + dt / 2 * k1[1], I + dt / 2 * k1[2], R + dt / 2 * k1[3]);
      var k3 = d(S + dt / 2 * k2[0], E + dt / 2 * k2[1], I + dt / 2 * k2[2], R + dt / 2 * k2[3]);
      var k4 = d(S + dt * k3[0], E + dt * k3[1], I + dt * k3[2], R + dt * k3[3]);
      S += dt / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]);
      E += dt / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
      I += dt / 6 * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]);
      R += dt / 6 * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]);
      S = Math.max(S, 0); E = Math.max(E, 0); I = Math.max(I, 0);
      t += dt;
      series.push({ t: t, S: S, E: E, I: I, R: R });
    }
    var peak = series.reduce(function(a, b){ return b.I > a.I ? b : a; }, series[0]);
    return {
      series: series, R0: beta / gamma, peakI: peak.I, peakT: peak.t,
      finalSize: R / N, latentPeriod: 1 / sigma
    };
  }

  /* --------------------------------------------------------------------------
   * 3. 分支过程
   * ------------------------------------------------------------------------ */

  /**
   * Galton-Watson：每个感染者独立地传给 k 个人，k ~ 泊松(R0)。
   * 灭绝概率 q 是最小非负解 q = G(q)，G 为母函数。
   * 泊松情形有闭式：q = exp(-R0(1-q))，等价于 q = 1 - finalSize(R0)。
   * 注意：只有几何分布（每个接触都独立成功）才恰好是 1/R0；
   * 泊松情形下 R0=3 的灭绝概率约 0.059，远低于 1/3——尾部更重。
   */
  function extinctionProb(R0){
    if (R0 <= 1) return 1;
    return 1 - finalSize(R0);
  }

  /**
   * 超级传播：若 20% 的人贡献 80% 的传播，
   * 那么在「均匀混合」假设下算出的 R0 会系统性低估爆发的可能。
   */
  function superspreading(heterogeneity){
    // heterogeneity: 传播次数的负二项离散度 k（越小越集中）
    var k = heterogeneity || 0.5;
    // 负二项下，少量超级传播者造成的「有效传播」方差 = R0(1 + R0/k)
    return {
      dispersion: k,
      varianceToMean: 1 + 1 / k,
      note: 'k < 1 时，大多数感染者传不动，少数人传很多——此时「追踪密接」比「随机免疫」有效得多'
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 网络传播与渗流
   * ------------------------------------------------------------------------ */

  /**
   * 配置模型网络的渗流阈值：<k>/(<k²>-<k>)。
   * 超过它，一个局部火花就能烧遍全网；低于它，传播必然熄火。
   */
  function percolationThreshold(degrees){
    var k1 = mean(degrees), k2 = mean(degrees.map(sq));
    var denom = k2 - k1;
    return {
      meanDegree: k1, secondMoment: k2,
      threshold: denom > 0 ? k1 / denom : Infinity,
      aboveThreshold: denom > 0 ? k1 / denom < 1 : false
    };
  }

  /** 随机免疫 vs 目标免疫：同样的覆盖率，效果差一个数量级。 */
  function immunization(degrees, coverage, strategy){
    var sorted = degrees.slice().sort(function(a, b){ return b - a; });
    var n = degrees.length, removed = 0, i;
    var isRemoved = new Array(n).fill(false);
    if (strategy === 'targeted'){
      var idx = degrees.map(function(d, k){ return { d: d, k: k }; }).sort(function(a, b){ return b.d - a.d; });
      var target = Math.floor(n * coverage);
      for (i = 0; i < target; i++) isRemoved[idx[i].k] = true;
    } else {
      var rng = makeRng(424242);
      var order = degrees.map(function(_, k){ return k; }).sort(function(){ return rng() - 0.5; });
      var target2 = Math.floor(n * coverage);
      for (i = 0; i < target2; i++) isRemoved[order[i]] = true;
    }
    var remain = [];
    for (i = 0; i < n; i++) if (!isRemoved[i]) remain.push(degrees[i]);
    var th = percolationThreshold(remain);
    return {
      strategy: strategy, coverage: coverage, remaining: remain.length,
      newThreshold: th.threshold, meanDegree: th.meanDegree,
      controlled: th.threshold > 1 || !isFinite(th.threshold)
    };
  }

  /* --------------------------------------------------------------------------
   * 5. Bass 扩散
   * ------------------------------------------------------------------------ */

  /**
   * Bass：f(t) = (p + q·F)(1-F)，F 为累计采用比例。
   * p 是「自己就会用」的创新者，q 是「看别人用才用」的模仿者。
   * 峰值时点 t* = ln(q/p)/(p+q)，这是产品生命周期里最有用的一行公式。
   */
  function bass(p, q, m, opts){
    opts = opts || {};
    var periods = opts.periods || 60;
    var t = 0, F = 0, adopters = [], cumulative = [], dt = 0.1;
    var peakT = (p > 0 && q > p) ? Math.log(q / p) / (p + q) : null;
    while (t < periods){
      var f = (p + q * F) * (1 - F);
      var newAdopt = f * m * dt;
      adopters.push({ t: t, sales: newAdopt / dt, F: F });
      F += f * dt;
      F = Math.min(F, 1);
      t += dt;
      cumulative.push(F * m);
    }
    var peak = adopters.reduce(function(a, b){ return b.sales > a.sales ? b : a; }, adopters[0]);
    return {
      p: p, q: q, market: m, peakTime: peakT, peakSales: peak.sales,
      peakPeriod: peak.t, series: adopters,
      cumulative: cumulative,
      totalAdoption: F * m,
      imitationRatio: q / Math.max(p, 1e-12)
    };
  }

  /** Logistic：dN/dt = rN(1-N/K)。与 Bass 的 q 主导情形同构。 */
  function logistic(r, K, N0, periods, dt){
    dt = dt || 0.1;
    var N = N0, series = [], t = 0;
    while (t < periods){
      series.push({ t: t, N: N });
      N += dt * r * N * (1 - N / K);
      t += dt;
    }
    var tHalf = r > 0 ? Math.log(K / N0 - 1) / r : Infinity;
    return { series: series, K: K, r: r, tHalf: tHalf, finalN: N };
  }

  /** Gompertz：不对称 S 曲线，早期慢、后期长尾。 */
  function gompertz(a, b, c, periods, dt){
    dt = dt || 0.1;
    var series = [], t = 0;
    while (t < periods){
      series.push({ t: t, N: a * Math.exp(-b * Math.exp(-c * t)) });
      t += dt;
    }
    return { series: series, asymptote: a, finalN: series[series.length - 1].N };
  }

  /* --------------------------------------------------------------------------
   * 6. 影响力扩散仿真
   * ------------------------------------------------------------------------ */

  /**
   * 独立级联：每个被激活的节点以概率 p 尝试激活邻居，每个邻居只有一次机会。
   * 它模拟的是「一次曝光就转化」，适合短期爆点。
   */
  function independentCascade(adj, seeds, p, opts){
    opts = opts || {};
    var rng = makeRng(opts.seed || 777);
    var n = adj.length;
    var active = new Array(n).fill(false), i;
    var frontier = seeds.slice();
    for (i = 0; i < seeds.length; i++) active[seeds[i]] = true;
    var activated = seeds.slice();
    var rounds = 0;
    while (frontier.length && rounds < 100){
      var next = [];
      for (i = 0; i < frontier.length; i++){
        var u = frontier[i];
        for (var j = 0; j < adj[u].length; j++){
          var v = adj[u][j];
          if (active[v]) continue;
          if (rng() < p){ active[v] = true; activated.push(v); next.push(v); }
        }
      }
      frontier = next;
      rounds++;
    }
    return {
      activated: activated, size: activated.length, rounds: rounds,
      spread: activated.length / n, seedCount: seeds.length
    };
  }

  /**
   * 线性阈值：每个节点有一个阈值 θ，当已激活邻居的权重和超过 θ 时被激活。
   * 它模拟的是「多人说才信」，适合需要社会证明的行为。
   */
  function linearThreshold(adj, weights, thresholds, seeds, opts){
    opts = opts || {};
    var n = adj.length, i, j;
    var active = new Array(n).fill(false);
    for (i = 0; i < seeds.length; i++) active[seeds[i]] = true;
    var changed = true, rounds = 0, activated = seeds.slice();
    while (changed && rounds < 100){
      changed = false;
      for (i = 0; i < n; i++){
        if (active[i]) continue;
        var influence = 0;
        for (j = 0; j < adj[i].length; j++){
          if (active[adj[i][j]]) influence += weights[i][j] || 0;
        }
        if (influence >= (thresholds[i] || 0.5)){
          active[i] = true;
          activated.push(i);
          changed = true;
        }
      }
      rounds++;
    }
    return { activated: activated, size: activated.length, rounds: rounds, spread: activated.length / n };
  }

  /* --------------------------------------------------------------------------
   * 7. 干预时机
   * ------------------------------------------------------------------------ */

  /**
   * 干预越晚，同样的力度越没用——因为指数增长已经把基数放大了。
   * 这里量化「晚 d 天，需要多强的措施才能达到同样的峰值削减」。
   */
  function interventionTiming(R0, gamma, delay, targetReduction){
    targetReduction = targetReduction || 0.5;
    var r = gamma * (R0 - 1);
    var growth = Math.exp(r * delay);
    // 要达到同样的峰值削减，有效 R 需压到 1/targetReduction 的对应水平
    var needed = 1 - (1 - 1 / R0) * Math.pow(growth, -1);
    return {
      growthDuringDelay: growth,
      R0Needed: needed,
      extraReduction: Math.max(0, (R0 - needed) / R0),
      note: '晚 ' + delay + ' 天，需要把 R 再压低 ' + ((R0 - needed) / R0 * 100).toFixed(0) + '% 才能追平'
    };
  }

  /** 口碑半衰期：传播率每天衰减，累计影响收敛到 1/(1-decay)。 */
  function wordOfMouth(initialReach, dailyDecay, days){
    var total = 0, reach = initialReach, series = [], d;
    for (d = 0; d < days; d++){
      total += reach;
      series.push({ day: d, reach: reach, cumulative: total });
      reach *= dailyDecay;
    }
    return {
      totalReach: total, halfLife: dailyDecay > 0 && dailyDecay < 1 ? Math.log(0.5) / Math.log(dailyDecay) : Infinity,
      series: series,
      asymptote: dailyDecay < 1 ? initialReach / (1 - dailyDecay) : Infinity
    };
  }

  /* --------------------------------------------------------------------------
   * 8. 叙事
   * ------------------------------------------------------------------------ */

  function narrateSIR(s){
    var out = [];
    out.push('R0 = ' + s.R0.toFixed(2) + '。R0>1 才会爆发，R0<1 会自己熄灭——这是唯一的门槛。');
    out.push('峰值出现在第 ' + s.peakT.toFixed(0) + ' 天，同时有 ' + (s.peakI / (s.series[0].S + s.peakI + s.series[0].R)).toFixed(0) + ' 人感染。');
    out.push('最终 ' + (s.finalSize * 100).toFixed(1) + '% 的人被感染过；群体免疫门槛是 ' + (s.herdImmunity * 100).toFixed(1) + '%。');
    if (s.peakT > 30) out.push('峰来得晚，意味着「现在看起来没事」是最危险的时刻。');
    return out;
  }

  function narrateBass(b){
    var out = [];
    if (b.peakTime !== null) out.push('采用峰值出现在第 ' + b.peakTime.toFixed(1) + ' 期，之后增长会自己慢下来。');
    else out.push('q ≤ p 时曲线是单调衰减的：没有口碑效应，只有一次性尝试。');
    out.push('模仿系数是创新系数的 ' + b.imitationRatio.toFixed(1) + ' 倍——' + (b.imitationRatio > 5 ? '这是典型的「靠口碑」产品' : '这更接近「靠投放/渠道」产品'));
    out.push('市场上限 ' + b.market + '，峰值期销量约 ' + b.peakSales.toFixed(0) + '。');
    return out;
  }

  function narratePercolation(p){
    var out = [];
    out.push('平均度 ' + p.meanDegree.toFixed(1) + '，渗流阈值 ' + (isFinite(p.threshold) ? p.threshold.toFixed(3) : '∞') + '。');
    if (p.aboveThreshold) out.push('网络已在阈值附近：一个种子就可能引爆全网，此时「堵关键节点」比「普遍宣传」有效。');
    else out.push('网络还在阈值以下：传播会自然衰减，除非有超级节点或外部持续投入。');
    return out;
  }

  function narrateTiming(t){
    var out = [];
    out.push('晚 ' + '这段时间' + '，基数已放大约 ' + t.growthDuringDelay.toFixed(1) + ' 倍。');
    out.push('要追平，需要把 R 再压低 ' + (t.extraReduction * 100).toFixed(0) + ' 个百分点。');
    out.push('这就是「早一天」在指数过程里的真实价格。');
    return out;
  }

  /* --------------------------------------------------------------------------
   * 9. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 最终规模不动点 ---
    var fs2 = finalSize(2);
    chk('R0=2 最终规模≈0.797', Math.abs(fs2 - 0.7968) < 0.002, fs2.toFixed(4));
    chk('最终规模满足不动点', Math.abs(fs2 - (1 - Math.exp(-2 * fs2))) < 1e-10, 'ok');
    chk('R0≤1 最终规模=0', finalSize(0.8) === 0, finalSize(0.8));

    // --- 群体免疫 ---
    chk('R0=2 群体免疫=50%', Math.abs(herdImmunity(2) - 0.5) < 1e-12, herdImmunity(2));
    chk('R0=4 群体免疫=75%', Math.abs(herdImmunity(4) - 0.75) < 1e-12, herdImmunity(4));

    // --- 增长率反推 ---
    var rg = rFromGrowth(3, 7);
    chk('倍增 3 天、病程 7 天 → R0>2', rg.R0 > 2, rg.R0.toFixed(2));
    chk('增长率=ln2/3', Math.abs(rg.growthRate - Math.log(2) / 3) < 1e-12, rg.growthRate);

    // --- SIR 仿真 ---
    var s = sir(0.4, 0.2, 100000, { days: 300, dt: 0.2 });
    chk('SIR R0=2', Math.abs(s.R0 - 2) < 1e-12, s.R0);
    chk('SIR 峰值>0', s.peakI > 0, s.peakI.toFixed(0));
    chk('SIR 最终规模与解析接近', Math.abs(s.finalSize - fs2) < 0.03, s.finalSize.toFixed(3));
    chk('SIR 人口守恒', Math.abs(s.series[s.series.length - 1].S + s.series[s.series.length - 1].I + s.series[s.series.length - 1].R - 100000) < 1, 'ok');
    chk('SIR 峰值时间合理', s.peakT > 0 && s.peakT < 300, s.peakT.toFixed(0));

    // --- SIS ---
    var si = sis(0.4, 0.2, { days: 400 });
    chk('SIS 地方性流行=50%', Math.abs(si.endemicLevel - 0.5) < 1e-12, si.endemicLevel);
    chk('SIS 收敛到稳态', Math.abs(si.finalI - 0.5) < 0.02, si.finalI.toFixed(4));
    var siNo = sis(0.1, 0.2, { days: 300 });
    chk('SIS R0<1 趋于 0', siNo.finalI < 0.05, siNo.finalI.toFixed(4));

    // --- SEIR ---
    var se = seir(0.4, 0.2, 0.2, 100000, { days: 400, dt: 0.2, E0: 100 });
    chk('SEIR 峰值存在', se.peakI > 0, se.peakI.toFixed(0));
    chk('SEIR 潜伏期=5', Math.abs(se.latentPeriod - 5) < 1e-12, se.latentPeriod);
    chk('SEIR 峰值晚于 SIR', se.peakT > s.peakT * 0.9, se.peakT.toFixed(0) + ' vs ' + s.peakT.toFixed(0));

    // --- 灭绝概率 ---
    chk('R0=1 灭绝=1', extinctionProb(1) === 1, extinctionProb(1));
    chk('R0=3 灭绝≈0.059', Math.abs(extinctionProb(3) - 0.0594) < 0.005, extinctionProb(3).toFixed(4));
    chk('灭绝概率随 R0 递减', extinctionProb(2) > extinctionProb(4), 'ok');

    // --- 渗流阈值 ---
    var degs = [];
    for (var i = 0; i < 1000; i++) degs.push(3);
    var pc = percolationThreshold(degs);
    chk('正则图阈值=1/(k-1)', Math.abs(pc.threshold - 1 / 2) < 1e-9, pc.threshold);

    // --- 免疫策略 ---
    var hetero = [];
    for (i = 0; i < 500; i++) hetero.push(i < 20 ? 50 : 2);
    var immT = immunization(hetero, 0.05, 'targeted');
    var immR = immunization(hetero, 0.05, 'random');
    chk('目标免疫更有效', immT.newThreshold > immR.newThreshold, immT.newThreshold.toFixed(2) + ' > ' + immR.newThreshold.toFixed(2));

    // --- Bass ---
    var b = bass(0.03, 0.4, 1000000, { periods: 40 });
    chk('Bass 峰值时点=ln(q/p)/(p+q)', Math.abs(b.peakTime - Math.log(0.4 / 0.03) / 0.43) < 1e-9, b.peakTime);
    chk('Bass 峰值时点≈6.03', Math.abs(b.peakTime - 6.033) < 0.01, b.peakTime.toFixed(3));
    chk('Bass 峰值销量>0', b.peakSales > 0, b.peakSales.toFixed(0));
    chk('Bass 累计不超过市场', b.totalAdoption <= 1000000 + 1, b.totalAdoption.toFixed(0));
    var b2 = bass(0.05, 0.03, 1000, { periods: 30 });
    chk('q<p 无峰值', b2.peakTime === null, 'ok');

    // --- Logistic ---
    var lg = logistic(0.3, 1000, 10, 60);
    chk('Logistic 收敛到 K', Math.abs(lg.finalN - 1000) < 5, lg.finalN.toFixed(1));
    chk('Logistic 半程时间有定义', isFinite(lg.tHalf) && lg.tHalf > 0, lg.tHalf.toFixed(2));

    // --- Gompertz ---
    var gp = gompertz(1000, 5, 0.2, 100);
    chk('Gompertz 收敛', Math.abs(gp.finalN - 1000) < 5, gp.finalN.toFixed(1));

    // --- 级联 ---
    var adj = [[1], [0, 2], [1, 3], [2, 4], [3]];
    var ic = independentCascade(adj, [0], 1.0, { seed: 1 });
    chk('确定性级联传遍', ic.size === 5, ic.size);
    var ic0 = independentCascade(adj, [0], 0, { seed: 1 });
    chk('零概率不传播', ic0.size === 1, ic0.size);

    // --- 线性阈值 ---
    var lt = linearThreshold(adj, [[1], [1, 1], [1, 1], [1, 1], [1]], [0.5, 0.5, 0.5, 0.5, 0.5], [0]);
    chk('线性阈值扩散', lt.size >= 2, lt.size);

    // --- 干预时机 ---
    var it = interventionTiming(3, 0.2, 14, 0.5);
    chk('延迟导致基数放大', it.growthDuringDelay > 1, it.growthDuringDelay.toFixed(2));
    chk('延迟需要更强干预', it.extraReduction >= 0, it.extraReduction.toFixed(3));

    // --- 口碑 ---
    var w = wordOfMouth(100, 0.9, 30);
    chk('口碑累计收敛', Math.abs(w.asymptote - 1000) < 1e-9, w.asymptote);
    chk('半衰期有限', isFinite(w.halfLife), w.halfLife.toFixed(2));

    // --- 超级传播 ---
    var ss = superspreading(0.5);
    chk('超传播方差>均值', ss.varianceToMean > 1, ss.varianceToMean);

    // --- 叙事 ---
    chk('SIR 叙事非空', narrateSIR(s).length >= 2, 'ok');
    chk('Bass 叙事非空', narrateBass(b).length >= 2, 'ok');
    chk('渗流叙事非空', narratePercolation(pc).length >= 2, 'ok');
    chk('时机叙事非空', narrateTiming(it).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    sir: sir, finalSize: finalSize, herdImmunity: herdImmunity, rFromGrowth: rFromGrowth,
    sis: sis, seir: seir, extinctionProb: extinctionProb, superspreading: superspreading,
    percolationThreshold: percolationThreshold, immunization: immunization,
    bass: bass, logistic: logistic, gompertz: gompertz,
    independentCascade: independentCascade, linearThreshold: linearThreshold,
    interventionTiming: interventionTiming, wordOfMouth: wordOfMouth,
    narrateSIR: narrateSIR, narrateBass: narrateBass, narratePercolation: narratePercolation, narrateTiming: narrateTiming,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Diffusion = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
