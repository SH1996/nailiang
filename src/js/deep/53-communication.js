/* ===== scripts/deep/53-communication.js ===== */
/* ============================================================================
 * 53 · 沟通与说服：同一件事，为什么换个说法就通了
 * ----------------------------------------------------------------------------
 * 说服不是「话术」，而是把对方的动机、注意力、信任和阻力分别处理。
 * 这一层不提供万能金句，只提供结构：先判断对方在意什么，
 * 再决定用什么框架、什么证据、什么节奏。
 *
 * 本模块实现：
 *   信任方程（可信度 × 可靠度 × 亲近度 / 自我导向）
 *   说服六原则评分与受众敏感度加权
 *   信息框架：获益 vs 损失、调节匹配（促进/预防）
 *   精细加工可能性模型（ELM）：卷入度 × 论据质量 → 态度改变
 *   锚定与调整：初始锚对最终报价的拉扯
 *   图尔敏论证结构检查（主张-依据-保证-支撑-限定-反驳）
 *   冲突模式（Thomas-Kilmann 五型）评分与情境匹配
 *   SBI 反馈生成（情境-行为-影响）
 *   让步计划：锚点、节奏、底线、可交换项
 *   受众适配：可读性（Flesch）、术语密度、信息量
 *   渠道选择：信息丰富度 vs 成本
 *   倾听层次评估
 *   道歉有效性（承认-责任-补救-承诺）
 *   叛逆心理与「 inoculation」预反驳
 *   叙事结构评分（情境-任务-行动-结果）
 * ========================================================================== */
