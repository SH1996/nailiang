/* ===== ui/13-events.js · document 级事件委托 ===== */
  /* ---------- 事件委托：document 级，绝不逐个绑按钮 ---------- */
  document.addEventListener('click', function(e){
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action');

    switch (action){
      case 'hotPick':
        var picked = el.getAttribute('title');
        if (picked){ promptInput.value = picked; promptInput.focus(); }
        break;

      case 'hotRefresh':
        refreshHot(true);
        break;

      case 'recent':
        if (Date.now() - recentSwipeSuppress < 350) break;
        var rowEl = el.closest ? el.closest('.recent-row') : null;
        if (rowEl && rowEl.classList.contains('is-open')){
          rowEl.classList.remove('is-open');
          break;
        }
        var ri = parseInt(el.getAttribute('data-index'), 10);
        var recent = loadRecent();
        if (recent[ri]){
          promptInput.value = recent[ri].q;
          showSnapshot(recent[ri]);
          promptInput.focus();
        }
        break;

      case 'recentDel':
        var di = parseInt(el.getAttribute('data-index'), 10);
        var dlist = loadRecent();
        if (di >= 0 && di < dlist.length){
          var removedQ = dlist[di].q;
          addTomb(removedQ);                 /* 先立墓碑：任何写回路径都别想再加回来 */
          dlist = dlist.filter(function(x){ return x.q !== removedQ; });  /* 按 q 删，防止索引错位删错 */
          writeRecent(dlist);
          var szEl = $('snapshotZone');
          var sqEl = szEl && !szEl.hidden ? szEl.querySelector('.snapshot-card__q') : null;
          if (sqEl && sqEl.textContent === removedQ) hideSnapshot();
          renderRecent();
        }
        break;

      case 'dismissSnapshot': hideSnapshot(); break;

      case 'replayLocal':
        var replayQ = promptInput.value.trim();
        if (replayQ){ setMode('local'); startAnalysis(replayQ); }
        break;

      case 'navToggle':
        if (fabNav && fabNav.classList.contains('is-open')) closeNav(); else openNav();
        break;
      case 'navClose':
        closeNav();
        break;
      case 'navPick':
        closeNav();
        scrollToSection(el.getAttribute('data-target'));
        break;

      case 'mode':
        /* 只有设置面板里有模式按钮，切换即写入默认偏好 */
        setMode(el.getAttribute('data-mode'), true);
        break;

      case 'start':
        startAnalysis(promptInput.value.trim());
        break;

      case 'settings': openSettings(); break;
      case 'closeSettings': closeSettings(); break;

      case 'openCloud':
        /* 打开前先保存设置里当前的 Token/仓库，确保读到最新输入 */
        settingsSave(false);
        closeSettings();
        openCloud();
        break;
      case 'closeCloud': closeCloud(); break;
      case 'cloudReload': cloudLoad(); break;
      case 'cloudFull':
        var fi = parseInt(el.getAttribute('data-i'), 10);
        if (cloudRecords[fi]){
          var fv = $('cloudv' + fi);
          if (fv){ fv.classList.toggle('is-full'); el.textContent = fv.classList.contains('is-full') ? '收起' : '完整查看'; }
        }
        break;
      case 'cloudDel':
        var di = parseInt(el.getAttribute('data-i'), 10);
        if (el.classList.contains('is-armed')){
          var cfgD = loadConfig();
          var next = cloudRecords.filter(function(_, i){ return i !== di; });
          el.textContent = '删除中…';
          cloudRead(cfgD).then(function(r){
            /* 以服务端最新内容为准重新过滤，避免覆盖并发记录 */
            var fresh = (r.records && r.records.length) ? r.records : cloudRecords;
            var target = cloudRecords[di];
            var out = fresh.filter(function(x){ return !(target && x.id === target.id); });
            return cloudWrite(cfgD, out, r.sha);
          }).then(function(){
            cloudRecords = next;
            renderCloud();
          }).catch(function(){
            cloudError = '删除失败：请检查 Token 权限或网络，云端记录未被改动。';
            renderCloud();
          });
        } else {
          document.querySelectorAll('[data-action="cloudDel"]').forEach(function(b){ b.classList.remove('is-armed'); b.textContent = '删除'; });
          el.classList.add('is-armed');
          el.textContent = '再点一次确认';
        }
        break;
      case 'saveSettings': settingsSave(true); break;
      case 'theme': applyTheme(el.getAttribute('data-theme-value'), true); break;

      case 'lens':
        var l = lenses.get(el.getAttribute('data-lens'));
        setLens(l);
        break;

      case 'chainFocus':
      case 'simFocus':
        chainFocus = parseInt(el.getAttribute('data-index'), 10) || 0;
        scenTab = null;
        if (lastResult) renderSim();
        break;

      case 'scenTab':
        scenTab = parseInt(el.getAttribute('data-index'), 10) || 0;
        if (lastResult) renderSim();
        break;

      case 'lifeShowMore':
        var moreList = document.querySelector('#pane-life .life__list:not(.life__list--all)');
        if (moreList){
          var opened = moreList.classList.toggle('is-open');
          el.textContent = opened ? '收起，只看前 4 笔' : ('展开全部 ' + moreList.querySelectorAll('.life__row').length + ' 笔');
        }
        break;

      case 'tuneAddVar':
        collectTuneDOM();
        tuneVars.push({ name:'', value:'' });
        renderTune();
        break;
      case 'tuneDelVar':
        collectTuneDOM();
        tuneVars.splice(parseInt(el.getAttribute('data-idx'), 10) || 0, 1);
        renderTune();
        break;
      case 'tuneRerun':
        runTuneRerun();
        break;

      case 'loopWebSearch':
        runLoopWebSearch();
        break;

      case 'lifeAddOpen':
        lifeCustomOpen = !lifeCustomOpen;
        lifeCustomEdit = '';
        lifeCustomErr = '';
        renderLifeCustom();
        break;
      case 'lifeEdit':
        lifeCustomEdit = el.getAttribute('data-id') || '';
        lifeCustomOpen = true;
        lifeCustomErr = '';
        renderLifeCustom();
        break;
      case 'lifeDel':
        if (typeof NLLife !== 'undefined'){
          NLLife.removeCustom(el.getAttribute('data-id') || '');
          if (lifeCustomEdit === (el.getAttribute('data-id') || '')){ lifeCustomEdit = ''; lifeCustomOpen = false; }
          rebuildLifeFromCustom();
        }
        break;
      case 'lifeSave':
        saveLifeCustom(el.getAttribute('data-id') || '');
        break;
      case 'lifeCancel':
        lifeCustomOpen = false;
        lifeCustomEdit = '';
        lifeCustomErr = '';
        renderLifeCustom();
        break;

      case 'prefetchAll':
        lenses.list().forEach(function(l){ if (l.id !== 'full') enqueueLens(l.id); });
        pumpQueue();
        setStatus('正在补齐其余视角');
        break;

      case 'radarFocus':
        radarFocus = parseInt(el.getAttribute('data-index'), 10) || 0;
        renderRadar();
        break;

      case 'signalCheck':
        // 由 change 事件处理，这里不重复
        break;

      case 'sensSlide':
        // range 点击也可能触发，读取当前值即可（真正的连续更新在 input 事件里）
        var knob2 = el.getAttribute('data-knob');
        sensLevels[knob2] = parseInt(el.value, 10) || 0;
        recomputeSens();
        break;

      case 'sensReset':
        if (!lastResult) break;
        sensLevels = {};
        sensLive = { paths:lastResult.paths, posteriors:(lastResult.prob.posteriors || []).slice(), bestIdx:lastResult.prob.bestIdx };
        renderSens();
        break;

      case 'followupSend':
        sendFollowup();
        break;

      case 'followupChip':
        followupInput.value = el.getAttribute('data-q') || '';
        sendFollowup();
        break;

      case 'stop':
        if (!running && !(aiState && !aiState.settled)) return;
        clearTransition();
        if (primaryBridge){ try { primaryBridge.abort(); } catch (e) {} }
        if (aiState && !aiState.settled && aiBase){
          var stAbort = aiState;
          aiState = null;
          stAbort.bridges.forEach(function(b){ try { b.abort(); } catch (e) {} });
          /* 已经回来的第 1 步结论别丢：停在第 2/3 步时仍保留 AI 的四条路与判断 */
          var stopMerge = aiFull.merge(stAbort.C, stAbort.O, stAbort.M, aiBase);
          stopMerge.result.__runs = stAbort.meta || null;
          stopMerge.result.__exp = (stAbort.lessons && stAbort.lessons.length) ? stAbort.lessons : null;
          applyAiMerge(stopMerge);
          /* 报告镜头还没起笔或还没出字：直接摆本地报告，不再替用户悄悄发一个新请求 */
          if (mode === 'ai' && lens === 'full'){
            var stFull = lensState('full');
            if (stFull.state === 'idle' || !stFull.text.trim()){
              stFull.state = 'done';
              stFull.text = (lastResult && lastResult.markdown) || '';
              stFull.chat = [];
              stFull.err = null;
              renderLensGrid();
              renderReportForLens();
            }
          }
        }
        running = false;
        topProgress.classList.add('u-hidden');
        stopBtn.hidden = true;
        setThinkChip('');
        setStatus('已停止', 'stopped');
        var stStop = lensStore[lens];
        if (stStop && stStop.text.trim()) copyBtn.hidden = false;
        if (exportBtn) exportBtn.hidden = copyBtn.hidden;
        break;

      case 'back':
        if (running){ clearTransition(); if (primaryBridge){ try { primaryBridge.abort(); } catch (e) {} } running = false; }
        resetLensStore();
        pendingStart = false;
        topProgress.classList.add('u-hidden');
        stopBtn.hidden = true;
        showView('home');
        break;

      case 'newQuestion':
        if (running){ clearTransition(); if (primaryBridge){ try { primaryBridge.abort(); } catch (e) {} } running = false; }
        resetLensStore();
        pendingStart = false;
        fullText = '';
        lastResult = null;
        lastScenario = null;
        lastSens = null;
        paneReport.innerHTML = '';
        verdictCard.hidden = true;
        verdictCard.innerHTML = '';
        setOnlyVerdict(false);
        setAiZones(false);
        promptInput.value = '';
        resetExtras();
        tuneNotes = ''; tuneVars = []; tuneApplied = false;
        lifeCustomOpen = false; lifeCustomEdit = ''; lifeCustomErr = '';
        loopSearch = { state:'idle', query:'', queries:[], plan:null, phase:'', items:[], error:'', q:'' };
        scenTab = null;
        var chessBlkReset = $('chessBlock'); if (chessBlkReset) chessBlkReset.classList.add('is-collapsed');
        topProgress.classList.add('u-hidden');
        stopBtn.hidden = true;
        copyBtn.hidden = true;
        if (exportBtn) exportBtn.hidden = copyBtn.hidden;
        showView('home');
        setTimeout(function(){ promptInput.focus(); }, 120);
        break;

      case 'jumpFollowup':
        scrollToSection('followupZone');
        if (followupInput) setTimeout(function(){ try { followupInput.focus({ preventScroll:true }); } catch (e) {} }, 120);
        break;

      case 'copy': copyResult(); break;
      case 'export': exportResult(); break;
      case 'onlyVerdict': toggleOnlyVerdict(); break;

      /* ---------- DeepSeek 深挖 ---------- */
      case 'deepGo':
        renderDeep();
        scrollToSection('secDeep');
        break;
      case 'deepSlow': deepSlowRun(); break;
      case 'deepDig': deepDigRun(); break;
      case 'deepSlowLow': deepSlowRun('high'); break;
      case 'deepDigLow': deepDigRun('high'); break;
      case 'assumeCheck':
        var aiIdx = parseInt(el.getAttribute('data-i'), 10) || 0;
        deepAssumed[aiIdx] = !deepAssumed[aiIdx];
        renderDeep();
        break;
      case 'ticketOpen': openTicket(); break;
      case 'closeTicket': closeTicket(); break;
      case 'speak': speakVerdict(); break;
      case 'reasonOpen': reasonOpenFn(); break;
      case 'reasonClose': reasonSt.open = false; renderReasonBox(); break;
      case 'reasonRun': reasonRun(); break;
      case 'drillOpen': drillOpenFn(); break;
      case 'drillPick': drillPickFn(parseInt(el.getAttribute('data-i'), 10) || 0); break;
      case 'drillSend': drillSendFn(); break;
      case 'drillReview': drillReviewFn(); break;
      case 'drillClose': drillCloseFn(); break;
      case 'drillRetry':
        if (drill.retry === 'review') drillReviewFn(); else drillOpenFn();
        break;
      case 'journalBetPick':
        journalBetId = el.getAttribute('data-id') || '';
        document.querySelectorAll('#journalBetPaths .bet-path').forEach(function(b){
          var onB = b.getAttribute('data-id') === journalBetId;
          b.classList.toggle('is-on', onB);
          b.setAttribute('aria-pressed', onB ? 'true' : 'false');
        });
        break;
      case 'ledgerReset':
        ledger.reset();
        renderLedger();
        break;

      case 'extraWho':
        var wPressed = el.getAttribute('aria-pressed') === 'true';
        if (el.getAttribute('data-who') === '只有我自己'){
          if (!wPressed){
            document.querySelectorAll('#extraWho .extra-chip').forEach(function(b){
              if (b !== el) b.setAttribute('aria-pressed', 'false');
            });
          }
        } else if (!wPressed){
          var soloChip = document.querySelector('#extraWho .extra-chip[data-who="只有我自己"]');
          if (soloChip) soloChip.setAttribute('aria-pressed', 'false');
        }
        el.setAttribute('aria-pressed', wPressed ? 'false' : 'true');
        break;

      case 'loopToggle':
        if (typeof NLLoop !== 'undefined'){ NLLoop.toggle(el.getAttribute('data-id')); renderLoop(); }
        break;
      case 'loopDel':
        if (typeof NLLoop !== 'undefined'){ NLLoop.remove(el.getAttribute('data-id')); renderLoop(); }
        break;

      case 'journalOpen': openJournal(); break;
      case 'closeJournal': closeJournal(); break;
      case 'journalSave': saveJournal(); break;
      case 'journalDue':
        journalDays = parseInt(el.getAttribute('data-days'), 10) || 30;
        markJournalDays();
        break;

      case 'dueMark':
        var dueId = el.getAttribute('data-id');
        var noteInput = document.querySelector('[data-due-note="' + dueId + '"]');
        var markedRec = journal.mark(dueId, el.getAttribute('data-outcome'), noteInput ? noteInput.value.trim() : '');
        renderDue();
        makeDueLesson(markedRec);
        break;
      case 'dueSnooze':
        journal.snooze(el.getAttribute('data-id'), 14);
        renderDue();
        break;
      case 'journalDel':
        journal.remove(el.getAttribute('data-id'));
        renderDue();
        renderCloud();
        break;

      case 'triageToggle':
        var tsec = $(el.getAttribute('data-sec'));
        if (tsec){
          var topen = tsec.classList.toggle('is-open');
          el.textContent = topen ? '收起' : '展开看看';
          el.setAttribute('aria-expanded', topen ? 'true' : 'false');
        }
        break;

      /* ---------- 对弈模式 ---------- */
      case 'openChess': openChess(); break;
      case 'chessBack': chessBack(); break;
      case 'chessStart': chessStart(); break;
      case 'chessRestart': chessRestart(); break;
      case 'chessPick': chessPick(el.getAttribute('data-style')); break;
      case 'chessSend': chessSend(); break;
      case 'chessRetry': chessRetry(); break;
      case 'chessReview': chessReview(); break;
      case 'chessFinalBack': chessFinalBack(); break;
      case 'chessVerdictRetry': chessVerdictRetry(); break;
      case 'chessAnchorToggle':
        var caEl = $('chessAnchor');
        if (caEl){
          var opened = caEl.classList.toggle('is-open');
          var tg = $('chessAnchorToggle');
          if (tg) tg.textContent = opened ? '收起' : '展开';
        }
        break;

      case 'clearData': clearAllData(); break;

      case 'lifeCity':
        setLifeProfile({ city: el.getAttribute('data-id') });
        break;
      case 'lifeStd':
        setLifeProfile({ std: el.getAttribute('data-id') });
        break;
      case 'lifeStage':
        lifeBrowse.stage = el.getAttribute('data-stage') || '';
        lifeBrowse.page = 1;
        renderLifeBrowse();
        break;
      case 'lifeScope':
        lifeBrowse.scope = el.getAttribute('data-scope') === 'all' ? 'all' : 'prof';
        lifeBrowse.page = 1;
        renderLifeBrowse();
        break;
      case 'lifeMore':
        lifeBrowse.page = (lifeBrowse.page || 1) + 1;
        renderLifeBrowse();
        break;
    }
  });

  /* 信号勾选：change 事件委托 */
  document.addEventListener('change', function(e){
    var el = e.target;
    if (el && el.classList && el.classList.contains('sig-item__cb')){
      var key = el.getAttribute('data-key');
      signalChecked[key] = el.checked;
      saveSignals();
      var label = el.closest('.sig-item');
      if (label) label.classList.toggle('is-checked', el.checked);
    }
  });

  document.addEventListener('input', function(e){
    if (e.target === promptInput){
      var pe = $('promptError'); if (pe && !pe.hidden) pe.hidden = true;
    }
    if (e.target === followupInput){
      followupInput.style.height = 'auto';
      followupInput.style.height = Math.min(e.target.scrollHeight, 120) + 'px';
    }
    if (e.target && e.target.id === 'chessInput'){
      chessAutoGrow(e.target);
    }
    if (e.target && e.target.id && e.target.id.indexOf('shop') === 0){
      var sOut = $('shopOut');
      if (sOut) sOut.innerHTML = viz.shopResult(readShopInputs());
    }
    if (e.target && e.target.classList && e.target.classList.contains('math-in')){
      var mk = e.target.getAttribute('data-key');
      if (mk && deepDig && deepDig.data && deepDig.data.math){
        deepDig.vals[mk] = e.target.value;
        var mo = $('mathOut');
        if (mo) mo.innerHTML = deep.mathOutHTML(deepDig.data.math, deepDig.vals);
      }
    }
    if (e.target && e.target.id === 'drillInput'){
      drill.draft = e.target.value;
      e.target.style.height = 'auto';
      e.target.style.height = Math.min(e.target.scrollHeight || 40, 110) + 'px';
    }
    if (e.target && e.target.id === 'journalBetP'){
      var bv = $('journalBetVal'); if (bv) bv.textContent = e.target.value + '%';
    }
    if (e.target && e.target.id === 'reasonInput'){
      reasonSt.text = e.target.value;
    }
    if (e.target && e.target.getAttribute && e.target.getAttribute('data-action') === 'sensSlide'){
      sensLevels[e.target.getAttribute('data-knob')] = parseInt(e.target.value, 10) || 0;
      recomputeSens();
    }
    if (e.target && e.target.id === 'lifeSearch'){
      lifeBrowse.q = e.target.value || '';
      lifeBrowse.page = 1;
      renderLifeBrowse();
    }
    if (e.target && e.target.id === 'tuneNote'){
      tuneNotes = e.target.value;
    }
    if (e.target && e.target.getAttribute && e.target.getAttribute('data-tune-var')){
      var vi = parseInt(e.target.getAttribute('data-idx'), 10) || 0;
      if (!tuneVars[vi]) tuneVars[vi] = { name:'', value:'' };
      var fld = e.target.getAttribute('data-tune-var');
      if (fld === 'name') tuneVars[vi].name = e.target.value;
      else if (fld === 'value') tuneVars[vi].value = e.target.value;
    }
    if (e.target && (e.target.id === 'lifeCFName' || e.target.id === 'lifeCFLo' || e.target.id === 'lifeCFHi')){
      var le = $('lifeCErr'); if (le) le.hidden = true;
    }
  });

  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape'){
      var tSheet = $('ticketSheet');
      var jSheet = $('journalSheet');
      var cSheet = $('cloudSheet');
      var aSheet = $('auditSheet');
      if (fabNav && fabNav.classList.contains('is-open')) closeNav();
      else if (tSheet && tSheet.classList.contains('is-open')) closeTicket();
      else if (jSheet && jSheet.classList.contains('is-open')) closeJournal();
      else if (cSheet && cSheet.classList.contains('is-open')) closeCloud();
      else if (aSheet && aSheet.classList.contains('is-open') && window.NLAudit){
        NLAudit.close();
      }
      else if (sheet.classList.contains('is-open')) closeSettings();
    }
    if ((e.key === 'Enter' || e.key === ' ') && e.target === fabPill){
      e.preventDefault();
      openNav();
    }
    if (e.key === 'Enter' && e.target === followupInput && !e.shiftKey){
      e.preventDefault();
      sendFollowup();
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'chessInput' && !e.shiftKey){
      e.preventDefault();
      chessSend();
    }
    if (e.key === 'Enter' && e.target && e.target.id === 'drillInput' && !e.shiftKey){
      e.preventDefault();
      drillSendFn();
    }
  });
