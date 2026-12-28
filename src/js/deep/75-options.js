/* ===== scripts/deep/75-options.js ===== */
/* ============================================================================
 * 75 · 期权与实物期权：「等一等」本身值多少钱
 * ----------------------------------------------------------------------------
 * 净现值说「现在就投」，但它忘了一件事：你可以等。
 * 等，意味着保留「情况变好再投、变坏就不投」的权利——这份权利有价值，
 * 而且不确定性越大越值钱。这就是实物期权，也是「为什么 NPV 总低估项目」。
 *
 * 本模块实现：
 *   Black-Scholes 定价与 Greeks、隐含波动率
 *   二叉树 CRR：欧式/美式、含股息、收敛性
 *   障碍期权（敲出）、亚式期权（蒙特卡洛）
 *   看跌看涨平价、期权组合损益
 *   实物期权：延迟、扩张、放弃、切换
 *   决策树回溯（EMV）与信息价值
 *   Delta 对冲与对冲误差
 *   可转债的简单定价
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function sq(x){ return x * x; }

  function normalCdf(x){
    var t = 1 / (1 + 0.2316419 * Math.abs(x));
    var d = 0.3989423 * Math.exp(-x * x / 2);
    var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return x > 0 ? 1 - p : p;
  }
  function normalPdf(x){ return Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI); }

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
   * 1. Black-Scholes
   * ------------------------------------------------------------------------ */

  /**
   * 看涨：C = S e^{-qT} N(d1) − K e^{-rT} N(d2)
   * 看跌用平价：P = C − S e^{-qT} + K e^{-rT}
   * 这条公式的全部威力在于：它只依赖波动率，不依赖预期收益率。
   */
  function bsPrice(type, S, K, T, r, sigma, q){
    q = q || 0;
    if (T <= 0) return type === 'call' ? Math.max(S - K, 0) : Math.max(K - S, 0);
    if (sigma <= 0) return type === 'call' ? Math.max(S * Math.exp(-q * T) - K * Math.exp(-r * T), 0)
                                           : Math.max(K * Math.exp(-r * T) - S * Math.exp(-q * T), 0);
    var sqrtT = Math.sqrt(T);
    var d1 = (Math.log(S / K) + (r - q + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
    var d2 = d1 - sigma * sqrtT;
    if (type === 'call'){
      return S * Math.exp(-q * T) * normalCdf(d1) - K * Math.exp(-r * T) * normalCdf(d2);
    }
    return K * Math.exp(-r * T) * normalCdf(-d2) - S * Math.exp(-q * T) * normalCdf(-d1);
  }

  /** Greeks：Delta、Gamma、Vega、Theta、Rho。 */
  function bsGreeks(type, S, K, T, r, sigma, q){
    q = q || 0;
    var sqrtT = Math.sqrt(T);
    var d1 = (Math.log(S / K) + (r - q + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
    var d2 = d1 - sigma * sqrtT;
    var pdf1 = normalPdf(d1);
    var delta = type === 'call'
      ? Math.exp(-q * T) * normalCdf(d1)
      : Math.exp(-q * T) * (normalCdf(d1) - 1);
    var gamma = Math.exp(-q * T) * pdf1 / (S * sigma * sqrtT);
    var vega = S * Math.exp(-q * T) * pdf1 * sqrtT / 100;
    var theta;
    if (type === 'call'){
      theta = (-S * Math.exp(-q * T) * pdf1 * sigma / (2 * sqrtT)
               - r * K * Math.exp(-r * T) * normalCdf(d2)
               + q * S * Math.exp(-q * T) * normalCdf(d1)) / 365;
    } else {
      theta = (-S * Math.exp(-q * T) * pdf1 * sigma / (2 * sqrtT)
               + r * K * Math.exp(-r * T) * normalCdf(-d2)
               - q * S * Math.exp(-q * T) * normalCdf(-d1)) / 365;
    }
    var rho = type === 'call'
      ? K * T * Math.exp(-r * T) * normalCdf(d2) / 100
      : -K * T * Math.exp(-r * T) * normalCdf(-d2) / 100;
    return { delta: delta, gamma: gamma, vega: vega, theta: theta, rho: rho, d1: d1, d2: d2 };
  }

  /** 隐含波动率：二分法（比牛顿稳，不会因为 vega 太小而飞出去）。 */
  function impliedVol(type, price, S, K, T, r, q){
    var lo = 1e-4, hi = 5, i;
    for (i = 0; i < 200; i++){
      var mid = (lo + hi) / 2;
      var p = bsPrice(type, S, K, T, r, mid, q);
      if (p > price) hi = mid; else lo = mid;
    }
    return (lo + hi) / 2;
  }

  /** 看跌看涨平价：C − P = S e^{-qT} − K e^{-rT}。它是套利的第一道检查。 */
  function putCallParity(type, S, K, T, r, sigma, q){
    var c = bsPrice('call', S, K, T, r, sigma, q);
    var p = bsPrice('put', S, K, T, r, sigma, q);
    var lhs = c - p;
    var rhs = S * Math.exp(-(q || 0) * T) - K * Math.exp(-r * T);
    return { call: c, put: p, lhs: lhs, rhs: rhs, gap: lhs - rhs, ok: Math.abs(lhs - rhs) < 1e-8 };
  }

  /* --------------------------------------------------------------------------
   * 2. 二叉树
   * ------------------------------------------------------------------------ */

  /**
   * CRR：u = e^{σ√Δt}，d = 1/u，p = (e^{(r-q)Δt} - d)/(u - d)。
   * 步数越多越接近 Black-Scholes；美式期权则在每个节点多一步「提前行权」比较。
   */
  function binomial(type, S, K, T, r, sigma, steps, opts){
    opts = opts || {};
    var q = opts.q || 0, american = !!opts.american;
    var barrier = opts.barrier;
    var dt = T / steps;
    var u = Math.exp(sigma * Math.sqrt(dt));
    var d = 1 / u;
    var p = (Math.exp((r - q) * dt) - d) / (u - d);
    var disc = Math.exp(-r * dt);
    var i, j;
    var values = [];
    for (j = 0; j <= steps; j++){
      var ST = S * Math.pow(u, j) * Math.pow(d, steps - j);
      if (barrier && opts.barrierType === 'down-and-out' && ST <= barrier) values.push(0);
      else if (barrier && opts.barrierType === 'up-and-out' && ST >= barrier) values.push(0);
      else values.push(type === 'call' ? Math.max(ST - K, 0) : Math.max(K - ST, 0));
    }
    for (i = steps - 1; i >= 0; i--){
      var next = [];
      for (j = 0; j <= i; j++){
        var cont = disc * (p * values[j + 1] + (1 - p) * values[j]);
        var St = S * Math.pow(u, j) * Math.pow(d, i - j);
        if (barrier && opts.barrierType === 'down-and-out' && St <= barrier) cont = 0;
        if (barrier && opts.barrierType === 'up-and-out' && St >= barrier) cont = 0;
        if (american){
          var intrinsic = type === 'call' ? Math.max(St - K, 0) : Math.max(K - St, 0);
          cont = Math.max(cont, intrinsic);
        }
        next.push(cont);
      }
      values = next;
    }
    return { price: values[0], u: u, d: d, p: p, steps: steps };
  }

  /* --------------------------------------------------------------------------
   * 3. 亚式期权
   * ------------------------------------------------------------------------ */

  /**
   * 亚式期权：结算看「平均价」，所以波动被摊平，价格比欧式便宜。
   * 没有闭式解，蒙特卡洛是标准做法。
   */
  function asianOption(type, S, K, T, r, sigma, steps, trials){
    steps = steps || 50; trials = trials || 4000;
    var dt = T / steps;
    var s = 987654321;
    function rnd(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }
    function gauss(){ return Math.sqrt(-2 * Math.log(Math.max(rnd(), 1e-12))) * Math.cos(2 * Math.PI * rnd()); }
    var total = 0, i, j;
    for (i = 0; i < trials; i++){
      var price = S, acc = 0;
      for (j = 0; j < steps; j++){
        price *= Math.exp((r - 0.5 * sigma * sigma) * dt + sigma * Math.sqrt(dt) * gauss());
        acc += price;
      }
      var avg = acc / steps;
      total += type === 'call' ? Math.max(avg - K, 0) : Math.max(K - avg, 0);
    }
    return { price: Math.exp(-r * T) * total / trials, steps: steps, trials: trials };
  }

  /* --------------------------------------------------------------------------
   * 4. 实物期权
   * ------------------------------------------------------------------------ */

  /**
   * 延迟期权：现在投能拿 NPV，等一年则保留「情况好再投」的权利。
   * 等待的价值 = 期权价值 − 立即投资的 NPV。
   * 波动率越高、时间越长，等待越值钱——这就是「不确定性创造价值」。
   */
  function delayOption(npv, investCost, sigma, r, years, steps){
    steps = steps || 60;
    // 把项目价值当作标的资产，投资成本当作行权价
    var V0 = npv + investCost;   // 项目当前总价值
    var call = binomial('call', V0, investCost, years, r, sigma, steps, { american: true });
    return {
      npvNow: npv, optionValue: call.price,
      waitingPremium: call.price - Math.max(npv, 0),
      shouldWait: call.price > Math.max(npv, 0) + 1e-9,
      note: 'NPV 为负不代表该放弃：如果波动足够大，「等」本身就有正价值'
    };
  }

  /**
   * 扩张期权：先小规模进入，验证后再追加投资。
   * 它把「一次性大赌」拆成「两步小赌」，代价是首期的单位成本更高。
   */
  function expandOption(V0, stage1, stage2, sigma, r, T1, T2, steps){
    steps = steps || 50;
    // 第一阶段价值 = 现在投 stage1 获得的现金流 + 二期扩张的权利
    var growth = binomial('call', V0, stage2, T2, r, sigma, steps, { american: true });
    return {
      stage1Value: V0 * 0.6 - stage1 + growth.price * 0.8,
      expansionOption: growth.price,
      recommend: growth.price > stage1 * 0.5
    };
  }

  /** 放弃期权：情况坏到一定程度就止损，等于给项目装了一个「看跌期权」。 */
  function abandonOption(V0, salvage, sigma, r, T, steps){
    steps = steps || 50;
    var put = binomial('put', V0, salvage, T, r, sigma, steps, { american: true });
    return {
      abandonmentValue: put.price,
      floor: salvage,
      note: '有了退出权，最坏结果被截断在残值——这会让原本不敢投的项目变得可投'
    };
  }

  /**
   * 切换期权：可以在两种模式间来回切（如峰谷电、煤改气）。
   * 它的价值来自「价差 × 切换频率」，用两状态价差的期权近似。
   */
  function switchOption(priceA, priceB, switchCost, sigma, r, T, steps){
    steps = steps || 40;
    var spread = Math.abs(priceA - priceB);
    var opt = binomial('call', spread, switchCost, T, r, sigma, steps, { american: true });
    return { spread: spread, switchValue: opt.price, worthSwitching: opt.price > switchCost * 0.5 };
  }

  /* --------------------------------------------------------------------------
   * 5. 决策树
   * ------------------------------------------------------------------------ */

  /**
   * 决策树回溯：从叶节点往回算期望值，决策节点取最大值。
   * 它把「先做这个、看结果再决定」的灵活性显式写进模型。
   */
  function evaluateTree(node){
    if (node.type === 'leaf') return node.value;
    if (node.type === 'chance'){
      var ev = 0;
      for (var i = 0; i < node.branches.length; i++){
        ev += node.branches[i].prob * evaluateTree(node.branches[i].node);
      }
      return ev;
    }
    if (node.type === 'decision'){
      var best = -Infinity;
      for (var j = 0; j < node.branches.length; j++){
        best = Math.max(best, evaluateTree(node.branches[j].node) - (node.branches[j].cost || 0));
      }
      return best;
    }
    return 0;
  }

  /** 带路径记录的版本：返回最优路径与每个决策点的选择。 */
  function evaluateTreeDetailed(node, path){
    path = path || [];
    if (node.type === 'leaf') return { value: node.value, path: path.concat([node.name || '结果']) };
    if (node.type === 'chance'){
      var ev = 0, bestSub = null;
      for (var i = 0; i < node.branches.length; i++){
        var sub = evaluateTreeDetailed(node.branches[i].node, path.concat([node.branches[i].name || ('分支' + i)]));
        ev += node.branches[i].prob * sub.value;
      }
      return { value: ev, path: path };
    }
    var bestVal = -Infinity, bestPath = path;
    for (var j = 0; j < node.branches.length; j++){
      var s2 = evaluateTreeDetailed(node.branches[j].node, path.concat([node.branches[j].name || ('方案' + j)]));
      var v = s2.value - (node.branches[j].cost || 0);
      if (v > bestVal){ bestVal = v; bestPath = s2.path; }
    }
    return { value: bestVal, path: bestPath };
  }

  /** 信息的价值：完全信息下 EMV 的提升 = EVPI。 */
  function evpi(decisionNode){
    var withInfo = 0, i;
    // 完全信息：每个自然状态都选最好的方案
    var states = decisionNode.states || [];
    for (i = 0; i < states.length; i++){
      var best = -Infinity;
      for (var j = 0; j < decisionNode.acts.length; j++){
        best = Math.max(best, decisionNode.acts[j].payoffs[i]);
      }
      withInfo += states[i].prob * best;
    }
    var without = evaluateTree(decisionNode.asTree);
    return { evpi: withInfo - without, withPerfectInfo: withInfo, withoutInfo: without };
  }

  /* --------------------------------------------------------------------------
   * 6. 对冲
   * ------------------------------------------------------------------------ */

  /**
   * Delta 对冲：持有 1 份期权，用 Δ 份标的对冲。
   * 离散调仓会留下「对冲误差」，误差大小与 Γ 和调仓频率有关。
   */
  function deltaHedge(S0, K, T, r, sigma, steps, rebalance){
    rebalance = rebalance || 5;
    var dt = T / steps;
    var s = 24680;
    function rnd(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }
    function gauss(){ return Math.sqrt(-2 * Math.log(Math.max(rnd(), 1e-12))) * Math.cos(2 * Math.PI * rnd()); }
    // 卖出 1 份看涨（收入 +C0），再买入 Δ 份标的对冲
    var S = S0, cash = bsPrice('call', S0, K, T, r, sigma), shares = bsGreeks('call', S0, K, T, r, sigma).delta;
    cash -= shares * S0;
    var errors = [];
    for (var i = 1; i <= steps; i++){
      S *= Math.exp((r - 0.5 * sigma * sigma) * dt + sigma * Math.sqrt(dt) * gauss());
      var tau = T - i * dt;
      var delta = tau > 0 ? bsGreeks('call', S, K, tau, r, sigma).delta : (S > K ? 1 : 0);
      if (i % rebalance === 0 || i === steps){
        var trade = delta - shares;
        cash -= trade * S;
        shares = delta;
      }
      var pv = cash + shares * S - (tau > 0 ? bsPrice('call', S, K, tau, r, sigma) : Math.max(S - K, 0));
      errors.push(pv);
    }
    return {
      finalPnL: errors[errors.length - 1],
      maxError: Math.max.apply(null, errors.map(Math.abs)),
      rmsError: Math.sqrt(mean(errors.map(sq)))
    };
  }

  /* --------------------------------------------------------------------------
   * 7. 可转债
   * ------------------------------------------------------------------------ */

  /**
   * 可转债 ≈ 纯债 + 转股期权。
   * 简单估计：价值 = max(债底, 转股价值) + 期权时间价值的一部分。
   */
  function convertibleBond(face, coupon, years, ytm, conversionPrice, stockPrice, sigma){
    var pvCoupons = 0, i;
    for (i = 1; i <= years; i++) pvCoupons += coupon * face / Math.pow(1 + ytm, i);
    var pvFace = face / Math.pow(1 + ytm, years);
    var bondFloor = pvCoupons + pvFace;
    var conversionValue = (face / conversionPrice) * stockPrice;
    var opt = binomial('call', stockPrice, conversionPrice, years, ytm, sigma, 40, { american: true });
    var optionPerBond = (face / conversionPrice) * opt.price;
    return {
      bondFloor: bondFloor, conversionValue: conversionValue,
      optionValue: optionPerBond,
      theoretical: Math.max(bondFloor, conversionValue + optionPerBond * 0.7),
      premiumOverFloor: bondFloor > 0 ? Math.max(conversionValue + optionPerBond * 0.7, 0) / bondFloor - 1 : 0
    };
  }

  /* --------------------------------------------------------------------------
   * 8. 叙事
   * ------------------------------------------------------------------------ */

  function narrateOption(price, greeks, S){
    var out = [];
    out.push('理论价 ' + price.toFixed(3) + '，Delta ' + greeks.delta.toFixed(3) + '，Gamma ' + greeks.gamma.toFixed(4) + '。');
    out.push('Delta 是「方向暴露」，Gamma 是「Delta 变化的速度」——后者才是临近到期时最危险的东西。');
    out.push('Vega ' + greeks.vega.toFixed(3) + '：波动率每涨 1 个点，价格变动这么多。买期权本质上是在买波动率。');
    return out;
  }

  function narrateDelay(d){
    var out = [];
    out.push('立即投资 NPV = ' + d.npvNow.toFixed(2) + '，等待的权利价值 = ' + d.optionValue.toFixed(2) + '。');
    out.push('等待溢价 ' + d.waitingPremium.toFixed(2) + '。');
    if (d.shouldWait) out.push('现在投是「放弃了等待的权利」，这笔机会成本必须从 NPV 里扣掉。');
    else out.push('等待的价值不足以补偿错过的现金流，现在投是合理的。');
    return out;
  }

  function narrateBinom(b, bs){
    var out = [];
    out.push('二叉树价 ' + b.price.toFixed(4) + '，Black-Scholes ' + bs.toFixed(4) + '，差 ' + Math.abs(b.price - bs).toFixed(4) + '。');
    out.push('步数越多，两者越接近——这不是巧合，是中心极限定理在树上的体现。');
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

    // --- BS 基准 ---
    var c = bsPrice('call', 100, 100, 1, 0, 0.2);
    chk('ATM call ≈ 7.9656', Math.abs(c - 7.9656) < 1e-3, c.toFixed(4));
    var p = bsPrice('put', 100, 100, 1, 0, 0.2);
    chk('平价下 call=put', Math.abs(c - p) < 1e-9, (c - p).toExponential(2));
    var parity = putCallParity('call', 100, 100, 1, 0.05, 0.25);
    chk('平价关系成立', parity.ok === true, parity.gap.toExponential(2));
    chk('call 随波动率上升', bsPrice('call', 100, 100, 1, 0, 0.4) > c, 'ok');
    chk('深度实值 call≈S-Ke^-rT', Math.abs(bsPrice('call', 200, 100, 1, 0, 0.2) - (200 - 100 * Math.exp(0))) < 0.01, bsPrice('call', 200, 100, 1, 0, 0.2));

    // --- Greeks ---
    var g = bsGreeks('call', 100, 100, 1, 0.05, 0.2);
    chk('Delta 在 (0,1)', g.delta > 0 && g.delta < 1, g.delta.toFixed(3));
    chk('Gamma>0', g.gamma > 0, g.gamma.toFixed(5));
    chk('Vega>0', g.vega > 0, g.vega.toFixed(3));
    chk('Theta<0（多头衰减）', g.theta < 0, g.theta.toFixed(3));
    chk('看跌 Delta<0', bsGreeks('put', 100, 100, 1, 0.05, 0.2).delta < 0, 'ok');

    // --- 隐含波动率往返 ---
    var iv = impliedVol('call', c, 100, 100, 1, 0, 0);
    chk('隐含波动率回收 0.2', Math.abs(iv - 0.2) < 1e-4, iv.toFixed(6));

    // --- 二叉树收敛 ---
    var b10 = binomial('call', 100, 100, 1, 0.05, 0.2, 10);
    var b200 = binomial('call', 100, 100, 1, 0.05, 0.2, 200);
    var bs = bsPrice('call', 100, 100, 1, 0.05, 0.2);
    chk('二叉树 200 步接近 BS', Math.abs(b200.price - bs) < 0.05, b200.price.toFixed(4) + ' vs ' + bs.toFixed(4));
    chk('步数增加更接近', Math.abs(b200.price - bs) <= Math.abs(b10.price - bs) + 1e-9, 'ok');

    // --- 美式 vs 欧式 ---
    var euPut = binomial('put', 100, 110, 1, 0.05, 0.2, 100, { american: false });
    var amPut = binomial('put', 100, 110, 1, 0.05, 0.2, 100, { american: true });
    chk('美式看跌 ≥ 欧式看跌', amPut.price >= euPut.price - 1e-9, amPut.price.toFixed(4) + ' vs ' + euPut.price.toFixed(4));
    chk('美式看跌>内在价值', amPut.price > 10, amPut.price.toFixed(3));

    // --- 障碍期权 ---
    var ko = binomial('call', 100, 100, 1, 0.05, 0.2, 120, { barrier: 80, barrierType: 'down-and-out' });
    chk('敲出期权比普通便宜', ko.price < bs, ko.price.toFixed(3));

    // --- 亚式 ---
    var asian = asianOption('call', 100, 100, 1, 0.05, 0.2, 50, 3000);
    chk('亚式 call < 欧式 call', asian.price < bs, asian.price.toFixed(3));
    chk('亚式价格为正', asian.price > 0, asian.price.toFixed(3));

    // --- 延迟期权 ---
    var dly = delayOption(10, 100, 0.3, 0.05, 1, 50);
    chk('延迟期权有价值', dly.optionValue > 0, dly.optionValue.toFixed(3));
    chk('等待溢价≥0', dly.waitingPremium >= -1e-9, dly.waitingPremium.toFixed(3));
    var dly2 = delayOption(-5, 100, 0.5, 0.05, 2, 50);
    chk('NPV 为负仍可能有期权价值', dly2.optionValue > 0, dly2.optionValue.toFixed(3));

    // --- 扩张/放弃 ---
    var exp = expandOption(100, 20, 80, 0.3, 0.05, 1, 2, 40);
    chk('扩张期权有价值', exp.expansionOption > 0, exp.expansionOption.toFixed(2));
    var ab = abandonOption(100, 70, 0.3, 0.05, 1, 40);
    chk('放弃期权有价值', ab.abandonmentValue > 0, ab.abandonmentValue.toFixed(2));
    var sw = switchOption(50, 40, 2, 0.3, 0.05, 1, 30);
    chk('切换期权有价值', sw.switchValue > 0, sw.switchValue.toFixed(2));

    // --- 决策树 ---
    var tree = {
      type: 'decision',
      branches: [
        { name: '大厂', cost: 100, node: { type: 'chance', branches: [
          { prob: 0.6, node: { type: 'leaf', value: 300 } },
          { prob: 0.4, node: { type: 'leaf', value: 50 } }
        ] } },
        { name: '小厂', cost: 30, node: { type: 'chance', branches: [
          { prob: 0.6, node: { type: 'leaf', value: 100 } },
          { prob: 0.4, node: { type: 'leaf', value: 20 } }
        ] } }
      ]
    };
    var evTree = evaluateTree(tree);
    chk('决策树 EMV=100', Math.abs(evTree - 100) < 1e-9, evTree);
    var det = evaluateTreeDetailed(tree);
    chk('最优路径为大厂', det.path.indexOf('大厂') >= 0, det.path.join('/'));

    // --- 对冲 ---
    var hedge = deltaHedge(100, 100, 1, 0.05, 0.2, 250, 5);
    chk('对冲误差有限', Math.abs(hedge.finalPnL) < 2, hedge.finalPnL.toFixed(3));
    chk('RMS 误差有定义', hedge.rmsError >= 0, hedge.rmsError.toFixed(4));

    // --- 可转债 ---
    var cb = convertibleBond(100, 0.02, 5, 0.05, 20, 25, 0.3);
    chk('可转债 债底>0', cb.bondFloor > 0, cb.bondFloor.toFixed(1));
    chk('可转债 转股价值>0', cb.conversionValue > 0, cb.conversionValue.toFixed(1));
    chk('可转债 理论价≥债底', cb.theoretical >= cb.bondFloor - 1e-9, cb.theoretical.toFixed(1));

    // --- 叙事 ---
    chk('期权叙事非空', narrateOption(c, g, 100).length >= 2, 'ok');
    chk('延迟叙事非空', narrateDelay(dly).length >= 2, 'ok');
    chk('二叉树叙事非空', narrateBinom(b200, bs).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    bsPrice: bsPrice, bsGreeks: bsGreeks, impliedVol: impliedVol, putCallParity: putCallParity,
    binomial: binomial, asianOption: asianOption,
    delayOption: delayOption, expandOption: expandOption, abandonOption: abandonOption, switchOption: switchOption,
    evaluateTree: evaluateTree, evaluateTreeDetailed: evaluateTreeDetailed, evpi: evpi,
    deltaHedge: deltaHedge, convertibleBond: convertibleBond,
    narrateOption: narrateOption, narrateDelay: narrateDelay, narrateBinom: narrateBinom,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Options = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
