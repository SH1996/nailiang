/* ===== scripts/deep/08-argument.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 08 层：论证质量与认知偏差检测  ArgumentAnalyzer
 * ----------------------------------------------------------------------------
 * 为什么需要它：
 *   焦虑地做决定时，人的表述里往往藏着思维陷阱：
 *     - 「已经投入这么多了」→ 沉没成本谬误
 *     - 「万一错过就再也回不来了」→ 损失厌恶 + 稀缺效应
 *     - 「别人都买了/都留下了」→ 从众效应
 *     - 「我身边有个人赚翻了」→ 可得性偏差 / 幸存者偏差
 *     - 「要么现在全押，要么彻底放弃」→ 虚假两难
 *   内核若能把它们点出来，才是真正帮用户「冷静」，而不只是算概率。
 *
 * 本实现包含：
 *   1. 认知偏差词典（12 类偏差，每类含真实语言模式 + 反例校正）
 *   2. 偏差触发的语境消歧（否定句不算触发）
 *   3. 论证结构识别（主张 / 证据 / 限定 / 反问）
 *   4. 论证质量评分（证据充分性、限定词使用、绝对化措辞惩罚）
 *   5. 可读性评估（句长、句数、口语化）
 *   6. 生成《思维陷阱提示》供深度报告引用
 *
 * 依赖：MathX（可选，用于稳定统计）。
 * ========================================================================== */
'use strict';

