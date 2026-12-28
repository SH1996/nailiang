/* ===== scripts/deep/54-behavior-change.js ===== */
/* ============================================================================
 * 54 · 行为改变：知道该做，为什么就是做不到
 * ----------------------------------------------------------------------------
 * 「意志力不够」是最没用的解释。行为改变真正的杠杆在三个地方：
 * 动机够不够、能力够不够、有没有触发；以及这件事有没有变成习惯。
 * 这一层把「改变」拆成可诊断、可干预的部件。
 *
 * 本模块实现：
 *   Fogg 行为模型 B=MAP：找瓶颈（动机/能力/提示）
 *   COM-B：能力、机会、动机 → 行为，定位干预类型
 *   计划行为理论 TPB：态度、主观规范、知觉控制 → 意向 → 行为（含意向-行为缺口）
 *   跨理论模型：五个阶段与阶段匹配干预
 *   习惯强度：重复次数 × 情境一致性，含遗忘衰减
 *   实施意向（if-then）与习惯叠加
 *   承诺装置与违约成本
 *   复吸风险：高危情境、应对计划、自我效能
 *   自我效能四来源加权
 *   微习惯设计（锚点-微行为-庆祝）
 *   摩擦力与默认选项（行为经济学）
 *   诱惑捆绑
 *   进展原则与小胜
 *   身份认同型习惯
 *   冲动冲浪（渴求峰值时间）
 *   一致性评分：说与做之间的差距
 * ========================================================================== */
