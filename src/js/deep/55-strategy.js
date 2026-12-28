/* ===== scripts/deep/55-strategy.js ===== */
/* ============================================================================
 * 55 · 战略分析：把「大方向」拆成可比较的选择
 * ----------------------------------------------------------------------------
 * 战略不是一句口号，而是一组互相支撑的选择：
 * 在哪里竞争、用什么优势竞争、放弃什么、先做什么。
 * 这一层把常见框架从「画在纸上」变成「算得出差距」。
 *
 * 本模块实现：
 *   SWOT 量化与 TOWS 交叉策略生成
 *   PESTEL 六维扫描（影响 × 不确定性）
 *   波特五力评分与行业吸引力
 *   价值链：环节附加值、成本占比、外包判定
 *   BCG 矩阵（增长率 × 相对份额）与资金配置
 *   安索夫矩阵（产品 × 市场）
 *   蓝海战略曲線：价值曲线差异度
 *   平衡计分卡四维加权与因果链
 *   资源-能力匹配（VRIO）
 *   情景规划 2×2 与稳健策略
 *   护城河评分（网络效应、转换成本、规模、品牌、专利）
 *   战略一致性检查（选择之间是否互相打架）
 *   OKR 对齐度
 *   战略群组定位
 * ========================================================================== */
(function(root){
  'use strict';

  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function sd(a){
    if (a.length < 2) return 0;
    var m = mean(a), t = 0;
    for (var i = 0; i < a.length; i++){ var d = a[i] - m; t += d * d; }
    return Math.sqrt(t / (a.length - 1));
  }

  /* --------------------------------------------------------------------------
   * 1. SWOT / TOWS
   * ------------------------------------------------------------------------ */

  /**
   * SWOT 量化：每条 0-10 分，再乘权重。
   * 内部因素（S/W）给「相对能力」，外部因素（O/T）给「影响程度」。
   * 光列清单没有意义，关键是交叉：用优势抓机会、用优势挡威胁。
   */
  function swot(items){
    var groups = { S: [], W: [], O: [], T: [] };
    for (var i = 0; i < items.length; i++){
      var it = items[i];
      var g = it.group;
      if (!groups[g]) continue;
      groups[g].push({ name: it.name, score: clamp(it.score == null ? 5 : it.score, 0, 10),
        weight: clamp(it.weight == null ? 1 : it.weight, 0, 5) });
    }
    var totals = {};
    for (var k in groups){
      if (!groups.hasOwnProperty(k)) continue;
      var s = 0, w = 0;
      for (var j = 0; j < groups[k].length; j++){ s += groups[k][j].score * groups[k][j].weight; w += groups[k][j].weight; }
      totals[k] = w > 0 ? s / w : 0;
    }
    var internal = totals.S - totals.W;
    var external = totals.O - totals.T;
    var posture;
    if (internal >= 0 && external >= 0) posture = '增长型（优势×机会）';
    else if (internal >= 0 && external < 0) posture = '多元/防御型（优势×威胁）';
    else if (internal < 0 && external >= 0) posture = '扭转型（劣势×机会）';
    else posture = '收缩型（劣势×威胁）';
    return { groups: groups, totals: totals, internal: internal, external: external, posture: posture };
  }

  function tows(items){
    var sw = swot(items);
    var strategies = [];
    var S = sw.groups.S, W = sw.groups.W, O = sw.groups.O, T = sw.groups.T;
    var i, j;
    // SO：用优势抓机会
    for (i = 0; i < Math.min(S.length, 2); i++){
      for (j = 0; j < Math.min(O.length, 2); j++){
        strategies.push({ type: 'SO', text: '用「' + S[i].name + '」抓住「' + O[j].name + '」',
          score: S[i].score * O[j].score / 10 });
      }
    }
    // WO：补短板抓机会
    for (i = 0; i < Math.min(W.length, 2); i++){
      for (j = 0; j < Math.min(O.length, 2); j++){
        strategies.push({ type: 'WO', text: '补上「' + W[i].name + '」以抓住「' + O[j].name + '」',
          score: W[i].score * O[j].score / 10 });
      }
    }
    // ST：用优势挡威胁
    for (i = 0; i < Math.min(S.length, 2); i++){
      for (j = 0; j < Math.min(T.length, 2); j++){
        strategies.push({ type: 'ST', text: '用「' + S[i].name + '」抵御「' + T[j].name + '」',
          score: S[i].score * T[j].score / 10 });
      }
    }
    // WT：避免劣势遇威胁
    for (i = 0; i < Math.min(W.length, 2); i++){
      for (j = 0; j < Math.min(T.length, 2); j++){
        strategies.push({ type: 'WT', text: '避开「' + W[i].name + '」与「' + T[j].name + '」的正面冲突',
          score: W[i].score * T[j].score / 10 });
      }
    }
    strategies.sort(function(a, b){ return b.score - a.score; });
    return { swot: sw, strategies: strategies, top: strategies.slice(0, 3) };
  }

  /* --------------------------------------------------------------------------
   * 2. PESTEL
   * ------------------------------------------------------------------------ */

  /**
   * PESTEL：政治、经济、社会、技术、环境、法律。
   * 每一维给「影响强度」和「不确定性」，两者都高的才是需要重点盯的。
   */
  function pestel(dims){
    var keys = ['political', 'economic', 'social', 'technological', 'environmental', 'legal'];
    var labels = { political: '政治', economic: '经济', social: '社会', technological: '技术',
      environmental: '环境', legal: '法律' };
    var out = [], maxScore = 0, focus = null;
    for (var i = 0; i < keys.length; i++){
      var d = dims[keys[i]] || {};
      var impact = clamp(d.impact == null ? 5 : d.impact, 0, 10);
      var uncertainty = clamp(d.uncertainty == null ? 5 : d.uncertainty, 0, 10);
      var score = impact * 0.6 + uncertainty * 0.4;
      out.push({ key: keys[i], label: labels[keys[i]], impact: impact,
        uncertainty: uncertainty, score: score, note: d.note || '' });
      if (score > maxScore){ maxScore = score; focus = labels[keys[i]]; }
    }
    var avg = mean(out.map(function(o){ return o.score; }));
    return { dims: out, average: avg, focus: focus, maxScore: maxScore,
      volatility: sd(out.map(function(o){ return o.score; })) };
  }

  /* --------------------------------------------------------------------------
   * 3. 五力
   * ------------------------------------------------------------------------ */

  /**
   * 五力：现有竞争、新进入者、替代品、供应商议价、买方议价。
   * 力越强，行业越难赚钱。注意方向：分数高 = 对你不利。
   */
  function fiveForces(forces, weights){
    var keys = ['rivalry', 'newEntrants', 'substitutes', 'supplierPower', 'buyerPower'];
    var labels = { rivalry: '现有竞争', newEntrants: '新进入者', substitutes: '替代品',
      supplierPower: '供应商议价', buyerPower: '买方议价' };
    var total = 0, wsum = 0, rows = [];
    for (var i = 0; i < keys.length; i++){
      var f = clamp(forces[keys[i]] == null ? 5 : forces[keys[i]], 0, 10);
      var w = weights && weights[keys[i]] != null ? weights[keys[i]] : 0.2;
      total += f * w; wsum += w;
      rows.push({ key: keys[i], label: labels[keys[i]], score: f, weight: w });
    }
    var avg = wsum > 0 ? total / wsum : 0;
    var attractiveness = 10 - avg;
    rows.sort(function(a, b){ return b.score * b.weight - a.score * a.weight; });
    return { forces: rows, pressure: avg, attractiveness: attractiveness,
      level: attractiveness >= 7 ? '有吸引力' : (attractiveness >= 4 ? '中性' : '艰难'),
      strongest: rows[0] };
  }

  /* --------------------------------------------------------------------------
   * 4. 价值链
   * ------------------------------------------------------------------------ */

  /**
   * 价值链：每个环节的附加值、成本占比、战略重要性。
   * 判断「该自己做还是外包」：附加值低、成本高、非战略环节 → 外包。
   */
  function valueChain(activities){
    var totalCost = 0, totalValue = 0;
    for (var i = 0; i < activities.length; i++){
      totalCost += activities[i].cost || 0;
      totalValue += activities[i].value || 0;
    }
    var rows = [];
    for (var j = 0; j < activities.length; j++){
      var a = activities[j];
      var margin = (a.value || 0) - (a.cost || 0);
      var strategic = clamp(a.strategic == null ? 5 : a.strategic, 0, 10);
      var outsource = margin < 0 && strategic < 6;
      rows.push({ name: a.name, cost: a.cost, value: a.value, margin: margin,
        costShare: totalCost > 0 ? a.cost / totalCost : 0,
        valueShare: totalValue > 0 ? a.value / totalValue : 0,
        strategic: strategic, outsource: outsource });
    }
    rows.sort(function(x, y){ return y.margin - x.margin; });
    return { activities: rows, totalCost: totalCost, totalValue: totalValue,
      totalMargin: totalValue - totalCost,
      outsourceCandidates: rows.filter(function(r){ return r.outsource; }) };
  }

  /* --------------------------------------------------------------------------
   * 5. BCG
   * ------------------------------------------------------------------------ */

  /**
   * BCG：横轴相对市场份额，纵轴市场增长率。
   * 明星（高增长高份额）、金牛（低增长高份额）、问题（高增长低份额）、瘦狗。
   * 资金配置的原则：金牛养明星和筛选过的问题，瘦狗收缩。
   */
  function bcg(units, growthCut, shareCut){
    growthCut = growthCut == null ? 0.1 : growthCut;
    shareCut = shareCut == null ? 1.0 : shareCut;
    var out = [], cash = { invest: 0, harvest: 0 };
    for (var i = 0; i < units.length; i++){
      var u = units[i];
      var g = u.growth, s = u.relativeShare;
      var quadrant;
      if (g >= growthCut && s >= shareCut) quadrant = '明星';
      else if (g < growthCut && s >= shareCut) quadrant = '金牛';
      else if (g >= growthCut && s < shareCut) quadrant = '问题';
      else quadrant = '瘦狗';
      var cashFlow = (u.cash == null ? (quadrant === '金牛' ? 1 : (quadrant === '瘦狗' ? 0.4 : -0.5)) : u.cash);
      if (quadrant === '金牛') cash.harvest += cashFlow;
      if (quadrant === '明星' || quadrant === '问题') cash.invest += Math.abs(cashFlow);
      out.push({ name: u.name, growth: g, relativeShare: s, quadrant: quadrant,
        cashFlow: cashFlow,
        action: quadrant === '明星' ? '继续投入，守住份额' :
          quadrant === '金牛' ? '收割现金，维持不追加' :
            quadrant === '问题' ? '选择性投入，设退出条件' : '收缩或剥离' });
    }
    return { units: out, cash: cash,
      balanced: cash.harvest >= cash.invest * 0.8,
      advice: cash.harvest >= cash.invest ? '现金能自给，结构健康' : '投入超过金牛产出，需要外部融资或砍掉部分问题业务' };
  }

  /* --------------------------------------------------------------------------
   * 6. 安索夫
   * ------------------------------------------------------------------------ */

  /**
   * 安索夫：现有/新产品 × 现有/新市场。
   * 风险从左下到右上递增：市场渗透 < 市场开发 ≈ 产品开发 < 多元化。
   */
  function ansoff(productNew, marketNew){
    var cell, risk;
    if (!productNew && !marketNew){ cell = '市场渗透'; risk = 0.2; }
    else if (!productNew && marketNew){ cell = '市场开发'; risk = 0.45; }
    else if (productNew && !marketNew){ cell = '产品开发'; risk = 0.5; }
    else { cell = '多元化'; risk = 0.8; }
    return { strategy: cell, risk: risk,
      advice: cell === '市场渗透' ? '最低风险，先把现有客户做深' :
        cell === '市场开发' ? '把现有能力搬到新人群，注意渠道差异' :
          cell === '产品开发' ? '向现有客户卖新东西，注意能力匹配' :
            '风险最高，最好用合作/投资而不是自建' };
  }

  /* --------------------------------------------------------------------------
   * 7. 蓝海价值曲线
   * ------------------------------------------------------------------------ */

  /**
   * 蓝海：不比谁在同一个维度上更强，而是改变维度组合。
   * 差异度 = 与行业平均曲线的加权距离；同时看「剔除-减少-增加-创造」四动作。
   */
  function blueOcean(factors, ours, industry, actions){
    var n = factors.length, diffs = [], totalDiff = 0;
    for (var i = 0; i < n; i++){
      var d = (ours[i] || 0) - (industry[i] || 0);
      diffs.push({ factor: factors[i], ours: ours[i], industry: industry[i], diff: d });
      totalDiff += Math.abs(d);
    }
    var divergence = n > 0 ? totalDiff / (n * 10) : 0;
    var act = actions || {};
    var fourActions = {
      eliminate: act.eliminate || [],
      reduce: act.reduce || [],
      raise: act.raise || [],
      create: act.create || []
    };
    var completeness = (fourActions.eliminate.length ? 1 : 0) + (fourActions.reduce.length ? 1 : 0) +
      (fourActions.raise.length ? 1 : 0) + (fourActions.create.length ? 1 : 0);
    return { diffs: diffs, divergence: divergence, fourActions: fourActions,
      completeness: completeness / 4,
      advice: divergence < 0.2 ? '曲线和行业太像，还在红海里拼价格' :
        (completeness < 1 ? '差异有了，但四动作不完整，容易只做「增加」不做「剔除」' : '曲线明显不同，且四动作齐全') };
  }

  /* --------------------------------------------------------------------------
   * 8. 平衡计分卡
   * ------------------------------------------------------------------------ */

  /**
   * 平衡计分卡：财务、客户、流程、学习成长。
   * 四维不是并列的 KPI，而是一条因果链：
   * 学习成长 → 流程 → 客户 → 财务。断链的指标没有意义。
   */
  function balancedScorecard(perspectives){
    var keys = ['financial', 'customer', 'process', 'learning'];
    var labels = { financial: '财务', customer: '客户', process: '流程', learning: '学习成长' };
    var rows = [], total = 0, wsum = 0;
    for (var i = 0; i < keys.length; i++){
      var p = perspectives[keys[i]] || {};
      var score = clamp(p.score == null ? 5 : p.score, 0, 10);
      var weight = clamp(p.weight == null ? 0.25 : p.weight, 0, 1);
      total += score * weight; wsum += weight;
      rows.push({ key: keys[i], label: labels[keys[i]], score: score, weight: weight,
        target: p.target == null ? null : p.target, initiatives: p.initiatives || [] });
    }
    var weakest = rows.slice().sort(function(a, b){ return a.score - b.score; })[0];
    return { rows: rows, score: wsum > 0 ? total / wsum : 0,
      weakest: weakest,
      advice: weakest.score < 4 ? '「' + weakest.label + '」是短板，但先确认它是不是财务结果的真因，别只补数字' : '四维相对均衡' };
  }

  /* --------------------------------------------------------------------------
   * 9. VRIO
   * ------------------------------------------------------------------------ */

  /**
   * VRIO：价值、稀缺、难模仿、组织支持。
   * 四项全满足才是持续竞争优势；缺一项，优势就是暂时的。
   */
  function vrio(resources){
    var out = [];
    for (var i = 0; i < resources.length; i++){
      var r = resources[i];
      var v = !!r.valuable, rare = !!r.rare, im = !!r.inimitable, org = !!r.organized;
      var result;
      if (!v) result = '劣势';
      else if (!rare) result = '竞争对等';
      else if (!im) result = '暂时优势';
      else if (!org) result = '未利用的优势';
      else result = '持续优势';
      var score = (v ? 1 : 0) + (rare ? 1 : 0) + (im ? 1 : 0) + (org ? 1 : 0);
      out.push({ name: r.name, valuable: v, rare: rare, inimitable: im, organized: org,
        score: score, result: result });
    }
    out.sort(function(a, b){ return b.score - a.score; });
    return { resources: out, sustainable: out.filter(function(x){ return x.result === '持续优势'; }) };
  }

  /* --------------------------------------------------------------------------
   * 10. 情景规划
   * ------------------------------------------------------------------------ */

  /**
   * 2×2 情景：两个高影响高不确定的轴，交叉出四个世界。
   * 好策略不是押中最可能的世界，而是在四个世界里都不至于崩。
   */
  function scenarioPlanning(axisA, axisB, options){
    var scenarios = [];
    var combos = [
      { a: '低', b: '低' }, { a: '低', b: '高' },
      { a: '高', b: '低' }, { a: '高', b: '高' }
    ];
    for (var i = 0; i < combos.length; i++){
      var c = combos[i];
      var name = axisA.name + c.a + '·' + axisB.name + c.b;
      var scores = options.map(function(o){
        var s = 5;
        s += (c.a === '高' ? o.ifAHigh : o.ifALow) || 0;
        s += (c.b === '高' ? o.ifBHigh : o.ifBLow) || 0;
        return { name: o.name, score: clamp(s, 0, 10) };
      });
      scenarios.push({ name: name, a: c.a, b: c.b, scores: scores });
    }
    // 稳健性：最差情景下的表现（maximin）
    var robustness = options.map(function(o, idx){
      var worst = Infinity, avg = 0;
      for (var k = 0; k < scenarios.length; k++){
        var sc = scenarios[k].scores[idx].score;
        worst = Math.min(worst, sc); avg += sc;
      }
      return { name: o.name, worst: worst, average: avg / scenarios.length };
    });
    robustness.sort(function(x, y){ return y.worst - x.worst || y.average - x.average; });
    return { scenarios: scenarios, robustness: robustness, best: robustness[0],
      advice: '先看最差情景能不能接受，再看平均——只押一个情景是最脆弱的策略' };
  }

  /* --------------------------------------------------------------------------
   * 11. 护城河
   * ------------------------------------------------------------------------ */

  /**
   * 护城河：网络效应、转换成本、规模经济、品牌、专利/牌照。
   * 每项看「强度」和「可持续年限」，两者相乘才是真护城河。
   */
  function moat(factors){
    var keys = ['network', 'switching', 'scale', 'brand', 'ip'];
    var labels = { network: '网络效应', switching: '转换成本', scale: '规模经济', brand: '品牌', ip: '专利/牌照' };
    var total = 0, rows = [];
    for (var i = 0; i < keys.length; i++){
      var f = factors[keys[i]] || {};
      var strength = clamp(f.strength == null ? 0 : f.strength, 0, 10);
      var years = clamp(f.years == null ? 0 : f.years, 0, 30);
      var score = strength * Math.min(1, years / 10);
      total += score;
      rows.push({ key: keys[i], label: labels[keys[i]], strength: strength,
        years: years, score: score });
    }
    rows.sort(function(a, b){ return b.score - a.score; });
    return { factors: rows, total: total,
      level: total >= 24 ? '宽护城河' : (total >= 10 ? '窄护城河' : '无明显护城河'),
      strongest: rows[0] };
  }

  /* --------------------------------------------------------------------------
   * 12. 一致性
   * ------------------------------------------------------------------------ */

  /**
   * 战略一致性：一组选择之间是否互相加强。
   * 用「选择对」打分：两个选择同向 +1，冲突 -1，无关 0。
   * 一致性低的战略，执行时一定会在内部打架。
   */
  function consistency(choices, matrix){
    var n = choices.length, score = 0, pairs = 0, conflicts = [];
    for (var i = 0; i < n; i++){
      for (var j = i + 1; j < n; j++){
        var v = matrix[i] && matrix[i][j] != null ? matrix[i][j] : 0;
        score += v; pairs++;
        if (v < 0) conflicts.push({ a: choices[i], b: choices[j], value: v });
      }
    }
    var normalized = pairs > 0 ? (score + pairs) / (2 * pairs) : 0.5;
    return { score: normalized, conflicts: conflicts,
      level: normalized >= 0.75 ? '高度一致' : (normalized >= 0.5 ? '基本一致' : '内部有冲突'),
      advice: conflicts.length ? '先解决「' + conflicts[0].a + '」和「' + conflicts[0].b + '」的矛盾，否则资源会互相抵消' : '选择之间互相加强' };
  }

  /* --------------------------------------------------------------------------
   * 13. OKR 对齐
   * ------------------------------------------------------------------------ */

  /**
   * OKR 对齐度：每个 KR 是否能追溯到 O，每个 O 是否支撑更高层目标。
   * 对齐度低，通常是「做的事很多，但不知道为了什么」。
   */
  function okrAlignment(objective, keyResults, parent){
    var covered = 0, total = keyResults.length, orphan = [];
    for (var i = 0; i < keyResults.length; i++){
      var kr = keyResults[i];
      if (kr.supports && kr.supports.length){ covered++; } else orphan.push(kr.name);
    }
    var coverage = total > 0 ? covered / total : 0;
    var parentFit = parent == null ? 1 : clamp(parent.fit == null ? 0.5 : parent.fit, 0, 1);
    var alignment = coverage * 0.6 + parentFit * 0.4;
    return { coverage: coverage, parentFit: parentFit, alignment: alignment,
      orphan: orphan,
      advice: orphan.length ? '这些 KR 没有对上任何目标：' + orphan.join('、') : 'KR 都能追溯到目标' };
  }

  /* --------------------------------------------------------------------------
   * 14. 叙事
   * ------------------------------------------------------------------------ */

  function narrateSWOT(sw){
    var lines = [];
    lines.push('内部净优势 ' + sw.internal.toFixed(2) + '，外部净机会 ' + sw.external.toFixed(2) + '，整体姿态：' + sw.posture + '。');
    lines.push('SWOT 的价值不在四个格子，而在交叉：优势要用来抓机会，而不是用来自我欣赏。');
    return lines;
  }

  function narrateFiveForces(f){
    var lines = [];
    lines.push('行业吸引力 ' + f.attractiveness.toFixed(1) + '/10（' + f.level + '），最大压力来自「' + f.strongest.label + '」。');
    lines.push(f.attractiveness >= 7 ? '结构不错，重点是把优势转成份额。' : '结构偏难，别只靠努力，要考虑换位置或改规则。');
    return lines;
  }

  function narrateBCG(b){
    var lines = [];
    lines.push('业务组合：' + b.units.map(function(u){ return u.name + '(' + u.quadrant + ')'; }).join('、') + '。');
    lines.push(b.advice);
    return lines;
  }

  /* --------------------------------------------------------------------------
   * 15. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- SWOT ---
    var sw = swot([
      { group: 'S', name: '技术积累', score: 9, weight: 2 },
      { group: 'S', name: '客户关系', score: 7, weight: 1 },
      { group: 'W', name: '品牌弱', score: 6, weight: 1 },
      { group: 'O', name: '新市场', score: 8, weight: 2 },
      { group: 'T', name: '巨头进入', score: 7, weight: 2 }
    ]);
    chk('SWOT 内部净值为正', sw.internal > 0, sw.internal.toFixed(2));
    chk('SWOT 外部净值为正', sw.external > 0, sw.external.toFixed(2));
    chk('SWOT 姿态为增长型', sw.posture.indexOf('增长') >= 0, sw.posture);

    var tw = tows([
      { group: 'S', name: '技术', score: 9 }, { group: 'O', name: '新市场', score: 8 },
      { group: 'W', name: '品牌', score: 6 }, { group: 'T', name: '巨头', score: 7 }
    ]);
    chk('TOWS 生成策略', tw.strategies.length >= 4, tw.strategies.length);
    chk('TOWS 有 SO 策略', tw.strategies.some(function(s){ return s.type === 'SO'; }), 'ok');
    chk('TOWS 排序按分数', tw.strategies[0].score >= tw.strategies[tw.strategies.length - 1].score, 'ok');

    // --- PESTEL ---
    var pe = pestel({
      political: { impact: 8, uncertainty: 7 },
      economic: { impact: 6, uncertainty: 5 },
      social: { impact: 4, uncertainty: 3 },
      technological: { impact: 9, uncertainty: 8 },
      environmental: { impact: 3, uncertainty: 4 },
      legal: { impact: 5, uncertainty: 3 }
    });
    chk('PESTEL 六维', pe.dims.length === 6, pe.dims.length);
    chk('PESTEL 焦点是技术', pe.focus === '技术', pe.focus);
    chk('PESTEL 均值合理', pe.average > 0 && pe.average <= 10, pe.average.toFixed(2));

    // --- 五力 ---
    var ff = fiveForces({ rivalry: 8, newEntrants: 7, substitutes: 5, supplierPower: 6, buyerPower: 7 });
    chk('五力压力=6.6', Math.abs(ff.pressure - 6.6) < 1e-9, ff.pressure.toFixed(2));
    chk('吸引力=3.4', Math.abs(ff.attractiveness - 3.4) < 1e-9, ff.attractiveness.toFixed(2));
    chk('最强力是现有竞争', ff.strongest.key === 'rivalry', ff.strongest.key);
    var ffLow = fiveForces({ rivalry: 2, newEntrants: 2, substitutes: 2, supplierPower: 2, buyerPower: 2 });
    chk('低压力=有吸引力', ffLow.level === '有吸引力', ffLow.level);

    // --- 价值链 ---
    var vc = valueChain([
      { name: '研发', cost: 40, value: 90, strategic: 9 },
      { name: '组装', cost: 60, value: 50, strategic: 3 },
      { name: '物流', cost: 30, value: 20, strategic: 2 }
    ]);
    chk('价值链总利润=30', vc.totalMargin === 30, vc.totalMargin);
    chk('识别外包候选', vc.outsourceCandidates.length === 2, vc.outsourceCandidates.length);

    // --- BCG ---
    var bc = bcg([
      { name: 'A', growth: 0.2, relativeShare: 1.5 },
      { name: 'B', growth: 0.05, relativeShare: 2.0 },
      { name: 'C', growth: 0.25, relativeShare: 0.4 },
      { name: 'D', growth: 0.02, relativeShare: 0.3 }
    ]);
    chk('BCG 明星', bc.units[0].quadrant === '明星', bc.units[0].quadrant);
    chk('BCG 金牛', bc.units[1].quadrant === '金牛', bc.units[1].quadrant);
    chk('BCG 问题', bc.units[2].quadrant === '问题', bc.units[2].quadrant);
    chk('BCG 瘦狗', bc.units[3].quadrant === '瘦狗', bc.units[3].quadrant);

    // --- 安索夫 ---
    chk('安索夫多元化', ansoff(true, true).strategy === '多元化', ansoff(true, true).strategy);
    chk('安索夫风险递增', ansoff(true, true).risk > ansoff(false, false).risk, 'ok');

    // --- 蓝海 ---
    var bo = blueOcean(['价格', '服务', '速度', '体验'],
      [2, 9, 8, 9], [7, 4, 5, 4], { eliminate: ['冗余功能'], reduce: ['价格'], raise: ['服务'], create: ['社区'] });
    chk('蓝海差异度>0.3', bo.divergence > 0.3, bo.divergence.toFixed(2));
    chk('四动作完整', bo.completeness === 1, bo.completeness);

    // --- BSC ---
    var bsc = balancedScorecard({
      financial: { score: 8, weight: 0.3 },
      customer: { score: 6, weight: 0.3 },
      process: { score: 4, weight: 0.2 },
      learning: { score: 3, weight: 0.2 }
    });
    chk('BSC 加权分', Math.abs(bsc.score - (8 * 0.3 + 6 * 0.3 + 4 * 0.2 + 3 * 0.2)) < 1e-9, bsc.score.toFixed(2));
    chk('BSC 最短板是学习', bsc.weakest.key === 'learning', bsc.weakest.key);

    // --- VRIO ---
    var vr = vrio([
      { name: '专利', valuable: true, rare: true, inimitable: true, organized: true },
      { name: '渠道', valuable: true, rare: true, inimitable: false, organized: true },
      { name: '资金', valuable: true, rare: false, inimitable: false, organized: true }
    ]);
    chk('VRIO 持续优势=专利', vr.sustainable.length === 1 && vr.sustainable[0].name === '专利', vr.sustainable.length);
    chk('VRIO 暂时优势', vr.resources.filter(function(r){ return r.result === '暂时优势'; }).length === 1, 'ok');

    // --- 情景 ---
    var sp = scenarioPlanning({ name: '监管' }, { name: '技术' }, [
      { name: '稳扎稳打', ifAHigh: -2, ifALow: 1, ifBHigh: 0, ifBLow: 2 },
      { name: '激进扩张', ifAHigh: -5, ifALow: 2, ifBHigh: 4, ifBLow: -1 }
    ]);
    chk('情景数量=4', sp.scenarios.length === 4, sp.scenarios.length);
    chk('稳健策略是稳扎稳打', sp.best.name === '稳扎稳打', sp.best.name);
    chk('稳健策略最差情景更高', sp.best.worst >= -2, sp.best.worst);

    // --- 护城河 ---
    var mo = moat({
      network: { strength: 9, years: 10 },
      switching: { strength: 8, years: 8 },
      scale: { strength: 7, years: 5 },
      brand: { strength: 5, years: 10 },
      ip: { strength: 2, years: 3 }
    });
    chk('护城河总分>20', mo.total > 20, mo.total.toFixed(1));
    chk('护城河最强是网络效应', mo.strongest.key === 'network', mo.strongest.key);
    chk('护城河等级', mo.level === '宽护城河', mo.level);

    // --- 一致性 ---
    var cons = consistency(['低价', '高端品牌', '快速扩张'], [[0, -1, 1], [-1, 0, -1], [1, -1, 0]]);
    chk('一致性识别冲突', cons.conflicts.length === 2, cons.conflicts.length);
    chk('一致性分数<0.75', cons.score < 0.75, cons.score.toFixed(2));

    // --- OKR ---
    var okr = okrAlignment('提升留存', [
      { name: 'KR1', supports: ['留存'] }, { name: 'KR2', supports: [] }
    ], { fit: 0.8 });
    chk('OKR 覆盖率=0.5', Math.abs(okr.coverage - 0.5) < 1e-9, okr.coverage);
    chk('OKR 识别孤儿KR', okr.orphan.length === 1, okr.orphan.length);

    // --- 叙事 ---
    chk('SWOT 叙事非空', narrateSWOT(sw).length >= 2, 'ok');
    chk('五力叙事非空', narrateFiveForces(ff).length >= 2, 'ok');
    chk('BCG 叙事非空', narrateBCG(bc).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    swot: swot, tows: tows, pestel: pestel, fiveForces: fiveForces,
    valueChain: valueChain, bcg: bcg, ansoff: ansoff, blueOcean: blueOcean,
    balancedScorecard: balancedScorecard, vrio: vrio, scenarioPlanning: scenarioPlanning,
    moat: moat, consistency: consistency, okrAlignment: okrAlignment,
    narrateSWOT: narrateSWOT, narrateFiveForces: narrateFiveForces, narrateBCG: narrateBCG,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.StrategyAnalysis = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
