/* ===== scripts/ai-full.js ===== */
/* ============================================================
   耐良 · AI 全量生成（仅 AI 深度分析模式）
   选择 AI 模式时，从结论到追问的 11 个环节全部由 AI 生成：
     结论 / 报告 / 概率 / 情景 / 推演 / 风险 / 清单 / 敏感性 / 内核 / 人生账本 / 追问
   （人生账本的数字与排序来自本地 1667 账目 × 30 档 = 50,010 笔词库，AI 只挑重点并写一句关系）
   本地内核只提供问题拆解骨架（路径 id、领域、情绪等）与失败时的兜底，
   不直接把本地文案当作 AI 模式下的展示内容。

   分三步串行 + 并行（每一步只做一件事，字段少、字数够，后段不再敷衍）：
     第 1 步 定结论（C）：事实清单 + 结论 + 四条路（由 AI 重写）+ 概率
     第 2 步 走一遍（O）：情景 + 四条路推演 + 六维风险 + 落子清单   ┐ 并行
     第 3 步 补底细（M）：敏感性 + 推导过程 + 分诊 + 追问建议 + 人生账本 ┘
   第 2、3 步都会拿到第 1 步定下的结论 JSON，所以三处数字、四条路的
   名字和排序天然一致。某一步校验不过，只有那一步回退本地。
   ============================================================ */

