/* ===== ui/11-deep.js · 慢想、深挖、拆理由、排练、小票、朗读、按住说话 ===== */
  /* ---------- 慢想：初判 → 自我反驳 → 修正 ---------- */
  function deepSlowRun(forceEffort){
    if (mode !== 'ai' || !lastResult) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    if (deepSlowBridge){ try { deepSlowBridge.abort(); } catch (e) {} deepSlowBridge = null; }
    deepSlow = { state:'run', reason:'', data:null, err:null };
    renderDeep();
    /* 慢想只吐一小段结构化 JSON：全局是 max 时默认降到 high，避免思考把输出额度吃光；
       在设置里打开「慢想 / 深挖也打满 max」才跟 max 走 */
    var baseEffort = (cfg.effort === 'max' && !cfg.deepMax) ? 'high' : cfg.effort;
    var useEffort = forceEffort || baseEffort;
    var canDrop = useEffort === 'max';
    var pr = deep.slowPrompt(currentQuestion, lastResult);
    var bridge = new AIBridge(); deepSlowBridge = bridge;
    var acc = '', rlen = 0, lastPaint = 0;
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: useEffort,
      systemPrompt: pr.system, question: pr.user,
      onReasoning: function(t){
        rlen += t.length;
        deepSlow.reason += t;
        var now = Date.now();
        if (now - lastPaint > 120){
          lastPaint = now;
          var bodyEl = document.querySelector('#deepSlow .thinklog__body');
          var cntEl = document.querySelector('#deepSlow .thinklog__count');
          if (bodyEl){ bodyEl.textContent = deepSlow.reason; bodyEl.scrollTop = bodyEl.scrollHeight; }
          if (cntEl) cntEl.textContent = String(rlen);
        }
      },
      onDelta: function(t){ acc += t; },
      onDone: function(usage, meta){
        deepSlowBridge = null;
        var data = deep.cleanSlow(deep.parse(acc), lastResult);
        if (!data){
          var fin = (meta && meta.finish) || '';
          var err;
          if (fin === 'length'){
            err = { title:'慢想想到一半，输出额度用完了', alt: canDrop, lines:[
              '不是网络也不是页面超时：思考太长，把这一次的输出额度用光了，正式结论没来得及写完。',
              canDrop ? '点下面「用「高」思考重试」；也可以到设置把慢想/深挖的思考档位调低。' : '可以再点一次「重试」；若反复出现，到设置把思考强度调到「关闭」。'
            ] };
          } else if (!acc.trim()){
            err = { title:'慢想只想了，没写出结论', alt: canDrop, lines:[
              '只收到思考过程，没有正式内容——多半是思考把输出额度占满了。',
              canDrop ? '点「用「高」思考重试」；也可以到设置把慢想/深挖的思考档位调低。' : '可以再点一次「重试」。'
            ] };
          } else {
            err = { title:'慢想返回的格式没看懂', alt: canDrop, lines:[
              '收到了正文，但不是完整可用的 JSON（可能被截断或夹了额外说明）。',
              '可以再点一次「重试」。'
            ] };
          }
          deepSlow = { state:'error', reason: deepSlow.reason, data:null, err:err };
          renderDeep(); return;
        }
        deepSlow = { state:'done', reason: deepSlow.reason, data:data, err:null };
        renderDeep();
      },
      onError: function(info){
        deepSlowBridge = null;
        if (info.type === 'abort'){ deepSlow = { state:'idle', reason:'', data:null, err:null }; renderDeep(); return; }
        deepSlow = { state:'error', reason: deepSlow.reason, data:null, err:info };
        renderDeep();
      }
    });
  }

  /* ---------- 深挖：专家会诊 + 算草稿 + 假设清单 + 约束翻转 ---------- */
  function deepDigRun(forceEffort){
    if (mode !== 'ai' || !lastResult) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    if (deepDigBridge){ try { deepDigBridge.abort(); } catch (e) {} deepDigBridge = null; }
    deepDig = { state:'run', data:null, err:null, vals:{} };
    deepAssumed = {};
    renderDeep();
    var baseEffort = (cfg.effort === 'max' && !cfg.deepMax) ? 'high' : cfg.effort;
    var useEffort = forceEffort || baseEffort;
    var canDrop = useEffort === 'max';
    var pr = deep.digPrompt(currentQuestion, lastResult);
    var bridge = new AIBridge(); deepDigBridge = bridge;
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: useEffort,
      systemPrompt: pr.system, question: pr.user,
      onDelta: function(t){ acc += t; },
      onDone: function(usage, meta){
        deepDigBridge = null;
        var data = deep.cleanDig(deep.parse(acc), lastResult);
        if (!data){
          var fin = (meta && meta.finish) || '';
          var err;
          if (fin === 'length'){
            err = { title:'深挖想到一半，输出额度用完了', alt: canDrop, lines:[
              '不是网络也不是页面超时：思考太长，四样结果（专家/草稿/假设/翻转）没来得及写完。',
              canDrop ? '点下面「用「高」思考重试」；也可以到设置把慢想/深挖的思考档位调低。' : '可以再点一次「重试」；若反复出现，到设置把思考强度调到「关闭」。'
            ] };
          } else if (!acc.trim()){
            err = { title:'深挖只想了，没写出结果', alt: canDrop, lines:[
              '只收到思考过程，没有正式内容——多半是思考把输出额度占满了。',
              canDrop ? '点「用「高」思考重试」；也可以到设置把慢想/深挖的思考档位调低。' : '可以再点一次「重试」。'
            ] };
          } else {
            err = { title:'深挖返回的格式没看懂', alt: canDrop, lines:[
              '收到了正文，但不是完整可用的 JSON（可能被截断或夹了额外说明）。',
              '可以再点一次「重试」。'
            ] };
          }
          deepDig = { state:'error', data:null, err:err, vals:{} };
          renderDeep(); return;
        }
        deepDig = { state:'done', data:data, err:null, vals:{} };
        renderDeep();
      },
      onError: function(info){
        deepDigBridge = null;
        if (info.type === 'abort'){ deepDig = { state:'idle', data:null, err:null, vals:{} }; renderDeep(); return; }
        deepDig = { state:'error', data:null, err:info, vals:{} };
        renderDeep();
      }
    });
  }

  /* ---------- 拆我的理由 ---------- */
  function renderReasonBox(){
    if (!reasonBox) return;
    reasonBox.hidden = !(mode === 'ai' && reasonSt.open);
    if (!reasonBox.hidden) reasonBox.innerHTML = deep.reasonHTML(reasonSt);
  }
  function reasonOpenFn(){
    if (mode !== 'ai') return;
    reasonSt.open = true;
    renderReasonBox();
    var el = $('reasonInput');
    if (el){ el.focus(); try { el.scrollIntoView({ block:'nearest' }); } catch (e) {} }
  }
  function reasonRun(){
    if (mode !== 'ai' || !lastResult) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    var inp = $('reasonInput');
    var txt = inp ? String(inp.value || '').trim() : String(reasonSt.text || '').trim();
    if (!txt){
      reasonSt.state = 'error'; reasonSt.text = txt;
      reasonSt.err = { title:'先写下你的理由', lines:['比如：我想干，因为不想再看老板脸色。'] };
      renderReasonBox(); return;
    }
    if (reasonBridge){ try { reasonBridge.abort(); } catch (e) {} reasonBridge = null; }
    reasonSt = { open:true, state:'run', text:txt, data:null, err:null };
    renderReasonBox();
    var pr = deep.reasonPrompt(currentQuestion, lastResult, txt);
    var bridge = new AIBridge(); reasonBridge = bridge;
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: cfg.effort,
      systemPrompt: pr.system, question: pr.user,
      onDelta: function(t){ acc += t; },
      onDone: function(){
        reasonBridge = null;
        var data = deep.cleanReason(deep.parse(acc));
        if (!data){
          reasonSt.state = 'error'; reasonSt.err = { title:'没审出可用结果', lines:['可以再点一次「审一审」。'] };
          renderReasonBox(); return;
        }
        reasonSt.state = 'done'; reasonSt.data = data; renderReasonBox();
      },
      onError: function(info){
        reasonBridge = null;
        if (info.type === 'abort'){ reasonSt.state = 'idle'; renderReasonBox(); return; }
        reasonSt.state = 'error'; reasonSt.err = info; renderReasonBox();
      }
    });
  }

  /* ---------- 排练：怎么谈（三轮对练 + 复盘） ---------- */
  function renderDrill(){
    if (!drillBox) return;
    drillBox.hidden = !(mode === 'ai' && drill.open);
    if (!drillBox.hidden) drillBox.innerHTML = deep.drillHTML(drill);
  }
  function drillOpenFn(){
    if (mode !== 'ai' || !lastResult) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    if (drillBridge){ try { drillBridge.abort(); } catch (e) {} drillBridge = null; }
    drill = { open:true, state:'loading', role:'', openers:[], tip:'', history:[], round:0, review:null, err:null, draft:'', retry:'open' };
    renderDrill();
    var pr = deep.drillOpenersPrompt(currentQuestion, lastResult);
    var bridge = new AIBridge(); drillBridge = bridge;
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: cfg.effort,
      systemPrompt: pr.system, question: pr.user,
      onDelta: function(t){ acc += t; },
      onDone: function(){
        drillBridge = null;
        var o = deep.cleanOpeners(deep.parse(acc));
        if (!o){
          drill.state = 'error'; drill.retry = 'open';
          drill.err = { title:'排练开场没返回可用结果', lines:['可以再点一次「重试」。'] };
          renderDrill(); return;
        }
        drill.state = 'pick'; drill.role = o.role; drill.openers = o.openers; drill.tip = o.tip;
        renderDrill();
      },
      onError: function(info){
        drillBridge = null;
        if (info.type === 'abort'){ drill.state = 'idle'; renderDrill(); return; }
        drill.state = 'error'; drill.retry = 'open'; drill.err = info; renderDrill();
      }
    });
  }
  function drillPickFn(i){
    if (drill.state !== 'pick') return;
    var line = drill.openers[i];
    if (!line) return;
    drill.history = [{ role:'assistant', content: line }];
    drill.state = 'chat'; drill.round = 0; drill.draft = '';
    renderDrill();
    var inp = $('drillInput'); if (inp) inp.focus();
  }
  function drillSendFn(){
    if (drill.state !== 'chat') return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    var inp = $('drillInput');
    var txt = String(inp ? inp.value : (drill.draft || '')).trim();
    if (!txt){ return; }
    drill.history.push({ role:'user', content: txt });
    drill.round = (drill.round || 0) + 1;
    drill.draft = '';
    if (drill.round >= 3){ drillReviewFn(); return; }
    drill.state = 'sending';
    renderDrill();
    var sys = deep.drillRoleSystem(drill.role, currentQuestion);
    var msgs = [{ role:'system', content: sys }];
    drill.history.forEach(function(m){ msgs.push({ role: m.role, content: m.content }); });
    var bridge = new AIBridge(); drillBridge = bridge;
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: cfg.effort,
      messages: msgs, systemPrompt: sys,
      onDelta: function(t){ acc += t; },
      onDone: function(){
        drillBridge = null;
        var reply = String(acc || '').replace(/\s+/g, ' ').trim();
        if (!reply) reply = '……';
        drill.history.push({ role:'assistant', content: reply.slice(0, 120) });
        drill.state = 'chat';
        renderDrill();
      },
      onError: function(info){
        drillBridge = null;
        if (info.type === 'abort'){ drill.history.pop(); drill.round = Math.max(0, drill.round - 1); drill.draft = txt; drill.state = 'chat'; renderDrill(); return; }
        /* 失败了：把这条退回去，用户改一改再发，避免重复计轮 */
        drill.history.pop(); drill.round = Math.max(0, drill.round - 1);
        drill.draft = txt; drill.state = 'chat';
        drill.err = info;
        renderDrill();
        var inp2 = $('drillInput'); if (inp2) inp2.focus();
      }
    });
  }
  function drillReviewFn(){
    if (mode !== 'ai' || !lastResult) return;
    var cfg = loadConfig();
    if (!cfg.apiKey){ openSettings(); return; }
    if (drillBridge){ try { drillBridge.abort(); } catch (e) {} drillBridge = null; }
    drill.state = 'reviewrun'; drill.err = null; drill.retry = 'review';
    renderDrill();
    var sys = deep.drillReviewPrompt();
    var msgs = [{ role:'system', content: sys }];
    drill.history.forEach(function(m){ msgs.push({ role: m.role, content: m.content }); });
    msgs.push({ role:'user', content:'（先停一下，按教练身份复盘刚才这场对话，严格输出复盘 JSON。）' });
    var bridge = new AIBridge(); drillBridge = bridge;
    var acc = '';
    bridge.stream({
      baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, effort: cfg.effort,
      messages: msgs, systemPrompt: sys,
      onDelta: function(t){ acc += t; },
      onDone: function(){
        drillBridge = null;
        var rv = deep.cleanReview(deep.parse(acc));
        if (!rv){
          drill.state = 'error'; drill.retry = 'review';
          drill.err = { title:'复盘没返回可用结果', lines:['可以再点一次「重试」。'] };
          renderDrill(); return;
        }
        drill.state = 'review'; drill.review = rv;
        renderDrill();
      },
      onError: function(info){
        drillBridge = null;
        if (info.type === 'abort'){ drill.state = 'chat'; renderDrill(); return; }
        drill.state = 'error'; drill.retry = 'review'; drill.err = info;
        renderDrill();
      }
    });
  }
  function drillCloseFn(){
    if (drillBridge){ try { drillBridge.abort(); } catch (e) {} drillBridge = null; }
    drill = { open:false, state:'idle', role:'', openers:[], tip:'', history:[], round:0, review:null, err:null, draft:'', retry:'' };
    renderDrill();
  }

  /* ---------- 决策小票 ---------- */
  function openTicket(){
    if (!lastResult) return;
    var rec = journal.list().filter(function(x){ return x.q === currentQuestion; })[0];
    try {
      var url = ticket.draw(lastResult, {
        question: currentQuestion,
        myPick: rec && rec.myP ? rec.myPick : '',
        myP: rec && rec.myP ? rec.myP : null
      });
      var img = $('ticketImg'), dl = $('ticketDownload');
      if (img) img.src = url;
      if (dl) dl.href = url;
      var ov = $('ticketOverlay'), sh = $('ticketSheet');
      if (ov) ov.classList.add('is-open');
      if (sh) sh.classList.add('is-open');
    } catch (e){ setStatus('小票生成失败', 'error'); }
  }
  function closeTicket(){
    var ov = $('ticketOverlay'), sh = $('ticketSheet');
    if (ov) ov.classList.remove('is-open');
    if (sh) sh.classList.remove('is-open');
  }

  /* ---------- 朗读结论（30 秒口播） ---------- */
  function speakVerdict(){
    if (!window.speechSynthesis || !lastResult) return;
    var synth = window.speechSynthesis;
    if (speaking){ try { synth.cancel(); } catch (e) {} speaking = false; return; }
    var p = lastResult.prob, paths = lastResult.paths || [], best = paths[p.bestIdx] || paths[0];
    if (!best) return;
    var aiV = (lastResult.__ai && lastResult.__ai.verdict) || {};
    var txt = (aiV.headline ? aiV.headline + '。' : '') +
      '最可能是 ' + best.id + '，' + best.p + '%。' + (best.t || '') + '。' +
      (aiV.note || aiV.honest || '这些数字是估计，补一条新信息就会变。');
    try {
      var u = new SpeechSynthesisUtterance(txt);
      u.lang = 'zh-CN'; u.rate = 1.02;
      u.onend = function(){ speaking = false; };
      u.onerror = function(){ speaking = false; };
      speaking = true;
      synth.cancel();
      synth.speak(u);
    } catch (e){ speaking = false; }
  }

  /* ---------- 按住说话（Web Speech API，支持才显示） ---------- */
  function initVoice(){
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    var row = $('voiceRow'), btn = $('voiceBtn'), hint = $('voiceHint');
    if (!SR || !row || !btn || !promptInput) return;
    row.hidden = false;
    var rec = null, on = false, base = '';
    function setHint(t){ if (hint) hint.textContent = t; }
    function resetBtn(){ btn.classList.remove('is-live'); btn.innerHTML = '<span class="voice-btn__dot" aria-hidden="true"></span>按住说话'; }
    function stop(){
      if (rec){ try { rec.stop(); } catch (e) {} }
      on = false; resetBtn();
    }
    function start(e){
      if (e && e.preventDefault) e.preventDefault();
      if (on) return;
      on = true; base = promptInput.value || '';
      try {
        try { if (e && e.pointerId !== undefined) btn.setPointerCapture(e.pointerId); } catch (err) {}
        rec = new SR();
        rec.lang = 'zh-CN'; rec.continuous = true; rec.interimResults = true;
        rec.onresult = function(ev){
          var txt = '';
          for (var i = ev.resultIndex; i < ev.results.length; i++){
            var r = ev.results[i];
            if (r && r[0]) txt += r[0].transcript || '';
          }
          promptInput.value = (base + (base ? ' ' : '') + txt).slice(0, 600);
          var pe = $('promptError'); if (pe) pe.hidden = true;
        };
        rec.onerror = function(ev){
          setHint(ev && ev.error === 'not-allowed' ? '没拿到麦克风权限，到浏览器里允许一下' : '没听清，再按一次试试');
        };
        rec.onend = function(){
          if (on) setHint('说完了，点「开始推演」');
          on = false; resetBtn();
        };
        rec.start();
        btn.classList.add('is-live');
        btn.innerHTML = '<span class="voice-btn__dot" aria-hidden="true"></span>松开结束';
        setHint('正在听…松开结束');
      } catch (err){
        on = false; resetBtn();
        setHint('这个浏览器暂时用不了语音输入，直接打字吧');
      }
    }
    btn.addEventListener('pointerdown', start);
    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointercancel', stop);
    btn.addEventListener('contextmenu', function(e){ e.preventDefault(); });
  }
