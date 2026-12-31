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

  /* ---------- 人生账本：万级本地大账词库（AI 模式由 AI 挑重点） ---------- */
  var LIFE_PROF_KEY = 'nailiang_life_profile_v1';
  var LIFE_PAGE = 40;
  var lifeProfile = (function(){
    try {
      var o = JSON.parse(localStorage.getItem(LIFE_PROF_KEY) || 'null');
      if (o && o.city && o.std && typeof NLLife !== 'undefined') return { city: o.city, std: o.std };
    } catch (e){}
    return null;
  })();
  if (lifeProfile && typeof NLLife !== 'undefined') NLLife.setProfile(lifeProfile);
  var lifeBrowse = { q: '', stage: '', scope: 'prof', page: 1 };
  var lifeBrowseKey = '';

  function saveLifeProfile(){
    try {
      if (lifeProfile) localStorage.setItem(LIFE_PROF_KEY, JSON.stringify(lifeProfile));
      else localStorage.removeItem(LIFE_PROF_KEY);
    } catch (e){}
  }
  function lifeStageName(id){
    if (!id || typeof NLLife === 'undefined') return '';
    var st = NLLife.meta().stages;
    for (var i = 0; i < st.length; i++) if (st[i].id === id) return st[i].name;
    return '';
  }
  function lifeSource(life){
    var q = String(lifeBrowse.q || '').trim();
    var stage = lifeBrowse.stage || '';
    if (q){
      return NLLife.search(q, { stage: stage, limit: NLLife.size() });
    }
    if (lifeBrowse.scope === 'all'){
      return NLLife.expand(stage, life.profile);
    }
    var items = life.items.filter(function(x){ return !stage || x.stage === stage; });
    return { total: items.length, items: items, local: true };
  }
  function renderLifeBrowse(){
    var life = lastResult && lastResult.life;
    var listEl = $('lifeAllList');
    if (!life || !listEl) return;
    var src = lifeSource(life);
    var items = src.items || [];
    var total = src.total || 0;
    var q = String(lifeBrowse.q || '').trim();
    var allScope = lifeBrowse.scope === 'all';
    var page = Math.max(1, lifeBrowse.page || 1);
    var slice = items.slice(0, page * LIFE_PAGE);
    listEl.innerHTML = slice.length
      ? viz.lifeList(slice, !!q || allScope)
      : '<li class="life__empty">词库里没搜到这个账目，换个词试试，比如「月子」「彩礼」「墓地」。</li>';
    var found = $('lifeFound');
    if (found){
      if (q){
        found.textContent = '在 ' + viz.fmtInt(NLLife.size()) + ' 笔词库里找到 ' + viz.fmtInt(total) + ' 笔' +
          (lifeBrowse.stage ? '（限「' + lifeStageName(lifeBrowse.stage) + '」）' : '') +
          '，跨城市与生活标准，按碰上的可能排';
      } else if (allScope){
        found.textContent = '全部 ' + viz.fmtInt(total) + ' 笔' + (lifeBrowse.stage ? '（限「' + lifeStageName(lifeBrowse.stage) + '」）' : '') +
          '：按当前档位的把握排序，同一笔账的 6 档城市 × 5 档标准（30 个金额版本）挨在一起';
      } else {
        found.textContent = '当前档位「' + (life.profile ? life.profile.cityName + ' · ' + life.profile.stdName : '二线 · 普通') +
          '」共 ' + viz.fmtInt(total) + ' 笔' + (lifeBrowse.stage ? '（限「' + lifeStageName(lifeBrowse.stage) + '」）' : '') +
          '，按碰上的可能排；在上面的搜索框里搜词，会翻遍全部 ' + viz.fmtInt(NLLife.size()) + ' 笔';
      }
    }
    var more = $('lifeMore');
    if (more){
      more.hidden = !(items.length > slice.length);
      more.textContent = '再翻 ' + LIFE_PAGE + ' 笔（已显示 ' + viz.fmtInt(slice.length) + ' / ' + viz.fmtInt(items.length) + ' 笔）';
    }
    var chips = document.querySelectorAll('#pane-life [data-action="lifeStage"]');
    for (var i = 0; i < chips.length; i++){
      chips[i].classList.toggle('is-active', (chips[i].getAttribute('data-stage') || '') === (lifeBrowse.stage || ''));
      chips[i].setAttribute('aria-pressed', String((chips[i].getAttribute('data-stage') || '') === (lifeBrowse.stage || '')));
    }
    var scopes = document.querySelectorAll('#pane-life [data-action="lifeScope"]');
    for (var j = 0; j < scopes.length; j++){
      var on = (scopes[j].getAttribute('data-scope') || 'prof') === (lifeBrowse.scope || 'prof');
      scopes[j].classList.toggle('is-active', on);
      scopes[j].setAttribute('aria-pressed', String(on));
    }
  }
  function renderLife(){
    var pane = $('pane-life');
    if (!pane) return;
    var life = lastResult && lastResult.life;
    if (!(life && life.items)){
      pane.innerHTML = '<div class="viz-empty"><div class="viz-empty__icon">◌</div>人生账本还没准备好</div>';
      return;
    }
    var key = String(currentQuestion || '') + '|' + (life.profile ? life.profile.city + life.profile.std : '') + '|' + (life.ai ? 'ai' : 'lo');
    if (lifeBrowseKey !== key){
      lifeBrowseKey = key;
      lifeBrowse = { q: '', stage: '', scope: 'prof', page: 1 };
    }
    pane.innerHTML = viz.lifeBoard(life);
    var inp = $('lifeSearch');
    if (inp && inp.value !== lifeBrowse.q) inp.value = lifeBrowse.q;
    renderLifeBrowse();
  }
  /* 换档位：同一道题按新档位重算金额与概率，AI 点名的账与关系文案保留 */
  function setLifeProfile(patch){
    if (!lastResult || !lastResult.life) return;
    var cur = lastResult.life.profile || {};
    var next = { city: patch.city || cur.city || 't3', std: patch.std || cur.std || 's2' };
    lifeProfile = next;
    saveLifeProfile();
    if (typeof NLLife !== 'undefined') NLLife.setProfile(next);
    var sec = $('secLife');
    var det = sec && sec.querySelector('.life__all');
    var wasOpen = !!(det && det.open);
    var fresh = NLLife.build(currentQuestion, lastResult.analysis, next);
    if (lastResult.life.aiRaw) fresh = NLLife.mergeAi(fresh, lastResult.life.aiRaw);
    lastResult.life = fresh;
    lifeBrowse.page = 1;
    renderLife();
    if (wasOpen){
      var nd = $('secLife') && $('secLife').querySelector('.life__all');
      if (nd) nd.open = true;
      renderLifeBrowse();
    }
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

  /* ---------- 反例审查：本轮抓到的反例 / 沉淀的教训 / 教训库 ---------- */
  function renderLoop(){
    var pane = $('pane-loop');
    if (!pane) return;
    if (typeof NLLoop === 'undefined'){ pane.innerHTML = ''; return; }
    var st = (lastResult && lastResult.__loop) || null;
    var lib = NLLoop.list();
    var stats = NLLoop.stats();
    var accepted = (st && st.accepted) || [];
    var rejected = (st && st.rejected) || [];
    var distilled = (st && st.distilled) || [];
    var used = (st && st.lessons) || [];
    var h = '<div class="loop">';
    h += '<div class="loop__lead">' +
      '<p class="loop__lead-tx">AI 写的不一定对：先找能推翻它的真实反例——本地拿你的原话和数字直接复算，重题再请 AI 反例审查员找；采信的反例回头改结论，再沉淀成教训写进下一次生成。</p>' +
      '<span class="loop__src' + (st && st.hunted ? ' loop__src--ai' : '') + '">' +
        ((st && st.mode === 'ai' && st.hunted) ? '本地复算 + AI 反例审查' : '本地复算') + '</span>' +
      '</div>';
    h += '<div class="loop__stats">' +
      '<div class="loop__stat"><span>本轮采信反例</span><strong>' + accepted.length + ' 条</strong></div>' +
      '<div class="loop__stat"><span>新沉淀教训</span><strong>' + distilled.length + ' 条</strong></div>' +
      '<div class="loop__stat"><span>教训库生效</span><strong>' + stats.active + ' 条</strong></div>' +
      '</div>';

    h += '<div class="loop__block"><div class="loop__bt">这次抓到的反例</div>';
    if (!accepted.length && !rejected.length){
      h += '<p class="loop__none">这轮没抓到站得住的反例（没反例也是正常结果）。</p>';
    } else {
      h += '<ul class="loop__list">';
      accepted.forEach(function(c){
        h += '<li class="loop__item">' +
          '<div class="loop__meta"><span class="loop__tag">' + (c.source === 'local' ? '本地复算' : 'AI 反例') + '</span>' +
          '<span class="loop__kind">' + esc(c.label || '其他') + '</span>' +
          '<span class="loop__ok">采信</span></div>' +
          '<p class="loop__case">' + esc(c.case || '') + '</p>' +
          '<p class="loop__why">' + esc(c.why || '') + '</p>' +
          '<p class="loop__test">怎么验证：' + esc(c.test || '回原话里找对应的事实。') + '</p>' +
          '</li>';
      });
      rejected.forEach(function(c){
        h += '<li class="loop__item loop__item--rej">' +
          '<div class="loop__meta"><span class="loop__tag">AI 反例</span>' +
          '<span class="loop__kind">已驳回</span></div>' +
          '<p class="loop__case">' + esc(c.case || '（结构不全）') + '</p>' +
          '<p class="loop__why">驳回原因：' + esc(c.rejected || '不够具体') + '</p>' +
          '</li>';
      });
      h += '</ul>';
    }
    h += '</div>';

    var newOnes = [];
    distilled.forEach(function(x){ if (x && !newOnes.some(function(y){ return y.id === x.id; })) newOnes.push(x); });
    if (newOnes.length){
      h += '<div class="loop__block"><div class="loop__bt">这次写进教训库</div><ul class="loop__list">';
      newOnes.forEach(function(x){
        var lab = x.status === 'active' ? (x.promoted ? '已生效（凑够两条反例）' : '已生效') : '候补 · 同类问题再撞到一次才生效';
        h += '<li class="loop__item loop__item--lesson"><div class="loop__meta">' +
          '<span class="loop__kind">' + esc(x.label || '') + '</span>' +
          '<span class="loop__ok">' + esc(lab) + '</span></div>' +
          '<p class="loop__case">' + esc(x.rule || '') + '</p></li>';
      });
      h += '</ul></div>';
    }

    if (used.length){
      h += '<div class="loop__block"><div class="loop__bt">这次生成前带上了 ' + used.length + ' 条教训</div><ul class="loop__used">';
      used.forEach(function(x){ h += '<li>' + esc(x.rule || '') + '</li>'; });
      h += '</ul></div>';
    }

    h += '<details class="loop__lib"><summary>教训库 · 生效 ' + stats.active + ' · 候补 ' + stats.candidate +
      (stats.paused ? ' · 暂停 ' + stats.paused : '') + '</summary>';
    if (!lib.length){
      h += '<p class="loop__none">还是空的：下一次重题会开始往里攒。</p>';
    } else {
      h += '<ul class="loop__list">';
      lib.forEach(function(l){
        var stTxt = l.status === 'active' ? (l.stale ? '已过期' : '生效') :
          (l.status === 'candidate' ? '候补' : (l.status === 'paused' ? '暂停' : '退役'));
        h += '<li class="loop__item loop__item--lib">' +
          '<div class="loop__meta"><span class="loop__kind">' + esc(l.label || '') + '</span>' +
          '<span class="loop__tag">' + stTxt + '</span>' +
          '<span class="loop__stat2">置信 ' + l.conf + ' · 反例 ' + l.n + ' · 带上 ' + l.injected + ' 次 · 守住 ' + l.obeyed + ' / 违背 ' + l.violated + '</span></div>' +
          '<p class="loop__case">' + esc(l.rule || '') + '</p>' +
          '<div class="loop__acts">' +
            '<button type="button" class="loop__btn" data-action="loopToggle" data-id="' + esc(l.id) + '">' +
              (l.status === 'paused' ? '重新启用' : '暂停这条') + '</button>' +
            '<button type="button" class="loop__btn" data-action="loopDel" data-id="' + esc(l.id) + '">删除</button>' +
          '</div></li>';
      });
      h += '</ul>';
    }
    h += '</details>';
    h += '</div>';
    pane.innerHTML = h;
  }
