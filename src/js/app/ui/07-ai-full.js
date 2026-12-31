/* ===== ui/07-ai-full.js · AI 全量生成与合并 ===== */
  /* ---------- AI 全量生成（AI 模式下 10 个环节全部由 AI 写） ----------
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
  function aiFullCacheGet(q){
    try { return JSON.parse(sessionStorage.getItem('nailiang_aifull_v2:__BUILD__:' + aiFullHash(q)) || 'null'); } catch (e){ return null; }
  }
  function aiFullCacheSet(q, data){
    try { sessionStorage.setItem('nailiang_aifull_v2:__BUILD__:' + aiFullHash(q), JSON.stringify(data)); } catch (e){}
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
    ['prob','scenario','chain','radar','signals','sens','insight'].forEach(function(k){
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

  function startAiFull(question, cfg, onCore){
    var parts = aiFull.prompts(question, aiBase);
    var st = { q: question, pending: 0, bridges: [], C: null, O: null, M: null, settled: false, rlen: 0, tick: 0, deep: isDeepCfg(cfg) };
    aiState = st;
    stopBtn.hidden = false;
    setStatus(st.deep ? 'DeepSeek 深度思考中（reasoning_effort: ' + (cfg.effort || 'max') + '）…' : 'AI 正在从结论开始生成…');
    setThinkChip(st.deep ? ('DeepSeek 思考中 · ' + (cfg.effort || 'max')) : 'AI 正在生成…');
    function settle(){
      st.pending--;
      if (st.pending > 0 || st.settled) return;
      st.settled = true;
      if (aiState !== st) return;
      finishAiFull();
    }
    function stage(key, system, user, after){
      st.pending++;
      var bridge = new AIBridge();
      st.bridges.push(bridge);
      var acc = '';
      bridge.stream({
        baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: cfg.effort, json: true,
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
          st[key] = aiFull.parse(acc);
          if (after) after();
          settle();
        },
        onError: function(){
          if (aiState !== st) return;
          st[key] = null;
          if (after) after();
          settle();
        }
      });
    }
    /* 第 1 步：先定结论；成功后把结论交给报告镜头，并并行展开第 2、3 步 */
    stage('C', parts.systemC, parts.userC, function(){
      if (onCore){ try { onCore(aiFull.coreText(st.C, aiBase)); } catch (e) {} }
      var next = aiFull.stagePrompts(question, aiBase, st.C);
      stage('O', next.systemO, next.userO, null);
      stage('M', next.systemM, next.userM, null);
      setStatus('结论已定，正在把路走一遍、把底细补上…');
    });
  }

  function finishAiFull(){
    var st = aiState;
    if (!st || !aiBase) return;
    var merged = aiFull.merge(st.C, st.O, st.M, aiBase);
    applyAiMerge(merged);
    if (!merged.anyAi){
      setStatus('AI 没有返回可用结果 · 已回退本地内核', 'error');
    } else {
      var lst = lensStore[lens];
      if (lst && lst.state === 'streaming'){
        setStatus('AI 各节已生成，报告还在写…');
      } else {
        setStatus(merged.fallbacks.length ? 'AI 已生成（部分回退本地）' : 'AI 已生成全部环节 · 可继续追问', 'done');
      }
      aiFullCacheSet(st.q, { C: st.C, O: st.O, M: st.M });
    }
    var lst = lensStore[lens];
    if (!(lst && lst.state === 'streaming')) setThinkChip('');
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
    /* 第二意见：本地模型独立算过一遍，把两组数字的差摆出来 */
    if (m.result && aiBase && aiBase.result && aiBase.result.prob){
      var lp = aiBase.result.prob, lpaths = aiBase.result.paths || [];
      m.result.__localEcho = {
        localIds: lpaths.map(function(x){ return x.id; }),
        localPosteriors: (lp.posteriors || []).slice(),
        localBestIdx: lp.bestIdx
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
