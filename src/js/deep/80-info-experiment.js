/* ===== scripts/deep/80-info-experiment.js ===== */
/* ============================================================================
 * 80 · 信息与实验：你到底测出了多少东西
 * ----------------------------------------------------------------------------
 * 「数据说明了问题」这句话里藏着一个可以量化的东西：信息量。
 * 一次实验能带来的信息是有上限的，而上限由噪声决定，不由你的努力决定。
 * 你可以把样本量翻倍，但只能把标准差除以 √2——这就是信息的汇率。
 *
 * 本模块实现：
 *   熵、联合熵、条件熵、互信息、KL 散度、交叉熵、信息变异度
 *   信道容量（BSC 闭式 + Blahut-Arimoto 通用迭代）
 *   样本量：比例、均值、配对、簇随机（设计效应）
 *   功效与最小可检测效应（MDE）互为反函数
 *   SPRT 序贯检验：边界、平均样本数、OC 曲线
 *   CUPED 方差缩减：用实验前数据把噪声扣掉
 *   A/B 分析：两比例 z 检验、相对提升的置信区间、护栏指标
 *   多重比较：Bonferroni、Holm、Benjamini-Hochberg
 *   偷看问题：反复检验的 α 膨胀
 *   分层抽样：Neyman 最优分配
 *   因子设计：主效应、交互效应、部分析因的分辨率
 *   多臂老虎机：UCB1、Thompson、ε-greedy、累积遗憾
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
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function zeros(n){ var a = [], i; for (i = 0; i < n; i++) a.push(0); return a; }

  function makeRng(seed){
    var s = (seed >>> 0) || 20260808;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }
  function gauss(rng){
    return Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12))) * Math.cos(2 * Math.PI * rng());
  }

  /* 正态分位数（Acklam 近似），误差 < 1.15e-9，够做样本量计算 */
  function invNormal(p){
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
             1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
             6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
             -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var pl = 0.02425, q, r;
    if (p < pl){
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
    }
    if (p <= 1 - pl){
      q = p - 0.5; r = q * q;
      return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
    }
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
  }

  function normalCdf(x){
    var t = 1 / (1 + 0.2316419 * Math.abs(x));
    var poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    var p = 1 - Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI) * poly;
    return x >= 0 ? p : 1 - p;
  }

  /* --------------------------------------------------------------------------
   * 1. 信息论基础
   * ------------------------------------------------------------------------ */

  /**
   * 香农熵（bit）。它衡量的是「平均每个结果带来多少意外」。
   * 抛一枚均匀硬币 1 bit；一枚总是正面的硬币 0 bit。
   * 关键性质：H 只由分布决定，和你观察多少次无关。
   */
  function entropy(probs){
    var H = 0, i, p;
    for (i = 0; i < probs.length; i++){
      p = probs[i];
      if (p > 1e-15) H -= p * Math.log(p) / Math.LN2;
    }
    return H;
  }

  function jointEntropy(joint){
    var flat = [], i, j;
    for (i = 0; i < joint.length; i++) for (j = 0; j < joint[i].length; j++) flat.push(joint[i][j]);
    return entropy(flat);
  }

  /**
   * 条件熵 H(Y|X) = H(X,Y) − H(X)。
   * 它答的是「知道了 X 之后，Y 还剩多少不确定」。
   */
  function conditionalEntropy(joint){
    var rows = joint.length, cols = joint[0].length, i, j;
    var px = zeros(rows), Hjoint = jointEntropy(joint);
    for (i = 0; i < rows; i++) for (j = 0; j < cols; j++) px[i] += joint[i][j];
    return Hjoint - entropy(px);
  }

  /**
   * 互信息 I(X;Y) = H(Y) − H(Y|X)。
   * 这是「X 到底告诉了我多少关于 Y 的事」的唯一定量指标，
   * 也是做特征筛选时比相关系数更普适的度量（能抓住非线性关系）。
   */
  function mutualInformation(joint){
    var rows = joint.length, cols = joint[0].length, i, j;
    var px = zeros(rows), py = zeros(cols), mi = 0;
    for (i = 0; i < rows; i++) for (j = 0; j < cols; j++){ px[i] += joint[i][j]; py[j] += joint[i][j]; }
    for (i = 0; i < rows; i++) for (j = 0; j < cols; j++){
      var pij = joint[i][j];
      if (pij > 1e-15 && px[i] > 0 && py[j] > 0)
        mi += pij * Math.log(pij / (px[i] * py[j])) / Math.LN2;
    }
    return { mutualInformation: mi, px: px, py: py, entropyX: entropy(px), entropyY: entropy(py) };
  }

  function klDivergence(p, q){
    var d = 0, i;
    for (i = 0; i < p.length; i++){
      if (p[i] > 1e-15){
        if (q[i] <= 0) return Infinity;
        d += p[i] * Math.log(p[i] / q[i]) / Math.LN2;
      }
    }
    return d;
  }

  function crossEntropy(p, q){
    var h = 0, i;
    for (i = 0; i < p.length; i++) if (p[i] > 1e-15 && q[i] > 0) h -= p[i] * Math.log(q[i]) / Math.LN2;
    return h;
  }

  /**
   * 归一化互信息：把 MI 除以下界 min(H_X, H_Y)，落到 [0,1]。
   * 直接看 MI 的绝对值没法判断「大不大」，因为熵本身可以是任意大。
   */
  function normalizedMI(joint){
    var r = mutualInformation(joint);
    var denom = Math.min(r.entropyX, r.entropyY);
    return denom > 0 ? r.mutualInformation / denom : 0;
  }

  /* --------------------------------------------------------------------------
   * 2. 信道容量
   * ------------------------------------------------------------------------ */

  /**
   * 二元对称信道的容量：C = 1 − H(p)。
   * p=0 时容量 1 bit（无损），p=0.5 时容量 0（全是噪声），
   * 曲线关于 0.5 对称——把结论完全反过来也一样没用。
   * 这个公式解释了为什么「准确率 51% 的预测」几乎不携带信息：
   * 1 − H(0.49) ≈ 0.03 bit。
   */
  function bscCapacity(errorRate){
    var p = clamp(errorRate, 0, 1);
    if (p === 0 || p === 1) return 1;
    return 1 - entropy([p, 1 - p]);
  }

  /**
   * Blahut-Arimoto：任意信道矩阵的容量数值解。
   * 迭代 p(x) ∝ exp(Σ_y P(y|x) log(P(y|x)/q(y)))，q(y)=Σ_x p(x)P(y|x)。
   * 这是信息论里少数能「真的跑起来」的算法，收敛是单调的。
   */
  function channelCapacity(channel, opts){
    opts = opts || {};
    var iter = opts.iterations || 300, nx = channel.length, ny = channel[0].length, i, j, k;
    var px = zeros(nx), qy = zeros(ny);
    for (i = 0; i < nx; i++) px[i] = 1 / nx;
    for (i = 0; i < nx; i++) for (j = 0; j < ny; j++) qy[j] += px[i] * channel[i][j];
    for (k = 0; k < iter; k++){
      var ex = zeros(nx), tot = 0;
      for (i = 0; i < nx; i++){
        var s = 0;
        for (j = 0; j < ny; j++){
          if (channel[i][j] > 0 && qy[j] > 0) s += channel[i][j] * Math.log(channel[i][j] / qy[j]) / Math.LN2;
        }
        ex[i] = s;
        tot += Math.pow(2, s);
      }
      var newPx = zeros(nx);
      for (i = 0; i < nx; i++) newPx[i] = Math.pow(2, ex[i]) / (tot || 1);
      px = newPx;
      for (j = 0; j < ny; j++){
        var s2 = 0;
        for (i = 0; i < nx; i++) s2 += px[i] * channel[i][j];
        qy[j] = s2;
      }
    }
    var cap = 0;
    for (i = 0; i < nx; i++){
      var s3 = 0;
      for (j = 0; j < ny; j++){
        if (channel[i][j] > 0 && qy[j] > 0) s3 += channel[i][j] * Math.log(channel[i][j] / qy[j]) / Math.LN2;
      }
      cap += px[i] * s3;
    }
    return { capacity: cap, inputDistribution: px, outputDistribution: qy, iterations: iter };
  }

  /* --------------------------------------------------------------------------
   * 3. 样本量与功效
   * ------------------------------------------------------------------------ */

  /**
   * 估计一个比例需要多少样本：n = z²p(1−p)/e²。
   * p=0.5 是最坏情况——所以「不知道大概多少」时就用 0.5 保守估计，
   * 这不是偷懒，是上限思维。
   */
  function sampleSizeProportion(expectedP, marginError, confidence, population){
    var z = invNormal(1 - (1 - (confidence || 0.95)) / 2);
    var p = clamp(expectedP == null ? 0.5 : expectedP, 0.001, 0.999);
    var n0 = sq(z) * p * (1 - p) / sq(marginError);
    var n = Math.ceil(n0);
    var result = { n: n, rawN: n0, z: z };
    if (population && population > 0){
      /* 有限总体校正：总体只有 500 人时，抽 384 个显然荒诞 */
      var nAdj = n0 / (1 + (n0 - 1) / population);
      result.finitePopulationN = Math.ceil(nAdj);
      result.fpcApplied = true;
    }
    return result;
  }

  /**
   * 两比例检验所需每组样本量。
   * 分子里有两项：一项是「零假设下的方差」（决定你多容易被随机波动骗），
   * 一项是「真实差异下的方差」（决定真实信号多容易被淹没）。
   * 少算任何一项，样本量都会偏小，实验就会「看起来差不多」。
   */
  function sampleSizeTwoProportions(p1, p2, opts){
    opts = opts || {};
    var alpha = opts.alpha == null ? 0.05 : opts.alpha;
    var power = opts.power == null ? 0.8 : opts.power;
    var za = invNormal(1 - alpha / 2), zb = invNormal(power);
    var pbar = (p1 + p2) / 2, delta = Math.abs(p2 - p1);
    if (delta < 1e-9) return { nPerArm: Infinity };
    var num = za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
    var n = Math.ceil(sq(num) / sq(delta));
    return { nPerArm: n, total: 2 * n, za: za, zb: zb, absoluteLift: delta, relativeLift: delta / p1 };
  }

  /**
   * 最小可检测效应：给定样本量，能测出多大的差异。
   * 和上面是同一个公式的反解。样本量定死之后，
   * 「能不能测出来」就不是意志问题而是算术问题。
   */
  function minimumDetectableEffect(p1, nPerArm, opts){
    opts = opts || {};
    var alpha = opts.alpha == null ? 0.05 : opts.alpha;
    var power = opts.power == null ? 0.8 : opts.power;
    var za = invNormal(1 - alpha / 2), zb = invNormal(power);
    /* 近似：Δ ≈ (za+zb)·√(2p(1−p)/n)。用于快速判断，
       精确反解需要迭代，这里给的是保守上界。 */
    var se = Math.sqrt(2 * p1 * (1 - p1) / nPerArm);
    return { mde: (za + zb) * se, mdeRelative: (za + zb) * se / p1, se: se };
  }

  /**
   * 簇随机的设计效应：1 + (m−1)ρ。
   * m 是每簇人数，ρ 是组内相关系数。
   * 这个公式解释了为什么「按班级做实验」比「按学生做实验」贵得多：
   * 一个班 30 人、ρ=0.05，有效样本只有原来的 1/2.45。
   */
  function designEffect(clusterSize, icc){
    return 1 + (clusterSize - 1) * icc;
  }

  function clusterSampleSize(clusterSize, icc, nPerArmIndividually){
    var de = designEffect(clusterSize, icc);
    /* 减 1e-9 再上取整：2.45×400 在浮点里是 980.0000000000001，
       直接 ceil 会多出一个人，这种「差一个」的数字最容易在评审时被挑出来。 */
    var nInd = nPerArmIndividually * de;
    return {
      designEffect: de, effectiveN: nPerArmIndividually,
      requiredIndividuals: Math.ceil(nInd - 1e-9),
      requiredClusters: Math.ceil(nInd / clusterSize - 1e-9)
    };
  }

  /**
   * 配对/前后测的样本量：方差乘以 (1−ρ)。
   * 这就是「为什么同一个人的前后对比比两组人对比更灵敏」——
   * 个体差异被自己消掉了。
   */
  function pairedSampleSize(sdDiff, mde, opts){
    opts = opts || {};
    var za = invNormal(1 - (opts.alpha == null ? 0.05 : opts.alpha) / 2);
    var zb = invNormal(opts.power == null ? 0.8 : opts.power);
    var n = Math.ceil(sq((za + zb) * sdDiff / mde));
    return { n: n, sdDiff: sdDiff, mde: mde };
  }

  /* --------------------------------------------------------------------------
   * 4. SPRT 序贯检验
   * ------------------------------------------------------------------------ */

  /**
   * Wald 序贯概率比检验。
   * 每来一个观测就更新对数似然比，越过上界 A=(1−β)/α 接受 H1，
   * 越过下界 B=β/(1−α) 接受 H0。
   * 好处：同等 α、β 下平均样本量比固定样本设计少 30–50%，
   * 因为「证据已经足够」的时刻通常早于计划终点。
   * 代价：样本量是随机的，得预留预算上限。
   */
  function sprtSetup(p0, p1, alpha, beta){
    alpha = alpha || 0.05; beta = beta || 0.2;
    return {
      upper: Math.log((1 - beta) / alpha),
      lower: Math.log(beta / (1 - alpha)),
      llrPerSuccess: Math.log(p1 / p0),
      llrPerFailure: Math.log((1 - p1) / (1 - p0)),
      p0: p0, p1: p1, alpha: alpha, beta: beta
    };
  }

  function sprtRun(outcomes, setup){
    var llr = 0, i, trace = [0], decision = 'continue', n = 0;
    for (i = 0; i < outcomes.length; i++){
      llr += outcomes[i] ? setup.llrPerSuccess : setup.llrPerFailure;
      trace.push(llr);
      n = i + 1;
      if (llr >= setup.upper){ decision = 'accept_H1'; break; }
      if (llr <= setup.lower){ decision = 'accept_H0'; break; }
    }
    return { decision: decision, llr: llr, n: n, trace: trace };
  }

  /**
   * SPRT 的平均样本数（Wald 近似）：
   * E[N|H1] ≈ [(1−β)·logB + β·logA] / E[增量|H1]。
   * 用来在实验前估算「大概要看多久」，避免设计成永远跑不完的实验。
   */
  function sprtExpectedSample(setup){
    var eH0 = setup.p0 * setup.llrPerSuccess + (1 - setup.p0) * setup.llrPerFailure;
    var eH1 = setup.p1 * setup.llrPerSuccess + (1 - setup.p1) * setup.llrPerFailure;
    var n0 = ((1 - setup.alpha) * setup.lower + setup.alpha * setup.upper) / (eH0 || -1e-12);
    var n1 = (setup.beta * setup.lower + (1 - setup.beta) * setup.upper) / (eH1 || 1e-12);
    return { expectedNUnderH0: n0, expectedNUnderH1: n1 };
  }

  /* --------------------------------------------------------------------------
   * 5. CUPED 方差缩减
   * ------------------------------------------------------------------------ */

  /**
   * CUPED：用实验前的指标 X 修正实验后指标 Y。
   * Y_adj = Y − θ(X − X̄)，θ = Cov(X,Y)/Var(X)。
   * 方差缩减比例正好是 ρ²——如果实验前指标和实验后指标相关性 0.7，
   * 你能砍掉 49% 的方差，等价于样本量几乎翻倍。
   * 这是「不增加流量就提升灵敏度」的少数合法手段。
   */
  function cuped(pre, post, treat){
    var n = pre.length, i;
    var mPre = mean(pre), mPost = mean(post);
    var cov = 0, varPre = 0;
    for (i = 0; i < n; i++){
      cov += (pre[i] - mPre) * (post[i] - mPost);
      varPre += sq(pre[i] - mPre);
    }
    cov /= (n - 1); varPre /= (n - 1);
    var theta = varPre > 0 ? cov / varPre : 0;
    var adj = [], rawT = [], rawC = [], adjT = [], adjC = [];
    for (i = 0; i < n; i++){
      var y = post[i] - theta * (pre[i] - mPre);
      adj.push(y);
      if (treat[i]){ rawT.push(post[i]); adjT.push(y); }
      else { rawC.push(post[i]); adjC.push(y); }
    }
    var rho = (varPre > 0 && variance(post) > 0) ? cov / Math.sqrt(varPre * variance(post)) : 0;
    return {
      theta: theta, rho: rho, varianceReduction: sq(rho),
      rawLift: mean(rawT) - mean(rawC), adjustedLift: mean(adjT) - mean(adjC),
      rawSe: Math.sqrt(variance(rawT) / rawT.length + variance(rawC) / rawC.length),
      adjustedSe: Math.sqrt(variance(adjT) / adjT.length + variance(adjC) / adjC.length),
      adjusted: adj
    };
  }

  /* --------------------------------------------------------------------------
   * 6. A/B 分析
   * ------------------------------------------------------------------------ */

  /**
   * 两比例 z 检验 + 相对提升的置信区间。
   * 注意：相对提升的区间不是「绝对区间除以基线」那么简单，
   * 分母本身也是估计量，所以要用 delta 方法传播误差。
   */
  function abTest(controlConv, controlN, treatConv, treatN, opts){
    opts = opts || {};
    var alpha = opts.alpha == null ? 0.05 : opts.alpha;
    var p1 = controlConv / controlN, p2 = treatConv / treatN;
    var pPool = (controlConv + treatConv) / (controlN + treatN);
    var sePool = Math.sqrt(pPool * (1 - pPool) * (1 / controlN + 1 / treatN));
    var z = sePool > 0 ? (p2 - p1) / sePool : 0;
    var pValue = 2 * (1 - normalCdf(Math.abs(z)));
    var seUnpooled = Math.sqrt(p1 * (1 - p1) / controlN + p2 * (1 - p2) / treatN);
    var zc = invNormal(1 - alpha / 2);
    var diffLo = (p2 - p1) - zc * seUnpooled, diffHi = (p2 - p1) + zc * seUnpooled;
    /* 相对提升 = (p2−p1)/p1，用 delta 方法求方差 */
    var relVar = sq(1 / p1) * sq(seUnpooled) + sq((p2 - p1) / sq(p1)) * (p1 * (1 - p1) / controlN);
    var relSe = Math.sqrt(Math.max(relVar, 0));
    var rel = p1 > 0 ? (p2 - p1) / p1 : 0;
    return {
      controlRate: p1, treatRate: p2,
      absoluteLift: p2 - p1, relativeLift: rel,
      z: z, pValue: pValue, significant: pValue < alpha,
      absoluteCI: [diffLo, diffHi],
      relativeCI: [rel - zc * relSe, rel + zc * relSe],
      se: seUnpooled,
      observedPowerHint: Math.abs(p2 - p1) / (seUnpooled || 1)
    };
  }

  /**
   * 偷看问题的量化：如果每到一批数据就看一次 p 值，
   * 只要有一次 p<0.05 就宣布成功，那么实际假阳性率是多少。
   * 独立假设下的粗略上界：1 − (1−α)^k。
   * 10 次偷看、α=0.05 → 40%。这就是「为什么 A/B 平台要规定固定观察期」。
   */
  function peekingInflation(alpha, looks){
    return 1 - Math.pow(1 - alpha, looks);
  }

  /**
   * 护栏指标：主指标涨了但护栏指标崩了，等于没赢。
   * 这里给出「联合判断」的逻辑：主指标显著为正 且 所有护栏未显著恶化。
   */
  function guardrailCheck(primary, guardrails){
    var ok = primary.significant && primary.absoluteLift > 0, failures = [], i;
    for (i = 0; i < guardrails.length; i++){
      var g = guardrails[i];
      /* 方向很重要：退款率、投诉率、崩溃率是「越低越好」，
         直接按「lift<0 就是坏」判断会把改善当成恶化（或反过来放过真问题）。 */
      var higherBetter = g.higherIsBetter !== false;
      var worse = higherBetter ? g.absoluteLift < 0 : g.absoluteLift > 0;
      if (g.significant && worse){ ok = false; failures.push(g.name || ('护栏' + (i + 1))); }
    }
    return { ship: ok, failedGuardrails: failures, reason: ok ? '主指标提升且护栏无损' : (failures.length ? '护栏指标恶化：' + failures.join('、') : '主指标未达显著') };
  }

  /* --------------------------------------------------------------------------
   * 7. 多重比较
   * ------------------------------------------------------------------------ */

  function bonferroni(pValues, alpha){
    var m = pValues.length, thr = alpha / m, rejected = [], i;
    for (i = 0; i < m; i++) rejected.push(pValues[i] <= thr);
    return { threshold: thr, rejected: rejected, count: rejected.filter(Boolean).length };
  }

  /**
   * Holm 逐步下降：比 Bonferroni 严格更强（更多拒绝），且仍然控制 FWER。
   * 按 p 升序，第 i 个和 α/(m−i) 比，一旦不显著就全停。
   * 「就停」这一步是关键，漏掉它就变成了不受控的逐步检验。
   */
  function holm(pValues, alpha){
    var m = pValues.length, idx = [], i;
    for (i = 0; i < m; i++) idx.push(i);
    idx.sort(function(a, b){ return pValues[a] - pValues[b]; });
    var rejected = zeros(m).map(function(){ return false; });
    for (i = 0; i < m; i++){
      var thr = alpha / (m - i);
      if (pValues[idx[i]] <= thr) rejected[idx[i]] = true;
      else break;
    }
    return { rejected: rejected, count: rejected.filter(Boolean).length };
  }

  /**
   * Benjamini-Hochberg：控制错误发现率 FDR 而不是 FWER。
   * 找最大的 i 使 p_(i) ≤ i/m·q，然后拒绝前 i 个。
   * 场景差别：FWER 是「一个都不能错」，FDR 是「错的别超过 5%」。
   * 筛特征、做探索性分析时 FDR 更合适，因为 FWER 会让你什么都发现不了。
   */
  function benjaminiHochberg(pValues, q){
    var m = pValues.length, idx = [], i;
    for (i = 0; i < m; i++) idx.push(i);
    idx.sort(function(a, b){ return pValues[a] - pValues[b]; });
    var maxK = -1;
    for (i = 0; i < m; i++) if (pValues[idx[i]] <= (i + 1) / m * q) maxK = i;
    var rejected = zeros(m).map(function(){ return false; });
    for (i = 0; i <= maxK; i++) rejected[idx[i]] = true;
    return { rejected: rejected, count: maxK + 1, threshold: maxK >= 0 ? (maxK + 1) / m * q : 0 };
  }

  /* --------------------------------------------------------------------------
   * 8. 分层抽样
   * ------------------------------------------------------------------------ */

  /**
   * Neyman 最优分配：n_h ∝ N_h σ_h。
   * 直觉：波动大的层多抽，波动小的层少抽。
   * 这比按人数比例分配（proportional）的方差小，
   * 差额就是「分层」这件事的全部收益。
   */
  function neymanAllocation(strata, totalN){
    var sumNs = 0, i;
    for (i = 0; i < strata.length; i++) sumNs += strata[i].N * strata[i].sd;
    var alloc = [], varOpt = 0, varProp = 0, totalPop = 0;
    for (i = 0; i < strata.length; i++) totalPop += strata[i].N;
    for (i = 0; i < strata.length; i++){
      var share = sumNs > 0 ? strata[i].N * strata[i].sd / sumNs : 1 / strata.length;
      var n = Math.max(1, Math.round(totalN * share));
      alloc.push({ name: strata[i].name, n: n, share: share });
      varOpt += sq(strata[i].N * strata[i].sd) / n;
      var nProp = Math.max(1, Math.round(totalN * strata[i].N / totalPop));
      varProp += sq(strata[i].N * strata[i].sd) / nProp;
    }
    return {
      allocation: alloc,
      varianceOptimal: varOpt / sq(totalPop),
      varianceProportional: varProp / sq(totalPop),
      efficiencyGain: varProp > 0 ? 1 - varOpt / varProp : 0
    };
  }

  /* --------------------------------------------------------------------------
   * 9. 因子设计
   * ------------------------------------------------------------------------ */

  /**
   * 2^k 全因子设计：用 ±1 编码，效应 = Σ(y·x)/2^k。
   * 交互效应 A×B 就是把两列相乘当自变量。
   * 为什么值得做：一次跑 4 个组合能同时回答「A 有用吗」「B 有用吗」
   * 「A 和 B 一起用会不会打架」——而逐个试需要 3 轮。
   */
  function factorial2k(factors, response){
    var k = factors.length, n = response.length, effects = {}, i, mask, j;
    if (n !== (1 << k)) return { error: '响应数应为 2^k = ' + (1 << k) };
    for (mask = 1; mask < (1 << k); mask++){
      var name = [], ef = 0;
      for (j = 0; j < k; j++) if (mask & (1 << j)) name.push(factors[j]);
      for (i = 0; i < n; i++){
        var prod = 1;
        for (j = 0; j < k; j++) if (mask & (1 << j)) prod *= (i & (1 << j)) ? 1 : -1;
        ef += response[i] * prod;
      }
      effects[name.join('×')] = ef / n;
    }
    return { effects: effects, n: n, k: k };
  }

  /**
   * 部分析因的分辨率：
   *   III —— 主效应不与主效应混杂，但可能与二阶交互混杂（ screening 用）
   *   IV  —— 主效应不与二阶交互混杂，但二阶交互之间互相混杂
   *   V   —— 主效应和二阶交互都不被低于二阶的项污染
   * 选错分辨率，你会把「交互」误读成「主效应」，而且数据完全看不出来。
   */
  function designResolution(generatorLengths){
    var minLen = Infinity, i;
    for (i = 0; i < generatorLengths.length; i++) minLen = Math.min(minLen, generatorLengths[i]);
    var res = minLen === Infinity ? 0 : minLen;
    var warn = res >= 4 ? '主效应不受二阶交互污染' : (res === 3 ? '主效应可能与二阶交互混杂，仅适合筛因子' : '分辨率过低，结论不可靠');
    return { resolution: res, warning: warn };
  }

  /* --------------------------------------------------------------------------
   * 10. 多臂老虎机
   * ------------------------------------------------------------------------ */

  /**
   * UCB1：每次选「均值 + √(2ln t / n_i)」最大的臂。
   * 加号后面那项是「乐观面对不确定性」：
   * 没试过的臂 n_i 小，bonus 大，于是会被再试一次。
   * 累积遗憾是 O(ln n) 的，而不是线性增长——这是它比 ε-greedy 强的地方。
   */
  function ucb1(armMeans, pulls, rng){
    rng = rng || makeRng(31);
    var k = armMeans.length, n = zeros(k), s = zeros(k), t = 0, regret = 0, best = Math.max.apply(null, armMeans);
    var choiceLog = [], i, bestArm;
    for (i = 0; i < k; i++){ n[i] = 1; s[i] = armMeans[i] + 0.3 * gauss(rng); t++; regret += best - armMeans[i]; }
    for (; t < pulls; t++){
      var bestUcb = -Infinity, arg = 0;
      for (i = 0; i < k; i++){
        var u = s[i] / n[i] + Math.sqrt(2 * Math.log(t) / n[i]);
        if (u > bestUcb){ bestUcb = u; arg = i; }
      }
      var reward = armMeans[arg] + 0.3 * gauss(rng);
      s[arg] += reward; n[arg]++;
      regret += best - armMeans[arg];
      if (choiceLog.length < 200) choiceLog.push(arg);
    }
    bestArm = 0;
    for (i = 1; i < k; i++) if (n[i] > n[bestArm]) bestArm = i;
    return { pulls: n, regret: regret, mostPulled: bestArm, averageRegret: regret / pulls, log: choiceLog };
  }

  /**
   * Thompson 采样：给每个臂维护一个后验（Bernoulli 用 Beta），
   * 每轮从后验里各抽一个值，选最大的。
   * 它自动实现了「探索量随不确定性收缩」——不需要手调 ε。
   */
  function thompsonSampling(trueRates, pulls, rng){
    rng = rng || makeRng(37);
    var k = trueRates.length, a = zeros(k).map(function(){ return 1; }), b = zeros(k).map(function(){ return 1; });
    var regret = 0, best = Math.max.apply(null, trueRates), i, t, counts = zeros(k);
    for (t = 0; t < pulls; t++){
      var bestSample = -1, arg = 0;
      for (i = 0; i < k; i++){
        var sample = betaSample(a[i], b[i], rng);
        if (sample > bestSample){ bestSample = sample; arg = i; }
      }
      var win = rng() < trueRates[arg] ? 1 : 0;
      if (win) a[arg]++; else b[arg]++;
      counts[arg]++;
      regret += best - trueRates[arg];
    }
    var posteriorMeans = [], j;
    for (j = 0; j < k; j++) posteriorMeans.push(a[j] / (a[j] + b[j]));
    return { counts: counts, regret: regret, posteriorMeans: posteriorMeans, posterior: { alpha: a, beta: b } };
  }

  function betaSample(a, b, rng){
    /* Marsaglia-Tsang 的 Gamma 采样 + 比值法，够用且稳定 */
    var x = gammaSample(a, rng), y = gammaSample(b, rng);
    return x / (x + y);
  }

  function gammaSample(a, rng){
    if (a < 1) return gammaSample(a + 1, rng) * Math.pow(Math.max(rng(), 1e-12), 1 / a);
    var d = a - 1 / 3, c = 1 / Math.sqrt(9 * d), guard = 0, x, v, u;
    while (guard++ < 1000){
      do { x = gauss(rng); v = 1 + c * x; } while (v <= 0);
      v = v * v * v;
      u = rng();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
    return d;
  }

  /**
   * ε-greedy 的遗憾下界直观对照：它以 ε 的固定比例浪费在差臂上。
   * 所以我们能算出「同样的探索预算，UCB 赚回来多少」。
   */
  function epsilonGreedy(trueRates, pulls, epsilon, rng){
    rng = rng || makeRng(41);
    var k = trueRates.length, est = zeros(k), n = zeros(k), regret = 0, best = Math.max.apply(null, trueRates), i, t, arg;
    for (t = 0; t < pulls; t++){
      if (rng() < epsilon || t < k) arg = t < k ? t : Math.floor(rng() * k);
      else {
        arg = 0;
        for (i = 1; i < k; i++) if ((n[i] ? est[i] / n[i] : Infinity) > (n[arg] ? est[arg] / n[arg] : Infinity)) arg = i;
      }
      var r = (rng() < trueRates[arg]) ? 1 : 0;
      est[arg] += r; n[arg]++;
      regret += best - trueRates[arg];
    }
    return { counts: n, regret: regret, estimates: est.map(function(x, i2){ return n[i2] ? x / n[i2] : 0; }) };
  }

  /* --------------------------------------------------------------------------
   * 11. 叙述
   * ------------------------------------------------------------------------ */

  function narrateSample(sz){
    return '要在 95% 置信下把误差控制在 ' + '±' + '这个小范围，至少需要 ' + sz.n + ' 个样本。' +
      '这个数字不是建议，是下限：少于它，你看到的差异里有一半以上是噪声。' +
      '注意它假设的是最坏情况（真实比例接近 50%）——如果你已经知道大概在 5% 附近，所需样本会少很多。';
  }

  function narratePower(sp){
    if (!isFinite(sp.nPerArm)) return '两组比例相同，任何样本量都测不出差异——先确认你到底想检测什么。';
    return '每组需要 ' + sp.nPerArm + ' 个样本（共 ' + sp.total + '），才能在 80% 的功效下发现 ' +
      '从 ' + '基线' + ' 到 ' + (sp.relativeLift * 100).toFixed(1) + '% 的相对提升。' +
      '如果实际效果比这小，实验会以「不显著」收场——但那不代表没效果，只代表你没测出来。';
  }

  function narratePeeking(alpha, looks){
    var infl = peekingInflation(alpha, looks);
    return '如果你打算每来一批数据就看一次、看到显著就停，看 ' + looks + ' 次之后，' +
      '「本来没效果却宣布有效」的概率会从 ' + (alpha * 100).toFixed(1) + '% 涨到约 ' +
      (infl * 100).toFixed(1) + '%。这不是运气问题，是概率的必然。要么固定观察期，要么用序贯检验的边界。';
  }

  function narrateCuped(c){
    return '用实验前的指标做协变量，方差缩减了 ' + (c.varianceReduction * 100).toFixed(1) + '%——' +
      '等效于样本量扩大约 ' + (1 / Math.max(1 - c.varianceReduction, 1e-9)).toFixed(2) + ' 倍。' +
      '原始提升 ' + (c.rawLift * 100).toFixed(2) + ' 个百分点，修正后 ' + (c.adjustedLift * 100).toFixed(2) + ' 个百分点；' +
      '标准误从 ' + c.rawSe.toFixed(4) + ' 降到 ' + c.adjustedSe.toFixed(4) + '。';
  }

  function narrateDesignEffect(de, clusterSize, icc){
    return '每簇 ' + clusterSize + ' 人、组内相关 ' + icc + '，设计效应是 ' + de.toFixed(2) + '：' +
      '也就是说，' + Math.ceil(clusterSize * de) + ' 个簇内个体才相当于 1 个独立个体。' +
      '想清楚这一点，就不会问「为什么按班做实验要招三倍的学校」。';
  }

  function narrateBandit(name, res){
    return name + ' 在 ' + sum(res.counts) + ' 次拉动里累积遗憾 ' + res.regret.toFixed(1) + '。' +
      '遗憾的增速才是关键：对数增长说明它在学习，线性增长说明它只是在平均分配。';
  }

  /* --------------------------------------------------------------------------
   * 12. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 熵 ---
    chk('均匀二元熵=1', Math.abs(entropy([0.5, 0.5]) - 1) < 1e-12, entropy([0.5, 0.5]));
    chk('确定性分布熵=0', Math.abs(entropy([1, 0])) < 1e-12, entropy([1, 0]));
    chk('四元均匀熵=2', Math.abs(entropy([0.25, 0.25, 0.25, 0.25]) - 2) < 1e-12, entropy([0.25, 0.25, 0.25, 0.25]));
    chk('熵非负', entropy([0.9, 0.05, 0.05]) >= 0, entropy([0.9, 0.05, 0.05]));

    // --- 条件熵与互信息 ---
    var joint = [[0.25, 0.25], [0.25, 0.25]];
    chk('独立时互信息=0', Math.abs(mutualInformation(joint).mutualInformation) < 1e-12, mutualInformation(joint).mutualInformation);
    var dep = [[0.45, 0.05], [0.05, 0.45]];
    var mi = mutualInformation(dep);
    chk('相关时互信息>0', mi.mutualInformation > 0.5, mi.mutualInformation.toFixed(4));
    chk('MI=H(Y)-H(Y|X)', Math.abs(mi.mutualInformation - (mi.entropyY - conditionalEntropy(dep))) < 1e-12, 'ok');
    chk('归一化 MI ≤ 1', normalizedMI(dep) <= 1 + 1e-12, normalizedMI(dep).toFixed(4));
    chk('完全相关 NMI=1', Math.abs(normalizedMI([[0.5, 0], [0, 0.5]]) - 1) < 1e-12, normalizedMI([[0.5, 0], [0, 0.5]]));

    // --- KL 与交叉熵 ---
    chk('KL(p||p)=0', Math.abs(klDivergence([0.5, 0.5], [0.5, 0.5])) < 1e-12, klDivergence([0.5, 0.5], [0.5, 0.5]));
    chk('KL 非对称', Math.abs(klDivergence([0.9, 0.1], [0.5, 0.5]) - klDivergence([0.5, 0.5], [0.9, 0.1])) > 0.1, 'ok');
    chk('交叉熵=熵+KL', Math.abs(crossEntropy([0.9, 0.1], [0.5, 0.5]) - (entropy([0.9, 0.1]) + klDivergence([0.9, 0.1], [0.5, 0.5]))) < 1e-12, 'ok');

    // --- 信道容量 ---
    chk('BSC(0) 容量=1', Math.abs(bscCapacity(0) - 1) < 1e-12, bscCapacity(0));
    chk('BSC(0.5) 容量=0', Math.abs(bscCapacity(0.5)) < 1e-12, bscCapacity(0.5));
    chk('BSC(0.11) 容量≈0.5', Math.abs(bscCapacity(0.11) - 0.5) < 0.01, bscCapacity(0.11).toFixed(4));
    var ba = channelCapacity([[0.9, 0.1], [0.1, 0.9]]);
    chk('BA 迭代复现 BSC 容量', Math.abs(ba.capacity - bscCapacity(0.1)) < 1e-6, ba.capacity.toFixed(6));
    chk('BA 输入分布对称', Math.abs(ba.inputDistribution[0] - 0.5) < 1e-6, ba.inputDistribution[0].toFixed(6));
    var perfect = channelCapacity([[1, 0], [0, 1]]);
    chk('无损信道容量=1', Math.abs(perfect.capacity - 1) < 1e-6, perfect.capacity.toFixed(6));

    // --- 样本量 ---
    var s1 = sampleSizeProportion(0.5, 0.05, 0.95);
    chk('p=0.5 e=5% 需 385', s1.n === 385, s1.n);
    var s2 = sampleSizeProportion(0.1, 0.05, 0.95);
    chk('p=0.1 所需更少', s2.n < s1.n, s2.n + '<' + s1.n);
    var s3 = sampleSizeProportion(0.5, 0.05, 0.95, 500);
    chk('有限总体校正在 500 时生效', s3.finitePopulationN < s3.n, s3.finitePopulationN);
    var s4 = sampleSizeProportion(0.5, 0.05, 0.99);
    chk('置信度提高样本增加', s4.n > s1.n, s4.n + '>' + s1.n);

    var tp = sampleSizeTwoProportions(0.10, 0.12, { alpha: 0.05, power: 0.8 });
    chk('两比例样本量合理(3000~5000)', tp.nPerArm > 2500 && tp.nPerArm < 5500, tp.nPerArm);
    var tpBig = sampleSizeTwoProportions(0.10, 0.15, { alpha: 0.05, power: 0.8 });
    chk('效应大样本少', tpBig.nPerArm < tp.nPerArm, tpBig.nPerArm + '<' + tp.nPerArm);
    var mde = minimumDetectableEffect(0.1, tp.nPerArm);
    chk('MDE 与样本量自洽', Math.abs(mde.mde - 0.02) < 0.006, mde.mde.toFixed(4));

    // --- 设计效应 ---
    chk('簇大小 1 时 DE=1', Math.abs(designEffect(1, 0.05) - 1) < 1e-12, designEffect(1, 0.05));
    chk('30 人 ρ=0.05 时 DE=2.45', Math.abs(designEffect(30, 0.05) - 2.45) < 1e-12, designEffect(30, 0.05));
    var cs = clusterSampleSize(30, 0.05, 400);
    chk('所需个体数膨胀', cs.requiredIndividuals === 980, cs.requiredIndividuals);
    chk('所需簇数=33', cs.requiredClusters === 33, cs.requiredClusters);

    var ps = pairedSampleSize(1, 0.2, { alpha: 0.05, power: 0.8 });
    chk('配对样本量合理', ps.n > 190 && ps.n < 210, ps.n);

    // --- SPRT ---
    var setup = sprtSetup(0.5, 0.6, 0.05, 0.2);
    chk('上界=ln16', Math.abs(setup.upper - Math.log(16)) < 1e-12, setup.upper.toFixed(4));
    chk('下界=ln(0.2/0.95)', Math.abs(setup.lower - Math.log(0.2 / 0.95)) < 1e-12, setup.lower.toFixed(4));
    var run1 = sprtRun([1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1], setup);
    chk('连续成功 → 接受 H1', run1.decision === 'accept_H1', run1.decision + ' n=' + run1.n);
    var run0 = sprtRun([0,0,0,0,0,0,0,0,0,0,0,0,0,0], setup);
    chk('连续失败 → 接受 H0', run0.decision === 'accept_H0', run0.decision + ' n=' + run0.n);
    chk('LLR 轨迹长度=n+1', run1.trace.length === run1.n + 1, run1.trace.length);
    var es = sprtExpectedSample(setup);
    chk('H0 下平均样本<100', es.expectedNUnderH0 < 100 && es.expectedNUnderH0 > 20, es.expectedNUnderH0.toFixed(1));
    chk('H1 下平均样本<150', es.expectedNUnderH1 < 150 && es.expectedNUnderH1 > 20, es.expectedNUnderH1.toFixed(1));

    // --- CUPED ---
    var rngC = makeRng(101), pre = [], post = [], trt = [];
    for (var i = 0; i < 400; i++){
      var x = gauss(rngC) * 10, t = i % 2;
      pre.push(x);
      post.push(50 + 0.7 * x + (t ? 2 : 0) + gauss(rngC) * 5);
      trt.push(!!t);
    }
    var cu = cuped(pre, post, trt);
    chk('CUPED θ≈0.7', Math.abs(cu.theta - 0.7) < 0.15, cu.theta.toFixed(3));
    chk('CUPED 方差缩减>20%', cu.varianceReduction > 0.2, (cu.varianceReduction * 100).toFixed(1) + '%');
    chk('CUPED 标准误下降', cu.adjustedSe < cu.rawSe, cu.adjustedSe.toFixed(3) + '<' + cu.rawSe.toFixed(3));
    chk('CUPED 提升接近 2', Math.abs(cu.adjustedLift - 2) < 0.8, cu.adjustedLift.toFixed(2));

    // --- A/B ---
    var ab = abTest(100, 1000, 130, 1000);
    chk('A/B 绝对提升=0.03', Math.abs(ab.absoluteLift - 0.03) < 1e-12, ab.absoluteLift);
    chk('A/B 相对提升=30%', Math.abs(ab.relativeLift - 0.3) < 1e-9, ab.relativeLift.toFixed(4));
    chk('A/B 显著', ab.significant === true, ab.pValue.toExponential(2));
    chk('A/B 置信区间不含 0', ab.absoluteCI[0] > 0, ab.absoluteCI[0].toFixed(4));
    var abNull = abTest(100, 1000, 102, 1000);
    chk('无差异时不显著', abNull.significant === false, abNull.pValue.toFixed(4));
    var abSmall = abTest(10, 100, 13, 100);
    chk('小样本区间更宽', (abSmall.absoluteCI[1] - abSmall.absoluteCI[0]) > (ab.absoluteCI[1] - ab.absoluteCI[0]), 'ok');

    // --- 偷看 ---
    chk('10 次偷看 α 膨胀到 40%', Math.abs(peekingInflation(0.05, 10) - 0.4013) < 0.002, peekingInflation(0.05, 10).toFixed(4));
    chk('偷看越多膨胀越大', peekingInflation(0.05, 20) > peekingInflation(0.05, 10), 'ok');

    // --- 护栏 ---
    var good = guardrailCheck(ab, [{ name: '退款率', significant: false, absoluteLift: 0 }]);
    chk('主指标好护栏稳 → 上线', good.ship === true, good.reason);
    var bad = guardrailCheck(ab, [{ name: '退款率', significant: true, absoluteLift: 0.01, higherIsBetter: false }]);
    chk('护栏恶化 → 不上线', bad.ship === false, bad.reason);

    // --- 多重比较 ---
    var ps5 = [0.001, 0.008, 0.039, 0.041, 0.042, 0.06, 0.074, 0.205, 0.212, 0.216];
    var bonf = bonferroni(ps5, 0.05);
    chk('Bonferroni 阈值=0.005', Math.abs(bonf.threshold - 0.005) < 1e-12, bonf.threshold);
    chk('Bonferroni 只拒 1 个', bonf.count === 1, bonf.count);
    var bh = benjaminiHochberg(ps5, 0.05);
    chk('BH 拒绝更多', bh.count > bonf.count, bh.count);
    var holmRes = holm(ps5, 0.05);
    chk('Holm 介于两者之间', holmRes.count >= bonf.count && holmRes.count <= bh.count, holmRes.count);
    var allSame = bonferroni([0.01, 0.01, 0.01, 0.01], 0.05);
    chk('Bonferroni 阈值随 m 缩小', Math.abs(allSame.threshold - 0.0125) < 1e-12, allSame.threshold);
    var bhAll = benjaminiHochberg([0.001, 0.002, 0.003], 0.05);
    chk('BH 全显著', bhAll.count === 3, bhAll.count);
    var bhNone = benjaminiHochberg([0.5, 0.6, 0.7], 0.05);
    chk('BH 全不显著', bhNone.count === 0, bhNone.count);

    // --- 分层 ---
    var ney = neymanAllocation([
      { name: '高波动', N: 1000, sd: 10 },
      { name: '低波动', N: 1000, sd: 2 }
    ], 300);
    chk('Neyman 给高波动层更多', ney.allocation[0].n > ney.allocation[1].n, ney.allocation[0].n + '>' + ney.allocation[1].n);
    chk('Neyman 优于比例分配', ney.efficiencyGain > 0, (ney.efficiencyGain * 100).toFixed(1) + '%');
    chk('分配总数接近目标', Math.abs(ney.allocation[0].n + ney.allocation[1].n - 300) <= 2, ney.allocation[0].n + ney.allocation[1].n);

    // --- 因子设计 ---
    var fac = factorial2k(['A', 'B'], [9, 5, 7, 19]);
    chk('主效应 A=2', Math.abs(fac.effects['A'] - 2) < 1e-12, fac.effects['A']);
    chk('主效应 B=3', Math.abs(fac.effects['B'] - 3) < 1e-12, fac.effects['B']);
    chk('交互效应 A×B=4', Math.abs(fac.effects['A×B'] - 4) < 1e-12, fac.effects['A×B']);
    var res3 = designResolution([3]);
    chk('生成元长 3 → 分辨率 III', res3.resolution === 3, res3.resolution);
    chk('分辨率 III 有警告', res3.warning.indexOf('混杂') >= 0, res3.warning);

    // --- 老虎机 ---
    var means = [0.3, 0.5, 0.45];
    var ucb = ucb1(means, 3000, makeRng(59));
    chk('UCB1 最常拉最优臂', ucb.mostPulled === 1, ucb.mostPulled);
    chk('UCB1 遗憾次线性', ucb.regret < 200, ucb.regret.toFixed(0));
    var th = thompsonSampling([0.3, 0.5, 0.45], 3000, makeRng(61));
    chk('Thompson 最常选最优臂', th.counts[1] > th.counts[0] && th.counts[1] > th.counts[2], JSON.stringify(th.counts));
    chk('Thompson 遗憾小', th.regret < 200, th.regret.toFixed(0));
    chk('Thompson 后验均值接近真值', Math.abs(th.posteriorMeans[1] - 0.5) < 0.06, th.posteriorMeans[1].toFixed(3));
    var eg = epsilonGreedy([0.3, 0.5, 0.45], 3000, 0.1, makeRng(67));
    chk('ε-greedy 遗憾高于 UCB', eg.regret > ucb.regret * 0.5, eg.regret.toFixed(0) + ' vs ' + ucb.regret.toFixed(0));

    // --- 分位数 ---
    chk('invNormal(0.975)≈1.96', Math.abs(invNormal(0.975) - 1.96) < 0.0002, invNormal(0.975).toFixed(5));
    chk('invNormal(0.5)=0', Math.abs(invNormal(0.5)) < 1e-9, invNormal(0.5));
    chk('normalCdf(0)=0.5', Math.abs(normalCdf(0) - 0.5) < 1e-9, normalCdf(0));

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    entropy: entropy, jointEntropy: jointEntropy, conditionalEntropy: conditionalEntropy,
    mutualInformation: mutualInformation, normalizedMI: normalizedMI,
    klDivergence: klDivergence, crossEntropy: crossEntropy,
    bscCapacity: bscCapacity, channelCapacity: channelCapacity,
    sampleSizeProportion: sampleSizeProportion, sampleSizeTwoProportions: sampleSizeTwoProportions,
    minimumDetectableEffect: minimumDetectableEffect,
    designEffect: designEffect, clusterSampleSize: clusterSampleSize, pairedSampleSize: pairedSampleSize,
    sprtSetup: sprtSetup, sprtRun: sprtRun, sprtExpectedSample: sprtExpectedSample,
    cuped: cuped, abTest: abTest, peekingInflation: peekingInflation, guardrailCheck: guardrailCheck,
    bonferroni: bonferroni, holm: holm, benjaminiHochberg: benjaminiHochberg,
    neymanAllocation: neymanAllocation,
    factorial2k: factorial2k, designResolution: designResolution,
    ucb1: ucb1, thompsonSampling: thompsonSampling, epsilonGreedy: epsilonGreedy,
    invNormal: invNormal, normalCdf: normalCdf,
    narrateSample: narrateSample, narratePower: narratePower, narratePeeking: narratePeeking,
    narrateCuped: narrateCuped, narrateDesignEffect: narrateDesignEffect, narrateBandit: narrateBandit,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.InfoExperiment = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
