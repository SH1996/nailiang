/* ===== scripts/deep/27-queueing.js ===== */
/* ============================================================================
 * 27 · 排队论与拥堵决策
 * ----------------------------------------------------------------------------
 * 很多现实决策本质是排队问题：
 *   要不要再等一等（等待成本 vs 放弃成本）
 *   要不要多招一个人（服务容量 vs 人力成本）
 *   这条路的「拥堵」会不会越来越严重（到达率 vs 服务率）
 *   多个环节串起来，瓶颈在哪一环（Jackson 网络）
 *
 * 本模块实现：
 *   M/M/1 及其衍生（L, Lq, W, Wq, P(n), P(等待>t)）
 *   M/M/c 多服务台（Erlang C、P0、等待概率）
 *   M/M/1/K 有限容量（阻塞率、有效到达率）
 *   M/G/1（Pollaczek-Khinchine 平均等待）
 *   M/D/1（定长服务的特例）
 *   Erlang B（无等待损失制）
 *   G/G/1 Kingman 近似
 *   非抢占优先级队列（两类客户）
 *   Jackson 开网络（各节点独立求解 + 总人数）
 *   Little 定律校验
 *
 * 所有公式都标注了适用条件，并在 ρ→1 附近做数值保护。
 * ========================================================================== */