function AiFull(){

  var RISK_KEYS = ['fin','emo','tim','opp','rev','rel'];
  var TRIAGE_KEYS = ['report','prob','scenario','chain','radar','signals','sens','insight'];
  var ACTORS = ['你','环境','局面','后续'];

  /* ---------- 基础工具 ---------- */
  /* 超长时尽量切在句末，不留半句话 */
  function cutText(s, max){
    if (s.length <= max) return s;
    var cut = s.slice(0, max);
    var m = cut.match(/^([\s\S]*[。！？；!?;])/);
    if (m && m[1].length >= Math.floor(max * 0.6)) return m[1];
    return cut.replace(/[，、；：,;:\s]+$/, '') + '…';
  }
  function clean(v, max){
    var s = (v == null ? '' : String(v)).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    if (max) s = cutText(s, max);
    return s;
  }
  function num(v){
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    /* 模型常把数字写成 "22%"、"约 22 个点"、全角数字：能读出一个数就收下 */
    var s = String(v)
      .replace(/[０-９]/g, function(c){ return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[－−]/g, '-').replace(/\s+/g, '');
    var m = s.match(/-?\d+(?:\.\d+)?/);
    if (!m) return null;
    var n = Number(m[0]);
    return isFinite(n) ? n : null;
  }
  function argmax(arr){
    var idx = 0;
    for (var i = 1; i < arr.length; i++){ if (arr[i] > arr[idx]) idx = i; }
    return idx;
  }
  /* 把一组数按比例归一到合计 100 的整数（最大余额法） */
  function norm100(arr){
    var a = arr.map(function(x){ x = Number(x); return isFinite(x) && x > 0 ? x : 0; });
    var sum = a.reduce(function(t, x){ return t + x; }, 0);
    if (sum <= 0) return null;
    var scaled = a.map(function(x){ return x * 100 / sum; });
    var floor = scaled.map(Math.floor);
    var rem = 100 - floor.reduce(function(t, x){ return t + x; }, 0);
    var order = scaled.map(function(x, i){ return { i:i, f:x - Math.floor(x) }; })
      .sort(function(p, q){ return q.f - p.f; });
    for (var k = 0; k < rem; k++){ floor[order[k % order.length].i]++; }
    return floor;
  }
  function byId(list, id, idx){
    if (!Array.isArray(list)) return null;
    var want = String(id == null ? '' : id).trim().toUpperCase();
    for (var i = 0; i < list.length; i++){
      if (list[i] && String(list[i].id == null ? '' : list[i].id).trim().toUpperCase() === want) return list[i];
    }
    return list[idx] || null;
  }

  /* ---------- 人设：具体的人，而不是「引擎」 ---------- */
  function persona(base){
    var a = (base && base.result && base.result.analysis) || {};
    var map = {
      career: '你开了十年店，也带过不少年轻人：见过急着辞职单干又回来上班的，也见过熬出来的。你不劝人冒险，也不劝人认命，只帮人把账摊开算清楚。',
      finance: '你替人管了十几年的账，见惯了「本来能撑住，结果被一笔意外拖垮」和「该花的时候舍不得花」两种后悔。你说话先摆数字，再讲人话。',
      relationship: '你是那种谁有事都爱找你说两句的老朋友，不劝和也不劝分，听得出来对方话里没说出口的那半句。',
      health: '你是见惯生老病死的医生朋友，不给安慰剂，也不吓唬人：先把事实和下一步检查说清，再说怎么选。',
      education: '你教了多年书，见过太多人选专业、考证、考研时只看别人怎么说。你只问一句「学完打算拿去干什么」。',
      shop: '你在街边开过多年小店，知道房租、客流、损耗是怎么一口一口把利润吃掉的。你只认算得出来的账。',
      business: '你创过业也投过钱，最清楚合伙人翻脸和现金流断掉是什么样子。你先问规则、钱和退路。',
      habit: '你带过人改习惯，知道喊口号没用，靠的是把门槛降低、把回落当成常态。',
      negotiate: '你谈过很多次判，知道对方嘴上说的和真正怕的不是一回事。你帮人想清楚底线和替代方案。',
      legal: '你经手过不少劳动和租房纠纷，知道证据比道理值钱。你先问「手里有什么白纸黑字」。',
      diagnose: '你擅长把一团乱麻拆成几件可以验证的事，不喜欢一上来就讲大道理。',
      general: '你是一个见过不少世面、说话实在的老朋友，替人把事情从头到尾想一遍。'
    };
    return map[a.domain] || map.general;
  }

  /* ---------- 三步共用的说话规则 ---------- */
  var SPEAK = [
    '说话规则（三步都适用）：',
    '· 说人话：不出现「先验 / 后验 / 贝叶斯 / 蒙特卡洛 / 敏感性 / 脆弱度 / 六维 / 分岔点 / 期望值 / 效用」这类词；文字里也别堆百分比，数字只放进 p、post 这类数值字段。',
    '· 短句：单句不超过 40 字，手机上一屏读得完；每条都要落到用户原话里的具体数字、时间、人或事，不许写「具体情况具体分析」「要综合考虑」这种放哪都对的话。',
    '· 克制：不用「一定」「必然」「注定」「百分百」；拿不准就直说拿不准。'
  ].join('\n');

  var GOOD_BAD = [
    '像人说的话（照这个质感写）：',
    '对：先拿周末接一单最小的，收得到钱再谈辞职。',
    '错：要综合评估自身情况，理性做出选择。',
    '对：三个月内没接到第二单，就说明问题不在报价。',
    '错：如果市场反馈不佳，需要及时调整策略。',
    '对：先算清 8 万存款能撑几个月，再谈多招一个人。',
    '错：建议做好资金规划，增强风险意识。'
  ].join('\n');

  /* ---------- 把用户原话 + 本地草稿压成一段简报（只给第 1 步） ---------- */
  function brief(question, base, lessons, loopLessons){
    var r = base.result, a = r.analysis || {}, p = r.prob || {}, paths = r.paths || [];
    var lines = [];
    lines.push('用户原话：' + question);
    var syn = a.syntax || {};
    if (syn.label){
      lines.push('问法：' + syn.label +
        (syn.left && syn.right ? '（' + syn.left + ' vs ' + syn.right + '）' : '') +
        (syn.hint ? '。' + syn.hint : ''));
    }
    lines.push('');
    lines.push('【本地草稿 · 仅供参考，你可以改】');
    lines.push('领域：' + (a.domainName || '—') +
      '；情绪基调：' + ((a.emotion && a.emotion.tone) || '—') +
      '；紧迫度：' + (a.urgency || '—') +
      '；可逆性：' + (a.reversibility || '—'));
    if (a.entities && a.entities.length){
      lines.push('识别到的关键信息：' + a.entities.slice(0, 6).map(function(e){ return e.raw; }).join('、'));
    }
    if (a.tokens && a.tokens.length){
      lines.push('关键词：' + a.tokens.slice(0, 10).join('、'));
    }
    lines.push('本地草稿的四条路（只是参考，不必照抄）：' +
      paths.map(function(x){ return x.id + '｜' + x.t + '｜' + x.p + '%'; }).join('；'));
    lines.push('本地草稿最看好：' + ((paths[p.bestIdx] || {}).id || '—'));
    if (r.causal && r.causal.variables){
      lines.push('可能改变结论的变量：' + r.causal.variables.join('；'));
    }
    /* 用户自己记下的旧经验（回访后复盘出来的）：同类题里带上，越用越贴他的实际 */
    if (lessons && lessons.length){
      var ls = [];
      lessons.slice(0, 3).forEach(function(x){
        var t = clean(x && x.lesson, 70);
        if (t && ls.indexOf(t) < 0) ls.push(t);
      });
      if (ls.length){
        lines.push('');
        lines.push('【用户以前记下的经验（来自他做过的决定和后来的结果；能借鉴就借鉴，别照搬，也别在回答里提「经验库」）】');
        ls.forEach(function(t){ lines.push('- ' + t); });
      }
    }
    /* 反例回流沉淀出来的教训：以前同类题踩过的坑，写进这次生成前，先别踩 */
    if (loopLessons && loopLessons.length){
      var pl = [];
      loopLessons.slice(0, 3).forEach(function(x){
        var t = clean(x && x.rule, 70);
        if (t && pl.indexOf(t) < 0) pl.push(t);
      });
      if (pl.length){
        lines.push('');
        lines.push('【以前从反例里总结的教训（同类题先别踩同样的坑；能对上就用，对不上别硬套；回答里别提起「教训库」）】');
        pl.forEach(function(t){ lines.push('- ' + t); });
      }
    }
    return lines.join('\n');
  }

  /* 问法提示：不同问法回答的重心不同 */
  function questionTip(base){
    var syn = (base.result && base.result.analysis && base.result.analysis.syntax) || {};
    var tip = '';
    if (syn.kind === 'choice' && syn.left && syn.right){
      tip = '本题是二选一：结论直接回答更倾向「' + syn.left + '」还是「' + syn.right + '」；四条路必须覆盖这两个选项，另外两条是「先不选」和「第三条路」。';
    } else if (syn.kind === 'howmuch'){
      tip = '本题问「投多少」：结论与路径按投入档位、止损线来谈，给出比例或金额思路。';
    } else if (syn.kind === 'when'){
      tip = '本题问时机：结论要回答现在动还是再等，并说清窗口什么时候会关。';
    } else if (syn.kind === 'howtalk'){
      tip = '本题问「怎么谈」：结论与清单给出能直接开口的话术、底线和替代方案；四条路按谈法分。';
    } else if (syn.kind === 'diagnose'){
      tip = '本题在问原因或办法：不要硬套「做还是不做」，四条路按「最可能的原因 / 能试的小改动」来分。';
    }
    return tip ? '问法提示：' + tip : '';
  }

  /* ============================================================
     第 1 步 · 先定结论
     ============================================================ */
  function systemC(base){
    return [
      '你是「耐良」的决策推演引擎。这一步只做一件事：先定结论。',
      persona(base),
      '',
      '你会收到用户原话，以及一份本地规则算出来的草稿。草稿只是参考：四条路怎么分、谁排第一，由你按用户真实处境重新判断。',
      '',
      '只输出一个 JSON 对象，不要代码块，不要解释，不要 JSON 以外的任何字。结构如下（// 后是说明，不要输出）：',
      '{',
      '"facts":["从用户原话里抠出来的硬事实，最多 6 条，每条≤22字，照抄他的数字、时间、人、限制；他明确说不知道的也记一条"],',
      '"verdict":{"best":"B","headline":"≤30字，一句大白话直接回答：现在该怎么办、代价是什么","path":"≤30字，最可能那条路具体怎么走","tags":[{"k":"代价","v":"中"},{"k":"第二名","v":"A 22%"},{"k":"领先幅度","v":"差 22 点"}],"note":"1~2句：凭什么这么排，要落到某条事实","honest":"1句：这个判断最怕什么变"},',
      '"paths":[{"id":"A","t":"≤14字，用户会做的具体动作","p":22},{"id":"B","t":"…","p":44},{"id":"C","t":"…","p":18},{"id":"D","t":"…","p":16}],',
      '"prob":{"hint":"1~2句：用户的哪句话、哪个数字把概率往哪挪了","rows":[{"id":"A","prior":30,"post":22},{"id":"B","prior":30,"post":44},{"id":"C","prior":25,"post":18},{"id":"D","prior":15,"post":16}],"foot":"1句：这四个数怎么来的、是估的不是算的"}',
      '}',
      '',
      '硬性要求（按重要程度排序）：',
      '1. 四条路必须由你重写：按用户真实可选的走法拆，id 固定 A/B/C/D，标题写成他真会做的一个动作（如「先接一单最小的试水」）。不许写「理性评估」「稳步推进」「寻求平衡」「多方面考虑」这种放哪都对的话；他原话里明确提到的选项，四个里必须有。',
      '2. 数字自洽：paths 的 p 与 prob.rows 的 post 一一对应，四者合计 100 且尽量拉开差距（第一名至少要领先 6 个点，除非真的很难分）；prior 是「没听你说这些之前」的一般水平，四项合计 100。',
      '3. verdict.headline 直接回答他的问题（做不做、选哪边、现在动还是再等），不骑墙、不喊口号；note 必须用上 facts 里至少一条。',
      '4. 严格按标注的字数上限，整段 JSON 控制在 700 字以内。',
      '',
      SPEAK,
      '',
      GOOD_BAD,
      '',
      '一个填好的小例子（示范质感、长度和自洽，场景是虚构的，绝不要照抄内容）：',
      '{"facts":["月租 3000","手上 5 万","没做过早餐"],"verdict":{"best":"A","headline":"别先租摊，周末试摆一个月再说","path":"先借朋友的推车摆周末，验证客流","tags":[{"k":"代价","v":"低"},{"k":"第二名","v":"B 30%"},{"k":"领先幅度","v":"差 10 点"}],"note":"没做过早餐又只有 5 万，先试卖的代价比先交租小得多。","honest":"要是连续两周每天不到 30 份，这个结论要改。"},"paths":[{"id":"A","t":"周末先试摆一个月","p":40},{"id":"B","t":"直接辞职租摊开卖","p":30},{"id":"C","t":"继续上班别折腾","p":18},{"id":"D","t":"先只卖外带豆浆","p":12}],"prob":{"hint":"「没做过早餐」把直接租摊的把握往下压了。","rows":[{"id":"A","prior":30,"post":40},{"id":"B","prior":32,"post":30},{"id":"C","prior":22,"post":18},{"id":"D","prior":16,"post":12}],"foot":"四个数是按你的描述估的，不是统计出来的。"}}'
    ].join('\n');
  }

  /* ============================================================
     第 2 步 · 把最可能那条路走一遍
     ============================================================ */
  function systemO(base){
    return [
      '你是「耐良」的决策推演引擎。这一步只做一件事：把最可能那条路走一遍，并把代价、信号补上。',
      persona(base),
      '',
      '结论已经定了（下面会给你：事实清单、四条路和概率、最可能那条）。你不要重新算结论，不要改四条路的名字和编号，只负责把这条结论讲透。',
      '',
      '只输出一个 JSON 对象，不要代码块，不要解释，不要 JSON 以外的字。结构如下（// 后是说明，不要输出）：',
      '{',
      '"scenario":{"base":"B","fragility":38,"hint":"1~2句：走这条路更可能落进什么局面","scenarios":[{"key":"up","label":"乐观","p":30,"trigger":"你会看到的一件具体事","landscape":"局面变成什么样","action":"这时候你该怎么做"},{"key":"flat","label":"中性","p":45,"trigger":"…","landscape":"…","action":"…"},{"key":"down","label":"悲观","p":25,"trigger":"…","landscape":"…","action":"…"}],"fork":{"up":"走对了会先出现的可观察信号","down":"走错了会先出现的可观察信号","window":"观察窗口，如 90 天内"},"note":"1句"},',
      '"chain":{"chains":[{"id":"A","narrowing":false,"lead":"1句：这条路代价多大、还能不能退","note":"1句：分水岭或最便宜的回退点","steps":[{"actor":"你","text":"…"},{"actor":"环境","text":"…"},{"actor":"局面","text":"…"},{"actor":"后续","text":"…"}]},{"id":"B","说明":"与 A 同结构"},{"id":"C","说明":"与 A 同结构"},{"id":"D","说明":"与 A 同结构"}],"foot":"1句收尾：现在不必答应后面几步"},',
      '"radar":{"risks":[{"id":"A","dims":{"fin":3,"emo":2,"tim":3,"opp":2,"rev":3,"rel":2},"mitigations":["现在就能做的具体动作","…"],"hint":"1句：这条路最吃紧的是哪一维、为什么"},{"id":"B","说明":"与 A 同结构"},{"id":"C","说明":"与 A 同结构"},{"id":"D","说明":"与 A 同结构"}]},',
      '"signals":{"hint":"1~2句","today":["今天就能做的一件具体事","…","…"],"watch":[{"text":"可核实、能打勾的信号","type":"good|bad|fact","freq":"每周"}],"checkin":"1句复盘节奏建议"}',
      '}',
      '',
      '硬性要求（按重要程度排序）：',
      '1. scenario 的三个 trigger 必须是「你会看到的一件事」（如「客户主动回头找第二次」「连续两周没新询价」），不能写「如果情况变好」；三个 p 合计 100；landscape / action 各 ≤40 字。fork 的两条信号要能一眼判断有没有出现。',
      '2. chain.chains 正好 4 条、id 与四条路一致。最可能那条路的 4 步要写具体（每步 ≤46 字，至少两步落到事实清单里的数字或人）；另外三条路每步 ≤22 字、一句话带过，不展开。每条路的 actor 顺序固定：你 / 环境 / 局面 / 后续。',
      '3. signals.today 每条都要今天能动手：动词 + 对象 +（时间或数字）；禁止「多沟通」「认真考虑」「了解情况」这种话。watch 2~4 条，必须可核实。',
      '4. radar.dims 六项取值 0~5（fin 钱、emo 情绪、tim 时间、opp 机会、rev 可逆、rel 关系，越高代价越大）；mitigations 每条 ≤24 字，是具体动作不是原则。',
      '5. 严格按标注的字数上限，整段 JSON 控制在 1100 字以内。',
      '',
      SPEAK,
      '',
      GOOD_BAD
    ].join('\n');
  }

  /* ============================================================
     第 3 步 · 把底细补上
     ============================================================ */
  function systemM(base){
    return [
      '你是「耐良」的决策推演引擎。这一步只做一件事：把底细补上——哪个假设一变结论就变、结论怎么来的、这次先看哪几节、用户最可能接着问什么。',
      persona(base),
      '',
      '结论已经定了（下面会给你四条路和概率）。你不要改结论，只基于它回答。',
      '',
      '只输出一个 JSON 对象，不要代码块，不要解释，不要 JSON 以外的字。结构如下（// 后是说明，不要输出）：',
      '{',
      '"sens":{"summary":"1~2句：结论最怕哪个假设变","verdictTitle":"≤18字，如：结论最怕「日客流」偏少","verdictSub":"1~2句：推到最坏一端会怎样","note":"1句：这是检验稳不稳，不是新预测","knobs":[{"id":"traffic","label":"≤6字，这件事里最能左右结论的假设","plain":"1句大白话解释这个假设","lowLabel":"≤6字：这个假设最差时","highLabel":"≤6字：这个假设最好时","effect":"1句：推到两端会怎样","base":[22,44,18,16],"low":[38,30,16,16],"high":[14,52,18,16],"lowBest":"A","highBest":"B"},{"id":"…","说明":"共 4 个，同结构"}]},',
      '"insight":{"lead":"1句：这个结论是按你说的哪些事推出来的","steps":[{"title":"≤12字","text":"≤60字"},{"title":"…","text":"…"},{"title":"…","text":"…"},{"title":"…","text":"…"}],"caveat":"1句：什么新事实一进来就该重推","metrics":[{"label":"主领域","value":"…","sub":"…"},{"label":"情绪强度","value":"…","sub":"…"},{"label":"紧迫度","value":"…","sub":"…"},{"label":"可逆性","value":"…","sub":"…"},{"label":"一二名差距","value":"…","sub":"…"}]},',
      '"triage":{"report":{"focus":true,"reason":"…"},"prob":{"focus":true,"reason":"…"},"scenario":{"focus":true,"reason":"…"},"chain":{"focus":true,"reason":"…"},"radar":{"focus":true,"reason":"…"},"signals":{"focus":true,"reason":"…"},"sens":{"focus":false,"reason":"…"},"insight":{"focus":true,"reason":"…"}},',
      '"followups":["用户最可能接着追问的第一句","第二句","第三句"],',
      '"life":{"lead":"≤45字：这一生最该先备好的几笔大账，和这次决定怎么挂钩","picks":[{"id":"unemp","why":"≤24字：这笔账和这次决定的关系"},{"id":"…","why":"…"}]}',
      '}',
      '',
      '硬性要求（按重要程度排序）：',
      '1. sens.knobs 正好 4 个，由你按这个问题挑：必须是「一变就影响结论」的四个真实假设（钱够不够、对方态度、时间、市场或身体条件……），不要硬套「现金缓冲」；id 用短的小写英文（如 buffer / market / health / support，四个各不相同），按影响力从大到小排。每个 base 必须原样照抄上方给出的四个概率；low / high 是把它推到最不利 / 最有利一端的分布（4 个整数、合计 100）；lowBest / highBest 是两端排第一的那条路（A~D）。',
      '2. triage 的 8 节各写一句 ≤30 字的理由，必须引用这次的具体数字或用户原话；radar 讲最可能那条路最吃紧的代价（页面默认展示它）；signals 讲今天第一件事；focus:false 的最多 2 节（report、prob 必须为 true；chain 一律 focus:true，页面会把三种情况画成一棵树）。',
      '3. followups 写 3 条用户视角的口语追问，每条 ≤22 字，指向一个具体数字、假设或最坏情景；不要泛泛地问「我该怎么办」。',
      '4. life.picks 写 6~8 笔人生大账：id 必须来自用户消息里给的「本地人生账本词库」，一字不差，不许编新名目；按「离现在近、金额大、跟这次有关」排，别挑离现在几十年的远方账（除非用户问的就是那件事），至少挑 2 笔「跟这次有关」的。why 每笔 ≤24 字，落到用户原话里的处境，说清这笔账和这次决定的关系。lead ≤45 字，总述离现在最近的几笔大账以及它们和这次决定怎么挂上钩。',
      '5. insight.steps 正好 4 步，每步 title ≤12 字、text ≤60 字，用大白话覆盖：读懂问题、参照经验、怎么算的、有多可信；不堆术语。',
      '6. 严格按标注的字数上限，整段 JSON 控制在 1150 字以内。',
      '',
      SPEAK,
      '',
      GOOD_BAD
    ].join('\n');
  }

  /* ---------- 解析：与深挖共用宽松解析（围栏 / 尾逗号 / 截断抢救） ---------- */
  this.parse = function(text){ return parseLooseJSON(text); };

  /* ---------- 把第 1 步的产物收成一份统一结论 ----------
     第 1 步失败时退回本地草稿，后续两步仍照这份「已定结论」写，页面与文字不打架。 */
  function resolveCore(C, base){
    var local = base.result, localPaths = local.paths || [];
    var ids = localPaths.map(function(p){ return p.id; });
    var n = ids.length;
    var out = {
      ok: false, ids: ids, n: n,
      titles: localPaths.map(function(p){ return p.t; }),
      p: localPaths.map(function(p){ return p.p; }),
      priors: (local.prob && local.prob.priors ? local.prob.priors : []).slice(),
      bestIdx: (local.prob && typeof local.prob.bestIdx === 'number') ? local.prob.bestIdx : 0,
      facts: [], probHint: '', probFoot: '', verdictRaw: null
    };
    if (C && Array.isArray(C.paths)){
      var rows = (C.prob && Array.isArray(C.prob.rows)) ? C.prob.rows : null;
      var pRaw = [], tRaw = [], prRaw = [], ok = true;
      for (var i = 0; i < n; i++){
        var cp = byId(C.paths, ids[i], i);
        var row = rows ? byId(rows, ids[i], i) : null;
        var pv = cp ? num(cp.p) : null;
        if (pv === null && row) pv = num(row.post);
        if (pv === null || !cp || !clean(cp.t, 30)){ ok = false; break; }
        pRaw.push(pv);
        tRaw.push(clean(cp.t, 30));
        prRaw.push(row ? num(row.prior) : null);
      }
      var pN = ok ? norm100(pRaw) : null;
      if (pN){
        out.ok = true;
        out.p = pN;
        out.titles = tRaw;
        out.bestIdx = argmax(pN);
        if (prRaw.every(function(x){ return x !== null; })){
          var prN = norm100(prRaw);
          if (prN) out.priors = prN;
        }
        out.probHint = clean(C.prob && C.prob.hint, 140);
        out.probFoot = clean(C.prob && C.prob.foot, 140);
      }
    }
    /* 事实清单：只留下有出处的；事实里的阿拉伯数字必须在用户原话里出现过 */
    if (C && Array.isArray(C.facts)){
      var q = String((local.analysis && local.analysis.question) || '');
      var qd = q.match(/\d+(?:\.\d+)?/g) || [];
      var seen = {};
      C.facts.forEach(function(f){
        var t = clean(f, 26);
        if (!t || seen[t] || out.facts.length >= 6) return;
        var fd = t.match(/\d+(?:\.\d+)?/g) || [];
        /* 原话里没有阿拉伯数字时无从核对，放行；有数字则必须对得上，防止 AI 编数 */
        var grounded = !qd.length || fd.every(function(x){ return qd.indexOf(x) >= 0; });
        if (!grounded) return;
        seen[t] = 1;
        out.facts.push(t);
      });
    }
    if (C && C.verdict && typeof C.verdict === 'object') out.verdictRaw = C.verdict;
    return out;
  }

  /* 第 2、3 步共用的「已定结论」文本 */
  function coreUser(question, base, C){
    var cs = resolveCore(C, base);
    var lines = [];
    lines.push('用户原话：' + question);
    lines.push('');
    lines.push('【已定结论 · 不要改四条路的名字和编号，也不要另算一套概率】');
    var payload = {
      facts: cs.facts,
      verdict: {
        headline: (cs.verdictRaw && clean(cs.verdictRaw.headline, 60)) || cs.titles[cs.bestIdx] || '',
        best: cs.ids[cs.bestIdx]
      },
      paths: cs.ids.map(function(id, i){ return { id: id, t: cs.titles[i], p: cs.p[i] }; })
    };
    lines.push(JSON.stringify(payload));
    lines.push('');
    lines.push('（四条路按 ' + cs.ids.join('/') + ' 的顺序排列；你给的 base 数组、chains、risks 都按这个顺序。）');
    return lines.join('\n');
  }

  /* ---------- 对外：各步的提示词 ---------- */
  this.prompts = function(question, base, lessons, loopLessons){
    var tip = questionTip(base);
    return {
      systemC: systemC(base),
      userC: brief(question, base, lessons, loopLessons) + '\n\n请按结构输出「定结论」JSON。' + (tip ? '\n' + tip : '')
    };
  };

  this.stagePrompts = function(question, base, C){
    var core = coreUser(question, base, C);
    var lifeBlock = '';
    if (typeof NLLife !== 'undefined' && base && base.result && base.result.life){
      lifeBlock = '\n\n' + NLLife.aiShortlist(base.result.life);
    }
    return {
      systemO: systemO(base),
      userO: core + '\n\n请按结构输出这一步的 JSON（情景 / 四条路推演 / 风险 / 清单）。',
      systemM: systemM(base),
      userM: core + lifeBlock + '\n\n请按结构输出这一步的 JSON（敏感性 / 推导过程 / 分诊 / 追问 / 人生大账）。'
    };
  };

  /* ---------- 给报告镜头用的「已定结论」上下文 ---------- */
  this.coreText = function(C, base){
    if (!C || !base || !base.result) return '';
    var cs = resolveCore(C, base);
    if (!cs.ok) return '';
    var lines = [];
    lines.push('【页面已经定下的结论 · 写报告时与它保持一致，不要另算一套】');
    var v = cs.verdictRaw || {};
    if (clean(v.headline, 60)) lines.push('结论一句话：' + clean(v.headline, 60));
    lines.push('四条路与把握：' + cs.ids.map(function(id, i){
      return id + '｜' + cs.titles[i] + '｜' + cs.p[i] + '%';
    }).join('；'));
    lines.push('最可能：' + cs.ids[cs.bestIdx] + '（' + cs.p[cs.bestIdx] + '%）');
    if (cs.facts.length) lines.push('用上的事实：' + cs.facts.join('；'));
    lines.push('如果下面的本地参考与这里不一致，以这里为准。');
    return lines.join('\n');
  };

  /* ============================================================
     多遍互证 / 本地复核（在「定结论」外面加的质量闸门）
     - 重题并行算两遍：一致 → 概率取平均；分歧 → 再请 AI 定夺一次
     - 本地可复算内核 + 自洽检查发现疑点 → 把疑点当「审稿意见」回填，让 AI 改或守住
     ============================================================ */
  function normTitle(x){
    return String(x || '').replace(/[，,。；;、！!？?：:\s「」“”"']/g, '');
  }
  function grams(x){
    var out = {};
    for (var i = 0; i < x.length - 1; i++) out[x.slice(i, i + 2)] = 1;
    return out;
  }
  function titleSim(a, b){
    a = normTitle(a); b = normTitle(b);
    if (!a || !b) return 0;
    if (a === b) return 1;
    var ba = grams(a), bb = grams(b), inter = 0, na = 0, nb = 0, k;
    for (k in ba){ na++; if (bb[k]) inter++; }
    for (k in bb) nb++;
    return (na + nb) ? (2 * inter / (na + nb)) : 0;
  }
  this.titleSim = titleSim;

  /* 这道题值不值得多算一遍：不可逆 / 重大 / 金额上万 / 二选一或投多少 */
  var HEAVY_RE = /辞职|离职|裸辞|跳槽|创业|开店|合伙|入股|买房|卖房|退学|休学|离婚|结婚|生二胎|考研|读研|出国|留学|移民|手术|转行|搬迁|搬家|贷款|借款|担保|投资|加盟|盘店|关店|退租|分手/;
  this.heavy = function(question, base){
    var q = String(question || '');
    if (HEAVY_RE.test(q)) return true;
    var a = (base && base.result && base.result.analysis) || {};
    var ents = a.entities || [];
    for (var i = 0; i < ents.length; i++){
      if (!ents[i] || ents[i].type !== 'money') continue;
      var raw = String(ents[i].raw || '').replace(/\s+/g, '');
      var m = raw.match(/(\d+(?:\.\d+)?)(万|亿)?/);
      if (m){
        var v = Number(m[1]) * (m[2] === '亿' ? 100000000 : (m[2] ? 10000 : 1));
        if (v >= 10000) return true;
      }
    }
    var syn = a.syntax || {};
    return syn.kind === 'choice' || syn.kind === 'howmuch';
  };

  this.coreOk = function(C, base){
    if (!C || !base || !base.result) return false;
    return resolveCore(C, base).ok;
  };

  /* 两遍（或多遍）最可能的是不是同一条路（按 id + 标题相似） */
  this.runsAgree = function(list, base){
    if (!Array.isArray(list) || list.length < 2) return false;
    var c0 = resolveCore(list[0], base);
    if (!c0.ok) return false;
    for (var i = 1; i < list.length; i++){
      var c = resolveCore(list[i], base);
      if (!c.ok || c.bestIdx !== c0.bestIdx) return false;
      if (titleSim(c.titles[c0.bestIdx], c0.titles[c0.bestIdx]) < 0.34) return false;
    }
    return true;
  };

  /* 几遍一致：每条路的把握取平均（不让某一遍的极端值主导），事实取并集 */
  this.combineRuns = function(list, base){
    if (!Array.isArray(list) || !list.length) return list ? list[0] : null;
    if (list.length === 1) return list[0];
    var cs = list.map(function(C){ return resolveCore(C, base); });
    var n = cs[0].n, ids = cs[0].ids;
    var avg = [];
    for (var i = 0; i < n; i++){
      var s = 0, cnt = 0;
      cs.forEach(function(c){
        if (c.ok && typeof c.p[i] === 'number'){ s += c.p[i]; cnt++; }
      });
      avg.push(cnt ? s / cnt : cs[0].p[i]);
    }
    var pN = norm100(avg) || cs[0].p.slice();
    var facts = [], seen = {};
    cs.forEach(function(c){
      (c.facts || []).forEach(function(f){
        if (!seen[f] && facts.length < 6){ seen[f] = 1; facts.push(f); }
      });
    });
    var out = {};
    Object.keys(list[0] || {}).forEach(function(k){ out[k] = list[0][k]; });
    if (facts.length) out.facts = facts;
    out.paths = ids.map(function(id, i){ return { id: id, t: cs[0].titles[i], p: pN[i] }; });
    out.prob = {
      hint: cs[0].probHint || '',
      foot: cs[0].probFoot || '',
      rows: ids.map(function(id, i){ return { id: id, prior: cs[0].priors[i], post: pN[i] }; })
    };
    if (out.verdict && typeof out.verdict === 'object'){
      var v = {};
      Object.keys(out.verdict).forEach(function(k){ v[k] = out.verdict[k]; });
      v.best = ids[argmax(pN)];
      out.verdict = v;
    }
    return out;
  };

  /* 本地复核：不花一分钱就能发现的疑点（结论与概率打架 / 编数字 / 与本地内核差太多） */
  this.reviewIssues = function(C, base){
    var issues = [];
    if (!C || !base || !base.result) return issues;
    var cs = resolveCore(C, base);
    if (!cs.ok) return issues;
    var a = base.result.analysis || {};
    if (C.verdict && C.verdict.best){
      var said = String(C.verdict.best).trim().toUpperCase();
      var want = cs.ids[cs.bestIdx];
      if (said && said !== want){
        issues.push('结论里写最可能的是 ' + said + '，但四条路的概率排出来是 ' + want + ' 最高；两处必须一致。');
      }
    }
    var qd = String(a.question || '').match(/\d+(?:\.\d+)?/g) || [];
    if (Array.isArray(C.facts) && C.facts.length && qd.length){
      var bad = [];
      C.facts.forEach(function(f){
        var fd = String(f == null ? '' : f).match(/\d+(?:\.\d+)?/g) || [];
        if (fd.some(function(x){ return qd.indexOf(x) < 0; })) bad.push(String(f).slice(0, 24));
      });
      if (bad.length){
        issues.push('事实清单里出现了用户原话没有的数字（' + bad.slice(0, 2).join('；') + '）；没出处的数字不能写进 facts。');
      }
    }
    var lp = base.result.prob, lpaths = base.result.paths || [];
    if (lp && lp.posteriors && lp.posteriors.length === cs.n){
      var lTitle = (lpaths[lp.bestIdx] || {}).t || '';
      var lP = lp.posteriors[lp.bestIdx];
      var j = -1, sim = 0;
      for (var k = 0; k < cs.n; k++){
        var s = titleSim(lTitle, cs.titles[k]);
        if (s > sim){ sim = s; j = k; }
      }
      if (j >= 0 && sim >= 0.34 && typeof lP === 'number'){
        var diff = Math.round(Math.abs(cs.p[j] - lP));
        if (diff >= 15){
          issues.push('本地可复算内核算出「' + cs.titles[j] + '」约 ' + lP + '%，和你给的 ' + cs.p[j] +
            '% 差了 ' + diff + ' 个点；请重新核对这条路，坚持原判断就在 note 里说清理由。');
        }
      }
    }
    return issues.slice(0, 3);
  };

  /* 复核前后有没有真的改（标题 / 最可能 / 概率动过 1 个点以上） */
  this.proposalChanged = function(C0, C1, base){
    var a = resolveCore(C0, base), b = resolveCore(C1, base);
    if (!a.ok || !b.ok) return true;
    if (a.bestIdx !== b.bestIdx) return true;
    for (var i = 0; i < a.n; i++){ if (Math.abs(a.p[i] - b.p[i]) >= 1) return true; }
    var h0 = clean(C0 && C0.verdict && C0.verdict.headline, 90);
    var h1 = clean(C1 && C1.verdict && C1.verdict.headline, 90);
    return h0 !== h1;
  };

  /* 两遍结论不一致时的「定夺」提示词 */
  this.arbiterPrompts = function(question, base, list){
    var tip = questionTip(base);
    var lines = [
      '你是「耐良」的决策推演引擎。同一道题，之前独立推演了 ' + list.length + ' 遍，最可能走哪条路对不上。这一步只做一件事：把分歧定下来。',
      persona(base),
      '',
      '只输出一个 JSON 对象，不要代码块，不要解释，不要 JSON 以外的字。结构与下面的候选完全一致（facts / verdict / paths / prob；四个 id 固定 A/B/C/D，四个 p 合计 100）。',
      '',
      '怎么定：',
      '1. 把每一遍里站得住的理由合起来看，重新给四条路和概率；不要和稀泥，也别因为某一遍先出现就照抄。',
      '2. 分歧如果来自对「哪件事最要紧」理解不同，以用户原话里的硬事实为准。',
      '3. 数字自洽、直接回答、note 用上至少一条事实；整段 JSON 控制在 700 字内。',
      '',
      SPEAK
    ];
    list.forEach(function(C, i){
      lines.push('');
      lines.push('候选 ' + (i + 1) + '：' + JSON.stringify(C));
    });
    return {
      system: lines.join('\n'),
      user: brief(question, base) + '\n\n请对比上面的候选，输出定夺后的「定结论」JSON。' + (tip ? '\n' + tip : '')
    };
  };

  /* 本地复核发现疑点时的「修订」提示词 */
  this.reviewPrompts = function(question, base, C, issues){
    var lines = [
      '你是「耐良」的决策推演引擎。这一步只做一件事：照着「审稿意见」把一份已经写好的结论核一遍。',
      persona(base),
      '',
      '只输出一个 JSON 对象，不要代码块，不要解释，不要 JSON 以外的字。结构与原稿完全一致（facts / verdict / paths / prob）。',
      '',
      '核对规则：',
      '1. 逐条看审稿意见：意见对，就改数字、结论或 note；意见不对，就维持原判断，并在 note 里用事实说明理由。',
      '2. 不许新增用户没提过的数字；改完四路仍要合计 100，verdict 里说的最可能与概率排序一致。',
      '3. 四条路的 id 与名字尽量保持，除非结论非改不可。',
      '4. 整段 JSON 控制在 700 字内。',
      '',
      SPEAK,
      '',
      '【审稿意见】',
      issues.map(function(x, i){ return (i + 1) + '. ' + x; }).join('\n')
    ];
    return {
      system: lines.join('\n'),
      user: brief(question, base) + '\n\n【原稿】' + JSON.stringify(C) + '\n\n请输出核对后的完整 JSON。'
    };
  };

  /* 追问兜底：AI 没给时，按本地数据拼 3 条像样的追问 */
  function localFollowups(base, scenario){
    var out = [];
    var row = base.sens && base.sens.rows && base.sens.rows[0];
    if (row) out.push('如果「' + row.label + '」比现在更差，结论会翻吗？');
    var down = null;
    (scenario && scenario.scenarios ? scenario.scenarios : []).forEach(function(s){
      if (s.key === 'down') down = s;
    });
    out.push(down ? '最坏那格真的发生，我第一步该做什么？' : '还有什么信息一补上，排序就会变？');
    if (out.length < 3) out.push('这件事拖一个月再看，还值得做吗？');
    return out.slice(0, 3);
  }

  /* ---------- 合并与校验：C / O / M 三份原始 JSON + 本地骨架 ---------- */
  /* 兼容旧调用：只传两份时，把第 1 份当 C 与 O，第 2 份当 M */
  this.merge = function(C, O, M, base){
    if (O && M === undefined){
      M = O;
      O = C;
    }
    var A = C, B = M, D = O;
    base = base || {};
    var local = base.result || { paths: [], prob: {}, analysis: {} };
    var result = Object.assign({}, local);
    var paths = (local.paths || []).map(function(p){ return Object.assign({}, p); });
    var prob = Object.assign({}, local.prob);
    prob.priors = (local.prob && local.prob.priors ? local.prob.priors.slice() : []);
    prob.posteriors = (local.prob && local.prob.posteriors ? local.prob.posteriors.slice() : []);
    var scenario = base.scenario;
    var sens = base.sens;
    var chain = local.chains ? local.chains.slice() : [];
    var risks = local.risks ? local.risks.slice() : [];
    var signals = local.signals;
    var ai = {};
    var fallbacks = [];
    var anyAi = false;
    function mark(k){ if (fallbacks.indexOf(k) < 0) fallbacks.push(k); }
    var ids = paths.map(function(p){ return p.id; });
    var n = paths.length;

    /* ===== 第 1 步：四条路 + 概率 + 结论 ===== */
    var cs = resolveCore(C, base);
    var pNorm = cs.ok ? cs.p : null;
    if (pNorm){
      for (var i2 = 0; i2 < n; i2++){
        paths[i2].p = pNorm[i2];
        if (cs.titles[i2]) paths[i2].t = cs.titles[i2];
      }
      prob.posteriors = pNorm.slice();
      prob.bestIdx = argmax(pNorm);
      if (cs.priors && cs.priors.length === n) prob.priors = cs.priors.slice();
      ai.prob = {};
      if (cs.probHint) ai.prob.hint = cs.probHint;
      if (cs.probFoot) ai.prob.foot = cs.probFoot;
      anyAi = true;
    } else {
      mark('prob');
    }
    result.paths = paths;
    result.prob = prob;

    /* 结论摘要 */
    var aiV = (C && C.verdict && typeof C.verdict === 'object') ? C.verdict : null;
    if (aiV && pNorm){
      var v = {};
      var headline = clean(aiV.headline, 90);
      var pathTxt = clean(aiV.path, 60);
      if (headline) v.headline = headline;
      if (pathTxt) v.path = pathTxt;
      if (clean(aiV.note, 180)) v.note = clean(aiV.note, 180);
      if (clean(aiV.honest, 140)) v.honest = clean(aiV.honest, 140);
      if (Array.isArray(aiV.tags)){
        var tags = [];
        aiV.tags.slice(0, 3).forEach(function(tg){
          if (!tg) return;
          var k = clean(tg.k, 8), val = clean(tg.v, 18);
          if (k && val) tags.push({ k: k, v: val });
        });
        if (tags.length >= 2) v.tags = tags;
      }
      if (v.headline && v.path){
        ai.verdict = v;
        anyAi = true;
      } else {
        mark('verdict');
      }
    } else {
      mark('verdict');
    }

    /* ===== 第 2 步：三情景 ===== */
    var scA = D && D.scenario && typeof D.scenario === 'object' ? D.scenario : null;
    var scOk = false;
    if (scA && Array.isArray(scA.scenarios) && base.scenario){
      var scKeys = ['up','flat','down'];
      var localMap = {};
      (base.scenario.scenarios || []).forEach(function(s){ localMap[s.key] = s; });
      var sp = [], items = [], validSc = true;
      scKeys.forEach(function(k, idx){
        var s = null;
        for (var j = 0; j < scA.scenarios.length; j++){
          var it = scA.scenarios[j];
          if (!it) continue;
          if (it.key === k || (k === 'up' && it.label === '乐观') ||
              (k === 'flat' && it.label === '中性') || (k === 'down' && it.label === '悲观')){ s = it; break; }
        }
        if (!s) s = scA.scenarios[idx];
        var sv = s && num(s.p) !== null ? num(s.p) : null;
        if (sv === null) validSc = false;
        sp.push(sv === null ? 0 : sv);
        items.push(s);
      });
      var spNorm = validSc ? norm100(sp) : null;
      if (spNorm){
        var baseId = clean(scA.base, 2);
        if (ids.indexOf(baseId) < 0) baseId = ids[prob.bestIdx] || ids[0];
        var frag = num(scA.fragility);
        frag = frag === null ? base.scenario.fragility
          : Math.max(0, Math.min(1, frag > 1 ? frag / 100 : frag));
        var fork = scA.fork && typeof scA.fork === 'object' ? scA.fork : {};
        var scenarios = scKeys.map(function(k, idx){
          var s = items[idx] || {};
          var lm = localMap[k] || {};
          return {
            key: k,
            label: clean(s.label, 8) || (k === 'up' ? '乐观' : k === 'down' ? '悲观' : '中性'),
            tone: k === 'up' ? 'good' : k === 'down' ? 'bad' : 'flat',
            p: spNorm[idx],
            trigger: clean(s.trigger, 130) || lm.trigger || '',
            landscape: clean(s.landscape, 180) || lm.landscape || '',
            action: clean(s.action, 180) || lm.action || ''
          };
        });
        scenario = {
          baseId: baseId,
          fragility: frag,
          scenarios: scenarios,
          fork: {
            up: clean(fork.up, 130) || (base.scenario.fork && base.scenario.fork.up) || '',
            down: clean(fork.down, 130) || (base.scenario.fork && base.scenario.fork.down) || '',
            window: clean(fork.window, 130) || (base.scenario.fork && base.scenario.fork.window) || ''
          },
          note: clean(scA.note, 180) || base.scenario.note || ''
        };
        ai.scenario = {};
        if (clean(scA.hint, 160)) ai.scenario.hint = clean(scA.hint, 160);
        scOk = true;
        anyAi = true;
      }
    }
    if (!scOk) mark('scenario');

    /* ===== 第 2 步：四步推演（四条路各一份） ===== */
    var chA = D && D.chain && typeof D.chain === 'object' ? D.chain : null;
    var chainOk = false;
    if (chA && Array.isArray(chA.chains) && chA.chains.length >= n){
      var newChains = [], leads = [], notes = [], validChain = true;
      for (var ci = 0; ci < n; ci++){
        var ch = byId(chA.chains, ids[ci], ci);
        if (!ch || !Array.isArray(ch.steps) || ch.steps.length < 4){ validChain = false; break; }
        var steps = [];
        for (var si = 0; si < 4; si++){
          var txt = clean(ch.steps[si] && ch.steps[si].text, 150);
          if (!txt){ validChain = false; break; }
          steps.push({ n: si + 1, actor: ACTORS[si], text: txt });
        }
        if (!validChain) break;
        newChains.push({
          id: ids[ci], title: paths[ci].t, steps: steps,
          narrowing: !!ch.narrowing, evolve: clean(ch.evolve, 120)
        });
        leads.push(clean(ch.lead, 130));
        notes.push(clean(ch.note, 150));
      }
      if (validChain){
        chain = newChains;
        ai.chain = { leads: leads, notes: notes, foot: clean(chA.foot, 130) };
        anyAi = true;
        chainOk = true;
      }
    }
    if (!chainOk) mark('chain');

    /* ===== 第 2 步：六维风险 ===== */
    var rA = D && D.radar && Array.isArray(D.radar.risks) ? D.radar.risks : null;
    var riskOk = !!rA, newRisks = [], radarHints = [];
    if (riskOk){
      for (var ri = 0; ri < n; ri++){
        var rk = byId(rA, ids[ri], ri);
        if (!rk || !rk.dims || typeof rk.dims !== 'object'){ riskOk = false; break; }
        var dims = {}, sum = 0;
        for (var di = 0; di < RISK_KEYS.length; di++){
          var dv = num(rk.dims[RISK_KEYS[di]]);
          if (dv === null){ riskOk = false; break; }
          dv = Math.max(0, Math.min(5, dv));
          dims[RISK_KEYS[di]] = Math.round(dv * 10) / 10;
          sum += dims[RISK_KEYS[di]];
        }
        if (!riskOk) break;
        var mits = [];
        if (Array.isArray(rk.mitigations)){
          rk.mitigations.slice(0, 4).forEach(function(m){
            var mt = clean(m, 96);
            if (mt) mits.push(mt);
          });
        }
        if (!mits.length){ riskOk = false; break; }
        var total = Math.round((sum / RISK_KEYS.length) * 10) / 10;
        newRisks.push({
          dims: dims, total: total,
          level: total >= 3.6 ? '高' : total >= 2.4 ? '中' : '低',
          mitigations: mits
        });
        radarHints.push(clean(rk.hint, 150));
      }
    }
    if (riskOk && newRisks.length === n){
      risks = newRisks;
      ai.radar = { hints: radarHints };
      anyAi = true;
    } else {
      mark('radar');
    }

    /* ===== 第 2 步：落子清单 ===== */
    var sgA = D && D.signals && typeof D.signals === 'object' ? D.signals : null;
    var sigOk = false;
    if (sgA && Array.isArray(sgA.today) && Array.isArray(sgA.watch)){
      var today = [], watch = [];
      sgA.today.forEach(function(x){
        var t = clean(x, 90);
        if (t && today.length < 3) today.push({ text: t, n: today.length + 1 });
      });
      sgA.watch.forEach(function(w){
        var t = typeof w === 'string' ? clean(w, 100) : clean(w && w.text, 100);
        if (!t || watch.length >= 6) return;
        var type = w && (w.type === 'good' || w.type === 'bad' || w.type === 'fact') ? w.type : 'fact';
        watch.push({ text: t, type: type, freq: clean(w && w.freq, 10) || '每周' });
      });
      if (today.length && watch.length >= 2){
        signals = {
          today: today, watch: watch,
          checkin: clean(sgA.checkin, 110) || (local.signals && local.signals.checkin) || ''
        };
        ai.signals = {};
        if (clean(sgA.hint, 160)) ai.signals.hint = clean(sgA.hint, 160);
        sigOk = true;
        anyAi = true;
      }
    }
    if (!sigOk) mark('signals');

    /* ===== 第 3 步：敏感性（四个假设旋钮；每端四条路各给一份概率） ===== */
    var baseRef = (pNorm ? pNorm : (local.prob && local.prob.posteriors ? local.prob.posteriors : [])).slice(0, n);
    var baseBestId = ids[argmax(baseRef)];
    var sensB = B && B.sens && typeof B.sens === 'object' ? B.sens : null;
    var sensOk = false;
    if (sensB && Array.isArray(sensB.knobs)){
      var sRows = [];
      var usedIds = {};
      for (var kn = 0; kn < sensB.knobs.length && sRows.length < 4; kn++){
        var kk = sensB.knobs[kn];
        if (!kk || typeof kk !== 'object') continue;
        var kid = String(kk.id || '').toLowerCase();
        if (!/^[a-z][a-z0-9_]{1,15}$/.test(kid) || usedIds[kid]) continue;
        if (!Array.isArray(kk.low) || !Array.isArray(kk.high) || kk.low.length < n || kk.high.length < n) continue;
        var lArr = norm100(kk.low.slice(0, n));
        var hArr = norm100(kk.high.slice(0, n));
        var lbl = clean(kk.label, 14);
        if (!lArr || !hArr || !lbl) continue;
        usedIds[kid] = 1;
        /* base 一律以第 1 步定下的概率为准：敏感性滑块的起点必须和主页概率是同一套数 */
        var rBase = baseRef.slice();
        var baseP = rBase[argmax(rBase)];
        var lowP = lArr[argmax(rBase)];
        var highP = hArr[argmax(rBase)];
        sRows.push({
          id: kid,
          label: lbl,
          plain: clean(kk.plain, 90),
          lowLabel: clean(kk.lowLabel, 12) || '最差',
          highLabel: clean(kk.highLabel, 12) || '最好',
          baseArr: rBase, lowArr: lArr, highArr: hArr,
          baseP: baseP, lowP: lowP, highP: highP,
          lowBestId: ids[argmax(lArr)], highBestId: ids[argmax(hArr)],
          flip: (ids[argmax(lArr)] !== baseBestId || ids[argmax(hArr)] !== baseBestId),
          swing: Math.round(Math.max(Math.abs(lowP - baseP), Math.abs(highP - baseP))),
          effect: clean(kk.effect, 110)
        });
      }
      if (sRows.length >= 3){
        sRows.sort(function(a, b){ return b.swing - a.swing; });
        var sensOut = {
          __ai: true,
          baseBestId: baseBestId,
          baseBestP: baseRef[argmax(baseRef)],
          rows: sRows.slice(0, 4),
          mostSensitive: sRows[0].label,
          summary: clean(sensB.summary, 180),
          verdictTitle: clean(sensB.verdictTitle, 44),
          verdictSub: clean(sensB.verdictSub, 150),
          note: clean(sensB.note, 160)
        };
        if (!sensOut.verdictTitle){
          sensOut.verdictTitle = sRows[0].flip ? ('结论最怕「' + sRows[0].label + '」变动') : '结论比较稳';
        }
        if (!sensOut.verdictSub) sensOut.verdictSub = sensOut.summary || '把假设推到两头，最可能的路也没有换人。';
        if (!sensOut.summary) sensOut.summary = sensOut.verdictTitle + '。';
        if (!sensOut.note) sensOut.note = '一次只动一个假设，其余保持现状；这看的是结论稳不稳，不是新的预测。';
        sens = sensOut;
        sensOk = true;
        anyAi = true;
      }
    }
    if (!sensOk) mark('sens');

    /* ===== 第 3 步：内核透视（四步 + 原始指标） ===== */
    var insB = B && B.insight && typeof B.insight === 'object' ? B.insight : null;
    var insOk = false;
    if (insB && Array.isArray(insB.steps) && insB.steps.length >= 3){
      var insSteps = [];
      insB.steps.slice(0, 4).forEach(function(s){
        var t = clean(s && s.title, 26), x = clean(s && s.text, 240);
        if (t && x) insSteps.push({ title: t, text: x });
      });
      if (insSteps.length >= 3){
        var metrics = [];
        if (Array.isArray(insB.metrics)){
          insB.metrics.slice(0, 6).forEach(function(m){
            var l = clean(m && m.label, 14), val = clean(m && m.value, 18), sub = clean(m && m.sub, 22);
            if (l && val) metrics.push({ label: l, value: val, sub: sub });
          });
        }
        ai.insight = {
          lead: clean(insB.lead, 130),
          steps: insSteps,
          caveat: clean(insB.caveat, 150),
          metrics: metrics
        };
        insOk = true;
        anyAi = true;
      }
    }
    if (!insOk) mark('insight');

    /* ===== 第 3 步：分诊：这次哪些节值得先看 ===== */
    var triage = null;
    var tB = B && B.triage && typeof B.triage === 'object' ? B.triage : null;
    if (tB){
      var tmap = {}, okCount = 0;
      TRIAGE_KEYS.forEach(function(k){
        var it = tB[k];
        if (!it || typeof it !== 'object') return;
        var reason = clean(it.reason, 120);
        if (!reason) return;
        var focus = it.focus !== false;
        if (k === 'report' || k === 'prob') focus = true;
        tmap[k] = { key: k, quiet: !focus, reason: reason };
        okCount++;
      });
      if (okCount === TRIAGE_KEYS.length){
        var quietKeys = TRIAGE_KEYS.filter(function(k){ return tmap[k].quiet; });
        quietKeys.slice(2).forEach(function(k){ tmap[k].quiet = false; });
        triage = { map: tmap };
      }
    }

    /* ===== 第 3 步：追问建议 ===== */
    var followups = null, followupsAi = false;
    if (B && Array.isArray(B.followups)){
      var fq = [];
      B.followups.forEach(function(x){
        var t = clean(x, 52);
        if (t && fq.length < 3) fq.push(t);
      });
      if (fq.length >= 2){ followups = fq; followupsAi = true; }
    }
    if (!followups) followups = localFollowups(base, scenario);

    /* ===== 第 3 步：人生账本（本地词库定概率和排序，AI 只负责挑重点、写关系） ===== */
    var life = null;
    if (base.result && base.result.life && typeof NLLife !== 'undefined'){
      life = NLLife.mergeAi(base.result.life, B && B.life);
      if (!(life && life.ai)) mark('life');
    }

    /* ===== 组装 ===== */
    result.risks = risks;
    result.chains = chain;
    result.signals = signals;
    result.life = life || result.life || null;
    result.__ai = {
      facts: cs.facts,
      verdict: ai.verdict || null,
      prob: ai.prob || null,
      scenario: ai.scenario || null,
      chain: ai.chain || null,
      radar: ai.radar || null,
      signals: ai.signals || null,
      sens: (sens && sens.__ai) ? {
        verdictTitle: sens.verdictTitle, verdictSub: sens.verdictSub, note: sens.note
      } : null,
      insight: ai.insight || null,
      life: (life && life.ai) ? { lead: life.lead, picks: life.picks } : null,
      srcNote: anyAi ? (fallbacks.length ? 'AI 生成 · 部分本地兜底' : 'AI 生成') : '本地兜底（AI 未返回）'
    };

    return {
      result: result,
      scenario: scenario,
      sens: sens,
      triage: triage,
      followups: followups,
      followupsAi: followupsAi,
      fallbacks: fallbacks,
      anyAi: anyAi
    };
  };

  /* ---------- 敏感性滑块：按 AI 给的两端概率线性插值（不碰本地公式） ---------- */
  this.interpSens = function(sens, levels, paths){
    if (!sens || !sens.__ai || !sens.rows || !sens.rows.length || !paths) return null;
    var n = paths.length;
    var base = sens.rows[0].baseArr.slice(0, n);
    var post = base.slice();
    var moved = false;
    sens.rows.forEach(function(r){
      var lv = levels && levels[r.id] ? levels[r.id] : 0;
      if (!lv) return;
      moved = true;
      var arr = lv > 0 ? r.highArr : r.lowArr;
      for (var i = 0; i < n; i++){
        post[i] += (arr[i] - r.baseArr[i]) * Math.abs(lv);
      }
    });
    if (!moved){
      return { paths: paths, posteriors: base.slice(), bestIdx: argmax(base) };
    }
    var norm = norm100(post) || base;
    return { paths: paths, posteriors: norm, bestIdx: argmax(norm) };
  };
}
