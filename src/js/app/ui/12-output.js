/* ===== ui/12-output.js · 模式切换、复制与导出 ===== */
  /* ---------- 模式切换 ----------
     模式只在设置面板里选择（默认 AI），结果页不再放切换框。
     persist=true 表示把当前方式写入默认偏好并保存。 */
  function setMode(next, persist){
    mode = next === 'ai' ? 'ai' : 'local';
    syncModeButtons(mode);
    modeBadge.textContent = mode === 'ai' ? 'AI 深度分析' : '本地内核';
    if (persist){
      settingsMode = mode;
      persistConfig();
    }
  }

  /* ---------- 复制 ---------- */
  /* 以前只复制 fullText（AI 流式文本），本地内核模式下它是空的，
     点了等于什么都没发生。现在按「AI 原文 → 渲染后正文」取，并给出反馈。 */
  var copyTimer = 0;
  function flashCopy(btn, msg){
    if (!btn) return;
    if (!btn.getAttribute('data-label')) btn.setAttribute('data-label', btn.textContent);
    clearTimeout(copyTimer);
    btn.textContent = msg;
    btn.classList.add('is-copied');
    copyTimer = setTimeout(function(){
      btn.textContent = btn.getAttribute('data-label') || '复制';
      btn.classList.remove('is-copied');
    }, 1600);
  }

  /* 生成"完整结论"纯文本：固定 = 问题 + 结论摘要 + 完整报告。
     和当前停在哪个视图无关，复制/导出都用这一份，行为可预期。 */
  function buildShareText(){
    var parts = [];
    if (currentQuestion) parts.push('我的问题：' + currentQuestion);
    var sv = snapshotVerdictText(lastResult);
    if (sv) parts.push('结论摘要\n' + sv);
    var body = (paneReport && paneReport.innerText ? paneReport.innerText : (fullText || '')) || '';
    body = body.replace(/\u00a0/g, ' ').replace(/^\s+|\s+$/g, '');
    if (body) parts.push('完整推演\n' + body);
    return parts.join('\n\n').replace(/^\s+|\s+$/g, '');
  }

  function copyResult(){
    /* 复制完整结论（所见即所得的纯文本，不带 ## 和 | 这些符号）。 */
    var text = buildShareText();
    if (!text){ flashCopy(copyBtn, '没有内容'); return; }

    /* 先走同步的 execCommand：微信内置浏览器、iOS Safari 都认这条，
       而且不依赖手势链，比异步 clipboard API 稳。 */
    function legacy(){
      var ok = false;
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;outline:none;opacity:0;font-size:16px;';
      document.body.appendChild(ta);
      var sel = document.getSelection ? document.getSelection() : null;
      var prev = (sel && sel.rangeCount) ? sel.getRangeAt(0) : null;
      ta.select();
      try { ta.setSelectionRange(0, 999999); } catch (e) {}
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (sel && prev){ try { sel.removeAllRanges(); sel.addRange(prev); } catch (e) {} }
      return ok;
    }

    if (legacy()){ flashCopy(copyBtn, '已复制'); return; }
    if (navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(function(){
        flashCopy(copyBtn, '已复制');
      }, function(){
        flashCopy(copyBtn, '复制失败');
      });
    } else {
      flashCopy(copyBtn, '复制失败');
    }
  }

  /* 导出：把"完整结论"写成 .md 文件下载。用 Blob + a.download，
     不联网、不引外部库，保持单文件零外链的约束。 */
  function exportResult(){
    var text = buildShareText();
    if (!text){ flashCopy(exportBtn, '没有内容'); return; }
    var madeBy = (mode === 'ai') ? '由耐良 AI 深度分析生成' : '由耐良本地内核生成';
    var md = '# 耐良 · 一次决策推演\n\n' + text + '\n\n---\n\n' + madeBy + ' · 百分比为排序估计，仅供参考\n';
    var stamp = new Date().toISOString().slice(0, 10);
    var fname = '耐良推演-' + stamp + '.md';
    try {
      var blob = new Blob([md], { type:'text/markdown;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = fname;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function(){ try { URL.revokeObjectURL(url); } catch (e) {} }, 1500);
      flashCopy(exportBtn, '已导出');
    } catch (e) {
      flashCopy(exportBtn, '导出失败');
    }
  }

  var promptInput = $('promptInput');
  var followupSend = $('followupSend');
