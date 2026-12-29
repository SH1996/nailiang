/* ===== scripts/ai-full.js ===== */
/* ============================================================
   耐良 · AI 全量生成（仅 AI 深度分析模式）
   选择 AI 模式时，从结论到追问的 10 个环节全部由 AI 生成：
     结论 / 报告 / 概率 / 情景 / 推演 / 风险 / 清单 / 敏感性 / 内核 / 追问
   本地内核只提供问题拆解骨架（路径 id、领域、情绪等）与失败时的兜底，
   不直接把本地文案当作 AI 模式下的展示内容。
   实现上拆成两组并行请求：
     A 组：结论 + 概率 + 情景 + 推演 + 风险 + 清单
     B 组：敏感性 + 内核 + 分诊 + 追问建议
   返回严格 JSON，逐节校验；某一节校验不过，只有那一节回退本地。
   ============================================================ */

function AiFull(){

  var RISK_KEYS = ['fin','emo','tim','opp','rev','rel'];
  var KNOB_IDS = ['info','urgency','buffer','aversion'];
  var TRIAGE_KEYS = ['report','prob','scenario','chain','radar','signals','sens','insight'];
  var ACTORS = ['你','环境','局面','后续'];

  /* ---------- 基础工具 ---------- */
  function clean(v, max){
    var s = (v == null ? '' : String(v)).replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
    if (max && s.length > max) s = s.slice(0, max);
    return s;
  }
  function num(v){
    if (v === null || v === undefined || v === '') return null;
    var n = Number(v);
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
    for (var i = 0; i < list.length; i++){
      if (list[i] && list[i].id === id) return list[i];
    }
    return list[idx] || null;
  }

  /* ---------- 把用户原话 + 本地内核参考压成一段简报 ---------- */
  function brief(question, base){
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
    lines.push('【本地内核参考】只是参考，你可以修正；一旦改动数字，请保证全文自洽。');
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
    lines.push('四条路（id｜标题｜本地概率）：' +
      paths.map(function(x){ return x.id + '｜' + x.t + '｜' + x.p + '%'; }).join('；'));
    var bestRisk = r.risks && r.risks[p.bestIdx];
    if (bestRisk && bestRisk.dims){
      lines.push('本地六维（最可能路径，0~5）：' + RISK_KEYS.map(function(k){
        return k + '=' + (Math.round(bestRisk.dims[k] * 10) / 10);
      }).join('，'));
    }
    if (r.causal && r.causal.variables){
      lines.push('可能改变结论的变量：' + r.causal.variables.join('；'));
    }
    if (base.sens && base.sens.rows){
      lines.push('敏感性参考：' + (base.sens.summary || '') + '（最敏感=' + (base.sens.mostSensitive || '—') + '）');
    }
    return lines.join('\n');
  }

  /* ---------- 两组系统提示词 ---------- */
  var SYSTEM_A = [
    '你是「耐良」决策推演页的执笔引擎。用户在 AI 深度分析模式下提了一个现实决策问题，页面从结论到追问的每一个环节都由你从头生成——不套模板、不念稿。',
    '你负责第 1 组（共 2 组）：结论、概率、情景、推演、风险、清单。第 2 组（敏感性、内核、分诊、追问）由同一位引擎的另一次调用并行完成。',
    '',
    '只输出一个 JSON 对象。不要 markdown 代码块，不要任何解释，不要 JSON 之外的字符。结构如下（// 后是说明，不要输出）：',
    '{',
    '"verdict":{"best":"A","headline":"≤40字的一句话结论，大白话，点出核心取舍或代价","path":"最可能那条路的一句话说明，≤34字","tags":[{"k":"代价","v":"中"},{"k":"第二名","v":"B 30%"},{"k":"领先幅度","v":"差 12 点"}],"note":"1~2句解释这个差距意味着什么","honest":"1句提醒：这些数字是估计"},',
    '"paths":[{"id":"A","t":"≤18字标题","p":35},{"id":"B","t":"…","p":30},{"id":"C","t":"…","p":20},{"id":"D","t":"…","p":15}],',
    '"prob":{"hint":"1~2句：你的描述把概率往哪挪了、为什么","rows":[{"id":"A","prior":30,"post":35},{"id":"B","prior":30,"post":30},{"id":"C","prior":25,"post":20},{"id":"D","prior":15,"post":15}],"foot":"1句说明这四个数字是抽样/排序估计"},',
    '"scenario":{"base":"A","fragility":42,"hint":"1~2句：走最可能的路后更可能落进什么局面","scenarios":[{"key":"up","label":"乐观","p":30,"trigger":"…","landscape":"…","action":"…"},{"key":"flat","label":"中性","p":45,"trigger":"…","landscape":"…","action":"…"},{"key":"down","label":"悲观","p":25,"trigger":"…","landscape":"…","action":"…"}],"fork":{"up":"走对了会先看到什么信号","down":"走错了会先看到什么信号","window":"观察窗口，如两周内"},"note":"1句说明"},',
    '"chain":{"chains":[{"id":"A","narrowing":false,"lead":"1句结论前置：代价 + 还能不能退","note":"1句提醒：分水岭或最便宜的回退点","steps":[{"actor":"你","text":"…"},{"actor":"环境","text":"…"},{"actor":"局面","text":"…"},{"actor":"后续","text":"…"}]},{"id":"B","说明":"与 A 同结构"},{"id":"C","说明":"与 A 同结构"},{"id":"D","说明":"与 A 同结构"}],"foot":"1句收尾：现在不必答应后面几步"},',
    '"radar":{"risks":[{"id":"A","dims":{"fin":3,"emo":2,"tim":3,"opp":2,"rev":3,"rel":2},"mitigations":["具体可做的缓解动作","…"],"hint":"1句：这一条路最吃紧的是哪一维、为什么"},{"id":"B","说明":"与 A 同结构"},{"id":"C","说明":"与 A 同结构"},{"id":"D","说明":"与 A 同结构"}]},',
    '"signals":{"hint":"1~2句","today":["今天就能做的一件具体事","…","…"],"watch":[{"text":"可观察/可核实的信号","type":"good|bad|fact","freq":"每周"}],"checkin":"1句复盘节奏建议"}',
    '}',
    '',
    '硬性要求：',
    '1. 数字全部由你生成，但必须自洽：verdict 的百分比、tags、paths[].p 与 prob.rows[].post 四处一致；四条路 p 合计 100 且尽量拉开区分度（不要四个都接近 25）；prob.rows 的 prior 合计 100；scenario 三个 p 合计 100；dims 六项取值 0~5（fin 财务、emo 情绪、tim 时间、opp 机会、rev 可逆、rel 关系，分数越高代价越大）；chain.chains 必须正好覆盖四条路（id 与 paths 一致），每条正好 4 步、actor 依次为 你 / 环境 / 局面 / 后续。',
    '2. 每条文字都要落到用户原话的具体信息上（金额、时间、职业、关系、情绪词、引号里的词），不要写放之四海皆准的套话。',
    '3. 简体中文，口语、具体，像懂行的朋友在帮你算账；克制，不用「一定」「必然」「注定」「百分百」。',
    '4. 结论直接回答「该怎么办 / 更可能怎样」，不骑墙也不喊口号；单句尽量不超过 40 字，方便手机阅读。',
    '5. 全页统一说人话：不出现「先验 / 后验 / 贝叶斯 / 蒙特卡洛 / 敏感性 / 脆弱度 / 六维 / 分岔点」这类术语；不在文字里罗列百分比（数字只放在 p、post 等数值字段里，文字里用「明显更稳 / 略高 / 几乎打平」这类说法）；每个 trigger、landscape、action、step 都写成一句不超过 50 字的白话，像朋友在耳边说话，不写空话套话。'
  ].join('\n');

  var SYSTEM_B = [
    '你是「耐良」决策推演页的执笔引擎（第 2 组，共 2 组）。第 1 组已由另一次调用并行生成：结论、概率、情景、推演、风险、清单。',
    '你负责：敏感性（哪个假设一变结论就变）、内核（结论怎么算出来的）、分诊（这次哪些节值得展开）、追问建议。',
    '',
    '只输出一个 JSON 对象，不要 markdown 代码块，不要解释。结构如下（// 后是说明，不要输出）：',
    '{',
    '"sens":{"summary":"1~2句：结论对哪个假设最敏感、要不要优先核实","verdictTitle":"≤20字小标题，如：结论最怕「现金缓冲」偏薄","verdictSub":"1~2句解释","note":"1句：这是检验稳健性，不是新预测","knobs":[{"id":"info","label":"信息完备度","plain":"1句大白话","lowLabel":"信息缺口大","highLabel":"信息已补齐","effect":"1句：推到两端会怎样","flip":false,"base":[35,30,20,15],"low":[25,30,25,20],"high":[48,28,14,10],"lowBest":"A","highBest":"A"},{"id":"urgency","说明":"同结构"},{"id":"buffer","说明":"同结构"},{"id":"aversion","说明":"同结构"}]},',
    '"insight":{"lead":"1句开场：这次结论的来路","steps":[{"title":"先读懂你的问题","text":"…"},{"title":"参照了哪些经验","text":"…"},{"title":"四条路和概率是怎么来的","text":"…"},{"title":"这个结论有多可信","text":"…"}],"caveat":"1句：新事实进来就该重推","metrics":[{"label":"主领域","value":"…","sub":"…"},{"label":"情绪强度","value":"…","sub":"…"},{"label":"紧迫度","value":"…","sub":"…"},{"label":"可逆性","value":"…","sub":"…"},{"label":"一二名差距","value":"…","sub":"…"}]},',
    '"triage":{"report":{"focus":true,"reason":"…"},"prob":{"focus":true,"reason":"…"},"scenario":{"focus":true,"reason":"…"},"chain":{"focus":false,"reason":"…"},"radar":{"focus":true,"reason":"…"},"signals":{"focus":true,"reason":"…"},"sens":{"focus":false,"reason":"…"},"insight":{"focus":true,"reason":"…"}},',
    '"followups":["用户最可能接着追问的第一句","第二句","第三句"]',
    '}',
    '',
    '硬性要求：',
    '5. 说人话：reason、verdictTitle、verdictSub、plain、lead、steps、caveat 里不出现「先验 / 后验 / 贝叶斯 / 敏感性 / 脆弱度 / 六维」这类术语，也不在文字里堆百分比；每条一句话，不超过 40 字，读的人不用懂任何概念也能明白该做什么。',
    '6. triage 里 chain 一律 focus=true：页面会把「走出这一步之后分出哪三种情况、各自怎么办」画成一棵树，是用户最想看的部分。',
    '1. knobs 必须正好 4 个，id 固定为 info（信息完备度）、urgency（时间压力）、buffer（现金缓冲）、aversion（风险规避），按影响力从大到小排列。',
    '2. 每个 knob 的 base / low / high 都是 4 个整数、合计 100，依次对应该问题的四条路 A/B/C/D；base 是当前判断，low 是把该假设推到最不利一端，high 是推到最有利一端；lowBest / highBest 是两端最可能的路径编号（A~D），只要有一端与当前最可能路径不同，flip 必须为 true。',
    '3. triage 的 focus 表示这一节这次值得先看、展开；focus:false 的至多 2 节，report 与 prob 必须为 true。reason 必须引用这次的具体数字或用户原话里的具体信息，一句话说清为什么看或不看。',
    '4. followups 写 3 条用户视角的口语追问，每条不超过 24 字，指向一个具体数字、假设或最坏情景，不要泛泛地问「怎么办」。',
    '5. insight.steps 正好 4 步，标题可自拟但要覆盖：读懂问题、参照经验、怎么算的、有多可信；用大白话，不堆术语。',
    '6. 简体中文，口语、具体、克制；不用「一定」「必然」「注定」。'
  ].join('\n');

  /* ---------- 对外：生成两组请求内容 ---------- */
  this.prompts = function(question, base){
    var ids = (base.result.paths || []).map(function(p){ return p.id; }).join('/');
    var b = brief(question, base);
    var syn = (base.result && base.result.analysis && base.result.analysis.syntax) || {};
    var tip = '';
    if (syn.kind === 'choice' && syn.left && syn.right){
      tip = '本题是二选一：结论直接回答更倾向「' + syn.left + '」还是「' + syn.right + '」，四条路围绕这两个选项和「先不选 / 第三条路」展开。';
    } else if (syn.kind === 'howmuch'){
      tip = '本题问「投多少」：结论与路径按投入档位、止损线来谈，给出比例或金额思路。';
    } else if (syn.kind === 'when'){
      tip = '本题问时机：结论要回答现在动还是再等，并说清窗口什么时候会关。';
    } else if (syn.kind === 'howtalk'){
      tip = '本题问「怎么谈」：结论与清单给出能直接开口的话术、底线和替代方案。';
    } else if (syn.kind === 'diagnose'){
      tip = '本题在问原因或办法：不要硬套「做还是不做」，先拆最可能的原因，再给可验证的小改动。';
    }
    var tail = tip ? ('\n题干提示：' + tip) : '';
    return {
      systemA: SYSTEM_A,
      userA: b + '\n\n（四条路编号固定为 ' + ids + '；请严格按结构输出第 1 组 JSON。）' + tail,
      systemB: SYSTEM_B,
      userB: b + '\n\n（第 2 组；四条路编号固定为 ' + ids + '；base/low/high 数组按这个顺序排。）' + tail
    };
  };

  /* ---------- 解析：与深挖共用宽松解析（围栏 / 尾逗号 / 截断抢救） ---------- */
  this.parse = function(text){ return parseLooseJSON(text); };

  /* ---------- 追问兜底：AI 没给时，按本地数据拼 3 条像样的追问 ---------- */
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

  /* ---------- 合并与校验：A / B 两组原始 JSON + 本地骨架 ---------- */
  this.merge = function(A, B, base){
    A = (A && typeof A === 'object') ? A : null;
    B = (B && typeof B === 'object') ? B : null;
    var local = base.result;
    var result = Object.assign({}, local);
    var paths = (local.paths || []).map(function(p){ return Object.assign({}, p); });
    var prob = Object.assign({}, local.prob);
    prob.priors = (local.prob.priors || []).slice();
    prob.posteriors = (local.prob.posteriors || []).slice();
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

    /* ===== A1. 四条路与概率 ===== */
    var aiPaths = A && Array.isArray(A.paths) ? A.paths : null;
    var aiRows = A && A.prob && Array.isArray(A.prob.rows) ? A.prob.rows : null;
    var pRaw = [], tRaw = [], priorRaw = [];
    var probOk = true;
    for (var i = 0; i < n; i++){
      var pp = byId(aiPaths, ids[i], i);
      var row = byId(aiRows, ids[i], i);
      var pv = pp && num(pp.p) !== null ? num(pp.p) : (row && num(row.post) !== null ? num(row.post) : null);
      var pr = row && num(row.prior) !== null ? num(row.prior) : null;
      if (pv === null) probOk = false;
      pRaw.push(pv === null ? 0 : pv);
      priorRaw.push(pr);
      tRaw.push(pp ? clean(pp.t, 24) : '');
    }
    var pNorm = probOk ? norm100(pRaw) : null;
    if (pNorm){
      for (var i2 = 0; i2 < n; i2++){
        paths[i2].p = pNorm[i2];
        if (tRaw[i2]) paths[i2].t = tRaw[i2];
      }
      prob.posteriors = pNorm.slice();
      prob.bestIdx = argmax(pNorm);
      if (priorRaw.every(function(x){ return x !== null; })){
        var priorNorm = norm100(priorRaw);
        if (priorNorm) prob.priors = priorNorm;
      }
      ai.prob = {};
      if (A.prob && clean(A.prob.hint, 140)) ai.prob.hint = clean(A.prob.hint, 140);
      if (A.prob && clean(A.prob.foot, 140)) ai.prob.foot = clean(A.prob.foot, 140);
      anyAi = true;
    } else {
      mark('prob');
    }
    result.paths = paths;
    result.prob = prob;

    /* ===== A2. 结论摘要 ===== */
    var aiV = A && A.verdict && typeof A.verdict === 'object' ? A.verdict : null;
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

    /* ===== A3. 三情景 ===== */
    var scA = A && A.scenario && typeof A.scenario === 'object' ? A.scenario : null;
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

    /* ===== A4. 四步推演（四条路各一份） ===== */
    var chA = A && A.chain && typeof A.chain === 'object' ? A.chain : null;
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

    /* ===== A5. 六维风险 ===== */
    var rA = A && A.radar && Array.isArray(A.radar.risks) ? A.radar.risks : null;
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

    /* ===== A6. 落子清单 ===== */
    var sgA = A && A.signals && typeof A.signals === 'object' ? A.signals : null;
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

    /* ===== B1. 敏感性（四个假设旋钮；每端四条路各给一份概率） ===== */
    var localSensRows = {};
    if (base.sens && base.sens.rows){
      base.sens.rows.forEach(function(r){ localSensRows[r.id] = r; });
    }
    var sensB = B && B.sens && typeof B.sens === 'object' ? B.sens : null;
    var sensOk = false;
    if (sensB && Array.isArray(sensB.knobs)){
      var kMap = {};
      sensB.knobs.forEach(function(k){
        if (k && KNOB_IDS.indexOf(k.id) >= 0 && !kMap[k.id]) kMap[k.id] = k;
      });
      var sRows = [], validSens = true;
      for (var ki = 0; ki < KNOB_IDS.length; ki++){
        var kid = KNOB_IDS[ki], kk = kMap[kid];
        if (!kk || !Array.isArray(kk.base) || !Array.isArray(kk.low) || !Array.isArray(kk.high) ||
            kk.base.length < n || kk.low.length < n || kk.high.length < n){
          validSens = false; break;
        }
        var bArr = norm100(kk.base.slice(0, n));
        var lArr = norm100(kk.low.slice(0, n));
        var hArr = norm100(kk.high.slice(0, n));
        if (!bArr || !lArr || !hArr){ validSens = false; break; }
        var lm = localSensRows[kid] || {};
        var lb = clean(kk.lowBest, 2), hb = clean(kk.highBest, 2);
        if (ids.indexOf(lb) < 0) lb = ids[argmax(lArr)];
        if (ids.indexOf(hb) < 0) hb = ids[argmax(hArr)];
        sRows.push({
          id: kid,
          label: clean(kk.label, 14) || lm.label || kid,
          plain: clean(kk.plain, 90) || lm.plain || '',
          lowLabel: clean(kk.lowLabel, 12) || lm.lowLabel || '',
          highLabel: clean(kk.highLabel, 12) || lm.highLabel || '',
          baseArr: bArr, lowArr: lArr, highArr: hArr,
          lowBestId: lb, highBestId: hb,
          effect: clean(kk.effect, 110) || lm.effect || ''
        });
      }
      if (validSens && sRows.length === KNOB_IDS.length){
        /* 以当前最可能路径为统一基准，重算每行的端点概率与摆动幅度 */
        var baseBest = argmax(sRows[0].baseArr);
        var baseBestId = ids[baseBest];
        sRows.forEach(function(r){
          r.baseArr = r.baseArr.slice(0, n);
          r.lowArr = r.lowArr.slice(0, n);
          r.highArr = r.highArr.slice(0, n);
          r.baseP = r.baseArr[baseBest];
          r.lowP = r.lowArr[baseBest];
          r.highP = r.highArr[baseBest];
          r.lowBestId = ids[argmax(r.lowArr)];
          r.highBestId = ids[argmax(r.highArr)];
          r.flip = (r.lowBestId !== baseBestId || r.highBestId !== baseBestId);
          r.swing = Math.round(Math.max(Math.abs(r.lowP - r.baseP), Math.abs(r.highP - r.baseP)));
        });
        var sensOut = {
          __ai: true,
          baseBestId: baseBestId,
          baseBestP: sRows[0].baseArr[baseBest],
          rows: sRows,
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

    /* ===== B2. 内核透视（四步 + 原始指标） ===== */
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

    /* ===== B3. 分诊：这次哪些节值得先看 ===== */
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

    /* ===== B4. 追问建议 ===== */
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

    /* ===== 组装 ===== */
    result.risks = risks;
    result.chains = chain;
    result.signals = signals;
    result.__ai = {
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
