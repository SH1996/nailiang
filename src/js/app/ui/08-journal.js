/* ===== ui/08-journal.js · 补充三问、到期回访、钉住、保本、本地/AI 推演、追问 ===== */
  /* ---------- 到期回访卡（首页） ---------- */
  function renderDue(){
    var zone = $('dueZone');
    if (!zone) return;
    var due = journal.due();
    if (!due.length){ zone.hidden = true; zone.innerHTML = ''; return; }
    var h = '';
    due.forEach(function(it){
      var when = new Date(it.ts).toLocaleDateString('zh-CN', { month:'2-digit', day:'2-digit' });
      h += '<div class="due-card">' +
        '<div class="due-card__eyebrow">到期回访 · ' + esc(when) + ' 记下的</div>' +
        '<p class="due-card__q">' + esc(it.q) + '</p>' +
        '<p class="due-card__v">当时的结论：' + esc(it.verdict || '—') + '</p>' +
        (it.plan ? '<p class="due-card__plan">你当时打算：' + esc(it.plan) + '</p>' : '') +
        (it.myP ? '<p class="due-card__bet">你当时押 ' + esc(it.myPick || it.bestId || '') + ' · ' + it.myP + '% 会成' +
          (it.bestP !== null && it.bestP !== undefined ? ' ｜ AI 押 ' + it.bestP + '%' : '') + '</p>' : '') +
        '<div class="due-card__ask">现在怎么样了？</div>' +
        '<div class="due-card__btns">' +
          '<button type="button" class="due-btn due-btn--good" data-action="dueMark" data-id="' + esc(it.id) + '" data-outcome="good">成了</button>' +
          '<button type="button" class="due-btn due-btn--bad" data-action="dueMark" data-id="' + esc(it.id) + '" data-outcome="bad">没成</button>' +
          '<button type="button" class="due-btn" data-action="dueSnooze" data-id="' + esc(it.id) + '">还在等</button>' +
        '</div>' +
        '<input class="input due-card__note" type="text" maxlength="60" placeholder="补一句：差在哪 / 成了靠什么（可选）" data-due-note="' + esc(it.id) + '">' +
        '</div>';
    });
    zone.innerHTML = h;
    zone.hidden = false;
  }

  /* ---------- 钉住这个决定（结果页 → 面板） ---------- */
  function markJournalDays(){
    document.querySelectorAll('#journalDue [data-action="journalDue"]').forEach(function(b){
      b.setAttribute('aria-selected', (parseInt(b.getAttribute('data-days'), 10) === journalDays) ? 'true' : 'false');
    });
  }
  function openJournal(){
    if (!lastResult) return;
    var p = lastResult.prob, best = lastResult.paths[p.bestIdx] || lastResult.paths[0];
    var planEl = $('journalPlan');
    if (planEl) planEl.value = best ? (best.id + ' · ' + best.t) : '';
    journalDays = 30;
    markJournalDays();
    renderJournalBet();
    var err = $('journalErr'); if (err) err.hidden = true;
    openDialog($('journalOverlay'), $('journalSheet'));
  }
  /* 押注：你押哪条路、几成把握（默认跟 AI 的最可能路与概率，可改） */
  function clampBet(p){
    p = Number(p);
    if (!isFinite(p)) p = 60;
    return Math.max(10, Math.min(95, Math.round(p / 5) * 5));
  }
  function renderJournalBet(){
    var box = $('journalBetPaths');
    if (!box || !lastResult) return;
    var paths = lastResult.paths || [], best = paths[lastResult.prob.bestIdx] || paths[0];
    if (!journalBetId || !paths.some(function(x){ return x.id === journalBetId; })) journalBetId = best ? best.id : '';
    box.innerHTML = paths.map(function(x){
      return '<button type="button" class="bet-path' + (x.id === journalBetId ? ' is-on' : '') +
        '" data-action="journalBetPick" data-id="' + esc(x.id) + '" aria-pressed="' + (x.id === journalBetId ? 'true' : 'false') + '">' +
        esc(x.id) + '</button>';
    }).join('');
    var ai = $('journalBetAi'), pv = $('journalBetP'), val = $('journalBetVal');
    if (ai) ai.textContent = best ? ('AI 押 ' + best.id + ' · ' + best.p + '%') : 'AI 没给估计';
    if (pv) pv.value = String(clampBet(best ? best.p : 60));
    if (val) val.textContent = (pv ? pv.value : '60') + '%';
  }
  function closeJournal(){
    closeDialog($('journalOverlay'), $('journalSheet'));
    if (views.home.classList.contains('active')) renderDue();
  }
  function saveJournal(){
    if (!lastResult) return;
    var plan = ($('journalPlan').value || '').trim();
    if (!plan){ var e = $('journalErr'); if (e) e.hidden = false; return; }
    var p = lastResult.prob, best = lastResult.paths[p.bestIdx] || lastResult.paths[0];
    var a = lastResult.analysis || {};
    journal.add({
      q: currentQuestion,
      due: Date.now() + journalDays * 86400000,
      plan: plan,
      verdict: best ? (best.id + ' · ' + best.t + '（' + best.p + '%）') : '',
      bestId: best ? best.id : '',
      bestP: best ? best.p : null,
      myPick: journalBetId || (best ? best.id : ''),
      myP: (function(){ var el = $('journalBetP'); return el ? parseInt(el.value, 10) : null; })(),
      domain: a.domain || '',
      domainName: a.domainName || '',
      mode: mode,
      loopIds: (lastResult.__loop && lastResult.__loop.usedIds) ? lastResult.__loop.usedIds.slice() : []
    });
    closeJournal();
    var pin = verdictCard.querySelector('[data-action="journalOpen"]');
    if (pin){
      pin.textContent = '已记下 · ' + journalDays + ' 天后回访';
      pin.classList.add('is-pinned');
    }
    var old = verdictCard.querySelector('.verdict__pinned');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var tip = document.createElement('div');
    tip.className = 'verdict__pinned';
    tip.textContent = '已记下：' + (journalDays >= 180 ? '半年后' : (journalDays + ' 天后')) + '首页会问你一句，点一下就能记结果。';
    var bar = verdictCard.querySelector('.verdict__actbar');
    if (bar && bar.parentNode) bar.insertAdjacentElement('afterend', tip);
  }

  /* ---------- 小店保本算账 ---------- */
  function readShopInputs(){
    function v(id){ var el = $(id); return el ? el.value : ''; }
    return { fixed:v('shopFixed'), price:v('shopPrice'), cost:v('shopCost'), vol:v('shopVol'), invest:v('shopInvest') };
  }
  function renderShop(){
    var sec = $('secShop');
    if (!sec) return;
    var isShop = !!(lastResult && lastResult.analysis && lastResult.analysis.domain === 'shop');
    sec.hidden = !isShop;
    if (isShop) $('pane-shop').innerHTML = viz.shopBoard();
  }

  /* ---------- 本地内核推演 ---------- */
  function runLocal(question){
    running = true;
    stopBtn.hidden = false;
    setStatus('本地内核推演中…');

    requestAnimationFrame(function(){
      var result = core.run(question);
      if (!result || result.error){
        running = false;
        topProgress.classList.add('u-hidden');
        setStatus('内核错误', 'error');
        showError({ title:'本地内核未就绪', lines:[result ? result.error : '未知错误'] });
        return;
      }
      if (currentExtras.length) result.__extra = { items: currentExtras.slice() };
      /* 反例回流（本地）：只做本地复算与沉淀，不调 AI、不改本地引擎输出 */
      try { if (typeof NLLoop !== 'undefined') result.__loop = NLLoop.runLocal(result, question); } catch (e) {}
      lastResult = result;
      fullText = result.markdown;
      lastScenario = core.scenario(result);
      lastSens = core.sensitivity(result);
      paneReport.innerHTML = md.render(fullText);
      copyBtn.hidden = false;
      if (exportBtn) exportBtn.hidden = copyBtn.hidden;
      running = false;
      stopBtn.hidden = true;
      topProgress.classList.add('u-hidden');
      setStatus('推演完成 · 本地内核', 'done');
      setAiZones(false);
      afterResultReady();
      /* 本地内核是一次性输出，不是流式。滚到文末会让人从半句话开始读
         （「品、一次沟通、一次试单)」这种开头的观感极差）。
         follow 一并置 false，避免后续任何一次 render 把位置又推回底部。 */
      follow = false;
      resultContent.scrollTop = 0;
    });
  }

  /* ---------- AI 深度推演 ---------- */
  function runAI(question, cfg){
    running = true;
    stopBtn.hidden = false;
    setStatus('AI 正在接入…');

    /* AI 模式：11 个环节全部由 AI 生成（人生账本由本地词库定概率，AI 挑重点）。本地内核只算一遍做结构骨架与兜底，
       不拿本地文案当展示内容；等 AI 两组 JSON 回来一次性上屏。 */
    var local = core.run(question);
    if (!local || local.error){
      running = false;
      stopBtn.hidden = true;
      topProgress.classList.add('u-hidden');
      setStatus('内核错误', 'error');
      showError({ title:'本地内核未就绪', lines:[local ? local.error : '未知错误'] });
      return;
    }
    if (currentExtras.length) local.__extra = { items: currentExtras.slice() };
    aiBase = { result: local, scenario: core.scenario(local), sens: core.sensitivity(local) };
    renderAiPending();

    lens = 'full';
    setAiZones(true);
    lensState('full');
    renderLensGrid();
    /* 他以前记下过、并且已到期的复盘：同类题带上，越用越贴他的实际 */
    var lessons = journal.lessonsFor((local.analysis || {}).domain, 3);
    var lessonsKey = aiLessonsKey(lessons);
    var cached = aiFullCacheGet(question, lessonsKey, cfg);
    if (cached && (cached.C || cached.O || cached.M || cached.A || cached.B)){
      var m = (cached.C !== undefined || cached.O !== undefined || cached.M !== undefined)
        ? aiFull.merge(cached.C, cached.O, cached.M, aiBase)
        : aiFull.merge(cached.A, cached.B, undefined, aiBase);
      if (cached.runs) m.result.__runs = cached.runs;
      if (cached.lessons && cached.lessons.length) m.result.__exp = cached.lessons;
      if (cached.loop) m.result.__loop = cached.loop;
      applyAiMerge(m);
      setThinkChip('');
      var cachedCtx = cached.C ? aiFull.coreText(cached.C, aiBase) : '';
      var cachedRep = (cached.C && cachedCtx) ? aiFullReportGet(question, cachedCtx, cfg) : '';
      if (cachedRep && restoreLens('full', cachedRep, cachedCtx)){
        /* 报告也是上次那一份：这一轮一次 AI 都没调 */
        setStatus('AI 已生成全部环节（沿用上次结果，这次没再调 AI）', 'done');
        running = false;
        stopBtn.hidden = true;
        topProgress.classList.add('u-hidden');
        if (typeof prefetchRest === 'function') prefetchRest();
      } else {
        setStatus('AI 已生成全部环节（沿用上次的缓存）', 'done');
        startLens('full', true, null, cachedCtx);
      }
    } else {
      /* 报告镜头等第 1 步（定结论）回来再起笔：它需要拿到 AI 定下的四条路和概率，
         否则报告会和下面的结论卡各说各话 */
      lastResult = local;
      startAiFull(question, cfg, function(ctx){
        startLens('full', true, null, ctx || '');
      }, lessons);
    }
  }

  /* ---------- 回访记完结果：把这一局写成一条「经验」 ----------
     用户自己补的那句优先；没补就先本地兜底一句，再悄悄请 AI 改写成能直接用上的提醒 */
  var lessonBusy = {};
  function makeDueLesson(rec){
    if (!rec) return;
    if (rec.note){ journal.setLesson(rec.id, rec.note); return; }
    var fb = '上次「' + String(rec.q || '').slice(0, 20) + '」最后' + (rec.outcome === 'good' ? '成了' : '没成') +
      '，当时看好「' + String(rec.verdict || '—').slice(0, 26) + '」。';
    journal.setLesson(rec.id, fb);
    var cfg = loadConfig();
    if (!cfg.apiKey || lessonBusy[rec.id]) return;
    lessonBusy[rec.id] = true;
    var bridge = new AIBridge();
    var system = '你是「耐良」的复盘助手。用户之前把一个纠结的决定记了下来，现在到期回来给了结果。' +
      '请据此写一条他下次能直接用上的经验（≤45 字），只输出一个 JSON 对象：{"lesson":"…"}。' +
      '要求：说人话；落到具体的事；写「下次这类事该先看什么 / 先做什么」；不写「具体情况具体分析」这类空话。';
    var user = '当时的问题：' + rec.q + '\n当时的结论：' + (rec.verdict || '') +
      '\n他当时打算：' + (rec.plan || '') + '\n到期结果：' + (rec.outcome === 'good' ? '成了' : '没成');
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: 'high', json: true,
      systemPrompt: system, question: user,
      onDelta: function(t){ acc += t; },
      onError: function(){ lessonBusy[rec.id] = false; },
      onDone: function(){
        lessonBusy[rec.id] = false;
        var t = '';
        try { var o = JSON.parse(acc); if (o && typeof o.lesson === 'string') t = o.lesson.replace(/\s+/g, ' ').trim(); } catch (e){}
        if (t && t.length >= 6) journal.setLesson(rec.id, t);
      }
    });
  }

  /* ---------- 追问窗口：超过 10 条就把最早几轮折叠，避免越聊越贵、越聊越偏 ---------- */
  function trimChatWindow(hist){
    var sys = (hist[0] && hist[0].role === 'system') ? hist[0] : null;
    var rest = sys ? hist.slice(1) : hist.slice();
    var MAX = 10;
    if (rest.length <= MAX) return hist;
    var drop = rest.slice(0, rest.length - MAX);
    var keep = rest.slice(rest.length - MAX);
    var qs = [], nQ = 0;
    drop.forEach(function(m){
      if (m.role !== 'user' || !m.content) return;
      if (String(m.content).indexOf('（更早的 ') === 0) return;
      nQ++;
      if (qs.length < 2) qs.push(String(m.content).replace(/\s+/g, ' ').slice(0, 18));
    });
    var note = { role: 'user', content: '（更早的 ' + (nQ || '几') + ' 轮对话已折叠' +
      (qs.length ? '；用户问过：' + qs.map(function(x){ return '「' + x + '」'; }).join('') : '') + '）' };
    var out = [];
    if (sys) out.push(sys);
    out.push(note);
    return out.concat(keep);
  }

  /* ---------- 追问（跟着当前视角的上下文走） ---------- */
  var fuBusy = false;
  function sendFollowup(){
    if (running || fuBusy) return;
    var q = (followupInput.value || '').trim();
    if (!q) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }

    var st = lensState(lens);
    if (!st.chat) st.chat = [];
    chatHistory = st.chat;

    var u = document.createElement('div');
    u.className = 'fu-msg fu-msg--user';
    u.textContent = q;
    followupThread.appendChild(u);
    followupInput.value = '';
    followupInput.style.height = '';
    followupThread.scrollTop = followupThread.scrollHeight;

    var ctx = (lastResult && !lastResult.error) ? core.aiContext(lastResult) : '';
    var system = lenses.followupSystem(ctx, currentQuestion);
    if (!chatHistory.length || chatHistory[0].role !== 'system'){
      chatHistory.unshift({ role:'system', content:system });
    } else {
      chatHistory[0] = { role:'system', content:system };
    }
    chatHistory.push({ role:'user', content:q });
    var trimmed = trimChatWindow(chatHistory.slice());
    if (trimmed.length !== chatHistory.length){
      chatHistory.length = 0;
      trimmed.forEach(function(m){ chatHistory.push(m); });
    }

    fuBusy = true;
    followupSend.disabled = true;
    setStatus('AI 正在回应…');
    var acc = '';
    var aiMsg = document.createElement('div');
    aiMsg.className = 'fu-msg fu-msg--ai md';
    followupThread.appendChild(aiMsg);
    var scheduled = false;
    var bridge = new AIBridge();

    bridge.stream({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      effort: supportEffort(cfg),
      maxTokens: 16384,
      messages: chatHistory.slice(),
      systemPrompt: system,
      onStatus: function(t){ setStatus(t); },
      onDelta: function(text){
        acc += text;
        if (!scheduled){
          scheduled = true;
          requestAnimationFrame(function(){
            scheduled = false;
            aiMsg.innerHTML = md.render(acc);
            followupThread.scrollTop = followupThread.scrollHeight;
          });
        }
      },
      onDone: function(){
        fuBusy = false;
        followupSend.disabled = false;
        chatHistory.push({ role:'assistant', content:acc });
        st.fuHTML = followupThread.innerHTML;
        setStatus('追问完成', 'done');
        aiMsg.innerHTML = md.render(acc);
      },
      onError: function(info){
        fuBusy = false;
        followupSend.disabled = false;
        if (info.type === 'abort'){
          setStatus('已停止', 'stopped');
          if (acc) chatHistory.push({ role:'assistant', content:acc });
        } else {
          setStatus('出错了', 'error');
          aiMsg.textContent = '回应失败：' + info.title;
        }
      }
    });
  }
