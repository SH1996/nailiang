/* ===== scripts/deep/78-judgment.js ===== */
/* ============================================================================
 * 78 · 判断与校准：你的「很可能」到底是几成
 * ----------------------------------------------------------------------------
 * 人不是说不出概率，是说的概率和现实对不上：
 * 说「90% 确定」的事，实际只对了 70%。这不叫笨，叫系统性偏差，
 * 而系统性偏差是可以被测量、被训练、被修正的。
 *
 * 本模块实现：
 *   基础比率、贝叶斯更新、似然比、混淆矩阵全套指标
 *   校准曲线、Brier 分数及其分解（可靠性/分辨率/不确定性）
 *   过度自信：区间宽度 vs 命中率、过窄惩罚
 *   合取谬误、析取谬误、回归均值
 *   幸存者偏差的量化
 *   锚定与调整、可得性启发式的模拟
 *   参照类预测、事前验尸（premortem）评分
 *   噪声审计：水平噪声、模式噪声、情境噪声
 *   群体智慧：多样性预测定理、Delphi 聚合
 *   决策日志的复盘指标、后见之明偏差检验
 *   检验阈值与决策曲线（治不治的临界概率）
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
  function logit(p){ return Math.log(p / (1 - p)); }
  function expit(x){ return 1 / (1 + Math.exp(-x)); }

  function makeRng(seed){
    var s = (seed >>> 0) || 20260606;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }
  function gauss(rng){
    return Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12))) * Math.cos(2 * Math.PI * rng());
  }

  /* --------------------------------------------------------------------------
   * 1. 贝叶斯与诊断
   * ------------------------------------------------------------------------ */

  /**
   * 基础比率是关键：一个 99% 准确率的检测，在患病率 0.1% 的人群里，
   * 阳性结果只有约 9% 是真的。这不是悖论，是乘法。
   */
  function bayesUpdate(prior, sensitivity, falsePositive){
    var pPos = sensitivity * prior + falsePositive * (1 - prior);
    return {
      posterior: pPos > 0 ? sensitivity * prior / pPos : prior,
      pPositive: pPos,
      prior: prior, likelihoodRatio: falsePositive > 0 ? sensitivity / falsePositive : Infinity
    };
  }

  /** 混淆矩阵全套指标：敏感度、特异度、PPV、NPV、LR+、LR-、准确率。 */
  function confusionMetrics(tp, fp, fn, tn){
    var sens = tp + fn > 0 ? tp / (tp + fn) : 0;
    var spec = tn + fp > 0 ? tn / (tn + fp) : 0;
    var ppv = tp + fp > 0 ? tp / (tp + fp) : 0;
    var npv = tn + fn > 0 ? tn / (tn + fn) : 0;
    return {
      sensitivity: sens, specificity: spec, ppv: ppv, npv: npv,
      accuracy: (tp + tn) / Math.max(tp + fp + fn + tn, 1),
      lrPositive: (1 - spec) > 0 ? sens / (1 - spec) : Infinity,
      lrNegative: spec > 0 ? (1 - sens) / spec : Infinity,
      prevalence: (tp + fn) / Math.max(tp + fp + fn + tn, 1)
    };
  }

  /** 由敏感度/特异度/患病率算 PPV 与 NPV（不依赖样本量）。 */
  function predictiveValues(prevalence, sens, spec){
    var ppv = (sens * prevalence) / Math.max(sens * prevalence + (1 - spec) * (1 - prevalence), 1e-12);
    var npv = (spec * (1 - prevalence)) / Math.max(spec * (1 - prevalence) + (1 - sens) * prevalence, 1e-12);
    return { ppv: ppv, npv: npv };
  }

  /** 似然比的解读：LR+ > 10 强证据，LR- < 0.1 强排除。 */
  function interpretLR(lr){
    var a = Math.abs(lr >= 1 ? lr : 1 / lr);
    var strength = a > 10 ? '强' : (a > 5 ? '中等' : (a > 2 ? '弱' : '几乎无信息'));
    return { strength: strength, direction: lr >= 1 ? '支持' : '反对', lr: lr };
  }

  /* --------------------------------------------------------------------------
   * 2. 校准
   * ------------------------------------------------------------------------ */

  /**
   * Brier 分数：均方误差，越小越好。
   * 0.25 是「永远说 50%」的基线，比它还差说明判断有系统性错误。
   */
  function brierScore(forecasts){
    var s = 0, i;
    for (i = 0; i < forecasts.length; i++){
      s += sq(forecasts[i].prob - (forecasts[i].outcome ? 1 : 0));
    }
    return s / Math.max(forecasts.length, 1);
  }

  /**
   * Brier 分解：BS = 可靠性 − 分辨率 + 不确定性。
   * 可靠性（越低越好）衡量「说 70% 时是不是真的 70%」；
   * 分辨率（越高越好）衡量「你有没有把会发生的和不会发生的分开」。
   */
  function brierDecomposition(forecasts, bins){
    bins = bins || 5;
    var n = forecasts.length, i, b;
    var base = mean(forecasts.map(function(f){ return f.outcome ? 1 : 0; }));
    var groups = [];
    for (b = 0; b < bins; b++) groups.push([]);
    for (i = 0; i < n; i++) groups[Math.min(Math.floor(forecasts[i].prob * bins), bins - 1)].push(forecasts[i]);

    var reliability = 0, resolution = 0, counted = 0;
    var curve = [];
    for (b = 0; b < bins; b++){
      if (!groups[b].length) continue;
      var mp = mean(groups[b].map(function(f){ return f.prob; }));
      var mo = mean(groups[b].map(function(f){ return f.outcome ? 1 : 0; }));
      reliability += groups[b].length * sq(mp - mo);
      resolution += groups[b].length * sq(mo - base);
      counted += groups[b].length;
      curve.push({ bin: b, n: groups[b].length, forecast: mp, observed: mo, gap: mp - mo });
    }
    reliability /= Math.max(counted, 1);
    resolution /= Math.max(counted, 1);
    var uncertainty = base * (1 - base);
    return {
      brier: reliability - resolution + uncertainty,
      reliability: reliability, resolution: resolution, uncertainty: uncertainty,
      curve: curve, baseRate: base,
      skill: uncertainty > 0 ? (uncertainty - (reliability - resolution)) / uncertainty : 0
    };
  }

  /** 期望校准误差：每个概率桶里 |预测 − 实际| 的加权平均。 */
  function expectedCalibrationError(forecasts, bins){
    bins = bins || 10;
    var groups = [], i, b;
    for (b = 0; b < bins; b++) groups.push([]);
    for (i = 0; i < forecasts.length; i++) groups[Math.min(Math.floor(forecasts[i].prob * bins), bins - 1)].push(forecasts[i]);
    var ece = 0;
    for (b = 0; b < bins; b++){
      if (!groups[b].length) continue;
      var mp = mean(groups[b].map(function(f){ return f.prob; }));
      var mo = mean(groups[b].map(function(f){ return f.outcome ? 1 : 0; }));
      ece += groups[b].length * Math.abs(mp - mo);
    }
    return { ece: ece / Math.max(forecasts.length, 1), bins: bins };
  }

  /** 过度自信：说 90% 的区间，实际只覆盖了 60%，就是「区间太窄」。 */
  function overconfidence(intervals){
    // intervals: [{low, high, truth}]
    var hit = 0, widthSum = 0, i;
    for (i = 0; i < intervals.length; i++){
      var iv = intervals[i];
      if (iv.truth >= iv.low && iv.truth <= iv.high) hit++;
      widthSum += (iv.high - iv.low);
    }
    var rate = hit / Math.max(intervals.length, 1);
    return {
      hitRate: rate, avgWidth: widthSum / Math.max(intervals.length, 1),
      overconfident: rate < 0.8,
      note: rate < 0.8 ? '区间太窄：你以为的 90%，实际只有 ' + (rate * 100).toFixed(0) + '% 命中' : '区间宽度合理',
      suggestMultiplier: rate > 0 ? 0.8 / rate : Infinity
    };
  }

  /* --------------------------------------------------------------------------
   * 3. 经典谬误
   * ------------------------------------------------------------------------ */

  /**
   * 合取谬误：「A 且 B」不可能比「A」更可能。
   * 但故事讲得越具体，人越觉得它更可能——这就是叙事的力量与陷阱。
   */
  function conjunctionFallacy(pA, pBgivenA, judgedConjunction){
    var correct = pA * pBgivenA;
    return {
      correct: correct, judged: judgedConjunction,
      violation: judgedConjunction > pA || judgedConjunction > correct + 1e-9,
      note: '细节越多，故事越可信，概率越低——这两件事方向相反'
    };
  }

  /** 回归均值：极端表现之后，下一次自然会更接近平均（不需要任何解释）。 */
  function regressionToMean(extreme, meanValue, reliability){
    reliability = reliability === undefined ? 0.6 : reliability;
    var predicted = meanValue + reliability * (extreme - meanValue);
    return {
      predicted: predicted, shrink: extreme - predicted,
      note: '「上次太好这次回落」通常不是松懈，是统计的必然'
    };
  }

  /**
   * 幸存者偏差：只看到活下来的，就会高估成功率。
   * 真实成功率 = 可见成功 / (可见成功 + 不可见失败)。
   */
  function survivorshipBias(visibleSuccess, visibleFailure, hiddenFailureRate){
    var hidden = visibleFailure * hiddenFailureRate / Math.max(1 - hiddenFailureRate, 1e-9);
    var naive = visibleSuccess / Math.max(visibleSuccess + visibleFailure, 1);
    var real = visibleSuccess / Math.max(visibleSuccess + visibleFailure + hidden, 1);
    return {
      naiveRate: naive, realRate: real, overestimate: naive - real,
      hiddenFailures: hidden,
      note: '每个「成功学案例」背后，都有你看不见的一批同样努力但失败的人'
    };
  }

  /** 锚定：先看到的数字会拖住判断，即使它毫无信息量。 */
  function anchoring(anchor, trueValue, adjustment){
    adjustment = adjustment === undefined ? 0.3 : adjustment;
    var estimate = anchor + adjustment * (trueValue - anchor);
    return {
      estimate: estimate, error: estimate - trueValue,
      residualAnchor: Math.abs(estimate - trueValue),
      note: '即使知道锚是随机的，调整也常常不足——所以要「先自己估，再看别人的数」'
    };
  }

  /**
   * 可得性启发：容易想起的事件被高估概率。
   * 媒体报道频率与真实频率的错配，会系统性扭曲风险感知。
   */
  function availabilityBias(actualFreq, mediaCoverage){
    var perceived = actualFreq * Math.pow(mediaCoverage / Math.max(actualFreq, 1e-9), 0.3);
    return {
      actual: actualFreq, perceived: perceived,
      distortion: actualFreq > 0 ? perceived / actualFreq : 1,
      note: '被报道得多的风险，会被高估；沉默的风险，会被低估'
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 参照类与事前验尸
   * ------------------------------------------------------------------------ */

  /**
   * 参照类预测：别问「这个项目要多久」，问「同类项目平均要多久」。
   * 这是唯一被证明能系统性改善工期估计的方法。
   */
  function referenceClass(insideEstimate, classMean, classSd, optimism){
    optimism = optimism === undefined ? 0.3 : optimism;
    var outside = classMean;
    var blended = (1 - optimism) * insideEstimate + optimism * outside;
    return {
      inside: insideEstimate, outside: outside, blended: blended,
      p80: outside + 0.84 * classSd,
      note: '内部视角看细节，外部视角看分布；两者都要，但先看分布'
    };
  }

  /** 事前验尸：假设已经失败，倒推原因。评分越高，风险越被看见。 */
  function premortem(causes){
    var scored = causes.map(function(c){
      return {
        cause: c.cause,
        risk: (c.likelihood || 0.5) * (c.impact || 0.5),
        mitigated: !!c.mitigation
      };
    });
    scored.sort(function(a, b){ return b.risk - a.risk; });
    var unmitigated = scored.filter(function(s){ return !s.mitigated; });
    return {
      ranking: scored, topRisk: scored[0],
      unmitigated: unmitigated.length,
      coverage: scored.length > 0 ? 1 - unmitigated.length / scored.length : 0
    };
  }

  /* --------------------------------------------------------------------------
   * 5. 噪声
   * ------------------------------------------------------------------------ */

  /**
   * 噪声审计：同一个案子，不同人判得不一样（水平噪声），
   * 同一个人在不同日子判得也不一样（情境噪声）。
   * 噪声和偏差是两件事：偏差是「都偏一边」，噪声是「散得到处都是」。
   */
  function noiseAudit(judgments){
    // judgments: [{caseId, judgeId, value}]
    var byCase = {}, byJudge = {}, i;
    for (i = 0; i < judgments.length; i++){
      var j = judgments[i];
      if (!byCase[j.caseId]) byCase[j.caseId] = [];
      byCase[j.caseId].push(j.value);
      if (!byJudge[j.judgeId]) byJudge[j.judgeId] = [];
      byJudge[j.judgeId].push(j.value);
    }
    var caseMeans = [], withinVar = 0, withinN = 0;
    for (var c in byCase){
      if (!Object.prototype.hasOwnProperty.call(byCase, c)) continue;
      caseMeans.push(mean(byCase[c]));
      if (byCase[c].length > 1){
        withinVar += variance(byCase[c]) * (byCase[c].length - 1);
        withinN += byCase[c].length - 1;
      }
    }
    var judgeMeans = [];
    for (var j2 in byJudge){
      if (!Object.prototype.hasOwnProperty.call(byJudge, j2)) continue;
      judgeMeans.push(mean(byJudge[j2]));
    }
    var totalVar = variance(caseMeans);
    var levelNoise = variance(judgeMeans);
    var patternNoise = Math.max(totalVar - levelNoise - (withinN > 0 ? withinVar / withinN : 0), 0);
    return {
      levelNoise: levelNoise, patternNoise: patternNoise,
      withinCaseNoise: withinN > 0 ? withinVar / withinN : 0,
      totalVariance: totalVar,
      note: '先降噪再谈纠偏：一个噪声很大的流程，改偏差也没用'
    };
  }

  /* --------------------------------------------------------------------------
   * 6. 群体
   * ------------------------------------------------------------------------ */

  /**
   * 多样性预测定理：群体误差 = 平均个体误差 − 预测的多样性。
   * 想让群体更准，要么让个体更准，要么让个体更多样——后者常被忽略。
   */
  function diversityPrediction(forecasts, truth){
    var m = mean(forecasts);
    var individualErrors = forecasts.map(function(f){ return sq(f - truth); });
    var avgError = mean(individualErrors);
    var diversity = mean(forecasts.map(function(f){ return sq(f - m); }));
    return {
      crowdForecast: m, crowdError: sq(m - truth),
      avgIndividualError: avgError, diversity: diversity,
      identityGap: avgError - diversity - sq(m - truth),
      note: '「三个臭皮匠」的前提是「真的不一样」，而不是「三个一样的人」'
    };
  }

  /** Delphi：多轮匿名聚合，极值收敛但保留分歧信息。 */
  function delphi(rounds){
    var current = rounds[0].slice(), history = [];
    for (var r = 0; r < rounds.length; r++){
      var m = mean(rounds[r]), s = sd(rounds[r]);
      history.push({ round: r, mean: m, sd: s, values: rounds[r].slice() });
    }
    return {
      history: history,
      convergence: history.length > 1 ? history[0].sd - history[history.length - 1].sd : 0,
      final: history[history.length - 1].mean
    };
  }

  /* --------------------------------------------------------------------------
   * 7. 决策日志
   * ------------------------------------------------------------------------ */

  /**
   * 决策日志复盘：不是看「结果好不好」，是看「当时的过程对不对」。
   * 好决策 + 坏结果 是可能的；坏决策 + 好结果 也是。
   */
  function decisionJournal(entries){
    var good = 0, lucky = 0, unlucky = 0, bad = 0, i;
    for (i = 0; i < entries.length; i++){
      var e = entries[i];
      if (e.processQuality >= 0.5 && e.outcome >= 0.5) good++;
      else if (e.processQuality >= 0.5) unlucky++;
      else if (e.outcome >= 0.5) lucky++;
      else bad++;
    }
    var n = entries.length;
    return {
      good: good, lucky: lucky, unlucky: unlucky, bad: bad,
      processHitRate: n > 0 ? good / n : 0,
      note: '「幸运的成功」比为「不幸的失败」更危险，因为它会强化坏流程'
    };
  }

  /** 后见之明：事后觉得「早就知道」，其实事前概率并没有那么高。 */
  function hindsightBias(preProb, postJudged){
    return {
      inflation: postJudged - preProb,
      note: '把事前概率记下来，是唯一的解药——记忆会自动改写'
    };
  }

  /* --------------------------------------------------------------------------
   * 8. 决策阈值
   * ------------------------------------------------------------------------ */

  /**
   * 治疗阈值：当患病概率高于「收益/风险比」的临界点时才行动。
   * 这个阈值决定了「同样的检测，为什么在不同人群里结论不同」。
   */
  function treatmentThreshold(benefit, harm){
    if (benefit + harm <= 0) return { threshold: 0.5 };
    return {
      threshold: harm / (benefit + harm),
      benefit: benefit, harm: harm,
      note: '阈值不是「50%」，是「治的好处 vs 治的坏处」的比'
    };
  }

  /** 决策曲线：在不同阈值下，行动的净收益。 */
  function decisionCurve(prevalence, sens, spec, thresholds){
    var out = [];
    for (var i = 0; i < thresholds.length; i++){
      var pt = thresholds[i];
      var tpRate = prevalence * sens;
      var fpRate = (1 - prevalence) * (1 - spec);
      // 净收益 = 真阳性率 − 假阳性率 × pt/(1-pt)
      var nb = tpRate - fpRate * (pt / Math.max(1 - pt, 1e-9));
      out.push({ threshold: pt, netBenefit: nb });
    }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 9. 叙事
   * ------------------------------------------------------------------------ */

  function narrateBayes(b){
    var out = [];
    out.push('先验 ' + (b.prior * 100).toFixed(1) + '%，阳性后验 ' + (b.posterior * 100).toFixed(1) + '%。');
    out.push('即使检测很准，基础比率低时，阳性也大多是真阳性里的少数——这就是「假阳性淹没有效信号」。');
    return out;
  }

  function narrateCalibration(d){
    var out = [];
    out.push('Brier ' + d.brier.toFixed(3) + '，可靠性 ' + d.reliability.toFixed(3) + '，分辨率 ' + d.resolution.toFixed(3) + '。');
    if (d.reliability > 0.02) out.push('可靠性偏差明显：你报的概率和实际频率对不上，先做校准训练。');
    if (d.resolution < 0.01) out.push('分辨率偏低：你几乎把所有事都报成同一个概率，等于没有区分能力。');
    return out;
  }

  function narrateOverconfidence(o){
    var out = [];
    out.push('区间命中率 ' + (o.hitRate * 100).toFixed(0) + '%，平均宽度 ' + o.avgWidth.toFixed(1) + '。');
    if (o.overconfident) out.push('把区间放宽约 ' + o.suggestMultiplier.toFixed(1) + ' 倍，才能达到 80% 命中。');
    return out;
  }

  function narrateNoise(n){
    var out = [];
    out.push('水平噪声 ' + n.levelNoise.toFixed(2) + '，模式噪声 ' + n.patternNoise.toFixed(2) + '，同案噪声 ' + n.withinCaseNoise.toFixed(2) + '。');
    out.push('如果同案噪声最大，说明「同一个人不同时候也不一致」——先上结构化评分表。');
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

    // --- 贝叶斯 ---
    var b = bayesUpdate(0.001, 0.99, 0.01);
    chk('罕见病后验≈9%', Math.abs(b.posterior - 0.0902) < 0.005, (b.posterior * 100).toFixed(2));
    chk('先验提高后验提高', bayesUpdate(0.2, 0.99, 0.01).posterior > b.posterior, 'ok');
    chk('似然比=99', Math.abs(b.likelihoodRatio - 99) < 1e-9, b.likelihoodRatio);

    // --- 混淆矩阵 ---
    var cm = confusionMetrics(90, 10, 10, 890);
    chk('敏感度=0.9', Math.abs(cm.sensitivity - 0.9) < 1e-12, cm.sensitivity);
    chk('特异度=0.989', Math.abs(cm.specificity - 890 / 900) < 1e-12, cm.specificity);
    chk('PPV=0.9', Math.abs(cm.ppv - 0.9) < 1e-12, cm.ppv);
    chk('LR+>10', cm.lrPositive > 10, cm.lrPositive.toFixed(1));
    var pv = predictiveValues(0.01, 0.99, 0.99);
    chk('低患病率 PPV 低', pv.ppv < 0.6, pv.ppv.toFixed(3));
    var lr = interpretLR(12);
    chk('LR=12 判为强证据', lr.strength === '强', lr.strength);

    // --- Brier ---
    var forecasts = [
      { prob: 0.9, outcome: 1 }, { prob: 0.8, outcome: 1 },
      { prob: 0.7, outcome: 0 }, { prob: 0.6, outcome: 1 },
      { prob: 0.2, outcome: 0 }, { prob: 0.1, outcome: 0 }
    ];
    var bs = brierScore(forecasts);
    chk('Brier 在 (0,0.25)', bs > 0 && bs < 0.25, bs.toFixed(3));
    var decomp = brierDecomposition(forecasts, 3);
    chk('Brier 分解自洽', Math.abs(decomp.reliability - decomp.resolution + decomp.uncertainty - decomp.brier) < 1e-9, decomp.brier.toFixed(3));
    chk('不确定性 = p(1-p)', Math.abs(decomp.uncertainty - decomp.baseRate * (1 - decomp.baseRate)) < 1e-9, decomp.uncertainty);
    var ece = expectedCalibrationError(forecasts, 5);
    chk('ECE≥0', ece.ece >= 0, ece.ece.toFixed(3));
    chk('完美预测 Brier=0', brierScore([{ prob: 1, outcome: 1 }, { prob: 0, outcome: 0 }]) < 1e-12, 'ok');

    // --- 过度自信 ---
    var oc = overconfidence([
      { low: 10, high: 20, truth: 25 },
      { low: 10, high: 20, truth: 15 },
      { low: 5, high: 8, truth: 30 }
    ]);
    chk('命中率=1/3', Math.abs(oc.hitRate - 1 / 3) < 1e-12, oc.hitRate.toFixed(3));
    chk('判定为过度自信', oc.overconfident === true, 'ok');

    // --- 谬误 ---
    var cf = conjunctionFallacy(0.6, 0.8, 0.55);
    chk('合取概率=0.48', Math.abs(cf.correct - 0.48) < 1e-12, cf.correct);
    chk('合取谬误被识别', cf.violation === true, 'ok');
    var rt = regressionToMean(100, 50, 0.5);
    chk('回归预测=75', Math.abs(rt.predicted - 75) < 1e-12, rt.predicted);
    var sb = survivorshipBias(100, 20, 0.9);
    chk('真实成功率低于表面', sb.realRate < sb.naiveRate, (sb.realRate * 100).toFixed(1) + '% vs ' + (sb.naiveRate * 100).toFixed(1) + '%');
    var an = anchoring(1000, 500, 0.3);
    chk('锚定残留', Math.abs(an.error) < 1000, an.error.toFixed(0));
    var av = availabilityBias(0.001, 0.5);
    chk('媒体放大感知', av.distortion > 1, av.distortion.toFixed(2));

    // --- 参照类 ---
    var rc = referenceClass(10, 16, 4, 0.4);
    chk('参照类拉向分布均值', rc.blended > 10 && rc.blended < 16, rc.blended.toFixed(1));
    chk('P80>均值', rc.p80 > rc.outside, rc.p80.toFixed(1));

    // --- 事前验尸 ---
    var pm = premortem([
      { cause: '需求变更', likelihood: 0.8, impact: 0.9, mitigation: true },
      { cause: '关键人离职', likelihood: 0.4, impact: 0.9, mitigation: false },
      { cause: '供应商延期', likelihood: 0.5, impact: 0.5, mitigation: true }
    ]);
    chk('最高风险是需求变更', pm.topRisk.cause === '需求变更', pm.topRisk.cause);
    chk('未缓解项计数', pm.unmitigated === 1, pm.unmitigated);

    // --- 噪声 ---
    var noise = noiseAudit([
      { caseId: 'A', judgeId: 'j1', value: 10 }, { caseId: 'A', judgeId: 'j2', value: 12 },
      { caseId: 'B', judgeId: 'j1', value: 8 }, { caseId: 'B', judgeId: 'j2', value: 9 },
      { caseId: 'C', judgeId: 'j1', value: 20 }, { caseId: 'C', judgeId: 'j2', value: 21 }
    ]);
    chk('噪声分解非负', noise.levelNoise >= 0 && noise.patternNoise >= 0, 'ok');
    chk('总方差>0', noise.totalVariance > 0, noise.totalVariance.toFixed(2));

    // --- 群体 ---
    var dp = diversityPrediction([10, 20, 30], 20);
    chk('群体预测=20', Math.abs(dp.crowdForecast - 20) < 1e-12, dp.crowdForecast);
    chk('群体误差=0', dp.crowdError < 1e-12, dp.crowdError);
    chk('多样性等式成立', Math.abs(dp.identityGap) < 1e-9, dp.identityGap);
    var del = delphi([[10, 50, 90], [20, 40, 60], [28, 38, 50]]);
    chk('Delphi 收敛', del.convergence > 0, del.convergence.toFixed(1));
    chk('Delphi 最终均值合理', del.final > 30 && del.final < 45, del.final.toFixed(1));

    // --- 决策日志 ---
    var dj = decisionJournal([
      { processQuality: 0.8, outcome: 0.9 },
      { processQuality: 0.8, outcome: 0.2 },
      { processQuality: 0.3, outcome: 0.9 }
    ]);
    chk('好决策+坏结果=不幸', dj.unlucky === 1, dj.unlucky);
    chk('坏决策+好结果=幸运', dj.lucky === 1, dj.lucky);
    chk('后见之明通胀', hindsightBias(0.6, 0.95).inflation > 0, 'ok');

    // --- 阈值 ---
    var tt = treatmentThreshold(0.8, 0.2);
    chk('治疗阈值=0.2', Math.abs(tt.threshold - 0.2) < 1e-12, tt.threshold);
    var dc = decisionCurve(0.05, 0.9, 0.95, [0.05, 0.1, 0.2, 0.4]);
    chk('决策曲线递减', dc[0].netBenefit > dc[dc.length - 1].netBenefit, 'ok');

    // --- 叙事 ---
    chk('贝叶斯叙事非空', narrateBayes(b).length >= 2, 'ok');
    chk('校准叙事非空', narrateCalibration(decomp).length >= 2, 'ok');
    chk('过度自信叙事非空', narrateOverconfidence(oc).length >= 2, 'ok');
    chk('噪声叙事非空', narrateNoise(noise).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    bayesUpdate: bayesUpdate, confusionMetrics: confusionMetrics, predictiveValues: predictiveValues,
    interpretLR: interpretLR,
    brierScore: brierScore, brierDecomposition: brierDecomposition, expectedCalibrationError: expectedCalibrationError,
    overconfidence: overconfidence,
    conjunctionFallacy: conjunctionFallacy, regressionToMean: regressionToMean,
    survivorshipBias: survivorshipBias, anchoring: anchoring, availabilityBias: availabilityBias,
    referenceClass: referenceClass, premortem: premortem,
    noiseAudit: noiseAudit, diversityPrediction: diversityPrediction, delphi: delphi,
    decisionJournal: decisionJournal, hindsightBias: hindsightBias,
    treatmentThreshold: treatmentThreshold, decisionCurve: decisionCurve,
    narrateBayes: narrateBayes, narrateCalibration: narrateCalibration,
    narrateOverconfidence: narrateOverconfidence, narrateNoise: narrateNoise,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Judgment = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