function ArgumentAnalyzer(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;

  /* ---------- 1. 认知偏差语言模式库 ---------- */
  // 每类偏差：id / 名称 / 触发模式（正则）/ 校正提示
  var BIAS_PATTERNS = [
    {
      id: 'sunk_cost', name: '沉没成本',
      patterns: [/已经投入/, /投入了这么(多|久)/, /花了这么多(钱|时间|精力)/, /都坚持这么久了/, /不甘心/, /白费了/, /前期投入/],
      hint: '已经投入的成本无法收回，它不该成为继续的唯一理由。问自己：如果今天从零开始，还会选这条路吗？'
    },
    {
      id: 'loss_aversion', name: '损失厌恶',
      patterns: [/万一失去/, /错过就(再也不|没有)/, /怕(亏|错过|失去|后悔)/, /不能承受/, /承受不起/, /会后悔一辈子/],
      hint: '对损失的恐惧被放大了。把「可能失去的」和「可能得到的」放在同一张纸上对比，而不是只盯着前者。'
    },
    {
      id: 'bandwagon', name: '从众效应',
      patterns: [/别人都/, /大家(都|在)/, /身边(人|朋友)都/, /所有人都/, /大部分人(都|在)/, /跟着(大家|别人)/],
      hint: '别人的选择是信息，但不是答案。适合别人的时机和资源，未必和你的一样。'
    },
    {
      id: 'availability', name: '可得性偏差',
      patterns: [/我(朋友|同事|同学|身边有人)/, /听说(有人|谁)/, /看到(别人|人家)/, /新闻(说|里)/, /有个(案例|例子|故事)/],
      hint: '鲜活的个例容易掩盖整体的概率分布。一个朋友的成功，不能代表这条路的成功率。'
    },
    {
      id: 'false_dilemma', name: '虚假两难',
      patterns: [/要么.{2,12}要么/, /只能(二选一|这样|如此)/, /非此即彼/, /要么全(押|力|盘)/, /没有别的选择/],
      hint: '把问题框成只有两条路，往往是思维的偷懒。试着写出第三个、第四个选项，局面通常没那么窄。'
    },
    {
      id: 'anchoring', name: '锚定效应',
      patterns: [/原本(想|打算|价位)/, /以前(是|能|价)/, /一开始(想|觉得|定)/, /比(之前|原来)/, /降到?\d/],
      hint: '第一个数字或印象成了锚，后续判断都围着它转。试着忘掉那个初始数字，重新独立估值。'
    },
    {
      id: 'confirmation', name: '确认偏误',
      patterns: [/我就知道/, /果然/, /早就(说|觉得)/, /证明(我|了)/, /符合(预期|判断)/],
      hint: '人倾向于只看见支持自己的证据。主动找一条反对你的证据，能显著提升判断质量。'
    },
    {
      id: 'overconfidence', name: '过度自信',
      patterns: [/肯定/, /一定(会|能|没错)/, /绝对/, /百分百/, /必然/, /稳赚/, /不会(错|出事|亏)/],
      hint: '确定性的措辞值得警惕。把「一定」改成「我估计 70%」，你会发现判断更诚实也更可控。'
    },
    {
      id: 'recency', name: '近因偏差',
      patterns: [/最近(才|刚|才|一直)/, /这段时间/, / lately/i, /这几天/, /刚刚/],
      hint: '最近发生的事被过度加权。把时间轴拉长到半年、一年再看，结论可能不同。'
    },
    {
      id: 'status_quo', name: '现状偏误',
      patterns: [/至少(现在|目前)/, /还是(维持|保持|不动)/, /不变(应|总|比较)/, /别(折腾|动|改)/, /稳妥(点|些)?就(好是|是)/],
      hint: '「不变」也是一种选择，同样有成本。把维持现状的代价也算进去，再做对比。'
    },
    {
      id: 'social_proof_authority', name: '权威/群体背书',
      patterns: [/专家(说|建议)/, /大师/, /权威/, /群里(都|在)/, /大V/, /老师(说|建议)/],
      hint: '权威可以是参考，但不能替你承担后果。问问这个建议是否真的适用于你的具体处境。'
    },
    {
      id: 'emotional_reasoning', name: '情绪化推理',
      patterns: [/感觉(就是|肯定|一定)/, /我觉得(肯定|应该就)/, /心里(觉得|知道)/, /直觉(告诉我|觉得)/, /就是(觉得|感觉)/],
      hint: '感觉是重要的信号，但不是事实。把「我感觉」和「证据显示」分开写，会清晰很多。'
    }
  ];

  /* ---------- 2. 偏差检测（含否定消歧） ---------- */

  function isNegatedContext(text, index){
    // 否定消歧：识别紧邻的否定结构，同时避免把「回不来」「不错过」这类
    // 词内的「不」误当成对后面情绪词的否定。
    var prefix = text.slice(Math.max(0, index - 4), index);
    // 明确否定短语（认知动词 + 否定）直接修饰触发词
    if (/不觉得$|不认为$|不确定$|没觉得$|别以为$|并非$|未必$|不太$|不一定$/.test(prefix)) return true;
    // 单字否定副词紧邻（1~2 字内）
    if (/(并|未|也)?(不|没|无|别)$/.test(prefix)) return true;
    return false;
  }

  this.detectBiases = function(text){
    text = String(text || '');
    var found = [];
    BIAS_PATTERNS.forEach(function(bp){
      var hits = 0, matched = [];
      bp.patterns.forEach(function(re){
        var m = text.match(new RegExp(re.source, 'gi'));
        if (m){
          m.forEach(function(word){
            var idx = text.toLowerCase().indexOf(word.toLowerCase());
            if (!isNegatedContext(text, idx)){ hits++; matched.push(word); }
          });
        }
      });
      if (hits > 0){
        found.push({
          id: bp.id, name: bp.name, hits: hits,
          matched: matched.slice(0, 4),
          severity: clamp(hits / 3, 0.2, 1),
          hint: bp.hint
        });
      }
    });
    found.sort(function(a, b){ return b.hits - a.hits; });
    return found;
  };

  /* ---------- 3. 论证结构识别 ---------- */

  this.parseStructure = function(text){
    text = String(text || '');
    var claimMarkers = [/我认为/, /我(该|要|想)/, /要不要/, /该不该/, /是不是/, /要不要/];
    var evidenceMarkers = [/因为/, /由于/, /数据/, /事实上/, /证据/, /情况(是|是)/, /目前/, /现在/, /有\d/];
    var qualifierMarkers = [/可能/, /大概/, /也许/, /估计/, /或许/, /通常/, /一般/];
    var rhetoricalMarkers = [/难道/, /是不是(就)/, /何必/, /有什么(好|意义)/];

    var structure = { claims: [], evidence: [], qualifiers: [], rhetorical: [] };
    function collect(markers, bucket){
      markers.forEach(function(re){
        var m = text.match(new RegExp(re.source, 'g'));
        if (m) bucket.push.apply(bucket, m);
      });
    }
    collect(claimMarkers, structure.claims);
    collect(evidenceMarkers, structure.evidence);
    collect(qualifierMarkers, structure.qualifiers);
    collect(rhetoricalMarkers, structure.rhetorical);
    return structure;
  };

  /* ---------- 4. 论证质量评分 ---------- */

  this.assessQuality = function(text){
    text = String(text || '');
    var st = this.parseStructure(text);
    var biases = this.detectBiases(text);
    var absWords = (text.match(/一定|必然|绝对|百分百|肯定|永远不会|从来/g) || []).length;
    var qualifierRatio = st.qualifiers.length / (st.claims.length + st.evidence.length + 1);
    var evidenceDensity = st.evidence.length / Math.max(1, text.length / 20);

    // 评分：证据加分、限定词加分、绝对化扣分、偏差扣分
    var score = 60;
    score += Math.min(15, st.evidence.length * 4);
    score += Math.min(10, qualifierRatio * 20);
    score -= absWords * 6;
    score -= biases.reduce(function(s, b){ return s + b.severity * 5; }, 0);
    score = clamp(Math.round(score), 0, 100);

    var verdict = score >= 75 ? '论证较清晰：有证据、有限定，值得认真对待。'
                : score >= 50 ? '论证基本成立，但部分表述偏绝对或缺少证据支撑。'
                : '论证中存在较多思维陷阱或绝对化表述，建议先冷静整理事实再决定。';

    return { score: score, verdict: verdict, structure: st, absoluteWords: absWords, biases: biases };
  };

  /* ---------- 5. 可读性 ---------- */

  this.readability = function(text){
    text = String(text || '');
    var sentences = text.split(/[。！？!?；;]/).filter(function(s){ return s.trim().length > 0; });
    var avgLen = sentences.length ? sentences.reduce(function(s, x){ return s + x.length; }, 0) / sentences.length : 0;
    var longSentences = sentences.filter(function(s){ return s.length > 40; }).length;
    var colloquial = (text.match(/吧|呢|啊|嘛|挺|蛮|咋|啥|搞定|靠谱/g) || []).length;
    return {
      sentenceCount: sentences.length,
      avgSentenceLength: Math.round(avgLen),
      longSentences: longSentences,
      colloquialMarkers: colloquial,
      level: avgLen > 45 ? 'dense' : avgLen > 25 ? 'moderate' : 'clear',
      note: longSentences > 2 ? '有几个很长的句子，拆解成短句后更容易看清逻辑。' : '表达节奏适中。'
    };
  };

  /* ---------- 6. 面向内核：生成思维陷阱报告 ---------- */

  this.buildInsight = function(question, analysis){
    var biases = this.detectBiases(question);
    var quality = this.assessQuality(question);
    var readable = this.readability(question);
    var emo = (analysis && analysis.emotion) || {};

    var traps = biases.slice(0, 3).map(function(b){
      return { name: b.name, severity: b.severity, hint: b.hint, matched: b.matched };
    });

    // 情绪强度本身就构成一个「需要先冷静」的信号
    if (emo.tone === 'negative' && (emo.intensity || 0) > 0.5 && traps.length < 3){
      traps.push({
        name: '情绪高压', severity: emo.intensity,
        hint: '你此刻的负面情绪较强。强烈的情绪会压缩思考带宽，先把「事实」和「感受」分开写下来。',
        matched: []
      });
    }

    var narrative = traps.length
      ? '我在你的描述里识别到 ' + traps.length + ' 个需要留意的思维陷阱：' + traps.map(function(t){ return t.name; }).join('、') + '。它们不会让决定自动变错，但会系统性地扭曲你对概率的估计。'
      : '你的表述里没有明显的思维陷阱，这本身就说明你在比较冷静地看待问题——这是做出好决定的前提。';

    return {
      biases: biases,
      traps: traps,
      quality: quality,
      readability: readable,
      narrative: narrative,
      calmAdvice: traps.length ? traps[0].hint : emo.strategy || '先深呼吸，把问题和情绪分开，再逐条看清每条路。'
    };
  };

  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }

  /* ---------- 7. 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var aa = new ArgumentAnalyzer();

    // 各类偏差应被识别
    chk('沉没成本', aa.detectBiases('我已经投入这么多了，不甘心就这样放弃。').some(function(b){ return b.id==='sunk_cost'; }));
    chk('损失厌恶', aa.detectBiases('万一错过这个机会就再也回不来了，怕后悔。').some(function(b){ return b.id==='loss_aversion'; }));
    chk('从众', aa.detectBiases('身边朋友都买了，大家都在投。').some(function(b){ return b.id==='bandwagon'; }));
    chk('可得性', aa.detectBiases('我朋友去年靠这个赚翻了。').some(function(b){ return b.id==='availability'; }));
    chk('虚假两难', aa.detectBiases('要么现在全力押上，要么就彻底放弃。').some(function(b){ return b.id==='false_dilemma'; }));
    chk('过度自信', aa.detectBiases('这个决定我百分百不会错。').some(function(b){ return b.id==='overconfidence'; }));
    chk('情绪化推理', aa.detectBiases('我感觉就是应该辞职。').some(function(b){ return b.id==='emotional_reasoning'; }));

    // 否定消歧：「不觉得一定」不应算过度自信
    var neg = aa.detectBiases('我不觉得一定会成功。');
    chk('否定消歧', !neg.some(function(b){ return b.id==='overconfidence'; }), JSON.stringify(neg.map(function(b){return b.id})));

    // 无偏差文本
    chk('干净文本无误报', aa.detectBiases('目前的状况是这样：我有三个选项。').length === 0,
        JSON.stringify(aa.detectBiases('目前的状况是这样：我有三个选项。').map(function(b){return b.id})));

    // 论证结构
    var st = aa.parseStructure('我认为该辞职，因为现在有更好的机会，可能风险也不大。');
    chk('识别主张', st.claims.length > 0);
    chk('识别证据', st.evidence.length > 0);
    chk('识别限定', st.qualifiers.length > 0);

    // 质量评分：绝对化 + 偏差应拉低分数
    var qBad = aa.assessQuality('我觉得肯定不会错，别人都这么做，我已经投入这么多了不能放弃。');
    var qGood = aa.assessQuality('我认为可以试水，因为目前有初步证据，可能还需要再观察一个月。');
    chk('质量有区分度', qGood.score > qBad.score, 'bad='+qBad.score+' good='+qGood.score);
    chk('质量有结论', !!qBad.verdict && !!qGood.verdict);

    // 可读性
    var rd = aa.readability('短句。另一句。');
    chk('可读性统计', rd.sentenceCount === 2 && rd.level === 'clear', JSON.stringify(rd));

    // 内核洞察
    var insight = aa.buildInsight('我已经投入这么多了，不甘心放弃，感觉肯定没错。', { emotion:{ tone:'negative', intensity:0.7, strategy:'先冷静' } });
    chk('洞察有陷阱', insight.traps.length > 0, String(insight.traps.length));
    chk('洞察有叙事', !!insight.narrative && !!insight.calmAdvice);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = ArgumentAnalyzer; }
