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
      var head = sec.querySelector('.rsec__head, .gblock__head');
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
    renderLifeCustom();
    var inp = $('lifeSearch');
    if (inp && inp.value !== lifeBrowse.q) inp.value = lifeBrowse.q;
    renderLifeBrowse();
  }

  /* ---------- 人生账本 · 手动补充大项（保存后自动并入总账） ---------- */
  function renderLifeCustom(){
    var box = $('lifeMine');
    if (!box || !lastResult || !lastResult.life) return;
    var list = (typeof NLLife !== 'undefined') ? NLLife.customList() : [];
    var edit = null;
    if (lifeCustomEdit) list.forEach(function(x){ if (x.id === lifeCustomEdit) edit = x; });
    if (lifeCustomEdit && !edit){ lifeCustomEdit = ''; lifeCustomOpen = false; }
    var h = '<div class="life__mine">';
    h += '<div class="life__mine-top"><div class="life__mine-title"><b>我补充的大项</b>' +
      '<span>手动加 / 改的生活大账，保存后自动并进总额和排序里</span></div>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-action="lifeAddOpen">' +
      ((lifeCustomOpen && !edit) ? '收起' : '＋ 添加一笔大账') + '</button></div>';
    if (list.length){
      h += '<ul class="life__mine-list">';
      list.forEach(function(x){
        h += '<li class="life__mine-row"><div class="life__mine-main">' +
          '<div class="life__mine-name">' + esc(x.t) +
            '<span class="life__tag life__tag--mine">手动补充</span>' +
            '<span class="life__tier">约 ' + esc(x.lo === x.hi ? x.lo : (x.lo + '–' + x.hi)) + ' 万</span></div>' +
          '<div class="life__meta">' + esc(x.stageName || '') +
            (x.note ? ' · ' + esc(x.note) : '') + ' · 把握 ' + x.p + '%</div></div>' +
          '<div class="life__mine-acts">' +
            '<button type="button" class="life__mini" data-action="lifeEdit" data-id="' + esc(x.id) + '">修改</button>' +
            '<button type="button" class="life__mini life__mini--del" data-action="lifeDel" data-id="' + esc(x.id) + '">删除</button>' +
          '</div></li>';
      });
      h += '</ul>';
    } else if (!lifeCustomOpen){
      h += '<p class="life__mine-empty">还没有补充的账目。比如「孩子留学保证金」「父母长期护理」，加进来会立刻算进总账。</p>';
    }
    if (lifeCustomOpen){
      var d = edit || { t:'', lo:'', hi:'', p:60, stage:'mid', note:'' };
      var stages = (typeof NLLife !== 'undefined') ? NLLife.stages() : [];
      h += '<div class="life__form">' +
        '<div class="life__form-grid">' +
          '<label class="life__field life__field--wide" for="lifeCFName"><span>名目</span>' +
            '<input class="input" id="lifeCFName" type="text" maxlength="20" placeholder="比如：孩子留学保证金" value="' + esc(d.t) + '"></label>' +
          '<label class="life__field" for="lifeCFLo"><span>金额低（万）</span>' +
            '<input class="input" id="lifeCFLo" type="number" inputmode="decimal" min="0" step="any" placeholder="比如 20" value="' + esc(d.lo) + '"></label>' +
          '<label class="life__field" for="lifeCFHi"><span>金额高（万）</span>' +
            '<input class="input" id="lifeCFHi" type="number" inputmode="decimal" min="0" step="any" placeholder="留空按低值" value="' + esc(d.hi) + '"></label>' +
          '<label class="life__field" for="lifeCFStage"><span>人生阶段</span>' +
            '<select class="input" id="lifeCFStage">' +
              stages.map(function(st){ return '<option value="' + st.id + '"' + (st.id === d.stage ? ' selected' : '') + '>' + esc(st.name) + '</option>'; }).join('') +
            '</select></label>' +
          '<label class="life__field" for="lifeCFP"><span>碰上的把握（%）</span>' +
            '<input class="input" id="lifeCFP" type="number" inputmode="numeric" min="1" max="99" step="1" value="' + esc(d.p) + '"></label>' +
          '<label class="life__field life__field--wide" for="lifeCFNote"><span>一句话说明（可选）</span>' +
            '<input class="input" id="lifeCFNote" type="text" maxlength="40" placeholder="比如：按四年本科加生活费粗估" value="' + esc(d.note) + '"></label>' +
        '</div>' +
        '<p class="life__form-err" id="lifeCErr"' + (lifeCustomErr ? '' : ' hidden') + '>' + esc(lifeCustomErr) + '</p>' +
        '<div class="life__form-acts">' +
          '<button type="button" class="btn btn--ghost btn--sm" data-action="lifeCancel">取消</button>' +
          '<button type="button" class="btn btn--primary btn--sm" data-action="lifeSave" data-id="' + esc(edit ? edit.id : '') + '">' + (edit ? '保存修改' : '保存并算进总账') + '</button>' +
        '</div>' +
      '</div>';
    }
    h += '</div>';
    box.innerHTML = h;
  }
  function rebuildLifeFromCustom(){
    if (!lastResult || !lastResult.life || typeof NLLife === 'undefined') return;
    var cur = lastResult.life.profile || { city:'t3', std:'s2' };
    var fresh = NLLife.build(currentQuestion, lastResult.analysis, { city:cur.city, std:cur.std });
    if (lastResult.life.aiRaw) fresh = NLLife.mergeAi(fresh, lastResult.life.aiRaw);
    lastResult.life = fresh;
    lifeBrowse.page = 1;
    renderLife();
  }
  function saveLifeCustom(id){
    if (typeof NLLife === 'undefined') return;
    var name = ($('lifeCFName') && $('lifeCFName').value || '').trim();
    var lo = parseFloat($('lifeCFLo') && $('lifeCFLo').value);
    var hiRaw = $('lifeCFHi') ? $('lifeCFHi').value : '';
    var hi = parseFloat(hiRaw);
    var p = parseInt($('lifeCFP') && $('lifeCFP').value, 10);
    var stage = $('lifeCFStage') ? $('lifeCFStage').value : 'mid';
    var note = ($('lifeCFNote') && $('lifeCFNote').value || '').trim();
    if (!name){ lifeCustomErr = '先写一个名目'; renderLifeCustom(); return; }
    if (!isFinite(lo) || lo < 0){ lifeCustomErr = '金额填一个不小于 0 的数（单位：万）'; renderLifeCustom(); return; }
    if (!isFinite(hi)) hi = lo;
    if (hi < lo){ lifeCustomErr = '高值不能小于低值'; renderLifeCustom(); return; }
    var r = NLLife.saveCustom({ id:id || '', t:name, lo:lo, hi:hi, p:isFinite(p) ? p : 60, stage:stage, note:note });
    if (!r.ok){ lifeCustomErr = r.error || '没保存成功'; renderLifeCustom(); return; }
    lifeCustomErr = ''; lifeCustomOpen = false; lifeCustomEdit = '';
    rebuildLifeFromCustom();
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

  /* ---------- 试算与补充：自定义变量 + 补充说明 + 一键重推 ---------- */
  function renderTune(){
    var pane = $('pane-tune');
    if (!pane) return;
    if (!lastResult){ pane.innerHTML = ''; return; }
    var rows = (lastSens && lastSens.rows) || [];
    var chips = [];
    rows.forEach(function(r){
      var lv = sensLevels[r.id] || 0;
      if (lv) chips.push(r.label + ' → ' + (lv < 0 ? r.lowLabel : r.highLabel));
    });
    var h = '<div class="tune">';
    h += '<div class="tune__block"><div class="tune__bt">当前试算假设 <span>来自上面「什么一变」的滑块</span></div>';
    h += chips.length
      ? '<div class="tune__chips">' + chips.map(function(x){ return '<span class="tune__chip">' + esc(x) + '</span>'; }).join('') + '</div>'
      : '<p class="tune__none">滑块都还在原位；拖动上面的滑块可以当场试算，重推时也会带上你拖到的方向。</p>';
    h += '</div>';
    h += '<div class="tune__block"><div class="tune__bt">自定义变量 <span>比如「每月固定开销 = 6500 元」「能接受的试错期 = 3 个月」</span></div>';
    if (tuneVars.length){
      h += '<div class="tune__vars">';
      tuneVars.forEach(function(v, i){
        h += '<div class="tune__var" data-idx="' + i + '">' +
          '<input class="input" type="text" maxlength="20" data-tune-var="name" data-idx="' + i + '" placeholder="变量名" value="' + esc(v.name || '') + '" aria-label="变量名">' +
          '<span class="tune__eq">=</span>' +
          '<input class="input" type="text" maxlength="30" data-tune-var="value" data-idx="' + i + '" placeholder="值 / 说明" value="' + esc(v.value || '') + '" aria-label="变量值">' +
          '<button type="button" class="tune__del" data-action="tuneDelVar" data-idx="' + i + '" aria-label="删掉这个变量">×</button>' +
          '</div>';
      });
      h += '</div>';
    }
    h += '<button type="button" class="btn btn--ghost btn--sm" data-action="tuneAddVar">＋ 加一个变量</button></div>';
    h += '<div class="tune__block"><label class="tune__bt" for="tuneNote">补充说明 <span>补充事实、限制或你已经做过的事，重推时一起算进去</span></label>' +
      '<textarea class="textarea tune__note" id="tuneNote" maxlength="240" rows="2" placeholder="比如：每月固定开销 6500，手上 8 万，已经接过两单小活。">' + esc(tuneNotes) + '</textarea></div>';
    h += '<div class="tune__acts"><button type="button" class="btn btn--primary tune__go" data-action="tuneRerun">按这些修改重新推演</button>' +
      (tuneApplied ? '<span class="tune__ok">上一次推演已带上这些补充</span>' : '') + '</div>';
    h += '</div>';
    pane.innerHTML = h;
  }
  function collectTuneDOM(){
    var rows = document.querySelectorAll('#pane-tune .tune__var');
    if (rows.length){
      var next = [];
      for (var i = 0; i < rows.length; i++){
        var ni = rows[i].querySelector('[data-tune-var="name"]');
        var vi = rows[i].querySelector('[data-tune-var="value"]');
        next.push({ name: ni ? ni.value.trim() : '', value: vi ? vi.value.trim() : '' });
      }
      tuneVars = next;
    }
    var ta = $('tuneNote');
    if (ta) tuneNotes = ta.value;
  }
  function tuneExtraList(){
    collectTuneDOM();
    var extra = [];
    tuneVars.forEach(function(v){
      if (v.name && v.value) extra.push('自定义变量：' + v.name + ' = ' + v.value);
      else if (v.name) extra.push('自定义变量：' + v.name);
    });
    if (String(tuneNotes || '').trim()) extra.push('补充说明：' + String(tuneNotes).trim());
    var rows = (lastSens && lastSens.rows) || [];
    var sl = [];
    rows.forEach(function(r){
      var lv = sensLevels[r.id] || 0;
      if (lv) sl.push(r.label + '偏向' + (lv < 0 ? r.lowLabel : r.highLabel));
    });
    if (sl.length) extra.push('试算假设：' + sl.join('；'));
    return extra;
  }
  function runTuneRerun(){
    if (!lastResult || !currentQuestion) return;
    var extra = tuneExtraList();
    tuneApplied = true;
    startAnalysis(currentQuestion, { extra: extra, keepTune: true });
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
  var loopSearchToken = 0;
  var WEB_PLAN_KEY = 'nailiang_loop_webplan_v1';
  var WEB_PLAN_TTL = 7 * 86400000;
  function webPlanCacheLoad(q){
    try {
      var o = JSON.parse(localStorage.getItem(WEB_PLAN_KEY) || '{}');
      var e = o && o[q];
      if (e && e.plan && Date.now() - (e.ts || 0) < WEB_PLAN_TTL) return e.plan;
    } catch (e) {}
    return null;
  }
  function webPlanCacheSave(q, plan){
    try {
      var o = {};
      try { o = JSON.parse(localStorage.getItem(WEB_PLAN_KEY) || '{}') || {}; } catch (e) {}
      o[q] = { ts:Date.now(), plan:plan };
      var keys = Object.keys(o).sort(function(a, b){ return (o[b].ts || 0) - (o[a].ts || 0); });
      while (keys.length > 12){ delete o[keys.pop()]; }
      localStorage.setItem(WEB_PLAN_KEY, JSON.stringify(o));
    } catch (e) {}
  }
  /* 请 AI 把问题精简成几组短搜索词（核心 / 同向 / 对立面），不把整段原话丢给搜索引擎。
     失败或没填 Key 时返回 null，由本地提炼兜底。 */
  function aiSearchPlan(question, st){
    return new Promise(function(resolve){
      var cfg = (typeof loadConfig === 'function') ? loadConfig() : null;
      if (!cfg || !cfg.apiKey){ resolve(null); return; }
      var url = String(cfg.baseUrl || DEFAULT_BASE).replace(/\/+$/, '') + '/chat/completions';
      var labels = [];
      ((st && st.accepted) || []).forEach(function(c){
        var lb = c && c.label;
        if (lb && lb !== '其他' && labels.indexOf(lb) < 0) labels.push(lb);
      });
      var sys = [
        '你是搜索策略助手。请把用户的问题精简成 3 组用于搜索真实案例的短搜索词，不要复述整段话，也不要写成问句。',
        '每组 4 到 16 个字，像普通人会往搜索引擎里敲的关键词，三组各管一个角度：',
        '1) 核心：事件 + 关键条件（例如「裸辞 自由职业 存款」）；',
        '2) 同向：别人做成这件事的经验（加「经验」或场景词）；',
        '3) 对立面：反方观点、失败案例或踩坑教训（加「失败」「教训」「后悔」等）。',
        '只输出一个 JSON 对象，不要解释：',
        '{"brief":"一句话概括核心（12 字内）","queries":[{"label":"核心","q":"..."},{"label":"同向","q":"..."},{"label":"对立面","q":"..."}]}'
      ].join('\n');
      var user = '用户的问题：' + String(question || '').slice(0, 300) +
        (labels.length ? '\n本地已抓到的反例类型：' + labels.join('、') : '');
      var payload = {
        model: cfg.model || DEFAULT_MODEL,
        messages: [{ role:'system', content:sys }, { role:'user', content:user }],
        stream: false
      };
      var deep = /deepseek/i.test(String(cfg.model || '')) || /deepseek\.com/i.test(String(cfg.baseUrl || ''));
      payload.temperature = 0.3;
      if (deep){
        payload.thinking = { type:'disabled' };
        payload.max_tokens = 400;
      }
      var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = 0, done = false;
      function finish(v){
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(v || null);
      }
      timer = setTimeout(function(){
        if (ctl){ try { ctl.abort(); } catch (e) {} }
        finish(null);
      }, 14000);
      fetch(url, {
        method:'POST',
        headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer ' + cfg.apiKey },
        body:JSON.stringify(payload),
        signal:ctl ? ctl.signal : undefined
      }).then(function(res){
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }).then(function(data){
        if (data && data.usage && window.NLLedger){ try { NLLedger.record(data.usage, cfg.model); } catch (e) {} }
        var content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        if (typeof content !== 'string' || !content.trim()) return finish(null);
        var raw = (typeof aiFull !== 'undefined' && aiFull.parse) ? aiFull.parse(content) : null;
        if (!raw){
          try { var m = content.match(/\{[\s\S]*\}/); if (m) raw = JSON.parse(m[0]); } catch (e) { raw = null; }
        }
        if (!raw || typeof raw !== 'object') return finish(null);
        raw.source = 'ai';
        var plan = NLLoop.normPlan(raw, question, st);
        finish(plan && plan.source === 'ai' ? plan : null);
      }).catch(function(){ finish(null); });
    });
  }
  function runLoopWebSearch(){
    if (loopSearch.state === 'loading') return;
    var q = currentQuestion || '';
    loopSearch = { state:'loading', phase:'plan', query:'', queries:[], plan:null, items:[], error:'', q:q };
    renderLoop();
    var token = ++loopSearchToken;
    var st = lastResult && lastResult.__loop;
    var localPlan = (typeof NLLoop !== 'undefined' && NLLoop.webQueryPlan) ? NLLoop.webQueryPlan(q, st) : null;
    var cfg = (typeof loadConfig === 'function') ? loadConfig() : null;
    var pPlan;
    if (cfg && cfg.apiKey && typeof aiSearchPlan === 'function'){
      var cachedPlan = webPlanCacheLoad(q);
      pPlan = cachedPlan ? Promise.resolve(cachedPlan) : aiSearchPlan(q, st).then(function(plan){
        if (plan) webPlanCacheSave(q, plan);
        return plan;
      }).catch(function(){ return null; });
    } else {
      pPlan = Promise.resolve(null);
    }
    Promise.resolve(pPlan).then(function(aiPlan){
      if (token !== loopSearchToken || q !== currentQuestion) return null;
      var plan = aiPlan || localPlan;
      if (plan && typeof NLLoop !== 'undefined' && NLLoop.normPlan) plan = NLLoop.normPlan(plan, q, st);
      loopSearch = {
        state:'loading', phase:'search', query:'',
        queries:(plan && plan.queries) || [], plan:plan, items:[], error:'', q:q
      };
      renderLoop();
      var p = (typeof NLLoop !== 'undefined' && NLLoop.webSearch)
        ? NLLoop.webSearch(q, st, plan)
        : Promise.resolve({ query:'', queries:[], plan:plan, items:[], ok:false, error:'这个版本不支持联网搜索' });
      return Promise.resolve(p).then(function(res){
        if (token !== loopSearchToken || q !== currentQuestion) return;
        res = res || {};
        loopSearch = {
          state:'done', phase:'', query:res.query || '',
          queries:res.queries || (plan && plan.queries) || [],
          plan:res.plan || plan,
          items:Array.isArray(res.items) ? res.items : [],
          error:res.error || '', q:q
        };
        renderLoop();
      });
    }).catch(function(){
      if (token !== loopSearchToken || q !== currentQuestion) return;
      loopSearch = { state:'done', phase:'', query:'', queries:[], plan:null, items:[], error:'联网搜索失败，稍后再试。', q:q };
      renderLoop();
    });
  }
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

    /* 联网搜索类似真实案例：先提炼几组短搜索词（AI 优先，本地兜底），再按词搜 */
    var ws = loopSearch || { state:'idle', query:'', queries:[], plan:null, phase:'', items:[], error:'', q:'' };
    if (ws.q && ws.q !== currentQuestion) ws = { state:'idle', query:'', queries:[], plan:null, phase:'', items:[], error:'', q:'' };
    var plan = ws.plan || null;
    var queries = (ws.queries && ws.queries.length) ? ws.queries : ((plan && plan.queries) || []);
    var bq = (queries.length && queries[0].q) || ws.query ||
      (typeof NLLoop !== 'undefined' && NLLoop.webQueryOf ? NLLoop.webQueryOf(currentQuestion, st) : String(currentQuestion || '').slice(0, 24));
    var encQ = encodeURIComponent(bq || String(currentQuestion || '').slice(0, 24));
    h += '<div class="loop__block loop__web">';
    h += '<div class="loop__webtop"><div class="loop__bt">联网搜索类似案例 <span>先把问题提成几组短词，再去找真实发生过的事</span></div>' +
      '<button type="button" class="loop__webbtn" data-action="loopWebSearch"' + (ws.state === 'loading' ? ' disabled' : '') + '>' +
      (ws.state === 'loading' ? (ws.phase === 'plan' ? '提炼搜索词…' : '搜索中…') : '联网搜索类似案例') + '</button></div>';
    if (queries.length){
      h += '<div class="loop__qplan">' +
        '<div class="loop__qplan-top"><span class="loop__qplan-tag">' +
          ((plan && plan.source === 'ai') ? 'AI 提炼的搜索词' : '提炼的搜索词') + '</span>' +
          (plan && plan.brief ? '<span class="loop__qplan-brief">' + esc(plan.brief) + '</span>' : '') +
        '</div><div class="loop__qchips">';
      queries.forEach(function(qu){
        var qq = qu.q || '';
        var label = qu.label || '搜索';
        h += '<a class="loop__qchip" href="https://www.bing.com/search?q=' + encodeURIComponent(qq) +
             '" target="_blank" rel="noopener noreferrer" title="去必应搜这组词">' +
             '<b>' + esc(label) + '</b>' + esc(qq) + '</a>';
      });
      h += '</div></div>';
    }
    if (ws.state === 'loading'){
      h += '<p class="loop__none">' + (ws.phase === 'plan'
        ? '正在把问题精简成几组短搜索词（核心 / 同向 / 对立面）…'
        : '正在按这 ' + queries.length + ' 组词找相似的真实案例，稍等一下…') + '</p>';
    } else if (ws.state === 'done'){
      if (ws.items && ws.items.length){
        var qtxt = ws.query || queries.map(function(x){ return x.q; }).join(' / ');
        h += '<p class="loop__webq">搜的是「' + esc(qtxt) + '」，找到 ' + ws.items.length + ' 条：</p>';
        h += '<ul class="loop__webres">';
        ws.items.forEach(function(it){
          h += '<li class="loop__webres-item">' +
            '<a class="loop__webres-title" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">' + esc(it.title) + '</a>' +
            '<span class="loop__webres-src">' + esc(it.source || '网页') + (it.via ? ' · ' + esc(it.via) : '') + '</span>' +
            (it.snippet ? '<p class="loop__webres-snip">' + esc(it.snippet) + '</p>' : '') +
            '</li>';
        });
        h += '</ul>';
      } else {
        h += '<p class="loop__none">' + esc(ws.error || '这次没搜到贴得上的公开案例，可以换个关键词自己去浏览器搜。') + '</p>';
      }
    }
    h += '<div class="loop__weblinks"><span>也可以直接去搜：</span>' +
      '<a href="https://www.bing.com/search?q=' + encQ + '" target="_blank" rel="noopener noreferrer">必应</a>' +
      '<a href="https://www.baidu.com/s?wd=' + encQ + '" target="_blank" rel="noopener noreferrer">百度</a></div>';
    h += '</div>';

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