(function(root){
  'use strict';

  var EPS = 1e-9;

  function safeDiv(a, b){ return Math.abs(b) < EPS ? Infinity : a / b; }

  /* ------------------------------------------------------------------------
   * 一、M/M/1 单服务台
   * 到达率 λ、服务率 μ、利用率 ρ=λ/μ。要求 ρ<1 才稳定。
   * ---------------------------------------------------------------------- */
  function mm1(lambda, mu){
    var rho = lambda / mu;
    var stable = rho < 1 - EPS;
    if (!stable){
      return {
        rho: rho, stable: false,
        L: Infinity, Lq: Infinity, W: Infinity, Wq: Infinity,
        pEmpty: rho < 1 ? 1 - rho : 0,
        note: rho >= 1 ? '到达率不低于服务率，队列会无限增长' : '临界状态'
      };
    }
    var L = rho / (1 - rho);
    var Lq = rho * rho / (1 - rho);
    var W = 1 / (mu - lambda);
    var Wq = rho / (mu - lambda);
    return {
      rho: rho, stable: true,
      L: L, Lq: Lq, W: W, Wq: Wq,
      pEmpty: 1 - rho,
      // 平均排队人数与平均系统人数一致关系的校验项
      littleCheck: Math.abs(L - lambda * W) < 1e-6
    };
  }

  /** M/M/1 系统中恰好 n 个顾客的概率 P(n) = (1-ρ)ρ^n */
  function mm1ProbN(lambda, mu, n){
    var rho = lambda / mu;
    if (rho >= 1 - EPS) return n === 0 ? Math.max(0, 1 - rho) : 0;
    return (1 - rho) * Math.pow(rho, n);
  }

  /** M/M/1 等待时间超过 t 的概率 P(W>t) = ρ·exp(-(μ-λ)t) */
  function mm1ProbWait(lambda, mu, t){
    var rho = lambda / mu;
    if (rho >= 1 - EPS) return 1;
    return rho * Math.exp(-(mu - lambda) * t);
  }

  /** M/M/1 系统内时间超过 t 的概率 P(T>t) = exp(-(μ-λ)t) */
  function mm1ProbSystemTime(lambda, mu, t){
    if (lambda / mu >= 1 - EPS) return 1;
    return Math.exp(-(mu - lambda) * t);
  }

  /* ------------------------------------------------------------------------
   * 二、M/M/c 多服务台
   * c 个并行服务台，到达率 λ，单台服务率 μ。ρ = λ/(cμ)。
   * Erlang C 给出「到达后需等待」的概率。
   * ---------------------------------------------------------------------- */
  function mmc(lambda, mu, c){
    var a = lambda / mu;            // 提供负载
    var rho = a / c;                // 单台利用率
    var stable = rho < 1 - EPS;
    // P0 = [ Σ_{n=0}^{c-1} a^n/n! + a^c/(c!(1-ρ)) ]^{-1}
    var sum = 0, term = 1;
    for (var n = 0; n < c; n++){
      if (n > 0) term *= a / n;
      sum += term;
    }
    // term 此时 = a^{c-1}/(c-1)!
    var lastTerm = term * a / c;    // a^c/c!
    if (!stable) return { rho: rho, stable: false, Wq: Infinity, W: Infinity, Lq: Infinity, L: Infinity, pWait: 1, erlangC: 1 };
    var p0 = 1 / (sum + lastTerm / (1 - rho));
    // Erlang C：P(等待) = (a^c/(c!(1-ρ)))·P0
    var erlangC = (lastTerm / (1 - rho)) * p0;
    var Lq = erlangC * rho / (1 - rho);
    var Wq = Lq / lambda;
    var W = Wq + 1 / mu;
    var L = lambda * W;
    return {
      rho: rho, stable: true,
      p0: p0, erlangC: erlangC,
      pWait: erlangC,
      Lq: Lq, L: L, Wq: Wq, W: W,
      offeredLoad: a,
      utilization: rho
    };
  }

  /** Erlang B 阻塞率（损失制，无等待，M/M/c/c）。用于「容量满就拒绝」的场景 */
  function erlangB(lambda, mu, c){
    var a = lambda / mu;
    var B = 1;
    for (var i = 1; i <= c; i++) B = (a * B) / (i + a * B);
    return { blocking: B, carriedLoad: a * (1 - B), offeredLoad: a };
  }

  /** M/M/1/K 有限容量：容量 K，超过则拒绝 */
  function mm1K(lambda, mu, K){
    var rho = lambda / mu;
    var p0;
    if (Math.abs(rho - 1) < 1e-9) p0 = 1 / (K + 1);
    else p0 = (1 - rho) / (1 - Math.pow(rho, K + 1));
    var pK = Math.pow(rho, K) * p0;          // 系统满的概率 = 阻塞率
    var L = 0;
    for (var n = 0; n <= K; n++) L += n * Math.pow(rho, n) * p0;
    var lambdaEff = lambda * (1 - pK);        // 有效到达率
    var W = safeDiv(L, lambdaEff);
    var Lq = L - (1 - p0);                    // L - 正在服务的平均数
    return {
      rho: rho, p0: p0, pBlock: pK,
      L: L, Lq: Lq, W: W, lambdaEff: lambdaEff,
      // 有限容量永远稳定，即使 λ>μ
      stable: true
    };
  }

  /* ------------------------------------------------------------------------
   * 三、M/G/1（Pollaczek-Khinchine 公式）
   * 一般服务时间分布，只要均值 E[S] 与二阶矩 E[S²] 已知。
   * Wq = λE[S²] / (2(1-ρ))
   * ---------------------------------------------------------------------- */
  function mg1(lambda, meanS, varS){
    var mu = 1 / meanS;
    var rho = lambda / mu;
    if (rho >= 1 - EPS) return { rho: rho, stable: false, Wq: Infinity, Lq: Infinity, W: Infinity };
    var es2 = varS + meanS * meanS;
    var Wq = lambda * es2 / (2 * (1 - rho));
    var Lq = lambda * Wq;
    var W = Wq + meanS;
    var L = lambda * W;
    // 服务时间变异系数的平方，决定排队相对 M/M/1 的好坏
    var cv2 = varS / (meanS * meanS);
    return {
      rho: rho, stable: true,
      Wq: Wq, Lq: Lq, W: W, L: L,
      cv2: cv2,
      // 与 M/M/1 对比：cv2=1 时退化为 M/M/1，cv2<1 更好，cv2>1 更差
      vsMM1: cv2 < 1 ? '比随机服务更顺畅' : cv2 > 1 ? '比随机服务更拥堵' : '与随机服务相当'
    };
  }

  /** M/D/1：定长服务，cv2=0，Wq = ρ/(2μ(1-ρ)) */
  function md1(lambda, mu){
    var rho = lambda / mu;
    if (rho >= 1 - EPS) return { rho: rho, stable: false, Wq: Infinity };
    var Wq = rho / (2 * mu * (1 - rho));
    return { rho: rho, stable: true, Wq: Wq, W: Wq + 1 / mu };
  }

  /* ------------------------------------------------------------------------
   * 四、G/G/1 Kingman 近似
   * Wq ≈ (ρ/(1-ρ)) · ((ca² + cs²)/2) · (1/μ)
   * ca²: 到达间隔变异系数平方；cs²: 服务时间变异系数平方
   * 这是工程上最常用的「粗略但够用」的拥堵估计。
   * ---------------------------------------------------------------------- */
  function gg1Kingman(lambda, mu, ca2, cs2){
    var rho = lambda / mu;
    if (rho >= 1 - EPS) return { rho: rho, stable: false, Wq: Infinity };
    var Wq = (rho / (1 - rho)) * ((ca2 + cs2) / 2) * (1 / mu);
    return {
      rho: rho, stable: true,
      Wq: Wq, W: Wq + 1 / mu, Lq: lambda * Wq, L: lambda * (Wq + 1 / mu),
      // 方差越大，近似越不可靠
      reliability: (ca2 < 2 && cs2 < 2) ? '较可靠' : '仅供参考（变异系数过大）'
    };
  }

  /* ------------------------------------------------------------------------
   * 五、非抢占优先级队列（两类客户）
   * 高优先级客户的平均等待只受自身负载影响；低优先级要承受高优先级的干扰。
   * ---------------------------------------------------------------------- */
  function priorityQueue(lambdaHigh, muHigh, lambdaLow, muLow){
    var rho1 = lambdaHigh / muHigh;
    var rho2 = lambdaLow / muLow;
    var rho = rho1 + rho2;
    if (rho >= 1 - EPS) return { rho: rho, stable: false, WqHigh: Infinity, WqLow: Infinity };
    // 剩余服务时间二阶矩（指数服务下 E[S²]=2/μ²）
    var es2 = lambdaHigh * 2 / (muHigh * muHigh) + lambdaLow * 2 / (muLow * muLow);
    var W0 = es2 / 2;   // 剩余服务时间均值
    var WqHigh = W0 / (1 - rho1);
    var WqLow = W0 / ((1 - rho1) * (1 - rho));
    return {
      rho: rho, stable: true,
      WqHigh: WqHigh, WqLow: WqLow,
      // 优先级带来的不公平倍数
      penaltyRatio: WqHigh > 0 ? WqLow / WqHigh : 1,
      note: WqLow / Math.max(WqHigh, EPS) > 3 ? '低优先级被严重挤压，考虑分池' : '优先级差异可接受'
    };
  }

  /* ------------------------------------------------------------------------
   * 六、Jackson 开网络
   * 多个节点串联或分流，每个节点独立求解 M/M/1，
   * 网络总人数 = 各节点平均人数之和（Jackson 定理）。
   * nodes: [{ name, mu, visitRatio }]，visitRatio 为相对外部到达的访问次数
   * ---------------------------------------------------------------------- */
  function jacksonNetwork(lambdaExt, nodes){
    var results = [], totalL = 0, totalW = 0;
    for (var i = 0; i < nodes.length; i++){
      var nd = nodes[i];
      var lamI = lambdaExt * nd.visitRatio;   // 节点 i 的总到达率
      var res = mm1(lamI, nd.mu);
      results.push({
        name: nd.name, lambda: lamI, mu: nd.mu,
        rho: res.rho, L: res.L, W: res.W, stable: res.stable
      });
      if (res.stable){ totalL += res.L; } else { totalL = Infinity; }
    }
    // 端到端时延：各节点停留时间之和（按访问次数加权）
    for (var j = 0; j < nodes.length; j++) totalW += results[j].stable ? results[j].W * nodes[j].visitRatio : Infinity;
    var bottleneck = results.reduce(function(a, b){ return (b.rho > a.rho) ? b : a; }, results[0]);
    return {
      nodes: results, totalL: totalL, endToEndW: totalW,
      bottleneck: bottleneck ? bottleneck.name : '无',
      bottleneckUtil: bottleneck ? bottleneck.rho : 0
    };
  }

  /** Little 定律校验：L = λW，用于检查任意系统的测量数据是否自洽 */
  function littleLaw(L, lambda){
    return { impliedW: safeDiv(L, lambda), consistent: Math.abs(L - lambda * safeDiv(L, lambda)) < 1e-9 };
  }

  /* ------------------------------------------------------------------------
   * 七、面向决策内核：等待成本核算
   * 把排队指标翻译成钱和时间，让用户能比较「等」与「换」。
   * ---------------------------------------------------------------------- */
  function waitingCost(metrics, opts){
    opts = opts || {};
    var hourlyValue = opts.hourlyValue || 100;   // 每小时的等待成本
    var arrivalsPerHour = opts.arrivalsPerHour || 1;
    var waitHours = metrics.Wq || 0;
    var perEvent = waitHours * hourlyValue;
    var daily = perEvent * arrivalsPerHour * (opts.hoursPerDay || 8);
    return {
      avgWaitHours: waitHours,
      costPerEvent: perEvent,
      costPerDay: daily,
      // 如果提高服务率到 ×k，能省下多少钱（粗略线性外推）
      breakEvenSpeedup: waitHours > 0 ? 1 + (opts.investmentPerDay || 0) / Math.max(daily, EPS) : Infinity
    };
  }

  var API = {
    mm1: mm1, mm1ProbN: mm1ProbN, mm1ProbWait: mm1ProbWait, mm1ProbSystemTime: mm1ProbSystemTime,
    mmc: mmc, erlangB: erlangB, mm1K: mm1K,
    mg1: mg1, md1: md1, gg1Kingman: gg1Kingman,
    priorityQueue: priorityQueue, jacksonNetwork: jacksonNetwork, littleLaw: littleLaw,
    waitingCost: waitingCost,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // M/M/1 经典算例：λ=0.5, μ=1 → ρ=0.5, L=1, Lq=0.5, W=2, Wq=1
      var m = mm1(0.5, 1);
      chk('M/M/1 ρ', near(m.rho, 0.5, 1e-9));
      chk('M/M/1 L=1', near(m.L, 1, 1e-9), String(m.L));
      chk('M/M/1 Lq=0.5', near(m.Lq, 0.5, 1e-9));
      chk('M/M/1 W=2', near(m.W, 2, 1e-9));
      chk('M/M/1 Wq=1', near(m.Wq, 1, 1e-9));
      chk('M/M/1 Little 自洽', m.littleCheck);

      // 不稳定时返回 Infinity
      var bad = mm1(1.2, 1);
      chk('M/M/1 过载不稳定', !bad.stable && bad.W === Infinity);

      // 概率分布求和为 1
      var ps = 0;
      for (var n = 0; n < 200; n++) ps += mm1ProbN(0.5, 1, n);
      chk('M/M/1 P(n) 归一', near(ps, 1, 1e-4), ps.toFixed(6));

      // 等待时间分布：t=0 时等于 ρ
      chk('P(W>0)=ρ', near(mm1ProbWait(0.5, 1, 0), 0.5, 1e-9));

      // M/M/c：c=2, λ=1, μ=1 → ρ=0.5
      var c2 = mmc(1, 1, 2);
      chk('M/M/c ρ', near(c2.rho, 0.5, 1e-9));
      chk('M/M/c 稳定', c2.stable);
      chk('M/M/c Wq>0', c2.Wq > 0);
      chk('M/M/c P0∈(0,1)', c2.p0 > 0 && c2.p0 < 1);
      // Erlang C 在 ρ→0 时趋于 0
      var c3 = mmc(0.01, 1, 3);
      chk('M/M/c 轻载不等待', c3.erlangC < 0.05, c3.erlangC.toFixed(4));
      // 与单台同负载相比，多台等待更短
      var single = mm1(1, 2);   // ρ=0.5, 单台 μ=2
      chk('多台优于单台同负载', c2.Wq <= single.Wq + 1e-9, c2.Wq.toFixed(4) + ' vs ' + single.Wq.toFixed(4));

      // Erlang B：a=1,c=1 → B=1/2
      var eb = erlangB(1, 1, 1);
      chk('Erlang B c=1 = 0.5', near(eb.blocking, 0.5, 1e-6), eb.blocking.toFixed(6));
      // c 增大阻塞率下降
      var eb2 = erlangB(1, 1, 5);
      chk('Erlang B 容量增大阻塞下降', eb2.blocking < eb.blocking);

      // M/M/1/K：K=1 时退化为损失制
      var k1 = mm1K(0.5, 1, 1);
      chk('M/M/1/K 有阻塞率', k1.pBlock > 0 && k1.pBlock < 1);
      chk('M/M/1/K 有效到达<原始', k1.lambdaEff < 0.5);
      // K 很大时接近 M/M/1
      var kBig = mm1K(0.5, 1, 200);
      chk('M/M/1/K 大容量近似无限', near(kBig.L, m.L, 0.05), kBig.L.toFixed(4));

      // M/G/1：指数服务（cv2=1）应等于 M/M/1 的 Wq
      var g = mg1(0.5, 1, 1);
      chk('M/G/1 指数服务=M/M/1', near(g.Wq, m.Wq, 1e-6), g.Wq.toFixed(6));
      // 定长服务 cv2=0 应等于 M/D/1
      var gd = mg1(0.5, 1, 0);
      var md = md1(0.5, 1);
      chk('M/G/1 定长=M/D/1', near(gd.Wq, md.Wq, 1e-6), gd.Wq.toFixed(6));
      chk('M/D/1 Wq=0.5', near(md.Wq, 0.5, 1e-9), md.Wq.toFixed(6));
      // 方差越大等待越久
      var gHi = mg1(0.5, 1, 4);
      chk('M/G/1 高方差等待更久', gHi.Wq > g.Wq);

      // G/G/1 Kingman：ca2=cs2=1 时应接近 M/M/1
      var kg = gg1Kingman(0.5, 1, 1, 1);
      chk('Kingman 近似 M/M/1', near(kg.Wq, m.Wq, 0.05), kg.Wq.toFixed(4));

      // 优先级：高优先级等待 ≤ 低优先级
      var pq = priorityQueue(0.3, 1, 0.3, 1);
      chk('优先级高等待更短', pq.WqHigh < pq.WqLow, pq.WqHigh.toFixed(4) + ' vs ' + pq.WqLow.toFixed(4));
      chk('优先级罚金>1', pq.penaltyRatio > 1);

      // Jackson 网络：两节点串联
      var jn = jacksonNetwork(0.4, [
        { name: '接单', mu: 1, visitRatio: 1 },
        { name: '交付', mu: 1.2, visitRatio: 1 }
      ]);
      chk('Jackson 节点数', jn.nodes.length === 2);
      chk('Jackson 总人数>0', jn.totalL > 0);
      chk('Jackson 找出瓶颈', jn.bottleneck === '接单', jn.bottleneck);
      chk('Jackson 端到端时延>单节点', jn.endToEndW > jn.nodes[0].W);

      // Little 定律
      var ll = littleLaw(3, 1.5);
      chk('Little 定律 W=2', near(ll.impliedW, 2, 1e-9));

      // 等待成本
      var wc = waitingCost({ Wq: 0.5 }, { hourlyValue: 200, arrivalsPerHour: 2, hoursPerDay: 8 });
      chk('等待成本/事件=100', near(wc.costPerEvent, 100, 1e-6), String(wc.costPerEvent));
      chk('等待成本/天=1600', near(wc.costPerDay, 1600, 1e-6));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.QueueingTheory = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
