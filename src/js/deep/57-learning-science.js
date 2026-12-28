/* ===== scripts/deep/57-learning-science.js ===== */
/* ============================================================================
 * 57 · 学习科学：把「学过」变成「记得住、用得出」
 * ----------------------------------------------------------------------------
 * 学习最大的错觉是「看懂了」。看懂只是加工流畅，不等于能在需要时提取。
 * 这一层围绕「提取」和「间隔」建模：什么时候复习、复习多久、
 * 以及怎么判断自己是真的会了。
 *
 * 本模块实现：
 *   遗忘曲线（指数/幂律）与复习后的稳定性提升
 *   SM-2 间隔重复算法（EF、interval、quality）
 *   FSRS 简化版（难度、稳定性、可提取性）
 *   考前最优复习排程（按到期紧急度与分值）
 *   项目反应理论：Rasch/2PL、能力 MLE、题目信息量、测验信息
 *   自适应测验（CAT）选题
 *   知识图谱：先修关系、拓扑学习顺序、掌握度传播
 *   刻意练习模型（时间 × 反馈 × 难度匹配）
 *   元认知校准：预测 vs 实际、Brier 分数、过度自信
 *   交错练习 vs 块状练习
 *   测试效应与间隔效应增益
 *   认知负荷（内在/外在/相关）
 *   练习幂律曲线 T = a·N^(-b)
 *   技能衰减与再学习
 *   考试时间分配（按边际得分）
 * ========================================================================== */
