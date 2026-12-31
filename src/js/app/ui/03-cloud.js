/* ===== ui/03-cloud.js · 云端档案（GitHub Contents）与档案渲染 ===== */
  function b64encode(str){
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function b64decode(b64){
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function cloudApi(cfg, path){
    return 'https://api.github.com/repos/' + cfg.ghRepo + '/contents/' + path;
  }
  /* 读取头：公开仓库匿名可读，绝不能带「Bearer 」空令牌（会带来 401）；
     只有在确实配置了 Token 时才带上，用于兼容私有仓库与更高频率限额。 */
  function cloudReadHeaders(cfg){
    var h = {
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (cfg && cfg.ghToken) h['Authorization'] = 'Bearer ' + cfg.ghToken;
    return h;
  }
  /* 写入头：写操作必须带 Token（GitHub 硬要求） */
  function cloudHeaders(cfg){
    return {
      'Authorization': 'Bearer ' + cfg.ghToken,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }
  var cloudError = '';       // 云端读取/删除失败的可见提示，不覆盖本机存档

  /* 同源之外的 GitHub API 请求统一加超时：离线或网络卡住时不能让档案一直转圈。 */
  function cloudFetch(url, opts){
    var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = setTimeout(function(){ if (ctl) { try { ctl.abort(); } catch (e) {} } }, 12000);
    var o = opts || {};
    if (ctl) o.signal = ctl.signal;
    return fetch(url, o).then(function(res){
      clearTimeout(timer);
      return res;
    }, function(err){
      clearTimeout(timer);
      throw err;
    });
  }

  /* 读取 history.json：返回 {records, sha}；不存在返回空数组。
     公开仓库无需 Token 即可读取——这是「换设备也能看存档」的基础。 */
  function cloudRead(cfg){
    return cloudFetch(cloudApi(cfg, CLOUD_FILE) + '?ref=main&t=' + Date.now(), {
      headers: cloudReadHeaders(cfg)
    }).then(function(res){
      if (res.status === 404) return { records:[], sha:null };
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json().then(function(d){
        var arr = [];
        try { arr = JSON.parse(b64decode(d.content || '')); } catch (e) { arr = []; }
        return { records: Array.isArray(arr) ? arr : [], sha: d.sha };
      });
    });
  }
  /* 写入 history.json：有 sha 则更新，无 sha 则创建 */
  function cloudWrite(cfg, records, sha){
    var body = {
      message: '耐良：更新云端推演历史',
      content: b64encode(JSON.stringify(records)),
      branch: 'main'
    };
    if (sha) body.sha = sha;
    return cloudFetch(cloudApi(cfg, CLOUD_FILE), {
      method:'PUT', headers:cloudHeaders(cfg), body:JSON.stringify(body)
    }).then(function(res){
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return true;
    });
  }
  /* 推演完成后追加一条记录（自动、静默，失败不影响主流程） */
  function cloudAppend(q, verdictText, m){
    var cfg = loadConfig();
    if (!cfg.ghToken) return;
    var rec = {
      id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 7),
      q: String(q || '').slice(0, 300),
      mode: m === 'ai' ? 'AI 深度分析' : '本地内核',
      verdict: String(verdictText || '').slice(0, 1200),
      ts: Date.now()
    };
    cloudRead(cfg).then(function(r){
      var arr = r.records || [];
      arr.unshift(rec);
      if (arr.length > 100) arr = arr.slice(0, 100);
      return cloudWrite(cfg, arr, r.sha);
    }).catch(function(){ /* 静默失败：云端是增量功能 */ });
  }
  function cloudTime(ts){
    try {
      var d = new Date(ts);
      return d.getFullYear() + '-' + ('0'+(d.getMonth()+1)).slice(-2) + '-' + ('0'+d.getDate()).slice(-2) +
             ' ' + ('0'+d.getHours()).slice(-2) + ':' + ('0'+d.getMinutes()).slice(-2);
    } catch (e) { return ''; }
  }
  /* 决策日志（钉住的决定）与个人校准 */
  function journalArchiveHTML(){
    var list = journal.list();
    if (!list.length) return '';
    var cal = journal.calibration();
    var duel = journal.duel();
    var h = '<div class="cloud-empty">— 决策日志' + (cal ? ' · ' + esc(cal.text) : ' · 还没记下过决定，在结论卡点「记下这个决定」') + ' —</div>';
    if (duel){
      h += '<div class="duel">' +
        '<div class="duel__title">谁猜得更准</div>' +
        '<div class="duel__score"><b>你 ' + duel.myWins + '</b> : <b>AI ' + duel.aiWins + '</b>' +
        (duel.ties ? '<span> · 平 ' + duel.ties + '</span>' : '') + '</div>' +
        '<div class="duel__line">离事实的差距（越小越准）：你 ' + duel.myBrier.toFixed(2) + ' · AI ' + duel.aiBrier.toFixed(2) + '（共 ' + duel.n + ' 局）</div>' +
        '<div class="duel__line">' + esc(duel.text) + '</div></div>';
    }
    list.forEach(function(it){
      var state = it.outcome === 'good' ? '成了' : it.outcome === 'bad' ? '没成'
                : it.outcome === 'pending' ? '还在等'
                : (Number(it.due) <= Date.now() ? '待回访' : '等回访');
      h += '<div class="cloud-item">' +
        '<div class="cloud-item__top"><span class="cloud-item__meta">' + esc(state) + ' · 钉于 ' + esc(cloudTime(it.ts)) +
        ' · 回访 ' + esc(cloudTime(it.due)) + '</span>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-action="journalDel" data-id="' + esc(it.id) + '">删除</button></div>' +
        '<div class="cloud-item__q">' + esc(it.q) + '</div>' +
        '<div class="cloud-item__v">' + esc(it.plan || it.verdict || '') + (it.note ? '（' + esc(it.note) + '）' : '') + '</div>' +
        (it.myP ? '<div class="cloud-item__v">对赌：你押 ' + esc(it.myPick || '') + ' ' + it.myP + '% · AI 押 ' +
          (it.bestP !== null && it.bestP !== undefined ? it.bestP + '%' : '—') +
          (it.outcome === 'good' ? ' · 成了' : it.outcome === 'bad' ? ' · 没成' : '') + '</div>' : '') +
        ((it.lesson && it.lesson !== it.note) ? '<div class="cloud-item__v cloud-item__lesson">经验：' + esc(it.lesson) + '</div>' : '') +
      '</div>';
    });
    return h;
  }

  /* 本机存档（最近推演）：不管有没有配 Token，档案里都该有东西可看 */
  function localArchiveHTML(){
    var recent = loadRecent();
    if (!recent.length) return '';
    return recent.map(function(r){
      return '<div class="cloud-item">' +
        '<div class="cloud-item__top"><span class="cloud-item__meta">本机 · ' + esc(r.mode === 'ai' ? 'AI' : '本地') + ' · ' + esc(cloudTime(r.ts)) + '</span></div>' +
        '<div class="cloud-item__q">' + esc(r.q || '') + '</div>' +
        '<div class="cloud-item__v">' + esc(r.verdict || '（无摘要）') + '</div>' +
      '</div>';
    }).join('');
  }
  function renderCloud(){
    var list = $('cloudList');
    if (!list) return;
    var cfg = loadConfig();
    var canWrite = !!(cfg && cfg.ghToken);
    var local = localArchiveHTML();
    var jbox = $('journalArchive');
    if (jbox) jbox.innerHTML = journalArchiveHTML();
    /* 顶部状态条：明确告诉用户云端是否已连通、能否自动写入 */
    var head = '<div class="cloud-empty">☁ 云端存档' +
      (canWrite ? ' · 自动同步已开启（换设备可见）' : ' · 可读取（自动存档需在设置填 Token）') + '</div>' +
      (cloudError ? '<div class="cloud-empty cloud-empty--warn">' + esc(cloudError) + '</div>' : '');
    if (!cloudRecords.length){
      list.innerHTML = head + (local
        ? '<div class="cloud-empty">云端暂无记录，下面是你本机的存档：</div>' + local
        : '<div class="cloud-empty">完成一次推演后，存档会出现在这里。</div>');
      return;
    }
    list.innerHTML = head + cloudRecords.map(function(r, i){
      return '<div class="cloud-item" data-i="' + i + '">' +
        '<div class="cloud-item__top"><span class="cloud-item__meta">' + esc(r.mode || '') + ' · ' + esc(cloudTime(r.ts)) + '</span></div>' +
        '<div class="cloud-item__q">' + esc(r.q || '') + '</div>' +
        '<div class="cloud-item__v" id="cloudv' + i + '">' + esc(r.verdict || '（无摘要）') + '</div>' +
        '<div class="cloud-item__acts">' +
          '<button type="button" class="btn btn--ghost btn--sm" data-action="cloudFull" data-i="' + i + '">完整查看</button>' +
          '<button type="button" class="btn btn--ghost btn--sm" data-action="cloudDel" data-i="' + i + '">删除</button>' +
        '</div></div>';
    }).join('') + (local ? '<div class="cloud-empty">— 以下为本机存档 —</div>' + local : '');
  }
  function cloudLoad(){
    var list = $('cloudList');
    if (!list) return;
    cloudError = '';
    var cfg = loadConfig();
    /* 档案是公开仓库：无需 Token 就能读，换设备也能看。
       先尝试读云端；无论成功失败都把本机存档一并兜底展示，档案永不空白。 */
    list.innerHTML = '<div class="cloud-loading">正在读取云端存档…</div>';
    cloudRead(cfg).then(function(r){
      cloudRecords = r.records || [];
      renderCloud();
    }).catch(function(err){
      cloudRecords = [];
      cloudError = '云端读取失败（网络、仓库或权限问题）；下面仍可查看本机存档，点「刷新」重试。';
      renderCloud();
    });
  }
  function openCloud(){
    openDialog($('cloudOverlay'), $('cloudSheet'));
    cloudOpened = true;
    cloudLoad();
  }
  function closeCloud(){
    closeDialog($('cloudOverlay'), $('cloudSheet'));
    cloudOpened = false;
  }

  /* ---------- 信号勾选持久化（按问题隔离） ---------- */
