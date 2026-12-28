/* ===== scripts/deep/83-risk-communication.js ===== */
/* ============================================================================
 * 83 · 风险表达：同一个数字，两种说法，两种决定
 * ----------------------------------------------------------------------------
 * 「这个药能把风险降低 50%」——听起来很大。
 * 如果原来的风险是 2/10000，那它降到 1/10000：
 * 你少的是万分之一，不是「一半的人生」。
 *
 * 反过来，「每 10000 人里多 1 例」听起来很小，
 * 放到 3000 万人的用药人群里就是 3000 例。
 *
 * 数字没变，说法变了，决定就变了。这不是修辞问题，是决策质量问题。
 * 这个模块做两件事：把风险算清楚，把风险说清楚。
 *
 * 本模块实现：
 *   概率语言 ↔ 数值区间（IPCC 风格与中文习惯）
 *   自然频率、图标阵列、分母换算（1/10000 → 每多少人一例）
 *   绝对风险、相对风险、风险差、RRR/ARR/NNT/NNH
 *   5 年生存率 vs 死亡率、收益框架 vs 损失框架的等价性检验
 *   风险矩阵（概率×影响）分级、ALARP 区域
 *   FMEA：严重度×发生度×探测度、临界度
 *   风险聚合：独立 vs 完全相关（√Σ 与 Σ 的差别）
 *   年度损失分布：泊松频率 × 对数正态严重度，VaR 与 ES
 *   心理测量放大因子：可控性、灾难性、自愿性、熟悉度
 *   专家聚合：线性池、对数几率池、极值平均
 *   情景概率归一化与一致性检查
 *   风险沟通文案的可读性检查清单评分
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

  function makeRng(seed){
    var s = (seed >>> 0) || 20261010;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }
  function gauss(rng){
    return Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12))) * Math.cos(2 * Math.PI * rng());
  }

  function quantile(sorted, q){
    if (!sorted.length) return 0;
    var pos = q * (sorted.length - 1), lo = Math.floor(pos), hi = Math.ceil(pos), f = pos - lo;
    return sorted[lo] + (sorted[hi] - sorted[lo]) * f;
  }

  /* --------------------------------------------------------------------------
   * 1. 概率语言
   * ----------------------------------------------------------------------------
   * 人说「很可能」的时候，心里的数从 60% 到 95% 都有。
   * 同一个词在不同人之间差 35 个百分点，这个差距足以让一个决定反转。
   * 所以正式的风险沟通里必须给数，词只能当辅助。
   * ------------------------------------------------------------------------ */

  var PHRASES = [
    { label: '几乎确定', lo: 0.99, hi: 1.00, aliases: ['几乎确定', '基本上一定', '十拿九稳'] },
    { label: '很可能', lo: 0.85, hi: 0.99, aliases: ['很可能', '极可能', '大概率'] },
    { label: '可能', lo: 0.55, hi: 0.85, aliases: ['可能', '有可能', '大概'] },
    { label: '不确定', lo: 0.45, hi: 0.55, aliases: ['不确定', '五五开', '说不准'] },
    { label: '不太可能', lo: 0.15, hi: 0.45, aliases: ['不太可能', '未必', '够呛'] },
    { label: '很不可能', lo: 0.01, hi: 0.15, aliases: ['很不可能', '极小概率', '基本不会'] },
    { label: '几乎不可能', lo: 0.00, hi: 0.01, aliases: ['几乎不可能', '不可能', '绝无可能'] }
  ];

  function phraseToRange(text){
    var i, j;
    for (i = 0; i < PHRASES.length; i++){
      for (j = 0; j < PHRASES[i].aliases.length; j++){
        if (text.indexOf(PHRASES[i].aliases[j]) >= 0){
          return {
            label: PHRASES[i].label, lo: PHRASES[i].lo, hi: PHRASES[i].hi,
            midpoint: (PHRASES[i].lo + PHRASES[i].hi) / 2,
            width: PHRASES[i].hi - PHRASES[i].lo,
            matched: PHRASES[i].aliases[j]
          };
        }
      }
    }
    return null;
  }

  function rangeToPhrase(p){
    var i;
    for (i = 0; i < PHRASES.length; i++) if (p >= PHRASES[i].lo && p < PHRASES[i].hi) return PHRASES[i].label;
    return p >= 1 ? '几乎确定' : '几乎不可能';
  }

  /**
   * 一个说法到底有多模糊：区间宽度就是模糊度。
   * 「可能」宽 30 个百分点，相当于从 55% 到 85%——
   * 这两个数字对应的行动通常完全不同。
   */
  function phraseAmbiguity(label){
    var i;
    for (i = 0; i < PHRASES.length; i++){
      if (PHRASES[i].label === label)
        return { width: PHRASES[i].hi - PHRASES[i].lo, lo: PHRASES[i].lo, hi: PHRASES[i].hi, tooVague: (PHRASES[i].hi - PHRASES[i].lo) > 0.2 };
    }
    return null;
  }

  /* --------------------------------------------------------------------------
   * 2. 自然频率与分母
   * ----------------------------------------------------------------------------
   * 「0.1% 的概率」几乎没人能真正理解；
   * 「每 1000 人里有 1 个」立刻就能想象。
   * 这不是智商差异，是人类的频率直觉远强于概率直觉——
   * 所以把概率翻译成「每 N 人里 M 个」是最有效的沟通手段之一。
   * ------------------------------------------------------------------------ */

  function naturalFrequency(p, population){
    var pop = population || 1000, cases = p * pop;
    return {
      population: pop, cases: cases,
      text: '每 ' + pop + ' 人里约 ' + (cases >= 1 ? cases.toFixed(cases >= 10 ? 0 : 1) : cases.toFixed(2)) + ' 人',
      oneIn: p > 0 ? 1 / p : Infinity
    };
  }

  /**
   * 分母换算：把 1/10000 换成更易懂的分母。
   * 人们能处理的「每 N 人里 1 个」大约在 N ∈ [10, 100000]，
   * 超出这个范围数字就失去直觉意义（1/1000000 听起来和 1/10000000 一样）。
   */
  function denominatorTranslate(p){
    if (p <= 0) return { text: '不会发生', oneIn: Infinity };
    var oneIn = 1 / p, candidates = [10, 100, 1000, 10000, 100000, 1000000], i;
    for (i = 0; i < candidates.length; i++){
      if (oneIn <= candidates[i] * 1.5) return { oneIn: oneIn, denominator: candidates[i], perDenominator: p * candidates[i] };
    }
    return { oneIn: oneIn, denominator: 1000000, perDenominator: p * 1000000 };
  }

  /**
   * 图标阵列：把总体画成 N 个小方块，命中的涂色。
   * 这是把抽象概率变成「一眼能看到」的最直接方式，
   * 也是唯一能在不识字人群里也有效的风险沟通形式。
   */
  function iconArray(p, totalIcons){
    var n = totalIcons || 100, filled = Math.round(clamp(p, 0, 1) * n);
    var grid = [], i;
    for (i = 0; i < n; i++) grid.push(i < filled ? 1 : 0);
    return {
      total: n, filled: filled, empty: n - filled,
      percent: n > 0 ? filled / n : 0,
      grid: grid,
      text: n + ' 个格子里有 ' + filled + ' 个被标出'
    };
  }

  /* --------------------------------------------------------------------------
   * 3. 绝对 vs 相对
   * ----------------------------------------------------------------------------
   * 相对风险降低 50% 是真实的比例，但它可以是「从 2/10000 到 1/10000」，
   * 也可以是「从 40% 到 20%」——前者你几乎感觉不到，后者是巨大的改善。
   * 只报相对值而不报基线，是所有风险沟通里最常见的误导，
   * 而且往往不是故意的：报相对值的人自己也是这么被说服的。
   * ------------------------------------------------------------------------ */

  function riskReduction(baselineRisk, treatedRisk){
    var arr = baselineRisk - treatedRisk;
    return {
      absoluteRisk: baselineRisk, treatedRisk: treatedRisk,
      absoluteRiskReduction: arr,
      relativeRisk: baselineRisk > 0 ? treatedRisk / baselineRisk : null,
      relativeRiskReduction: baselineRisk > 0 ? arr / baselineRisk : null,
      nnt: arr > 0 ? 1 / arr : Infinity,
      nnh: arr < 0 ? 1 / Math.abs(arr) : Infinity,
      /* 同一组数字的三种说法，感受强度差几十倍 */
      framings: [
        '绝对风险从 ' + (baselineRisk * 100).toFixed(3) + '% 降到 ' + (treatedRisk * 100).toFixed(3) + '%（降低 ' + (arr * 100).toFixed(3) + ' 个百分点）',
        '相对风险降低 ' + (baselineRisk > 0 ? (arr / baselineRisk * 100).toFixed(1) : '—') + '%',
        '每 ' + (arr > 0 ? Math.round(1 / arr) : '—') + ' 个需要治疗的人里，能避免 1 例'
      ]
    };
  }

  /**
   * 需治疗人数 NNT = 1/ARR。
   * 这是临床上最有用的单一数字：它把「有效」翻译成「要做多少人的工作才能救一个」。
   * NNT=200 意味着你要给 200 个人用药，才有 1 个人真正受益——
   * 这不代表药没用，但它把成本和副作用的分母摆在了桌上。
   */
  function numberNeededToTreat(baselineRisk, treatedRisk){
    var arr = baselineRisk - treatedRisk;
    if (arr <= 0) return { nnt: Infinity, note: '干预没有降低风险，谈不上 NNT' };
    return {
      nnt: 1 / arr, arr: arr,
      note: 'NNT=' + Math.round(1 / arr) + '：平均要干预 ' + Math.round(1 / arr) + ' 个人，才有 1 个人真正获益。' +
        '这个数字越小越好，但它必须和副作用、成本、患者偏好一起看。'
    };
  }

  /**
   * 框架效应检验：同一个事实，用「存活率」和「死亡率」说，选择会不同。
   * 这里不模拟被试，而是先算清楚两种说法在数值上完全等价——
   * 等价却引发不同反应，正是「框架」的定义。
   */
  function framingEquivalence(survivalRate, population){
    var pop = population || 1000;
    var deaths = (1 - survivalRate) * pop;
    return {
      survivalFraming: pop + ' 人中 ' + Math.round(survivalRate * pop) + ' 人能活过 5 年',
      mortalityFraming: pop + ' 人中 ' + Math.round(deaths) + ' 人会在 5 年内死亡',
      identical: Math.abs(Math.round(survivalRate * pop) + Math.round(deaths) - pop) <= 1,
      note: '两句话说的是同一件事。但如果听者的选择不同，说明决定被措辞驱动，而不是被数字驱动。'
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 风险矩阵与 ALARP
   * ------------------------------------------------------------------------ */

  var LIKELIHOOD_BANDS = [
    { label: '极少', lo: 0, hi: 0.001, score: 1 },
    { label: '很少', lo: 0.001, hi: 0.01, score: 2 },
    { label: '偶尔', lo: 0.01, hi: 0.1, score: 3 },
    { label: '经常', lo: 0.1, hi: 0.5, score: 4 },
    { label: '频繁', lo: 0.5, hi: 1, score: 5 }
  ];
  var IMPACT_BANDS = [
    { label: '可忽略', lo: 0, hi: 1, score: 1 },
    { label: '轻微', lo: 1, hi: 10, score: 2 },
    { label: '中等', lo: 10, hi: 100, score: 3 },
    { label: '重大', lo: 100, hi: 1000, score: 4 },
    { label: '灾难', lo: 1000, hi: Infinity, score: 5 }
  ];

  function riskMatrix(probability, impact){
    var l = 5, im = 5, i;
    for (i = 0; i < LIKELIHOOD_BANDS.length; i++){
      if (probability < LIKELIHOOD_BANDS[i].hi){ l = LIKELIHOOD_BANDS[i].score; break; }
    }
    for (i = 0; i < IMPACT_BANDS.length; i++){
      if (impact < IMPACT_BANDS[i].hi){ im = IMPACT_BANDS[i].score; break; }
    }
    var score = l * im;
    var level = score >= 16 ? '极高' : (score >= 9 ? '高' : (score >= 4 ? '中' : '低'));
    return {
      likelihoodScore: l, impactScore: im, score: score, level: level,
      expectedLoss: probability * impact,
      action: level === '极高' ? '不可接受：必须立即停止或彻底改造' :
              (level === '高' ? '需高层决策：必须有明确缓解措施与责任人' :
              (level === '中' ? '需管理关注：设定监控指标与复审周期' : '可接受：常规管理即可'))
    };
  }

  /**
   * ALARP（As Low As Reasonably Practicable）：
   * 风险不是「有」或「没有」，而是「降到什么程度就不值得再花钱」。
   * 这个判断的本质是比较「再降一点的成本」和「再降一点带来的风险减少」。
   */
  function alarp(currentRisk, reductionCost, riskReductionValue){
    var ratio = riskReductionValue > 0 ? reductionCost / riskReductionValue : Infinity;
    return {
      costPerRiskUnit: ratio,
      zone: ratio < 1 ? '合理可行区（值得做）' : (ratio < 5 ? '灰色区（看情况，需要论证）' : '不可行区（成本远超收益）'),
      note: 'ALARP 不是「零风险」，而是「再往下走的代价已经明显不划算」。这个界线需要被写下来，否则每次争论都会重来。'
    };
  }

  /* --------------------------------------------------------------------------
   * 5. FMEA
   * ----------------------------------------------------------------------------
   * RPN = 严重度 × 发生度 × 探测度，三项各 1–10。
   * 它最大的价值不是排名，而是逼你把「探测度」也写下来：
   * 一个后果严重、经常发生但你根本发现不了的失效模式，
   * 比一个后果严重但每次都会报警的更危险。
   * ------------------------------------------------------------------------ */

  function fmea(items){
    var out = [], i;
    for (i = 0; i < items.length; i++){
      var it = items[i];
      var rpn = it.severity * it.occurrence * it.detection;
      out.push({
        name: it.name, severity: it.severity, occurrence: it.occurrence, detection: it.detection,
        rpn: rpn,
        /* 临界度 = 严重度 × 发生度，忽略探测度：
           用来抓「就算能发现也很严重」的那些项 */
        criticality: it.severity * it.occurrence,
        flag: rpn >= 200 ? '立即处理' : (rpn >= 100 ? '计划处理' : '监控')
      });
    }
    out.sort(function(a, b){ return b.rpn - a.rpn; });
    var totalRpn = 0;
    for (i = 0; i < out.length; i++) totalRpn += out[i].rpn;
    return { items: out, totalRpn: totalRpn, top: out.slice(0, 3) };
  }

  /* --------------------------------------------------------------------------
   * 6. 风险聚合
   * ----------------------------------------------------------------------------
   * 10 个各 1% 的风险，总风险是 10% 还是 3.4%？
   * 取决于它们是否独立：
   *   独立 → 1 − 0.99^10 ≈ 9.6%（≈ Σ 但略小）
   *   完全相关 → 10%（同时发生）
   * 现实几乎总是在两者之间。默认按独立算会低估尾部，
   * 因为真实世界里「一个出事，别的也容易出事」。
   * ------------------------------------------------------------------------ */

  function aggregateRisk(probabilities, correlation){
    var independent = 1, sumP = 0, i;
    for (i = 0; i < probabilities.length; i++){
      independent *= (1 - probabilities[i]);
      sumP += probabilities[i];
    }
    independent = 1 - independent;
    var rho = correlation == null ? 0 : clamp(correlation, 0, 1);
    /* 用一个简单的插值刻画「介于独立与完全相关之间」：
       相关性越高，越接近线性叠加 */
    var blended = independent * (1 - rho + rho * sumP / Math.max(independent, 1e-12)) ;
    blended = clamp(blended, independent, Math.min(1, sumP));
    return {
      independent: independent, fullyCorrelated: Math.min(1, sumP),
      blended: blended, correlation: rho,
      amplification: independent > 0 ? Math.min(1, sumP) / independent : 1,
      note: '完全相关时的总风险是各项直接相加；独立时略小。' +
        '把相关性设成 0 会让尾部风险看起来比实际小。'
    };
  }

  /* --------------------------------------------------------------------------
   * 7. 年度损失分布
   * ----------------------------------------------------------------------------
   * 频率（每年几次）× 严重度（每次多少钱）= 年度损失。
   * 频率用泊松，严重度用对数正态——这是精算里的标准组合，
   * 因为损失分布几乎总是右偏的：大多数事故不大，极少数极大。
   * 均值会骗人，所以必须看 VaR 和 ES（尾部条件期望）。
   * ------------------------------------------------------------------------ */

  function annualLoss(frequency, severityMedian, severitySigma, opts){
    opts = opts || {};
    var years = opts.years || 10000, rng = opts.rng || makeRng(107);
    var losses = [], y, i;
    for (y = 0; y < years; y++){
      var n = poissonSample(frequency, rng), total = 0;
      for (i = 0; i < n; i++){
        total += Math.exp(Math.log(severityMedian) + severitySigma * gauss(rng));
      }
      losses.push(total);
    }
    losses.sort(function(a, b){ return a - b; });
    var m = mean(losses);
    var var95 = quantile(losses, 0.95), var99 = quantile(losses, 0.99);
    var tailSum = 0, tailCount = 0;
    for (i = 0; i < losses.length; i++) if (losses[i] >= var99){ tailSum += losses[i]; tailCount++; }
    return {
      meanAnnualLoss: m,
      medianAnnualLoss: quantile(losses, 0.5),
      var95: var95, var99: var99,
      expectedShortfall99: tailCount > 0 ? tailSum / tailCount : var99,
      maxObserved: losses[losses.length - 1],
      zeroLossYears: losses.filter(function(x){ return x === 0; }).length / years,
      note: '年度损失的中位数通常远低于均值——这就是「平均每年亏 200 万」和「十年里九年没事、一年亏 2000 万」的区别。'
    };
  }

  function poissonSample(lambda, rng){
    /* Knuth 算法，λ 小时很快 */
    var L = Math.exp(-lambda), k = 0, p = 1;
    do { k++; p *= rng(); } while (p > L && k < 1000);
    return k - 1;
  }

  /* --------------------------------------------------------------------------
   * 8. 风险感知
   * ----------------------------------------------------------------------------
   * 人对风险的感知不是概率，是几个心理维度：
   * 可控性、灾难性、自愿性、熟悉度、公平性、对下一代的影响。
   * 「自愿的、可控的、熟悉的」风险被系统性低估（开车），
   * 「强制的、不可控的、陌生的」风险被系统性高估（核电）。
   * 这就是为什么纯概率沟通经常无效——它答的不是人们真正在问的问题。
   * ------------------------------------------------------------------------ */

  function riskPerception(factors){
    var dread = 0, unknown = 0, i;
    /* dread：灾难性、不可控、对后代影响、不可逆 */
    dread += (factors.catastrophic || 0) * 0.3;
    dread += (factors.involuntary || 0) * 0.25;
    dread += (factors.uncontrollable || 0) * 0.2;
    dread += (factors.irreversible || 0) * 0.15;
    dread += (factors.unfair || 0) * 0.1;
    /* unknown：不熟悉、延迟发作、科学争议 */
    unknown += (factors.unfamiliar || 0) * 0.35;
    unknown += (factors.delayed || 0) * 0.3;
    unknown += (factors.disputed || 0) * 0.2;
    unknown += (factors.invisible || 0) * 0.15;
    var amplification = 0.6 + dread * 1.6 + unknown * 1.0;
    return {
      dreadFactor: clamp(dread, 0, 1), unknownFactor: clamp(unknown, 0, 1),
      amplification: amplification,
      note: '这个倍数刻画的是「同样的客观概率，主观感受会被放大多少」。' +
        '倍数 > 2 时，光讲数字基本没用，得先处理可控性和公平性问题。'
    };
  }

  /* --------------------------------------------------------------------------
   * 9. 专家聚合
   * ----------------------------------------------------------------------------
   * 三个人估 20%、40%、90%。平均值 50%，但几何平均/对数几率池会低得多。
   * 对数几率池更适合概率，因为概率是有界的：0.9 和 0.99 的差距
   * 在几率尺度上才体现得出来，在线性尺度上被压扁了。
   * 极值平均（去掉最高最低再平均）在专家数量 ≥5 时通常比简单平均更稳。
   * ------------------------------------------------------------------------ */

  function aggregateExpertProbabilities(probs, method){
    var n = probs.length, i;
    if (n === 0) return null;
    var m = method || 'linear';
    if (m === 'linear') return { value: mean(probs), method: '线性平均' };
    if (m === 'logodds'){
      var s = 0, cnt = 0;
      for (i = 0; i < n; i++){
        var p = clamp(probs[i], 1e-6, 1 - 1e-6);
        s += Math.log(p / (1 - p));
        cnt++;
      }
      var lo = s / cnt;
      return { value: 1 / (1 + Math.exp(-lo)), method: '对数几率平均' };
    }
    if (m === 'trimmed'){
      if (n < 3) return { value: mean(probs), method: '样本太少，退化为平均' };
      var sorted = probs.slice().sort(function(a, b){ return a - b; });
      var keep = sorted.slice(1, sorted.length - 1);
      return { value: mean(keep), method: '去掉最高最低后平均' };
    }
    if (m === 'median'){
      var s2 = probs.slice().sort(function(a, b){ return a - b; });
      return { value: quantile(s2, 0.5), method: '中位数' };
    }
    return { value: mean(probs), method: '线性平均' };
  }

  function compareAggregation(probs){
    return ['linear', 'logodds', 'trimmed', 'median'].map(function(m){
      var r = aggregateExpertProbabilities(probs, m);
      return { method: r.method, value: r.value };
    });
  }

  /**
   * 一致性检查：如果专家给出的区间彼此完全不重叠，说明他们不在讨论同一件事。
   * 这时候取平均是最糟的做法——平均一个「会崩」和一个「不会崩」，得到「半崩」。
   */
  function expertConsistency(intervals){
    if (!intervals.length) return { consistent: true };
    var maxLo = -Infinity, minHi = Infinity, i;
    for (i = 0; i < intervals.length; i++){
      maxLo = Math.max(maxLo, intervals[i].lo);
      minHi = Math.min(minHi, intervals[i].hi);
    }
    return {
      overlapping: maxLo <= minHi,
      gap: maxLo - minHi,
      consistent: maxLo <= minHi,
      note: maxLo <= minHi ? '区间有交集，可以聚合' :
        '区间完全不重叠（差距 ' + (maxLo - minHi).toFixed(3) + '）——这不是分歧，是大家对问题本身的理解不同，先对齐定义再谈数字'
    };
  }

  /* --------------------------------------------------------------------------
   * 10. 情景概率
   * ------------------------------------------------------------------------ */

  /**
   * 情景概率必须归一化，而且必须真的能加起来等于 1。
   * 很多人列的「最好/一般/最差」加起来是 1.4——
   * 因为每一项都是独立想的，没人回头做加法。
   */
  function normalizeScenarios(scenarios){
    var total = 0, i, fixed = [], deficit = 0, flexibility = 0;
    for (i = 0; i < scenarios.length; i++) total += scenarios[i].probability;
    if (total <= 0) return { error: '概率之和为 0' };
    for (i = 0; i < scenarios.length; i++){
      fixed.push({ name: scenarios[i].name, raw: scenarios[i].probability, probability: scenarios[i].probability / total });
    }
    deficit = 1 - total;
    for (i = 0; i < scenarios.length; i++) flexibility += Math.abs(fixed[i].probability - 1 / scenarios.length);
    return {
      scenarios: fixed, rawTotal: total, deficit: deficit,
      balanced: Math.abs(total - 1) < 1e-9,
      note: Math.abs(total - 1) < 1e-9 ? '概率和正好为 1' :
        '原始概率和为 ' + total.toFixed(3) + '，已按比例归一化。差 ' + Math.abs(deficit).toFixed(3) + ' 说明有一块可能性没被命名——通常是最不想面对的那个。'
    };
  }

  /**
   * 期望损失与「最大可接受损失」的对比，比概率本身更能驱动决定。
   * 因为人对「会不会」不敏感，对「会有多惨」很敏感——
   * 这不是缺陷，是风险决策里必须被纳入的现实。
   */
  function expectedLossVsTolerance(outcomes, tolerance){
    var el = 0, worst = 0, i;
    for (i = 0; i < outcomes.length; i++){
      el += outcomes[i].probability * outcomes[i].loss;
      worst = Math.max(worst, outcomes[i].loss);
    }
    return {
      expectedLoss: el, worstCase: worst,
      ratio: tolerance > 0 ? el / tolerance : Infinity,
      worstRatio: tolerance > 0 ? worst / tolerance : Infinity,
      acceptable: el <= tolerance,
      note: el <= tolerance ? '期望损失在容忍范围内，但要看最坏情况是否可承受' :
        '期望损失已超出容忍度 ' + (el / tolerance).toFixed(1) + ' 倍——无论概率多低，这个量级都需要结构性应对'
    };
  }

  /* --------------------------------------------------------------------------
   * 11. 沟通质量检查
   * ------------------------------------------------------------------------ */

  /**
   * 一份风险说明该包含什么。逐项检查，缺哪项就补哪项。
   * 这些不是形式要求：每一条缺失都会让一部分读者得出错误结论。
   */
  function communicationChecklist(text){
    var t = text || '', items = [
      { key: 'absolute', name: '给了绝对风险（不只是相对值）', ok: /百分之|%|每\s*\d+|分之/.test(t) && /(从|由).*(到|降|升)/.test(t) },
      { key: 'denominator', name: '给了分母或基線', ok: /每\s*\d+|人里|人中|基线|基准/.test(t) },
      { key: 'timeframe', name: '给了时间范围', ok: /\d+\s*(年|个月|天|周)|每年|五年|一年/.test(t) },
      { key: 'uncertainty', name: '给了不确定性（区间或范围）', ok: /区间|范围|±|到\s*\d|置信|大约|左右/.test(t) },
      { key: 'comparison', name: '给了可比对象', ok: /相比|对比|相当于|比.*更|而.*则/.test(t) },
      { key: 'action', name: '给了可执行的动作', ok: /建议|可以|应该|做法|措施|第一步|如果.*就/.test(t) }
    ];
    var passed = 0, i, missing = [];
    for (i = 0; i < items.length; i++){
      if (items[i].ok) passed++; else missing.push(items[i].name);
    }
    return {
      items: items, passed: passed, total: items.length,
      score: passed / items.length, missing: missing,
      verdict: passed >= 5 ? '信息完整，读者可以据此做决定' :
               (passed >= 3 ? '缺关键项，读者容易得出错误印象' : '基本只是表态，不构成风险沟通')
    };
  }

  /* --------------------------------------------------------------------------
   * 12. 叙述
   * ------------------------------------------------------------------------ */

  function narrateRisk(rd){
    return '绝对风险从 ' + (rd.absoluteRisk * 100).toFixed(2) + '% 变为 ' + (rd.treatedRisk * 100).toFixed(2) + '%，' +
      '风险差 ' + (rd.absoluteRiskReduction * 100).toFixed(2) + ' 个百分点，' +
      '相对变化 ' + (rd.relativeRiskReduction * 100).toFixed(1) + '%。' +
      (isFinite(rd.nnt) && rd.nnt > 0 ? '需要干预 ' + Math.round(rd.nnt) + ' 人才能避免 1 例。' : '') +
      '只报相对值会让小效应看起来很大；只报绝对值会让真实改善被忽略。两个都要给。';
  }

  function narrateFrequency(p){
    var nf = naturalFrequency(p, 1000);
    return '这个概率约等于' + nf.text + '，或者说 ' + (isFinite(nf.oneIn) ? '每 ' + Math.round(nf.oneIn) + ' 人中 1 例' : '不会发生') + '。' +
      '换成频率说法之后，大多数人能准确地复述它——这是概率数字做不到的。';
  }

  function narrateAggregate(ag){
    return '各项风险单独看都不大，但合起来：独立假设下是 ' + (ag.independent * 100).toFixed(1) + '%，' +
      '完全相关时是 ' + (ag.fullyCorrelated * 100).toFixed(1) + '%。' +
      '真实情况通常在两者之间，而按独立算会系统性低估——因为风险很少真的互不相关。';
  }

  function narrateLoss(al){
    return '年度损失的均值是 ' + Math.round(al.meanAnnualLoss) + '，但中位数只有 ' + Math.round(al.medianAnnualLoss) + '，' +
      '99% 分位（VaR99）是 ' + Math.round(al.var99) + '，超出的部分平均是 ' + Math.round(al.expectedShortfall99) + '。' +
      '均值和中位数差这么远，说明这不是「稳定小亏」，而是「多数年份没事、少数年份巨亏」。' +
      '预算要按分位数准备，不能按均值准备。';
  }

  function narratePerception(rp){
    return '这个风险的「可怕程度」得分 ' + rp.dreadFactor.toFixed(2) + '，「未知程度」得分 ' + rp.unknownFactor.toFixed(2) + '，' +
      '综合放大倍数约 ' + rp.amplification.toFixed(1) + ' 倍。' +
      '也就是说，同样的客观概率，人们感受到的是它的 ' + rp.amplification.toFixed(1) + ' 倍。' +
      '想让人听进去数字，得先把不可控感和不熟悉感降下来。';
  }

  /* --------------------------------------------------------------------------
   * 13. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 概率语言 ---
    var pr = phraseToRange('明年很可能增长');
    chk('识别「很可能」', pr.label === '很可能', pr.label);
    chk('区间上界 0.99', Math.abs(pr.hi - 0.99) < 1e-12, pr.hi);
    chk('区间下界 0.85', Math.abs(pr.lo - 0.85) < 1e-12, pr.lo);
    chk('区间宽度 0.14', Math.abs(pr.width - 0.14) < 1e-12, pr.width);
    chk('无匹配返回 null', phraseToRange('今天天气不错') === null, 'ok');
    chk('数值转词 0.9→很可能', rangeToPhrase(0.9) === '很可能', rangeToPhrase(0.9));
    chk('数值转词 0.3→不太可能', rangeToPhrase(0.3) === '不太可能', rangeToPhrase(0.3));
    var amb = phraseAmbiguity('可能');
    chk('「可能」模糊度 0.3', Math.abs(amb.width - 0.3) < 1e-12, amb.width);
    chk('「可能」判为过模糊', amb.tooVague === true, 'ok');
    chk('「几乎确定」不模糊', phraseAmbiguity('几乎确定').tooVague === false, 'ok');

    // --- 频率 ---
    var nf = naturalFrequency(0.001, 1000);
    chk('0.1% 每千人 1 例', Math.abs(nf.cases - 1) < 1e-9, nf.cases);
    chk('倒数=1000', Math.abs(nf.oneIn - 1000) < 1e-9, nf.oneIn);
    var nf2 = naturalFrequency(0.0001, 10000);
    chk('0.01% 每万人 1 例', Math.abs(nf2.cases - 1) < 1e-9, nf2.cases);
    var dt = denominatorTranslate(1 / 3000);
    chk('分母取 10000', dt.denominator === 10000, dt.denominator);
    chk('每万 3.33 例', Math.abs(dt.perDenominator - 3.3333) < 1e-3, dt.perDenominator.toFixed(2));

    // --- 图标阵列 ---
    var ia = iconArray(0.07, 100);
    chk('7% 填 7 格', ia.filled === 7, ia.filled);
    chk('空格 93', ia.empty === 93, ia.empty);
    chk('阵列和=总数', ia.filled + ia.empty === ia.total, 'ok');
    chk('百分比≈0.07', Math.abs(ia.percent - 0.07) < 1e-9, ia.percent);
    var ia2 = iconArray(0.5, 1000);
    chk('千格阵列 500', ia2.filled === 500, ia2.filled);

    // --- 绝对/相对 ---
    var rr = riskReduction(0.0002, 0.0001);
    chk('绝对降低 0.0001', Math.abs(rr.absoluteRiskReduction - 0.0001) < 1e-12, rr.absoluteRiskReduction);
    chk('相对降低 50%', Math.abs(rr.relativeRiskReduction - 0.5) < 1e-12, rr.relativeRiskReduction);
    chk('NNT=10000', Math.abs(rr.nnt - 10000) < 1e-6, rr.nnt);
    chk('三种说法齐备', rr.framings.length === 3, rr.framings.length);
    var rrBig = riskReduction(0.4, 0.2);
    chk('大基线时 NNT 小', rrBig.nnt < 10, rrBig.nnt);
    chk('相对降低同为 50%', Math.abs(rrBig.relativeRiskReduction - 0.5) < 1e-12, rrBig.relativeRiskReduction);
    chk('NNT 差距巨大', rrBig.nnt < rr.nnt / 100, '10000 vs ' + rrBig.nnt);

    var nnt = numberNeededToTreat(0.05, 0.03);
    chk('NNT=50', Math.abs(nnt.nnt - 50) < 1e-9, nnt.nnt);
    chk('ARR=0.02', Math.abs(nnt.arr - 0.02) < 1e-12, nnt.arr);
    chk('无效时 NNT=Infinity', numberNeededToTreat(0.03, 0.05).nnt === Infinity, 'ok');
    var nnh = riskReduction(0.03, 0.05);
    chk('恶化时给 NNH', Math.abs(nnh.nnh - 50) < 1e-9, nnh.nnh);

    // --- 框架 ---
    var fe = framingEquivalence(0.7, 1000);
    chk('存活 700 人', fe.survivalFraming.indexOf('700') >= 0, fe.survivalFraming);
    chk('死亡 300 人', fe.mortalityFraming.indexOf('300') >= 0, fe.mortalityFraming);
    chk('两种说法数值等价', fe.identical === true, 'ok');

    // --- 风险矩阵 ---
    var rm = riskMatrix(0.02, 500);
    chk('可能性 3 分', rm.likelihoodScore === 3, rm.likelihoodScore);
    chk('影响 4 分', rm.impactScore === 4, rm.impactScore);
    chk('得分 12', rm.score === 12, rm.score);
    chk('等级=高', rm.level === '高', rm.level);
    chk('期望损失 10', Math.abs(rm.expectedLoss - 10) < 1e-9, rm.expectedLoss);
    var rm2 = riskMatrix(0.0005, 0.5);
    chk('低风险等级', rm2.level === '低', rm2.level);
    var rm3 = riskMatrix(0.7, 5000);
    chk('极高风险', rm3.level === '极高', rm3.score);

    var alarp1 = alarp(0.02, 100, 500);
    chk('成本/收益 0.2 判可行', alarp1.zone.indexOf('值得做') >= 0, alarp1.zone);
    var alarp2 = alarp(0.02, 5000, 100);
    chk('成本远超收益判不可行', alarp2.zone.indexOf('不可行') >= 0, alarp2.zone);

    // --- FMEA ---
    var fm = fmea([
      { name: '数据库宕机', severity: 9, occurrence: 4, detection: 3 },
      { name: '日志格式错误', severity: 2, occurrence: 8, detection: 2 },
      { name: '支付重复扣款', severity: 8, occurrence: 2, detection: 8 }
    ]);
    chk('排序按 RPN 降序', fm.items[0].rpn >= fm.items[1].rpn && fm.items[1].rpn >= fm.items[2].rpn, fm.items.map(function(i){ return i.rpn; }).join(','));
    var dbItem = fm.items.filter(function(i){ return i.name === '数据库宕机'; })[0];
    chk('宕机 RPN=108', dbItem.rpn === 108, dbItem.rpn);
    chk('总 RPN 正确', fm.totalRpn === 108 + 32 + 128, fm.totalRpn);
    chk('支付项 RPN 最高', fm.items.filter(function(i){ return i.name === '支付重复扣款'; })[0].rpn === 128, 'ok');
    chk('临界度忽略探测度', fm.items.filter(function(i){ return i.name === '数据库宕机'; })[0].criticality === 36, 'ok');

    // --- 风险聚合 ---
    var ag = aggregateRisk([0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01], 0);
    chk('独立 10×1% ≈9.56%', Math.abs(ag.independent - (1 - Math.pow(0.99, 10))) < 1e-9, (ag.independent * 100).toFixed(2));
    chk('完全相关=10%', Math.abs(ag.fullyCorrelated - 0.1) < 1e-12, ag.fullyCorrelated);
    chk('独立略小于相加', ag.independent < ag.fullyCorrelated, 'ok');
    var agCorr = aggregateRisk([0.01, 0.01, 0.01], 1);
    chk('相关性=1 时接近相加', Math.abs(agCorr.blended - agCorr.fullyCorrelated) < 1e-9, agCorr.blended.toFixed(4));

    // --- 年度损失 ---
    var al = annualLoss(2, 10000, 1.2, { years: 4000, rng: makeRng(113) });
    /* 对数正态的均值 = 中位数 × exp(σ²/2)，不是中位数本身。
       漏掉这个因子会把年度期望损失低估一半以上。 */
    var expMean = 2 * 10000 * Math.exp(sq(1.2) / 2);
    chk('均值≈频率×对数正态均值', Math.abs(al.meanAnnualLoss - expMean) / expMean < 0.2, Math.round(al.meanAnnualLoss) + ' vs ' + Math.round(expMean));
    chk('中位数低于均值', al.medianAnnualLoss < al.meanAnnualLoss, Math.round(al.medianAnnualLoss) + '<' + Math.round(al.meanAnnualLoss));
    chk('VaR99 > VaR95', al.var99 > al.var95, Math.round(al.var99) + '>' + Math.round(al.var95));
    chk('ES99 ≥ VaR99', al.expectedShortfall99 >= al.var99 - 1e-9, Math.round(al.expectedShortfall99));
    chk('存在零损失年份', al.zeroLossYears > 0.05, (al.zeroLossYears * 100).toFixed(1) + '%');

    // --- 感知 ---
    var rp = riskPerception({ catastrophic: 1, involuntary: 1, uncontrollable: 0.9, irreversible: 0.8, unfamiliar: 0.9, delayed: 0.8, disputed: 0.6, invisible: 0.7, unfair: 0.5 });
    chk('放大倍数>2', rp.amplification > 2, rp.amplification.toFixed(2));
    chk('恐惧因子高', rp.dreadFactor > 0.8, rp.dreadFactor.toFixed(2));
    var rpLow = riskPerception({ catastrophic: 0.1, involuntary: 0, uncontrollable: 0.1, irreversible: 0, unfamiliar: 0, delayed: 0, disputed: 0, invisible: 0, unfair: 0 });
    chk('可控熟悉风险放大倍数低', rpLow.amplification < rp.amplification, rpLow.amplification.toFixed(2));

    // --- 专家聚合 ---
    var probs = [0.2, 0.4, 0.9];
    var linear = aggregateExpertProbabilities(probs, 'linear');
    chk('线性平均=0.5', Math.abs(linear.value - 0.5) < 1e-12, linear.value);
    var logodds = aggregateExpertProbabilities(probs, 'logodds');
    chk('对数几率池≠线性平均', Math.abs(logodds.value - 0.5) > 0.01, logodds.value.toFixed(3));
    var skewed = aggregateExpertProbabilities([0.01, 0.5, 0.9], 'logodds');
    chk('极端分歧时对数池<线性', skewed.value < 0.5, skewed.value.toFixed(3));
    var trimmed = aggregateExpertProbabilities([0.1, 0.3, 0.4, 0.5, 0.99], 'trimmed');
    chk('极值平均去掉两端', Math.abs(trimmed.value - 0.4) < 1e-9, trimmed.value);
    var med = aggregateExpertProbabilities([0.1, 0.2, 0.9], 'median');
    chk('中位数=0.2', Math.abs(med.value - 0.2) < 1e-9, med.value);
    chk('四种方法都给出结果', compareAggregation(probs).length === 4, 'ok');

    var ec1 = expertConsistency([{ lo: 0.1, hi: 0.3 }, { lo: 0.2, hi: 0.45 }]);
    chk('区间重叠判一致', ec1.consistent === true, ec1.note);
    var ec2 = expertConsistency([{ lo: 0.1, hi: 0.2 }, { lo: 0.6, hi: 0.9 }]);
    chk('区间不重叠判不一致', ec2.consistent === false, ec2.note);
    chk('差距为正', ec2.gap > 0, ec2.gap.toFixed(2));

    // --- 情景 ---
    var sc = normalizeScenarios([{ name: '好', probability: 0.3 }, { name: '中', probability: 0.5 }, { name: '差', probability: 0.6 }]);
    chk('归一化后和为 1', Math.abs(sum(sc.scenarios.map(function(s){ return s.probability; })) - 1) < 1e-12, 'ok');
    chk('原始和为 1.4', Math.abs(sc.rawTotal - 1.4) < 1e-12, sc.rawTotal);
    chk('已被归一化标记', sc.balanced === false, sc.balanced);
    chk('归一化后比例为 3/14', Math.abs(sc.scenarios[0].probability - 0.3 / 1.4) < 1e-12, sc.scenarios[0].probability.toFixed(4));

    // --- 期望损失 ---
    var el = expectedLossVsTolerance([
      { probability: 0.2, loss: 100 }, { probability: 0.05, loss: 1000 }
    ], 100);
    chk('期望损失=70', Math.abs(el.expectedLoss - 70) < 1e-9, el.expectedLoss);
    chk('最坏 1000', el.worstCase === 1000, el.worstCase);
    chk('期望在容忍内', el.acceptable === true, 'ok');
    chk('最坏超容忍 10 倍', Math.abs(el.worstRatio - 10) < 1e-9, el.worstRatio);

    // --- 沟通检查 ---
    var goodText = '研究显示，5 年内发病率从 2% 降到 1%，降低了 1 个百分点（相对降低 50%）。相比不干预，每 100 人中可避免 1 例。这个估计的不确定性区间大约是 0.5 到 1.5 个百分点。建议 40 岁以上每年筛查一次。';
    var cc = communicationChecklist(goodText);
    chk('完整文案得分高', cc.score >= 0.66, (cc.score * 100).toFixed(0) + '%');
    chk('完整文案判定可以据此决定', cc.verdict.indexOf('完整') >= 0, cc.verdict);
    var badText = '这个方案效果很好，值得推广。';
    var ccBad = communicationChecklist(badText);
    chk('空洞文案得分低', ccBad.score < 0.4, (ccBad.score * 100).toFixed(0) + '%');
    chk('空洞文案指出问题', ccBad.verdict.indexOf('表态') >= 0, ccBad.verdict);
    chk('缺项被列出', ccBad.missing.length >= 4, ccBad.missing.length);

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    phraseToRange: phraseToRange, rangeToPhrase: rangeToPhrase, phraseAmbiguity: phraseAmbiguity, PHRASES: PHRASES,
    naturalFrequency: naturalFrequency, denominatorTranslate: denominatorTranslate, iconArray: iconArray,
    riskReduction: riskReduction, numberNeededToTreat: numberNeededToTreat, framingEquivalence: framingEquivalence,
    riskMatrix: riskMatrix, alarp: alarp,
    fmea: fmea,
    aggregateRisk: aggregateRisk,
    annualLoss: annualLoss,
    riskPerception: riskPerception,
    aggregateExpertProbabilities: aggregateExpertProbabilities, compareAggregation: compareAggregation,
    expertConsistency: expertConsistency,
    normalizeScenarios: normalizeScenarios, expectedLossVsTolerance: expectedLossVsTolerance,
    communicationChecklist: communicationChecklist,
    narrateRisk: narrateRisk, narrateFrequency: narrateFrequency, narrateAggregate: narrateAggregate,
    narrateLoss: narrateLoss, narratePerception: narratePerception,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.RiskCommunication = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
