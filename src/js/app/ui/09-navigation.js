/* ===== ui/09-navigation.js · 镜头切换、章节定位、分节跳转与维度分诊 ===== */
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

  /* ---------- 章节定位 ---------- */
  function scrollToSection(id){
    var el = $(id);
    if (!el) return;
    var top = el.getBoundingClientRect().top - resultContent.getBoundingClientRect().top + resultContent.scrollTop - 10;
    resultContent.scrollTop = Math.max(0, top);
    follow = false;
    markJumpActive(id);
  }

  /* ---------- 分节跳转栏 ---------- */
  var JUMP_SECTIONS = [
    { id:'verdictCard', label:'结论' },
    { id:'secReport', label:'全局' },
    { id:'secProb', label:'比先后' },
    { id:'secScenario', label:'最好最坏' },
    { id:'secShop', label:'算账' },
    { id:'secChain', label:'往后看' },
    { id:'secRadar', label:'代价' },
    { id:'secSignals', label:'做什么' },
    { id:'secSens', label:'会变的' },
    { id:'secInsight', label:'怎么想的' },
    { id:'secLife', label:'人生账' },
    { id:'secLoop', label:'反例' }
  ];
  /* 当前可跳转章节（AI 模式末尾多一个「追问」） */
  function jumpList(){
    var list = JUMP_SECTIONS.filter(function(sec){
      var el = $(sec.id);
      return !(el && el.hidden);
    });
    if (mode === 'ai') list.push({ id:'followupZone', label:'追问' });
    return list;
  }
  var navActiveId = 'verdictCard';
  /* 正文小节从 01 开始编号（结论卡不算小节）：胶囊的编号跟正文保持一致，
     结论卡记作 00，其余按可见小节依次 01、02……，不再整体比正文大一号。 */
  function jumpNo(list, idx){
    if (list[idx] && list[idx].id === 'verdictCard') return '00';
    var n = 0;
    for (var i = 0; i <= idx; i++){
      if (list[i] && list[i].id !== 'verdictCard') n++;
    }
    return ('0' + n).slice(-2);
  }
  function renderJumpBar(){
    if (!fabNav) return;
    var list = jumpList();
    var h = '';
    list.forEach(function(s, i){
      h += '<button type="button" class="fab-item" data-action="navPick" data-target="' + s.id + '">' +
           '<span class="fab-item__n">' + jumpNo(list, i) + '</span>' +
           '<span class="fab-item__t">' + s.label + '</span></button>';
    });
    if (fabList) fabList.innerHTML = h;
    fabNav.hidden = false;
    markJumpActive(navActiveId);
  }
  function markJumpActive(id){
    navActiveId = id;
    var list = jumpList();
    var idx = 0;
    for (var i = 0; i < list.length; i++){ if (list[i].id === id){ idx = i; break; } }
    if (fabNum) fabNum.textContent = jumpNo(list, idx);
    if (fabName) fabName.textContent = (list[idx] && list[idx].label) || '';
    if (fabList){
      var items = fabList.querySelectorAll('.fab-item');
      for (var k = 0; k < items.length; k++) items[k].classList.toggle('is-active', items[k].getAttribute('data-target') === id);
    }
  }
  function openNav(){
    if (!fabNav) return;
    renderJumpBar();
    fabNav.classList.add('is-open');
    fabMenu && fabMenu.classList.add('is-open');
    fabCatcher && fabCatcher.classList.add('is-open');
  }
  function closeNav(){
    fabNav && fabNav.classList.remove('is-open');
    fabMenu && fabMenu.classList.remove('is-open');
    fabCatcher && fabCatcher.classList.remove('is-open');
  }
  /* 在胶囊上上下滑动 → 上一章 / 下一章 */
  (function bindFabSwipe(){
    if (!fabPill) return;
    var sy = null, moved = false;
    fabPill.addEventListener('touchstart', function(e){
      if (e.touches.length !== 1) return;
      sy = e.touches[0].clientY; moved = false;
    }, { passive:true });
    fabPill.addEventListener('touchmove', function(e){
      if (sy === null || !e.touches.length) return;
      if (Math.abs(e.touches[0].clientY - sy) > 5) moved = true;
    }, { passive:true });
    fabPill.addEventListener('touchend', function(e){
      if (sy === null) return;
      var dy = (e.changedTouches && e.changedTouches.length) ? (e.changedTouches[0].clientY - sy) : 0;
      sy = null;
      if (!moved || Math.abs(dy) < 14) return;  /* 没滑动 = 点击，交给 navToggle */
      var list = jumpList();
      var idx = 0;
      for (var i = 0; i < list.length; i++){ if (list[i].id === navActiveId){ idx = i; break; } }
      var ni = idx + (dy < 0 ? 1 : -1);
      if (ni >= 0 && ni < list.length) scrollToSection(list[ni].id);
    }, { passive:true });
  })();

  /* 小节标题也按问法微调：二选一不叫「四条路」，找原因不叫「要不要做」 */
  function adaptSectionCopy(res){
    var a = res && res.analysis, syn = (a && a.syntax) || {};
    var kind = syn.kind || 'binary';
    function setCopy(secId, title, sub){
      var sec = $(secId);
      if (!sec) return;
      var t = sec.querySelector('.rsec__title');
      var s = sec.querySelector('.rsec__sub');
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
    // 概率视图
    $('pane-prob').innerHTML = viz.probChart(lastResult);
    // 风险雷达
    renderRadar();
    // 推演时间线
    $('pane-chain').innerHTML = viz.chainTimeline(lastResult, chainFocus, lastScenario);
    // 情景
    $('pane-scenario').innerHTML = lastScenario ? viz.scenarioBoard(lastScenario, lastResult) : vizEmpty('情景分析未就绪');
    // 信号看板
    renderSignals();
    // 敏感性
    renderSens();
    // 小店保本算账：只有摆摊/开店类问题才出现
    renderShop();
    // 内核透视
    $('pane-insight').innerHTML = viz.insightCards(lastResult);
    // 人生账本：本地人生大账词库按可能排，和这次决定挂钩
    renderLife();
    // 反例审查：本轮抓到的反例、沉淀的教训与教训库
    renderLoop();
    // 维度分诊：哪些节这次值得先看
    applyTriage();
    // DeepSeek 深挖（仅 AI 模式）
    renderDeep();
  }