(function(root){
  'use strict';

  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }

  /* --------------------------------------------------------------------------
   * 1. Fogg 行为模型
   * ------------------------------------------------------------------------ */

  /**
   * B = MAP：行为发生在动机、能力、提示三者同时足够的时候。
   * 诊断的关键不是「加动机」，而是找那个接近零的因子。
   */
  function foggBehavior(motivation, ability, prompt){
    var m = clamp(motivation, 0, 10), a = clamp(ability, 0, 10), p = clamp(prompt, 0, 10);
    var product = (m / 10) * (a / 10) * (p / 10);
    var bottleneck, advice;
    if (p <= 2){ bottleneck = '提示'; advice = '不是不想做，是没人提醒。设一个具体时间地点的触发。'; }
    else if (a <= 3){ bottleneck = '能力'; advice = '把行为缩小到「再忙也能做」的版本，先降低门槛。'; }
    else if (m <= 3){ bottleneck = '动机'; advice = '先连接价值：这件事和你真正在意的东西有什么关系？'; }
    else { bottleneck = '无'; advice = '三个因子都够，直接做，别再准备。'; }
    return { motivation: m, ability: a, prompt: p, score: product,
      willHappen: product > 0.12, bottleneck: bottleneck, advice: advice };
  }

  /* --------------------------------------------------------------------------
   * 2. COM-B
   * ------------------------------------------------------------------------ */

  /**
   * COM-B：Capability（能力）、Opportunity（机会）、Motivation（动机）。
   * 能力分体力/心理，机会分物理/社会。干预要对着最弱的那一项，
   * 否则就是「给不会游泳的人做励志演讲」。
   */
  function comB(capability, opportunity, motivation){
    var c = clamp(capability, 0, 10), o = clamp(opportunity, 0, 10), m = clamp(motivation, 0, 10);
    var score = (c * 0.35 + o * 0.35 + m * 0.3);
    var weakest = Math.min(c, o, m);
    var target = weakest === c ? '能力' : (weakest === o ? '机会' : '动机');
    var intervention = target === '能力' ? '训练、简化、提供工具' :
      (target === '机会' ? '改环境、改流程、找同伴' : '教育、说服、激励、建立认同');
    return { capability: c, opportunity: o, motivation: m, score: score,
      target: target, intervention: intervention,
      ready: score >= 6.5 };
  }

  /* --------------------------------------------------------------------------
   * 3. 计划行为理论
   * ------------------------------------------------------------------------ */

  /**
   * 意向 = 态度 + 主观规范 + 知觉行为控制。
   * 意向不等于行为：从意向到行动还有一道「执行缺口」，
   * 所以还要看行动计划、环境支持与过去的习惯。
   */
  function tpb(attitude, subjectiveNorm, perceivedControl, opts){
    opts = opts || {};
    var a = clamp(attitude, -5, 5), s = clamp(subjectiveNorm, -5, 5), p = clamp(perceivedControl, 0, 5);
    var intention = 0.45 * (a + 5) / 10 + 0.3 * (s + 5) / 10 + 0.25 * p / 5;
    var planning = clamp(opts.planning == null ? 0.5 : opts.planning, 0, 1);
    var habit = clamp(opts.habit == null ? 0 : opts.habit, 0, 1);
    var behavior = intention * (0.55 + 0.3 * planning + 0.15 * habit);
    return { intention: clamp(intention, 0, 1), behavior: clamp(behavior, 0, 1),
      gap: clamp(intention - behavior, 0, 1),
      advice: intention > 0.6 && behavior < 0.4 ?
        '意向有了，但缺执行：把「什么时候、在哪里、怎么做」写成具体计划' :
        (intention < 0.4 ? '先解决态度或规范：对方还不认为这件事值得做' : '意向与行动基本匹配') };
  }

  /* --------------------------------------------------------------------------
   * 4. 跨理论模型
   * ------------------------------------------------------------------------ */

  /**
   * 五个阶段：前意向、意向、准备、行动、维持。
   * 每个阶段需要不同的干预：给前意向的人讲技巧，等于白讲。
   */
  function stageOfChange(indicators){
    var score = 0;
    score += (indicators.awareness || 0) * 0.2;
    score += (indicators.intention || 0) * 0.25;
    score += (indicators.preparation || 0) * 0.25;
    score += (indicators.actionMonths || 0) / 6 * 0.15;
    score += (indicators.confidence || 0) * 0.15;
    var stage, advice;
    if (score < 0.2){ stage = '前意向'; advice = '先建立觉察：让他自己说出「现在这样有什么问题」'; }
    else if (score < 0.4){ stage = '意向'; advice = '强化动机与信心，别急着给方案'; }
    else if (score < 0.6){ stage = '准备'; advice = '制定具体计划、设定开始日期、准备环境'; }
    else if (score < 0.8){ stage = '行动'; advice = '提供反馈与支持，处理早期挫折'; }
    else { stage = '维持'; advice = '建立替代习惯、识别高危情境、准备复吸应对'; }
    return { score: clamp(score, 0, 1), stage: stage, advice: advice };
  }

  /* --------------------------------------------------------------------------
   * 5. 习惯
   * ------------------------------------------------------------------------ */

  /**
   * 习惯强度：重复次数越多、情境越一致，越自动化；中断会衰减。
   * 强度 = 1 - exp(-k · reps · consistency) · decay^missed
   */
  function habitStrength(reps, consistency, missedDays, opts){
    opts = opts || {};
    var k = opts.k == null ? 0.045 : opts.k;
    var decay = opts.decay == null ? 0.92 : opts.decay;
    var base = 1 - Math.exp(-k * Math.max(reps, 0) * clamp(consistency, 0, 1));
    var strength = base * Math.pow(decay, Math.max(missedDays || 0, 0));
    return { strength: clamp(strength, 0, 1),
      automatic: strength > 0.7,
      level: strength > 0.7 ? '已自动化' : (strength > 0.4 ? '形成中' : '还很脆弱'),
      advice: strength > 0.7 ? '可以开始叠加下一个习惯' :
        '先追求「不断线」，再追求「做得多」' };
  }

  /** 习惯回路：提示 → 惯常行为 → 奖励。缺一环，习惯就立不住。 */
  function habitLoop(cue, routine, reward){
    var missing = [];
    if (!cue) missing.push('提示');
    if (!routine) missing.push('惯常行为');
    if (!reward) missing.push('奖励');
    return { complete: missing.length === 0, missing: missing,
      strength: 1 - missing.length * 0.3,
      advice: missing.length ? '补上' + missing.join('、') + '，否则只能靠意志力硬撑' : '三环齐全，可以开始重复' };
  }

  /** 实施意向：if-then 计划，把「想做」变成「遇到 X 就做 Y」。 */
  function implementationIntention(trigger, action){
    var text = '如果' + trigger + '，我就' + action + '。';
    var specificity = clamp((trigger.length > 3 ? 0.4 : 0.1) + (action.length > 3 ? 0.4 : 0.1), 0, 1);
    return { text: text, specificity: specificity,
      advice: specificity > 0.7 ? '写具体时间地点，效果最好' : '触发条件太模糊，改成「几点、在哪、做什么」' };
  }

  /** 习惯叠加：在已有习惯之后接新习惯。 */
  function habitStacking(existing, newHabit){
    return { plan: '做完「' + existing + '」之后，我立刻' + newHabit + '。',
      advice: '锚点要足够稳定，最好每天都在同一时间发生' };
  }

  /** 微习惯：小到不可能失败，再靠庆祝固定下来。 */
  function tinyHabit(anchor, microBehavior, celebration){
    var size = microBehavior.length;
    return { plan: anchor + '之后，做「' + microBehavior + '」，然后' + (celebration || '给自己一个肯定'),
      tinyEnough: size <= 12,
      advice: size <= 12 ? '足够小，先做两周再谈加量' : '还是太大，砍到「两分钟内能完成」' };
  }

  /* --------------------------------------------------------------------------
   * 6. 承诺与复吸
   * ------------------------------------------------------------------------ */

  /**
   * 承诺装置：把违约成本提前写死。
   * 有效性取决于「成本是否真的会执行」和「是否即时」。
   */
  function commitmentDevice(stake, enforceProbability, immediacy){
    var s = clamp(stake, 0, 10), e = clamp(enforceProbability, 0, 1), im = clamp(immediacy, 0, 1);
    var power = s * e * (0.5 + 0.5 * im);
    return { power: power, effective: power >= 3,
      advice: power >= 3 ? '约束够硬，可以对抗当下的冲动' : '加一个「会被看见」的见证人，或把成本设得更具体' };
  }

  /**
   * 复吸风险：高危情境暴露 × 应对能力不足 × 动机下降。
   * 复吸不是道德失败，是预案缺失。
   */
  function relapseRisk(exposure, coping, motivation, support){
    var e = clamp(exposure, 0, 1), c = clamp(coping, 0, 1);
    var m = clamp(motivation, 0, 1), s = clamp(support == null ? 0.5 : support, 0, 1);
    var risk = e * (1 - c) * (1 - m * 0.5) * (1 - s * 0.3);
    return { risk: clamp(risk, 0, 1),
      level: risk > 0.5 ? '高' : (risk > 0.25 ? '中' : '低'),
      advice: risk > 0.5 ? '先写「如果…就…」的应对卡，并减少暴露' :
        (risk > 0.25 ? '补一个具体的替代动作，别只靠忍' : '风险可控，保持现有节奏') };
  }

  /** 自我效能四来源：亲身成功、替代经验、言语说服、生理状态。 */
  function selfEfficacy(mastery, vicarious, persuasion, arousal){
    var score = clamp(mastery, 0, 10) * 0.45 + clamp(vicarious, 0, 10) * 0.25 +
      clamp(persuasion, 0, 10) * 0.15 + (10 - clamp(arousal, 0, 10)) * 0.15;
    return { score: score / 10,
      strongest: mastery >= vicarious && mastery >= persuasion ? '亲身成功' :
        (vicarious >= persuasion ? '替代经验' : '言语说服'),
      advice: '最有效的提升方式是「先做成一件小事」，不是给自己打气' };
  }

  /* --------------------------------------------------------------------------
   * 7. 行为经济学干预
   * ------------------------------------------------------------------------ */

  /** 摩擦力：每一步多余的操作都会劝退一部分人。 */
  function friction(steps, dropPerStep){
    dropPerStep = dropPerStep == null ? 0.08 : dropPerStep;
    var completion = Math.pow(1 - dropPerStep, steps);
    return { steps: steps, completion: completion,
      lost: 1 - completion,
      advice: steps > 3 ? '每多一步就少一批人，能删就删' : '步骤不多，重点保证第一步顺滑' };
  }

  /** 默认选项：大多数人不会改默认值。 */
  function defaultEffect(optInRate, defaultValue){
    return { rate: optInRate, isDefault: !!defaultValue,
      advice: defaultValue ? '默认已选，利用的是惰性，不是说服' : '需要主动选择，转化率会明显下降' };
  }

  /** 诱惑捆绑：把「必须做」和「想做」绑在一起。 */
  function temptationBundling(mustDo, wantDo, strength){
    strength = clamp(strength == null ? 0.6 : strength, 0, 1);
    return { plan: '只有在' + mustDo + '的时候，才可以' + wantDo + '。',
      effectiveness: strength,
      advice: strength > 0.6 ? '绑定越独特越有效，别让「想做」随时可得' : '奖励太容易获得，绑定会失效' };
  }

  /** 小胜：把大目标切到「本周能完成」的粒度。 */
  function smallWins(goal, horizonWeeks){
    horizonWeeks = horizonWeeks || 4;
    var milestones = [];
    for (var i = 1; i <= horizonWeeks; i++){
      milestones.push({ week: i, target: Math.round(goal * i / horizonWeeks),
        label: '完成约 ' + Math.round(100 * i / horizonWeeks) + '%' });
    }
    return { milestones: milestones,
      advice: '每周要有一次「看得见」的完成，进展感本身就是燃料' };
  }

  /** 身份认同：把「我要戒烟」换成「我不抽烟」。 */
  function identityHabit(identity, behavior){
    return { statement: '我是一个' + identity + '的人，所以我' + behavior + '。',
      strength: clamp(0.5 + (identity.length > 3 ? 0.2 : 0) + (behavior.length > 3 ? 0.2 : 0), 0, 1),
      advice: '身份型表述比目标型表述更持久，但需要一次次小证据来支撑' };
  }

  /** 冲动冲浪：渴求像波浪，通常十几分钟内达到峰值后回落。 */
  function urgeSurfing(peakMinutes, currentIntensity){
    peakMinutes = peakMinutes || 15;
    var t = clamp(currentIntensity == null ? 0.5 : currentIntensity, 0, 1);
    return { peakMinutes: peakMinutes,
      advice: '不跟冲动对抗，只观察它：通常在 ' + peakMinutes + ' 分钟内回落。现在强度 ' + (t * 100).toFixed(0) + '%，先撑过峰值。' };
  }

  /* --------------------------------------------------------------------------
   * 8. 一致性
   * ------------------------------------------------------------------------ */

  /**
   * 说做一致性：把「声称重要」和「实际投入时间」对照。
   * 差距大不一定是虚伪，可能是优先级没真正排进去。
   */
  function consistencyCheck(claimed, actualMinutes, totalMinutes){
    var share = totalMinutes > 0 ? actualMinutes / totalMinutes : 0;
    var gap = claimed - share;
    return { claimedShare: claimed, actualShare: share, gap: gap,
      level: Math.abs(gap) < 0.05 ? '一致' : (gap > 0 ? '说得多做得少' : '做得比说得多'),
      advice: gap > 0.1 ? '把这件事放进日程的固定块，而不是等有空' : '基本一致，继续保持' };
  }

  /* --------------------------------------------------------------------------
   * 9. 叙事
   * ------------------------------------------------------------------------ */

  function narrateFogg(f){
    var lines = [];
    lines.push('行为发生概率约 ' + (f.score * 100).toFixed(0) + '%，瓶颈在「' + f.bottleneck + '」。');
    lines.push(f.advice);
    return lines;
  }

  function narrateHabit(h){
    var lines = [];
    lines.push('习惯强度 ' + (h.strength * 100).toFixed(0) + '%，' + h.level + '。');
    lines.push(h.advice);
    return lines;
  }

  function narrateRelapse(r){
    var lines = [];
    lines.push('复吸风险 ' + (r.risk * 100).toFixed(0) + '%，属于' + r.level + '风险。');
    lines.push(r.advice);
    return lines;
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

    // --- Fogg ---
    var f1 = foggBehavior(9, 2, 8);
    chk('Fogg 瓶颈是能力', f1.bottleneck === '能力', f1.bottleneck);
    var f2 = foggBehavior(9, 9, 1);
    chk('Fogg 瓶颈是提示', f2.bottleneck === '提示', f2.bottleneck);
    var f3 = foggBehavior(2, 9, 9);
    chk('Fogg 瓶颈是动机', f3.bottleneck === '动机', f3.bottleneck);
    chk('高动机高能力高提示→会发生', foggBehavior(9, 9, 9).willHappen, 'ok');
    chk('全低→不会发生', !foggBehavior(1, 1, 1).willHappen, 'ok');

    // --- COM-B ---
    var cb = comB(3, 8, 8);
    chk('COM-B 最弱是能力', cb.target === '能力', cb.target);
    chk('COM-B 给出干预', cb.intervention.indexOf('训练') >= 0, cb.intervention);
    chk('COM-B 就绪判定', !cb.ready, cb.ready);

    // --- TPB ---
    var tp = tpb(4, 3, 2, { planning: 0.2, habit: 0 });
    chk('TPB 意向在0-1', tp.intention > 0 && tp.intention <= 1, tp.intention.toFixed(2));
    chk('TPB 行为低于意向', tp.behavior < tp.intention, tp.behavior.toFixed(2));
    chk('TPB 有执行缺口', tp.gap > 0, tp.gap.toFixed(2));
    var tp2 = tpb(4, 3, 2, { planning: 1, habit: 1 });
    chk('有计划有习惯缺口缩小', (tp2.intention - tp2.behavior) < (tp.intention - tp.behavior),
      (tp2.intention - tp2.behavior).toFixed(2));

    // --- 阶段 ---
    chk('低指标→前意向', stageOfChange({ awareness: 0.1 }).stage === '前意向', stageOfChange({ awareness: 0.1 }).stage);
    chk('高指标→维持', stageOfChange({ awareness: 1, intention: 1, preparation: 1, actionMonths: 12, confidence: 1 }).stage === '维持',
      stageOfChange({ awareness: 1, intention: 1, preparation: 1, actionMonths: 12, confidence: 1 }).stage);

    // --- 习惯 ---
    var h0 = habitStrength(0, 0.5, 0);
    var h30 = habitStrength(30, 0.9, 0);
    var h90 = habitStrength(90, 0.9, 0);
    chk('习惯强度随重复上升', h0.strength < h30.strength && h30.strength < h90.strength,
      h0.strength.toFixed(2) + '<' + h30.strength.toFixed(2) + '<' + h90.strength.toFixed(2));
    chk('90次后接近自动化', h90.automatic, h90.strength.toFixed(2));
    var hMiss = habitStrength(90, 0.9, 10);
    chk('中断会削弱习惯', hMiss.strength < h90.strength, hMiss.strength.toFixed(2));

    var hl = habitLoop('早上刷完牙', '做两个俯卧撑', '打个勾');
    chk('习惯回路完整', hl.complete, hl.complete);
    chk('缺奖励被指出', habitLoop('x', 'y', null).missing.indexOf('奖励') >= 0, 'ok');

    var ii = implementationIntention('晚上 9 点坐在书桌前', '读 10 页书');
    chk('实施意向文本', ii.text.indexOf('如果') === 0, ii.text);
    chk('实施意向具体性高', ii.specificity >= 0.8, ii.specificity.toFixed(2));

    var hs = habitStacking('倒完咖啡', '写三行今天的重点');
    chk('习惯叠加文本', hs.plan.indexOf('倒完咖啡') >= 0, hs.plan);

    var th = tinyHabit('刷完牙', '做一个深蹲', '握拳说太好了');
    chk('微习惯足够小', th.tinyEnough, th.tinyEnough);

    // --- 承诺 ---
    var cd = commitmentDevice(8, 0.9, 0.9);
    chk('承诺装置有效', cd.effective, cd.power.toFixed(2));
    chk('弱承诺无效', !commitmentDevice(1, 0.1, 0.1).effective, commitmentDevice(1, 0.1, 0.1).power.toFixed(2));

    // --- 复吸 ---
    var rr = relapseRisk(0.9, 0.2, 0.3, 0.2);
    chk('高暴露低应对→高风险', rr.level === '高', rr.level);
    var rr2 = relapseRisk(0.3, 0.9, 0.8, 0.8);
    chk('低暴露高应对→低风险', rr2.level === '低', rr2.level);
    chk('复吸风险在0-1', rr.risk > 0 && rr.risk < 1, rr.risk.toFixed(2));

    // --- 自我效能 ---
    var se = selfEfficacy(9, 3, 3, 8);
    chk('自我效能最高来源是亲身成功', se.strongest === '亲身成功', se.strongest);
    chk('自我效能归一化', se.score > 0 && se.score <= 1, se.score.toFixed(2));
    chk('紧张降低效能', selfEfficacy(5, 5, 5, 9).score < selfEfficacy(5, 5, 5, 1).score, 'ok');

    // --- 摩擦力 ---
    var fr = friction(5, 0.1);
    chk('摩擦降低完成率', Math.abs(fr.completion - Math.pow(0.9, 5)) < 1e-9, fr.completion.toFixed(3));
    chk('步骤多损失大', fr.lost > 0.3, fr.lost.toFixed(2));

    chk('默认选项提示惰性', defaultEffect(0.8, true).advice.indexOf('惰性') >= 0, 'ok');

    var tb = temptationBundling('写周报', '喝一杯好咖啡', 0.8);
    chk('诱惑捆绑计划', tb.plan.indexOf('写周报') >= 0, tb.plan);

    var sw = smallWins(100, 4);
    chk('小胜里程碑数量', sw.milestones.length === 4, sw.milestones.length);
    chk('小胜最后到100%', sw.milestones[3].target === 100, sw.milestones[3].target);

    var idh = identityHabit('重视长期', '不熬夜');
    chk('身份型表述', idh.statement.indexOf('我是一个') === 0, idh.statement);

    var us = urgeSurfing(15, 0.7);
    chk('冲动冲浪建议非空', us.advice.length > 10, us.advice.length);

    var cons = consistencyCheck(0.5, 60, 600);
    chk('一致性差距', Math.abs(cons.gap - 0.4) < 1e-9, cons.gap.toFixed(2));
    chk('说多做少判定', cons.level === '说得多做得少', cons.level);

    // --- 叙事 ---
    chk('Fogg 叙事非空', narrateFogg(f1).length >= 2, 'ok');
    chk('习惯叙事非空', narrateHabit(h90).length >= 2, 'ok');
    chk('复吸叙事非空', narrateRelapse(rr).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    foggBehavior: foggBehavior, comB: comB, tpb: tpb, stageOfChange: stageOfChange,
    habitStrength: habitStrength, habitLoop: habitLoop,
    implementationIntention: implementationIntention, habitStacking: habitStacking, tinyHabit: tinyHabit,
    commitmentDevice: commitmentDevice, relapseRisk: relapseRisk, selfEfficacy: selfEfficacy,
    friction: friction, defaultEffect: defaultEffect, temptationBundling: temptationBundling,
    smallWins: smallWins, identityHabit: identityHabit, urgeSurfing: urgeSurfing,
    consistencyCheck: consistencyCheck,
    narrateFogg: narrateFogg, narrateHabit: narrateHabit, narrateRelapse: narrateRelapse,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.BehaviorChange = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
