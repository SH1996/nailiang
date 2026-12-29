/* ===== ui/04-history.js · 信号勾选、最近推演与快照 ===== */
  function loadSignals(){
    try {
      var raw = localStorage.getItem(SIG_KEY);
      if (raw) return JSON.parse(raw) || {};
    } catch (e) {}
    return {};
  }
  function saveSignals(){
    // signalChecked 只保存当前问题的勾选状态；整体按问题 key 存回
    var all = loadSignals();
    all[signalKeyForQuestion] = signalChecked;
    try { localStorage.setItem(SIG_KEY, JSON.stringify(all)); } catch (e) {}
  }

  /* ---------- 最近推演的问题（跨会话保留，最多 5 条） ---------- */
  /* 历史快照：每条 { q, t, mode, verdict, ts }。
     旧版本存的是纯字符串数组，loadRecent 负责升级成对象，保证向后兼容。
     verdict 是结论摘要的纯文本，轻得很——绝不把 3MB 内核塞进 localStorage。 */

  /* 墓碑：删除过的问题 q 永久记一笔，任何写入路径都不许把它加回来。
     手机上曾出现「删掉后重新打开又复活」——根因是有写回路径把记录塞回，
     这里在「写入口」和「渲染口」双重拦截，彻底根治。 */
  var TOMB_KEY = 'nailiang_tombstone_v1';
  var TOMB_MAX = 300;
  function loadTomb(){
    try {
      var raw = localStorage.getItem(TOMB_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function addTomb(q){
    q = String(q || '').trim();
    if (!q) return;
    var arr = loadTomb();
    if (arr.indexOf(q) >= 0) return;
    arr.unshift(q);
    if (arr.length > TOMB_MAX) arr = arr.slice(0, TOMB_MAX);
    try { localStorage.setItem(TOMB_KEY, JSON.stringify(arr)); } catch (e) {}
  }
  function isTombed(q, tomb){
    q = String(q || '').trim();
    if (!q) return false;
    var arr = tomb || loadTomb();
    return arr.indexOf(q) >= 0;
  }
  function loadRecent(){
    var tomb = loadTomb();
    try {
      var raw = localStorage.getItem(HISTORY_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) return [];
      return arr.slice(0, 5).map(function(x){
        if (typeof x === 'string') return { q:x, t:0, mode:'local', verdict:'', ts:0 };
        if (!x || typeof x !== 'object') return null;
        return { q:String(x.q || ''), t:Number(x.t || 0) || 0, mode:(x.mode === 'ai' ? 'ai' : 'local'), verdict:String(x.verdict || ''), ts:Number(x.ts || 0) || 0 };
      }).filter(function(x){ return x && x.q && !isTombed(x.q, tomb); });
    } catch (e) { return []; }
  }
  function writeRecent(arr){
    var tomb = loadTomb();
    var safe = (arr || []).filter(function(x){ return x && x.q && !isTombed(x.q, tomb); });
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(safe.slice(0, 5))); } catch (e) {}
  }
  function rememberQuestion(q, m){
    q = String(q || '').trim();
    if (!q || isTombed(q)) return;
    var arr = loadRecent().filter(function(x){ return x.q !== q; });
    arr.unshift({ q:q, t:0, mode:(m === 'ai' ? 'ai' : 'local'), verdict:'', ts:Date.now() });
    writeRecent(arr);
  }
  /* 结果就绪后回填这条快照的结论文本与模式 */
  function updateRecentVerdict(q, verdictText, m){
    q = String(q || '').trim();
    if (!q || !verdictText || isTombed(q)) return;
    var arr = loadRecent();
    for (var i = 0; i < arr.length; i++){
      if (arr[i].q === q){ arr[i].verdict = verdictText; arr[i].mode = (m === 'ai' ? 'ai' : 'local'); arr[i].ts = Date.now(); break; }
    }
    writeRecent(arr);
  }
  /* 从结果对象构造一段可回看的结论摘要纯文本（不依赖 DOM） */
  function snapshotVerdictText(result){
    if (!result || result.error || !result.prob || !result.paths) return '';
    var p = result.prob, paths = result.paths;
    var best = paths[p.bestIdx] || paths[0];
    if (!best) return '';
    var lines = [];
    var aiV = (result.__ai && result.__ai.verdict) || null;
    if (aiV && aiV.headline) lines.push(aiV.headline);
    lines.push('最可能：' + best.id + ' · ' + (best.t || '') + '（' + best.p + '%）');
    var ranked = paths.map(function(x, i){ return { id:x.id, p:x.p, i:i }; })
      .sort(function(a, b){ return b.p - a.p; });
    lines.push('四条路：' + ranked.map(function(r){ return r.id + ' ' + r.p + '%'; }).join(' · '));
    var gap = ranked[1] ? Math.round((ranked[0].p - ranked[1].p) * 10) / 10 : 0;
    lines.push('领先幅度：' + (gap <= 5 ? '前两名接近并列' : ('第一名领先 ' + gap + ' 点')));
    var risk = result.risks && result.risks[p.bestIdx];
    if (risk && risk.level) lines.push('主要代价：' + risk.level);
    lines.push('（这些百分比是排序估计，看相对高低，别看小数点。）');
    return lines.join('\n');
  }
  function renderRecent(){
    var box = $('recentZone');
    if (!box) return;
    var arr = loadRecent();
    if (!arr.length){ box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    var h = '<div class="section-label">最近推演</div><div class="recent-list">';
    arr.forEach(function(s, i){
      var short = s.q.length > 24 ? s.q.slice(0, 24) + '…' : s.q;
      h += '<div class="recent-row" data-index="' + i + '">' +
           '<button type="button" class="recent-row__main" data-action="recent" data-index="' + i +
           '" title="' + esc(s.q) + '">' + esc(short) + '</button>' +
           '<button type="button" class="recent-row__del" data-action="recentDel" data-index="' + i +
           '" aria-label="删除这条记录">删除</button>' +
           '</div>';
    });
    h += '</div>';
    box.innerHTML = h;
  }
  /* 最近推演左滑删除（Pointer Events，触屏与桌面鼠标通用） */
  var recentSwipeSuppress = 0;
  function closeOtherRecentRows(box, keep){
    var rows = box.querySelectorAll('.recent-row.is-open');
    for (var i = 0; i < rows.length; i++){ if (rows[i] !== keep) rows[i].classList.remove('is-open'); }
  }
  function initRecentSwipe(){
    var box = $('recentZone');
    if (!box) return;
    var DEL_W = 78, drag = null;
    box.addEventListener('pointerdown', function(e){
      var row = e.target.closest ? e.target.closest('.recent-row') : null;
      if (!row) return;
      if (e.target.closest('.recent-row__del')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      var main = row.querySelector('.recent-row__main');
      if (!main) return;
      drag = {
        row: row, main: main, id: e.pointerId,
        sx: e.clientX, sy: e.clientY,
        base: row.classList.contains('is-open') ? -DEL_W : 0,
        active: false, decided: false
      };
    });
    box.addEventListener('pointermove', function(e){
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
      if (!drag.decided){
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        if (Math.abs(dy) >= Math.abs(dx)){ drag = null; return; } /* 纵向滚动交给页面 */
        drag.decided = true; drag.active = true;
        try { drag.row.setPointerCapture(e.pointerId); } catch (err) {}
        closeOtherRecentRows(box, drag.row);
      }
      var x = Math.max(-DEL_W, Math.min(0, drag.base + dx));
      drag.main.style.transition = 'none';
      drag.main.style.transform = 'translateX(' + x + 'px)';
      if (e.cancelable) e.preventDefault();
    });
    function finish(e){
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag; drag = null;
      if (!d.active) return;
      var finalX = d.base + (e.clientX - d.sx);
      d.main.style.transition = '';
      d.main.style.transform = '';
      d.row.classList.toggle('is-open', finalX < -DEL_W / 2);
      recentSwipeSuppress = Date.now();
    }
    box.addEventListener('pointerup', finish);
    box.addEventListener('pointercancel', finish);
  }
  /* 首页就地展示上次结论快照：点开即看，不重新推演、不烧 token */
  function showSnapshot(s){
    var zone = $('snapshotZone');
    if (!zone) return;
    if (!s || !s.verdict){ zone.hidden = true; zone.innerHTML = ''; return; }
    var when = s.ts ? new Date(s.ts).toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '上次';
    var h = '<div class="snapshot-card">';
    h += '<div class="snapshot-card__head"><span class="snapshot-card__label">上次的结论 · ' + esc(s.mode === 'ai' ? 'AI 深度分析' : '本地内核') + '</span>' +
         '<span class="snapshot-card__meta">' + esc(when) + '</span></div>';
    h += '<div class="snapshot-card__q">' + esc(s.q) + '</div>';
    h += '<div class="snapshot-card__body">' + esc(s.verdict) + '</div>';
    h += '<div class="snapshot-card__act"><button type="button" class="btn btn--sm" data-action="dismissSnapshot">收起</button>' +
         '<button type="button" class="btn btn--primary btn--sm" data-action="replayLocal">用本地内核重推</button></div>';
    h += '</div>';
    zone.innerHTML = h;
    zone.hidden = false;
  }
  function hideSnapshot(){
    var zone = $('snapshotZone');
    if (zone){ zone.hidden = true; zone.innerHTML = ''; }
  }

  /* ---------- 视图 ---------- */
