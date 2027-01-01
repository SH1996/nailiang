/* ===== ui/09-navigation.js · 镜头切换、路径聚焦、分节文案与总渲染 ===== */
  /* ---------- 镜头切换：有缓存直接秒开，没有就插队生成 ---------- */
  function setLens(next){
    if (!next) return;
    if (fuBusy){ setStatus('等这次追问回应完再换视角', 'stopped'); return; }
    if (lens === next.id && lensState(lens).state !== 'error') return;

    var prev = lensStore[lens];
    if (prev) prev.fuHTML = followupThread.innerHTML;

    lens = next.id;
    var st = lensState(lens);
    chatHistory = st.chat || [];
    followupThread.innerHTML = st.fuHTML || '';
    renderLensGrid();
    renderReportForLens();
    scrollToSection('secReport');

    if (mode !== 'ai' || !lastResult) return;
    if (st.state === 'done'){ setStatus('已切到 · ' + next.label, 'done'); return; }
    if (st.state === 'streaming'){ setStatus('这个视角还在生成，先看已有部分', 'running'); return; }
    st.state = 'idle';
    enqueueLens(lens, true);
    pumpQueue();
    setStatus('正在生成 · ' + next.label);
  }

  function setAiZones(show){
    lensBar.hidden = !show;
    if (lensStatus) lensStatus.hidden = !show;
    if (kernelDivider) kernelDivider.hidden = !show;
    followupZone.hidden = !show;
    if (followupSuggest && !show){ followupSuggest.hidden = true; followupSuggest.innerHTML = ''; }
    var jf = $('jumpFollowup'); if (jf) jf.hidden = !show;
    if (secDeep) secDeep.hidden = !show;
    if (!show){
      if (reasonBox) reasonBox.hidden = true;
      if (drillBox) drillBox.hidden = true;
    } else {
      renderDeep();
    }
  }

  function renderLensGrid(){
    var list = lenses.list();
    var h = '';
    list.forEach(function(l){
      var on = l.id === lens;
      var st = lensStore[l.id];
      var dot = '';
      if (mode === 'ai' && st){
        if (st.state === 'streaming') dot = '<span class="lens-card__dot lens-card__dot--live" aria-label="生成中"></span>';
        else if (st.state === 'error') dot = '<span class="lens-card__dot lens-card__dot--err" aria-label="失败"></span>';
      }
      h += '<button type="button" class="lens-card' + (on ? ' is-active' : '') +
           '" role="tab" aria-selected="' + (on ? 'true' : 'false') + '"' +
           ' data-action="lens" data-lens="' + l.id + '">' +
           '<span class="lens-card__icon" aria-hidden="true">' + l.icon + '</span>' +
           '<span class="lens-card__name">' + l.label + '</span>' + dot + '</button>';
    });
    lensGrid.innerHTML = h;
    var cur = lenses.get(lens);
    if (lensHint) lensHint.textContent = cur ? cur.desc : '';
    updatePrefetchBtn();
  }

  /* ---------- 章节定位：只做滚动，不再有右侧目录弹窗 ---------- */
  function scrollToSection(id){
    var el = $(id);
    if (!el) return;
    var top = el.getBoundingClientRect().top - resultContent.getBoundingClientRect().top + resultContent.scrollTop - 10;
    resultContent.scrollTop = Math.max(0, top);
    follow = false;
  }
  /* 兼容旧调用：目录已移除 */
  function renderJumpBar(){}
  function openNav(){}
  function closeNav(){}

  /* ---------- 推演与对弈：多路径聚焦（情景 + 往后看 + 对弈同一节） ---------- */
  function simScenarioFor(idx){
    if (!lastResult) return null;
    var baseIdx = (lastResult.prob && typeof lastResult.prob.bestIdx === 'number') ? lastResult.prob.bestIdx : 0;
    if (idx === baseIdx && lastScenario) return lastScenario;
    try { return core.scenario(lastResult, idx); } catch (e) { return lastScenario; }
  }
  function renderSimFocus(){
    var box = $('simFocus');
    if (!box || !lastResult || !Array.isArray(lastResult.paths)) return;
    var paths = lastResult.paths;
    var cur = Math.max(0, Math.min(paths.length - 1, chainFocus || 0));
    var h = '<div class="sim-pick" role="tablist" aria-label="选择一条路查看后续">' +
      '<span class="sim-pick__lab">选一条路看后续</span><div class="sim-pick__items">';
    paths.forEach(function(x, i){
      h += '<button type="button" class="sim-pick__item' + (i === cur ? ' is-active' : '') +
        '" role="tab" aria-selected="' + (i === cur ? 'true' : 'false') + '"' +
        ' data-action="simFocus" data-index="' + i + '">' +
        '<b>' + esc(x.id) + '</b><span>' + esc(x.t) + '</span></button>';
    });
    h += '</div></div>';
    box.innerHTML = h;
  }
  function renderSim(){
    if (!lastResult) return;
    var idx = Math.max(0, Math.min((lastResult.paths || []).length - 1, chainFocus || 0));
    renderSimFocus();
    var sc = simScenarioFor(idx);
    var active = null;
    if (sc && typeof scenTab === 'number' && scenTab >= 0 && scenTab < sc.scenarios.length) active = scenTab;
    $('pane-scenario').innerHTML = sc ? viz.scenarioBoard(sc, lastResult, idx, active) : vizEmpty('情景分析未就绪');
    $('pane-chain').innerHTML = viz.chainTimeline(lastResult, idx, sc);
  }

  /* 小节标题也按问法微调：二选一不叫「四条路」，找原因不叫「要不要做」 */
  function adaptSectionCopy(res){
    var a = res && res.analysis, syn = (a && a.syntax) || {};
    var kind = syn.kind || 'binary';
    function setCopy(secId, title, sub){
      var sec = $(secId);
      if (!sec) return;
      var t = sec.querySelector('.rsec__title, .gblock__title');
      var s = sec.querySelector('.rsec__sub, .gblock__sub');
      if (t && title) t.textContent = title;
      if (s && sub) s.textContent = sub;
    }
    var defProb = ['哪条路更靠得住', '从最稳妥的排到最不稳妥的，先看第一名。'];
    var defScen = ['往好处想，往坏处想', '走出这一步，后面大体有三种局面：顺利、不温不火、不顺。'];
    var defChain = ['往后看几步', '一步出去，会分出三种情况；每种情况该怎么办，都写好了。'];
    var defSig = ['现在做什么，之后盯什么', '今天做三件，之后盯住两条信号。打勾会记在这台设备上。'];
    if (kind === 'choice'){
      setCopy('secProb', '两边哪边更靠得住', '你选的两边，加上「先不选」和「第三条路」，从最稳妥的排起。');
      setCopy('secScenario', '选了之后，最好的情况和最坏的情况', defScen[1]);
      setCopy('secChain', '选了之后，局面会怎么变', '一步出去，会分出三种情况；换一边看，变化也跟着换。');
      setCopy('secSignals', defSig[0], defSig[1]);
    } else if (kind === 'howmuch'){
      setCopy('secProb', '投多少更靠得住', '先小笔试、分两笔、一次投到位、先不投，从最稳妥的排起。');
      setCopy('secScenario', '按最稳妥的那档投，最好的情况和最坏的情况', defScen[1]);
      setCopy('secChain', '投下去之后，局面会怎么变', defChain[1]);
      setCopy('secSignals', defSig[0], defSig[1]);
    } else if (kind === 'diagnose'){
      setCopy('secProb', '哪种做法更管用', '先找漏点、只改一样、照着做、换环境，从最管用的排起。');
      setCopy('secScenario', '先做最管用的那一步，最好的情况和最坏的情况', defScen[1]);
      setCopy('secChain', '先做哪一步，之后会怎样', defChain[1]);
      setCopy('secSignals', '接下来做什么，盯什么', defSig[1]);
    } else if (kind === 'howtalk'){
      setCopy('secProb', '哪种谈法更靠得住', '先想替代方案、先开条件、用条件换条件、谈不拢就走，从最稳妥的排起。');
      setCopy('secScenario', '先按最稳妥的说法开口，最好的情况和最坏的情况', defScen[1]);
      setCopy('secChain', '先开哪句口，之后局面怎么变', '一步出去，会分出三种情况；换一种说法，变化也跟着换。');
      setCopy('secSignals', defSig[0], defSig[1]);
    } else if (kind === 'when'){
      setCopy('secProb', '现在动还是再等等，哪个更稳', '稳住、小步试、按计划走、再多看看，从最稳妥的排起。');
      setCopy('secScenario', '按最稳妥的时机走，最好的情况和最坏的情况', defScen[1]);
      setCopy('secChain', '现在先走哪一步，之后局面怎么变', defChain[1]);
      setCopy('secSignals', defSig[0], defSig[1]);
    } else {
      setCopy('secProb', defProb[0], defProb[1]);
      setCopy('secScenario', defScen[0], defScen[1]);
      setCopy('secChain', defChain[0], defChain[1]);
      setCopy('secSignals', defSig[0], defSig[1]);
    }
  }

  function renderAllViz(){
    if (!lastResult) return;
    adaptSectionCopy(lastResult);
    // 概率视图（并入全局）
    $('pane-prob').innerHTML = viz.probChart(lastResult);
    // 风险雷达（并入全局）
    renderRadar();
    // 情景 + 推演（合并成「推演与对弈」）
    renderSim();
    // 信号看板（并入全局）
    renderSignals();
    // 敏感性（并入全局）+ 试算与补充
    renderSens();
    renderTune();
    // 小店保本算账：只有摆摊/开店类问题才出现
    renderShop();
    // 内核透视（并入全局）
    $('pane-insight').innerHTML = viz.insightCards(lastResult);
    // 人生账本：本地人生大账词库按可能排，和这次决定挂钩
    renderLife();
    // 反例审查：本轮抓到的反例、沉淀的教训与教训库
    renderLoop();
    // 维度分诊：哪些块这次值得先看
    applyTriage();
    // DeepSeek 深挖（仅 AI 模式）
    renderDeep();
    // 对弈（嵌在「推演与对弈」里）
    if (typeof renderChess === 'function') renderChess();
  }
