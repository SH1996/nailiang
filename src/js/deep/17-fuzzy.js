/* ===== scripts/deep/17-fuzzy.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 17 层：模糊逻辑推理系统  FuzzyLogic
 * ----------------------------------------------------------------------------
 * 决策语言天然是模糊的：「风险较高」「信息不足」「大概率会这样」。
 * 经典布尔逻辑无法表达「较高」到底多高，模糊逻辑用隶属度（0~1）解决：
 *   1. 隶属函数：三角形 / 梯形 / 高斯 / Sigmoid / 钟形
 *   2. 语言变量：把精确数值映射到「低/中/高」等模糊集合
 *   3. 模糊规则库（Mamdani）：IF 风险高 AND 缓冲薄 THEN 建议谨慎
 *   4. 模糊推理：min/max 合成（Mamdani）与 Sugeno 加权
 *   5. 去模糊化：重心法（Centroid）、最大隶属度、加权平均
 *   6. 模糊综合评判：多因素加权评判矩阵
 *
 * 这让内核的输出「我估计 70%」「风险偏高」有可追溯的模糊推理依据，
 * 而不是拍脑袋写下的形容词。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function FuzzyLogic(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }

  /* ---------- 1. 隶属函数 ---------- */
  var MF = {};

  // 三角形隶属：mf(x; a, b, c)，b 为顶点
  MF.triangle = function(x, a, b, c){
    if (x <= a || x >= c) return 0;
    if (x <= b) return (x - a) / (b - a || 1e-9);
    return (c - x) / (c - b || 1e-9);
  };
  // 梯形隶属：mf(x; a, b, c, d)
  MF.trapezoid = function(x, a, b, c, d){
    if (x <= a || x >= d) return 0;
    if (x >= b && x <= c) return 1;
    if (x < b) return (x - a) / (b - a || 1e-9);
    return (d - x) / (d - c || 1e-9);
  };
  // 高斯隶属：exp(-(x-m)^2 / (2σ^2))
  MF.gaussian = function(x, m, sigma){
    return Math.exp(-Math.pow(x - m, 2) / (2 * sigma * sigma || 1e-9));
  };
  // Sigmoid 隶属：1/(1+exp(-k(x-x0)))
  MF.sigmoid = function(x, x0, k){
    return 1 / (1 + Math.exp(-k * (x - x0)));
  };
  // 钟形隶属（广义 bell）：1/(1+|(x-c)/a|^(2b))
  MF.bell = function(x, a, b, c){
    return 1 / (1 + Math.pow(Math.abs((x - c) / (a || 1e-9)), 2 * b));
  };

  this.MF = MF;

  /* ---------- 2. 语言变量 ---------- */
  /**
   * 把一个精确值映射到若干个模糊集合的隶属度。
   * sets = [{ name, mf: function(x){ return 隶属度 } }]
   */
  this.fuzzify = function(x, sets){
    var result = {};
    sets.forEach(function(s){ result[s.name] = clamp(s.mf(x), 0, 1); });
    return result;
  };

  // 常用语言变量模板：风险等级（0~5）
  this.riskSets = function(){
    return [
      { name:'低', mf: function(x){ return MF.trapezoid(x, 0, 0, 1, 2); } },
      { name:'中', mf: function(x){ return MF.triangle(x, 1, 2.5, 4); } },
      { name:'高', mf: function(x){ return MF.trapezoid(x, 3, 4, 5, 5); } }
    ];
  };
  // 概率语言（0~100%）
  this.probabilitySets = function(){
    return [
      { name:'小概率', mf: function(x){ return MF.trapezoid(x, 0, 0, 10, 30); } },
      { name:'可能', mf: function(x){ return MF.triangle(x, 15, 45, 70); } },
      { name:'大概率', mf: function(x){ return MF.trapezoid(x, 60, 80, 100, 100); } }
    ];
  };

  /* ---------- 3. Mamdani 模糊推理 ---------- */

  /**
   * 模糊规则：{ if:[{var, set}...], then:{var, set}, weight }
   * 用 min 作 AND，max 作 OR，规则结论用 min 截断（clipping）。
   */
  this.mamdani = function(rules, fuzzified){
    var aggregate = {}; // 输出变量 → 各模糊集合的聚合隶属度（取 max）
    rules.forEach(function(rule){
      // 计算前件强度（AND = min）
      var strength = 1;
      rule.if.forEach(function(cond){
        var mu = (fuzzified[cond.var] || {})[cond.set] || 0;
        strength = Math.min(strength, mu);
      });
      strength *= (rule.weight === undefined ? 1 : rule.weight);
      // 结论截断
      var outVar = rule.then.var, outSet = rule.then.set;
      if (!aggregate[outVar]) aggregate[outVar] = {};
      aggregate[outVar][outSet] = Math.max(aggregate[outVar][outSet] || 0, strength);
    });
    return aggregate;
  };

  /* ---------- 4. 去模糊化 ---------- */

  /** 重心法（Centroid）：μ 加权平均，最常用 */
  this.defuzzifyCentroid = function(aggregateSet, domain){
    // aggregateSet: { setName: 隶属度 }，domain: { setName: 代表值 }
    var num = 0, den = 0;
    Object.keys(aggregateSet).forEach(function(name){
      var mu = aggregateSet[name], v = domain[name];
      num += v * mu; den += mu;
    });
    return den > 0 ? num / den : 0;
  };

  /** 最大隶属度法 */
  this.defuzzifyMax = function(aggregateSet, domain){
    var best = null, bestMu = -1;
    Object.keys(aggregateSet).forEach(function(name){
      if (aggregateSet[name] > bestMu){ bestMu = aggregateSet[name]; best = domain[name]; }
    });
    return best;
  };

  /** Sugeno 加权平均（结论是数值而非模糊集） */
  this.sugeno = function(rules, fuzzified){
    var num = 0, den = 0;
    rules.forEach(function(rule){
      var strength = 1;
      rule.if.forEach(function(cond){
        strength = Math.min(strength, (fuzzified[cond.var] || {})[cond.set] || 0);
      });
      num += strength * rule.then; // then 是数值
      den += strength;
    });
    return den > 0 ? num / den : 0;
  };

  /* ---------- 5. 模糊综合评判 ---------- */

  /**
   * 多因素模糊评判：权重 W × 评判矩阵 R → 综合隶属 B = W ∘ R（max-min 合成）
   * R[i][j] = 因素 i 对评级 j 的隶属度
   */
  this.comprehensiveEvaluation = function(weights, R, grades){
    var n = R.length, m = R[0].length, B = new Array(m).fill(0);
    for (var j = 0; j < m; j++){
      for (var i = 0; i < n; i++) B[j] = Math.max(B[j], Math.min(weights[i], R[i][j]));
    }
    var s = sum(B) || 1;
    B = B.map(function(v){ return v / s; });
    // 综合得分 = Σ B_j × grade_j
    var score = sum(B.map(function(v, j){ return v * (grades ? grades[j] : j); }));
    return { membership: B, score: score };
  };

  /* ---------- 6. 面向内核：把模糊语言变成建议强度 ---------- */

  this.assessCaution = function(analysis){
    var f = (analysis && analysis.factors) || {};
    var emo = (analysis && analysis.emotion) || {};
    // 输入变量模糊化
    var riskLevel = clamp(
      ((f.riskUp || 0) + (f.reversibility || 0) + (f.buffer || 0 < 0 ? 1 : 0)) / 3 * 2.5, 0, 5);
    var infoLevel = clamp(1 - (f.infoWeight || 0), 0, 5); // 信息缺口越大，值越大
    var emoLevel = clamp((emo.intensity || 0) * 5, 0, 5);

    var sets = this.riskSets();
    var fRisk = this.fuzzify(riskLevel, sets);
    var fInfo = this.fuzzify(infoLevel, sets);
    var fEmo = this.fuzzify(emoLevel, sets);

    // 规则库
    var rules = [
      { if:[{var:'risk',set:'高'}], then:{var:'caution',set:'谨慎'}, weight:1 },
      { if:[{var:'info',set:'高'}], then:{var:'caution',set:'谨慎'}, weight:0.9 },
      { if:[{var:'emo',set:'高'}], then:{var:'caution',set:'冷静优先'}, weight:1 },
      { if:[{var:'risk',set:'低'},{var:'info',set:'低'}], then:{var:'caution',set:'可推进'}, weight:1 }
    ];
    var fuzz = { risk:fRisk, info:fInfo, emo:fEmo };
    var agg = this.mamdani(rules, fuzz);
    var domain = { '谨慎':80, '冷静优先':100, '可推进':20 };
    var cautionScore = this.defuzzifyCentroid(agg.caution || {}, domain);

    var level = cautionScore >= 70 ? 'high' : cautionScore >= 40 ? 'medium' : 'low';
    return {
      inputs: { riskLevel: riskLevel, infoGap: infoLevel, emotion: emoLevel },
      fuzzified: fuzz,
      cautionScore: cautionScore,
      level: level,
      narrative: level === 'high'
        ? '模糊推理综合「风险高、信息缺、情绪强」三个信号，建议强度：先冷静并谨慎推进（' + cautionScore.toFixed(0) + '/100）。'
        : level === 'medium'
        ? '模糊推理建议：保持谨慎但可小步推进（' + cautionScore.toFixed(0) + '/100）。'
        : '模糊推理建议：当前信号温和，可以按计划推进（' + cautionScore.toFixed(0) + '/100）。'
    };
  };

  /* ---------- 7. 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var F = new FuzzyLogic();

    // 隶属函数
    chk('三角形顶点=1', Math.abs(F.MF.triangle(2, 0, 2, 4) - 1) < 1e-9);
    chk('三角形边界=0', F.MF.triangle(0, 0, 2, 4) === 0 && F.MF.triangle(4, 0, 2, 4) === 0);
    chk('梯形平台=1', F.MF.trapezoid(2, 0, 1, 3, 4) === 1);
    chk('高斯中心=1', Math.abs(F.MF.gaussian(0, 0, 1) - 1) < 1e-9);
    chk('Sigmoid 单调', F.MF.sigmoid(1, 0, 1) > F.MF.sigmoid(-1, 0, 1));
    chk('钟形中心=1', Math.abs(F.MF.bell(2, 1, 2, 2) - 1) < 1e-9);

    // 模糊化
    var risk = F.fuzzify(4.5, F.riskSets());
    chk('模糊化高风险', risk['高'] > risk['低'], JSON.stringify(risk));
    var prob = F.fuzzify(85, F.probabilitySets());
    chk('模糊化大概率', prob['大概率'] > prob['小概率'], JSON.stringify(prob));

    // Mamdani
    var rules = [
      { if:[{var:'x',set:'高'}], then:{var:'y',set:'大'} },
      { if:[{var:'x',set:'低'}], then:{var:'y',set:'小'} }
    ];
    var agg = F.mamdani(rules, { x: { 高:0.8, 低:0.2 } });
    chk('Mamdani 聚合', agg.y['大'] === 0.8 && agg.y['小'] === 0.2, JSON.stringify(agg));

    // 去模糊化
    var cen = F.defuzzifyCentroid({ 小:0.2, 大:0.8 }, { 小:20, 大:80 });
    chk('重心法', Math.abs(cen - 68) < 1e-9, String(cen));
    chk('最大隶属度', F.defuzzifyMax({ 小:0.2, 大:0.8 }, { 小:20, 大:80 }) === 80);
    var sug = F.sugeno([{ if:[{var:'x',set:'a'}], then:10 }], { x:{a:1} });
    chk('Sugeno', Math.abs(sug - 10) < 1e-9);

    // 综合评判
    var ce = F.comprehensiveEvaluation([0.5, 0.5], [[0.8, 0.2],[0.4, 0.6]], [1, 5]);
    chk('综合评判有结果', ce.membership.length === 2 && ce.score >= 1 && ce.score <= 5, JSON.stringify(ce));

    // 内核应用
    var app = F.assessCaution({ factors:{ riskUp:1, reversibility:1, buffer:-1, infoWeight:0.2 }, emotion:{ tone:'negative', intensity:0.8 } });
    chk('谨慎度评估', app.cautionScore >= 0 && app.cautionScore <= 100 && !!app.level, app.cautionScore.toFixed(1));
    chk('谨慎度叙事', !!app.narrative);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = FuzzyLogic; }
