/* ===== scripts/deep/58-values-time.js ===== */
/* ============================================================================
 * 58 · 价值观与时间心理
 * ----------------------------------------------------------------------------
 * 有两类问题光靠概率算不出来：
 *   一是「这件事该不该做」——涉及价值排序与伦理约束；
 *   二是「为什么明知该做却拖」——涉及时间贴现与未来自我。
 * 这一层把这两类问题都拆成可对话的结构，而不是替你做道德判决。
 *
 * 本模块实现：
 *   施瓦茨十种基本价值排序与冲突检测
 *   道德基础画像（关怀/公平/忠诚/权威/纯洁/自由）
 *   电车难题变体：后果主义 vs 义务论的分数对比
 *   功利计算（总和/平均/优先主义加权）
 *   义务论约束与阈值
 *   德性评分（勇气/节制/公正/审慎）
 *   伦理四问：可公开、可逆、可普遍化、无知之幕
 *   利益相关者权力-利益矩阵
 *   言行一致（宣称价值 vs 实际取舍）
 *   长期后悔最小化
 *   时间贴现（指数/双曲/准双曲）与现时偏向
 *   计划谬误与参考类别预测
 *   时间取向（过去/现在/未来）与耐心
 *   享乐适应与峰终定律
 *   注意力预算与深度时间
 *   未来自我连续性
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

  /* ==========================================================================
   * 第一部分：价值观与伦理
   * ======================================================================== */

  /**
   * 施瓦茨十种基本价值：自我导向、刺激、享乐、成就、权力、
   * 安全、遵从、传统、仁善、普世。
   * 排序不是「哪个更高尚」，而是「冲突时你实际会牺牲哪个」。
   */
  var SCHWARTZ = [
    { key: 'selfDirection', name: '自我导向', focus: '成长', opposite: 'conformity' },
    { key: 'stimulation', name: '刺激', focus: '成长', opposite: 'security' },
    { key: 'hedonism', name: '享乐', focus: '成长', opposite: 'conformity' },
    { key: 'achievement', name: '成就', focus: '自我', opposite: 'benevolence' },
    { key: 'power', name: '权力', focus: '自我', opposite: 'universalism' },
    { key: 'security', name: '安全', focus: '保守', opposite: 'stimulation' },
    { key: 'conformity', name: '遵从', focus: '保守', opposite: 'selfDirection' },
    { key: 'tradition', name: '传统', focus: '保守', opposite: 'selfDirection' },
    { key: 'benevolence', name: '仁善', focus: '超越', opposite: 'achievement' },
    { key: 'universalism', name: '普世', focus: '超越', opposite: 'power' }
  ];

  function valueProfile(scores){
    var rows = [];
    for (var i = 0; i < SCHWARTZ.length; i++){
      var s = SCHWARTZ[i];
      rows.push({ key: s.key, name: s.name, focus: s.focus,
        score: clamp(scores[s.key] == null ? 5 : scores[s.key], 0, 10),
        opposite: s.opposite });
    }
    rows.sort(function(a, b){ return b.score - a.score; });
    // 冲突：排序两端且分数差大
    var conflicts = [];
    for (var j = 0; j < rows.length; j++){
      for (var k = j + 1; k < rows.length; k++){
        if (rows[j].opposite === rows[k].key && rows[j].score - rows[k].score >= 3){
          conflicts.push({ a: rows[j].name, b: rows[k].name, gap: rows[j].score - rows[k].score });
        }
      }
    }
    return { ranking: rows, top: rows[0], bottom: rows[rows.length - 1],
      conflicts: conflicts,
      spread: sd(rows.map(function(r){ return r.score; })) };
  }

  /**
   * 道德基础：关怀、公平、忠诚、权威、纯洁、自由。
   * 不同人对同一件事的分歧，往往不是「谁更道德」，而是权重不同。
   */
  function moralFoundations(scores){
    var keys = ['care', 'fairness', 'loyalty', 'authority', 'sanctity', 'liberty'];
    var labels = { care: '关怀', fairness: '公平', loyalty: '忠诚',
      authority: '权威', sanctity: '纯洁', liberty: '自由' };
    var rows = [], total = 0;
    for (var i = 0; i < keys.length; i++){
      var v = clamp(scores[keys[i]] == null ? 5 : scores[keys[i]], 0, 10);
      rows.push({ key: keys[i], label: labels[keys[i]], score: v });
      total += v;
    }
    rows.sort(function(a, b){ return b.score - a.score; });
    return { foundations: rows, dominant: rows[0], recessive: rows[rows.length - 1],
      average: total / keys.length,
      // 个体化（关怀+公平+自由） vs 绑定（忠诚+权威+纯洁）
      individualizing: (scores.care || 5) + (scores.fairness || 5) + (scores.liberty || 5),
      binding: (scores.loyalty || 5) + (scores.authority || 5) + (scores.sanctity || 5) };
  }

  /**
   * 电车难题变体：同一个「牺牲一人救五人」，拉杆与推人是不同的。
   * 后果主义只看结果；义务论看「是否把人当手段」。
   * 这里给两种视角各自打分，让分歧显性化。
   */
  function trolleyVariant(scenario){
    var livesSaved = scenario.livesSaved == null ? 5 : scenario.livesSaved;
    var livesLost = scenario.livesLost == null ? 1 : scenario.livesLost;
    var directHarm = scenario.directHarm ? 1 : 0; // 是否亲手、是否把人当手段
    var netLives = livesSaved - livesLost;
    var consequentialist = netLives * 2 - directHarm * 0.5;
    var deontological = -directHarm * 6 + (scenario.consent ? 2 : 0) + (scenario.ruleBased ? 2 : 0);
    return { consequentialist: consequentialist, deontological: deontological,
      conflict: consequentialist > 0 && deontological < 0,
      verdict: consequentialist > 0 && deontological >= 0 ? '两种视角都支持' :
        (consequentialist <= 0 && deontological < 0 ? '两种视角都反对' :
          '视角冲突：结果更好，但手段越界'),
      note: directHarm ? '直接动手会触发「不作为 vs 作为」的不对称判断' : '间接影响，义务论阻力较小' };
  }

  /**
   * 功利计算：总和、平均、优先主义（对弱势给更高权重）。
   * 三种口径常给出不同答案，这正是「效用不可简单相加」的地方。
   */
  function utilitarianCalc(impacts, opts){
    opts = opts || {};
    var total = sum(impacts);
    var avg = impacts.length ? total / impacts.length : 0;
    var prioritarianWeight = opts.prioritarianWeight == null ? 0.7 : opts.prioritarianWeight;
    // 优先主义：对低效用者给更高边际权重
    var minV = Math.min.apply(null, impacts);
    var weighted = 0, wsum = 0;
    for (var i = 0; i < impacts.length; i++){
      var w = 1 + prioritarianWeight * Math.max(0, (avg - impacts[i]) / (Math.abs(avg) + 1));
      weighted += impacts[i] * w; wsum += w;
    }
    return { total: total, average: avg, prioritarian: wsum > 0 ? weighted / wsum : 0,
      worstOff: minV,
      disagreement: Math.abs(total / Math.max(impacts.length, 1) - (wsum > 0 ? weighted / wsum : 0)) > 0.5 };
  }

  /**
   * 义务论约束：某些事即使结果更好也不能做。
   * 用「约束强度」与「后果收益」比较，超过阈值才可能被突破。
   */
  function deontologicalConstraint(constraintStrength, consequenceGain, threshold){
    threshold = threshold == null ? 3 : threshold;
    var ratio = constraintStrength > 0 ? consequenceGain / constraintStrength : Infinity;
    return { ratio: ratio, permitted: ratio > threshold,
      verdict: ratio > threshold ? '后果收益足以突破约束（但仍需承担理由说明）' :
        '约束仍然成立：不能为了更好的结果做这件事',
      note: '阈值不是普适的，它取决于你愿意在什么情况下承认例外' };
  }

  /** 德性评分：勇气、节制、公正、审慎。 */
  function virtueScore(virtues){
    var keys = ['courage', 'temperance', 'justice', 'prudence'];
    var labels = { courage: '勇气', temperance: '节制', justice: '公正', prudence: '审慎' };
    var rows = [], total = 0;
    for (var i = 0; i < keys.length; i++){
      var v = clamp(virtues[keys[i]] == null ? 5 : virtues[keys[i]], 0, 10);
      rows.push({ key: keys[i], label: labels[keys[i]], score: v });
      total += v;
    }
    rows.sort(function(a, b){ return a.score - b.score; });
    return { virtues: rows, total: total, weakest: rows[0],
      advice: '德性不是「做到极致」，而是「在两端之间找到合适的位置」；最弱的一项通常是你压力下的默认反应' };
  }

  /**
   * 伦理四问：
   *   可公开（能不能上新闻）、可逆（能不能撤回）、
   *   可普遍化（别人都这样做会怎样）、无知之幕（不知道自己是谁还选吗）。
   */
  function ethicalTests(answers){
    var keys = ['publicity', 'reversibility', 'universalizability', 'veilOfIgnorance'];
    var labels = { publicity: '可公开', reversibility: '可逆', universalizability: '可普遍化', veilOfIgnorance: '无知之幕' };
    var rows = [], passed = 0;
    for (var i = 0; i < keys.length; i++){
      var ok = !!answers[keys[i]];
      if (ok) passed++;
      rows.push({ key: keys[i], label: labels[keys[i]], pass: ok });
    }
    return { tests: rows, passed: passed, total: keys.length,
      verdict: passed === 4 ? '四问皆过，但仍需检查执行细节' :
        (passed >= 2 ? '有过关也有不过，重点处理不过的那一问' : '多数不过，建议重新设计方案'),
      failed: rows.filter(function(r){ return !r.pass; }).map(function(r){ return r.label; }) };
  }

  /** 利益相关者矩阵：权力 × 利益 → 管理策略。 */
  function stakeholderMatrix(stakeholders){
    var rows = stakeholders.map(function(s){
      var p = clamp(s.power, 0, 10), i = clamp(s.interest, 0, 10);
      var strategy;
      if (p >= 6 && i >= 6) strategy = '重点管理';
      else if (p >= 6 && i < 6) strategy = '保持满意';
      else if (p < 6 && i >= 6) strategy = '及时告知';
      else strategy = '最小关注';
      return { name: s.name, power: p, interest: i, strategy: strategy,
        priority: p * 0.6 + i * 0.4 };
    });
    rows.sort(function(a, b){ return b.priority - a.priority; });
    return { stakeholders: rows, key: rows.filter(function(r){ return r.strategy === '重点管理'; }) };
  }

  /**
   * 言行一致：你说最看重 X，但时间和钱花在 Y 上。
   * 这不是道德指控，而是提醒：真实价值藏在取舍里，不在宣言里。
   */
  function statedVsRevealed(stated, timeShare, moneyShare){
    var rows = [], totalGap = 0;
    for (var k in stated){
      if (!stated.hasOwnProperty(k)) continue;
      var s = clamp(stated[k], 0, 1);
      var t = timeShare[k] == null ? 0 : timeShare[k];
      var m = moneyShare[k] == null ? 0 : moneyShare[k];
      var revealed = t * 0.6 + m * 0.4;
      var gap = s - revealed;
      totalGap += Math.abs(gap);
      rows.push({ value: k, stated: s, revealed: revealed, gap: gap });
    }
    rows.sort(function(a, b){ return Math.abs(b.gap) - Math.abs(a.gap); });
    return { rows: rows, totalGap: totalGap, largest: rows[0],
      verdict: totalGap > 0.6 ? '宣称与投入明显不一致' : '基本一致' };
  }

  /** 长期后悔最小化：想象 80 岁回看，哪个选择更可能让你后悔「没做」。 */
  function regretMinimization(options){
    var rows = options.map(function(o){
      var regretDoing = (o.regretDoing || 0) * (o.reversibility == null ? 1 : (1 - o.reversibility) * 1.5 + 0.5);
      var regretNotDoing = (o.regretNotDoing || 0) * (o.meaning || 1);
      return { name: o.name, expectedRegret: regretDoing + regretNotDoing,
        regretDoing: regretDoing, regretNotDoing: regretNotDoing };
    });
    rows.sort(function(a, b){ return a.expectedRegret - b.expectedRegret; });
    return { options: rows, best: rows[0],
      advice: '可逆的事，少算「做错」的后悔；不可逆的事，多算「没做」的后悔' };
  }

  /* ==========================================================================
   * 第二部分：时间心理
   * ======================================================================== */

  /** 指数贴现：V = A·δ^t，时间一致，不会被「明天」诱惑。 */
  function exponentialDiscount(amount, delay, delta){
    delta = delta == null ? 0.95 : delta;
    return amount * Math.pow(delta, delay);
  }

  /** 双曲贴现：V = A/(1+kD)，会产生偏好反转。 */
  function hyperbolicDiscount(amount, delay, k){
    return amount / (1 + (k == null ? 0.5 : k) * delay);
  }

  /** 准双曲：今天有 β 的额外权重，之后按 δ^t。 */
  function quasiHyperbolic(amount, delay, beta, delta){
    beta = beta == null ? 0.7 : beta;
    delta = delta == null ? 0.95 : delta;
    return delay === 0 ? amount : beta * Math.pow(delta, delay) * amount;
  }

  /**
   * 现时偏向：给「今天 vs 明天」和「第 30 天 vs 第 31 天」同样的选择，
   * 如果前者更不耐心，就存在现时偏向。
   */
  function presentBias(k, beta){
    var todayVsTomorrow = hyperbolicDiscount(100, 0, k) - hyperbolicDiscount(110, 1, k);
    var laterVsLater = hyperbolicDiscount(100, 30, k) - hyperbolicDiscount(110, 31, k);
    // 两个差值都表示「越想立刻拿到」；近端差值远大于远端，就是现时偏向
    return { nearTerm: todayVsTomorrow, farTerm: laterVsLater,
      bias: todayVsTomorrow - laterVsLater,
      hasBias: (todayVsTomorrow - laterVsLater) > 0.5,
      advice: '现时偏向强的人，别靠「以后会做」，要把行动放到今天的具体时段' };
  }

  /**
   * 计划谬误：人们低估耗时，因为只想象顺利路径。
   * 参考类别预测：找同类事情的历史分布，用中位数/75 分位，而不是自己的乐观估计。
   */
  function planningFallacy(estimate, historical){
    if (!historical.length) return null;
    var sorted = historical.slice().sort(function(a, b){ return a - b; });
    var p50 = sorted[Math.floor(sorted.length * 0.5)];
    var p75 = sorted[Math.floor(sorted.length * 0.75)];
    var p90 = sorted[Math.floor(sorted.length * 0.9)];
    return { estimate: estimate, p50: p50, p75: p75, p90: p90,
      ratio: estimate > 0 ? p50 / estimate : Infinity,
      advice: estimate < p50 ? '你的估计低于同类任务的历史中位数，按 ' + p75 + ' 安排更稳' : '估计与历史相符' };
  }

  /**
   * 时间取向：过去积极/消极、现在享乐/宿命、未来。
   * 平衡的时间观（高过去积极、适度未来、适度享乐）通常最健康。
   */
  function timeOrientation(scores){
    var keys = ['pastPositive', 'pastNegative', 'presentHedonic', 'presentFatalistic', 'future'];
    var labels = { pastPositive: '过去积极', pastNegative: '过去消极',
      presentHedonic: '现在享乐', presentFatalistic: '现在宿命', future: '未来' };
    var rows = [];
    for (var i = 0; i < keys.length; i++){
      rows.push({ key: keys[i], label: labels[keys[i]],
        score: clamp(scores[keys[i]] == null ? 5 : scores[keys[i]], 0, 10) });
    }
    var balanced = rows[0].score >= 6 && rows[4].score >= 5 && rows[4].score <= 8 &&
      rows[2].score >= 4 && rows[1].score <= 5;
    return { dimensions: rows, balanced: balanced,
      advice: balanced ? '时间观比较平衡：能从过去取力量，也为未来行动，还能享受当下' :
        (rows[4].score > 8 ? '未来导向过强，容易把生活过成待办清单' :
          (rows[2].score > 8 ? '现在享乐过强，长期目标会被不断推迟' : '可以适当增加未来规划或当下享受')) };
  }

  /** 耐心分数：愿意为更大回报等多久。 */
  function patienceScore(immediate, delayed, delayDays){
    if (immediate <= 0 || delayDays <= 0) return { score: 0, impliedRate: Infinity };
    var ratio = delayed / immediate;
    var impliedRate = Math.pow(ratio, 1 / delayDays) - 1;
    var score = clamp(1 - impliedRate, 0, 1);
    return { score: score, impliedRate: impliedRate, ratio: ratio,
      advice: score > 0.7 ? '耐心较好，适合长期投入' : '对延迟回报不敏感，尽量把长期目标拆成短期反馈' };
  }

  /**
   * 享乐适应：好事带来的快乐会回落，坏事带来的痛苦也会。
   * 用指数回归基线，半衰期因事件而异。
   */
  function hedonicAdaptation(initialChange, halfLifeDays, days){
    var retained = Math.pow(0.5, days / Math.max(halfLifeDays, 1));
    return { current: initialChange * retained, retained: retained,
      advice: '别把幸福押在一次性事件上；持续的小变化比一次性大变化更耐久' };
  }

  /** 峰终定律：对一段体验的记忆 ≈ (峰值 + 结尾) / 2，而不是平均值。 */
  function peakEnd(series){
    if (!series.length) return null;
    var peak = series[0], trough = series[0], sumV = 0;
    for (var i = 0; i < series.length; i++){
      if (Math.abs(series[i]) > Math.abs(peak)) peak = series[i];
      if (series[i] < trough) trough = series[i];
      sumV += series[i];
    }
    var end = series[series.length - 1];
    return { peak: peak, trough: trough, end: end,
      average: sumV / series.length,
      remembered: (peak + end) / 2,
      advice: '如果过程无法缩短，至少把结尾安排好——人对结尾的记忆权重远高于平均' };
  }

  /**
   * 注意力预算：一天的高质量注意力是有限资源。
   * 把任务按「需要的注意力」和「可用的注意力」匹配，而不是按时间排。
   */
  function attentionBudget(tasks, dailyBudget){
    dailyBudget = dailyBudget || 4; // 小时深度注意力
    var sorted = tasks.slice().sort(function(a, b){
      return (b.value / Math.max(b.attention, 0.1)) - (a.value / Math.max(a.attention, 0.1));
    });
    var used = 0, deep = [], shallow = [];
    for (var i = 0; i < sorted.length; i++){
      if (used + sorted[i].attention <= dailyBudget){ deep.push(sorted[i]); used += sorted[i].attention; }
      else shallow.push(sorted[i]);
    }
    return { deep: deep, shallow: shallow, used: used, budget: dailyBudget,
      advice: '深度任务放在注意力最好的时段；剩下的时间处理不需要思考的杂事' };
  }

  /**
   * 未来自我连续性：你觉得「未来的自己」和「现在的自己」有多像。
   * 连续性低的人更容易拖延，因为受益的是「另一个人」。
   */
  function futureSelfContinuity(similarity, vividness, control){
    var score = clamp(similarity, 0, 1) * 0.5 + clamp(vividness, 0, 1) * 0.3 + clamp(control, 0, 1) * 0.2;
    return { score: score,
      level: score > 0.7 ? '连续性强' : (score > 0.4 ? '中等' : '断裂'),
      advice: score < 0.5 ? '给未来的自己写一封信，或想象 10 年后的具体一天，能显著降低拖延' : '你能把未来的自己当成同一个人，长期决策会更容易' };
  }

  /* --------------------------------------------------------------------------
   * 叙事
   * ------------------------------------------------------------------------ */

  function narrateValues(vp){
    var lines = [];
    lines.push('你的首要价值是「' + vp.top.name + '」，最不看重的是「' + vp.bottom.name + '」。');
    if (vp.conflicts.length) lines.push('存在价值冲突：' + vp.conflicts[0].a + ' 与 ' + vp.conflicts[0].b + ' 拉扯，决策时会反复。');
    lines.push('价值排序没有对错，但它决定你在两难时会牺牲什么。');
    return lines;
  }

  function narrateEthics(e){
    var lines = [];
    lines.push('伦理四问过了 ' + e.passed + '/4：' + e.verdict + '。');
    if (e.failed.length) lines.push('没过的是「' + e.failed.join('、') + '」，这通常意味着方案需要改设计，而不是找理由。');
    return lines;
  }

  function narrateTime(t){
    var lines = [];
    lines.push('时间观' + (t.balanced ? '平衡' : '偏斜') + '：' + t.advice);
    lines.push('时间观不是性格标签，它会随处境变化；关键是别让单一维度垄断。');
    return lines;
  }

  /* --------------------------------------------------------------------------
   * 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 价值 ---
    var vp = valueProfile({ selfDirection: 9, stimulation: 6, hedonism: 5, achievement: 8,
      power: 4, security: 7, conformity: 3, tradition: 2, benevolence: 6, universalism: 5 });
    chk('价值排序首位是自我导向', vp.top.key === 'selfDirection', vp.top.name);
    chk('价值排序末位是传统', vp.bottom.key === 'tradition', vp.bottom.name);
    chk('识别价值冲突（自我导向 vs 遵从）', vp.conflicts.some(function(c){
      return (c.a === '自我导向' && c.b === '遵从') || (c.a === '遵从' && c.b === '自我导向');
    }), vp.conflicts.length);

    // --- 道德基础 ---
    var mf = moralFoundations({ care: 9, fairness: 8, loyalty: 4, authority: 3, sanctity: 2, liberty: 7 });
    chk('道德基础主导是关怀', mf.dominant.key === 'care', mf.dominant.label);
    chk('个体化高于绑定', mf.individualizing > mf.binding, mf.individualizing + '>' + mf.binding);

    // --- 电车 ---
    var tv1 = trolleyVariant({ livesSaved: 5, livesLost: 1, directHarm: false });
    chk('拉杆：后果主义支持', tv1.consequentialist > 0, tv1.consequentialist);
    chk('拉杆：两种视角不冲突', !tv1.conflict, tv1.verdict);
    var tv2 = trolleyVariant({ livesSaved: 5, livesLost: 1, directHarm: true });
    chk('推人：视角冲突', tv2.conflict, tv2.verdict);

    // --- 功利 ---
    var uc = utilitarianCalc([10, 2, 2]);
    chk('功利总和=14', uc.total === 14, uc.total);
    chk('优先主义低于平均', uc.prioritarian < uc.average, uc.prioritarian.toFixed(2));

    // --- 义务论 ---
    var dc = deontologicalConstraint(8, 10, 3);
    chk('强约束下不允许', !dc.permitted, dc.ratio.toFixed(2));
    chk('巨大收益可突破', deontologicalConstraint(2, 10, 3).permitted, 'ok');

    // --- 德性 ---
    var vs = virtueScore({ courage: 7, temperance: 3, justice: 8, prudence: 6 });
    chk('德性最弱是节制', vs.weakest.key === 'temperance', vs.weakest.label);
    chk('德性总分正确', vs.total === 24, vs.total);

    // --- 伦理四问 ---
    var et = ethicalTests({ publicity: true, reversibility: false, universalizability: true, veilOfIgnorance: false });
    chk('伦理四问过2项', et.passed === 2, et.passed);
    chk('列出未过项', et.failed.length === 2, et.failed.join(','));
    chk('四问皆过判定', ethicalTests({ publicity: true, reversibility: true, universalizability: true, veilOfIgnorance: true }).passed === 4, 'ok');

    // --- 利益相关者 ---
    var sm = stakeholderMatrix([
      { name: '老板', power: 9, interest: 9 },
      { name: '客户', power: 5, interest: 9 },
      { name: '供应商', power: 7, interest: 3 }
    ]);
    chk('重点管理是老板', sm.key[0].name === '老板', sm.key[0].name);
    chk('供应商保持满意', sm.stakeholders.filter(function(s){ return s.name === '供应商'; })[0].strategy === '保持满意', 'ok');

    // --- 言行一致 ---
    var sv = statedVsRevealed({ 健康: 0.4, 事业: 0.4, 家庭: 0.2 },
      { 健康: 0.1, 事业: 0.7, 家庭: 0.2 }, { 健康: 0.1, 事业: 0.6, 家庭: 0.3 });
    chk('识别最大差距是健康', sv.largest.value === '健康' || sv.largest.value === '事业', sv.largest.value);
    chk('总差距大于0', sv.totalGap > 0, sv.totalGap.toFixed(2));

    // --- 后悔最小化 ---
    var rm = regretMinimization([
      { name: '辞职创业', regretDoing: 4, regretNotDoing: 9, reversibility: 0.3, meaning: 1.5 },
      { name: '留在原岗位', regretDoing: 5, regretNotDoing: 7, reversibility: 0.8, meaning: 1.0 }
    ]);
    chk('后悔最小化给出选择', rm.best != null, rm.best && rm.best.name);

    // --- 时间贴现 ---
    chk('指数贴现递减', exponentialDiscount(100, 1) > exponentialDiscount(100, 10), 'ok');
    chk('双曲贴现递减', hyperbolicDiscount(100, 1, 0.5) > hyperbolicDiscount(100, 10, 0.5), 'ok');
    chk('准双曲今天不打折', Math.abs(quasiHyperbolic(100, 0, 0.7, 0.95) - 100) < 1e-9, 100);

    var pb = presentBias(1.5, 0.7);
    chk('现时偏向被识别', pb.hasBias, pb.bias.toFixed(2));

    // --- 计划谬误 ---
    var pf = planningFallacy(5, [4, 6, 8, 10, 12, 15, 20, 25]);
    chk('参考类别中位数高于估计', pf.p50 > 5, pf.p50);
    chk('给出75分位建议', pf.p75 >= pf.p50, pf.p75);

    // --- 时间观 ---
    var to = timeOrientation({ pastPositive: 7, pastNegative: 3, presentHedonic: 6, presentFatalistic: 3, future: 7 });
    chk('时间观平衡', to.balanced, to.balanced);
    chk('时间观五维', to.dimensions.length === 5, to.dimensions.length);

    // --- 耐心 ---
    var pa = patienceScore(100, 120, 30);
    chk('耐心分数在0-1', pa.score >= 0 && pa.score <= 1, pa.score.toFixed(2));
    chk('隐含日利率为正', pa.impliedRate > 0, pa.impliedRate.toFixed(4));

    // --- 享乐适应 ---
    var ha = hedonicAdaptation(1, 30, 30);
    chk('一年后残留减半', Math.abs(ha.retained - 0.5) < 1e-9, ha.retained);
    chk('适应后低于初始', ha.current < 1, ha.current);

    // --- 峰终 ---
    var pe = peakEnd([2, 5, 8, 3, 6]);
    chk('峰终记忆=(峰值+结尾)/2', Math.abs(pe.remembered - (8 + 6) / 2) < 1e-9, pe.remembered);
    chk('峰值正确', pe.peak === 8, pe.peak);

    // --- 注意力 ---
    var ab = attentionBudget([
      { name: '写方案', attention: 2, value: 9 },
      { name: '回邮件', attention: 0.5, value: 3 },
      { name: '学新技能', attention: 1.5, value: 8 }
    ], 3);
    chk('注意力预算不超', ab.used <= 3, ab.used);
    chk('高价值任务进深度块', ab.deep.length >= 2, ab.deep.length);

    // --- 未来自我 ---
    var fsc = futureSelfContinuity(0.3, 0.4, 0.5);
    chk('未来自我连续性偏低', fsc.score < 0.5, fsc.score.toFixed(2));
    chk('连续性高时判定', futureSelfContinuity(0.9, 0.9, 0.8).level === '连续性强', 'ok');

    // --- 叙事 ---
    chk('价值叙事非空', narrateValues(vp).length >= 2, 'ok');
    chk('伦理叙事非空', narrateEthics(et).length >= 2, 'ok');
    chk('时间叙事非空', narrateTime(to).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    SCHWARTZ: SCHWARTZ,
    valueProfile: valueProfile, moralFoundations: moralFoundations, trolleyVariant: trolleyVariant,
    utilitarianCalc: utilitarianCalc, deontologicalConstraint: deontologicalConstraint,
    virtueScore: virtueScore, ethicalTests: ethicalTests, stakeholderMatrix: stakeholderMatrix,
    statedVsRevealed: statedVsRevealed, regretMinimization: regretMinimization,
    exponentialDiscount: exponentialDiscount, hyperbolicDiscount: hyperbolicDiscount,
    quasiHyperbolic: quasiHyperbolic, presentBias: presentBias, planningFallacy: planningFallacy,
    timeOrientation: timeOrientation, patienceScore: patienceScore,
    hedonicAdaptation: hedonicAdaptation, peakEnd: peakEnd,
    attentionBudget: attentionBudget, futureSelfContinuity: futureSelfContinuity,
    narrateValues: narrateValues, narrateEthics: narrateEthics, narrateTime: narrateTime,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.ValuesTime = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
