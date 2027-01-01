/* ===== ui/06-run.js · 开始推演、过渡动画、视角状态机与预取 ===== */
  /* ---------- 开始推演 ---------- */
  function startAnalysis(question, opts){
    /* 空输入曾经静默失败：按钮像坏了一样。先明确提示，再聚焦输入框。 */
    if (!question || !String(question).trim()){
      var pe = $('promptError');
      if (pe){ pe.hidden = false; pe.classList.remove('is-shake'); void pe.offsetWidth; pe.classList.add('is-shake'); }
      if ($('promptInput')) $('promptInput').focus();
      return;
    }
    var peOk = $('promptError'); if (peOk) peOk.hidden = true;

    currentQuestion = question;
    currentExtras = collectExtras();
    if (opts && Array.isArray(opts.extra) && opts.extra.length) currentExtras = currentExtras.concat(opts.extra);
    if (!(opts && opts.keepTune)){
      tuneNotes = ''; tuneVars = []; tuneApplied = false;
    }
    loopSearch = { state:'idle', query:'', queries:[], plan:null, phase:'', items:[], error:'', q:'' };
    resetChess();
    var ctaReset = $('chessCta'); if (ctaReset) ctaReset.hidden = true;
    rememberQuestion(question, mode);
    hideSnapshot();
    var cfg = loadConfig();

    if (mode === 'ai' && !cfg.apiKey){
      pendingStart = true;
      openSettings();
      return;
    }

    fullText = '';
    lastResult = null;
    lastScenario = null;
    lastSens = null;
    sensLive = null;
    chatHistory = [];
    radarFocus = 0;
    chainFocus = 0;
    scenTab = null;
    var chessBlkNew = $('chessBlock'); if (chessBlkNew) chessBlkNew.classList.add('is-collapsed');
    sensLevels = {};
    resetLensStore();
    placeholder.style.display = 'block';
    placeholder.textContent = '正在摆盘…';
    verdictCard.hidden = true;
    verdictCard.innerHTML = '';
    copyBtn.hidden = true;
    if (exportBtn) exportBtn.hidden = copyBtn.hidden;
    follow = true;
    topProgress.classList.remove('u-hidden');
    setAiZones(false);
    followupThread.innerHTML = '';
    paneReport.innerHTML = '';
    setReportShell(null, null);
    resultContent.scrollTop = 0;
    setOnlyVerdict(false);
    (function(){
      var shopSec = $('secShop'); if (shopSec) shopSec.hidden = true;
      var shopPane = $('pane-shop'); if (shopPane) shopPane.innerHTML = '';
    })();

    showView('transition');
    setStatus('冷静推演中…');

    /* 词典与人生大账词库可能还在路上：等它们就绪后再播过渡动画（通常空闲预取已经完成，零等待）。
       词库没到不拦推演，只是这次没有人生账本。 */
    ensureDict(function(ok){
      if (!ok){
        topProgress.classList.add('u-hidden');
        setStatus('词典未就绪', 'error');
        showView('result');
        showError({ title:'词典没有加载成功', lines:['本地推演需要 dict.js，请检查网络后重试。'] });
        return;
      }
      ensureLife(function(){
        playTransition(function(){
          showView('result');
          placeholder.style.display = 'none';
          var fullQ = composeQuestion(question, currentExtras);
          if (mode === 'local') runLocal(fullQ);
          else runAI(fullQ, cfg);
        });
      });
    });
  }

  function resetLensStore(){
    Object.keys(lensStore).forEach(function(k){
      var st = lensStore[k];
      if (st && st.bridge){ try { st.bridge.abort(); } catch (e) {} }
    });
    lensStore = {};
    lensQueue = [];
    lensWorkers = 0;
    primaryBridge = null;
    resetAiFull();
    resetDeep();
  }

  /* ---------- 一次结果可渲染 ---------- */
  function afterResultReady(){
    /* 变化树与代价雷达默认落在最可能的那条路上（AI 会重排四条路，最可能的不一定是 A） */
    if (lastResult && lastResult.prob && typeof lastResult.prob.bestIdx === 'number'){
      chainFocus = lastResult.prob.bestIdx;
      radarFocus = lastResult.prob.bestIdx;
    }
    renderAllViz();
    renderVerdict();
    /* 回填最近推演的快照结论；本地与 AI 两条路径都会走到这里 */
    var sv = snapshotVerdictText(lastResult);
    if (sv && currentQuestion) updateRecentVerdict(currentQuestion, sv, mode);
    /* 自动写入云端历史（仅当用户在设置里配了 Token） */
    var full = buildShareText();
    cloudAppend(currentQuestion, full || sv, mode);
    updateChessCta();
  }

  function renderVerdict(){
    if (!lastResult) return;
    verdictCard.innerHTML = viz.verdict(lastResult);
    verdictCard.hidden = false;
    var pinned = journal.list().filter(function(x){ return x.q === currentQuestion && !x.outcome; })[0];
    if (pinned){
      var pin = verdictCard.querySelector('[data-action="journalOpen"]');
      if (pin){
        var left = Math.max(0, Math.round((pinned.due - Date.now()) / 86400000));
        pin.textContent = '已记下 · 约 ' + left + ' 天后回访';
        pin.classList.add('is-pinned');
      }
    }
    if (mode !== 'ai'){
      verdictCard.querySelectorAll('[data-ai-only]').forEach(function(el){ el.hidden = true; });
    }
    if (!window.speechSynthesis){
      var sp = verdictCard.querySelector('[data-action="speak"]');
      if (sp) sp.hidden = true;
    }
  }

  /* 只看结论：把 8 节正文收起，只留结论卡；再点一次展开。
     收起时章节导航胶囊也一起藏掉，免得跳到一个已经不在的小节。 */
  function setOnlyVerdict(on){
    on = !!on;
    resultContent.classList.toggle('only-verdict', on);
    document.body.classList.toggle('only-verdict-mode', on);
    var btns = resultContent.querySelectorAll('[data-action="onlyVerdict"]');
    for (var i = 0; i < btns.length; i++){
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      btns[i].textContent = on ? '展开完整推演' : '收起长报告 · 只看结论';
    }
    if (on) resultContent.scrollTop = 0;
  }
  function toggleOnlyVerdict(){
    setOnlyVerdict(!resultContent.classList.contains('only-verdict'));
  }

  /* ---------- 报告外壳：视角名只在选中的 chip 上出现一次 ---------- */
  function setReportShell(meta, st){
    if (!reportTitle) return;
    reportTitle.textContent = '全局总结';
    reportSub.textContent = mode === 'ai'
      ? '几条路怎么排、代价在哪、今天做什么、什么会改变答案，都收在这一节里。'
      : '几条路各是什么、怎么走，以及代价 / 清单 / 试算 / 推导，都收在这一节里。';
  }

  function renderReportForLens(){
    var st = lensStore[lens];
    var meta = lenses.get(lens);
    if (mode !== 'ai'){ setReportShell(null, null); return; }
    if (!st){ setReportShell(meta, null); return; }
    setReportShell(meta, st);
    if (st.state === 'streaming' && !st.text){
      paneReport.innerHTML = '<div class="skel"><span></span><span></span><span></span><span></span></div>';
      copyBtn.hidden = true;
      if (exportBtn) exportBtn.hidden = copyBtn.hidden;
      return;
    }
    paneReport.innerHTML = md.render(st.text || '');
    copyBtn.hidden = !(st.text || '').trim();
    if (exportBtn) exportBtn.hidden = copyBtn.hidden;
  }

  /* ---------- 视角状态机：每个视角各自缓存、各自上下文 ---------- */
  function lensState(id){
    if (!lensStore[id]){
      lensStore[id] = { state:'idle', text:'', chat:null, bridge:null, err:null, fuHTML:'' };
    }
    return lensStore[id];
  }

  function startLens(id, isPrimary, onFinish, ctxOverride){
    var st = lensState(id);
    if (st.state === 'streaming' || st.state === 'done'){ if (onFinish) onFinish(); return; }
    var cfg = loadConfig();
    if (!cfg.apiKey){ if (onFinish) onFinish(); return; }

    var meta = lenses.get(id) || lenses.get('full');
    var ctx = ctxOverride || ((lastResult && !lastResult.error) ? core.aiContext(lastResult) : '');
    var system = lenses.systemFor(id, ctx);
    var bridge = new AIBridge();

    st.state = 'streaming';
    st.text = '';
    st.err = null;
    st.bridge = bridge;
    st.chat = [{ role:'system', content:system }];
    if (isPrimary) primaryBridge = bridge;

    renderLensGrid();
    if (id === lens){ renderReportForLens(); }

    bridge.stream({
      baseUrl: cfg.baseUrl,
      apiKey: cfg.apiKey,
      model: cfg.model,
      /* 报告是长文重写：默认降到「高」思考并收紧额度（全局 max 也不跟着烧），想打满在设置里开 deepMax */
      effort: supportEffort(cfg),
      maxTokens: 32768,
      question: composeQuestion(currentQuestion, currentExtras),
      systemPrompt: system,
      onStatus: function(t){ if (isPrimary && running) setStatus(t); },
      onReasoning: function(t){
        if (!isPrimary || !running) return;
        st.rlen = (st.rlen || 0) + t.length;
        var now = Date.now();
        if (now - (st.tick || 0) > 150){
          st.tick = now;
          setThinkChip((isDeepCfg(cfg) ? 'DeepSeek 思考中 · ' : 'AI 思考中 · ') + (st.rlen / 1000).toFixed(1) + 'k 字');
        }
      },
      onDelta: function(t){
        st.text += t;
        if (id === lens) scheduleRender();
      },
      onDone: function(){
        st.state = 'done';
        st.bridge = null;
        if (isPrimary && !(aiState && !aiState.settled)) setThinkChip('');
        if (!st.chat) st.chat = [];
        st.chat.push({ role:'assistant', content:st.text });
        /* 报告写完了：按「问题 + 已定结论摘要 + 模型 + 档位」存一份，重推同一道题时连报告也不再调 AI */
        if (id === 'full' && mode === 'ai' && st.text.trim()){
          var rq = (aiState && aiState.q) ? aiState.q : composeQuestion(currentQuestion, currentExtras);
          try { aiFullReportSet(rq, ctx, cfg, st.text); } catch (e) {}
        }
        if (isPrimary){
          var aiStill = !!(mode === 'ai' && aiState && !aiState.settled);
          primaryBridge = null;
          if (aiStill){
            /* 其余几节还在补：别急着说「推演完成」，进度和停止按钮都留着 */
            if (st.text.trim()) setStatus('报告已好，其余几节还在补…');
          } else {
            running = false;
            stopBtn.hidden = true;
            topProgress.classList.add('u-hidden');
            if (st.text.trim()) setStatus('推演完成 · ' + (meta ? meta.label : 'AI'), 'done');
            else setStatus('已结束，但没有内容', 'stopped');
          }
        }
        if (id === lens) renderReportForLens();
        renderLensGrid();
        if (isPrimary && !(mode === 'ai' && aiState && !aiState.settled)) prefetchRest();
        if (onFinish) onFinish();
      },
      onError: function(info){
        st.bridge = null;
        var aiStillErr = !!(mode === 'ai' && aiState && !aiState.settled);
        if (info.type === 'abort'){
          running = false;
          stopBtn.hidden = true;
          topProgress.classList.add('u-hidden');
          primaryBridge = null;
          if (isPrimary) setThinkChip('');
          st.state = st.text.trim() ? 'done' : 'idle';
          /* 报告还没吐字就被停掉：别留下空白，直接摆这份问题对应的本地报告 */
          if (!st.text.trim() && mode === 'ai' && id === 'full' && lastResult && lastResult.markdown){
            st.state = 'done';
            st.text = lastResult.markdown;
          }
          if (st.text.trim() && !st.chat.some(function(m){ return m.role === 'assistant' && m.content === st.text; })){
            st.chat.push({ role:'assistant', content:st.text });
          }
          if (id === lens) renderReportForLens();
          renderLensGrid();
          if (onFinish) onFinish();
          return;
        }
        st.state = 'error';
        st.err = info;
        if (isPrimary && !aiStillErr) setThinkChip('');
        if (id === lens){
          paneReport.innerHTML = '<div class="report-err">这个视角没生成成功：' + esc(info.title) +
            '<br><span>点一下上面的「' + esc(meta ? meta.label : '') + '」可以重试；也可以先看别的视角。</span></div>';
          copyBtn.hidden = true;
          if (exportBtn) exportBtn.hidden = copyBtn.hidden;
        }
        primaryBridge = null;
        if (isPrimary){
          if (!aiStillErr){
            running = false;
            stopBtn.hidden = true;
            topProgress.classList.add('u-hidden');
            setStatus('出错了', 'error');
            showError(info);
          } else {
            /* 报告没写成，但另外两步还在补；等它们回来再收尾，不弹全屏报错打断 */
            setStatus('报告没写成，其余几节还在补…', 'error');
          }
        }
        renderLensGrid();
        if (onFinish) onFinish();
      }
    });
  }

  /* 报告命中缓存：直接把 lens 状态摆成「已完成」，连报告镜头也不再调 AI */
  function restoreLens(id, text, ctx){
    var st = lensState(id);
    if (st.state === 'streaming' || st.state === 'done') return false;
    if (!text || !String(text).trim()) return false;
    var system = lenses.systemFor(id, ctx || '');
    st.state = 'done';
    st.text = String(text);
    st.err = null;
    st.bridge = null;
    st.chat = [{ role:'system', content:system }, { role:'assistant', content:st.text }];
    if (id === lens) renderReportForLens();
    renderLensGrid();
    updatePrefetchBtn();
    return true;
  }

  /* 主视角好了之后，把其余三个排进后台队列（并发 2） */
  function prefetchRest(){
    var cfg = loadConfig();
    if (cfg.prefetch === true){
      lenses.list().forEach(function(l){
        if (l.id === 'full') return;
        var st = lensStore[l.id];
        if (!st || st.state === 'idle' || st.state === 'error') enqueueLens(l.id);
      });
    }
    pumpQueue();
  }

  function enqueueLens(id, front){
    var st = lensStore[id];
    if (st && (st.state === 'streaming' || st.state === 'done')) return;
    var i = lensQueue.indexOf(id);
    if (i !== -1) lensQueue.splice(i, 1);
    if (front) lensQueue.unshift(id); else lensQueue.push(id);
  }

  function pumpQueue(){
    while (lensWorkers < LENS_WORKERS && lensQueue.length){
      var id = lensQueue.shift();
      var st = lensStore[id];
      if (st && (st.state === 'streaming' || st.state === 'done')) continue;
      lensWorkers++;
      startLens(id, false, function(){
        lensWorkers--;
        pumpQueue();
      });
    }
    updatePrefetchBtn();
  }

  function updatePrefetchBtn(){
    if (!lensPrefetch) return;
    var pending = 0, live = 0, done = 0, total = 0;
    lenses.list().forEach(function(l){
      total++;
      var st = lensStore[l.id];
      if (st && st.state === 'done'){ done++; return; }
      if (st && st.state === 'streaming'){ live++; return; }
      if (l.id !== lens) pending++;
    });
    if (lensStatus){
      lensStatus.hidden = mode !== 'ai';
      lensStatus.textContent = '已生成 ' + done + ' / ' + total;
    }
    var show = mode === 'ai' && !!lastResult && (pending > 0 || live > 0);
    lensPrefetch.hidden = !show;
    if (live) lensPrefetch.textContent = '生成中 ' + live + ' 份';
    else if (pending > 0) lensPrefetch.textContent = '补齐其余 ' + pending + ' 个';
  }
