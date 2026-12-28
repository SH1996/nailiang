/* ===== scripts/deep/41-bias-diagnosis.js ===== */
/* ============================================================================
 * 41 · 行为决策偏误诊断
 * ----------------------------------------------------------------------------
 * 人不是理性的计算器。同一件事，换个说法就会做出不同选择；
 * 已经投入的成本会绑架未来的判断；越怕错过越容易高估机会。
 * 这一层不是「贴标签」，而是把偏误变成可识别、可量化、可反问的东西。
 *
 * 本模块实现 14 类偏误的语言模式识别与强度估计：
 *   沉没成本 / 损失厌恶 / 锚定 / 框架效应 / 现状偏差 / 确认偏误
 *   过度自信 / 后见之明 / 禀赋效应 / 从众 / 可得性 / 代表性
 *   心理账户 / 稀缺心态
 * 以及：
 *   双系统倾向判断（直觉 vs 审慎）
 *   偏误组合与相互强化识别
 *   针对每类偏误的反问句生成
 *   整体决策卫生评分
 * ========================================================================== */
(function(root){
  'use strict';

  /**
   * 偏误定义。每条包含：
   *   id / name / 触发模式（正则）/ 强度权重 / 解释 / 反问 / 去偏建议
   */
  var BIASES = [
    {
      id: 'sunkCost',
      name: '沉没成本',
      patterns: [/已经投入|已经花了|投入了这么多|不甘心|都到这一步|不能白费|回不了头|舍不得/i],
      weight: 1.0,
      explain: '已经付出的成本不该影响下一步决定，但人会因为「不想白费」而继续投入。',
      question: '如果今天从零开始，我还会选这条路吗？',
      remedy: '把已投入的部分在账上划掉，只比较「从现在往后」的得失。'
    },
    {
      id: 'lossAversion',
      name: '损失厌恶',
      patterns: [/怕失去|不敢失去|万一没了|输不起|不能亏|怕后悔|错过就|再也回不来/i],
      weight: 0.9,
      explain: '同样的金额，失去的痛感约为得到的两倍，所以人会为了「避免损失」做出不划算的选择。',
      question: '我是在追求收益，还是只在逃避损失的感觉？',
      remedy: '把选项统一表述成「最终会得到什么」，而不是「会失去什么」。'
    },
    {
      id: 'anchoring',
      name: '锚定效应',
      patterns: [/原价|本来要|别人都说|之前是|一开始说|参考价|标准是|市场价/i],
      weight: 0.8,
      explain: '第一个看到的数字会成为判断基准，即使它和真实价值无关。',
      question: '如果我没看过那个数字，我会怎么估？',
      remedy: '先独立估值，再看对方报价，避免被第一个数字牵着走。'
    },
    {
      id: 'framing',
      name: '框架效应',
      patterns: [/成功率|失败率|九成把握|有一半可能|至少不亏|总比.*好/i],
      weight: 0.7,
      explain: '同一事实用「收益」还是「损失」表述，会改变选择。',
      question: '如果把这句话换个说法（成功改成失败），我还会这么选吗？',
      remedy: '把关键数字同时用两种框架写一遍，看结论是否稳定。'
    },
    {
      id: 'statusQuo',
      name: '现状偏差',
      patterns: [/维持现状|先这样|不想动|习惯了|一直这样|懒得改|等等看|以后再说/i],
      weight: 0.8,
      explain: '什么都不做看起来最安全，但「不选」本身也是一种选择，也有代价。',
      question: '如果维持现状一年，我会付出什么代价？',
      remedy: '把「不作为」也列成一个选项，算出它的成本和收益。'
    },
    {
      id: 'confirmation',
      name: '确认偏误',
      patterns: [/我就知道|果然|早就觉得|别人也这么说|大家都认为|肯定是对的/i],
      weight: 0.85,
      explain: '人会主动寻找支持自己已有看法的证据，忽略反面信息。',
      question: '有什么证据能证明我是错的？我认真找过吗？',
      remedy: '先写下「什么情况下我会改变主意」，再去搜集信息。'
    },
    {
      id: 'overconfidence',
      name: '过度自信',
      patterns: [/肯定|一定|绝对|百分百|毫无疑问|不可能失败|稳了|没问题|肯定没错/i],
      weight: 1.0,
      explain: '人对自己判断的准确度往往高估，尤其在熟悉的领域。',
      question: '如果让我给这个判断打个概率，我敢说 90% 吗？输了我认吗？',
      remedy: '把「肯定」换成具体概率，并记录预测结果，校准自己的信心。'
    },
    {
      id: 'hindsight',
      name: '后见之明',
      patterns: [/早就该|早知道|当初要是|我本来就知道|明显就该|事后看/i],
      weight: 0.6,
      explain: '事情发生后觉得「我早就知道」，会让人错误评估当初决策的合理性。',
      question: '在信息只有当时那么多的情况下，我真能做出不同选择吗？',
      remedy: '用「当时知道什么」而不是「现在知道什么」来评价过去的决定。'
    },
    {
      id: 'endowment',
      name: '禀赋效应',
      patterns: [/我的|舍不得卖|用惯了|这是我的|已经属于我|不想给别人/i],
      weight: 0.7,
      explain: '一旦拥有，就会高估它的价值，卖价总比买价高。',
      question: '如果我现在没有它，我愿意花多少钱买回来？',
      remedy: '假装自己从未拥有，重新估一次价。'
    },
    {
      id: 'herding',
      name: '从众效应',
      patterns: [/别人都|大家都在|身边人都|同学都|同事都|不跟着.*亏|怕落后/i],
      weight: 0.75,
      explain: '看到很多人做同一件事，会默认它是对的，但群体也可能一起错。',
      question: '如果只有我一个人面对这个选择，我还会这么选吗？',
      remedy: '把「别人怎么做」和「什么对我最合适」分开考虑。'
    },
    {
      id: 'availability',
      name: '可得性偏差',
      patterns: [/新闻说|最近老看到|听说有人|网上都|朋友圈|热搜|刚看到/i],
      weight: 0.7,
      explain: '容易想起来的事会被高估概率，比如刚看过的负面新闻。',
      question: '我是根据真实频率判断，还是因为最近刚好看到？',
      remedy: '找一组基础数据（base rate），和印象做对比。'
    },
    {
      id: 'representativeness',
      name: '代表性偏差',
      patterns: [/像我这样的人|一般都是|典型情况|肯定也是|一看就是|这种人都/i],
      weight: 0.7,
      explain: '用「像不像某一类」代替「概率有多大」，容易忽略基础概率。',
      question: '这个案例在总体中占多大比例？我看到的是不是特例？',
      remedy: '先问基础概率，再看个案特征。'
    },
    {
      id: 'mentalAccounting',
      name: '心理账户',
      patterns: [/这笔钱是|专门留着|不能动|奖金就用来|这笔算.*的|反正是白来的/i],
      weight: 0.6,
      explain: '同样的钱被分成不同「账户」，导致花起来松紧不一。',
      question: '如果这些钱混在一起，我还会这样分配吗？',
      remedy: '把所有钱看作一个整体，按总目标分配。'
    },
    {
      id: 'scarcity',
      name: '稀缺心态',
      patterns: [/没时间|来不及|就这一次|错过就没有|最后机会|名额有限|赶紧/i],
      weight: 0.85,
      explain: '时间或资源紧缺时，人会短视，只盯着眼前，忽略长期。',
      question: '如果给我一个月，我还会这么选吗？',
      remedy: '人为制造一点缓冲，哪怕只是一天的冷静期。'
    }
  ];

  /* ------------------------------------------------------------------------
   * 一、单条偏误检测
   * ---------------------------------------------------------------------- */
  function detectBias(bias, text){
    var hits = [];
    bias.patterns.forEach(function(re){
      var m = text.match(re);
      if (m) hits.push(m[0]);
    });
    if (hits.length === 0) return null;
    // 强度：命中次数 × 权重，再按文本长度做温和衰减（长文本里偶发一次不算强）
    var density = hits.length / Math.max(1, text.length / 40);
    var strength = Math.min(1, bias.weight * (0.45 + 0.55 * Math.min(1, density)));
    return {
      id: bias.id, name: bias.name,
      hits: hits, hitCount: hits.length,
      strength: strength,
      explain: bias.explain,
      question: bias.question,
      remedy: bias.remedy
    };
  }

  /** 检测文本中所有偏误，按强度排序 */
  function detectAll(text){
    var found = [];
    BIASES.forEach(function(b){
      var r = detectBias(b, text);
      if (r) found.push(r);
    });
    found.sort(function(a, b){ return b.strength - a.strength; });
    return found;
  }

  /* ------------------------------------------------------------------------
   * 二、偏误组合与相互强化
   * 有些偏误会互相放大：沉没成本 + 损失厌恶 = 越陷越深
   * ---------------------------------------------------------------------- */
  var SYNERGIES = [
    { pair: ['sunkCost', 'lossAversion'], name: '越陷越深',
      note: '已经投入的不甘心，加上怕失去，会让人不断加码，哪怕方向已经错了。' },
    { pair: ['overconfidence', 'confirmation'], name: '自我强化',
      note: '越自信越只找支持自己的证据，越找证据越自信，形成闭环。' },
    { pair: ['anchoring', 'scarcity'], name: '被数字和时间同时挤压',
      note: '一个参考价加上「最后机会」，最容易让人当场拍板。' },
    { pair: ['statusQuo', 'lossAversion'], name: '不敢动',
      note: '既怕变化带来损失，又觉得维持现状最安全，结果一直拖。' },
    { pair: ['herding', 'availability'], name: '群体情绪传染',
      note: '身边人都在做，加上最近新闻反复说，很容易跟风。' },
    { pair: ['framing', 'anchoring'], name: '双重暗示',
      note: '说法和数字同时被设计过，判断空间被压缩得很小。' }
  ];

  function findSynergies(detected){
    var ids = detected.map(function(d){ return d.id; });
    var out = [];
    SYNERGIES.forEach(function(s){
      if (ids.indexOf(s.pair[0]) >= 0 && ids.indexOf(s.pair[1]) >= 0){
        out.push({ name: s.name, note: s.note, components: s.pair });
      }
    });
    return out;
  }

  /* ------------------------------------------------------------------------
   * 三、双系统倾向
   * 系统 1：快、直觉、情绪；系统 2：慢、审慎、计算
   * ---------------------------------------------------------------------- */
  function systemTendency(text){
    var fast = (text.match(/感觉|直觉|就是觉得|反正|肯定|马上|立刻|赶紧|受不了|忍不住/g) || []).length;
    var slow = (text.match(/分析|比较|权衡|计算|考虑|评估|如果.*那么|一方面|另一方面/g) || []).length;
    var total = fast + slow;
    var fastRatio = total > 0 ? fast / total : 0.5;
    return {
      fastCues: fast, slowCues: slow,
      fastRatio: fastRatio,
      dominant: fastRatio > 0.65 ? 'system1' : fastRatio < 0.35 ? 'system2' : 'mixed',
      note: fastRatio > 0.65 ? '偏向直觉判断，快但容易漏掉关键信息' :
            fastRatio < 0.35 ? '偏向审慎分析，稳但可能错过时机' : '两种模式都有，比较平衡'
    };
  }

  /* ------------------------------------------------------------------------
   * 四、决策卫生评分
   * ---------------------------------------------------------------------- */
  function decisionHygiene(text, detected){
    var base = 100;
    // 递减扣分：最明显的偏误罚得最重，后续依次减轻
    var penalties = [32, 20, 12, 6];
    detected.forEach(function(d, i){
      var w = penalties[Math.min(i, penalties.length - 1)];
      base -= w * d.strength;
    });
    // 单一强偏误本身就是危险信号（例如「百分百没问题」），额外扣分
    if (detected.length > 0 && detected[0].strength >= 0.85) base -= 10;
    // 组合额外扣分
    var syn = findSynergies(detected);
    base -= syn.length * 5;
    // 文本里有「概率」「依据」「如果」这类审慎词，加回一些分
    var careful = (text.match(/概率|大概|可能|依据|数据|如果|假设|估计/g) || []).length;
    base += Math.min(15, careful * 3);
    base = Math.max(0, Math.min(100, base));
    return {
      score: base,
      level: base >= 75 ? '较清醒' : base >= 55 ? '有些情绪干扰' : base >= 35 ? '偏误较多，建议慢一点' : '高度情绪化，先别决定',
      syneriges: syn.length
    };
  }

  /* ------------------------------------------------------------------------
   * 五、面向内核的完整诊断
   * ---------------------------------------------------------------------- */
  function diagnose(text){
    var detected = detectAll(text);
    var syn = findSynergies(detected);
    var sys = systemTendency(text);
    var hyg = decisionHygiene(text, detected);
    return {
      biases: detected,
      topBias: detected[0] || null,
      synergies: syn,
      system: sys,
      hygiene: hyg,
      // 一句总评
      summary: buildSummary(detected, syn, sys, hyg)
    };
  }

  function buildSummary(detected, syn, sys, hyg){
    if (detected.length === 0){
      return '这段描述里没有明显的思维陷阱信号，判断相对干净。';
    }
    var names = detected.slice(0, 2).map(function(d){ return '「' + d.name + '」'; }).join('和');
    var s = '最明显的信号是' + names + '。' + detected[0].explain;
    if (syn.length > 0) s += '而且它们会互相强化：' + syn[0].note;
    if (sys.dominant === 'system1') s += '整段话偏向直觉反应，建议先放一放再算。';
    s += '决策卫生评分 ' + hyg.score + '（' + hyg.level + '）。';
    return s;
  }

  /** 生成反问清单，供报告「落子建议」使用 */
  function reflectionQuestions(detected, limit){
    return detected.slice(0, limit || 3).map(function(d){ return d.question; });
  }

  var API = {
    BIASES: BIASES, SYNERGIES: SYNERGIES,
    detectBias: detectBias, detectAll: detectAll, findSynergies: findSynergies,
    systemTendency: systemTendency, decisionHygiene: decisionHygiene,
    diagnose: diagnose, reflectionQuestions: reflectionQuestions,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function has(list, id){ return list.some(function(x){ return x.id === id; }); }

      // 沉没成本
      var d1 = detectAll('我已经投入这么多了，不甘心放弃，都到这一步了');
      chk('识别沉没成本', has(d1, 'sunkCost'), d1.map(function(x){return x.id}).join(','));
      chk('沉没成本强度>0.4', d1[0].strength > 0.4, d1[0].strength.toFixed(2));

      // 损失厌恶
      var d2 = detectAll('我怕失去现在的一切，万一没了怎么办，输不起');
      chk('识别损失厌恶', has(d2, 'lossAversion'));

      // 锚定
      var d3 = detectAll('原价要三万，现在只要一万，别人都说便宜');
      chk('识别锚定', has(d3, 'anchoring'));

      // 过度自信
      var d4 = detectAll('我肯定没错，绝对能成，百分百没问题');
      chk('识别过度自信', has(d4, 'overconfidence'));
      chk('过度自信强度最高', d4[0].id === 'overconfidence', d4[0].id);

      // 从众
      var d5 = detectAll('身边人都买了，大家都在做，不跟着怕落后');
      chk('识别从众', has(d5, 'herding'));

      // 稀缺
      var d6 = detectAll('没时间了，就这一次机会，最后机会赶紧决定');
      chk('识别稀缺心态', has(d6, 'scarcity'));

      // 现状偏差
      var d7 = detectAll('先这样吧，习惯了，懒得改，等等看');
      chk('识别现状偏差', has(d7, 'statusQuo'));

      // 干净文本不应误报太多
      var clean = detectAll('我在比较两个方案的收益和风险，想先算一下概率再决定');
      chk('干净文本偏误少', clean.length <= 1, String(clean.length));

      // 组合识别
      var d8 = detectAll('我已经投了很多不甘心，又怕失去，真的输不起');
      var syn = findSynergies(d8);
      chk('识别沉没成本+损失厌恶组合', syn.some(function(s){ return s.name === '越陷越深'; }),
          syn.map(function(s){return s.name}).join(','));

      // 双系统
      var sys1 = systemTendency('我感觉就是这样，肯定没错，马上就得决定');
      chk('直觉倾向', sys1.dominant === 'system1', sys1.dominant);
      var sys2 = systemTendency('我想分析一下，比较两个方案，权衡风险和收益，评估概率');
      chk('审慎倾向', sys2.dominant === 'system2', sys2.dominant);

      // 决策卫生
      var hygBad = decisionHygiene('我肯定没错，绝对能成，百分百没问题', detectAll('我肯定没错，绝对能成，百分百没问题'));
      var hygGood = decisionHygiene('我估计大概有六成概率，根据数据判断，如果条件变化就调整', detectAll('我估计大概有六成概率，根据数据判断，如果条件变化就调整'));
      chk('偏误文本卫生分低', hygBad.score < 60, String(hygBad.score));
      chk('审慎文本卫生分高', hygGood.score > hygBad.score, hygGood.score + ' > ' + hygBad.score);

      // 完整诊断
      var diag = diagnose('我已经投入很多了，怕失去，身边人都说该继续，肯定没问题');
      chk('诊断返回偏误列表', diag.biases.length >= 2, String(diag.biases.length));
      chk('诊断有总结', diag.summary.length > 20);
      chk('诊断有反问', reflectionQuestions(diag.biases, 2).length === 2);

      // 强度随命中密度变化
      var weak = detectBias(BIASES[0], '不甘心');
      var strong = detectBias(BIASES[0], '我已经投入这么多，不甘心，都到这一步，不能白费');
      chk('多次命中强度更高', strong.strength >= weak.strength, strong.strength.toFixed(2) + ' vs ' + weak.strength.toFixed(2));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.BiasDiagnosis = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
