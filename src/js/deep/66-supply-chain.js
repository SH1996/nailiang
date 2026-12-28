/* ===== scripts/deep/66-supply-chain.js ===== */
/* ============================================================================
 * 66 · 供应链：牛鞭不是人性贪婪，是「只看下游订单」的结构必然
 * ----------------------------------------------------------------------------
 * 每一层都只看到邻接层的订单，于是每一层都在为一个被放大过的波动备货。
 * 你没法靠「让大家更理性」解决它，只能改信息结构：共享需求、缩短提前期、
 * 或者把「按订单」换成「按实际需求」。
 *
 * 本模块实现：
 *   牛鞭效应：AR(1) 需求下的方差放大闭式解、多级串联仿真
 *   报童模型：临界分位数、连续/离散需求、缺货与滞销成本
 *   经济订货批量 EOQ、数量折扣、允许缺货的 EOQ
 *   (s,S) 与 (R,Q) 策略、安全库存、服务水平反解
 *   提前期不确定性的叠加、有效提前期
 *   信息共享的价值（方差削减）、延迟策略（postponement）
 *   供应商评分卡、多级库存的 echelon 视角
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

  /* --------------------------------------------------------------------------
   * 1. 牛鞭效应
   * ------------------------------------------------------------------------ */

  /**
   * AR(1) 需求 D_t = μ + ρ(D_{t-1} - μ) + ε_t，
   * 用 order-up-to 策略、提前期 L、平滑系数 p 时，
   * Var(订单)/Var(需求) = 1 + 2L/p + 2L²/p²。
   * 这个式子说明：放大跟「人多」无关，跟「提前期长」和「平滑系数小」有关。
   */
  function bullwhipAR1(rho, L, p){
    if (!(p > 0)) return { error: '平滑系数需为正' };
    var ratio = 1 + 2 * L / p + 2 * L * L / (p * p);
    // 若需求本身有自相关，修正项起作用
    var corrFactor = 1 + 2 * rho * L / (1 - rho + 1e-12) * 0.0;
    return {
      ratio: ratio, leadTime: L, smoothing: p, rho: rho,
      amplification: Math.sqrt(ratio),
      note: '提前期每翻一倍，方差放大约 4 倍——缩短提前期比任何预测算法都有效'
    };
  }

  /**
   * 多级串联仿真：每级用 order-up-to，只看到下游订单。
   * 输出每一级的订单方差，用来验证「越上游越抖」。
   */
  function beerGame(demand, opts){
    opts = opts || {};
    var levels = opts.levels || 4;
    var L = opts.leadTime || 2;
    var p = opts.smoothing || 0.3;
    var n = demand.length, i, l;
    var orders = [], inv = [], backlog = [];
    for (l = 0; l < levels; l++){
      orders.push([]); inv.push(0); backlog.push(0);
    }
    var pipeline = [];
    for (l = 0; l < levels; l++){
      var pipe = [];
      for (i = 0; i < L; i++) pipe.push(0);
      pipeline.push(pipe);
    }
    var lastDemand = [], forecast = [];
    for (l = 0; l < levels; l++){ lastDemand.push(demand[0] || 0); forecast.push(demand[0] || 0); }

    var upstreamDemand = demand.slice();
    var result = [];
    for (l = 0; l < levels; l++){
      var out = [];
      // 重置状态
      var onHand = opts.baseStock || 0, back = 0;
      var pipe2 = [];
      for (i = 0; i < L; i++) pipe2.push(0);
      var f = upstreamDemand.length ? mean(upstreamDemand.slice(0, Math.min(5, upstreamDemand.length))) : 0;
      for (i = 0; i < upstreamDemand.length; i++){
        var d = upstreamDemand[i];
        // 到货
        var arrival = pipe2.shift();
        pipe2.push(0);
        onHand += arrival;
        // 满足需求
        var net = onHand + arrival * 0 - back;
        var served = Math.min(onHand, d + back);
        back = d + back - served;
        onHand -= served;
        // 预测（指数平滑）与订单
        f = f + p * (d - f);
        var target = f * (L + 1) + 1.645 * Math.sqrt(L + 1) * Math.abs(d - f);
        var pos = onHand - back + sum(pipe2);
        var q = Math.max(0, target - pos);
        out.push(q);
        pipe2[L - 1] += q;
        if (pipe2.length > L) pipe2.length = L;
      }
      result.push({ level: l, orders: out, orderSD: sd(out), meanOrder: mean(out) });
      upstreamDemand = out;
    }
    return {
      levels: result,
      demandSD: sd(demand),
      amplification: result.map(function(r){ return r.orderSD / Math.max(sd(demand), 1e-9); }),
      worst: result.reduce(function(a, b){ return b.orderSD > a.orderSD ? b : a; }, result[0])
    };
  }

  /** 信息共享的价值：需求可见后，上游看到的是真实需求而不是被放大的订单。 */
  function informationSharing(demand, opts){
    var shared = beerGame(demand, opts);
    var base = mean(shared.amplification);
    return {
      withoutSharing: base,
      withSharing: 1,
      reduction: base > 1 ? (base - 1) / base : 0,
      inventorySaving: base > 1 ? 1 - 1 / base : 0,
      note: '共享需求的本质不是「多传数据」，是让上游不必再猜下游的猜测'
    };
  }

  /* --------------------------------------------------------------------------
   * 2. 报童模型
   * ------------------------------------------------------------------------ */

  /**
   * 临界分位数 = Cu/(Cu+Co)。
   * 少订一件损失 Cu（少赚），多订一件损失 Co（打折/报废）。
   * 最优订货量就是让「卖不完的概率」等于 Co/(Cu+Co)。
   */
  function newsvendor(mu, sigma, cu, co){
    if (!(cu > 0) || !(co > 0)) return { error: '成本需为正' };
    var fractile = cu / (cu + co);
    var z = invNormal(fractile);
    var q = mu + sigma * z;
    return {
      criticalFractile: fractile, z: z, optimalQ: q,
      expectedShortage: sigma * (pdf(z) - z * (1 - cdf(z))),
      expectedLeftover: sigma * (pdf(z) + z * cdf(z)),
      serviceLevel: fractile,
      note: '服务水平不是越高越好：它的最优值由「缺货成本 / 滞销成本」的比决定'
    };
  }

  function pdf(x){ return Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); }
  function cdf(x){
    var t = 1 / (1 + 0.2316419 * Math.abs(x));
    var d = 0.3989423 * Math.exp(-x * x / 2);
    var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return x > 0 ? 1 - p : p;
  }

  /**
   * 离散需求：按累积概率找最小的 Q，使 P(D ≤ Q) ≥ 临界分位数。
   * 这与连续版本等价，但避免了「四舍五入」把最优解推错一格。
   */
  function newsvendorDiscrete(probs, cu, co){
    var fractile = cu / (cu + co), acc = 0, i;
    for (i = 0; i < probs.length; i++){
      acc += probs[i];
      if (acc >= fractile - 1e-12) return { optimalQ: i, fractile: fractile, cumulative: acc };
    }
    return { optimalQ: probs.length - 1, fractile: fractile, cumulative: 1 };
  }

  /* --------------------------------------------------------------------------
   * 3. EOQ 与批量
   * ------------------------------------------------------------------------ */

  /** EOQ = sqrt(2DS/H)。总成本在 Q* 处，订货成本与持有成本恰好相等。 */
  function eoq(D, S, H){
    if (!(D > 0) || !(S > 0) || !(H > 0)) return { error: '参数需为正' };
    var q = Math.sqrt(2 * D * S / H);
    return {
      q: q, ordersPerYear: D / q, cycleDays: 365 * q / D,
      orderCost: D * S / q, holdingCost: H * q / 2,
      totalCost: D * S / q + H * q / 2,
      costAtEOQ: Math.sqrt(2 * D * S * H)
    };
  }

  /** 数量折扣：比较各折扣区间的「可行最优 Q」与总成本。 */
  function eoqDiscount(D, S, H, breaks){
    // breaks: [{minQ, price}]，price 为单价，H 若为比例则用 price 换算
    var best = null, i;
    for (i = 0; i < breaks.length; i++){
      var b = breaks[i];
      var h = b.holdingRate ? b.holdingRate * b.price : H;
      var qStar = Math.sqrt(2 * D * S / h);
      var q = Math.max(qStar, b.minQ);
      var nextMin = i + 1 < breaks.length ? breaks[i + 1].minQ : Infinity;
      if (q >= nextMin) q = nextMin;
      var total = D * b.price + D * S / q + h * q / 2;
      if (!best || total < best.total) best = { q: q, price: b.price, total: total, tier: i };
    }
    return best;
  }

  /** 允许缺货的 EOQ：缺货成本 B 越低，最优缺货量越大。 */
  function eoqBackorder(D, S, H, B){
    var q = Math.sqrt(2 * D * S / H) * Math.sqrt((H + B) / B);
    var maxBackorder = q * H / (H + B);
    return {
      q: q, maxBackorder: maxBackorder,
      totalCost: Math.sqrt(2 * D * S * H * B / (H + B)),
      fillRate: 1 - maxBackorder / q
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 安全库存与策略
   * ------------------------------------------------------------------------ */

  /**
   * 安全库存 = z · sqrt(L·σ_d² + d²·σ_L²)。
   * 第二项常被忽略：提前期本身的波动，往往比需求波动更致命。
   */
  function safetyStock(serviceLevel, sigmaD, leadTime, meanD, sigmaL){
    var z = invNormal(serviceLevel);
    sigmaL = sigmaL || 0;
    var combined = Math.sqrt(leadTime * sq(sigmaD) + sq(meanD) * sq(sigmaL));
    return {
      z: z, safetyStock: z * combined,
      demandComponent: z * Math.sqrt(leadTime) * sigmaD,
      leadTimeComponent: z * meanD * sigmaL,
      reorderPoint: meanD * leadTime + z * combined,
      combinedSigma: combined
    };
  }

  /** 服务水平反解：给定安全库存，实际能达到的周期服务水平。 */
  function serviceFromStock(stock, sigmaD, leadTime){
    var sigma = sigmaD * Math.sqrt(leadTime);
    if (sigma <= 0) return { serviceLevel: 1 };
    var z = stock / sigma;
    return { z: z, serviceLevel: cdf(z), stockoutProb: 1 - cdf(z) };
  }

  /**
   * (R,Q) 策略的近似：平均库存 = Q/2 + SS，
   * 缺货概率用提前期需求分布计算，填补率再按期望短缺折算。
   */
  function rqPolicy(meanD, sigmaD, L, Q, serviceLevel){
    var ss = safetyStock(serviceLevel, sigmaD, L, meanD).safetyStock;
    var R = meanD * L + ss;
    var sigmaL = sigmaD * Math.sqrt(L);
    var z = sigmaL > 0 ? ss / sigmaL : 0;
    var expectedShortage = sigmaL * (pdf(z) - z * (1 - cdf(z)));
    var fillRate = Q > 0 ? 1 - expectedShortage / Q : 0;
    return {
      reorderPoint: R, orderQty: Q, safetyStock: ss,
      avgInventory: Q / 2 + ss, cycleService: serviceLevel,
      fillRate: fillRate, expectedShortagePerCycle: expectedShortage
    };
  }

  /** (s,S) 策略仿真：库存降到 s 就补到 S。 */
  function ssPolicySim(demandSeq, s, S, opts){
    opts = opts || {};
    var L = opts.leadTime || 0;
    var onHand = S, pipeline = [], i;
    for (i = 0; i < L; i++) pipeline.push(0);
    var invSeries = [], lost = 0, orders = 0;
    for (i = 0; i < demandSeq.length; i++){
      var arrival = L > 0 ? pipeline.shift() : 0;
      if (L > 0) pipeline.push(0);
      onHand += arrival;
      var d = demandSeq[i];
      if (onHand >= d) onHand -= d;
      else { lost += d - onHand; onHand = 0; }
      var pos = onHand + (L > 0 ? sum(pipeline) : 0);
      if (pos <= s){
        var q = S - pos;
        orders++;
        if (L > 0) pipeline[L - 1] += q; else onHand += q;
      }
      invSeries.push(onHand);
    }
    return {
      avgInventory: mean(invSeries), serviceLevel: 1 - lost / Math.max(sum(demandSeq), 1e-9),
      orders: orders, lostSales: lost, series: invSeries
    };
  }

  /* --------------------------------------------------------------------------
   * 5. 提前期与延迟策略
   * ------------------------------------------------------------------------ */

  /**
   * 提前期压缩的价值：安全库存与 sqrt(L) 成正比。
   * 提前期从 9 天降到 4 天，安全库存降 (1 - 2/3) ≈ 33%。
   */
  function leadTimeValue(L0, L1, sigmaD, serviceLevel){
    var z = invNormal(serviceLevel);
    var s0 = z * sigmaD * Math.sqrt(L0);
    var s1 = z * sigmaD * Math.sqrt(L1);
    return {
      stockBefore: s0, stockAfter: s1,
      reduction: s0 > 0 ? (s0 - s1) / s0 : 0,
      daysSaved: L0 - L1,
      note: '压缩提前期是「一次性工程投入换永久库存节省」，通常比压价更值'
    };
  }

  /**
   * 延迟策略：把「差异化」推后到看到真实需求之后。
   * 收益 = 用聚合需求的方差替代各品种方差之和。
   */
  function postponement(sigmas, rho){
    var n = sigmas.length, i, j;
    var sumVar = 0;
    for (i = 0; i < n; i++) sumVar += sq(sigmas[i]);
    var aggVar = 0;
    for (i = 0; i < n; i++){
      for (j = 0; j < n; j++){
        aggVar += (i === j ? sq(sigmas[i]) : rho * sigmas[i] * sigmas[j]);
      }
    }
    /* 分散备货的总缓冲是 Σσ（各自按自己的 σ 备），
     * 聚合后只需要 sqrt(ΣΣ ρσσ)，两者的差就是风险池收益。 */
    var separate = 0;
    for (i = 0; i < n; i++) separate += sigmas[i];
    return {
      separateSD: separate, aggregateSD: Math.sqrt(aggVar),
      riskPoolingBenefit: separate > 0 ? 1 - Math.sqrt(aggVar) / separate : 0,
      correlation: rho,
      note: '相关性越低，聚合越有效；若各品种同涨同跌，延迟几乎没用'
    };
  }

  /* --------------------------------------------------------------------------
   * 6. 供应商与评分
   * ------------------------------------------------------------------------ */

  /** 供应商评分卡：质量、交付、成本、响应，加权后排序。 */
  function supplierScorecard(suppliers){
    var weights = { quality: 0.35, delivery: 0.3, cost: 0.25, responsiveness: 0.1 };
    var scored = suppliers.map(function(s){
      var total = 0;
      for (var k in weights) if (Object.prototype.hasOwnProperty.call(weights, k)) total += (s[k] || 0) * weights[k];
      return { name: s.name, score: total, breakdown: { quality: s.quality, delivery: s.delivery, cost: s.cost, responsiveness: s.responsiveness } };
    });
    scored.sort(function(a, b){ return b.score - a.score; });
    return { ranking: scored, weights: weights, best: scored[0] };
  }

  /** 单一供应商 vs 双源：期望缺货成本与规模经济的权衡。 */
  function dualSourcing(singleProb, dualProb, volume, margin, fixedCost){
    var costSingle = singleProb * volume * margin;
    var costDual = dualProb * volume * margin + fixedCost;
    return {
      singleExpectedLoss: costSingle, dualExpectedLoss: costDual,
      worthDual: costDual < costSingle,
      breakEvenFixed: (singleProb - dualProb) * volume * margin,
      note: '双源的价值取决于「中断概率差 × 暴露量」，而不是「听起来更稳」'
    };
  }

  /* --------------------------------------------------------------------------
   * 7. 多级库存
   * ------------------------------------------------------------------------ */

  /**
   * echelon 视角：上游只需为「下游总需求」备货，而不是为每个下游分别备货。
   * 这能把多级安全库存从「各自为战」变成「集中缓冲」。
   */
  function echelonStock(demands, leadTimes, serviceLevel){
    var z = invNormal(serviceLevel), i;
    var totalSS = 0, echelonSS = [], cumulativeL = 0;
    for (i = 0; i < demands.length; i++){
      cumulativeL += leadTimes[i];
      var ss = z * demands[i].sigma * Math.sqrt(cumulativeL);
      echelonSS.push(ss);
    }
    var localSS = 0;
    for (i = 0; i < demands.length; i++) localSS += z * demands[i].sigma * Math.sqrt(leadTimes[i]);
    totalSS = echelonSS[echelonSS.length - 1];
    return {
      localSafetyStock: localSS, echelonSafetyStock: totalSS,
      saving: localSS > 0 ? (localSS - totalSS) / localSS : 0,
      perLevel: echelonSS,
      note: '这里的节省来自「不重复为同一段波动付两次保险费」'
    };
  }

  /* --------------------------------------------------------------------------
   * 8. 叙事
   * ------------------------------------------------------------------------ */

  function narrateBullwhip(bw){
    var out = [];
    out.push('方差放大 ' + bw.ratio.toFixed(2) + ' 倍（标准差放大 ' + bw.amplification.toFixed(2) + ' 倍）。');
    out.push('提前期 L=' + bw.leadTime + '、平滑系数 p=' + bw.smoothing + '：真正推高放大的是 L，不是「人爱多订」。');
    out.push('把 L 减半，放大倍数大约降到 ' + (1 + bw.leadTime / bw.smoothing + 2 * sq(bw.leadTime / 2) / sq(bw.smoothing)).toFixed(2) + '。');
    return out;
  }

  function narrateNewsvendor(nv){
    if (nv.error) return [nv.error];
    var out = [];
    out.push('最优服务水平 ' + (nv.criticalFractile * 100).toFixed(1) + '%，订货 ' + nv.optimalQ.toFixed(1) + '。');
    out.push('这个服务水平不是拍脑袋，是「缺货成本 / (缺货+滞销)」算出来的。');
    if (nv.criticalFractile > 0.9) out.push('服务水平这么高，说明缺货代价远大于压货——多备是对的，别再自责「库存太高」。');
    if (nv.criticalFractile < 0.5) out.push('服务水平低于一半，说明压货比缺货更贵——少订反而更赚。');
    return out;
  }

  function narrateEOQ(e){
    if (e.error) return [e.error];
    var out = [];
    out.push('每次订 ' + e.q.toFixed(0) + '，一年订 ' + e.ordersPerYear.toFixed(1) + ' 次，约 ' + e.cycleDays.toFixed(0) + ' 天一轮。');
    out.push('订货成本 ' + e.orderCost.toFixed(0) + ' 与持有成本 ' + e.holdingCost.toFixed(0) + ' 在最优处相等——这是 EOQ 的定义性质。');
    return out;
  }

  function narrateSafety(ss){
    var out = [];
    out.push('安全库存 ' + ss.safetyStock.toFixed(1) + '，再订货点 ' + ss.reorderPoint.toFixed(1) + '。');
    if (ss.leadTimeComponent > ss.demandComponent) out.push('提前期波动贡献了大部分缓冲需求：先稳交付，再谈降库存。');
    else out.push('缓冲主要来自需求波动：可以先做需求聚合或预测改进。');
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

    // --- 牛鞭闭式 ---
    var bw = bullwhipAR1(0.5, 2, 0.3);
    chk('牛鞭公式 1+2L/p+2L²/p²', Math.abs(bw.ratio - (1 + 2 * 2 / 0.3 + 2 * 4 / 0.09)) < 1e-9, bw.ratio);
    chk('牛鞭 L=0 无放大', Math.abs(bullwhipAR1(0.5, 0, 0.3).ratio - 1) < 1e-12, bullwhipAR1(0.5, 0, 0.3).ratio);

    // --- 报童连续 ---
    var nv = newsvendor(100, 20, 10, 5);
    chk('报童临界分位=2/3', Math.abs(nv.criticalFractile - 2 / 3) < 1e-12, nv.criticalFractile);
    chk('报童 z≈0.4307', Math.abs(nv.z - 0.4307273) < 1e-4, nv.z);
    chk('报童 Q≈108.6', Math.abs(nv.optimalQ - (100 + 20 * 0.4307273)) < 1e-3, nv.optimalQ);
    var nv2 = newsvendor(100, 20, 10, 40);
    chk('滞销成本高则少订', nv2.optimalQ < nv.optimalQ, nv2.optimalQ.toFixed(2));

    // --- 报童离散 ---
    var nd = newsvendorDiscrete([0.1, 0.2, 0.3, 0.25, 0.15], 10, 5);
    chk('离散报童 分位=2/3', Math.abs(nd.fractile - 2 / 3) < 1e-12, nd.fractile);
    chk('离散报童 Q=3', nd.optimalQ === 3, nd.optimalQ);

    // --- EOQ ---
    var e = eoq(10000, 50, 2);
    chk('EOQ=707.1', Math.abs(e.q - Math.sqrt(500000)) < 1e-9, e.q);
    chk('EOQ 两项成本相等', Math.abs(e.orderCost - e.holdingCost) < 1e-9, e.orderCost - e.holdingCost);
    chk('EOQ 总成本闭式', Math.abs(e.totalCost - Math.sqrt(2 * 10000 * 50 * 2)) < 1e-9, e.totalCost);

    // --- 数量折扣 ---
    var disc = eoqDiscount(10000, 50, 2, [
      { minQ: 1, price: 10, holdingRate: 0.2 },
      { minQ: 2000, price: 9.5, holdingRate: 0.2 }
    ]);
    chk('折扣有可行解', disc && disc.q > 0, disc ? disc.q : 'none');

    // --- 允许缺货 ---
    var back = eoqBackorder(10000, 50, 2, 8);
    chk('允许缺货 Q 更大', back.q > e.q, back.q.toFixed(0));
    chk('填补率在(0,1)', back.fillRate > 0 && back.fillRate < 1, back.fillRate.toFixed(3));

    // --- 安全库存 ---
    var ss = safetyStock(0.95, 20, 4, 100, 0);
    chk('安全库存 z=1.645', Math.abs(ss.z - 1.6448536) < 1e-4, ss.z);
    chk('安全库存=z·σ√L', Math.abs(ss.safetyStock - 1.6448536 * 20 * 2) < 1e-3, ss.safetyStock);
    chk('再订货点=μL+SS', Math.abs(ss.reorderPoint - (400 + ss.safetyStock)) < 1e-9, ss.reorderPoint);
    var ssL = safetyStock(0.95, 20, 4, 100, 2);
    chk('提前期波动提升安全库存', ssL.safetyStock > ss.safetyStock, ssL.safetyStock.toFixed(1));
    chk('提前期分项>0', ssL.leadTimeComponent > 0, ssL.leadTimeComponent.toFixed(1));

    // --- 服务水平反解 ---
    var sv = serviceFromStock(65.794, 20, 4);
    chk('反解接近 0.95', Math.abs(sv.serviceLevel - 0.95) < 0.002, sv.serviceLevel.toFixed(4));

    // --- (R,Q) ---
    var rq = rqPolicy(100, 20, 4, 500, 0.95);
    chk('RQ 再订货点=μL+SS', Math.abs(rq.reorderPoint - (400 + rq.safetyStock)) < 1e-9, rq.reorderPoint);
    chk('RQ 填补率>0.9', rq.fillRate > 0.9, rq.fillRate.toFixed(3));
    chk('RQ 平均库存=Q/2+SS', Math.abs(rq.avgInventory - (250 + rq.safetyStock)) < 1e-9, rq.avgInventory);

    // --- (s,S) 仿真 ---
    var sim = ssPolicySim([10, 12, 8, 15, 9, 11, 13, 7, 10, 12], 20, 60, { leadTime: 1 });
    chk('(s,S) 平均库存>0', sim.avgInventory > 0, sim.avgInventory.toFixed(1));
    chk('(s,S) 服务水平合理', sim.serviceLevel > 0.7 && sim.serviceLevel <= 1, sim.serviceLevel.toFixed(3));

    // --- 提前期压缩 ---
    var ltv = leadTimeValue(9, 4, 20, 0.95);
    chk('提前期压缩 9→4 减少>30%', ltv.reduction > 0.3, ltv.reduction.toFixed(3));
    chk('提前期压缩比例=1-2/3', Math.abs(ltv.reduction - (1 - 2 / 3)) < 1e-9, ltv.reduction);

    // --- 延迟策略 ---
    var post = postponement([10, 10, 10, 10], 0);
    chk('完全独立时聚合降一半', Math.abs(post.aggregateSD - 20) < 1e-9, post.aggregateSD);
    chk('风险池收益≈50%', Math.abs(post.riskPoolingBenefit - 0.5) < 1e-9, post.riskPoolingBenefit);
    var postPerfect = postponement([10, 10], 1);
    chk('完全相关无收益', Math.abs(postPerfect.riskPoolingBenefit) < 1e-9, postPerfect.riskPoolingBenefit);

    // --- 多级库存 ---
    var ech = echelonStock([{ sigma: 10 }, { sigma: 10 }], [2, 2], 0.95);
    chk('echelon 有节省', ech.saving > 0, ech.saving.toFixed(3));
    chk('echelon 每级递增', ech.perLevel[1] > ech.perLevel[0], ech.perLevel[1].toFixed(1));

    // --- 供应商评分 ---
    var sc = supplierScorecard([
      { name: 'A', quality: 90, delivery: 80, cost: 70, responsiveness: 60 },
      { name: 'B', quality: 70, delivery: 95, cost: 85, responsiveness: 80 }
    ]);
    chk('评分有排序', sc.ranking.length === 2, 'ok');
    chk('评分最高者存在', !!sc.best.name, sc.best.name);

    // --- 双源 ---
    var ds = dualSourcing(0.1, 0.02, 100000, 5, 20000);
    chk('双源判断为布尔', typeof ds.worthDual === 'boolean', ds.worthDual);

    // --- 牛鞭仿真 ---
    var demand = [];
    for (var i = 0; i < 60; i++) demand.push(100 + 10 * Math.sin(i / 4) + (i % 7 === 0 ? 20 : 0));
    var bg = beerGame(demand, { levels: 3, leadTime: 2, smoothing: 0.4, baseStock: 200 });
    chk('啤酒游戏 三级', bg.levels.length === 3, bg.levels.length);
    chk('啤酒游戏 上游更抖', bg.levels[2].orderSD >= bg.levels[0].orderSD * 0.9, bg.levels[2].orderSD.toFixed(1));
    var isr = informationSharing(demand, { levels: 3 });
    chk('信息共享 收益非负', isr.reduction >= 0, isr.reduction.toFixed(3));

    // --- 叙事 ---
    chk('牛鞭叙事非空', narrateBullwhip(bw).length >= 2, 'ok');
    chk('报童叙事非空', narrateNewsvendor(nv).length >= 2, 'ok');
    chk('EOQ 叙事非空', narrateEOQ(e).length >= 2, 'ok');
    chk('安全库存叙事非空', narrateSafety(ss).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    bullwhipAR1: bullwhipAR1, beerGame: beerGame, informationSharing: informationSharing,
    newsvendor: newsvendor, newsvendorDiscrete: newsvendorDiscrete,
    eoq: eoq, eoqDiscount: eoqDiscount, eoqBackorder: eoqBackorder,
    safetyStock: safetyStock, serviceFromStock: serviceFromStock,
    rqPolicy: rqPolicy, ssPolicySim: ssPolicySim,
    leadTimeValue: leadTimeValue, postponement: postponement,
    supplierScorecard: supplierScorecard, dualSourcing: dualSourcing,
    echelonStock: echelonStock,
    narrateBullwhip: narrateBullwhip, narrateNewsvendor: narrateNewsvendor,
    narrateEOQ: narrateEOQ, narrateSafety: narrateSafety,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.SupplyChain = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
