/* ===== ui/10-render.js · 结果渲染、可视化、信号与敏感性 ===== */
  /* ---------- 维度分诊：按需出场 ----------
     每节头部加一条「本次重点 / 这次没触发」；没被触发的节默认收起内容，
     点「展开看看」再展开。id 与数据都不变，只是先不摆出来。 */
  var TRIAGE_SEC = {
    report:'secReport', prob:'secProb', scenario:'secScenario', chain:'secChain',
    radar:'secRadar', signals:'secSignals', sens:'secSens', insight:'secInsight'
  };

  function triageBarOf(sec){
    var kids = sec.children;
    for (var i = 0; i < kids.length; i++){
      if (kids[i].classList && kids[i].classList.contains('triage')) return kids[i];
    }
    return null;
  }

  function applyTriage(){
    if (!lastResult) return;
    var t = null;
    var aiMap = (mode === 'ai' && aiTriage && aiTriage.map) ? aiTriage.map : null;
    if (aiMap){
      t = { map: aiMap };
    } else {
      try { t = core.triage(lastResult, lastScenario, lastSens); } catch (e) { t = null; }
    }
    if (!t || !t.map) return;
    Object.keys(TRIAGE_SEC).forEach(function(key){
      var sec = $(TRIAGE_SEC[key]);
      if (!sec) return;
      var item = t.map[key];
      if (!item) return;
      var head = sec.querySelector('.rsec__head');
      var bar = triageBarOf(sec);
      if (!bar){
        bar = document.createElement('div');
        if (head && head.parentNode === sec) head.insertAdjacentElement('afterend', bar);
        else sec.insertBefore(bar, sec.firstChild);
      }
      var srcLabel = '本地', srcCls = '';
      if (mode === 'ai'){
        var fb = aiSectionFallback[key];
        if (key === 'report'){
          /* 报告这一节只由 AI 镜头流式生成，不参与本地兜底 */
          srcLabel = 'AI 生成';
          srcCls = ' triage--ai';
        } else if (fb){
          srcLabel = '本地兜底';
          srcCls = ' triage--fallback';
        } else if (aiMap){
          srcLabel = 'AI 生成';
          srcCls = ' triage--ai';
        } else if (aiAny){
          /* 各节正文是 AI 的，但分诊说明没拿到，退回本地分诊 */
          srcLabel = 'AI 正文 · 本地点评';
          srcCls = ' triage--ai';
        } else {
          srcLabel = '本地兜底';
          srcCls = ' triage--fallback';
        }
      }
      bar.className = 'triage triage--' + (item.quiet ? 'quiet' : 'focus') + srcCls;
      bar.setAttribute('data-triage', key);
      bar.innerHTML = '<span class="triage__tag">' + (item.quiet ? '这次关系不大' : '先看这个') + '</span>' +
        '<span class="triage__reason">' + esc(item.reason) + '</span>' +
        '<span class="triage__src" data-src>' + srcLabel + '</span>' +
        (item.quiet ? '<button type="button" class="triage__fold" data-action="triageToggle" data-sec="' + sec.id +
          '" aria-expanded="false">展开看看</button>' : '');
      sec.classList.toggle('is-quiet', !!item.quiet);
      sec.classList.remove('is-open');
    });
  }

  function renderRadar(){
    if (!lastResult) return;
    $('pane-radar').innerHTML = viz.riskRadar(lastResult, radarFocus);
  }

  function renderSignals(){
    if (!lastResult) return;
    // 按问题隔离勾选状态
    var key = String(currentQuestion).slice(0, 40);
    if (signalKeyForQuestion !== key){
      signalKeyForQuestion = key;
      var all = loadSignals();
      signalChecked = all[key] || {};
    }
    $('pane-signals').innerHTML = viz.signalBoard(lastResult, signalChecked);
  }

  /* ---------- 人生账本：本地大账词库（AI 模式由 AI 挑重点） ---------- */
  function renderLife(){
    var pane = $('pane-life');
    if (!pane) return;
    pane.innerHTML = (lastResult && lastResult.life && lastResult.life.items)
      ? viz.lifeBoard(lastResult.life)
      : '<div class="viz-empty"><div class="viz-empty__icon">◌</div>人生账本还没准备好</div>';
  }

  function renderSens(){
    if (!lastResult) return;
    if (sensLive === null){
      // 现状：直接用基线结果
      sensLive = { paths:lastResult.paths, posteriors:lastResult.prob.posteriors.slice(), bestIdx:lastResult.prob.bestIdx };
    }
    $('pane-sens').innerHTML = viz.sensitivityPanel(lastSens, sensLevels, sensLive, lastResult);
  }

  function vizEmpty(msg){
    return '<div class="viz-empty"><div class="viz-empty__icon">◌</div>' + esc(msg) + '</div>';
  }

  function recomputeSens(){
    if (!lastResult) return;
    var r = (mode === 'ai' && lastSens && lastSens.__ai)
      ? aiFull.interpSens(lastSens, sensLevels, lastResult.paths)
      : core.recomputeKnobs(sensLevels);
    if (r && r.posteriors){
      sensLive = { paths:r.paths, posteriors:r.posteriors, bestIdx:r.bestIdx };
      // 只更新实时条，不整块重绘（避免滑块失焦）
      var live = $('pane-sens').querySelector('.sens-live');
      if (live){
        var tmp = document.createElement('div');
        tmp.innerHTML = viz.sensitivityPanel(lastSens, sensLevels, sensLive, lastResult);
        var newLive = tmp.querySelector('.sens-live');
        if (newLive) live.replaceWith(newLive);
      }
    }
  }

  /* ============================================================
     DeepSeek 深挖（界面层）
     慢想 / 深挖（专家会诊·算草稿·假设清单·约束翻转）/ 拆理由 / 排练
     ============================================================ */
  function resetDeep(){
    [deepSlowBridge, deepDigBridge, reasonBridge, drillBridge].forEach(function(b){
      if (b){ try { b.abort(); } catch (e) {} }
    });
    deepSlowBridge = null; deepDigBridge = null; reasonBridge = null; drillBridge = null;
    deepSlow = { state:'idle', reason:'', data:null, err:null };
    deepDig = { state:'idle', data:null, err:null, vals:{} };
    deepAssumed = {};
    reasonSt = { open:false, state:'idle', text:'', data:null, err:null };
    drill = { open:false, state:'idle', role:'', openers:[], tip:'', history:[], round:0, review:null, err:null, draft:'', retry:'' };
    if (paneDeep) paneDeep.innerHTML = '';
    if (reasonBox){ reasonBox.hidden = true; reasonBox.innerHTML = ''; }
    if (drillBox){ drillBox.hidden = true; drillBox.innerHTML = ''; }
    setThinkChip('');
  }

  function renderDeep(){
    if (!paneDeep || mode !== 'ai' || !lastResult) return;
    if (aiState && !aiState.settled){
      paneDeep.innerHTML = '<div class="deep-card"><div class="deep-wait">等主推演落地后，就能让 DeepSeek 再往深想…</div></div>';
      return;
    }
    paneDeep.innerHTML = deep.slowHTML(deepSlow, lastResult) +
      deep.digHTML(deepDig, deepAssumed, lastResult) +
      '<div class="deep-ledger" id="deepLedger">' + esc(ledger.line()) + '</div>';
  }

  /* 花费账本：设置面板 + 深挖区脚的同一行字 */
  function renderLedger(){
    var box = $('ledgerBox');
    if (box){
      var t = ledger.total();
      box.innerHTML = '<div class="ledger-box__top"><span>花费账本</span>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-action="ledgerReset">清零</button></div>' +
        '<div class="ledger-box__line">' + esc(ledger.line()) + '</div>' +
        '<div class="ledger-box__line">累计 ' + (t.calls || 0) + ' 次调用 · 约 ' + ledger.money(t.cost) +
        ' · 输入 ' + ledger.tokens(t['in']) + ' / 输出 ' + ledger.tokens(t.out) + ' tokens' +
        (t.reason ? '（其中思考 ' + ledger.tokens(t.reason) + '）' : '') + '</div>' +
        '<div class="ledger-box__hint">按 DeepSeek 峰时价估算（缓存命中 $0.006 / 未命中 $0.30 / 输出 $1.20 每百万 token，汇率 7.1），不是官方账单。</div>';
    }
    var dl = $('deepLedger');
    if (dl) dl.textContent = ledger.line();
  }
  document.addEventListener('nl-ledger', renderLedger);
