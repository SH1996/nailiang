/* ===== ui/05-views.js · 视图切换、设置面板、删除与错误提示 ===== */
  function showView(name){
    if (typeof closeNav === 'function') closeNav();
    Object.keys(views).forEach(function(k){ views[k].classList.remove('active'); });
    views[name].classList.add('active');
    if (name === 'home'){ renderDue(); renderRecent(); }
  }

  /* ---------- 弹层：统一做焦点进入 / 归还，键盘与读屏用户不会丢焦点 ---------- */
  var dialogFocus = null;
  function openDialog(ov, sh){
    if (!ov || !sh) return;
    dialogFocus = sh.contains(document.activeElement) ? null : document.activeElement;
    ov.classList.add('is-open');
    sh.classList.add('is-open');
    var first = sh.querySelector('button:not([disabled]), input:not([disabled]), select, textarea, [href], [tabindex]:not([tabindex="-1"])');
    if (first && first.focus){ try { first.focus({ preventScroll:true }); } catch (e) {} }
  }
  function closeDialog(ov, sh){
    if (ov) ov.classList.remove('is-open');
    if (sh) sh.classList.remove('is-open');
    var back = dialogFocus;
    dialogFocus = null;
    if (back && back !== document.body && back.focus){ try { back.focus({ preventScroll:true }); } catch (e) {} }
    /* 焦点不能留在已隐藏的弹层里：body 不可聚焦时直接 blur */
    var active = document.activeElement;
    if (active && sh && sh.contains(active) && active.blur){ try { active.blur(); } catch (e) {} }
  }
  /* 保存设置：本机存储不可用时给出可见提示，不静默丢配置 */
  function settingsSave(close){
    var ok = persistConfig();
    var err = $('cfgErr');
    if (!ok){
      if (err){
        err.textContent = '本机存储不可用（隐私模式或空间已满），设置只在本次打开期间有效。';
        err.hidden = false;
      }
      setStatus('设置未保存', 'error');
      return false;
    }
    if (err) err.hidden = true;
    if (close) closeSettings();
    return true;
  }

  /* ---------- 设置面板 ---------- */
  function openSettings(){
    fillConfigForm();
    openDialog(overlay, sheet);
  }
  function closeSettings(){
    closeDialog(overlay, sheet);
    if (pendingStart){
      pendingStart = false;
      var q = promptInput.value.trim();
      if (q && loadConfig().apiKey) startAnalysis(q);
    }
    if (views.chess && views.chess.classList.contains('active')) renderChess();
  }

  /* ---------- 清除本机数据：二次确认，避免误触 ---------- */
  var clearArmed = false, clearTimer = 0;
  function clearAllData(){
    var btn = $('clearDataBtn');
    if (!clearArmed){
      clearArmed = true;
      if (btn){
        btn.classList.add('is-armed');
        var t = btn.querySelector('.settings-extra__tx strong');
        if (t) t.textContent = '再点一次，确认清除';
      }
      clearTimeout(clearTimer);
      clearTimer = setTimeout(disarmClear, 3500);
      return;
    }
    disarmClear();
    [STORE_KEY, SIG_KEY, HISTORY_KEY, TOMB_KEY, HOT_KEY, journal.key, 'nailiang_ledger_v1', LIFE_PROF_KEY, 'nailiang_loop_v1'].forEach(function(k){
      try { localStorage.removeItem(k); } catch (e) {}
    });
    try { if (typeof NLLoop !== 'undefined') NLLoop.clear(); } catch (e) {}
    lifeProfile = null;
    lifeBrowse = { q: '', stage: '', scope: 'prof', page: 1 };
    lifeBrowseKey = '';
    if (typeof NLLife !== 'undefined') NLLife.setProfile(null);
    /* AI 结果缓存（本机跨会话 + 会话内）也一并清掉，避免「清完数据还能秒开旧结论」 */
    [localStorage, sessionStorage].forEach(function(st){
      try {
        Object.keys(st).forEach(function(k){
          if (k.indexOf('nailiang_aifull_') === 0) st.removeItem(k);
        });
      } catch (e) {}
    });
    cloudRecords = [];
    cloudError = '';
    signalKeyForQuestion = '';
    hotTimer && clearInterval(hotTimer);
    hotTimer = 0;
    scheduleHot();
    refreshHot(false);
    renderCloud();
    if (ledger && ledger.reset) ledger.reset();
    /* 配置恢复默认并同步表单（fillConfigForm 内部会重新 loadConfig） */
    fillConfigForm();
    setMode(settingsMode, false);   // 模式也恢复到默认值（本地内核）
    signalChecked = {};
    hideSnapshot();
    renderDue();
    renderRecent();
    if (btn){
      var t2 = btn.querySelector('.settings-extra__tx strong');
      if (t2) t2.textContent = '清除本机数据';
      var small = btn.querySelector('.settings-extra__tx small');
      if (small) small.textContent = '已清除 · 历史、勾选与设置已重置';
    }
  }
  function disarmClear(){
    clearArmed = false;
    var btn = $('clearDataBtn');
    if (btn){
      btn.classList.remove('is-armed');
      var t = btn.querySelector('.settings-extra__tx strong');
      if (t) t.textContent = '清除本机数据';
    }
  }

  /* ---------- 状态栏 ---------- */
  function setStatus(text, kind){
    statusText.textContent = text;
    statusDot.className = 'status-dot' + (kind ? ' status-dot--' + kind : '');
  }

  /* ---------- 自动滚动与节流渲染 ---------- */
  var navScrollTick = false;
  function syncNavOnScroll(){
    navScrollTick = false;
    if (!fabNav || fabNav.hidden || (fabNav && fabNav.classList.contains('is-open'))) return;
    var list = jumpList();
    var top = resultContent.getBoundingClientRect().top + 24;
    var cur = list[0] ? list[0].id : '';
    for (var i = 0; i < list.length; i++){
      var el = $(list[i].id);
      if (el && el.getBoundingClientRect().top <= top) cur = list[i].id;
    }
    if (cur && cur !== navActiveId) markJumpActive(cur);
  }
  resultContent.addEventListener('scroll', function(){
    var dist = resultContent.scrollHeight - resultContent.scrollTop - resultContent.clientHeight;
    follow = dist < 72;
    if (!navScrollTick){ navScrollTick = true; requestAnimationFrame(syncNavOnScroll); }
  }, { passive:true });

  function scheduleRender(){
    if (renderScheduled) return;
    renderScheduled = true;
    requestAnimationFrame(function(){
      renderScheduled = false;
      var st = lensStore[lens];
      if (mode === 'ai' && st) paneReport.innerHTML = md.render(st.text || '');
      else paneReport.innerHTML = md.render(fullText);
    });
  }

  /* ---------- 错误展示 ---------- */
  function showError(info){
    var h = '<div class="err-card"><div class="err-card__title">' + esc(info.title) + '</div>';
    if (info.lines && info.lines.length){
      h += '<ul>' + info.lines.map(function(x){ return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
    }
    h += '<div class="err-card__actions">' +
         '<button type="button" class="btn btn--sm btn--outline" data-action="settings">去设置</button>' +
         '<button type="button" class="btn btn--sm" data-action="back">返回首页</button>' +
         '</div></div>';
    paneReport.innerHTML = h;
    placeholder.style.display = 'none';
    copyBtn.hidden = true;
    if (exportBtn) exportBtn.hidden = copyBtn.hidden;
    scrollToSection('secReport');
  }

  function esc(s){
    return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  /* ---------- 冷静过渡动画 ---------- */
  function playTransition(done){
    var words = ['先别急。','把情绪放一放。','看清棋盘上的每一条路。','然后，落子。'];
    var idx = 0;
    transitionTimers.forEach(clearTimeout);
    transitionTimers = [];
    transText.classList.remove('is-visible');
    function step(){
      transText.classList.remove('is-visible');
      transitionTimers.push(setTimeout(function(){
        transText.textContent = words[idx];
        transText.classList.add('is-visible');
        idx++;
        if (idx < words.length) transitionTimers.push(setTimeout(step, 700));
        else transitionTimers.push(setTimeout(done, 600));
      }, 170));
    }
    step();
  }
  function clearTransition(){ transitionTimers.forEach(clearTimeout); transitionTimers = []; }
