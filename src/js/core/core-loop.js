/* ===== core-loop.js ===== */
/* ============================================================
   耐良 · 反例回流（生成 → 找反例 → 提炼教训 → 改写生成）
   ------------------------------------------------------------
   不再靠一条条打补丁，而是让每次生成都走一遍闭环：
     1. 生成：按「教训补丁」写出结论（提示词里带上以前踩过的坑）
     2. 反例审查：
        - 本地复算（不花钱）：拿用户原话里的数字与硬约束，直接算
          「结论没交代存款能撑几个月」「没接住原话里的限制」这类反例
        - AI 反例审查员（重题才调）：只许写真实情形，找不到就返回空数组
     3. 筛选与防污染：
        - 空话、原话里没有的百分比、重复反例一律驳回
        - AI 反例先记成「候补教训」，同一类在两个不同问题上都撞到才生效
        - 本地复算出来的反例可以直接生效（能复算，不靠模型自觉）
     4. 教训回写：
        - 提示词层：生效教训按相关度取前 3 条，压进第 1 步生成提示词
        - 规则层：教训对应固定失效模式，题目一碰就本地复算，仍犯就记为「违背」
     5. 体检与回滚：
        - 教训多次被违背又没守住 → 自动暂停，不再注入
        - 回访结果「没成 / 成了」→ 调整置信度，扣到 0 自动退役
        - 用户可在界面上暂停 / 删除任何一条；清除本机数据一并清空
   ============================================================ */
