/* ===== scripts/deep.js ===== */
/* ============================================================
   耐良 · DeepSeek 深挖引擎（纯提示词 / 解析 / 渲染，不碰网络）
   - 慢想：初判 → 三条自我反驳 → 修正（配 reasoning_content 思考过程）
   - 深挖：专家会诊（MoE 加权路由）+ 算草稿 + 假设清单 + 约束翻转
   - 拆理由：逐条审「站得住 / 半站 / 站不住」
   - 排练：对方最可能的三句开场 + 三轮对练 + 教练复盘
   所有文字由 AI 返回，逐字段校验，坏掉就返回 null 由界面提示重试
   ============================================================ */

function Deep(){
  var esc = function(s){
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };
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
  function clampP(v){
    v = num(v);
    if (v === null) return null;
    return Math.max(0, Math.min(100, Math.round(v)));
  }
  function comma(n){
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var s = String(n), neg = s.charAt(0) === '-';
    if (neg) s = s.slice(1);
    s = s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return neg ? '-' + s : s;
  }
  function fmtNum(v){
    if (v === null || v === undefined || !isFinite(v)) return '—';
    var a = Math.abs(v);
    if (a >= 1000) return String(Math.round(v));
    if (a >= 100) return String(Math.round(v * 10) / 10);
    if (a === 0) return '0';
    return String(Math.round(v * 100) / 100);
  }

  /* ---------- 公共：背景简报 ---------- */
  this.brief = function(q, result){
    result = result || {};
    var p = result.prob || {}, paths = result.paths || [];
    var best = paths[p.bestIdx] || paths[0] || {};
    var aiV = (result.__ai && result.__ai.verdict) || {};
    var lines = [];
    lines.push('用户原话：' + q);
    var ana = result.analysis || {};
    var syn = ana.syntax || {};
    if (ana.domainName || syn.label){
      lines.push('问题类型：' + (ana.domainName || '—') + ' · 问法：' + (syn.label || '—') +
        (syn.left && syn.right ? '（' + syn.left + ' vs ' + syn.right + '）' : ''));
    }
    if (syn.hint) lines.push('这类问法该盯的账：' + syn.hint);
    if (paths.length){
      lines.push('四条路：' + paths.map(function(x){ return x.id + '｜' + x.t + '｜' + x.p + '%'; }).join('；'));
      lines.push('当前最可能：' + (best.id || '—') + '（' + (best.p != null ? best.p + '%' : '—') + '）' + (best.t ? ' · ' + best.t : ''));
    }
    if (aiV.headline) lines.push('当前结论一句话：' + aiV.headline);
    if (aiV.note) lines.push('当前结论说明：' + aiV.note);
    if (result.__extra && result.__extra.items && result.__extra.items.length){
      lines.push('用户补充：' + result.__extra.items.join('；'));
    }
    if (result.analysis && result.analysis.emotion && result.analysis.emotion.tone){
      lines.push('情绪基调：' + result.analysis.emotion.tone);
    }
    return lines.join('\n');
  };

  /* ---------- JSON 解析（容错：代码块围栏、尾逗号、被输出上限截断的尾巴） ---------- */
  // 截断抢救：字符串被切到一半就补引号，悬挂的逗号/冒号/半个键去掉，再按括号栈补全
  function salvageJson(raw){
    var inStr = false, esc2 = false, st = [], i, ch;
    for (i = 0; i < raw.length; i++){
      ch = raw.charAt(i);
      if (inStr){
        if (esc2) esc2 = false;
        else if (ch === '\\') esc2 = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') st.push('}');
      else if (ch === '[') st.push(']');
      else if ((ch === '}' || ch === ']') && st.length && st[st.length - 1] === ch) st.pop();
    }
    var tail = raw;
    if (inStr) tail += '"';
    for (var k = 0; k < 8; k++){
      var before = tail;
      tail = tail.replace(/,\s*$/, '');
      tail = tail.replace(/:\s*$/, ':null');
      tail = tail.replace(/,\s*"[^"]*"\s*$/, '');
      if (tail === before) break;
    }
    st = []; inStr = false; esc2 = false;
    for (i = 0; i < tail.length; i++){
      ch = tail.charAt(i);
      if (inStr){
        if (esc2) esc2 = false;
        else if (ch === '\\') esc2 = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') st.push('}');
      else if (ch === '[') st.push(']');
      else if ((ch === '}' || ch === ']') && st.length && st[st.length - 1] === ch) st.pop();
    }
    for (i = st.length - 1; i >= 0; i--) tail += st[i];
    return tail;
  }

  this.parse = function(text){
    var t = String(text || '').replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '');
    var s = t.indexOf('{'), e = t.lastIndexOf('}');
    if (s >= 0 && e > s){
      var body = t.slice(s, e + 1);
      try { return JSON.parse(body); } catch (err1) {}
      try { return JSON.parse(body.replace(/,\s*([}\]])/g, '$1')); } catch (err2) {}
    }
    if (s >= 0){
      var fixed = salvageJson(t.slice(s));
      try { return JSON.parse(fixed); } catch (err3) {}
      try { return JSON.parse(fixed.replace(/,\s*([}\]])/g, '$1')); } catch (err4) {}
    }
    return null;
  };

  /* ============================================================
     1. 慢想
     ============================================================ */
  var SYS_SLOW = [
    '你是「耐良」的慢想引擎。用户已经在页面上拿到一份决策初判，现在请你在 DeepSeek 深度思考模式下，把这个初判当作别人的判断来挑刺：先亮出初判，再列出三条最强的反驳并逐条回应，最后给出修正后的判断。',
    '只输出一个 JSON 对象，不要 markdown 代码块，不要任何解释，不要 JSON 之外的字符：',
    '{',
    '"first":{"best":"B","p":44,"why":"一句话初判理由，≤28字"},',
    '"rebuttals":[{"claim":"最强的一条反驳，≤36字","response":"你顶回去还是认了，≤46字","holds":"成立|部分成立|不成立"},{"claim":"…","response":"…","holds":"…"},{"claim":"…","response":"…","holds":"…"}],',
    '"final":{"best":"B","p":52,"why":"一句话说明最后为什么改或没改，≤28字"},',
    '"shift":"修正后更该干|修正后更不该干|基本没变",',
    '"note":"一句提醒：这个修正最怕什么，≤36字"',
    '}',
    '硬性要求：',
    '1. rebuttals 正好 3 条，必须真的能戳到这次判断的痛处，三条角度不同（钱、人、时间/信息），不许是「信息不足」「要谨慎」这类放之四海皆准的废话。',
    '2. holds 只能是 成立、部分成立、不成立 三者之一：成立=反驳戳中了、你认；部分成立=只对一半；不成立=你顶回去了。',
    '3. first.best 与 final.best 都必须是四条路之一（A~D）；p 是 0~100 的整数。若 final 与 first 不同，why 必须说清为什么换了。',
    '4. first 可以等于或接近页面上的当前判断，也可以按你读到的原话修正；final 是反省后的值。数字要有区分度，别四处敷衍。',
    '5. 简体中文，口语、具体，落到用户原话里的钱、时间、人、事；不要「一定」「必然」「注定」「百分百」。',
    '6. 思考要克制：把三条反驳想清楚就停（约 400 字内），立刻开始写完整 JSON；输出额度优先留给 JSON，宁可分析短一点，也不要写到一半被截断。'
  ].join('\n');

  this.slowPrompt = function(q, result){
    return {
      system: SYS_SLOW,
      user: this.brief(q, result) + '\n\n请严格按结构输出慢想 JSON（first.best 与 final.best 用四条路编号 A~D）。思考从简（约 400 字内），先把 JSON 完整写完再结束。'
    };
  };

  this.cleanSlow = function(obj, result){
    if (!obj || typeof obj !== 'object') return null;
    var paths = (result && result.paths) || [], ids = paths.map(function(p){ return p.id; });
    function pick(v){
      v = String(v || '').trim().toUpperCase();
      return ids.indexOf(v) >= 0 ? v : null;
    }
    var f = obj.first || {}, fn = obj.final || {};
    var first = { best: pick(f.best), p: clampP(f.p), why: clean(f.why, 60) };
    var fin = { best: pick(fn.best), p: clampP(fn.p), why: clean(fn.why, 60) };
    if (!first.best || first.p === null || !fin.best || fin.p === null) return null;
    var rb = [];
    if (Array.isArray(obj.rebuttals)){
      obj.rebuttals.slice(0, 3).forEach(function(x){
        if (!x) return;
        var claim = clean(x.claim, 70), resp = clean(x.response, 90);
        var holds = clean(x.holds, 4);
        if (holds !== '成立' && holds !== '部分成立' && holds !== '不成立') holds = '部分成立';
        if (claim) rb.push({ claim: claim, response: resp, holds: holds });
      });
    }
    if (rb.length < 3) return null;
    var shift = clean(obj.shift, 12);
    if (shift !== '修正后更该干' && shift !== '修正后更不该干' && shift !== '基本没变'){
      shift = fin.p > first.p + 3 ? '修正后更该干' : (fin.p < first.p - 3 ? '修正后更不该干' : '基本没变');
    }
    return {
      first: first, final: fin, rebuttals: rb, shift: shift,
      note: clean(obj.note, 60)
    };
  };

  this.slowHTML = function(st, result){
    st = st || { state:'idle' };
    var h = '<div class="deep-card deep-card--slow" id="deepSlow">';
    h += '<div class="deep-card__head"><span class="deep-tag deep-tag--ds">DeepSeek 慢想</span>' +
         '<span class="deep-card__sub">先给初判，再自己拆台，最后修正</span></div>';
    if (st.state === 'run'){
      h += '<div class="thinklog thinklog--live">' +
           '<div class="thinklog__sum"><span class="thinklog__dot" aria-hidden="true"></span>正在深度思考… 已想 <span class="thinklog__count">' + (st.reason ? st.reason.length : 0) + '</span> 字</div>' +
           '<pre class="thinklog__body">' + esc(st.reason || '') + '</pre></div>' +
           '<div class="deep-wait">正在用力反驳自己的初判…</div>';
    } else if (st.state === 'done' && st.data){
      var d = st.data;
      var up = d.final.p - d.first.p;
      var firstT = pathTitle(result, d.first.best), finT = pathTitle(result, d.final.best);
      if (st.reason){
        h += '<details class="thinklog"><summary>看它的思考过程（' + st.reason.length + ' 字）</summary>' +
             '<pre class="thinklog__body">' + esc(st.reason) + '</pre></details>';
      }
      h += '<div class="slow">' +
        '<div class="slow__card"><div class="slow__k">初判</div>' +
        '<div class="slow__p"><b>' + esc(d.first.best) + '</b> ' + d.first.p + '<small>%</small></div>' +
        (firstT ? '<div class="slow__t">' + esc(firstT) + '</div>' : '') +
        '<div class="slow__why">' + esc(d.first.why) + '</div></div>' +
        '<div class="slow__arrow" aria-hidden="true">→</div>' +
        '<div class="slow__card slow__card--final"><div class="slow__k">慢想之后</div>' +
        '<div class="slow__p"><b>' + esc(d.final.best) + '</b> ' + d.final.p + '<small>%</small></div>' +
        (finT ? '<div class="slow__t">' + esc(finT) + '</div>' : '') +
        '<div class="slow__why">' + esc(d.final.why) + '</div></div>' +
        '</div>';
      h += '<div class="slow__shift">' + esc(d.shift) +
           '<span>' + (up > 0 ? '+' : '') + up + ' 点' +
           (d.final.best !== d.first.best ? ' · 换了路' : '') + '</span></div>';
      h += '<ol class="slow__rebut">';
      d.rebuttals.forEach(function(r){
        var cls = r.holds === '成立' ? 'ok' : (r.holds === '不成立' ? 'bad' : 'mid');
        h += '<li class="slow__item">' +
             '<div class="slow__claim"><span class="slow__holds slow__holds--' + cls + '">' + esc(r.holds) + '</span>' + esc(r.claim) + '</div>' +
             '<div class="slow__resp">' + esc(r.response) + '</div></li>';
      });
      h += '</ol>';
      if (d.note) h += '<p class="deep-note">' + esc(d.note) + '</p>';
      h += '<div class="deep-card__foot"><button type="button" class="btn btn--ghost btn--sm" data-action="deepSlow">再想一遍</button></div>';
    } else if (st.state === 'error'){
      var slines = (st.err && st.err.lines && st.err.lines.length) ? st.err.lines : ['再试一次。'];
      h += '<div class="deep-err">' + esc((st.err && st.err.title) || '慢想没成功') +
           slines.map(function(l){ return '<br><span>' + esc(l) + '</span>'; }).join('') + '</div>';
      if (st.reason){
        h += '<details class="thinklog"><summary>看它已经想到哪（' + st.reason.length + ' 字）</summary>' +
             '<pre class="thinklog__body">' + esc(st.reason) + '</pre></details>';
      }
      h += '<div class="deep-card__foot"><button type="button" class="btn btn--ghost btn--sm" data-action="deepSlow">重试</button>' +
           (st.err && st.err.alt ? '<button type="button" class="btn btn--ghost btn--sm" data-action="deepSlowLow">用「高」思考重试</button>' : '') +
           '</div>';
    } else {
      h += '<p class="deep-lead">让 DeepSeek 先亮出初判，再列出三条最强反驳，最后给修正后的概率——看它会不会推翻自己。</p>' +
           '<button type="button" class="btn btn--primary btn--sm" data-action="deepSlow">再深想一层</button>';
    }
    h += '</div>';
    return h;
  };

  function pathTitle(result, id){
    var ps = (result && result.paths) || [];
    for (var i = 0; i < ps.length; i++) if (ps[i].id === id) return ps[i].t || '';
    return '';
  }

  /* ============================================================
     2. 深挖：专家会诊 / 算草稿 / 假设清单 / 约束翻转
     ============================================================ */
  var SYS_DIG = [
    '你是「耐良」的深挖引擎。用户已经拿到一份决策结论，现在请你一次交出四样东西：专家会诊（带权重的路由）、算草稿、假设清单、约束翻转。',
    '只输出一个 JSON 对象，不要 markdown 代码块，不要任何解释，不要 JSON 之外的字符：',
    '{',
    '"experts":[',
    '  {"name":"摆摊老手","role":"一句话身份，≤12字","pick":"B","p":58,"weight":0.35,"gist":"≤22字判断","why":"≤44字理由"},',
    '  {"name":"算账的会计","role":"…","pick":"B","p":52,"weight":0.25,"gist":"…","why":"…"},',
    '  {"name":"你家里人","role":"…","pick":"A","p":30,"weight":0.25,"gist":"…","why":"…"},',
    '  {"name":"两年后的你","role":"…","pick":"B","p":70,"weight":0.15,"gist":"…","why":"…"}',
    '],',
    '"math":{"title":"这笔账的名字，≤12字","inputs":[',
    '  {"key":"daily","label":"日流水","value":800,"unit":"元","src":"你补充|假设|经验","hint":"这个数哪来的，≤18字"}',
    '],"steps":[',
    '  {"key":"rev","label":"月流水","expr":"daily * 30","unit":"元"},',
    '  {"key":"profit","label":"月利润","expr":"rev * 0.55 - rent","unit":"元"}',
    '],"focus":"profit","note":"≤36字：这页草稿说明了什么"},',
    '"assumptions":[',
    '  {"text":"前提，≤26字","ifWrong":"这条错了结论会怎样，≤28字","check":"怎么验证，≤18字","impact":"high|mid|low"}',
    '],',
    '"constraints":[',
    '  {"id":"tomorrow","label":"如果明天必须决定","pick":"B","line":"≤24字为什么"},',
    '  {"id":"money","label":"如果钱不是问题","pick":"B","line":"…"},',
    '  {"id":"single","label":"如果只能选一条且不能反悔","pick":"B","line":"…"}',
    ']',
    '}',
    '硬性要求：',
    '1. experts 正好 4 位，视角必须明显不同：一位懂行的实操者、一位管账的、一位受这事影响的人（结合用户提到的家人/伴侣/合伙人等）、一位多年后的用户自己；name 用具体身份（如「摆摊老手」「你老婆」「两年后的你」）；weight 保留两位小数且四个相加等于 1；pick 必须是四条路之一；p 是 0~100 整数，指这位专家认为「当前最可能的那条路」最终能走通的概率，不是他自己推荐那条的概率；gist 和 why 都要落到用户这件事的具体信息上。',
    '2. math 是给普通人看的草稿：inputs 2~4 个（key 只能小写字母，如 daily、rent、price），steps 1~4 个（按顺序算，key 只能小写字母且不能和 inputs 重名）；expr 只能出现前面定义过的 key、数字、+ - * / ( )，不能有中文、等号、单位或函数；每条 step 的 label 用大白话（月流水、月利润、回本天数…），unit 写单位；focus 必须是某个 step 的 key；inputs 的 src 只能是「你补充」「假设」「经验」三者之一。若问题不涉及钱（如感情、去留），也要凑一个能算的粗账（例如「每月攒下的钱 × 多久 = 换城市的底气」或「情绪消耗 分/周」），把 unit 写清。',
    '3. assumptions 正好 4 条，impact 只能是 high、mid、low；必须是真的「错了结论就变」的前提下，不是注意事项。',
    '4. constraints 正好 3 条，id 固定为 tomorrow、money、single，pick 是 A~D，label 用上面给的原话；line 要说清在这种极端约束下为什么选它。',
    '5. 简体中文，口语、具体，像一个懂行的朋友把算盘摊在桌上；不用「一定」「必然」「注定」「百分百」。',
    '6. 思考要克制：一次要写四样东西，想清楚主线就停（约 400 字内），立刻开始写完整 JSON；宁可每项少写几个字，也要把 JSON 写完，避免被输出上限截断。'
  ].join('\n');

  this.digPrompt = function(q, result){
    var paths = (result && result.paths) || [];
    var ids = paths.map(function(p){ return p.id; }).join('/');
    var best = paths[(result && result.prob && result.prob.bestIdx) || 0] || {};
    return {
      system: SYS_DIG,
      user: this.brief(q, result) + '\n\n（四条路编号固定为 ' + ids + '；当前最可能路径 id：' + (best.id || 'A') + '。请一次输出深挖 JSON；思考从简，先保证完整 JSON。）'
    };
  };

  function cleanKey(k){
    k = String(k == null ? '' : k).trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (/^[0-9]/.test(k)) k = 'v' + k;
    return k.slice(0, 16);
  }
  function cleanExpr(e){
    e = String(e == null ? '' : e).trim();
    if (!e || e.length > 120) return '';
    if (!/^[a-zA-Z0-9_.\s+\-*/()]+$/.test(e)) return '';
    return e;
  }

  this.cleanDig = function(obj, result){
    if (!obj || typeof obj !== 'object') return null;
    var paths = (result && result.paths) || [], ids = paths.map(function(p){ return p.id; });
    var out = { experts:null, math:null, assumes:null, constraints:null };

    /* 专家会诊 */
    if (Array.isArray(obj.experts) && obj.experts.length >= 3){
      var ex = [];
      obj.experts.slice(0, 4).forEach(function(x){
        if (!x) return;
        var name = clean(x.name, 14), pick = String(x.pick || '').trim().toUpperCase();
        var p = clampP(x.p), w = num(x.weight);
        if (!name || ids.indexOf(pick) < 0 || p === null) return;
        if (w === null || w <= 0) w = 1;
        ex.push({ name:name, role: clean(x.role, 22), pick:pick, p:p, weight:w, gist: clean(x.gist, 40), why: clean(x.why, 70) });
      });
      if (ex.length >= 3){
        var sum = ex.reduce(function(t, e){ return t + e.weight; }, 0);
        var wsum = 0;
        ex.forEach(function(e){ e.weight = Math.round(e.weight / sum * 100) / 100; wsum += e.weight; });
        var diff = Math.round((1 - wsum) * 100) / 100;
        if (diff){ ex[0].weight = Math.round((ex[0].weight + diff) * 100) / 100; }
        out.experts = ex;
      }
    }

    /* 算草稿 */
    if (obj.math && typeof obj.math === 'object'){
      var inputs = [], used = {};
      if (Array.isArray(obj.math.inputs)){
        obj.math.inputs.slice(0, 4).forEach(function(x){
          if (!x) return;
          var key = cleanKey(x.key), val = num(x.value);
          if (!key || used[key] || val === null) return;
          used[key] = true;
          inputs.push({
            key:key, label: clean(x.label, 16) || key, value: val,
            unit: clean(x.unit, 6), src: clean(x.src, 6), hint: clean(x.hint, 30)
          });
        });
      }
      var steps = [];
      if (Array.isArray(obj.math.steps)){
        obj.math.steps.slice(0, 4).forEach(function(s, idx){
          if (!s) return;
          var sk = cleanKey(s.key), expr = cleanExpr(s.expr);
          if (!sk || !expr || used[sk]) return;
          used[sk] = true;
          steps.push({ key:sk, label: clean(s.label, 16) || ('第 ' + (idx + 1) + ' 步'), expr: expr, unit: clean(s.unit, 6) });
        });
      }
      var focus = cleanKey(obj.math.focus);
      if (inputs.length >= 1 && steps.length >= 1){
        if (!focus || !used[focus] || inputs.some(function(i){ return i.key === focus; })) focus = steps[steps.length - 1].key;
        out.math = { title: clean(obj.math.title, 24), inputs: inputs, steps: steps, focus: focus, note: clean(obj.math.note, 70) };
      }
    }

    /* 假设清单 */
    if (Array.isArray(obj.assumptions)){
      var as = [];
      obj.assumptions.slice(0, 5).forEach(function(x){
        if (!x) return;
        var text = clean(x.text, 44);
        if (!text) return;
        var im = clean(x.impact, 6).toLowerCase();
        if (im !== 'high' && im !== 'low') im = 'mid';
        as.push({ text:text, ifWrong: clean(x.ifWrong, 50), check: clean(x.check, 30), impact: im });
      });
      if (as.length >= 2) out.assumes = as;
    }

    /* 约束翻转 */
    if (Array.isArray(obj.constraints)){
      var order = ['tomorrow', 'money', 'single'], map = {};
      obj.constraints.forEach(function(c, i){
        if (!c) return;
        var id = String(c.id || '').trim();
        if (order.indexOf(id) < 0) id = order[i] || '';
        var pick = String(c.pick || '').trim().toUpperCase();
        if (!id || ids.indexOf(pick) < 0 || map[id]) return;
        map[id] = { id:id, label: clean(c.label, 20), pick: pick, line: clean(c.line, 60) };
      });
      if (map.tomorrow && map.money && map.single){
        var defaults = { tomorrow:'如果明天必须决定', money:'如果钱不是问题', single:'如果只能选一条且不能反悔' };
        out.constraints = order.map(function(id){
          var c = map[id];
          return { id:id, label: c.label || defaults[id], pick: c.pick, t: pathTitle(result, c.pick), line: c.line };
        });
      }
    }

    if (!out.experts && !out.math && !out.assumes && !out.constraints) return null;
    return out;
  };

  /* ---------- 算草稿：安全的四则运算求值（不用 eval） ---------- */
  function tokenize(expr){
    var t = [], i = 0, s = String(expr || '');
    while (i < s.length){
      var ch = s.charAt(i);
      if (/\s/.test(ch)){ i++; continue; }
      if (/[0-9.]/.test(ch)){
        var j = i;
        while (j < s.length && /[0-9.]/.test(s.charAt(j))) j++;
        var n = Number(s.slice(i, j));
        if (!isFinite(n)) return null;
        t.push({ t:'num', v:n }); i = j; continue;
      }
      if (/[a-zA-Z_]/.test(ch)){
        var k = i;
        while (k < s.length && /[a-zA-Z0-9_]/.test(s.charAt(k))) k++;
        t.push({ t:'var', v: s.slice(i, k).toLowerCase() }); i = k; continue;
      }
      if ('+-*/()'.indexOf(ch) >= 0){ t.push({ t:'op', v:ch }); i++; continue; }
      return null;
    }
    return t;
  }

  this.evalExpr = function(expr, env){
    var toks = tokenize(expr);
    if (!toks || !toks.length) return null;
    var pos = 0;
    function peek(){ return toks[pos]; }
    function addP(){
      var v = mulP(); if (v === null) return null;
      while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')){
        var op = toks[pos++].v, r = mulP(); if (r === null) return null;
        v = op === '+' ? v + r : v - r;
      }
      return v;
    }
    function mulP(){
      var v = unaryP(); if (v === null) return null;
      while (peek() && peek().t === 'op' && (peek().v === '*' || peek().v === '/')){
        var op = toks[pos++].v, r = unaryP(); if (r === null) return null;
        if (op === '/'){ if (r === 0) return null; v = v / r; } else v = v * r;
      }
      return v;
    }
    function unaryP(){
      var tk = peek();
      if (tk && tk.t === 'op' && (tk.v === '+' || tk.v === '-')){
        pos++; var u = unaryP(); if (u === null) return null;
        return tk.v === '-' ? -u : u;
      }
      return atomP();
    }
    function atomP(){
      var tk = peek();
      if (!tk) return null;
      if (tk.t === 'num'){ pos++; return tk.v; }
      if (tk.t === 'var'){
        pos++;
        if (Object.prototype.hasOwnProperty.call(env, tk.v)){
          var val = env[tk.v];
          return (typeof val === 'number' && isFinite(val)) ? val : null;
        }
        return null;
      }
      if (tk.t === 'op' && tk.v === '('){
        pos++; var v = addP(); if (v === null) return null;
        var close = peek();
        if (!close || close.t !== 'op' || close.v !== ')') return null;
        pos++; return v;
      }
      return null;
    }
    var out = addP();
    if (out === null || pos !== toks.length || !isFinite(out)) return null;
    return out;
  };

  this.mathResult = function(math, vals){
    var env = {};
    (math.inputs || []).forEach(function(inp){
      var raw = (vals && vals[inp.key] !== undefined && vals[inp.key] !== '') ? Number(vals[inp.key]) : inp.value;
      env[inp.key] = isFinite(raw) ? raw : 0;
    });
    var steps = [];
    (math.steps || []).forEach(function(s){
      var v = this.evalExpr(s.expr, env);
      var ok = v !== null;
      if (ok) env[s.key] = v; else env[s.key] = null;
      steps.push({ key:s.key, label:s.label, expr:s.expr, unit:s.unit, ok: ok, value: ok ? v : null });
    }, this);
    var focusStep = null;
    for (var i = 0; i < steps.length; i++) if (steps[i].key === math.focus) focusStep = steps[i];
    if (!focusStep) focusStep = steps[steps.length - 1] || null;
    return { env: env, steps: steps, focusStep: focusStep };
  };

  this.mathOutHTML = function(math, vals){
    var r = this.mathResult(math, vals);
    var h = '';
    r.steps.forEach(function(s){
      h += '<div class="paper__step' + (s.key === math.focus ? ' is-focus' : '') + (s.ok ? '' : ' is-bad') + '">' +
           '<span class="paper__slabel">' + esc(s.label) + '</span>' +
           '<span class="paper__expr">' + esc(s.expr) + '</span>' +
           '<b class="paper__val">' + (s.ok ? comma(fmtNum(s.value)) : '—') + '</b>' +
           '<span class="paper__unit">' + esc(s.unit || '') + '</span></div>';
    });
    if (r.focusStep){
      var f = r.focusStep;
      h += '<div class="paper__final"><span class="paper__final-k">' + esc(f.label) + '</span>' +
           '<b class="paper__final-v">' + (f.ok ? comma(fmtNum(f.value)) : '—') + '</b>' +
           '<span class="paper__unit">' + esc(f.unit || '') + '</span></div>';
    }
    return h;
  };

  this.expertsHTML = function(experts, result){
    var bestId = '', bestP = null, ps = (result && result.paths) || [];
    if (result && result.prob){ var b = ps[result.prob.bestIdx]; if (b){ bestId = b.id; bestP = b.p; } }
    var route = 0, picks = {};
    experts.forEach(function(e){ route += e.weight * e.p; picks[e.pick] = (picks[e.pick] || 0) + 1; });
    var h = '<div class="deep-sub deep-sub--moe"><div class="deep-sub__title">专家会诊 · 带权重的路由（MoE）</div>';
    h += '<div class="moe__list">';
    experts.forEach(function(e){
      var t = pathTitle(result, e.pick);
      h += '<div class="moe__row">' +
           '<div class="moe__who"><b>' + esc(e.name) + '</b>' + (e.role ? '<small>' + esc(e.role) + '</small>' : '') + '</div>' +
           '<div class="moe__w"><span class="moe__wbar"><i style="width:' + Math.round(e.weight * 100) + '%"></i></span><small>权重 ' + e.weight.toFixed(2) + '</small></div>' +
           '<div class="moe__vote">押 <b>' + esc(e.pick) + '</b>' + (t ? ' ' + esc(t) : '') + ' · ' + e.p + '%</div>' +
           '<div class="moe__gist">' + esc(e.gist) + (e.why ? '<small>' + esc(e.why) + '</small>' : '') + '</div>' +
           '</div>';
    });
    h += '</div>';
    h += '<div class="moe__route">' +
         experts.map(function(e){ return e.weight.toFixed(2) + '×' + e.p; }).join(' + ') +
         ' = <b>' + Math.round(route) + '%</b></div>';
    h += '<div class="moe__route-sub">路由后：对「' + esc(bestId || '最可能那条路') + '」的加权把握 ' + Math.round(route) + '%' +
         (bestP != null ? '，主结论 ' + bestP + '%（差 ' + (Math.round(route) - bestP > 0 ? '+' : '') + (Math.round(route) - bestP) + ' 点）' : '') +
         ' · 投票 ' + Object.keys(picks).sort().map(function(k){ return k + '×' + picks[k]; }).join(' / ') + '</div>';
    h += '</div>';
    return h;
  };

  this.mathHTML = function(math, vals){
    var h = '<div class="deep-sub deep-sub--math"><div class="deep-sub__title">算草稿 · ' + esc(math.title || '这笔账') + '</div>';
    h += '<div class="paper">';
    h += '<div class="paper__inputs">';
    math.inputs.forEach(function(inp){
      var v = (vals && vals[inp.key] !== undefined && vals[inp.key] !== '') ? vals[inp.key] : inp.value;
      var srcCls = inp.src === '你补充' ? 'you' : (inp.src === '经验' ? 'exp' : 'guess');
      h += '<label class="paper__row">' +
           '<span class="paper__label">' + esc(inp.label) + '</span>' +
           '<input class="input paper__in math-in" type="number" inputmode="decimal" step="any" data-key="' + esc(inp.key) + '" value="' + esc(v) + '" aria-label="' + esc(inp.label) + '">' +
           '<span class="paper__unit">' + esc(inp.unit || '') + '</span>' +
           '<span class="paper__src paper__src--' + srcCls + '">' + esc(inp.src || '假设') + '</span>' +
           (inp.hint ? '<span class="paper__hint">' + esc(inp.hint) + '</span>' : '') +
           '</label>';
    });
    h += '</div>';
    h += '<div class="paper__out" id="mathOut">' + this.mathOutHTML(math, vals) + '</div>';
    h += '</div>';
    if (math.note) h += '<p class="deep-note">' + esc(math.note) + '</p>';
    h += '</div>';
    return h;
  };

  this.assumeHTML = function(assumes, checked){
    checked = checked || {};
    var h = '<div class="deep-sub deep-sub--assume"><div class="deep-sub__title">假设清单 · 结论靠这几条撑着</div><div class="assume">';
    var done = 0;
    assumes.forEach(function(a, i){
      var on = !!checked[i];
      if (on) done++;
      var imp = a.impact === 'high' ? '关键' : (a.impact === 'low' ? '次要' : '重要');
      h += '<div class="assume__row' + (on ? ' is-checked' : '') + '">' +
           '<button type="button" class="assume__cb" role="checkbox" aria-checked="' + (on ? 'true' : 'false') + '" data-action="assumeCheck" data-i="' + i + '">' + (on ? '✓' : '') + '</button>' +
           '<div class="assume__tx"><b>' + esc(a.text) + '</b>' +
           '<small>错了会怎样：' + esc(a.ifWrong || '—') + '</small>' +
           '<small class="assume__check">怎么验证：' + esc(a.check || '—') + '</small></div>' +
           '<span class="assume__imp assume__imp--' + esc(a.impact) + '">' + imp + '</span>' +
           '</div>';
    });
    h += '</div><div class="assume__foot">已确认 <b>' + done + ' / ' + assumes.length + '</b> 条前提' +
         (done === assumes.length ? ' · 前提都核过了，这个结论才算站得住' : ' · 没打勾的，先去验证一条再决定') + '</div>';
    h += '</div>';
    return h;
  };

  this.constraintsHTML = function(cons){
    var h = '<div class="deep-sub deep-sub--cons"><div class="deep-sub__title">约束翻转 · 换三种极端再看</div><div class="flip">';
    cons.forEach(function(c){
      h += '<div class="flip__card">' +
           '<div class="flip__k">' + esc(c.label) + '</div>' +
           '<div class="flip__pick">选 <b>' + esc(c.pick) + '</b>' + (c.t ? '<small>' + esc(c.t) + '</small>' : '') + '</div>' +
           '<div class="flip__line">' + esc(c.line) + '</div></div>';
    });
    h += '</div></div>';
    return h;
  };

  this.digHTML = function(st, assumed, result){
    st = st || { state:'idle' };
    var h = '<div class="deep-card deep-card--dig" id="deepDig">';
    h += '<div class="deep-card__head"><span class="deep-tag deep-tag--ds">DeepSeek 深挖</span>' +
         '<span class="deep-card__sub">专家会诊 · 算草稿 · 假设清单 · 约束翻转</span></div>';
    if (st.state === 'run'){
      h += '<div class="deep-wait">正在会诊、列假设、算草稿…</div>' +
           '<div class="skel"><span></span><span></span><span></span></div>';
    } else if (st.state === 'error'){
      var dlines = (st.err && st.err.lines && st.err.lines.length) ? st.err.lines : ['再试一次。'];
      h += '<div class="deep-err">' + esc((st.err && st.err.title) || '深挖没成功') +
           dlines.map(function(l){ return '<br><span>' + esc(l) + '</span>'; }).join('') + '</div>' +
           '<div class="deep-card__foot"><button type="button" class="btn btn--ghost btn--sm" data-action="deepDig">重试</button>' +
           (st.err && st.err.alt ? '<button type="button" class="btn btn--ghost btn--sm" data-action="deepDigLow">用「高」思考重试</button>' : '') +
           '</div>';
    } else if (st.state === 'done' && st.data){
      var d = st.data;
      if (d.experts) h += this.expertsHTML(d.experts, result);
      if (d.math) h += this.mathHTML(d.math, st.vals || {});
      if (d.assumes) h += this.assumeHTML(d.assumes, assumed || {});
      if (d.constraints) h += this.constraintsHTML(d.constraints);
      h += '<div class="deep-card__foot"><button type="button" class="btn btn--ghost btn--sm" data-action="deepDig">重新深挖</button></div>';
    } else {
      h += '<p class="deep-lead">一次生成四样：四个专家带权重投票、把账摊开算、结论靠哪几条前提撑着、换三种极端约束再看。数字可以当场改。</p>' +
           '<button type="button" class="btn btn--primary btn--sm" data-action="deepDig">开始深挖</button>';
    }
    h += '</div>';
    return h;
  };

  /* ============================================================
     3. 拆理由
     ============================================================ */
  var SYS_REASON = [
    '你是「耐良」的「拆理由」审稿人。用户把自己的理由原话写给你，你要逐条审：哪条站得住、哪条只对一半、哪条站不住。不客气，也不刻薄。',
    '只输出一个 JSON 对象，不要 markdown 代码块，不要解释：',
    '{',
    '"items":[{"text":"复述这条理由，≤24字","verdict":"站得住|半站|站不住","why":"为什么，≤36字"}],',
    '"strongest":"最靠得住的一条，≤28字","weakest":"最像自我安慰的一条，≤28字",',
    '"summary":"一句总评，≤36字"',
    '}',
    '硬性要求：',
    '1. items 按用户写的条数来（2~5 条），不漏也不编；verdict 只能是「站得住」「半站」「站不住」三者之一。',
    '2. 判断要有依据：站得住的要说它硬在哪，站不住的要说破它软在哪（是事实缺失、是把愿望当证据，还是把别人的看法当理由），不要空喊。',
    '3. 口语、具体、克制，不用「一定」「必然」；简体中文。'
  ].join('\n');

  this.reasonPrompt = function(q, result, text){
    return {
      system: SYS_REASON,
      user: this.brief(q, result) + '\n我的理由：' + String(text || '') + '\n\n请严格输出拆理由 JSON。'
    };
  };

  this.cleanReason = function(obj){
    if (!obj || typeof obj !== 'object') return null;
    var items = [];
    if (Array.isArray(obj.items)){
      obj.items.slice(0, 5).forEach(function(x){
        if (!x) return;
        var text = clean(x.text, 46), why = clean(x.why, 60);
        var v = clean(x.verdict, 4);
        if (v !== '站得住' && v !== '站不住' && v !== '半站') v = '半站';
        if (text) items.push({ text:text, verdict:v, why:why });
      });
    }
    if (!items.length) return null;
    return {
      items: items,
      strongest: clean(obj.strongest, 44),
      weakest: clean(obj.weakest, 44),
      summary: clean(obj.summary, 50)
    };
  };

  this.reasonHTML = function(st){
    st = st || {};
    var h = '<div class="reason">';
    h += '<div class="reason__head"><span class="deep-tag deep-tag--ds">拆我的理由</span>' +
         '<button type="button" class="btn btn--ghost btn--sm" data-action="reasonClose">收起</button></div>';
    h += '<p class="deep-lead">把心里那几条理由原话写进去，让 AI 逐条标：站得住 / 半站 / 站不住。</p>';
    h += '<textarea class="textarea reason__input" id="reasonInput" rows="2" maxlength="400" placeholder="比如：我想干，因为不想再看老板脸色；手上有 8 万；朋友说能帮我介绍客户">' + esc(st.text || '') + '</textarea>';
    h += '<div class="reason__row"><button type="button" class="btn btn--primary btn--sm" data-action="reasonRun">' + (st.state === 'run' ? '正在审…' : '审一审') + '</button></div>';
    h += '<div class="reason__out" id="reasonOut">';
    if (st.state === 'run'){
      h += '<div class="deep-wait">正在逐条拆…</div>';
    } else if (st.state === 'error'){
      h += '<div class="deep-err">' + esc((st.err && st.err.title) || '没审出来') + '<br><span>' +
           esc((st.err && st.err.lines && st.err.lines[0]) || '再试一次。') + '</span></div>';
    } else if (st.state === 'done' && st.data){
      var d = st.data;
      h += '<div class="reason__list">';
      d.items.forEach(function(it){
        var cls = it.verdict === '站得住' ? 'ok' : (it.verdict === '站不住' ? 'bad' : 'mid');
        h += '<div class="reason__item">' +
             '<span class="reason__v reason__v--' + cls + '">' + esc(it.verdict) + '</span>' +
             '<span class="reason__t">' + esc(it.text) + '</span>' +
             '<span class="reason__why">' + esc(it.why) + '</span></div>';
      });
      h += '</div>';
      if (d.strongest) h += '<div class="reason__sum"><b>最靠得住：</b>' + esc(d.strongest) + '</div>';
      if (d.weakest) h += '<div class="reason__sum reason__sum--weak"><b>最像自我安慰：</b>' + esc(d.weakest) + '</div>';
      if (d.summary) h += '<p class="deep-note">' + esc(d.summary) + '</p>';
    }
    h += '</div></div>';
    return h;
  };

  /* ============================================================
     4. 排练（怎么谈）
     ============================================================ */
  this.roleGuess = function(q){
    var m = String(q || '').match(/(老婆子|老婆|老公|媳妇|丈夫|妻子|伴侣|男朋友|女朋友|对象|爸妈|父母|妈|爸|家里人|家人|房东|老板|领导|合伙人|表哥|表姐|闺蜜|同事|朋友)/);
    return m ? m[1] : '';
  };

  this.drillOpenersPrompt = function(q, result){
    var who = this.roleGuess(q);
    return {
      system: [
        '你是「耐良」的排练教练。用户要去跟一个具体的人开口谈一个决定，你先帮 TA 把对方最可能先甩出来的话摆出来。',
        '只输出一个 JSON 对象，不要 markdown 代码块，不要解释：',
        '{"role":"对方是谁（如：你老婆 / 房东 / 合伙人，≤8字）","openers":["对方最可能先说的第一句","第二句","第三句"],"tip":"一句提醒：开口前先想好什么，≤30字"}',
        '硬性：openers 正好 3 句，每句 ≤28 字，口语、带点情绪或质疑，要具体到用户这件事，不要客套；三句角度不同（钱/风险/情绪），全部从对方立场说，不要替用户说话。'
      ].join('\n'),
      user: this.brief(q, result) + (who ? '\n（从内容看，对方可能是：' + who + '，请据此确定 role）' : '') + '\n\n请输出排练开场 JSON。'
    };
  };

  this.drillRoleSystem = function(role, q){
    return [
      '你在「耐良」的排练里扮演对方：' + (role || '对方') + '。',
      '用户正在跟你谈这件事：' + q,
      '你要像真实的人那样回应：先顶回去或追问最扎心的一点，最多两句、口语、不超过 50 字；',
      '不要给建议，不要跳出角色，不要写旁白，不要加引号；可以有情绪，但别骂人。',
      '只输出对方说的那句话。'
    ].join('\n');
  };

  this.drillReviewPrompt = function(){
    return [
      '你是「耐良」的排练教练。刚才用户和对方（角色扮演）完成了一场谈话，现在请你跳出角色做复盘。',
      '只输出一个 JSON 对象，不要 markdown 代码块，不要解释：',
      '{"best":"用户哪一句回应得最稳（概括或引用原话），≤30字","risk":"哪一句最容易被对方抓住，≤36字","opener":"最推荐用户开口的第一句，≤36字","score":0到100的整数,"summary":"一句总评，≤36字"}',
      '硬性：score 是 0~100 的整数；best/risk/opener/summary 必须落到刚才对话的具体内容，不要套话；不刻薄也不灌鸡汤；简体中文。'
    ].join('\n');
  };

  this.cleanOpeners = function(obj){
    if (!obj || typeof obj !== 'object') return null;
    var role = clean(obj.role, 12) || '对方';
    var ops = [];
    if (Array.isArray(obj.openers)){
      obj.openers.forEach(function(x){
        var t = clean(x, 40);
        if (t && ops.length < 3) ops.push(t);
      });
    }
    if (ops.length < 3) return null;
    return { role: role, openers: ops, tip: clean(obj.tip, 40) };
  };

  this.cleanReview = function(obj){
    if (!obj || typeof obj !== 'object') return null;
    var score = Math.round(Number(obj.score));
    if (!isFinite(score)) score = 60;
    score = Math.max(0, Math.min(100, score));
    var best = clean(obj.best, 50), opener = clean(obj.opener, 56);
    if (!best || !opener) return null;
    return {
      score: score, best: best,
      risk: clean(obj.risk, 56), opener: opener,
      summary: clean(obj.summary, 50)
    };
  };

  this.drillHTML = function(st){
    st = st || {};
    var h = '<div class="drill">';
    h += '<div class="drill__head"><span class="deep-tag deep-tag--ds">排练一下 · 怎么说</span>' +
         (st.role ? '<span class="drill__role">对方：' + esc(st.role) + '</span>' : '') +
         '<button type="button" class="btn btn--ghost btn--sm" data-action="drillClose">收起</button></div>';
    if (st.state === 'loading'){
      h += '<div class="deep-wait">正在想对方最可能先说什么…</div>';
    } else if (st.state === 'error'){
      h += '<div class="deep-err">' + esc((st.err && st.err.title) || '排练卡住了') + '<br><span>' +
           esc((st.err && st.err.lines && st.err.lines[0]) || '再试一次。') + '</span></div>' +
           '<button type="button" class="btn btn--ghost btn--sm" data-action="drillRetry">重试</button>';
    } else if (st.state === 'pick'){
      h += '<p class="deep-lead">' + esc(st.tip || '对方可能会先甩这几句。挑一句最像 TA 的，当开场。') + '</p>';
      h += '<div class="drill__chips">';
      (st.openers || []).forEach(function(o, i){
        h += '<button type="button" class="drill__chip" data-action="drillPick" data-i="' + i + '">' + esc(o) + '</button>';
      });
      h += '</div><p class="drill__hint">选中后，你用一句话回 TA；三轮后给你复盘。</p>';
    } else if (st.state === 'sending' || st.state === 'chat' || st.state === 'reviewrun' || st.state === 'review'){
      h += '<div class="drill__thread">';
      (st.history || []).forEach(function(m){
        var mine = m.role !== 'assistant';
        h += '<div class="drill__msg drill__msg--' + (mine ? 'me' : 'them') + '">' +
             '<span class="drill__who">' + (mine ? '你' : esc(st.role || '对方')) + '</span>' + esc(m.content) + '</div>';
      });
      if (st.state === 'sending') h += '<div class="drill__msg drill__msg--them drill__msg--typing">' + esc(st.role || '对方') + ' 正在回…</div>';
      if (st.state === 'reviewrun') h += '<div class="drill__msg drill__msg--coach">教练正在复盘…</div>';
      h += '</div>';
      if (st.state === 'chat'){
        h += '<div class="drill__round">第 ' + Math.min((st.round || 0) + 1, 3) + ' / 3 轮</div>';
        h += '<div class="drill__row"><textarea class="followup__input drill__input" id="drillInput" rows="1" maxlength="140" placeholder="你用一句话回 ' + esc(st.role || '对方') + '…">' + esc(st.draft || '') + '</textarea>' +
             '<button type="button" class="btn btn--primary followup__send" data-action="drillSend">回一句</button></div>';
        if ((st.round || 0) >= 1) h += '<div class="drill__foot"><button type="button" class="btn btn--ghost btn--sm" data-action="drillReview">提前复盘</button></div>';
      }
      if (st.state === 'review' && st.review){
        var r = st.review;
        h += '<div class="drill__review">' +
             '<div class="drill__review-title">复盘 · ' + r.score + ' 分</div>' +
             '<div class="drill__rv"><b>最稳的一句</b>' + esc(r.best) + '</div>' +
             (r.risk ? '<div class="drill__rv"><b>最容易被抓</b>' + esc(r.risk) + '</div>' : '') +
             '<div class="drill__rv drill__rv--key"><b>推荐开场</b>' + esc(r.opener) + '</div>' +
             (r.summary ? '<p class="deep-note">' + esc(r.summary) + '</p>' : '') +
             '<button type="button" class="btn btn--ghost btn--sm" data-action="drillOpen">再练一遍</button></div>';
      }
    }
    h += '</div>';
    return h;
  };
}