(function(root){
  'use strict';

  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }

  /* --------------------------------------------------------------------------
   * 1. 遗忘与复习
   * ------------------------------------------------------------------------ */

  /** 指数遗忘：R = exp(-t/S)，S 为记忆稳定性（天）。 */
  function forgettingCurve(elapsedDays, stability){
    if (stability <= 0) return 0;
    return Math.exp(-elapsedDays / stability);
  }

  /** 幂律遗忘：R = (1 + t/S)^(-d)，长尾比指数更接近真实数据。 */
  function powerForgetting(elapsedDays, stability, decay){
    decay = decay == null ? 0.5 : decay;
    return Math.pow(1 + elapsedDays / Math.max(stability, 1e-6), -decay);
  }

  /** 复习后的稳定性提升：难度越低、复习质量越高，稳定性涨得越多。 */
  function stabilityAfterReview(stability, quality, difficulty){
    var q = clamp(quality, 0, 5);
    var d = clamp(difficulty == null ? 5 : difficulty, 1, 10);
    var gain = 1 + (q / 5) * (1.8 - 0.1 * d);
    return Math.max(0.5, stability * gain);
  }

  /**
   * SM-2：SuperMemo 第二代算法。
   * EF（易度因子）随表现调整，间隔按 EF 增长。
   * quality < 3 视为遗忘，重新从 1 天开始。
   */
  function sm2(reviews){
    var ef = 2.5, interval = 1, repetition = 0, schedule = [];
    for (var i = 0; i < reviews.length; i++){
      var q = clamp(reviews[i].quality, 0, 5);
      if (q < 3){
        repetition = 0;
        interval = 1;
      } else {
        if (repetition === 0) interval = 1;
        else if (repetition === 1) interval = 6;
        else interval = Math.round(interval * ef);
        repetition++;
      }
      ef = Math.max(1.3, ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
      schedule.push({ review: i + 1, quality: q, interval: interval,
        ef: ef, dueDay: (schedule.length ? schedule[schedule.length - 1].dueDay : 0) + interval });
    }
    return { schedule: schedule, finalEF: ef, finalInterval: interval };
  }

  /**
   * FSRS 简化版：把记忆拆成 D（难度）、S（稳定性）、R（可提取性）。
   * 复习时先算 R，再按 R 与评分更新 D 与 S。
   * 与 SM-2 的区别：它显式建模「在什么时候复习最划算」。
   */
  function fsrs(reviews, opts){
    opts = opts || {};
    var D = 5, S = 3, day = 0, out = [];
    for (var i = 0; i < reviews.length; i++){
      var r = reviews[i];
      var elapsed = r.day - day;
      var R = forgettingCurve(elapsed, S);
      var grade = clamp(r.grade, 1, 4); // 1 again, 2 hard, 3 good, 4 easy
      // 难度更新：评分越低越难
      D = clamp(D + (3 - grade) * 0.8, 1, 10);
      // 稳定性更新：记住时按 (1-R) 给额外增益，忘记时重置
      if (grade === 1){
        S = Math.max(0.5, S * 0.35);
      } else {
        var bonus = grade === 4 ? 1.3 : (grade === 3 ? 1.0 : 0.8);
        S = S * (1 + (11 - D) * 0.12 * (1 - R) * bonus);
      }
      day = r.day;
      var nextInterval = Math.max(1, Math.round(S * Math.log(1 / 0.9)));
      out.push({ day: day, grade: grade, R: R, D: D, S: S, nextInterval: nextInterval });
    }
    return { reviews: out, difficulty: D, stability: S,
      nextDue: day + Math.max(1, Math.round(S * Math.log(1 / 0.9))) };
  }

  /**
   * 考前复习排程：时间有限时，优先复习「到期最久 × 分值最高 × 提升空间最大」的卡片。
   * 贪心即可，因为每张卡的边际收益递减。
   */
  function examSchedule(cards, daysLeft, minutesPerDay){
    var pool = cards.map(function(c){
      var overdue = Math.max(0, (c.lastReview || 0) + (c.interval || 1) - daysLeft);
      var urgency = 1 + overdue / Math.max(1, c.interval || 1);
      var roi = (c.weight || 1) * urgency * (1 - (c.mastery || 0.5));
      return { name: c.name, minutes: c.minutes || 10, roi: roi,
        urgency: urgency, mastery: c.mastery || 0.5 };
    });
    pool.sort(function(a, b){ return b.roi - a.roi; });
    var capacity = daysLeft * minutesPerDay, used = 0, chosen = [];
    for (var i = 0; i < pool.length; i++){
      if (used + pool[i].minutes <= capacity){ chosen.push(pool[i]); used += pool[i].minutes; }
    }
    return { chosen: chosen, usedMinutes: used, capacity: capacity,
      skipped: pool.filter(function(p){ return chosen.indexOf(p) < 0; }),
      advice: chosen.length ? '先攻「到期久 + 分值高 + 还没掌握」的，不要按章节顺序平均用力' : '时间不够，先保高权重项' };
  }

  /* --------------------------------------------------------------------------
   * 2. IRT
   * ------------------------------------------------------------------------ */

  /** Rasch（1PL）：P(答对) = 1/(1+exp(-(θ-b)))。 */
  function raschProb(theta, b){
    return 1 / (1 + Math.exp(-(theta - b)));
  }

  /** 2PL：加区分度 a。 */
  function irt2PL(theta, a, b){
    return 1 / (1 + Math.exp(-a * (theta - b)));
  }

  /** 题目信息量：I(θ) = a²P(1-P)。 */
  function itemInformation(theta, a, b){
    var p = irt2PL(theta, a, b);
    return a * a * p * (1 - p);
  }

  /** 能力 MLE：牛顿迭代，把观测作答的似然最大化。 */
  function estimateAbility(responses, items, opts){
    opts = opts || {};
    var theta = opts.theta0 == null ? 0 : opts.theta0;
    for (var it = 0; it < 60; it++){
      var grad = 0, info = 0;
      for (var i = 0; i < responses.length; i++){
        var a = items[i].a == null ? 1 : items[i].a;
        var b = items[i].b;
        var p = irt2PL(theta, a, b);
        var x = responses[i];
        grad += a * (x - p);
        info += itemInformation(theta, a, b);
      }
      if (info < 1e-9) break;
      var step = grad / info;
      theta += step;
      theta = clamp(theta, -6, 6);
      if (Math.abs(step) < 1e-6) break;
    }
    var se = 0;
    for (var j = 0; j < responses.length; j++){
      var a2 = items[j].a == null ? 1 : items[j].a;
      se += itemInformation(theta, a2, items[j].b);
    }
    return { theta: theta, se: se > 0 ? 1 / Math.sqrt(se) : Infinity };
  }

  /** 测验信息函数：所有题目信息量之和，越大测量越准。 */
  function testInformation(theta, items){
    var total = 0, curve = [];
    for (var i = 0; i < items.length; i++){
      var a = items[i].a == null ? 1 : items[i].a;
      total += itemInformation(theta, a, items[i].b);
      curve.push({ item: i, info: itemInformation(theta, a, items[i].b) });
    }
    return { total: total, se: total > 0 ? 1 / Math.sqrt(total) : Infinity, curve: curve };
  }

  /** CAT：每次挑当前能力估计下信息量最大的题。 */
  function catSelect(theta, available){
    var best = null, bestInfo = -1;
    for (var i = 0; i < available.length; i++){
      var a = available[i].a == null ? 1 : available[i].a;
      var info = itemInformation(theta, a, available[i].b);
      if (info > bestInfo){ bestInfo = info; best = available[i]; }
    }
    return { item: best, info: bestInfo };
  }

  /* --------------------------------------------------------------------------
   * 3. 知识图谱
   * ------------------------------------------------------------------------ */

  /**
   * 学习顺序：先修关系决定拓扑序。
   * 同一层内按「基础度」（被多少后续节点依赖）排序，先打地基。
   */
  function learningOrder(nodes, prereqs){
    var indeg = {}, adj = {}, i;
    for (i = 0; i < nodes.length; i++){ indeg[nodes[i]] = 0; adj[nodes[i]] = []; }
    for (i = 0; i < prereqs.length; i++){
      var e = prereqs[i];
      adj[e[0]].push(e[1]);
      indeg[e[1]]++;
    }
    var queue = [], order = [];
    for (var k in indeg) if (indeg.hasOwnProperty(k) && indeg[k] === 0) queue.push(k);
    while (queue.length){
      queue.sort(function(a, b){ return (adj[b] || []).length - (adj[a] || []).length; });
      var u = queue.shift();
      order.push(u);
      for (var j = 0; j < (adj[u] || []).length; j++){
        if (--indeg[adj[u][j]] === 0) queue.push(adj[u][j]);
      }
    }
    return { order: order, complete: order.length === nodes.length,
      cycles: order.length !== nodes.length };
  }

  /** 掌握度传播：掌握一个节点，会部分提升它的后继（迁移）。 */
  function masteryPropagation(nodes, prereqs, initial, transferRate){
    transferRate = transferRate == null ? 0.3 : transferRate;
    var mastery = {};
    for (var i = 0; i < nodes.length; i++) mastery[nodes[i]] = initial[nodes[i]] || 0;
    var order = learningOrder(nodes, prereqs).order;
    for (var k = 0; k < order.length; k++){
      var node = order[k];
      // 后继获得部分迁移，但受自身先修完成度限制
      for (var p = 0; p < prereqs.length; p++){
        if (prereqs[p][0] !== node) continue;
        var child = prereqs[p][1];
        mastery[child] = clamp(mastery[child] + transferRate * mastery[node] * 0.5, 0, 1);
      }
    }
    var avg = 0, count = 0;
    for (var m in mastery) if (mastery.hasOwnProperty(m)){ avg += mastery[m]; count++; }
    return { mastery: mastery, average: count ? avg / count : 0 };
  }

  /* --------------------------------------------------------------------------
   * 4. 练习与负荷
   * ------------------------------------------------------------------------ */

  /**
   * 刻意练习：有效练习量 = 时间 × 专注 × 反馈质量 × 难度匹配。
   * 难度太低的重复不产生进步，太难则只剩挫败。
   */
  function deliberatePractice(hours, focus, feedback, difficultyMatch){
    var effective = hours * clamp(focus, 0, 1) * clamp(feedback, 0, 1) * clamp(difficultyMatch, 0, 1);
    return { effectiveHours: effective, rawHours: hours,
      efficiency: hours > 0 ? effective / hours : 0,
      advice: difficultyMatch < 0.4 ? '难度不匹配：调到「略高于当前水平」的区间' :
        (feedback < 0.4 ? '缺反馈：没有反馈的重复只是在巩固错误' : '练习结构合理') };
  }

  /** 幂律学习曲线：T(N) = a·N^(-b)，N 为练习次数。 */
  function powerLawCurve(a, b, n){
    return a * Math.pow(Math.max(n, 1), -b);
  }

  /** 用两点估计学习曲线的 a、b。 */
  function fitPowerLaw(n1, t1, n2, t2){
    if (n1 <= 0 || n2 <= 0 || t1 <= 0 || t2 <= 0 || n1 === n2) return null;
    var b = -Math.log(t2 / t1) / Math.log(n2 / n1);
    var a = t1 * Math.pow(n1, b);
    return { a: a, b: b, curve: function(n){ return powerLawCurve(a, b, n); } };
  }

  /** 技能衰减：一段时间不练，熟练度按指数回落，但不会归零。 */
  function skillDecay(level, daysSincePractice, halfLife){
    halfLife = halfLife || 60;
    var floor = level * 0.25;
    return { level: floor + (level - floor) * Math.pow(0.5, daysSincePractice / halfLife),
      retained: Math.pow(0.5, daysSincePractice / halfLife) * 0.75 + 0.25 };
  }

  /** 认知负荷：内在（任务本身）+ 外在（呈现方式）+ 相关（建构图式）。 */
  function cognitiveLoad(intrinsic, extraneous, germane){
    var total = clamp(intrinsic, 0, 10) + clamp(extraneous, 0, 10);
    var capacity = 10;
    var overload = total > capacity;
    return { total: total, capacity: capacity, overload: overload,
      available: Math.max(0, capacity - total),
      advice: overload ? '先降外在负荷：删装饰、分块、给示例，而不是让人「更努力」' :
        (germane < 3 ? '负荷不高但没用于建构：加反思与联系旧知' : '负荷结构合理') };
  }

  /* --------------------------------------------------------------------------
   * 5. 元认知
   * ------------------------------------------------------------------------ */

  /**
   * 校准：预测正确率 vs 实际正确率。
   * Brier 分数 = 均方预测误差，越低越好。
   */
  function calibration(predictions){
    var n = predictions.length, brier = 0, gap = 0;
    for (var i = 0; i < n; i++){
      var p = clamp(predictions[i].predicted, 0, 1);
      var a = predictions[i].actual ? 1 : 0;
      brier += (p - a) * (p - a);
      gap += p - a;
    }
    return { brier: n ? brier / n : 0, bias: n ? gap / n : 0,
      verdict: (gap / Math.max(n, 1)) > 0.15 ? '明显过度自信' :
        ((gap / Math.max(n, 1)) < -0.15 ? '偏保守' : '校准良好') };
  }

  /** 学习判断：把「看懂了」换算成「能考多少」，通常需要打折。 */
  function judgmentOfLearning(familiarity, retrievalSuccess, delayDays){
    var fluencyPenalty = 0.15 * Math.exp(-Math.max(delayDays, 0) / 7);
    return { predicted: clamp(familiarity - fluencyPenalty, 0, 1),
      actualProxy: clamp(retrievalSuccess, 0, 1),
      advice: '用「合上书能不能讲出来」替代「看着眼熟」，预测才准' };
  }

  /* --------------------------------------------------------------------------
   * 6. 方法效果
   * ------------------------------------------------------------------------ */

  /**
   * 各种学习方法的效应量（相对基线，近似值，来自教育心理学元分析）：
   * 测试效应、间隔、交错、自我解释、精加工提问。
   * 这些数字不是精确值，但方向稳定：主动提取 > 重复阅读。
   */
  var METHOD_EFFECTS = {
    '重读': 0.2, '划重点': 0.3, '集中练习': 0.35, '看视频': 0.25,
    '间隔练习': 0.6, '交错练习': 0.5, '自我解释': 0.65, '提取练习': 0.8,
    '刻意练习': 0.9, '教授他人': 0.85
  };

  function methodRanking(hoursAvailable){
    var rows = [];
    for (var k in METHOD_EFFECTS){
      if (!METHOD_EFFECTS.hasOwnProperty(k)) continue;
      rows.push({ method: k, effect: METHOD_EFFECTS[k],
        roi: METHOD_EFFECTS[k] / 1 });
    }
    rows.sort(function(a, b){ return b.effect - a.effect; });
    return { rows: rows, best: rows[0],
      advice: '同样一小时，提取练习的收益约是重读的四倍；把时间从「输入」挪到「输出」' };
  }

  /**
   * 交错 vs 块状：短期块状表现更好，长期交错迁移更强。
   * 用「保持率」而非「当场正确率」评估。
   */
  function interleaving(blockedScore, interleavedScore, retentionDays, interleaveGain){
    interleaveGain = interleaveGain == null ? 0.25 : interleaveGain;
    var blockedRetention = blockedScore * Math.exp(-retentionDays / 10);
    var interleavedRetention = interleavedScore * (1 + interleaveGain) * Math.exp(-retentionDays / 18);
    return { blockedRetention: blockedRetention, interleavedRetention: interleavedRetention,
      better: interleavedRetention > blockedRetention ? 'interleaved' : 'blocked',
      advice: '如果目标是考试后还能用，选交错；如果只是明天小测，块状更省心' };
  }

  /* --------------------------------------------------------------------------
   * 7. 考试策略
   * ------------------------------------------------------------------------ */

  /**
   * 时间分配：每题的分值/所需时间比不同，先做「每分钟得分」最高的。
   * 但要注意：难题做不出来会挤占检查时间，所以设一个放弃阈值。
   */
  function examStrategy(questions, totalMinutes){
    var rows = questions.map(function(q, idx){
      var expected = (q.probability || 0.5) * q.points;
      var rate = expected / Math.max(q.minutes, 1);
      return { index: idx, name: q.name, points: q.points, minutes: q.minutes,
        probability: q.probability, expected: expected, rate: rate };
    });
    rows.sort(function(a, b){ return b.rate - a.rate; });
    var used = 0, plan = [], skipped = [];
    for (var i = 0; i < rows.length; i++){
      if (used + rows[i].minutes <= totalMinutes - 5){ // 留 5 分钟检查
        plan.push(rows[i]); used += rows[i].minutes;
      } else skipped.push(rows[i]);
    }
    var expectedScore = 0;
    for (var j = 0; j < plan.length; j++) expectedScore += plan[j].expected;
    return { plan: plan, skipped: skipped, usedMinutes: used,
      expectedScore: expectedScore,
      advice: '先扫一遍，把「会做且分值高」的拿下；卡住超过预定时间就跳，回头再说' };
  }

  /* --------------------------------------------------------------------------
   * 8. 叙事
   * ------------------------------------------------------------------------ */

  function narrateSM2(res){
    var lines = [];
    lines.push('按当前表现，复习间隔会走到 ' + res.finalInterval + ' 天，易度因子 ' + res.finalEF.toFixed(2) + '。');
    if (res.finalEF < 1.8) lines.push('易度因子偏低，说明这张卡对你偏难，应该拆小或换讲法。');
    else lines.push('易度因子正常，可以按计划把间隔继续拉长。');
    return lines;
  }

  function narrateAbility(est){
    var lines = [];
    lines.push('能力估计 θ=' + est.theta.toFixed(2) + '，标准误 ' + est.se.toFixed(2) + '。');
    lines.push(est.se > 0.5 ? '测量误差还很大，多做几道中等难度的题再判断。' : '测量已经比较稳，可以用来定下一步难度。');
    return lines;
  }

  function narrateCalibration(c){
    var lines = [];
    lines.push('Brier 分数 ' + c.brier.toFixed(3) + '，偏差 ' + (c.bias * 100).toFixed(0) + ' 个百分点。');
    lines.push(c.verdict === '明显过度自信' ? '你以为会了的部分，实际没会；把复习重点放在「能复述」而不是「看着熟」。' : '校准基本可信，可以按预测安排时间。');
    return lines;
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

    // --- 遗忘 ---
    chk('遗忘曲线 t=S 时为1/e', Math.abs(forgettingCurve(10, 10) - Math.exp(-1)) < 1e-9, forgettingCurve(10, 10).toFixed(4));
    chk('遗忘曲线随时间下降', forgettingCurve(1, 10) > forgettingCurve(20, 10), 'ok');
    chk('幂律遗忘也在下降', powerForgetting(1, 10) > powerForgetting(20, 10), 'ok');
    chk('复习提升稳定性', stabilityAfterReview(10, 5, 5) > 10, stabilityAfterReview(10, 5, 5).toFixed(1));
    chk('低质量复习提升少', stabilityAfterReview(10, 1, 8) < stabilityAfterReview(10, 5, 2), 'ok');

    // --- SM-2 ---
    var sm = sm2([
      { quality: 5 }, { quality: 4 }, { quality: 5 }, { quality: 3 }, { quality: 5 }
    ]);
    chk('SM-2 间隔递增', sm.schedule[2].interval > sm.schedule[0].interval, sm.schedule[2].interval);
    chk('SM-2 易度因子>=1.3', sm.finalEF >= 1.3, sm.finalEF.toFixed(2));
    var smBad = sm2([{ quality: 2 }, { quality: 1 }]);
    chk('SM-2 遗忘后重置', smBad.schedule[1].interval === 1, smBad.schedule[1].interval);

    // --- FSRS ---
    var fs = fsrs([
      { day: 0, grade: 3 }, { day: 3, grade: 3 }, { day: 10, grade: 4 }
    ]);
    chk('FSRS 稳定性增长', fs.stability > 3, fs.stability.toFixed(2));
    chk('FSRS 难度在1-10', fs.difficulty >= 1 && fs.difficulty <= 10, fs.difficulty.toFixed(1));
    chk('FSRS 给出下次到期', fs.nextDue > 10, fs.nextDue);
    chk('FSRS 可提取性在0-1', fs.reviews[1].R > 0 && fs.reviews[1].R < 1, fs.reviews[1].R.toFixed(2));

    // --- 排程 ---
    var sched = examSchedule([
      { name: '高数', interval: 5, lastReview: 0, weight: 3, mastery: 0.3, minutes: 60 },
      { name: '英语', interval: 2, lastReview: 0, weight: 1, mastery: 0.8, minutes: 30 },
      { name: '政治', interval: 3, lastReview: 0, weight: 2, mastery: 0.4, minutes: 45 }
    ], 3, 60);
    chk('排程不超容量', sched.usedMinutes <= 180, sched.usedMinutes);
    chk('优先高数', sched.chosen[0].name === '高数', sched.chosen[0].name);

    // --- IRT ---
    chk('Rasch θ=b 时p=0.5', Math.abs(raschProb(1, 1) - 0.5) < 1e-9, raschProb(1, 1));
    chk('能力越高答对率越高', raschProb(2, 0) > raschProb(0, 0), 'ok');
    chk('2PL 区分度起作用', irt2PL(1, 2, 0) > irt2PL(1, 1, 0), 'ok');
    chk('题目信息量非负', itemInformation(0, 1.5, 0) > 0, itemInformation(0, 1.5, 0).toFixed(3));

    var items = [
      { a: 1, b: -1 }, { a: 1.2, b: 0 }, { a: 0.8, b: 1 }, { a: 1.5, b: 0.5 }, { a: 1, b: -0.5 }
    ];
    var est = estimateAbility([1, 1, 0, 1, 1], items);
    chk('能力估计为正', est.theta > 0, est.theta.toFixed(2));
    chk('能力标准误有限', isFinite(est.se) && est.se > 0, est.se.toFixed(2));
    var estLow = estimateAbility([0, 0, 0, 0, 0], items);
    chk('全错时能力更低', estLow.theta < est.theta, estLow.theta.toFixed(2));

    var ti = testInformation(0, items);
    chk('测验信息量>0', ti.total > 0, ti.total.toFixed(3));
    chk('测验标准误<1', ti.se < 1, ti.se.toFixed(2));
    var cat = catSelect(0.5, items);
    chk('CAT 选中信息量最大的题', cat.item.b === 0.5, cat.item.b);

    // --- 知识图谱 ---
    var order = learningOrder(['算术', '代数', '几何', '微积分', '统计'],
      [['算术', '代数'], ['代数', '微积分'], ['几何', '微积分'], ['代数', '统计']]);
    chk('拓扑序完整', order.complete, order.complete);
    chk('算术在最前', order.order[0] === '算术', order.order[0]);
    chk('微积分在代数和几何之后', order.order.indexOf('微积分') > order.order.indexOf('代数') &&
      order.order.indexOf('微积分') > order.order.indexOf('几何'), order.order.join('>'));

    var mp = masteryPropagation(['A', 'B', 'C'], [['A', 'B'], ['B', 'C']], { A: 0.8, B: 0.2, C: 0 }, 0.4);
    chk('掌握度传播提升后继', mp.mastery.B > 0.2, mp.mastery.B.toFixed(2));
    chk('平均掌握度在0-1', mp.average > 0 && mp.average < 1, mp.average.toFixed(2));

    // --- 练习 ---
    var dp = deliberatePractice(10, 0.8, 0.7, 0.6);
    chk('有效练习时间低于总时间', dp.effectiveHours < 10, dp.effectiveHours.toFixed(2));
    chk('效率在0-1', dp.efficiency > 0 && dp.efficiency <= 1, dp.efficiency.toFixed(2));

    var fit = fitPowerLaw(1, 100, 10, 50);
    chk('学习曲线 b 为正', fit.b > 0, fit.b.toFixed(3));
    chk('学习曲线可外推', fit.curve(100) < fit.curve(10), fit.curve(100).toFixed(1));

    var sd1 = skillDecay(1, 0, 60);
    var sd2 = skillDecay(1, 120, 60);
    chk('技能随时间衰减', sd2.level < sd1.level, sd2.level.toFixed(2));
    chk('技能不会归零', sd2.level >= 0.25, sd2.level.toFixed(2));

    var cl = cognitiveLoad(7, 5, 3);
    chk('认知负荷超载', cl.overload, cl.total);
    chk('低负荷不超载', !cognitiveLoad(3, 2, 5).overload, 'ok');

    // --- 元认知 ---
    var cal = calibration([
      { predicted: 0.9, actual: true }, { predicted: 0.8, actual: false },
      { predicted: 0.7, actual: true }, { predicted: 0.6, actual: false }
    ]);
    chk('Brier 分数在0-1', cal.brier > 0 && cal.brier < 1, cal.brier.toFixed(3));
    chk('识别过度自信', cal.verdict === '明显过度自信', cal.verdict);
    var calGood = calibration([{ predicted: 0.5, actual: true }, { predicted: 0.5, actual: false }]);
    chk('良好校准偏差小', Math.abs(calGood.bias) < 0.01, calGood.bias);

    var jol = judgmentOfLearning(0.9, 0.6, 7);
    chk('学习判断打折', jol.predicted < 0.9, jol.predicted.toFixed(2));
    chk('熟悉感高于实际提取', jol.predicted > jol.actualProxy, jol.predicted.toFixed(2));

    // --- 方法 ---
    var mr = methodRanking(10);
    chk('方法排序非空', mr.rows.length === 10, mr.rows.length);
    chk('提取练习排前三', mr.rows.slice(0, 3).some(function(r){ return r.method === '提取练习'; }), mr.rows[0].method);
    chk('重读效应最低之一', mr.rows[mr.rows.length - 1].effect <= 0.25, mr.rows[mr.rows.length - 1].method);

    var il = interleaving(0.8, 0.7, 30, 0.3);
    chk('长期交错更优', il.better === 'interleaved', il.better);

    // --- 考试 ---
    var ex = examStrategy([
      { name: '选择', points: 40, minutes: 20, probability: 0.9 },
      { name: '大题', points: 60, minutes: 60, probability: 0.4 },
      { name: '填空', points: 20, minutes: 10, probability: 0.8 }
    ], 100);
    chk('考试计划不超时', ex.usedMinutes <= 95, ex.usedMinutes);
    chk('先做高性价比题', ex.plan[0].name === '选择', ex.plan[0].name);
    chk('期望分可计算', ex.expectedScore > 0, ex.expectedScore.toFixed(1));

    // --- 叙事 ---
    chk('SM2 叙事非空', narrateSM2(sm).length >= 2, 'ok');
    chk('能力叙事非空', narrateAbility(est).length >= 2, 'ok');
    chk('校准叙事非空', narrateCalibration(cal).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    forgettingCurve: forgettingCurve, powerForgetting: powerForgetting,
    stabilityAfterReview: stabilityAfterReview, sm2: sm2, fsrs: fsrs, examSchedule: examSchedule,
    raschProb: raschProb, irt2PL: irt2PL, itemInformation: itemInformation,
    estimateAbility: estimateAbility, testInformation: testInformation, catSelect: catSelect,
    learningOrder: learningOrder, masteryPropagation: masteryPropagation,
    deliberatePractice: deliberatePractice, powerLawCurve: powerLawCurve, fitPowerLaw: fitPowerLaw,
    skillDecay: skillDecay, cognitiveLoad: cognitiveLoad,
    calibration: calibration, judgmentOfLearning: judgmentOfLearning,
    METHOD_EFFECTS: METHOD_EFFECTS, methodRanking: methodRanking, interleaving: interleaving,
    examStrategy: examStrategy,
    narrateSM2: narrateSM2, narrateAbility: narrateAbility, narrateCalibration: narrateCalibration,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.LearningScience = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