function NLCounterLoop(){
  var KEY = 'nailiang_loop_v1';
  var VERSION = 1;
  var TTL = 180 * 86400000;
  var MAX_LESSONS = 60;
  var INJECT_MAX = 3;
  var CONF_MAX = 5;
  var mem = null;

  function now(){ return Date.now(); }
  function ls(){
    try { if (typeof localStorage !== 'undefined' && localStorage) return localStorage; } catch (e) {}
    return null;
  }
  function empty(){ return { v: VERSION, lessons: [] }; }
  function load(){
    if (mem) return mem;
    var o = null;
    try {
      var raw = ls() ? ls().getItem(KEY) : null;
      if (raw) o = JSON.parse(raw);
    } catch (e) {}
    if (!o || typeof o !== 'object' || o.v !== VERSION || !Array.isArray(o.lessons)) o = empty();
    mem = o;
    return mem;
  }
  function save(){
    var o = load();
    if (o.lessons.length > MAX_LESSONS){
      o.lessons.sort(function(a, b){ return (b.lastAt || 0) - (a.lastAt || 0); });
      o.lessons = o.lessons.slice(0, MAX_LESSONS);
    }
    try { if (ls()) ls().setItem(KEY, JSON.stringify(o)); } catch (e) {}
  }
  function find(data, id){
    for (var i = 0; i < data.lessons.length; i++) if (data.lessons[i].id === id) return data.lessons[i];
    return null;
  }
  function hash(s){
    var h = 2166136261; s = String(s || '');
    for (var i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function clip(v, n){
    var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  function clean(v){ return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
  function normTitle(x){ return String(x || '').replace(/[，,。；;、！!？?：:\s「」“”"'‘’（）()]/g, ''); }
  function bigrams(x){
    var out = {}, s = normTitle(x);
    for (var i = 0; i + 1 < s.length; i++){ var g = s.slice(i, i + 2); out[g] = (out[g] || 0) + 1; }
    return out;
  }
  function dice(a, b){
    var A = bigrams(a), B = bigrams(b), inter = 0, na = 0, nb = 0, k;
    for (k in A){ na += A[k]; if (B[k]) inter += Math.min(A[k], B[k]); }
    for (k in B) nb += B[k];
    return (na + nb) ? (2 * inter / (na + nb)) : 0;
  }

  /* ---------- 失效模式目录：固定 11 类，教训按类归并 ----------
     rule 是通用做法（不带某个用户的具体数字），每次反例只动 evidence；
     trigger / ok 同时给「AI 反例分类」和「本地复算检查 / 疗效判定」用。 */
  var KINDS = {
    buffer: {
      label: '现金缓冲',
      rule: '动收入前先算清：存款 ÷ 每月固定开销 = 能撑几个月；撑不到半年就先小步试单。',
      trigger: /(辞职|裸辞|离职|转行|创业|开店|自由职业|单干|全职做|失业)/,
      save: /(?:存款|积蓄|攒了|攒下|手上有|手里有|存了)[^，。？?！!；;]{0,12}?(\d+(?:\.\d+)?)\s*万|(\d+(?:\.\d+)?)\s*万[^，。？?！!；;]{0,8}?(?:存款|积蓄)/,
      ok: /先|试|周末|兼职|副业|缓冲|能撑|撑几|几个月|别急|不辞|稳住|留一|存款够|分步/,
      run: function(ctx){
        var m = this.save.exec(ctx.q);
        if (!m) return null;
        if (this.ok.test(ctx.text)) return null;
        var amt = m[1] || m[2];
        return {
          case: '题里说只有 ' + amt + ' 万存款，结论没交代这笔钱能撑几个月。',
          why: '如果这笔钱撑不到下一笔收入，这条路会在中途被迫中断。',
          test: '拿 ' + amt + ' 万 ÷ 每月固定开销，算算能撑几个月。',
          fix: '动收入前先算清 ' + amt + ' 万存款能撑几个月；撑不到半年就先小步试单。',
          severity: 3
        };
      }
    },
    constraint: {
      label: '原话里的约束',
      rule: '写结论前先把原话里的限制条件（只有…、怕…、还没…）逐条圈出来，正面回答，别绕开。',
      trigger: /(但是|但|只有|还没|怕|不能|要照顾)/,
      run: function(ctx){
        var m = /(?:但是|但|只有|还没|怕|不能|要照顾)[^，。？?！!；;]{2,24}/.exec(ctx.q);
        if (!m) return null;
        var clause = m[0];
        var core = clause.replace(/^(但是|但|只有|还没|怕|不能|要照顾)/, '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
        if (core.length < 2) return null;
        for (var i = 0; i + 2 <= core.length; i++){
          if (ctx.text.indexOf(core.slice(i, i + 2)) >= 0) return null;
        }
        return {
          case: '原话里说「' + clip(clause, 22) + '」，结论没有正面回应这条约束。',
          why: '这条要是成立，最可能那条路可能根本走不动。',
          test: '把「' + core.slice(0, 10) + '」当成前提，重看四条路还成不成立。',
          fix: '写结论前先把原话里的限制条件逐条圈出来，正面回答它，别绕开。',
          severity: 2
        };
      }
    },
    counterparty: {
      label: '把对方当配合',
      rule: '涉及合伙、借钱、加盟、房东时，先谈清规则、账目和怎么退出，别把对方会配合当默认。',
      trigger: /(合伙|入股|一起做|跟他一起|投钱|借钱|借给|担保|加盟|房东|亲戚|朋友.{0,6}(投|合伙|借))/,
      ok: /合同|协议|规则|账目|分账|退出|书面|白纸黑字|字据|公证|股权|止损/,
      run: function(ctx){
        if (this.ok.test(ctx.text)) return null;
        return {
          case: '这事要对方配合（合伙 / 借钱 / 加盟 / 房东），结论没写清规则、账目和退出。',
          why: '对方中途变卦或口头答应不算数时，没有书面约定就很难要回钱，也很难退出。',
          test: '问自己：规则、分账、谁说了算、怎么退出，哪一条落到了纸上？',
          fix: '涉及合伙、借钱、加盟、房东时，先谈清规则、账目和怎么退出，别把对方会配合当默认。',
          severity: 2
        };
      }
    },
    market: {
      label: '没验证需求',
      rule: '「半年回本」「别人都赚」不算证据；先算保本点，先小规模试卖验证有没有人买。',
      trigger: /(回本|奶茶店|开店|开个店|加盟|做生意|副业|创业|摆摊|盘店|生意)/,
      ok: /客流|订单|保本|验证|试卖|试单|试水|需求|小规模|先试|试一/,
      run: function(ctx){
        if (this.ok.test(ctx.text)) return null;
        return {
          case: '题里拿「回本 / 别人也做」当依据，结论没验证有没有人真的会买。',
          why: '需求没验证时，回本周期只是对方嘴里的数字。',
          test: '先算每天卖多少才保本，再看附近同类店的实际客流。',
          fix: '「半年回本」「别人都赚」不算证据；先算保本点，先小规模试卖验证需求。',
          severity: 2
        };
      }
    },
    irreversible: {
      label: '不可逆一步到位',
      rule: '不可逆的动作别一步到位：先小步试、留退路、提前写好止损线。',
      trigger: /(辞职|裸辞|卖房|退学|休学|离婚|担保|全押|梭哈)/,
      ok: /先|试|退路|保留|止损|别急|不辞|小步|分步|缓冲|稳住/,
      run: function(ctx){
        if (this.ok.test(ctx.text)) return null;
        return {
          case: '这条路一步就不可逆，结论里没有先小步试或留退路的安排。',
          why: '一步走到头，发现不对时已经没有回头路，代价被放大。',
          test: '把这一步拆成两小步：哪一步可以先试、试错的代价多大？',
          fix: '不可逆的动作别一步到位：先小步试、留退路、提前写好止损线。',
          severity: 2
        };
      }
    },
    legal: {
      label: '没落到白纸黑字',
      rule: '涉及钱和权益的事先签书面、留证据；口头答应不算数。',
      trigger: /(辞退|裁员|拖欠|欠钱|不还|租房|押金|合同|工伤|继承|离婚|抚养|仲裁|维权)/,
      ok: /合同|证据|书面|白纸黑字|仲裁|律师|协议|录音|流水|字据|条款|公证/,
      run: function(ctx){
        if (this.ok.test(ctx.text)) return null;
        return {
          case: '这事涉及钱和权益，结论没提到合同、证据或书面约定。',
          why: '真出问题时，口头说的都不算数，手里没有白纸黑字就难维权。',
          test: '列出你手里已有的证据：合同、转账记录、聊天记录、录音，缺哪一样？',
          fix: '涉及钱和权益的事先签书面、留证据；口头答应不算数。',
          severity: 2
        };
      }
    },
    health: {
      label: '病情与费用上限',
      rule: '医疗题先说清最坏情况、下一步检查和费用上限，再谈治不治、治到哪一步。',
      trigger: /(病|癌|肿瘤|手术|住院|医院|检查|确诊|吃药|疼|症状|透析|化疗|复发)/,
      run: function(ctx){
        if (ctx.domain !== 'health') return null;
        if (/医生|医院|检查|确诊|复查|病理|手术|医保/.test(ctx.text)) return null;
        return {
          case: '这是健康 / 看病的事，结论里没有下一步检查、医院或费用上限。',
          why: '不知道是什么病、要花多少钱，就谈治不治或怎么治，容易在费用上被动。',
          test: '先挂对科室把检查做齐，问清大致疗程和自费上限。',
          fix: '医疗题先说清最坏情况、下一步检查和费用上限，再谈治不治、治到哪一步。',
          severity: 2
        };
      }
    },
    family: {
      label: '家人意愿与连带支出',
      rule: '家庭决定先问清伴侣 / 父母 / 孩子的真实意愿，把连带支出一起算进去。',
      trigger: /((老公|老婆|伴侣|另一半|父母|爸妈|我妈|我爸|婆婆|公公|孩子|家里).{0,14}(不同意|反对|吵|闹|怎么办|要不要))|((要不要|该不该).{0,6}(结婚|离婚|生二胎|和父母|跟父母))/,
      ok: /商量|一起|意愿|同意|沟通|说开|听听|想法|家人/,
      run: function(ctx){
        if (this.ok.test(ctx.text)) return null;
        return {
          case: '这是家里人的事，结论没提问清他们的意愿和连带支出。',
          why: '家里人不同意或不配合时，一个人算好的路也走不下去。',
          test: '先和对方聊一次：最在意什么、最怕什么、谁来出钱出力？',
          fix: '家庭决定先问清伴侣 / 父母 / 孩子的真实意愿，把连带支出一起算进去。',
          severity: 2
        };
      }
    },
    sunk: {
      label: '沉没成本',
      rule: '已经花掉的钱不算继续投入的理由；只看接下来还要投多少、值不值。',
      trigger: /((已经投|已经花|投了|花了|亏了|砸了|读了.{0,3}年|做了.{0,3}年).{0,10}(要不要继续|还要不要|该不该停|舍不得|不甘心))|((舍不得|不甘心).{0,8}(继续|停))/,
      ok: /止损|停|退出|沉没|以后|接下来|还值/,
      run: function(ctx){
        if (this.ok.test(ctx.text)) return null;
        return {
          case: '题里在纠结已经投进去的，结论没把「往后还要投多少」算清楚。',
          why: '已经花掉的收不回来；只看往后还值不值，才不会被它拖住。',
          test: '把已花的划掉，只算从今天起还要投多少、能拿回什么。',
          fix: '已经花掉的钱不算继续投入的理由；只看接下来还要投多少、值不值。',
          severity: 2
        };
      }
    },
    timing: {
      label: '时间窗口',
      rule: '拖也有成本：先看哪件事等下去会变贵、窗口什么时候关。',
      trigger: /(要不要等|再等等|等到|什么时候|多久|过[一二两三四五六七八九十\d]+[年月]再)/,
      ok: /窗口|时间成本|变贵|截止|机会|拖|迟早/,
      run: function(ctx){
        if (this.ok.test(ctx.text)) return null;
        return {
          case: '题里在问时机，结论没说什么会随时间变贵、窗口什么时候关。',
          why: '只比「现在好不好」而不看时间成本，可能等到的代价更大。',
          test: '问自己：再等三个月，哪件事会变贵或直接没有？',
          fix: '拖也有成本：先看哪件事等下去会变贵、窗口什么时候关。',
          severity: 2
        };
      }
    },
    other: { label: '其他', rule: '' }
  };

  /* ---------- 把结论压成一段文本，供本地复算检查 ---------- */
  function payloadOf(C){
    if (!C) return { headline: '', path: '', note: '', honest: '', titles: [], facts: [], text: '' };
    var v = C.verdict || {};
    var paths = Array.isArray(C.paths) ? C.paths : [];
    var facts = Array.isArray(C.facts) ? C.facts : [];
    var parts = [v.headline, v.path, v.note, v.honest]
      .concat(paths.map(function(p){ return p && p.t; }))
      .concat(facts)
      .concat([(C.prob && C.prob.hint) || '', C.text || '']);
    return {
      headline: clean(v.headline), path: clean(v.path), note: clean(v.note), honest: clean(v.honest),
      titles: paths.map(function(p){ return clean(p && p.t); }),
      facts: facts.map(function(f){ return clean(f); }),
      text: parts.map(function(x){ return String(x == null ? '' : x); }).join(' ')
    };
  }

  function ctxOf(C, base, question){
    var p = payloadOf(C);
    var a = (base && base.result && base.result.analysis) || {};
    return {
      q: String(question || ''), domain: a.domain || '',
      kind: (a.syntax && a.syntax.kind) || '',
      C: C, text: p.text
    };
  }

  /* 本地模式的结果 → 与 AI 定结论同形的对象（只给反例复算用） */
  this.fromResult = function(r){
    if (!r) return null;
    if (r.verdict && r.paths) return r;
    var paths = r.paths || [];
    var best = (r.prob && paths[r.prob.bestIdx]) || paths[0] || {};
    var analysis = r.analysis || {};
    return {
      facts: (analysis.entities || []).map(function(e){ return e.raw; }).slice(0, 6),
      verdict: { best: best.id || '', headline: clip(best.t || '', 40), path: best.t || '', note: '', honest: '' },
      paths: paths.map(function(x){ return { id: x.id, t: x.t, p: x.p }; }),
      prob: r.prob || {},
      text: String(r.markdown || '')
    };
  };

  /* ---------- 重题判定（与 AI 层一致：重大 / 上万 / 二选一或投多少） ---------- */
  var HEAVY_RE = /辞职|离职|裸辞|跳槽|创业|开店|合伙|入股|买房|卖房|退学|休学|离婚|结婚|生二胎|考研|读研|出国|留学|移民|手术|转行|搬家|贷款|借款|担保|投资|加盟|盘店|关店|退租|分手/;
  this.isHeavy = function(question, base){
    var q = String(question || '');
    if (HEAVY_RE.test(q)) return true;
    var a = (base && base.result && base.result.analysis) || {};
    var ents = a.entities || [];
    for (var i = 0; i < ents.length; i++){
      if (!ents[i] || ents[i].type !== 'money') continue;
      var raw = String(ents[i].raw || '').replace(/\s+/g, '');
      var m = raw.match(/(\d+(?:\.\d+)?)\s*(万|亿)?/);
      if (m){
        var v = Number(m[1]) * (m[2] === '亿' ? 100000000 : (m[2] ? 10000 : 1));
        if (v >= 10000) return true;
      }
    }
    var syn = a.syntax || {};
    return syn.kind === 'choice' || syn.kind === 'howmuch';
  };

  /* ---------- 本地复算：不花一分钱的反例 ---------- */
  function localCounter(kind, r){
    return {
      id: 'c_' + hash(kind + '|' + r.case), source: 'local', kind: kind,
      label: (KINDS[kind] || KINDS.other).label,
      case: clip(r.case, 90), why: clip(r.why, 80), test: clip(r.test, 80), fix: clip(r.fix, 60),
      severity: r.severity || 2, accepted: true
    };
  }
  this.huntLocal = function(C, base, question){
    var ctx = ctxOf(C, base, question);
    var out = [];
    Object.keys(KINDS).forEach(function(k){
      var ck = KINDS[k];
      if (!ck || typeof ck.run !== 'function') return;
      if (ck.trigger && !ck.trigger.test(ctx.q)) return;
      var r = null;
      try { r = ck.run.call(ck, ctx); } catch (e) {}
      if (r) out.push(localCounter(k, r));
    });
    return out.slice(0, 4);
  };

  /* 本地复算里「够硬、必须回炉」的：存款缓冲不足这种能直接算的反例 */
  this.hardIssues = function(counters){
    var out = [];
    (counters || []).forEach(function(c){
      if (c && c.kind === 'buffer' && c.severity >= 3){
        out.push('反例（' + (c.label || '现金缓冲') + '）：' + c.why +
          ' 请核对结论，并把「能撑几个月 / 先小步试」写进 note 或某条路里。');
      }
    });
    return out.slice(0, 1);
  };

  /* ---------- AI 反例审查员提示词 ---------- */
  this.huntPrompt = function(question, base, C){
    var p = payloadOf(C);
    var lines = [
      '你是「耐良」的反例审查员。这一步只做一件事：给已经写好的结论找真实反例。',
      '',
      '只输出一个 JSON 对象，不要代码块，不要解释，不要 JSON 以外的任何字：',
      '{"counterexamples":[{"kind":"buffer","case":"一句具体反例","why":"为什么会推翻或削弱这个结论","test":"用户怎么核实这条反例成不成立","fix":"下次同类题该先看什么 / 先做什么，≤50字","severity":2}]}',
      '',
      '规则（按重要程度）：',
      '1. 只写真实存在的情形：公开发生过的事、常见机制，或用户原话里自相矛盾的事实。不要编数字、不要编统计，不要写「据调查 80%…」这种拿不准的话。',
      '2. 每条必须说清在什么条件下这个结论站不住（case / why），以及用户自己能怎么验证（test）。',
      '3. fix 写成下次同类题能直接用上的一句话，别写「要综合考虑」这种空话。',
      '4. 没有站得住的反例就返回 {"counterexamples":[]}——空数组是正常且受鼓励的回答，不要硬凑。',
      '5. kind 只能从这些里选：buffer 现金缓冲 / constraint 原话里的约束 / counterparty 把对方当配合 / market 没验证需求 / irreversible 不可逆一步到位 / legal 没落到白纸黑字 / health 病情与费用上限 / family 家人意愿与连带支出 / sunk 沉没成本 / timing 时间窗口 / other。',
      '6. 最多 3 条；severity 1~3（3 = 足以推翻结论）。'
    ];
    var payload = {
      facts: p.facts.slice(0, 6),
      verdict: { best: (C && C.verdict && C.verdict.best) || '', headline: p.headline, path: p.path, note: p.note, honest: p.honest },
      paths: (C && Array.isArray(C.paths) ? C.paths : []).map(function(x){ return { id: x.id, t: x.t, p: x.p }; })
    };
    var user = '用户原话：' + question + '\n\n已经写好的结论：' + JSON.stringify(payload) + '\n\n请找出最多 3 条真实反例；没有就返回空数组。';
    return { system: lines.join('\n'), user: user };
  };

  /* ---------- 筛选 AI 反例：空话 / 假数字 / 重复都驳回 ---------- */
  var CLICHE = /综合(考虑|评估)|具体情况具体分析|因人而异|多方面|理性(分析|选择|判断)|要视情况而定|没有绝对/;
  function normalizeAi(raw){
    if (!raw || typeof raw !== 'object') return null;
    var kind = String(raw.kind || '').trim();
    if (!KINDS[kind]) kind = 'other';
    var cs = clip(raw.case || raw.c, 90);
    var wy = clip(raw.why || raw.w, 80);
    if (cs.length < 6 || wy.length < 6) return null;
    var ts = clip(raw.test || raw.t, 80) || '回原话里找有没有对应的数字或事实。';
    var fx = clip(raw.fix || raw.f, 60) || (KINDS[kind].rule || '');
    var sev = Math.max(1, Math.min(3, Math.round(Number(raw.severity) || 2)));
    return {
      id: 'c_' + hash(kind + '|' + cs), source: 'ai', kind: kind,
      label: (KINDS[kind] || KINDS.other).label,
      case: cs, why: wy, test: ts, fix: fx, severity: sev, accepted: true
    };
  }
  function fakeStat(c, qNums){
    var txt = c.case + ' ' + c.why;
    var re = /(\d+(?:\.\d+)?)\s*%/g, m;
    while ((m = re.exec(txt))){
      if (qNums.indexOf(m[1]) < 0) return true;
    }
    return false;
  }
  function hasCliche(c){
    return CLICHE.test(c.case) || CLICHE.test(c.why) || CLICHE.test(c.fix);
  }
  this.screenAi = function(list, base, question){
    var acc = [], rej = [];
    if (!Array.isArray(list)) return { accepted: acc, rejected: rej };
    var qNums = (String(question || '').match(/\d+(?:\.\d+)?/g) || []);
    for (var i = 0; i < list.length && acc.length < 3; i++){
      var c = normalizeAi(list[i]);
      if (!c){ rej.push({ source: 'ai', kind: 'other', label: '结构不全', case: '（这一条缺 case / why，已丢弃）', rejected: '结构不全' }); continue; }
      var why = '';
      if (hasCliche(c)) why = '空话太多，不是具体反例';
      else if (fakeStat(c, qNums)) why = '带了原话里没有的百分比，没法核实';
      else {
        for (var j = 0; j < acc.length; j++){
          if (acc[j].kind === c.kind && (dice(acc[j].case, c.case) >= 0.55 || dice(acc[j].why, c.why) >= 0.55)){ why = '和已采信的反例重复'; break; }
        }
      }
      if (why){ c.accepted = false; c.rejected = why; rej.push(c); }
      else acc.push(c);
    }
    return { accepted: acc, rejected: rej.slice(0, 3) };
  };

  this.issueOf = function(c){
    if (!c) return '';
    return '反例（' + (c.label || '其他') + '）：' + c.case + ' ' + c.why +
      ' 如果成立，请在结论里补上处理办法；不成立，就在 note 里用事实说清为什么。';
  };

  /* ---------- 教训合并与生效 ---------- */
  function lessonIdFor(c, ctx){
    if (c.kind === 'other'){
      var k = String(c.fix || c.case).replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 16);
      return 'o_' + hash(k);
    }
    /* 固定失效模式按类归并：跨领域共用一条教训，同一类反例在两个不同问题上
       都撞到才转正——按领域拆成多条会让它永远凑不够第二条 */
    return 'k_' + c.kind;
  }
  this.ingest = function(counters, base, question){
    if (!counters || !counters.length) return [];
    var data = load(), ctx = ctxOf(null, base, question), out = [];
    counters.forEach(function(c){
      var kind = KINDS[c.kind] ? c.kind : 'other';
      var rule = kind === 'other' ? clip(c.fix || c.case, 60) : KINDS[kind].rule;
      if (!rule || rule.length < 4) return;
      var id = lessonIdFor(c, ctx);
      var l = find(data, id), isNew = !l, was = l ? l.status : '';
      if (!l){
        l = {
          id: id, kind: kind, domain: '', rule: rule,
          conf: c.source === 'local' ? 3 : 1,
          status: c.source === 'local' ? 'active' : 'candidate',
          evidence: [], n: 0, injected: 0, obeyed: 0, violated: 0, good: 0, bad: 0,
          createdAt: now(), lastAt: now()
        };
        data.lessons.unshift(l);
      }
      var ev = l.evidence || [];
      if (!ev.some(function(e){ return e.case === c.case; })){
        ev.push({ src: c.source || 'ai', q: clip(ctx.q, 40), case: c.case, why: c.why, test: c.test, fix: c.fix || '', ts: now() });
        if (ev.length > 5) ev = ev.slice(-5);
        l.evidence = ev;
        l.n = (l.n || 0) + 1;
      }
      l.lastAt = now();
      if (c.source === 'local'){
        if (l.status !== 'active') l.conf = Math.min(CONF_MAX, (l.conf || 1) + 1);
        l.status = 'active';
      } else {
        /* 必须来自两个不同的问题才算「又一次独立撞到」：同一题里两条反例不算数 */
        var qs = {};
        (l.evidence || []).forEach(function(e){ qs[e.q] = 1; });
        var nq = Object.keys(qs).length;
        if (l.status !== 'paused' && nq >= 2){
          l.conf = Math.min(CONF_MAX, Math.max(l.conf || 1, nq));
          l.status = 'active';
        }
        l.conf = Math.max(1, l.conf || 1);
      }
      out.push({
        id: l.id, kind: l.kind, label: (KINDS[l.kind] || KINDS.other).label, rule: l.rule,
        status: l.status, isNew: isNew, promoted: was === 'candidate' && l.status === 'active',
        n: l.n || 0, conf: l.conf || 0
      });
    });
    save();
    return out;
  };

  /* ---------- 教训选取（注入生成提示词前）：按相关度 + 置信度 - 陈旧度 ---------- */
  this.lessonsFor = function(base, question){
    var data = load(), t = now();
    var a = (base && base.result && base.result.analysis) || {};
    var dom = a.domain || '';
    var act = [];
    data.lessons.forEach(function(l){
      if (l.status !== 'active') return;
      if (!l.rule || l.rule.length < 4) return;
      if (t - (l.lastAt || l.createdAt || 0) > TTL) return;
      act.push(l);
    });
    act.sort(function(x, y){
      function score(l){
        return (l.conf || 1) * 2 + Math.log(1 + (l.n || 0))
          + (l.domain && l.domain === dom ? 2.5 : 0)
          - ((t - (l.lastAt || 0)) / TTL) * 1.5;
      }
      return score(y) - score(x);
    });
    return act.slice(0, INJECT_MAX).map(function(l){
      return {
        id: l.id, kind: l.kind, label: (KINDS[l.kind] || KINDS.other).label,
        rule: l.rule, conf: l.conf || 0, n: l.n || 0, domain: l.domain || ''
      };
    });
  };

  this.promptBlock = function(lessons){
    if (!lessons || !lessons.length) return '';
    var out = ['【以前从反例里总结的教训（同类题先别踩同样的坑；能对上就用，对不上别硬套；回答里别提起「教训库」）】'];
    lessons.slice(0, INJECT_MAX).forEach(function(x){
      var t = clip(x && x.rule, 70);
      if (t) out.push('- ' + t);
    });
    return out.length > 1 ? out.join('\n') : '';
  };

  /* 教训被用上了：记注入次数；等结论出来再判「守住 / 违背」 */
  this.markUsed = function(lessons){
    if (!lessons || !lessons.length) return;
    var data = load();
    lessons.forEach(function(x){
      var l = find(data, x.id);
      if (l){ l.injected = (l.injected || 0) + 1; l.lastUsed = now(); }
    });
    save();
  };
  this.judge = function(lessons, C, base, question){
    if (!lessons || !lessons.length || !C) return;
    var data = load(), ctx = ctxOf(C, base, question), changed = false;
    lessons.forEach(function(x){
      var ck = KINDS[x.kind];
      if (!ck || typeof ck.run !== 'function') return;
      if (ck.trigger && !ck.trigger.test(ctx.q)) return;
      var r = null;
      try { r = ck.run.call(ck, ctx); } catch (e) {}
      var l = find(data, x.id);
      if (!l) return;
      if (r){
        l.violated = (l.violated || 0) + 1;
        /* 屡次被违背又没守住：自动暂停，别让它继续占提示词 */
        if ((l.violated || 0) >= 3 && !(l.obeyed || 0)) l.status = 'paused';
      } else {
        l.obeyed = (l.obeyed || 0) + 1;
      }
      changed = true;
    });
    if (changed) save();
  };

  /* 回访结果：没成 → 教训降一档（扣到 0 退役）；成了 → 加一档 */
  this.recordOutcome = function(ids, outcome){
    if (!ids || !ids.length) return;
    var data = load(), changed = false;
    ids.forEach(function(id){
      var l = find(data, id);
      if (!l) return;
      if (outcome === 'bad'){
        l.bad = (l.bad || 0) + 1;
        l.conf = Math.max(0, (l.conf || 1) - 1);
        if (l.conf <= 0) l.status = 'retired';
      } else if (outcome === 'good'){
        l.good = (l.good || 0) + 1;
        l.conf = Math.min(CONF_MAX, (l.conf || 1) + 1);
      }
      changed = true;
    });
    if (changed) save();
  };

  /* ---------- 本地模式跑一遍（不调 AI，只做本地复算 + 沉淀） ---------- */
  this.runLocal = function(result, question){
    var base = { result: result };
    var C = this.fromResult(result);
    var st = { lessons: [], usedIds: [], local: [], accepted: [], rejected: [], distilled: [], hunted: false, huntOk: false, mode: 'local' };
    if (C && this.isHeavy(question, base)){
      st.local = this.huntLocal(C, base, question);
      st.accepted = st.local.slice();
      if (st.accepted.length) st.distilled = this.ingest(st.accepted, base, question);
    }
    return st;
  };


  /* ---------- 联网搜索类似真实案例（反例区块的「联网搜索」） ----------
     用公开、免 Key、允许跨域的接口并行搜：
       · 维基百科中文站 API（真实事件 / 案例 / 条目）
       · DuckDuckGo Instant Answer（摘要与相关条目）
       · Hacker News Algolia（科技 / 创业 / 商业真实讨论）
     全部失败时返回空列表与提示，页面给出可点的浏览器搜索链接，不假装搜到了内容。 */
  function decodeEnt(x){
    return String(x || '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ');
  }
  function stripHtml(x){
    return decodeEnt(String(x || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  }
  function fetchJSON(url, ms){
    return new Promise(function(resolve){
      if (typeof fetch !== 'function'){ resolve(null); return; }
      var done = false;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function(){
        if (done) return; done = true;
        if (ctrl){ try { ctrl.abort(); } catch (e) {} }
        resolve(null);
      }, ms || 8000);
      try {
        fetch(url, { method:'GET', headers:{ 'Accept':'application/json' }, signal:ctrl ? ctrl.signal : undefined })
          .then(function(r){ return r && r.ok ? r.json() : null; })
          .then(function(j){ if (!done){ done = true; clearTimeout(timer); resolve(j); } })
          .catch(function(){ if (!done){ done = true; clearTimeout(timer); resolve(null); } });
      } catch (e){
        if (!done){ done = true; clearTimeout(timer); resolve(null); }
      }
    });
  }
  /* 从问题里提炼「能拿去搜」的短词：不把整段话丢给搜索引擎 */
  function queryClean(s){
    return String(s || '').replace(/[\u0000-\u001f]/g, ' ')
      .replace(/[，。？！?!,.;；:：、"'「」“”‘’（）()]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  var QUERY_STOP = ['该不该','要不要','是不是','能不能','可不可以','值不值得','应不应该','我们','你们','他们',
    '自己','现在','今天','明天','这个','那个','一个','一些','还是','或者','但是','不过','因为','所以','如果',
    '的话','手上','手里','目前','已经','机会','问题','事情','怎么','如何','为什么','有没有','什么','哪些',
    '多少','以及','然后','而且','还有','没有','可是','只是','觉得','感觉','想要','打算','准备','开始','继续',
    '去做','看看','想想','考虑','一下','能不能','值不值','的','地','得','了','吗','呢','吧','啊'];
  function coreTerms(question){
    var q = queryClean(question);
    /* 数字 + 单位 + 紧跟的名词先整体保护住：「8 万存款」不能被拆成「万存款」 */
    var nums = [];
    q = q.replace(/\d+(?:\.\d+)?\s*(?:万|千|百|亿|块|元|个月|年|天|周|小时|公里|%|岁|人|份|平(?:米)?)?\s*[\u4e00-\u9fa5]{0,4}/g, function(m){
      var k = 'QN' + nums.length;
      nums.push(m.replace(/\s+/g, ''));
      return ' ' + k + ' ';
    });
    QUERY_STOP.slice().sort(function(a, b){ return b.length - a.length; }).forEach(function(w){
      q = q.split(w).join(' ');
    });
    var chunks = q.split(/\s+/).map(function(x){ return x.trim(); })
      .filter(function(x){ return x.length >= 2 && !/^[的了吗呢吧啊呀哦我你他她它]+$/.test(x); });
    var out = [];
    chunks.forEach(function(x){
      var m = x.match(/^QN(\d+)$/);
      if (m) x = nums[parseInt(m[1], 10)] || '';
      if (!x) return;
      if (/^(去做|去|做|是|有|在|和|跟|与|就|都|也|很|太|更|最|但|却|而)$/.test(x)) return;
      if (out.indexOf(x) < 0) out.push(x);
    });
    if (!out.length){
      var fb = queryClean(question).slice(0, 14);
      if (fb) out.push(fb);
    }
    return out.slice(0, 4);
  }

  /* 搜索词计划：核心 / 同向 / 对立面（本地提炼；AI 模式会在 UI 层先请 AI 精简） */
  this.webQueryPlan = function(question, st){
    var terms = coreTerms(question);
    var core = terms.slice(0, 4).join(' ');
    if (!core) core = queryClean(question).slice(0, 16);
    var risk = '';
    ((st && st.accepted) || []).forEach(function(c){
      var lb = c && c.label;
      if (lb && lb !== '其他' && !risk) risk = lb;
    });
    var base = core.slice(0, 22);
    var queries = [
      { id:'core', label:'核心', q:base },
      { id:'pro', label:'同向', q:(base + ' 经验').slice(0, 26) },
      { id:'con', label:'对立面', q:(base + ' ' + (risk ? risk + ' 失败' : '失败 教训')).slice(0, 28) }
    ];
    return {
      source:'local',
      brief:'核心词：' + (terms.length ? terms.slice(0, 4).join('、') : base),
      terms:terms,
      queries:queries.filter(function(x){ return !!x.q; })
    };
  };

  /* 把 AI 返回的搜索计划归一：最多 4 条、每条不超过 28 字、去重；不合格退回本地提炼 */
  this.normPlan = function(raw, question, st){
    var local = this.webQueryPlan(question, st);
    if (!raw || typeof raw !== 'object') return local;
    var labels = ['核心','同向','对立面','风险'];
    var arr = Array.isArray(raw.queries) ? raw.queries : [];
    var qs = [];
    arr.forEach(function(x, i){
      var q = '', lb = '';
      if (typeof x === 'string'){ q = x; }
      else if (x && typeof x === 'object'){ q = x.q || x.query || x.text || ''; lb = x.label || x.kind || ''; }
      q = queryClean(q).slice(0, 28);
      if (q.length < 2) return;
      for (var k = 0; k < qs.length; k++) if (qs[k].q === q) return;
      qs.push({ id:'q' + (i + 1), label:String(lb || labels[i] || '相关').slice(0, 6), q:q });
    });
    if (qs.length < 2) return local;
    return {
      source: raw.source === 'ai' ? 'ai' : local.source,
      brief: String(raw.brief || '').replace(/\s+/g, ' ').slice(0, 48),
      terms: [],
      queries: qs.slice(0, 4)
    };
  };

  this.webQueryOf = function(question, st){
    var p = this.webQueryPlan(question, st);
    return (p.queries && p.queries.length) ? p.queries[0].q : '';
  };

  /* 按提炼好的几组词并行搜公开接口；结果带上「从哪组词搜来」的标签 */
  this.webSearch = function(question, st, plan){
    plan = plan || this.webQueryPlan(question, st);
    if (plan && typeof plan === 'object' && !plan.queries && (plan.q || plan.query)) plan = this.normPlan(plan, question, st);
    var qs = (plan && plan.queries) || [];
    if (!qs.length){
      var fallbackQ = queryClean(question).slice(0, 26);
      if (!fallbackQ) return Promise.resolve({ query:'', queries:[], plan:plan, items:[], ok:false, error:'没有问题可搜' });
      qs = [{ id:'core', label:'核心', q:fallbackQ }];
      plan = { source:'local', brief:'', terms:[], queries:qs };
    }
    var tasks = [];
    qs.forEach(function(qu, qi){
      var enc = encodeURIComponent(qu.q);
      var wik = 'https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=' + enc + '&srlimit=3&format=json&origin=*';
      var ddg = 'https://api.duckduckgo.com/?q=' + enc + '&format=json&no_html=1&skip_disambig=1';
      var hn = 'https://hn.algolia.com/api/v1/search?query=' + enc + '&tags=story&hitsPerPage=2';
      tasks.push(fetchJSON(wik, 9000).then(function(j){ return { kind:'wiki', j:j, qi:qi, enc:enc }; }));
      tasks.push(fetchJSON(ddg, 9000).then(function(j){ return { kind:'ddg', j:j, qi:qi, enc:enc }; }));
      tasks.push(fetchJSON(hn, 9000).then(function(j){ return { kind:'hn', j:j, qi:qi, enc:enc }; }));
    });
    return Promise.all(tasks).then(function(list){
      var out = [], seen = {}, okAny = false;
      function add(it, qu){
        if (!it || !it.title || !it.url) return;
        var key = String(it.title).toLowerCase().replace(/\s+/g, ' ');
        if (seen[key]) return;
        seen[key] = 1;
        out.push({
          title:clip(it.title, 80),
          snippet:clip(it.snippet || '', 150),
          url:it.url,
          source:it.source || '网页',
          via:qu ? qu.label : '',
          viaQ:qu ? qu.q : ''
        });
      }
      list.forEach(function(t){
        if (!t || !t.j) return;
        okAny = true;
        var qu = qs[t.qi] || {};
        if (t.kind === 'wiki'){
          var w = t.j;
          if (w.query && Array.isArray(w.query.search)){
            w.query.search.forEach(function(x){
              add({
                title:stripHtml(x.title), snippet:stripHtml(x.snippet), source:'维基百科',
                url:'https://zh.wikipedia.org/wiki/' + encodeURIComponent(String(x.title || '').replace(/ /g, '_'))
              }, qu);
            });
          }
        } else if (t.kind === 'ddg'){
          var d = t.j;
          if (d.AbstractText){
            add({
              title:d.Heading || qu.q, snippet:d.AbstractText, source:'DuckDuckGo',
              url:d.AbstractURL || ('https://duckduckgo.com/?q=' + t.enc)
            }, qu);
          }
          (d.RelatedTopics || []).forEach(function(x){
            if (!x) return;
            if (x.FirstURL && x.Text){
              var parts = String(x.Text).split(' - ');
              add({ title:parts[0] || x.Text, snippet:parts.slice(1).join(' - ') || x.Text, url:x.FirstURL, source:'DuckDuckGo' }, qu);
            } else if (Array.isArray(x.Topics)){
              x.Topics.slice(0, 1).forEach(function(x2){
                if (x2 && x2.FirstURL && x2.Text){
                  var p2 = String(x2.Text).split(' - ');
                  add({ title:p2[0] || x2.Text, snippet:p2.slice(1).join(' - ') || x2.Text, url:x2.FirstURL, source:'DuckDuckGo' }, qu);
                }
              });
            }
          });
        } else if (t.kind === 'hn'){
          var h = t.j;
          if (Array.isArray(h.hits)){
            h.hits.forEach(function(x){
              if (!x || !x.title) return;
              var snip = stripHtml(x.story_text || x.comment_text || '');
              if (!snip) snip = (x.points ? x.points + ' 个赞' : '') + (x.num_comments != null ? ' · ' + x.num_comments + ' 条讨论' : '');
              add({
                title:x.title, snippet:snip, source:'Hacker News',
                url:x.url || ('https://news.ycombinator.com/item?id=' + x.objectID)
              }, qu);
            });
          }
        }
      });
      return {
        query: qs.map(function(x){ return x.q; }).join(' / '),
        queries: qs,
        plan: plan,
        items: out.slice(0, 9),
        ok: okAny,
        error: okAny ? '' : '联网搜索暂时连不上（网络或接口被拦），可以点下面的链接去浏览器搜。'
      };
    });
  };

  /* ---------- 教训库管理 / 统计 ---------- */
  this.list = function(){
    var data = load(), t = now();
    return data.lessons.slice().sort(function(a, b){
      function rank(l){ return l.status === 'active' ? 0 : (l.status === 'candidate' ? 1 : 2); }
      return rank(a) - rank(b) || (b.conf || 0) - (a.conf || 0) || (b.lastAt || 0) - (a.lastAt || 0);
    }).map(function(l){
      return {
        id: l.id, kind: l.kind, label: (KINDS[l.kind] || KINDS.other).label, domain: l.domain || '',
        rule: l.rule, status: l.status, conf: l.conf || 0, n: l.n || 0,
        evidence: (l.evidence || []).slice(),
        injected: l.injected || 0, obeyed: l.obeyed || 0, violated: l.violated || 0,
        good: l.good || 0, bad: l.bad || 0,
        createdAt: l.createdAt || 0, lastAt: l.lastAt || 0, lastUsed: l.lastUsed || 0,
        stale: t - (l.lastAt || l.createdAt || 0) > TTL
      };
    });
  };
  this.stats = function(){
    var all = this.list();
    function count(st){ return all.filter(function(l){ return l.status === st && !l.stale; }).length; }
    return {
      total: all.length,
      active: count('active'),
      candidate: count('candidate'),
      paused: all.filter(function(l){ return l.status === 'paused'; }).length,
      retired: all.filter(function(l){ return l.status === 'retired'; }).length,
      stale: all.filter(function(l){ return l.stale && (l.status === 'active' || l.status === 'candidate'); }).length
    };
  };
  this.toggle = function(id){
    var data = load(), l = find(data, id);
    if (!l) return '';
    l.status = l.status === 'paused' ? 'active' : 'paused';
    save();
    return l.status;
  };
  this.remove = function(id){
    var data = load();
    data.lessons = data.lessons.filter(function(l){ return l.id !== id; });
    save();
  };
  this.clear = function(){
    mem = empty();
    try { if (ls()) ls().removeItem(KEY); } catch (e) {}
  };
  this.kinds = function(){
    return Object.keys(KINDS).map(function(k){ return { id: k, label: KINDS[k].label, rule: KINDS[k].rule }; });
  };
}

var NLLoop = new NLCounterLoop();
