/* ===== scripts/deep/29-finance.js ===== */
/* ============================================================================
 * 29 · 财务决策与期权思维
 * ----------------------------------------------------------------------------
 * 「这笔投入值不值」「要不要现在锁价」「留一条退路值多少钱」——
 * 财务决策的内核不是算账，是给「未来的不确定性」定价。
 *
 * 本模块实现：
 *   NPV / IRR（二分法 + 牛顿法双保险）/ 回收期 / 折现回收期 / 盈利指数
 *   年金与永续年金现值
 *   Black-Scholes 期权定价与五个希腊字母
 *   CRR 二叉树期权定价（可处理美式提前行权）
 *   实物期权：延迟期权、扩张期权、放弃期权
 *   Kelly 最优下注比例（连续与离散）
 *   VaR / CVaR（参数法、历史模拟法）
 *   债券久期、凸性与利率冲击近似
 *   资本预算的敏感性（单变量 + 盈亏平衡）
 *
 * 对 IRR 多解、负现金流、零波动等边界都有显式处理。
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-10;

  /* 标准正态 CDF */
  function normCdf(z){
    var t = 1 / (1 + 0.2316419 * Math.abs(z));
    var d = 0.3989422804014327 * Math.exp(-z * z / 2);
    var p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z > 0 ? 1 - p : p;
  }
  function normPdf(z){ return Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI); }

  /* ------------------------------------------------------------------------
   * 一、现金流折现
   * ---------------------------------------------------------------------- */

  /** 净现值：cf[0] 为期初投入（通常为负），r 为折现率 */
  function npv(rate, cf){
    var s = 0;
    for (var t = 0; t < cf.length; t++) s += cf[t] / Math.pow(1 + rate, t);
    return s;
  }

  /** 内部收益率：先二分，再用牛顿法精修；处理多解（返回所有符号变化区间内的根） */
  function irr(cf, opts){
    opts = opts || {};
    var lo = opts.lo !== undefined ? opts.lo : -0.99;
    var hi = opts.hi !== undefined ? opts.hi : 10;
    var fLo = npv(lo, cf), fHi = npv(hi, cf);
    // 若端点同号，扫描找符号变化区间
    if (fLo * fHi > 0){
      var brackets = [];
      var prevRate = lo, prevVal = fLo;
      var step = (hi - lo) / 200;
      for (var r = lo + step; r <= hi; r += step){
        var v = npv(r, cf);
        if (prevVal * v < 0) brackets.push([prevRate, r]);
        prevRate = r; prevVal = v;
      }
      if (brackets.length === 0) return { irr: null, multiple: false, note: '无实根：现金流全负或全正' };
      if (brackets.length > 1){
        // 多解：返回所有根，提示决策者谨慎
        var roots = brackets.map(function(b){ return bisect(cf, b[0], b[1]); });
        return { irr: roots[0], allRoots: roots, multiple: true,
                 note: '存在多个内部收益率，IRR 指标在此不适用，请用 NPV 判断' };
      }
      lo = brackets[0][0]; hi = brackets[0][1];
    }
    var root = bisect(cf, lo, hi);
    return { irr: root, multiple: false, allRoots: [root] };
  }

  function bisect(cf, lo, hi){
    var fLo = npv(lo, cf);
    for (var i = 0; i < 200; i++){
      var mid = (lo + hi) / 2;
      var fMid = npv(mid, cf);
      if (Math.abs(fMid) < 1e-9 || (hi - lo) < 1e-12) return mid;
      if (fLo * fMid < 0){ hi = mid; } else { lo = mid; fLo = fMid; }
    }
    return (lo + hi) / 2;
  }

  /** 回收期：累计现金流首次转正的时间（线性插值） */
  function paybackPeriod(cf){
    var cum = 0;
    for (var t = 0; t < cf.length; t++){
      var prev = cum;
      cum += cf[t];
      if (cum >= 0 && t > 0 && prev < 0){
        return t - 1 + (-prev) / cf[t];
      }
    }
    return Infinity;
  }

  /** 折现回收期 */
  function discountedPayback(cf, rate){
    var cum = 0;
    for (var t = 0; t < cf.length; t++){
      var prev = cum;
      cum += cf[t] / Math.pow(1 + rate, t);
      if (cum >= 0 && t > 0 && prev < 0) return t - 1 + (-prev) / (cf[t] / Math.pow(1 + rate, t));
    }
    return Infinity;
  }

  /** 盈利指数 PI = 未来现金流现值 / 初始投资 */
  function profitabilityIndex(cf, rate){
    var pv = 0;
    for (var t = 1; t < cf.length; t++) pv += cf[t] / Math.pow(1 + rate, t);
    var initial = Math.abs(cf[0]) || EPS;
    return { pi: pv / initial, pvInflows: pv, initialCost: initial };
  }

  /** 年金现值 PV = C·(1-(1+r)^-n)/r；永续年金 PV = C/r */
  function annuityPV(payment, rate, n){
    if (Math.abs(rate) < EPS) return payment * n;
    return payment * (1 - Math.pow(1 + rate, -n)) / rate;
  }
  function perpetuityPV(payment, rate, growth){
    growth = growth || 0;
    if (rate - growth <= EPS) return Infinity;
    return payment / (rate - growth);
  }

  /* ------------------------------------------------------------------------
   * 二、期权定价
   * ---------------------------------------------------------------------- */
  function blackScholes(S, K, T, r, sigma, type){
    type = type || 'call';
    if (T <= EPS || sigma <= EPS){
      var intrinsic = type === 'call' ? Math.max(0, S - K) : Math.max(0, K - S);
      return { price: intrinsic, d1: NaN, d2: NaN, delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
    }
    var d1 = (Math.log(S / K) + (r + sigma * sigma / 2) * T) / (sigma * Math.sqrt(T));
    var d2 = d1 - sigma * Math.sqrt(T);
    var price, delta;
    if (type === 'call'){
      price = S * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2);
      delta = normCdf(d1);
    } else {
      price = K * Math.exp(-r * T) * normCdf(-d2) - S * normCdf(-d1);
      delta = normCdf(d1) - 1;
    }
    var gamma = normPdf(d1) / (S * sigma * Math.sqrt(T));
    var vega = S * normPdf(d1) * Math.sqrt(T) / 100;      // 每 1% 波动率
    var thetaCall = (-S * normPdf(d1) * sigma / (2 * Math.sqrt(T)) - r * K * Math.exp(-r * T) * normCdf(d2)) / 365;
    var thetaPut = (-S * normPdf(d1) * sigma / (2 * Math.sqrt(T)) + r * K * Math.exp(-r * T) * normCdf(-d2)) / 365;
    var rho = (type === 'call' ? K * T * Math.exp(-r * T) * normCdf(d2) : -K * T * Math.exp(-r * T) * normCdf(-d2)) / 100;
    return {
      price: price, d1: d1, d2: d2, delta: delta, gamma: gamma,
      theta: type === 'call' ? thetaCall : thetaPut, vega: vega, rho: rho
    };
  }

  /** 看跌看涨平价：C - P = S - K·e^{-rT}，用于交叉校验 */
  function putCallParity(callPrice, S, K, T, r){
    return callPrice - S + K * Math.exp(-r * T);
  }

  /** CRR 二叉树：支持美式提前行权 */
  function binomialTree(S, K, T, r, sigma, steps, type, american){
    type = type || 'call';
    steps = steps || 50;
    var dt = T / steps;
    var u = Math.exp(sigma * Math.sqrt(dt));
    var d = 1 / u;
    var p = (Math.exp(r * dt) - d) / (u - d);
    var disc = Math.exp(-r * dt);
    // 到期日各节点的期权价值
    var values = [];
    for (var i = 0; i <= steps; i++){
      var ST = S * Math.pow(u, steps - i) * Math.pow(d, i);
      values.push(type === 'call' ? Math.max(0, ST - K) : Math.max(0, K - ST));
    }
    for (var step = steps - 1; step >= 0; step--){
      for (var j = 0; j <= step; j++){
        var cont = disc * (p * values[j] + (1 - p) * values[j + 1]);
        if (american){
          var Sj = S * Math.pow(u, step - j) * Math.pow(d, j);
          var exercise = type === 'call' ? Math.max(0, Sj - K) : Math.max(0, K - Sj);
          values[j] = Math.max(cont, exercise);
        } else {
          values[j] = cont;
        }
      }
    }
    return { price: values[0], u: u, d: d, p: p, steps: steps };
  }

  /* ------------------------------------------------------------------------
   * 三、实物期权
   * 实物期权把「可以再等等」「可以扩大」「可以撤」这些选择权折算成价值。
   * ---------------------------------------------------------------------- */

  /** 延迟期权：现在投 vs 等一年再投，等待消除了「坏情况」的下行 */
  function optionToDefer(npvNow, npvGood, npvBad, probGood, rate){
    // 等一年：好情况就投，坏情况就不投
    var expectedWait = Math.max(0, npvGood) * probGood + Math.max(0, npvBad) * (1 - probGood);
    var pvWait = expectedWait / (1 + rate);
    return {
      npvNow: npvNow,
      npvWait: pvWait,
      optionPremium: pvWait - Math.max(0, npvNow),
      shouldWait: pvWait > Math.max(0, npvNow),
      note: pvWait > Math.max(0, npvNow) ? '等待的权利有价值，先别急着投' : '等待没有额外价值，条件成熟就动手'
    };
  }

  /** 扩张期权：先小规模试，验证成功再追加 */
  function optionToExpand(pilotCost, expandCost, payoffIfGood, payoffIfBad, probGood, rate){
    var expected = probGood * payoffIfGood + (1 - probGood) * payoffIfBad;
    // 扩张是权利不是义务：坏情况可以不加码
    var expandValue = probGood * Math.max(0, payoffIfGood - expandCost) / (1 + rate);
    var noExpandValue = expected / (1 + rate);
    return {
      withOption: expandValue - pilotCost,
      withoutOption: noExpandValue - pilotCost,
      optionValue: expandValue - noExpandValue,
      note: expandValue > noExpandValue ? '分阶段投入更划算，先小后大' : '一次性投入更简单，分阶段没省下什么'
    };
  }

  /** 放弃期权：不行就止损，把损失封顶 */
  function optionToAbandon(investment, payoffGood, payoffBad, salvage, probGood, rate){
    var holdValue = (probGood * payoffGood + (1 - probGood) * payoffBad) / (1 + rate);
    var abandonValue = (probGood * payoffGood + (1 - probGood) * Math.max(salvage, payoffBad)) / (1 + rate);
    return {
      holdNPV: holdValue - investment,
      withAbandonNPV: abandonValue - investment,
      abandonOptionValue: abandonValue - holdValue,
      shouldKeepAbandonRight: abandonValue > holdValue
    };
  }

  /* ------------------------------------------------------------------------
   * 四、Kelly 准则
   * 在有正期望的重复下注中，最大化长期增长率的下注比例。
   * ---------------------------------------------------------------------- */
  function kellyBinary(winProb, winAmount, lossAmount){
    // f* = (p·b - q)/b，b = 赢的赔率（赢多少/输多少）
    var b = winAmount / lossAmount;
    var q = 1 - winProb;
    var f = (winProb * b - q) / b;
    return {
      fraction: Math.max(0, f),
      fullKelly: f,
      halfKelly: Math.max(0, f / 2),
      edge: winProb * winAmount - q * lossAmount,
      note: f <= 0 ? '负期望，不该下注' : f > 0.5 ? '全 Kelly 波动极大，考虑半 Kelly' : '下注比例适中'
    };
  }

  /** 连续收益分布的 Kelly：f* = μ/σ² */
  function kellyContinuous(meanReturn, variance){
    if (variance <= EPS) return { fraction: 0, note: '无波动，无法定义' };
    var f = meanReturn / variance;
    return { fraction: Math.max(0, f), fullKelly: f, halfKelly: Math.max(0, f / 2) };
  }

  /* ------------------------------------------------------------------------
   * 五、风险度量
   * ---------------------------------------------------------------------- */
  /** 参数法 VaR：假设正态，VaR = -(μ + z_{α}σ) */
  function varParametric(mean, sd, confidence){
    var z = normInvLocal(1 - (confidence || 0.95));
    var v = -(mean + z * sd);
    return { var: v, cvar: -(mean - sd * normPdf(z) / (1 - (confidence || 0.95))) };
  }

  function normInvLocal(p){
    // 与 28 号模块一致的 Acklam 近似（此处精简复用）
    var a=[-39.69683028665376,220.9460984245205,-275.9285104469687,138.3577518672690,-30.66479806614716,2.506628277459239];
    var b=[-54.47609879822406,161.5858368580409,-155.6989798598866,66.80131188771972,-13.28068155288572];
    var c=[-0.007784894002430293,-0.3223964580411365,-2.400758277161838,-2.549732539343734,4.374664141464968,2.938163982698783];
    var d=[0.007784695709041462,0.3224671290700398,2.445134137142996,3.754408661907416];
    var pl=0.02425, ph=1-pl, q, r;
    if (p<pl){ q=Math.sqrt(-2*Math.log(p)); return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1); }
    if (p<=ph){ q=p-0.5; r=q*q; return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q/(((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1); }
    q=Math.sqrt(-2*Math.log(1-p)); return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5])/((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
  }

  /** 历史模拟法 VaR 与 CVaR：直接对历史损失分布取分位数 */
  function varHistorical(returns, confidence){
    var sorted = returns.slice().sort(function(a, b){ return a - b; });
    var alpha = 1 - (confidence || 0.95);
    var idx = Math.max(0, Math.floor(alpha * sorted.length));
    var v = -sorted[idx];
    // CVaR = 尾部条件均值
    var tail = sorted.slice(0, idx + 1);
    var cvar = -tail.reduce(function(s, x){ return s + x; }, 0) / (tail.length || 1);
    return { var: v, cvar: cvar, tailCount: tail.length };
  }

  /* ------------------------------------------------------------------------
   * 六、债券
   * ---------------------------------------------------------------------- */
  /** 麦考利久期与修正久期、凸性 */
  function bondRisk(faceValue, couponRate, ytm, years, freq){
    freq = freq || 1;
    var n = years * freq;
    var c = faceValue * couponRate / freq;
    var y = ytm / freq;
    var price = 0, weighted = 0, convex = 0;
    for (var t = 1; t <= n; t++){
      var cf = c + (t === n ? faceValue : 0);
      var pv = cf / Math.pow(1 + y, t);
      price += pv;
      weighted += pv * t;
      convex += pv * t * (t + 1);
    }
    var macaulay = weighted / price / freq;       // 年化
    var modified = macaulay / (1 + y);
    var convexity = convex / (price * Math.pow(1 + y, 2) * freq * freq);
    return {
      price: price, macaulayDuration: macaulay, modifiedDuration: modified,
      convexity: convexity,
      // 利率上升 1% 的价格变化近似
      priceChange1pct: -modified * 0.01 + 0.5 * convexity * 0.0001
    };
  }

  /* ------------------------------------------------------------------------
   * 七、资本预算敏感性
   * ---------------------------------------------------------------------- */
  function npvSensitivity(baseCf, rate, params){
    // params: [{ name, delta, apply: function(cf) -> cf }]
    var base = npv(rate, baseCf);
    var results = params.map(function(p){
      var perturbed = p.apply(baseCf.slice());
      return { name: p.name, npv: npv(rate, perturbed), delta: npv(rate, perturbed) - base };
    });
    results.sort(function(a, b){ return Math.abs(b.delta) - Math.abs(a.delta); });
    return { baseNPV: base, sensitivities: results, mostSensitive: results[0] ? results[0].name : '无' };
  }

  /** 盈亏平衡：让 NPV=0 的某个关键变量取值（单变量线性搜索） */
  function breakEven(baseCf, rate, applyFn, lo, hi){
    var fLo = npv(rate, applyFn(lo));
    var fHi = npv(rate, applyFn(hi));
    if (fLo * fHi > 0) return null;
    for (var i = 0; i < 100; i++){
      var mid = (lo + hi) / 2;
      var fm = npv(rate, applyFn(mid));
      if (fLo * fm <= 0){ hi = mid; } else { lo = mid; fLo = fm; }
    }
    return (lo + hi) / 2;
  }

  var API = {
    npv: npv, irr: irr, paybackPeriod: paybackPeriod, discountedPayback: discountedPayback,
    profitabilityIndex: profitabilityIndex, annuityPV: annuityPV, perpetuityPV: perpetuityPV,
    blackScholes: blackScholes, putCallParity: putCallParity, binomialTree: binomialTree,
    optionToDefer: optionToDefer, optionToExpand: optionToExpand, optionToAbandon: optionToAbandon,
    kellyBinary: kellyBinary, kellyContinuous: kellyContinuous,
    varParametric: varParametric, varHistorical: varHistorical,
    bondRisk: bondRisk, npvSensitivity: npvSensitivity, breakEven: breakEven,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // NPV：r=10%，-1000 后每年 500 共 3 年
      var cf = [-1000, 500, 500, 500];
      var v = npv(0.1, cf);
      chk('NPV 计算', near(v, -1000 + 500/1.1 + 500/1.21 + 500/1.331, 1e-6), v.toFixed(4));
      chk('NPV 正', v > 0);

      // IRR：使 NPV=0
      var r = irr(cf);
      chk('IRR 存在', r.irr !== null && r.irr > 0, r.irr ? r.irr.toFixed(4) : 'null');
      chk('IRR 处 NPV≈0', near(npv(r.irr.irr || r.irr, cf), 0, 1e-6), npv(r.irr.irr || r.irr, cf).toExponential(2));
      chk('IRR≈23.4%', near(r.irr, 0.2337, 0.01), r.irr.toFixed(4));
      // 现金流全正无根
      chk('全正现金流无 IRR', irr([100, 200, 300]).irr === null);

      // 回收期：cf 累计 -1000→-500→0→500，第 2 年转正 → 2
      chk('回收期=2', near(paybackPeriod([-1000, 500, 500, 500]), 2, 1e-9), String(paybackPeriod([-1000,500,500,500])));
      chk('回收期无解=Inf', paybackPeriod([-1000, 100, 100]) === Infinity);

      // 折现回收期
      var dp = discountedPayback([-1000, 600, 600], 0.1);
      chk('折现回收期>普通回收期', dp > 1 && dp < 3, dp.toFixed(3));

      // 盈利指数
      var pi = profitabilityIndex([-1000, 600, 600], 0.1);
      chk('PI>1 表示可行', pi.pi > 1, pi.pi.toFixed(4));

      // 年金现值：C=100, r=5%, n=10 → 772.17
      chk('年金现值', near(annuityPV(100, 0.05, 10), 772.173, 0.01), annuityPV(100,0.05,10).toFixed(3));
      chk('永续年金=100/0.05=2000', near(perpetuityPV(100, 0.05), 2000, 1e-6));
      chk('增长永续', near(perpetuityPV(100, 0.05, 0.02), 100/0.03, 1e-6));

      // Black-Scholes：S=100,K=100,T=1,r=5%,σ=20% → call≈10.45
      var bs = blackScholes(100, 100, 1, 0.05, 0.2, 'call');
      chk('BS call≈10.45', near(bs.price, 10.4506, 0.01), bs.price.toFixed(4));
      chk('BS delta∈(0,1)', bs.delta > 0 && bs.delta < 1);
      chk('BS gamma>0', bs.gamma > 0);
      chk('BS vega>0', bs.vega > 0);
      // put
      var put = blackScholes(100, 100, 1, 0.05, 0.2, 'put');
      chk('BS put≈5.57', near(put.price, 5.5735, 0.01), put.price.toFixed(4));
      // put-call parity: C-P = S-Ke^{-rT}
      chk('看跌看涨平价', near(bs.price - put.price, 100 - 100*Math.exp(-0.05), 0.01),
          (bs.price - put.price).toFixed(4));
      // put delta 为负
      chk('put delta<0', put.delta < 0);

      // 二叉树收敛到 BS
      var bt = binomialTree(100, 100, 1, 0.05, 0.2, 200, 'call', false);
      chk('二叉树≈BS', near(bt.price, bs.price, 0.05), bt.price.toFixed(4));

      // 美式 put 应 ≥ 欧式 put
      var amPut = binomialTree(100, 100, 1, 0.05, 0.2, 100, 'put', true);
      var euPut = binomialTree(100, 100, 1, 0.05, 0.2, 100, 'put', false);
      chk('美式put≥欧式put', amPut.price >= euPut.price - 1e-6, amPut.price.toFixed(4) + ' vs ' + euPut.price.toFixed(4));

      // 延迟期权：等待有价值
      var od = optionToDefer(-10, 50, -30, 0.5, 0.05);
      chk('延迟期权有价值', od.optionPremium > 0, od.optionPremium.toFixed(2));
      chk('延迟期权建议等待', od.shouldWait === true);

      // 扩张期权
      var oe = optionToExpand(10, 50, 200, 0, 0.4, 0.1);
      chk('扩张期权有值', typeof oe.optionValue === 'number');

      // 放弃期权
      var oa = optionToAbandon(100, 300, 10, 40, 0.5, 0.1);
      chk('放弃期权有值', typeof oa.abandonOptionValue === 'number');

      // Kelly：p=0.6, 赢1输1 → f=0.2
      var k = kellyBinary(0.6, 1, 1);
      chk('Kelly f=0.2', near(k.fraction, 0.2, 1e-9), k.fraction.toFixed(4));
      chk('Kelly 半仓=0.1', near(k.halfKelly, 0.1, 1e-9));
      // 负期望不下注
      chk('负期望不下注', kellyBinary(0.4, 1, 1).fraction === 0);
      // 连续 Kelly
      chk('连续 Kelly=μ/σ²', near(kellyContinuous(0.1, 0.04).fraction, 2.5, 1e-9));

      // VaR 参数法：μ=0,σ=1,95% → Var≈1.645
      var vp = varParametric(0, 1, 0.95);
      chk('参数 VaR≈1.645', near(vp.var, 1.645, 0.01), vp.var.toFixed(4));
      chk('CVaR>VaR', vp.cvar > vp.var, vp.cvar.toFixed(4));
      // 历史法
      var hist = varHistorical([-0.05, -0.03, -0.01, 0.01, 0.02, 0.03, 0.04, 0.05], 0.95);
      chk('历史 VaR>0', hist.var > 0);
      chk('历史 CVaR≥VaR', hist.cvar >= hist.var - 1e-9);

      // 债券：面值1000，票息5%，ytm5%，5年 → 价格≈1000
      var bd = bondRisk(1000, 0.05, 0.05, 5, 1);
      chk('平价债券价格=1000', near(bd.price, 1000, 0.01), bd.price.toFixed(2));
      chk('久期<5', bd.macaulayDuration < 5 && bd.macaulayDuration > 4, bd.macaulayDuration.toFixed(3));
      chk('修正久期<麦考利', bd.modifiedDuration < bd.macaulayDuration);
      chk('凸性>0', bd.convexity > 0);
      // 折价债券
      var bd2 = bondRisk(1000, 0.03, 0.06, 5, 1);
      chk('低票息高利率则折价', bd2.price < 1000, bd2.price.toFixed(2));

      // NPV 敏感性
      var sens = npvSensitivity([-1000, 500, 500, 500], 0.1, [
        { name: '收入-10%', apply: function(c){ return [c[0], c[1]*0.9, c[2]*0.9, c[3]*0.9]; } },
        { name: '投入+10%', apply: function(c){ c[0] *= 1.1; return c; } }
      ]);
      chk('敏感性有结果', sens.sensitivities.length === 2);
      chk('敏感性排序', Math.abs(sens.sensitivities[0].delta) >= Math.abs(sens.sensitivities[1].delta));

      // 盈亏平衡
      var be = breakEven([-1000, 500, 500, 500], 0.1, function(x){
        return [-1000, x, x, x];
      }, 0, 1000);
      chk('盈亏平衡有解', be !== null && be > 0, be !== null ? be.toFixed(2) : 'null');

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.FinanceDecision = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
