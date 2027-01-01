/* ===== ui/14-chess.js · 对弈模式（象棋） ===== */
  /* ============================================================
     对弈模式（象棋）：把同一个锚点问题当成一盘棋走一遍
     黑方 AI 只发问；白方用户按真实情况回答；
     每回合按 AI 判定给走通概率加/减，80% 破局、20% 将死、8 回合残局判定。
     ============================================================ */
  var CHESS_MAX = 8;
  var CHESS_WIN = 80;
  var CHESS_LOSE = 20;
  var chessFlashTimer = 0;

  function chessState(){
    return {
      question:'', picked:'', style:'', started:false, busy:false, over:false,
      result:'', reason:'', prob:50, round:0,
      moves:[], messages:[], history:[50], peak:50, low:50,
      lastDelta:null, lastIsOpening:false, err:null,
      bridge:null, reqId:0,
      verdict:null, verdictBusy:false, verdictBridge:null, verdictReq:0, review:false
    };
  }
  var chess = chessState();

  /* 三种「陪练」：不是难度，而是三种贴近生活的问法 */
  var CHESS_STYLES = [
    { id:'friend', mark:'友', name:'老友夜聊', tag:'温和',
      desc:'像认识你多年的老朋友，慢慢问你的生活、打算和难处。',
      fit:'想被听懂、把话说清楚' },
    { id:'ledger', mark:'账', name:'账房先生', tag:'务实',
      desc:'不聊情绪，只问数字、时间和退路，一笔一笔帮你算清。',
      fit:'想看清账、验证可行性' },
    { id:'sharp', mark:'锋', name:'冷面考官', tag:'尖锐',
      desc:'不听口号，专挑你回答里的空子，答虚一句就追问到底。',
      fit:'想被狠狠挑刺、逼出真话' }
  ];
  function chessStyle(id){
    for (var i = 0; i < CHESS_STYLES.length; i++){
      if (CHESS_STYLES[i].id === id) return CHESS_STYLES[i];
    }
    return null;
  }

  function chessAbortStreams(){
    if (chess && chess.bridge){ try { chess.bridge.abort(); } catch (e) {} }
    if (chess && chess.verdictBridge){ try { chess.verdictBridge.abort(); } catch (e) {} }
    clearTimeout(chessFlashTimer);
  }

  function chessResetAll(){
    chessAbortStreams();
    chess = chessState();
    var inp = $('chessInput'); if (inp){ inp.value = ''; inp.style.height = ''; inp.disabled = false; }
    var an = $('chessAnchor'); if (an) an.classList.remove('is-open');
    var tg = $('chessAnchorToggle'); if (tg) tg.textContent = '展开';
    var ev = $('chessEval'); if (ev) ev.classList.remove('is-up', 'is-down');
  }
  function resetChess(){ chessResetAll(); }

  function chessSystemPrompt(q, styleId){
    var style = chessStyle(styleId) || CHESS_STYLES[0];
    var styleLine;
    if (style.id === 'friend'){
      styleLine = '【本盘角色 · 老友夜聊】你像用户认识多年的老朋友，语气放松、带点关心，问题从生活细节聊起：最近在忙什么、家里人怎么想、你自己到底在犹豫哪一点。可以顺着他的话接一句，但别附和、别安慰、别说教；该追问的照追问。';
    } else if (style.id === 'ledger'){
      styleLine = '【本盘角色 · 账房先生】你像替人算账的账房先生，不聊情绪、不讲道理，只问能算清的东西：多少钱、几个月、每周几小时、截止到哪天、退路要花多少。问题短、干、直指数字和期限，不客套。';
    } else {
      styleLine = '【本盘角色 · 冷面考官】你像冷面考官，不听口号，专挑回答里的空处、前后矛盾和没验证过的想当然。语气冷、短、直接，问题永远指向最要命的那个缺口；不嘲讽、不辱骂。';
    }
    /* 若用户刚从推演结果页过来，把已经交代过的事实和已有判断带进棋盘：
       第一问直接追最没验证的那一项，而不是再泛泛地问「最该交代什么」 */
    var bgLine = '';
    if (lastResult && !lastResult.error){
      var aiBg = lastResult.__ai || {};
      var facts = (aiBg.facts || []).slice(0, 5);
      if (facts.length){
        bgLine = '【用户已经交代过的背景 · 不要再问这些】' + facts.join('；') +
          (aiBg.verdict && aiBg.verdict.headline ? '\n【页面已有的判断】' + aiBg.verdict.headline : '') +
          '\n你的第一个问题，直接追这里面最没验证、又最影响成败的那一项；已经交代过的不要再问。';
      }
    }
    return [
      '你是「耐良」棋盘上的执黑棋手，陪用户把一个人生或决策问题当成一盘棋真正走一遍。你不出主意、不安慰、不替用户设想处境；你只负责发问，并看用户答得怎么样。',
      '',
      '【锚点问题】' + String(q || '').replace(/\s+/g, ' '),
      '',
      bgLine ? bgLine + '\n' : '',
      styleLine,
      '角色只改变你的问法和口气，不改变真实的评判尺度：不放水、不虚构、不假设用户没说过的事实。',
      '',
      '【对弈方式】',
      '1. 你是黑方，执黑发问；用户是白方，用自己真实生活里的情况来回答。每次只问一个问题，以一个问号结尾。',
      '2. 只问关于用户真实情况的问题：他实际做了什么、手上有多少、时间怎么排、和谁谈过、退路是什么、哪些还没验证。严禁虚构场景、假设性难题或替用户编造处境——不要写「如果三个月后客户拖款怎么办」「假如房东涨租」这种假设题，也绝不假设用户没说过的事实。',
      '3. 每个问题都要由锚点问题和用户已经给出的回答自然引出：先接住他刚说的，再问那个还没交代清楚、又直接决定这条路走不走得通的实事。已经问过、已经答过的不要重复问，可以往深一层，或换一块还没交代的地方问。',
      '4. 严格评判用户上一答，并据此给概率：具体、可验证、显示已经准备好或有退路的，判正分；空话、口号、回避、答非所问的，判负分；如实但暴露出明显缺口（没存款、没谈过、没试过）的，按缺口大小判负或小幅变化，不指责也不给安慰分。不要因为回答简短就扣分，要看他讲的是不是实情、具体到什么程度。',
      '5. delta 是这一答让「走通概率」变化的百分点，整数，范围 -16 到 +16：漂亮拆解 +10~+16；具体扎实、有准备 +4~+9；勉强及格 +1~+3；如实但露出缺口 -1~-8；空泛喊口号 -1~-5；回避或答非所问 -6~-10；明显不切实际或会把事情搞砸 -11~-16。不要每手都给极端分。',
      '6. 走通概率由系统记分，初始 50%：到 80% 破局成功，跌到 20% 将死失败，最多 8 个回合。你的评分要让概率变化与理由相称，不放水也不无理由碾压。',
      '7. 语气遵循【本盘角色】，但都克制、简短，不嘲讽、不鸡汤、不说教。',
      '',
      '【输出格式】只输出一个 JSON 对象，不要 Markdown 代码块，不要任何解释或前后缀。所有字段用简体中文：',
      '{"move":"这一问的招式名，2~6 个汉字，如 问底牌/探退路/问现金流/验真伪","read":"对用户上一答的点评，1~2 句：答得实不实、缺了什么；开局时为空字符串","label":"对用户上一答的定性，4 个字以内，如 扎实/空话/答到点上/回避；开局时为 开局","delta":0,"question":"你这一步要向用户提的一个问题，1~2 句、只问一件事、以问号结尾；只能问他的真实情况，不得虚构场景","why":"为什么现在必须问清这一个问题，1 句"}',
      '（字段名必须是 question；delta 填整数，开局时 delta 必须为 0。）'
    ].join('\n');
  }

  function chessParseJSON(raw){
    var o = parseLooseJSON(raw);
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : null;
  }

  function chessText(v, max){
    if (v === undefined || v === null) return '';
    if (typeof v === 'object'){ try { v = JSON.stringify(v); } catch (e) { v = ''; } }
    var t = String(v).replace(/\r/g, '').trim();
    if (max && t.length > max) t = t.slice(0, max - 1) + '…';
    return t;
  }

  function chessFallbackMove(raw, isOpening){
    var txt = chessText(raw, 800);
    return {
      move:'未命名之招',
      read: isOpening ? '' : '这一答没能读出明确评判，概率暂不变。',
      label: isOpening ? '开局' : '未判定',
      delta: 0,
      challenge: txt || 'AI 这一手没有留下可读的问题，可以点「重试这一问」。',
      why:'',
      parsed:false
    };
  }

  function chessNormalize(obj, raw, isOpening){
    if (!obj) return chessFallbackMove(raw, isOpening);
    var delta = parseInt(obj.delta, 10);
    if (isNaN(delta)) delta = 0;
    if (isOpening) delta = 0;
    delta = Math.max(-16, Math.min(16, delta));
    var m = {
      move: chessText(obj.move, 14) || (isOpening ? '第一手' : '落子'),
      read: isOpening ? '' : chessText(obj.read, 420),
      label: isOpening ? '开局' : (chessText(obj.label, 12) || '已应'),
      delta: delta,
      challenge: chessText(obj.question || obj.challenge || obj.threat, 600),
      why: chessText(obj.why, 320),
      parsed:true
    };
    if (!m.challenge) return chessFallbackMove(raw, isOpening);
    return m;
  }

  function chessCheckEnd(){
    if (chess.prob >= CHESS_WIN){
      chess.over = true; chess.result = 'win'; chess.reason = '破局'; return;
    }
    if (chess.prob <= CHESS_LOSE){
      chess.over = true; chess.result = 'lose'; chess.reason = '将死'; return;
    }
    if (chess.round >= CHESS_MAX){
      chess.over = true;
      chess.reason = '残局判定';
      chess.result = chess.prob >= 60 ? 'win' : (chess.prob >= 40 ? 'draw' : 'lose');
    }
  }

  function chessAsk(isOpening){
    var cfg = loadConfig();
    chess.lastIsOpening = !!isOpening;
    if (!cfg.apiKey){
      chess.busy = false;
      chess.err = { title:'还没配置 AI，落不了子', lines:['到「设置」里填上 API Key 和模型，再回来接着下。'] };
      renderChess();
      return;
    }
    chess.busy = true;
    chess.err = null;
    var myReq = ++chess.reqId;
    renderChess();

    var acc = '';
    var bridge = new AIBridge();
    chess.bridge = bridge;
    bridge.stream({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      effort: cfg.effort,
      messages: chess.messages.slice(),
      onDelta: function(t){ acc += t; },
      onDone: function(){
        if (myReq !== chess.reqId) return;
        chess.bridge = null;
        chess.busy = false;
        chessOnReply(acc, isOpening);
      },
      onError: function(info){
        if (myReq !== chess.reqId) return;
        chess.bridge = null;
        chess.busy = false;
        if (info && info.type === 'abort') return;
        chess.err = info || { title:'AI 没有回应', lines:['稍等片刻，再重试这一问。'] };
        renderChess();
      }
    });
  }

  function chessAskVerdict(){
    if (!chess.over || chess.verdictBusy) return;
    if (chess.verdict && chess.verdict.state === 'loading') return;
    var cfg = loadConfig();
    if (!cfg.apiKey){
      chess.verdict = { state:'error', msg:'没有可用的 AI 配置，无法生成终局说明。' };
      renderChess();
      return;
    }
    chess.verdictBusy = true;
    chess.verdict = { state:'loading' };
    var myReq = ++chess.verdictReq;
    var msgs = chess.messages.slice();
    msgs.push({ role:'user', content: chessVerdictPrompt() });
    var acc = '';
    renderChess();

    var bridge = new AIBridge();
    chess.verdictBridge = bridge;
    bridge.stream({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      effort: cfg.effort,
      messages: msgs,
      onDelta: function(t){ acc += t; },
      onDone: function(){
        if (myReq !== chess.verdictReq) return;
        chess.verdictBusy = false;
        chess.verdictBridge = null;
        var obj = chessParseJSON(String(acc || '').trim());
        if (obj && (obj.summary || obj.title || obj.advice)){
          chess.verdict = {
            state:'done',
            title: chessText(obj.title, 48),
            summary: chessText(obj.summary, 460),
            advice: chessText(obj.advice, 180)
          };
        } else {
          chess.verdict = { state:'error', msg:'终局说明没有生成出来，但棋局结果已定。' };
        }
        renderChess();
      },
      onError: function(info){
        if (myReq !== chess.verdictReq) return;
        chess.verdictBusy = false;
        chess.verdictBridge = null;
        if (info && info.type === 'abort') return;
        chess.verdict = { state:'error', msg:'终局说明没连上，但棋局结果已定。' };
        renderChess();
      }
    });
  }

  function chessVerdictPrompt(){
    var style = chessStyle(chess.style);
    var resWord = chess.result === 'win' ? '破局（用户赢）' : (chess.result === 'lose' ? '未走通（用户输）' : '悬而未决（平）');
    return [
      '这盘棋已经终局。系统判定：' + resWord + '；最终走通概率 ' + chess.prob + '%，共走了 ' + chess.round + ' 回合，最高 ' + chess.peak + '%，最低 ' + chess.low + '%。',
      '请你以本盘角色「' + (style ? style.name : '棋手') + '」的口吻，做最后的终局说明：这盘棋为什么是这个结果，关键在哪几答，用户哪几处答得实、哪几处答得虚。只基于用户在这盘棋里真实说过的内容，不编造、不假设。',
      '再给一条离开棋盘后最该马上去做或核实的动作，必须具体可执行。',
      '只输出一个 JSON 对象，不要 Markdown 代码块，不要前后缀：',
      '{"title":"一句话结论，8~18 字，点明这盘为什么走通或没走通","summary":"2~4 句整盘复盘，说清关键转折和答得虚实","advice":"离开棋盘后最该去做或核实的一件事，1 句"}'
    ].join('\n');
  }

  function chessOnReply(raw, isOpening){
    var rawTrim = String(raw || '').trim();
    var obj = chessParseJSON(rawTrim);
    var m = chessNormalize(obj, rawTrim, isOpening);

    chess.messages.push({ role:'assistant', content: rawTrim || '{}' });
    m.who = 'ai';
    m.n = chess.moves.length + 1;
    if (isOpening){ m.delta = 0; m.label = '开局'; m.read = ''; }

    if (!isOpening){
      var old = chess.prob;
      var np = Math.max(3, Math.min(97, old + m.delta));
      m.delta = np - old;
      chess.prob = np;
      chess.round += 1;
      chess.history.push(np);
      chess.peak = Math.max(chess.peak, np);
      chess.low = Math.min(chess.low, np);
      chess.lastDelta = m.delta;
    }

    chess.moves.push(m);
    chessCheckEnd();
    renderChess();
    if (!isOpening) chessFlashDelta(m.delta);
    if (chess.over && !chess.verdict && !chess.verdictBusy) chessAskVerdict();
    else requestAnimationFrame(chessScrollBottom);
  }

  function chessFlashDelta(delta){
    var ev = $('chessEval');
    if (!ev) return;
    ev.classList.remove('is-up', 'is-down');
    if (delta > 0) ev.classList.add('is-up');
    else if (delta < 0) ev.classList.add('is-down');
    clearTimeout(chessFlashTimer);
    chessFlashTimer = setTimeout(function(){
      var cur = $('chessEval'); if (cur) cur.classList.remove('is-up', 'is-down');
    }, 1700);
  }

  function chessAutoGrow(el){
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 112) + 'px';
  }

  function chessScrollBottom(){
    var feed = $('chessFeed');
    if (feed) feed.scrollTop = feed.scrollHeight;
  }

  /* 对弈已并入结果页的「推演与对弈」一节：点击入口只滚到棋盘，不再切页 */
  function openChess(){
    if (!currentQuestion) return;
    if (chess.question && chess.question !== currentQuestion){
      chessResetAll();
    }
    if (!chess.question) chess.question = currentQuestion;
    var blk = $('chessBlock');
    if (blk) blk.classList.remove('is-collapsed');
    renderChess();
    scrollToSection('chessBlock');
  }

  function chessBack(){
    scrollToSection('secReport');
    updateChessCta();
  }

  function chessPick(id){
    if (chess.started) return;
    if (!chessStyle(id)) return;
    chess.picked = id;
    renderChess();
  }

  function chessStart(){
    if (chess.busy) return;
    if (chess.started && !chess.over) return;
    var style = chessStyle(chess.picked || chess.style);
    if (!style){ renderChess(); return; }
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }

    chessAbortStreams();
    var q = chess.question || currentQuestion || '';
    chess = chessState();
    chess.question = q;
    chess.style = style.id;
    chess.picked = style.id;
    chess.started = true;
    chess.prob = 50;
    chess.round = 0;
    chess.peak = 50;
    chess.low = 50;
    chess.history = [50];
    chess.moves = [];
    chess.messages = [
      { role:'system', content: chessSystemPrompt(chess.question, style.id) },
      { role:'user', content:'我执白，已经把这个问题摆上棋盘。请先问我第一个问题：为了判断这条路能不能走通，我现在最该先交代清楚的一件事是什么？只问这一个问题，只输出 JSON。' }
    ];
    chess.err = null;
    chessAsk(true);
  }

  /* 「重开」：回到选对手的那一页，可以换一种问法再来 */
  function chessRestart(){
    var q = chess.question || currentQuestion || '';
    var keepPick = chess.style || chess.picked || '';
    chessAbortStreams();
    chess = chessState();
    chess.question = q;
    chess.picked = keepPick;
    var inp = $('chessInput'); if (inp){ inp.value = ''; inp.style.height = ''; inp.disabled = false; }
    var an = $('chessAnchor'); if (an) an.classList.remove('is-open');
    var tg = $('chessAnchorToggle'); if (tg) tg.textContent = '展开';
    var ev = $('chessEval'); if (ev) ev.classList.remove('is-up', 'is-down');
    renderChess();
  }

  function chessReview(){
    if (!chess.over) return;
    chess.review = true;
    renderChess();
  }
  function chessFinalBack(){
    chess.review = false;
    renderChess();
  }
  function chessVerdictRetry(){
    if (!chess.over || chess.verdictBusy) return;
    chess.verdict = null;
    chessAskVerdict();
  }

  function chessRetry(){
    if (chess.busy) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    if (!chess.messages.length){ chessStart(); return; }
    chessAsk(chess.lastIsOpening);
  }

  function chessSend(){
    if (chess.busy || chess.over || !chess.started) return;
    if (!chess.moves.length) return;
    var inp = $('chessInput');
    if (!inp) return;
    var text = inp.value.trim();
    if (!text){
      inp.classList.remove('is-shake');
      void inp.offsetWidth;
      inp.classList.add('is-shake');
      try { inp.focus(); } catch (e) {}
      return;
    }
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }

    var ply = chess.moves.length + 1;
    chess.moves.push({ who:'me', n:ply, text:text });
    chess.messages.push({
      role:'user',
      content:'[第 ' + (chess.round + 1) + ' 回合 · 当前走通概率 ' + chess.prob + '%]\n我的回答：' + text
    });
    inp.value = '';
    inp.style.height = '';
    chess.err = null;
    chessAsk(false);
  }

  function chessChooseHTML(){
    var hasKey = !!loadConfig().apiKey;
    var picked = chessStyle(chess.picked);
    var h = '<div class="chess-choose">';
    h += '<div class="chess-choose__eyebrow">开局之前 · 选一个对手</div>';
    h += '<h2 class="chess-choose__title">这盘棋，想让谁来问你？</h2>';
    h += '<p class="chess-choose__desc">同一个问题，三种问法。选一个你听得进去的，点确定再开局。</p>';
    h += '<div class="chess-pick-list" role="radiogroup" aria-label="选择对弈风格">';
    CHESS_STYLES.forEach(function(st){
      var on = !!(picked && picked.id === st.id);
      h += '<button type="button" class="chess-pick' + (on ? ' is-on' : '') + '" data-action="chessPick" data-style="' + st.id + '" role="radio" aria-checked="' + (on ? 'true' : 'false') + '">';
      h += '<span class="chess-pick__mark" aria-hidden="true">' + st.mark + '</span>';
      h += '<span class="chess-pick__body">';
      h += '<span class="chess-pick__top"><b>' + esc(st.name) + '</b><em>' + esc(st.tag) + '</em></span>';
      h += '<span class="chess-pick__desc">' + esc(st.desc) + '</span>';
      h += '<span class="chess-pick__fit">适合：' + esc(st.fit) + '</span>';
      h += '</span>';
      h += '<span class="chess-pick__radio" aria-hidden="true"></span>';
      h += '</button>';
    });
    h += '</div>';
    h += '<div class="chess-choose__foot">';
    if (picked){
      var goTxt = hasKey ? '确定，开始对弈' : '确定，去填 API Key';
      h += '<button type="button" class="btn btn--primary chess-choose__go" data-action="chessStart">' + goTxt + '</button>';
    } else {
      h += '<button type="button" class="btn btn--primary chess-choose__go" disabled>先选一种对手</button>';
    }
    h += '</div>';
    h += '<p class="chess-choose__note">规则：AI 一次只问一个关于你真实情况的问题，你据实回答；每答一题走通概率涨或跌，到 80% 破局，跌到 20% 将死，8 回合走完按残局判定。</p>';
    h += '</div>';
    return h;
  }

  function chessReviewBarHTML(){
    return '<div class="chess-review-bar"><span>正在回看这盘棋谱 · 终局说明已收起</span><button type="button" data-action="chessFinalBack">回到终局页</button></div>';
  }

  function chessErrHTML(err){
    var h = '<div class="chess-err">';
    h += '<div class="chess-err__tag">落子失败</div>';
    h += '<h3 class="chess-err__title">' + esc((err && err.title) || 'AI 没有回应') + '</h3>';
    var lines = (err && err.lines) || [];
    if (lines.length){
      h += '<ul class="chess-err__lines">';
      lines.forEach(function(x){ h += '<li>' + esc(x) + '</li>'; });
      h += '</ul>';
    }
    h += '<div class="chess-err__acts">';
    h += '<button type="button" class="btn btn--primary btn--sm" data-action="chessRetry">重试这一问</button>';
    h += '<button type="button" class="btn btn--ghost btn--sm" data-action="settings">去设置</button>';
    h += '</div></div>';
    return h;
  }

  function chessMoveHTML(m){
    if (m.who === 'me'){
      return '<div class="cmove cmove--me">' +
        '<div class="cmove__meta"><span class="cmove__who">白 · 你</span>' +
        '<span class="cmove__no">第 ' + m.n + ' 手</span></div>' +
        '<p class="cmove__say">' + esc(m.text) + '</p></div>';
    }
    var h = '<div class="cmove cmove--ai">';
    h += '<div class="cmove__meta"><span class="cmove__who">黑 · AI</span>' +
         '<span class="cmove__move">' + esc(m.move) + '</span>' +
         '<span class="cmove__no">第 ' + m.n + ' 手</span></div>';
    if (m.n > 1 && (m.read || m.label)){
      var cls = m.delta > 0 ? 'is-up' : (m.delta < 0 ? 'is-down' : 'is-zero');
      h += '<div class="cmove__review"><div class="cmove__review-head">' +
           '<span>你的回答 · <b>' + esc(m.label || '已答') + '</b></span>' +
           '<span class="cmove__delta ' + cls + '">' + (m.delta > 0 ? '+' : '') + m.delta + '</span></div>';
      if (m.read) h += '<p>' + esc(m.read) + '</p>';
      h += '</div>';
    }
    h += '<p class="cmove__threat">' + esc(m.challenge) + '</p>';
    if (m.why) h += '<p class="cmove__why"><span class="cmove__why-tag">为什么问这个</span>' + esc(m.why) + '</p>';
    h += '</div>';
    return h;
  }

  function chessTypingHTML(){
    var txt = chess.moves.length ? 'AI 正在看你的回答…' : 'AI 正在想第一个问题…';
    return '<div class="cmove cmove--typing"><span class="chess-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>' + txt + '</span></div>';
  }

  function chessFinalMeta(){
    var res = chess.result || 'draw';
    var tag, seal, title, desc;
    if (res === 'win'){
      seal = '胜';
      if (chess.reason === '残局判定'){
        tag = '终局 · 残局判定 · 胜';
        title = '八回合走完，局面归你';
        desc = '走通概率停在 ' + chess.prob + '%，八回合走完，局面仍在你这边。';
      } else {
        tag = '终局 · 破局 · 胜';
        title = '这条路，你走通了';
        desc = '走通概率到了 ' + chess.prob + '%。不是被说服的，是你自己一答一答走通的。';
      }
    } else if (res === 'lose'){
      seal = '负';
      if (chess.reason === '将死'){
        tag = '终局 · 将死 · 负';
        title = '这一路，被将住了';
        desc = '走通概率跌到 ' + chess.prob + '%。这不代表问题无解，只代表现在这些回答还撑不住这条路。';
      } else {
        tag = '终局 · 残局判定 · 负';
        title = '八回合走完，还没走通';
        desc = '走通概率停在 ' + chess.prob + '%。哪些地方还悬着，这盘已经替你看出来了。';
      }
    } else {
      seal = '和';
      tag = '终局 · 悬而未决';
      title = '棋走到这里，还没分出胜负';
      desc = '走通概率停在 ' + chess.prob + '%。有些问题一盘棋下不完——回现实里，去验证那几个还没答案的信号。';
    }
    return { res:res, tag:tag, seal:seal, title:title, desc:desc };
  }

  function chessFinalHTML(){
    var meta = chessFinalMeta();
    var style = chessStyle(chess.style);
    var v = chess.verdict || { state:'loading' };
    var title = (v.state === 'done' && v.title) ? v.title : meta.title;
    var h = '<div class="chess-final chess-final--' + meta.res + '">';
    h += '<div class="chess-final__card">';
    h += '<div class="chess-final__hero">';
    h += '<div class="chess-final__seal" aria-hidden="true">' + meta.seal + '</div>';
    h += '<div class="chess-final__tag">' + esc(meta.tag) + '</div>';
    h += '<h2 class="chess-final__title">' + esc(title) + '</h2>';
    h += '<p class="chess-final__sub">AI 发问 · 你来回答' + (style ? (' · 对手：' + esc(style.name)) : '') + '</p>';
    if (v.state === 'loading'){
      h += '<div class="chess-final__loading"><span class="chess-dots" aria-hidden="true"><i></i><i></i><i></i></span> AI 正在复盘整盘棋…</div>';
    } else if (v.state === 'error'){
      h += '<p class="chess-final__summary is-fallback">' + esc(meta.desc) + '</p>';
      h += '<button type="button" class="chess-final__retry" data-action="chessVerdictRetry">重试生成终局说明</button>';
    } else {
      if (v.summary) h += '<p class="chess-final__summary">' + esc(v.summary) + '</p>';
      else h += '<p class="chess-final__summary is-fallback">' + esc(meta.desc) + '</p>';
      if (v.advice){
        h += '<div class="chess-final__advice"><span>离开棋盘，先做这一件</span><p>' + esc(v.advice) + '</p></div>';
      }
    }
    h += '</div>';
    h += '<div class="chess-final__stats">';
    h += '<div class="chess-final__stat"><b>' + chess.prob + '%</b><span>最终概率</span></div>';
    h += '<div class="chess-final__stat"><b>' + chess.round + '</b><span>回合</span></div>';
    h += '<div class="chess-final__stat"><b>' + chess.peak + '%</b><span>最高</span></div>';
    h += '<div class="chess-final__stat"><b>' + chess.low + '%</b><span>最低</span></div>';
    h += '</div>';
    h += '<div class="chess-final__acts">';
    h += '<button type="button" class="btn btn--primary" data-action="chessRestart">换个对手，再来一盘</button>';
    h += '<div class="chess-final__acts-row">';
    h += '<button type="button" class="btn" data-action="chessReview">回看棋谱</button>';
    h += '<button type="button" class="btn" data-action="chessBack">回到报告</button>';
    h += '</div></div>';
    h += '</div>';
    h += '<p class="chess-final__note">输赢由 AI 逐答判定，走通概率是对弈推演值，不构成现实决策依据。</p>';
    h += '</div>';
    return h;
  }

  function renderChessEval(){
    var probEl = $('chessProb'), fill = $('chessProbFill'), roundEl = $('chessRound');
    var deltaEl = $('chessDelta');
    if (probEl) probEl.innerHTML = String(chess.prob) + '<small>%</small>';
    if (fill) fill.style.width = Math.max(2, chess.prob) + '%';
    if (deltaEl){
      if (chess.lastDelta === null || chess.lastDelta === undefined){
        deltaEl.hidden = true;
        deltaEl.textContent = '';
        deltaEl.className = 'chess-eval__delta';
      } else {
        var d = chess.lastDelta;
        deltaEl.hidden = false;
        deltaEl.textContent = (d > 0 ? '+' : '') + d;
        deltaEl.className = 'chess-eval__delta ' + (d > 0 ? 'is-up' : (d < 0 ? 'is-down' : 'is-zero'));
      }
    }
    if (roundEl){
      var label;
      if (!chess.started) label = '未开局';
      else if (chess.over) label = chess.round ? ('终局 · 共 ' + chess.round + ' 回合') : '终局';
      else if (chess.busy) label = chess.moves.length ? ('第 ' + (chess.round + 1) + ' 回合') : '开局';
      else if (chess.round === 0) label = '开局';
      else label = '第 ' + chess.round + ' / ' + CHESS_MAX + ' 回合';
      roundEl.textContent = label;
    }
  }

  function renderChessFeed(){
    var feed = $('chessFeed');
    if (!feed) return;
    var h = '';
    if (!chess.started && !chess.err && !chess.busy){
      h += chessChooseHTML();
    } else {
      if (chess.over && chess.review) h += chessReviewBarHTML();
      if (chess.err) h += chessErrHTML(chess.err);
      chess.moves.forEach(function(m){ h += chessMoveHTML(m); });
      if (chess.busy) h += chessTypingHTML();
    }
    feed.innerHTML = h;
  }

  function renderChessDock(){
    var dock = $('chessDock');
    if (!dock) return;
    var show = chess.started && chess.moves.length > 0 && !chess.over && !chess.err;
    if (chess.busy && chess.moves.length > 0) show = true;
    dock.hidden = !show;
    if (!show) return;
    var inp = $('chessInput'), btn = $('chessSend'), hint = $('chessHint');
    if (hint) hint.textContent = chess.busy ? 'AI 正在看你的回答…' : '按真实情况答，越具体越认账：数字、时间点、已经做过的事、退路。';
    if (inp){
      inp.disabled = !!chess.busy;
      inp.placeholder = chess.busy ? 'AI 正在读你的回答…' : '按你的真实情况回答这个问题…';
    }
    if (btn){
      btn.disabled = !!chess.busy;
      btn.textContent = chess.busy ? '判分中' : '回答';
    }
  }

  function renderChess(){
    var qEl = $('chessAnchorQ');
    if (qEl) qEl.textContent = chess.question || currentQuestion || '（还没有问题）';
    var tg = $('chessAnchorToggle');
    var qLen = (chess.question || currentQuestion || '').length;
    if (tg) tg.hidden = qLen <= 46;
    var tagEl = document.querySelector('.chess-anchor__tag');
    if (tagEl){
      var tagStyle = chessStyle(chess.style || chess.picked);
      tagEl.textContent = tagStyle ? ('对弈 · ' + tagStyle.name) : '对弈 · 锚点问题';
    }
    renderChessEval();
    var finalEl = $('chessFinal');
    var showFinal = !!(chess.started && chess.over && !chess.review);
    if (finalEl){
      finalEl.hidden = !showFinal;
      if (showFinal) finalEl.innerHTML = chessFinalHTML();
    }
    var restartBtn = $('chessRestartBtn');
    if (restartBtn) restartBtn.hidden = !chess.started;
    var feedEl = $('chessFeed');
    if (feedEl) feedEl.hidden = showFinal;
    renderChessFeed();
    renderChessDock();
    if (chess.started && !showFinal && !chess.review){
      requestAnimationFrame(chessScrollBottom);
    } else {
      if (feedEl) feedEl.scrollTop = 0;
      if (finalEl && showFinal) finalEl.scrollTop = 0;
    }
  }

  function updateChessCta(){
    var cta = $('chessCta');
    if (!cta) return;
    if (!lastResult){ cta.hidden = true; return; }
    cta.hidden = false;
    var st = cta.querySelector('.chess-cta__tx strong');
    var sm = cta.querySelector('.chess-cta__tx small');
    var playing = chess && chess.question === currentQuestion && chess.started;
    if (st && sm){
      if (playing){
        st.textContent = chess.over ? '再看这盘棋 · 已终局' : '继续这盘棋';
        sm.textContent = '已走 ' + chess.round + ' 回合 · 走通概率 ' + chess.prob + '%';
      } else {
        st.textContent = '像下棋一样，把这件事走一遍';
        sm.textContent = 'AI 出招提问，你据实回答，看这件事的把握是涨是跌';
      }
    }
  }