(function(root){
  'use strict';

  function zeros(n){ var a = new Array(n); for (var i = 0; i < n; i++) a[i] = 0; return a; }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }

  function norm(x, lo, hi){ return clamp((x - lo) / (hi - lo), 0, 1); }

  function syllables(word){
    var w = word.toLowerCase().replace(/[^a-z]/g, '');
    if (!w) return 1;
    var groups = w.match(/[aeiouy]+/g);
    var n = groups ? groups.length : 1;
    if (w.length > 3 && /e$/.test(w)) n--;
    return Math.max(1, n);
  }

  /* --------------------------------------------------------------------------
   * 1. 信任
   * ------------------------------------------------------------------------ */

  /**
   * 信任方程：T = (可信度 + 可靠度 + 亲近度) / 自我导向。
   * 分子是「你能不能信」，分母是「你是不是只想着自己」。
   * 分母最容易被忽略，但它对信任的杀伤力最大。
   */
  function trustEquation(credibility, reliability, intimacy, selfOrientation){
    var num = clamp(credibility, 0, 10) + clamp(reliability, 0, 10) + clamp(intimacy, 0, 10);
    var den = Math.max(0.5, clamp(selfOrientation, 0, 10));
    var score = num / den;
    return { numerator: num, denominator: den, score: score,
      level: score > 6 ? '高信任' : (score > 3 ? '中等信任' : '低信任'),
      weakest: ['可信度', '可靠度', '亲近度'][
        [credibility, reliability, intimacy].indexOf(Math.min(credibility, reliability, intimacy))
      ] };
  }

  /* --------------------------------------------------------------------------
   * 2. 说服六原则
   * ------------------------------------------------------------------------ */

  /**
   * 六原则：互惠、承诺一致、社会认同、喜好、权威、稀缺。
   * 不同受众对它们的敏感度不同：务实的人更吃权威与一致，
   * 关系导向的人更吃喜好与互惠。
   */
  function persuasionScore(principles, audience){
    var base = { reciprocity: 0, consistency: 0, socialProof: 0, liking: 0, authority: 0, scarcity: 0 };
    var keys = Object.keys(base);
    for (var i = 0; i < keys.length; i++){
      var k = keys[i];
      base[k] = clamp(principles[k] == null ? 5 : principles[k], 0, 10);
    }
    var w = audience || { reciprocity: 1, consistency: 1, socialProof: 1, liking: 1, authority: 1, scarcity: 1 };
    var score = 0, wsum = 0, breakdown = [];
    for (var j = 0; j < keys.length; j++){
      var kk = keys[j];
      var ww = w[kk] == null ? 1 : w[kk];
      score += base[kk] * ww;
      wsum += ww;
      breakdown.push({ principle: kk, level: base[kk], weight: ww });
    }
    score = wsum > 0 ? score / wsum : 0;
    breakdown.sort(function(a, b){ return b.level * b.weight - a.level * a.weight; });
    return { score: score, breakdown: breakdown,
      strongest: breakdown[0], weakest: breakdown[breakdown.length - 1] };
  }

  /* --------------------------------------------------------------------------
   * 3. 框架与调节匹配
   * ------------------------------------------------------------------------ */

  /**
   * 框架效应：同一个结果，说「能救 200 人」和「会死 400 人」，
   * 选择会不同。损失框架在预防导向的人身上更强。
   */
  function frameEffect(gainValue, lossValue, preventionFocus){
    preventionFocus = preventionFocus == null ? 0.5 : preventionFocus;
    var gainWeight = 1 - preventionFocus * 0.6;
    var lossWeight = 0.8 + preventionFocus * 1.2;
    return { gainFramed: gainValue * gainWeight, lossFramed: lossValue * lossWeight,
      recommended: lossWeight > gainWeight ? 'loss' : 'gain',
      ratio: gainWeight > 0 ? lossWeight / gainWeight : Infinity };
  }

  /** 调节匹配：促进导向用「得到/成长」，预防导向用「安全/避免损失」。 */
  function regulatoryFit(orientation, messageType){
    var fit = (orientation === 'promotion' && messageType === 'gain') ||
      (orientation === 'prevention' && messageType === 'loss');
    return { fit: fit, strength: fit ? 1 : 0.4,
      advice: fit ? '框架与对方导向一致，说服阻力最小' : '框架与对方导向错位，先换说法' };
  }

  /* --------------------------------------------------------------------------
   * 4. ELM 与锚定
   * ------------------------------------------------------------------------ */

  /**
   * ELM：高卷入度时，人看论据质量；低卷入度时，人看边缘线索（谁说的、好不好看）。
   * 所以「讲道理」只在对方在意时才有效。
   */
  function elmAttitudeChange(involvement, argumentQuality, peripheralCue){
    involvement = clamp(involvement, 0, 1);
    argumentQuality = clamp(argumentQuality, 0, 1);
    peripheralCue = clamp(peripheralCue, 0, 1);
    var central = argumentQuality * involvement;
    var peripheral = peripheralCue * (1 - involvement);
    var change = 0.7 * central + 0.3 * peripheral;
    return { change: change, route: involvement > 0.6 ? '中央路径' : '边缘路径',
      advice: involvement > 0.6 ? '对方在意，拿出证据和逻辑' : '对方不在意，先降低理解成本、给可信背书' };
  }

  /**
   * 锚定：最终值 ≈ 锚点 × 权重 + 真实值 × (1-权重)。
   * 权重随锚点的极端程度和对方的犹豫程度上升。
   */
  function anchoring(anchor, trueValue, extremity, uncertainty){
    extremity = clamp(extremity == null ? 0.5 : extremity, 0, 1);
    uncertainty = clamp(uncertainty == null ? 0.5 : uncertainty, 0, 1);
    var w = clamp(0.15 + 0.45 * extremity + 0.35 * uncertainty, 0, 0.85);
    return { weight: w, adjusted: anchor * w + trueValue * (1 - w),
      pull: (anchor - trueValue) * w,
      advice: w > 0.5 ? '锚点影响很大，先出价的人占优' : '锚点影响有限，可以先把事实摆清' };
  }

  /* --------------------------------------------------------------------------
   * 5. 论证结构
   * ------------------------------------------------------------------------ */

  /**
   * 图尔敏模型：主张（claim）需要依据（grounds），
   * 依据到主张之间需要保证（warrant），保证背后需要支撑（backing），
   * 还要有例外（rebuttal）和限定（qualifier）。
   * 缺保证的论证，听起来有道理，其实接不上。
   */
  function toulminCheck(arg){
    var missing = [];
    if (!arg.claim) missing.push('主张');
    if (!arg.grounds || !arg.grounds.length) missing.push('依据');
    if (!arg.warrant) missing.push('保证');
    if (!arg.backing) missing.push('支撑');
    var strength = 1 - missing.length * 0.18;
    if (arg.rebuttal) strength += 0.08;
    if (arg.qualifier) strength += 0.05;
    strength = clamp(strength, 0, 1);
    return { complete: missing.length === 0, missing: missing, strength: strength,
      verdict: missing.length === 0 ? '结构完整' :
        (missing.indexOf('保证') >= 0 ? '缺保证：别人可能同意事实，但不同意你怎么从事实推到结论' : '结构有缺口：' + missing.join('、')) };
  }

  /* --------------------------------------------------------------------------
   * 6. 冲突
   * ------------------------------------------------------------------------ */

  /**
   * Thomas-Kilmann 五型：竞争、协作、妥协、回避、迁就。
   * 用「坚持度」和「合作度」两个维度定位。
   * 没有哪种永远最好，关键看事情重要性和关系重要性。
   */
  function conflictStyle(assertiveness, cooperativeness){
    var a = clamp(assertiveness, 0, 10), c = clamp(cooperativeness, 0, 10);
    var style;
    if (a >= 6 && c >= 6) style = '协作';
    else if (a >= 6 && c < 6) style = '竞争';
    else if (a < 6 && c >= 6) style = '迁就';
    else if (a < 6 && c < 6) style = '回避';
    if (Math.abs(a - 5) <= 1 && Math.abs(c - 5) <= 1) style = '妥协';
    return { assertiveness: a, cooperativeness: c, style: style,
      cost: a * 0.4 + c * 0.3, // 粗略的「关系与结果的总投入」
      advice: style === '竞争' ? '事情重要、关系可承受时用；注意留下后续合作空间' :
        style === '协作' ? '最费时间但最能解决根因；适合长期关系与重要议题' :
          style === '迁就' ? '关系重要、事情次要时用；别让它变成习惯性退让' :
            style === '回避' ? '议题不重要或情绪过热时用；长期回避会积累怨气' :
              '双方都有底线时用；快速但可能留下未解的根因' };
  }

  /** 情境匹配：事情重要性 × 关系重要性 → 建议风格。 */
  function recommendedStyle(issueImportance, relationshipImportance, timePressure){
    var i = clamp(issueImportance, 0, 10), r = clamp(relationshipImportance, 0, 10);
    var t = clamp(timePressure == null ? 5 : timePressure, 0, 10);
    if (t >= 8) return { style: i >= 7 ? '竞争' : '妥协', reason: '时间压力大，先止血再复盘' };
    if (i >= 7 && r >= 7) return { style: '协作', reason: '事情和关系都重要，值得花时间找双赢' };
    if (i >= 7 && r < 7) return { style: '竞争', reason: '事情重要、关系可修复，明确立场' };
    if (i < 7 && r >= 7) return { style: '迁就', reason: '关系更重要，给对方台阶' };
    return { style: '回避', reason: '两边都不重要，不值得消耗' };
  }

  /** SBI 反馈：情境（Situation）- 行为（Behavior）- 影响（Impact）。 */
  function sbiFeedback(situation, behavior, impact){
    var text = '在' + situation + '的时候，你' + behavior + '，这让我' + impact + '。';
    var quality = 0.4;
    if (situation && situation.length > 2) quality += 0.2;
    if (behavior && behavior.length > 2 && !/你总是|你从来/.test(behavior)) quality += 0.2;
    if (impact && impact.length > 2 && /我|我们/.test(impact)) quality += 0.2;
    return { text: text, quality: clamp(quality, 0, 1),
      advice: quality < 0.8 ? '把「总是/从来不」换成具体的一次行为，对方才接得住' : '结构清楚，可以直接说' };
  }

  /* --------------------------------------------------------------------------
   * 7. 让步与谈判脚本
   * ------------------------------------------------------------------------ */

  /**
   * 让步计划：从锚点走向底线，每一步递减。
   * 关键是「递减幅度」——每次让得越来越少，对方才会相信你快到底了。
   */
  function concessionPlan(anchor, target, floor, steps, decay){
    steps = steps || 4; decay = decay == null ? 0.7 : decay;
    var total = anchor - floor;
    var weights = [], wsum = 0, w = 1;
    for (var i = 0; i < steps; i++){ weights.push(w); wsum += w; w *= decay; }
    var offers = [anchor], cur = anchor;
    for (var j = 0; j < steps; j++){
      cur -= total * (weights[j] / wsum);
      offers.push(cur);
    }
    return { offers: offers, target: target, floor: floor,
      finalGap: Math.abs(offers[offers.length - 1] - target),
      reachesTarget: Math.abs(offers[offers.length - 1] - target) < Math.abs(anchor - target) * 0.1,
      advice: '第一次让大步，之后每次递减；不要连续两次让同样的幅度' };
  }

  /** 可交换项：把「价格」拆成多个维度，用低成本的项换高价值的项。 */
  function logroll(items){
    // items: [{name, costToMe, valueToYou}]
    var scored = items.map(function(it){
      return { name: it.name, ratio: it.valueToYou / Math.max(it.costToMe, 0.01),
        cost: it.costToMe, value: it.valueToYou };
    }).sort(function(a, b){ return b.ratio - a.ratio; });
    return { give: scored.filter(function(s){ return s.ratio >= 1; }),
      ask: scored.slice().reverse().filter(function(s){ return s.ratio < 1; }) };
  }

  /* --------------------------------------------------------------------------
   * 8. 受众适配
   * ------------------------------------------------------------------------ */

  /** Flesch 阅读易读度：越高越好读（中文近似用字数与句长）。 */
  function readability(text){
    var sentences = text.split(/[。！？.!?]+/).filter(function(s){ return s.trim().length; });
    var chars = text.replace(/\s/g, '').length;
    var words = text.split(/[\s,，、；;]+/).filter(function(w){ return w.length; });
    var avgSentence = sentences.length ? chars / sentences.length : chars;
    // 中文没有空格分词，Flesch 原式不适用；改用「平均句长」为主的本地化版本
    var score = clamp(110 - 2.2 * avgSentence, 0, 100);
    return { score: score, sentences: sentences.length, chars: chars,
      avgSentence: avgSentence, words: words.length,
      level: score > 70 ? '容易' : (score > 50 ? '中等' : '偏难'),
      advice: score > 70 ? '可以直接发' : '把长句拆短，删掉不必要的术语' };
  }

  /** 术语密度：专业词占比过高，外行会直接放弃。 */
  function jargonDensity(text, jargonList){
    var total = text.length;
    var hit = 0;
    for (var i = 0; i < jargonList.length; i++){
      var idx = 0;
      while ((idx = text.indexOf(jargonList[i], idx)) >= 0){ hit += jargonList[i].length; idx += jargonList[i].length; }
    }
    var density = total > 0 ? hit / total : 0;
    return { density: density, level: density > 0.15 ? '过高' : (density > 0.07 ? '偏高' : '合适'),
      advice: density > 0.15 ? '每出现一个术语，配一句人话解释' : '密度可接受' };
  }

  /** 渠道选择：信息越丰富（能看表情、能即时追问）成本越高。 */
  function channelChoice(ambiguity, emotionalLoad, needRecord){
    // 越需要记录，越可以退到低成本渠道；模糊与情绪越高，越需要高丰富度渠道
    var richness = ambiguity * 0.55 + emotionalLoad * 0.45 - (needRecord ? 0 : 0.15);
    var channel;
    if (richness > 0.7) channel = '面对面';
    else if (richness > 0.5) channel = '视频/电话';
    else if (richness > 0.3) channel = '语音/长消息';
    else channel = '文字/邮件';
    return { richness: richness, channel: channel,
      advice: needRecord && richness > 0.5 ? '先当面谈，再用文字确认，别只发消息' : '按丰富度选渠道' };
  }

  /* --------------------------------------------------------------------------
   * 9. 倾听、道歉、预反驳、叙事
   * ------------------------------------------------------------------------ */

  /** 倾听层次：0 假装听，1 听内容，2 听情绪，3 听需求，4 听自己引起的部分。 */
  function listeningLevel(level){
    var labels = ['假装在听', '听事实', '听情绪', '听需求', '听自己造成的影响'];
    var l = clamp(Math.round(level), 0, 4);
    return { level: l, label: labels[l],
      advice: l < 2 ? '先复述对方的情绪，别急着解释' :
        l < 3 ? '问一句「你最在意的是哪一点」' : '可以进入共同解决方案' };
  }

  /** 道歉有效性：承认事实、承担责任、补救、承诺改变，缺一项效果大打折扣。 */
  function apologyEffectiveness(parts){
    var keys = ['acknowledge', 'responsibility', 'remedy', 'commitment'];
    var score = 0, missing = [];
    for (var i = 0; i < keys.length; i++){
      if (parts[keys[i]]) score += 0.25; else missing.push(keys[i]);
    }
    return { score: score, missing: missing,
      verdict: missing.length === 0 ? '完整道歉' :
        (missing.indexOf('responsibility') >= 0 ? '缺承担：听起来像解释，不像道歉' : '缺' + missing.join('、')) };
  }

  /** 预反驳：先说出对方可能的反驳，再回应，能降低叛逆心理。 */
  function inoculation(mainClaim, rebuttals){
    var script = '我知道你可能会想：' + (rebuttals[0] || '这件事没那么简单') + '。';
    if (rebuttals.length > 1) script += '也有人担心' + rebuttals[1] + '。';
    script += '这些顾虑是合理的，所以我先说清楚：' + mainClaim + '。';
    return { script: script, coverage: rebuttals.length,
      strength: clamp(0.5 + rebuttals.length * 0.15, 0, 1) };
  }

  /** STAR 叙事评分：情境、任务、行动、结果是否齐全，结果是否可量化。 */
  function starScore(story){
    var score = 0, missing = [];
    if (story.situation) score += 0.2; else missing.push('情境');
    if (story.task) score += 0.2; else missing.push('任务');
    if (story.action) score += 0.25; else missing.push('行动');
    if (story.result) score += 0.25; else missing.push('结果');
    if (story.result && /\d/.test(story.result)) score += 0.1;
    return { score: clamp(score, 0, 1), missing: missing,
      advice: missing.length ? '补上' + missing.join('、') : '结构完整，注意把结果说成数字' };
  }

  /* --------------------------------------------------------------------------
   * 10. 叙事
   * ------------------------------------------------------------------------ */

  function narrateTrust(t){
    var lines = [];
    lines.push('信任分 ' + t.score.toFixed(2) + '（' + t.level + '）。');
    lines.push('最短板是' + t.weakest + '：先补这一项，比整体「更努力表现」有效得多。');
    return lines;
  }

  function narrateConflict(c){
    var lines = [];
    lines.push('当前倾向「' + c.style + '」：坚持度 ' + c.assertiveness + '，合作度 ' + c.cooperativeness + '。');
    lines.push(c.advice);
    return lines;
  }

  function narrateConcession(p){
    var lines = [];
    lines.push('让步路径：' + p.offers.map(function(o){ return o.toFixed(0); }).join(' → ') + '。');
    lines.push(p.advice);
    return lines;
  }

  /* --------------------------------------------------------------------------
   * 11. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 信任 ---
    var t = trustEquation(8, 7, 6, 2);
    chk('信任分=10.5', Math.abs(t.score - 10.5) < 1e-9, t.score.toFixed(2));
    chk('信任等级为高', t.level === '高信任', t.level);
    var t2 = trustEquation(8, 7, 6, 8);
    chk('自我导向高则信任低', t2.score < t.score, t2.score.toFixed(2));
    chk('识别最短板', t.weakest === '亲近度', t.weakest);

    // --- 说服六原则 ---
    var ps = persuasionScore(
      { reciprocity: 8, consistency: 6, socialProof: 7, liking: 5, authority: 9, scarcity: 4 },
      { reciprocity: 1, consistency: 1, socialProof: 1, liking: 1, authority: 2, scarcity: 1 }
    );
    chk('说服分在0-10', ps.score > 0 && ps.score <= 10, ps.score.toFixed(2));
    chk('最强项是权威', ps.strongest.principle === 'authority', ps.strongest.principle);
    chk('最弱项是稀缺', ps.weakest.principle === 'scarcity', ps.weakest.principle);

    // --- 框架 ---
    var fe = frameEffect(200, 400, 0.8);
    chk('预防导向下损失框架更强', fe.recommended === 'loss', fe.recommended);
    chk('损失权重高于获益', fe.lossFramed > fe.gainFramed, fe.lossFramed.toFixed(1) + '>' + fe.gainFramed.toFixed(1));
    chk('调节匹配正确', regulatoryFit('prevention', 'loss').fit, 'ok');
    chk('调节错配被识别', !regulatoryFit('promotion', 'loss').fit, 'ok');

    // --- ELM ---
    var elmHigh = elmAttitudeChange(0.9, 0.9, 0.2);
    var elmLow = elmAttitudeChange(0.1, 0.9, 0.2);
    chk('高卷入走中央路径', elmHigh.route === '中央路径', elmHigh.route);
    chk('高卷入论据更有效', elmHigh.change > elmLow.change, elmHigh.change.toFixed(2) + '>' + elmLow.change.toFixed(2));

    // --- 锚定 ---
    var an = anchoring(1000, 600, 0.8, 0.7);
    chk('锚定权重在0-0.85', an.weight > 0 && an.weight <= 0.85, an.weight.toFixed(2));
    chk('最终值被拉向锚点', an.adjusted > 600, an.adjusted.toFixed(0));
    var an2 = anchoring(1000, 600, 0.1, 0.1);
    chk('弱锚影响更小', an2.weight < an.weight, an2.weight.toFixed(2));

    // --- 图尔敏 ---
    var tc = toulminCheck({ claim: '应该换供应商', grounds: ['交付延迟三次'], warrant: '延迟会拖累我们的交付', backing: '过去半年客户投诉增加', rebuttal: '除非新供应商更贵', qualifier: '大概率' });
    chk('图尔敏结构完整', tc.complete, tc.missing.join(','));
    var tc2 = toulminCheck({ claim: '应该换供应商', grounds: ['交付延迟三次'] });
    chk('缺保证被指出', tc2.missing.indexOf('保证') >= 0, tc2.missing.join(','));
    chk('缺保证时结论更弱', tc2.strength < tc.strength, tc.strength.toFixed(2) + '>' + tc2.strength.toFixed(2));

    // --- 冲突 ---
    var cs = conflictStyle(8, 8);
    chk('高坚持高合作=协作', cs.style === '协作', cs.style);
    chk('高坚持低合作=竞争', conflictStyle(8, 3).style === '竞争', conflictStyle(8, 3).style);
    chk('低坚持低合作=回避', conflictStyle(3, 3).style === '回避', conflictStyle(3, 3).style);
    var rec = recommendedStyle(9, 9, 3);
    chk('重要且关系重要→协作', rec.style === '协作', rec.style);
    chk('时间压力大→先止血', recommendedStyle(9, 9, 9).style === '竞争', recommendedStyle(9, 9, 9).style);

    // --- SBI ---
    var sbi = sbiFeedback('昨天评审会', '打断我三次', '觉得自己的想法没被听完');
    chk('SBI 文本包含情境', sbi.text.indexOf('昨天评审会') >= 0, sbi.text);
    chk('SBI 质量较高', sbi.quality >= 0.8, sbi.quality.toFixed(2));
    var sbiBad = sbiFeedback('会上', '你总是打断别人', '很不爽');
    chk('泛化表述降低质量', sbiBad.quality < sbi.quality, sbiBad.quality.toFixed(2));

    // --- 让步 ---
    var cp = concessionPlan(100, 60, 50, 4, 0.7);
    chk('让步步数正确', cp.offers.length === 5, cp.offers.length);
    chk('让步单调下降', cp.offers[0] > cp.offers[4], cp.offers.join('→'));
    chk('不跌破底线', cp.offers[4] >= 50 - 1e-9, cp.offers[4].toFixed(1));
    var ll = logroll([
      { name: '延长账期', costToMe: 2, valueToYou: 9 },
      { name: '降价', costToMe: 9, valueToYou: 3 }
    ]);
    chk('可交换项识别正确', ll.give[0].name === '延长账期', ll.give[0].name);

    // --- 可读性 ---
    var rd = readability('我们下周把方案定下来。先看预算，再看排期。');
    chk('可读性分数在0-100', rd.score >= 0 && rd.score <= 100, rd.score.toFixed(1));
    chk('短句更易读', rd.level !== '偏难', rd.level);
    var jd = jargonDensity('我们需要用贝叶斯网络做后验推断和敏感性分析', ['贝叶斯网络', '后验', '敏感性分析']);
    chk('术语密度可计算', jd.density > 0, jd.density.toFixed(2));

    // --- 渠道 ---
    var ch = channelChoice(0.9, 0.9, true);
    chk('高模糊高情绪→面对面', ch.channel === '面对面', ch.channel);
    chk('低模糊→文字', channelChoice(0.1, 0.1, false).channel === '文字/邮件', channelChoice(0.1, 0.1, false).channel);

    // --- 倾听/道歉/预反驳/叙事 ---
    chk('倾听层次标签', listeningLevel(2).label === '听情绪', listeningLevel(2).label);
    chk('完整道歉', apologyEffectiveness({ acknowledge: true, responsibility: true, remedy: true, commitment: true }).score === 1, 1);
    chk('缺承担被指出', apologyEffectiveness({ acknowledge: true }).missing.indexOf('responsibility') >= 0, 'ok');
    var ino = inoculation('这个方案值得试', ['成本太高', '风险太大']);
    chk('预反驳脚本非空', ino.script.length > 10, ino.script.length);
    chk('预反驳覆盖两项', ino.coverage === 2, ino.coverage);
    var star = starScore({ situation: '项目延期', task: '两周内上线', action: '重排优先级', result: '提前 3 天上线' });
    chk('STAR 满分', star.score >= 0.9, star.score.toFixed(2));
    chk('STAR 缺结果被指出', starScore({ situation: 'x', task: 'y', action: 'z' }).missing.indexOf('结果') >= 0, 'ok');

    // --- 叙事 ---
    chk('信任叙事非空', narrateTrust(t).length >= 2, 'ok');
    chk('冲突叙事非空', narrateConflict(cs).length >= 2, 'ok');
    chk('让步叙事非空', narrateConcession(cp).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    trustEquation: trustEquation, persuasionScore: persuasionScore,
    frameEffect: frameEffect, regulatoryFit: regulatoryFit,
    elmAttitudeChange: elmAttitudeChange, anchoring: anchoring,
    toulminCheck: toulminCheck,
    conflictStyle: conflictStyle, recommendedStyle: recommendedStyle, sbiFeedback: sbiFeedback,
    concessionPlan: concessionPlan, logroll: logroll,
    readability: readability, jargonDensity: jargonDensity, channelChoice: channelChoice,
    listeningLevel: listeningLevel, apologyEffectiveness: apologyEffectiveness,
    inoculation: inoculation, starScore: starScore,
    narrateTrust: narrateTrust, narrateConflict: narrateConflict, narrateConcession: narrateConcession,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Communication = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
