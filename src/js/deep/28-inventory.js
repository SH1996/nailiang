/* ===== scripts/deep/28-inventory.js ===== */
/* ============================================================================
 * 28 · 库存、订货与运营决策
 * ----------------------------------------------------------------------------
 * 「要不要现在囤一点」「现金流该留多少缓冲」「什么时候补货」——
 * 这些问题的共同结构是：持有成本 vs 缺货成本，在不确定需求下的最优权衡。
 *
 * 本模块实现：
 *   EOQ 经济订货批量（含折扣、含订货成本敏感性）
 *   报童模型（临界分位数、最优订货量、期望利润）
 *   安全库存与服务水平（正态需求、提前期需求）
 *   (s, S) 与 (Q, r) 策略参数
 *   牛鞭效应量化（方差放大比）
 *   ABC 分类（帕累托）
 *   库存周转率与现金占用
 *   多级库存的级联放大
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-9;

  /* 标准正态 CDF / 逆 CDF（Acklam 近似，精度 ~1e-9） */
  function normCdf(z){
    // Abramowitz-Stegun 7.1.26 误差函数近似
    var t = 1 / (1 + 0.2316419 * Math.abs(z));
    var d = 0.3989422804014327 * Math.exp(-z * z / 2);
    var p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z > 0 ? 1 - p : p;
  }

  function normInv(p){
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    // Acklam 逆正态近似
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
             1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
             6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
             -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var plow = 0.02425, phigh = 1 - plow, q, r;
    if (p < plow){
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
    } else if (p <= phigh){
      q = p - 0.5; r = q * q;
      return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
    } else {
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
    }
  }

  /* ------------------------------------------------------------------------
   * 一、EOQ 经济订货批量
   * Q* = sqrt(2DS/H)，D 年需求，S 每次订货成本，H 单位年持有成本
   * ---------------------------------------------------------------------- */
  function eoq(D, S, H, opts){
    opts = opts || {};
    if (H <= EPS) return { q: Infinity, note: '持有成本为 0，理论最优是无限囤货' };
    var q = Math.sqrt(2 * D * S / H);
    var orders = D / q;
    var orderCost = orders * S;
    var holdCost = (q / 2) * H;
    var totalCost = orderCost + holdCost;
    var cycleDays = opts.workDays ? (q / D) * opts.workDays : 365 / orders;
    return {
      q: q, ordersPerYear: orders, orderCost: orderCost, holdingCost: holdCost,
      totalCost: totalCost, cycleDays: cycleDays,
      // EOQ 的核心性质：在最优批量下，订货成本 = 持有成本
      costBalance: Math.abs(orderCost - holdCost) < 1e-6
    };
  }

  /** 带数量折扣的 EOQ：在每个价格档内求 EOQ，并检查是否落在该档 */
  function eoqWithDiscounts(D, S, tiers){
    // tiers: [{ minQty, unitCost, holdRate }] 按 minQty 升序
    var best = null;
    for (var i = 0; i < tiers.length; i++){
      var t = tiers[i];
      var H = t.unitCost * (t.holdRate || 0.2);
      var q = Math.sqrt(2 * D * S / H);
      // 若 EOQ 低于该档起点，则取档起点（边界解）
      var qEff = Math.max(q, t.minQty);
      // 若超过下一档起点，则该档不适用
      var upper = (i + 1 < tiers.length) ? tiers[i + 1].minQty : Infinity;
      if (qEff >= upper) qEff = upper - 1e-6;
      var purchase = D * t.unitCost;
      var orderC = (D / qEff) * S;
      var holdC = (qEff / 2) * H;
      var totalC = purchase + orderC + holdC;
      if (!best || totalC < best.totalCost){
        best = { tierIndex: i, q: qEff, unitCost: t.unitCost, purchaseCost: purchase,
                 orderCost: orderC, holdingCost: holdC, totalCost: totalC };
      }
    }
    return best;
  }

  /* ------------------------------------------------------------------------
   * 二、报童模型（单周期、易腐品）
   * 临界分位数 F(Q*) = Cu/(Cu+Co)，Cu 缺货成本，Co 过剩成本
   * ---------------------------------------------------------------------- */
  function newsvendor(mean, sd, underage, overage){
    var ratio = underage / (underage + overage);
    var z = normInv(ratio);
    var q = mean + z * sd;
    // 期望缺货量（正态下用损失函数）
    var Lz = lossFunction(z);
    var expShortage = sd * Lz;
    var expLeftover = q - mean + expShortage;
    var expProfit = underage * (mean - expShortage) - overage * expLeftover;
    return {
      criticalRatio: ratio, z: z, optimalQty: q,
      expectedShortage: expShortage, expectedLeftover: expLeftover,
      expectedProfit: expProfit,
      // 服务水平：满足需求的概率
      serviceLevel: ratio,
      note: ratio > 0.75 ? '缺货代价高，宜多备' : ratio < 0.5 ? '过剩代价高，宜少备' : '两头差不多，按均值附近备'
    };
  }

  /** 正态损失函数 L(z) = φ(z) - z·(1-Φ(z))，期望缺货的标准形式 */
  function lossFunction(z){
    var pdf = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
    return pdf - z * (1 - normCdf(z));
  }

  /** 离散需求的报童：枚举最优订货量（需求为整数分布） */
  function newsvendorDiscrete(demandProbs, underage, overage){
    var cum = 0, best = { qty: 0, profit: -Infinity };
    for (var q = 0; q <= demandProbs.length; q++){
      var profit = 0;
      for (var d = 0; d < demandProbs.length; d++){
        var sold = Math.min(q, d);
        profit += demandProbs[d] * (underage * sold - overage * Math.max(0, q - d));
      }
      if (profit > best.profit) best = { qty: q, profit: profit };
    }
    return best;
  }

  /* ------------------------------------------------------------------------
   * 三、安全库存与服务水平
   * SS = z · σ_LT，其中 σ_LT 是提前期内需求的合并标准差
   * ---------------------------------------------------------------------- */
  function safetyStock(opts){
    var serviceLevel = opts.serviceLevel || 0.95;
    var z = normInv(serviceLevel);
    var muLT = opts.dailyDemand * opts.leadTimeDays;
    // 提前期需求方差 = LT·σ_d² + d²·σ_LT²（需求与提前期都不确定）
    var varD = (opts.demandSd || 0) * (opts.demandSd || 0) * opts.leadTimeDays;
    var varLT = Math.pow(opts.dailyDemand * (opts.leadTimeSd || 0), 2);
    var sigmaLT = Math.sqrt(varD + varLT);
    var ss = z * sigmaLT;
    return {
      z: z, sigmaLT: sigmaLT, safetyStock: ss,
      reorderPoint: muLT + ss,
      expectedCycleDemand: muLT,
      // 持有安全库存的年成本
      holdingCost: ss * (opts.unitHoldCost || 0)
    };
  }

  /** 给定安全库存，反推服务水平 */
  function impliedServiceLevel(safetyStock, sigmaLT){
    if (sigmaLT <= EPS) return 1;
    return normCdf(safetyStock / sigmaLT);
  }

  /* ------------------------------------------------------------------------
   * 四、(Q, r) 与 (s, S) 策略参数
   * ---------------------------------------------------------------------- */
  function qrPolicy(D, S, H, leadTimeDays, serviceLevel, demandSd){
    var e = eoq(D, S, H);
    var dailyD = D / 365;
    var muLT = dailyD * leadTimeDays;
    var sigmaLT = (demandSd || 0) * Math.sqrt(leadTimeDays);
    var z = normInv(serviceLevel || 0.95);
    var r = muLT + z * sigmaLT;
    return { Q: e.q, reorderPoint: r, safetyStock: z * sigmaLT, cycleDays: e.cycleDays };
  }

  /** (s,S) 策略：s 为补货点，S 为补到的高位；用 (Q,r) 近似映射 */
  function ssPolicy(D, S, H, leadTimeDays, serviceLevel, demandSd){
    var qr = qrPolicy(D, S, H, leadTimeDays, serviceLevel, demandSd);
    return { s: qr.reorderPoint, S: qr.reorderPoint + qr.Q, orderUpTo: qr.reorderPoint + qr.Q };
  }

  /* ------------------------------------------------------------------------
   * 五、牛鞭效应
   * 需求方差沿供应链放大：Var(订单)/Var(需求)
   * 简化公式（啤酒游戏）：放大比 = 1 + 2L/T + 2L²/T²（L 提前期，T 观测周期）
   * ---------------------------------------------------------------------- */
  function bullwhip(leadTime, reviewPeriod){
    var ratio = 1 + (2 * leadTime) / reviewPeriod + (2 * leadTime * leadTime) / (reviewPeriod * reviewPeriod);
    return {
      amplification: ratio,
      orderVarianceRatio: ratio,
      note: ratio > 2 ? '放大严重，层层加码，建议缩短提前期或共享信息' :
            ratio > 1.3 ? '有一定放大，注意别过度反应' : '放大可控'
    };
  }

  /** 多级供应链的累积放大：每级放大 r_i，总放大为乘积 */
  function multiEchelonAmplification(levels){
    var total = 1, detail = [];
    for (var i = 0; i < levels.length; i++){
      total *= levels[i];
      detail.push({ level: i + 1, cumulative: total });
    }
    return { totalAmplification: total, byLevel: detail,
             note: total > 10 ? '末端波动被放大十倍以上，需要信息共享' : '累积放大在可接受范围' };
  }

  /* ------------------------------------------------------------------------
   * 六、ABC 分类（帕累托）
   * ---------------------------------------------------------------------- */
  function abcAnalysis(items){
    // items: [{ name, annualValue }]
    var sorted = items.slice().sort(function(a, b){ return b.annualValue - a.annualValue; });
    var totalValue = sorted.reduce(function(s, x){ return s + x.annualValue; }, 0) || 1;
    var cum = 0, result = [];
    for (var i = 0; i < sorted.length; i++){
      cum += sorted[i].annualValue;
      var share = cum / totalValue;
      var cls = share <= 0.7 ? 'A' : share <= 0.9 ? 'B' : 'C';
      result.push({ name: sorted[i].name, annualValue: sorted[i].annualValue,
                    cumulativeShare: share, class: cls });
    }
    var counts = { A: 0, B: 0, C: 0 };
    var values = { A: 0, B: 0, C: 0 };
    result.forEach(function(r){ counts[r.class]++; values[r.class] += r.annualValue; });
    return {
      items: result, counts: counts, values: values,
      // A 类通常 20% 的品项占 70% 价值
      aShareOfCount: counts.A / result.length,
      aShareOfValue: values.A / totalValue
    };
  }

  /** 库存周转率与现金占用 */
  function turnover(cogs, avgInventory){
    var turns = avgInventory > EPS ? cogs / avgInventory : Infinity;
    var daysOutstanding = turns > 0 ? 365 / turns : Infinity;
    return { turns: turns, daysOfInventory: daysOutstanding,
             note: turns < 4 ? '周转偏慢，现金被压住' : turns > 12 ? '周转很快，注意别断货' : '周转正常' };
  }

  /* ------------------------------------------------------------------------
   * 七、面向决策内核：囤货 vs 不囤的期望差额
   * ---------------------------------------------------------------------- */
  function stockDecision(opts){
    var nv = newsvendor(opts.meanDemand, opts.demandSd, opts.underage, opts.overage);
    var doNothing = 0; // 不备货，缺货损失 = 需求期望 × 单位缺货成本
    var expectedShortageNoStock = opts.meanDemand * opts.underage;
    var gain = expectedShortageNoStock - (nv.expectedShortage * opts.underage + nv.expectedLeftover * opts.overage);
    return {
      optimalQty: nv.optimalQty,
      expectedGain: gain,
      noStockLoss: expectedShortageNoStock,
      withStockLoss: nv.expectedShortage * opts.underage + nv.expectedLeftover * opts.overage,
      verdict: gain > 0 ? '备货的期望损失更小，值得备' : '备货反而更亏，按需应对更划算',
      criticalRatio: nv.criticalRatio
    };
  }

  var API = {
    normCdf: normCdf, normInv: normInv, lossFunction: lossFunction,
    eoq: eoq, eoqWithDiscounts: eoqWithDiscounts,
    newsvendor: newsvendor, newsvendorDiscrete: newsvendorDiscrete,
    safetyStock: safetyStock, impliedServiceLevel: impliedServiceLevel,
    qrPolicy: qrPolicy, ssPolicy: ssPolicy,
    bullwhip: bullwhip, multiEchelonAmplification: multiEchelonAmplification,
    abcAnalysis: abcAnalysis, turnover: turnover, stockDecision: stockDecision,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // 正态分布校验
      chk('Φ(0)=0.5', near(normCdf(0), 0.5, 1e-9));
      chk('Φ(1.96)≈0.975', near(normCdf(1.96), 0.975, 1e-3), normCdf(1.96).toFixed(6));
      chk('Φ(-1.96)≈0.025', near(normCdf(-1.96), 0.025, 1e-3));
      chk('Φ⁻¹(0.5)=0', near(normInv(0.5), 0, 1e-6));
      chk('Φ⁻¹(0.975)≈1.96', near(normInv(0.975), 1.96, 1e-3), normInv(0.975).toFixed(6));
      chk('Φ(Φ⁻¹(0.9))≈0.9', near(normCdf(normInv(0.9)), 0.9, 1e-6));

      // EOQ：D=1000, S=50, H=2 → sqrt(2·1000·50/2)=sqrt(50000)≈223.6
      var e = eoq(1000, 50, 2);
      chk('EOQ=223.6', near(e.q, Math.sqrt(50000), 1e-6), e.q.toFixed(3));
      chk('EOQ 订货=持有成本', e.costBalance);
      chk('EOQ 年订货次数≈4.47', near(e.ordersPerYear, 1000 / Math.sqrt(50000), 1e-6));
      // 总成本曲线在 EOQ 处最小：偏离 20% 成本应更高
      var qBad = e.q * 1.2;
      var costBad = (1000 / qBad) * 50 + (qBad / 2) * 2;
      chk('EOQ 是成本最低点', costBad > e.totalCost, costBad.toFixed(2) + ' > ' + e.totalCost.toFixed(2));

      // 折扣 EOQ：大批量更便宜但持有成本高
      var disc = eoqWithDiscounts(1000, 50, [
        { minQty: 0, unitCost: 10, holdRate: 0.2 },
        { minQty: 500, unitCost: 9.5, holdRate: 0.2 }
      ]);
      chk('折扣 EOQ 有解', disc && disc.q > 0, disc ? disc.q.toFixed(1) : 'null');
      chk('折扣方案总成本>0', disc.totalCost > 0);

      // 报童：Cu=Co 时临界比 0.5，订货=均值
      var nv = newsvendor(100, 20, 10, 10);
      chk('报童临界比=0.5', near(nv.criticalRatio, 0.5, 1e-9));
      chk('报童订货=均值', near(nv.optimalQty, 100, 1e-6), nv.optimalQty.toFixed(2));
      chk('报童 z=0', near(nv.z, 0, 1e-6));
      // Cu 高 → 多备
      var nvHigh = newsvendor(100, 20, 40, 10);
      chk('缺货贵则多备', nvHigh.optimalQty > nv.optimalQty, nvHigh.optimalQty.toFixed(2));
      chk('缺货贵则 z>0', nvHigh.z > 0);
      // 过剩贵 → 少备
      var nvLow = newsvendor(100, 20, 10, 40);
      chk('过剩贵则少备', nvLow.optimalQty < nv.optimalQty, nvLow.optimalQty.toFixed(2));

      // 离散报童
      var nd = newsvendorDiscrete([0.1, 0.3, 0.4, 0.2], 10, 5);
      chk('离散报童有最优量', nd.qty >= 0 && nd.qty <= 4, String(nd.qty));
      chk('离散报童有利润', nd.profit > 0);

      // 安全库存：服务水平 95% → z=1.645
      var ss = safetyStock({ dailyDemand: 10, leadTimeDays: 7, demandSd: 3, serviceLevel: 0.95 });
      chk('安全库存 z≈1.645', near(ss.z, 1.645, 1e-3), ss.z.toFixed(4));
      chk('安全库存>0', ss.safetyStock > 0);
      chk('再订货点>提前期需求', ss.reorderPoint > ss.expectedCycleDemand);
      // 反推服务水平
      var isl = impliedServiceLevel(ss.safetyStock, ss.sigmaLT);
      chk('反推服务水平≈0.95', near(isl, 0.95, 1e-3), isl.toFixed(4));
      // 服务水平越高，库存越多
      var ss99 = safetyStock({ dailyDemand: 10, leadTimeDays: 7, demandSd: 3, serviceLevel: 0.99 });
      chk('高服务水平库存更多', ss99.safetyStock > ss.safetyStock);

      // (Q,r) 策略
      var qr = qrPolicy(3650, 50, 2, 7, 0.95, 3);
      chk('(Q,r) Q>0', qr.Q > 0);
      chk('(Q,r) 再订货点>0', qr.reorderPoint > 0);

      // (s,S)
      var ssp = ssPolicy(3650, 50, 2, 7, 0.95, 3);
      chk('(s,S) S>s', ssp.S > ssp.s);

      // 牛鞭效应：L=T 时 = 1+2+2 = 5
      var bw = bullwhip(1, 1);
      chk('牛鞭 L=T 放大=5', near(bw.amplification, 5, 1e-9), bw.amplification.toFixed(3));
      chk('牛鞭 L 增大放大增大', bullwhip(2, 1).amplification > bw.amplification);

      // 多级放大
      var me = multiEchelonAmplification([2, 2, 2]);
      chk('多级放大=8', near(me.totalAmplification, 8, 1e-9));

      // ABC 分类
      var abc = abcAnalysis([
        { name: 'X', annualValue: 700 }, { name: 'Y', annualValue: 200 },
        { name: 'Z1', annualValue: 50 }, { name: 'Z2', annualValue: 50 }
      ]);
      chk('ABC 有 A 类', abc.counts.A >= 1);
      chk('ABC A 类价值占比≥0.7', abc.aShareOfValue >= 0.69, abc.aShareOfValue.toFixed(3));
      chk('ABC 品类齐全', abc.items.length === 4);

      // 周转
      var to = turnover(1000, 200);
      chk('周转率=5', near(to.turns, 5, 1e-9));
      chk('库存天数=73', near(to.daysOfInventory, 73, 1e-6));

      // 囤货决策
      var sd = stockDecision({ meanDemand: 100, demandSd: 20, underage: 30, overage: 10 });
      chk('囤货决策有建议', typeof sd.verdict === 'string' && sd.verdict.length > 0);
      chk('囤货最优量>均值', sd.optimalQty > 100, sd.optimalQty.toFixed(1));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.InventoryOps = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
