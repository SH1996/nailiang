/* ===== ui/07-ai-full.js · AI 全量生成与合并 ===== */
  /* ---------- AI 全量生成（AI 模式下 11 个环节全部由 AI 写（人生账本的数字与排序来自本地词库）） ----------
     三步：第 1 步定结论（先返回，报告镜头据此起笔）；
     第 2 步走一遍 + 第 3 步补底细 并行，且都带着第 1 步的结论，三处数字自然一致。
     本地内核只提供结构骨架与失败兜底。三步都返回（或失败）后一次性上屏。 */
  var aiBase = null;
  var aiState = null;
  var aiTriage = null;
  var aiFollowups = null;
  var aiFollowupsAi = false;
  var aiSectionFallback = {};
  var aiAny = false;

  function aiFullHash(q){
    var h = 2166136261; q = String(q || '');
    for (var i = 0; i < q.length; i++){ h ^= q.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  /* ---------- 结果缓存（跨会话复用，重推不重复扣费） ----------
     以前只存 sessionStorage：关掉页面再问同一道题，最贵的第 1 步两遍 + 第 2/3 步 + 报告全要重花。
     现在存 localStorage，7 天内有效、最多留 12 条（按时间淘汰），存不下时退回 sessionStorage；
     键里带上模型与思考强度，换了模型 / 档位不会把旧结果当新的；报告正文单独缓一份，
     命中时连报告镜头也不再调 AI。 */
  var AI_CACHE_TTL = 7 * 24 * 3600 * 1000;
  var AI_CACHE_MAX = 12;
  var AI_REP_MAX = 24;
  var AI_CACHE_PREFIX = 'nailiang_aifull_v3:__BUILD__:';
  var AI_REP_PREFIX = 'nailiang_aifull_rep_v1:__BUILD__:';
  function aiCfgTag(cfg){
    return String((cfg && cfg.model) || '') + '|' + String((cfg && cfg.effort) || 'max');
  }
  function aiFullCacheKey(q, extra, cfg){
    return AI_CACHE_PREFIX + aiFullHash(q + (extra ? '||' + extra : '') + '||' + aiCfgTag(cfg));
  }
  function aiRepKey(q, ctx, cfg){
    var c = String(ctx || ''), h = 2166136261;
    for (var i = 0; i < c.length; i++){ h ^= c.charCodeAt(i); h = Math.imul(h, 16777619); }
    return AI_REP_PREFIX + aiFullHash(String(q || '') + '||' + (h >>> 0).toString(36) + '||' + aiCfgTag(cfg));
  }
  function aiStorePick(){
    try {
      localStorage.setItem(AI_CACHE_PREFIX + 'probe', '1');
      localStorage.removeItem(AI_CACHE_PREFIX + 'probe');
      return localStorage;
    } catch (e){
      try { return sessionStorage; } catch (e2){ return null; }
    }
  }
  function aiStoreRead(key){
    var out = null;
    [localStorage, sessionStorage].forEach(function(st){
      if (out) return;
      try {
        var raw = st.getItem(key);
        if (!raw) return;
        var o = JSON.parse(raw);
        if (!o || typeof o !== 'object') return;
        if (!o.ts || Date.now() - o.ts > AI_CACHE_TTL){
          try { st.removeItem(key); } catch (e) {}
          return;
        }
        out = o.d;
      } catch (e) {}
    });
    return out || null;
  }
  function aiStorePrune(st, prefix, max){
    try {
      var keys = [], i, k;
      for (i = 0; i < st.length; i++){ k = st.key(i); if (k && k.indexOf(prefix) === 0) keys.push(k); }
      var now = Date.now();
      keys = keys.filter(function(kk){
        try {
          var o = JSON.parse(st.getItem(kk) || 'null');
          if (o && o.ts && now - o.ts > AI_CACHE_TTL){ st.removeItem(kk); return false; }
        } catch (e) {}
        return true;
      });
      if (keys.length <= max) return;
      keys.sort(function(a, b){
        var ta = 0, tb = 0;
        try { ta = JSON.parse(st.getItem(a)).ts || 0; } catch (e) {}
        try { tb = JSON.parse(st.getItem(b)).ts || 0; } catch (e) {}
        return ta - tb;
      });
      keys.slice(0, keys.length - max).forEach(function(kk){ try { st.removeItem(kk); } catch (e) {} });
    } catch (e) {}
  }
  function aiStoreWrite(key, data){
    var st = aiStorePick();
    if (!st) return;
    try {
      st.setItem(key, JSON.stringify({ ts:Date.now(), d:data }));
      if (st === localStorage){
        var isRep = key.indexOf(AI_REP_PREFIX) === 0;
        aiStorePrune(st, isRep ? AI_REP_PREFIX : AI_CACHE_PREFIX, isRep ? AI_REP_MAX : AI_CACHE_MAX);
      }
    } catch (e) {}
  }
  function aiFullCacheGet(q, extra, cfg){ return aiStoreRead(aiFullCacheKey(q, extra, cfg)); }
  function aiFullCacheSet(q, data, extra, cfg){ aiStoreWrite(aiFullCacheKey(q, extra, cfg), data); }
  function aiFullReportGet(q, ctx, cfg){
    var r = aiStoreRead(aiRepKey(q, ctx, cfg));
    return (r && typeof r.text === 'string') ? r.text : '';
  }
  function aiFullReportSet(q, ctx, cfg, text){
    if (text && String(text).trim()) aiStoreWrite(aiRepKey(q, ctx, cfg), { text:String(text) });
  }
  /* 经验条目变了，缓存也要跟着失效：键里带上这次用到的经验 */
  function aiLessonsKey(lessons){
    return (lessons || []).map(function(x){ return (x && x.id ? x.id : '') + ':' + (x && x.lesson ? x.lesson : ''); }).join('|');
  }
  function resetAiFull(){
    if (aiState && aiState.bridges){
      aiState.bridges.forEach(function(b){ try { b.abort(); } catch (e) {} });
    }
    aiState = null;
    aiBase = null;
    aiTriage = null;
    aiFollowups = null;
    aiFollowupsAi = false;
    aiSectionFallback = {};
    aiAny = false;
  }

  /* AI 模式等待期间不展示本地内容：结论卡与各节先摆占位 */
  function renderAiPending(){
    aiTriage = null;
    aiFollowups = null;
    aiFollowupsAi = false;
    aiSectionFallback = {};
    aiAny = false;
    verdictCard.hidden = false;
    verdictCard.innerHTML = '<div class="verdict verdict--pending">' +
      '<div class="verdict__eyebrow">这次推演的结论</div>' +
      '<div class="ai-pending" aria-hidden="true"><span></span><span></span><span></span><span></span></div>' +
      '<p class="verdict__honest">AI 正在从结论开始逐节生成这次推演…</p></div>';
    ['prob','scenario','chain','radar','signals','sens','insight','life','loop'].forEach(function(k){
      var el = $('pane-' + k);
      if (el) el.innerHTML = '<div class="viz-empty ai-pending-box"><div class="viz-empty__icon">◌</div>AI 正在生成这一节…</div>';
    });
    Object.keys(TRIAGE_SEC).forEach(function(key){
      var sec = $(TRIAGE_SEC[key]);
      if (!sec) return;
      var bar = triageBarOf(sec);
      if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
      sec.classList.remove('is-quiet', 'is-open');
    });
    if (followupSuggest){ followupSuggest.hidden = true; followupSuggest.innerHTML = ''; }
  }

  function isDeepCfg(cfg){
    return !!(cfg && (/deepseek/i.test(String(cfg.model || '')) || /deepseek\.com/i.test(String(cfg.baseUrl || ''))));
  }
  function setThinkChip(text){
    var el = $('thinkChip');
    if (!el) return;
    if (!text){ el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    el.textContent = text;
  }

  function startAiFull(question, cfg, onCore, lessons){
    /* 反例回流：生成前先取生效教训（同类题踩过的坑）压进第 1 步提示词 */
    var loopLessons = [];
    try { if (typeof NLLoop !== 'undefined') loopLessons = NLLoop.lessonsFor(aiBase, question); } catch (e) {}
    var parts = aiFull.prompts(question, aiBase, lessons, loopLessons);
    /* 重题并行算两遍互证（设置里可关）：一致就取平均，不一致再请 AI 定夺 */
    var want = (cfg.verify !== false && aiFull.heavy(question, aiBase)) ? 2 : 1;
    var st = {
      q: question, pending: 0, bridges: [], C: null, O: null, M: null, settled: false, rlen: 0, tick: 0,
      deep: isDeepCfg(cfg), lessons: lessons || [], cfg: cfg,
      meta: { n: want, agree: null, arbitrated: false, review: null },
      loop: {
        lessons: loopLessons, usedIds: loopLessons.map(function(x){ return x.id; }),
        local: [], accepted: [], rejected: [], distilled: [], hunted: false, huntOk: false, mode: 'ai'
      }
    };
    aiState = st;
    try { if (typeof NLLoop !== 'undefined' && loopLessons.length) NLLoop.markUsed(loopLessons); } catch (e) {}
    stopBtn.hidden = false;
    var sup = supportEffort(cfg);
    setStatus(st.deep ? 'DeepSeek 深度思考中（第 1 步 ' + (cfg.effort || 'max') + ' · 其余 ' + sup + '）…' : 'AI 正在从结论开始生成…');
    setThinkChip(st.deep ? ('DeepSeek 思考中 · ' + (cfg.effort || 'max')) : 'AI 正在生成…');

    function settle(){
      st.pending--;
      if (st.pending > 0 || st.settled) return;
      st.settled = true;
      if (aiState !== st) return;
      finishAiFull();
    }
    /* 发一次请求；cb 拿到解析后的 JSON（失败为 null）。不动 pending，由调用方决定何时收尾。
       成本：只有第 1 步第一遍按设置的思考强度打满；第二遍互证 / 走一遍 / 补底细 / 复核 / 定夺
       默认降到「高」并收紧 max_tokens——少想一半、首字更快，质量差异主要在长文报告里看不出来。 */
    function request(system, user, cb, opt){
      var bridge = new AIBridge();
      st.bridges.push(bridge);
      var acc = '';
      opt = opt || {};
      var useEffort = opt.core ? cfg.effort : sup;
      var cap = opt.maxTokens || (opt.core ? 65536 : 32768);
      bridge.stream({
        baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: useEffort, maxTokens: cap, json: true,
        systemPrompt: system, question: user,
        onReasoning: function(t){
          if (aiState !== st) return;
          st.rlen += t.length;
          var now = Date.now();
          if (now - st.tick > 150){
            st.tick = now;
            setThinkChip((st.deep ? 'DeepSeek 思考中 · ' : 'AI 思考中 · ') + (st.rlen / 1000).toFixed(1) + 'k 字');
          }
        },
        onDelta: function(t){ if (aiState === st) acc += t; },
        onDone: function(){
          if (aiState !== st) return;
          cb(aiFull.parse(acc));
        },
        onError: function(){
          if (aiState !== st) return;
          cb(null);
        }
      });
    }

    /* 第 1 步：定结论（按需多算一遍） */
    function launchC(){
      var raw = [], done = 0;
      for (var i = 0; i < want; i++){
        /* 第一遍按设置打满；第二遍互证只是防跑偏，降一档、收紧额度 */
        request(parts.systemC, parts.userC, function(C){
          raw.push(C);
          if (++done < want) return;
          decideC(raw);
        }, i === 0 ? { core: true } : { maxTokens: 16384 });
      }
    }
    function decideC(raw){
      var valid = raw.filter(function(C){ return C && aiFull.coreOk(C, aiBase); });
      if (!valid.length){
        st.meta.n = 0; st.meta.agree = null;
        afterConclusion(null);
        return;
      }
      if (valid.length === 1){
        /* 只有一遍能用（另一遍失败或本来只计划一遍）：不声称「两遍一致」 */
        st.meta.n = 1;
        afterConclusion(valid[0]);
        return;
      }
      if (aiFull.runsAgree(valid, aiBase)){
        st.meta.agree = true;
        afterConclusion(aiFull.combineRuns(valid, aiBase));
        return;
      }
      /* 两遍最可能的不是同一条路：不抛硬币，请 AI 对着两份候选再定夺一次 */
      st.meta.agree = false;
      st.meta.arbitrated = true;
      setStatus('两遍结论不太一样，正在让 AI 再定夺一次…');
      var ap = aiFull.arbiterPrompts(question, aiBase, valid);
      request(ap.system, ap.user, function(A){
        if (A && aiFull.coreOk(A, aiBase)){ st.meta.arbiterOk = true; afterConclusion(A); }
        else { st.meta.arbiterOk = false; afterConclusion(valid[0]); }
      }, { maxTokens: 16384 });
    }
    /* 结论定了 → 本地复核 + 反例审查（本地复算 / 重题请 AI 找反例）→ 有疑点回炉 → 报告起笔 + 并行第 2/3 步
       反例回流的关键一步：找出能推翻结论的真实反例，采信的当审稿意见回炉，
       同时把反例沉淀成教训（写进下一次生成的提示词 + 本地复算规则）。 */
    function afterConclusion(C){
      st.C = C;
      if (!C || !aiFull.coreOk(C, aiBase)){ beginStages(); return; }
      var issues = aiFull.reviewIssues(C, aiBase);
      var loopOn = cfg.counter !== false && cfg.verify !== false && aiFull.heavy(question, aiBase) && typeof NLLoop !== 'undefined';
      var localCounter = [];
      if (loopOn){
        try {
          localCounter = NLLoop.huntLocal(C, aiBase, question);
          st.loop.local = localCounter;
          issues = issues.concat(NLLoop.hardIssues(localCounter));
          if (loopLessons.length) NLLoop.judge(loopLessons, C, aiBase, question);
        } catch (e) {}
      }
      function finishLoop(){
        if (aiState !== st) return;
        if (st.loop.accepted.length){
          try { st.loop.distilled = NLLoop.ingest(st.loop.accepted, aiBase, question); } catch (e) {}
        }
        if (!issues.length){ beginStages(); return; }
        setStatus('本地内核复核提了 ' + issues.length + ' 点，正在让 AI 核对…');
        var rp = aiFull.reviewPrompts(question, aiBase, C, issues);
        request(rp.system, rp.user, function(R){
          if (R && aiFull.coreOk(R, aiBase)){
            st.meta.review = { issues: issues, changed: aiFull.proposalChanged(C, R, aiBase), failed: false };
            st.C = R;
          } else {
            st.meta.review = { issues: issues, changed: false, failed: true };
          }
          beginStages();
        }, { maxTokens: 16384 });
      }
      /* AI 反例审查员：只在重题且没关两遍互证 / 反例审查时调一次，额度收紧；
         找不到反例（或接口失败）都算正常，不拦后续生成 */
      if (loopOn && cfg.apiKey && NLLoop.huntPrompt){
        st.loop.hunted = true;
        setStatus('正在给结论找反例' + (localCounter.length ? '（本地复算已发现 ' + localCounter.length + ' 条）' : '') + '…');
        var hp = NLLoop.huntPrompt(question, aiBase, C);
        request(hp.system, hp.user, function(res){
          if (aiState !== st) return;
          var list = (res && Array.isArray(res.counterexamples)) ? res.counterexamples : [];
          st.loop.huntOk = true;
          var screened = NLLoop.screenAi(list, aiBase, question);
          st.loop.aiCount = list.length;
          st.loop.accepted = localCounter.concat(screened.accepted);
          st.loop.rejected = screened.rejected;
          screened.accepted.forEach(function(c){
            if (c.severity >= 2 && issues.length < 4) issues.push(NLLoop.issueOf(c));
          });
          finishLoop();
        }, { maxTokens: 8192 });
      } else {
        st.loop.accepted = localCounter.slice();
        finishLoop();
      }
    }
    function beginStages(){
      if (onCore){ try { onCore(aiFull.coreText(st.C, aiBase)); } catch (e) {} }
      var next = aiFull.stagePrompts(question, aiBase, st.C);
      st.pending = 2;
      request(next.systemO, next.userO, function(O){ st.O = O; settle(); }, { maxTokens: 32768 });
      request(next.systemM, next.userM, function(M){ st.M = M; settle(); }, { maxTokens: 32768 });
      var m = st.meta;
      setStatus(m.n > 1 && m.agree ? '两遍结论一致，正在把路走一遍、把底细补上…'
        : (m.review ? '照复核意见核对过了，正在把路走一遍、把底细补上…' : '结论已定，正在把路走一遍、把底细补上…'));
    }

    launchC();
  }

  function finishAiFull(){
    var st = aiState;
    if (!st || !aiBase) return;
    var merged = aiFull.merge(st.C, st.O, st.M, aiBase);
    merged.result.__runs = st.meta || null;
    merged.result.__exp = (st.lessons && st.lessons.length) ? st.lessons : null;
    merged.result.__loop = st.loop || null;
    applyAiMerge(merged);
    var lst = lensStore[lens];
    var lensBusy = !!(lst && lst.state === 'streaming');
    if (!merged.anyAi){
      setStatus('AI 没有返回可用结果 · 已回退本地内核', 'error');
    } else if (lensBusy){
      setStatus('AI 各节已生成，报告还在写…');
    } else {
      setStatus(merged.fallbacks.length ? 'AI 已生成（部分回退本地）' : 'AI 已生成全部环节 · 可继续追问', 'done');
      aiFullCacheSet(st.q, { C: st.C, O: st.O, M: st.M, runs: st.meta || null, lessons: st.lessons || [], loop: st.loop || null }, aiLessonsKey(st.lessons), st.cfg);
      /* 报告已好或没在写：整个推演到此真正结束，收起进度与停止按钮 */
      running = false;
      stopBtn.hidden = true;
      topProgress.classList.add('u-hidden');
      setThinkChip('');
      if (typeof prefetchRest === 'function') prefetchRest();
    }
  }

  function applyAiMerge(m){
    lastResult = m.result;
    lastScenario = m.scenario;
    lastSens = m.sens;
    sensLive = null;
    aiTriage = m.triage || null;
    aiFollowups = m.followups || null;
    aiFollowupsAi = !!m.followupsAi;
    aiSectionFallback = {};
    (m.fallbacks || []).forEach(function(k){ aiSectionFallback[k] = true; });
    aiAny = !!m.anyAi;
    /* 第二意见：本地模型独立算过一遍。
       AI 会重写四条路，两边的一条路不一定落在同一个编号上：
       先比较两边第一名的标题是不是同一件事，对不上就只摆本地更看好哪条，不硬说「第一名不同」。 */
    if (m.result && aiBase && aiBase.result && aiBase.result.prob){
      var lp = aiBase.result.prob, lpaths = aiBase.result.paths || [];
      function normTitle(x){ return String(x || '').replace(/[，,。；;、！!？?：:\s「」“”"']/g, ''); }
      function bigrams(x){
        var out = {};
        for (var i = 0; i < x.length - 1; i++) out[x.slice(i, i + 2)] = 1;
        return out;
      }
      function titleDice(a, b){
        a = normTitle(a); b = normTitle(b);
        if (!a || !b) return 0;
        if (a === b) return 1;
        var ba = bigrams(a), bb = bigrams(b), inter = 0, na = 0, nb = 0, k;
        for (k in ba) { na++; if (bb[k]) inter++; }
        for (k in bb) nb++;
        return (na + nb) ? (2 * inter / (na + nb)) : 0;
      }
      var lBest = lpaths[lp.bestIdx] || null;
      var aiBest = (m.result.paths && m.result.prob) ? m.result.paths[m.result.prob.bestIdx] : null;
      var sameTitle = lBest && aiBest ? titleDice(lBest.t, aiBest.t) >= 0.34 : false;
      m.result.__localEcho = {
        localIds: lpaths.map(function(x){ return x.id; }),
        localPosteriors: (lp.posteriors || []).slice(),
        localBestIdx: lp.bestIdx,
        localBestTitle: lBest ? lBest.t : '',
        localBestP: (lp.posteriors && typeof lp.posteriors[lp.bestIdx] === 'number') ? lp.posteriors[lp.bestIdx] : null,
        aligned: sameTitle
      };
    }
    afterResultReady();
    renderFollowupSuggest();
  }

  function renderFollowupSuggest(){
    if (!followupSuggest) return;
    var list = (mode === 'ai' && aiFollowups) ? aiFollowups : null;
    if (!list || !list.length){
      followupSuggest.hidden = true;
      followupSuggest.innerHTML = '';
      return;
    }
    followupSuggest.hidden = false;
    var h = '<span class="followup__suggest-label">' +
      (aiFollowupsAi ? 'AI 帮你拟的追问' : '本地给的追问方向') + '</span>';
    list.forEach(function(q){
      h += '<button type="button" class="followup-chip" data-action="followupChip" data-q="' + esc(q) + '">' + esc(q) + '</button>';
    });
    followupSuggest.innerHTML = h;
  }

  /* ---------- 补充三问：金额/期限、最怕什么、谁受影响 ---------- */
  function collectExtras(){
    var items = [];
    var em = $('extraMoney'), ef = $('extraFear');
    if (em && em.value.trim()) items.push('金额或期限：' + em.value.trim());
    if (ef && ef.value.trim()) items.push('最怕：' + ef.value.trim());
    var picked = [];
    var chips = document.querySelectorAll('#extraWho .extra-chip[aria-pressed="true"]');
    for (var i = 0; i < chips.length; i++) picked.push(chips[i].getAttribute('data-who'));
    if (picked.length) items.push('受影响的人：' + picked.join('、'));
    return items;
  }
  function composeQuestion(q, extras){
    if (!extras || !extras.length) return q;
    return q + '\n（我的补充：' + extras.join('；') + '）';
  }
  function resetExtras(){
    var em = $('extraMoney'), ef = $('extraFear');
    if (em) em.value = '';
    if (ef) ef.value = '';
    document.querySelectorAll('#extraWho .extra-chip').forEach(function(b){ b.setAttribute('aria-pressed', 'false'); });
    var box = $('extraBox'); if (box) box.open = false;
  }
