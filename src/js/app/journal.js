/* ===== scripts/journal.js ===== */
/* ============================================================
   耐良 · 决策日志（本机 localStorage）
   推演完只是「想过」；钉住、到期回访、记下结果，才算「做过」。
   数据结构：
     { id, q, ts, due, plan, verdict, bestId, bestP, domain, domainName,
       mode, outcome: null|'good'|'bad'|'pending', note, closedAt }
   ============================================================ */

function Journal(){
  var KEY = 'nailiang_decisions_v1';
  var MAX = 60;

  function load(){
    try {
      var a = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(a) ? a : [];
    } catch (e){ return []; }
  }
  function save(a){
    try { localStorage.setItem(KEY, JSON.stringify((a || []).slice(0, MAX))); } catch (e){}
  }
  function uid(){
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  function num(v){ v = Number(v); return isFinite(v) ? v : null; }

  this.key = KEY;

  this.list = function(){ return load(); };

  /* 钉住一条：同一问题若还有未结案记录，直接替换（不重复占位） */
  this.add = function(rec){
    rec = rec || {};
    var arr = load().filter(function(x){ return !(x.q === rec.q && !x.outcome); });
    var item = {
      id: uid(),
      q: String(rec.q || '').slice(0, 140),
      ts: Date.now(),
      due: Number(rec.due) || (Date.now() + 30 * 86400000),
      plan: String(rec.plan || '').slice(0, 120),
      verdict: String(rec.verdict || '').slice(0, 140),
      bestId: String(rec.bestId || ''),
      bestP: num(rec.bestP),
      domain: String(rec.domain || ''),
      domainName: String(rec.domainName || ''),
      mode: rec.mode === 'ai' ? 'ai' : 'local',
      outcome: null,
      note: '',
      closedAt: null
    };
    arr.unshift(item);
    save(arr);
    return item;
  };

  this.byId = function(id){
    var arr = load();
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  };

  this.mark = function(id, outcome, note){
    var arr = load(), hit = null;
    for (var i = 0; i < arr.length; i++){
      if (arr[i].id === id){
        arr[i].outcome = outcome;
        if (note !== undefined && note !== null) arr[i].note = String(note).slice(0, 120);
        arr[i].closedAt = Date.now();
        hit = arr[i];
        break;
      }
    }
    save(arr);
    return hit;
  };

  /* 「还在等」：往后推 14 天，保持未结案 */
  this.snooze = function(id, days){
    var arr = load(), d = (Number(days) || 14);
    for (var i = 0; i < arr.length; i++){
      if (arr[i].id === id){ arr[i].due = Date.now() + d * 86400000; break; }
    }
    save(arr);
  };

  this.remove = function(id){
    save(load().filter(function(x){ return x.id !== id; }));
  };

  /* 到期未结案 */
  this.due = function(now){
    now = now || Date.now();
    return load().filter(function(x){ return !x.outcome && Number(x.due) <= now; });
  };
  /* 还没到期 */
  this.upcoming = function(now){
    now = now || Date.now();
    return load().filter(function(x){ return !x.outcome && Number(x.due) > now; }).sort(function(a, b){ return a.due - b.due; });
  };
  /* 已结案（有好/坏结果） */
  this.closed = function(){
    return load().filter(function(x){ return x.outcome === 'good' || x.outcome === 'bad'; });
  };

  /* 个人校准：当时押的概率 vs 实际成了的比例 */
  this.calibration = function(){
    var c = this.closed();
    if (!c.length) return null;
    var hit = c.filter(function(x){ return x.outcome === 'good'; }).length;
    var withP = c.filter(function(x){ return x.bestP !== null; });
    var avgPred = withP.length ? withP.reduce(function(s, x){ return s + x.bestP; }, 0) / withP.length : null;
    var rate = hit / c.length * 100;
    var gap = avgPred === null ? null : Math.round(rate - avgPred);
    var text;
    if (c.length < 3){
      text = '已经有 ' + c.length + ' 条结果记录，攒到 3 条再给校准结论。';
    } else if (gap === null){
      text = '已经有 ' + c.length + ' 条结果记录，但当时没记概率，暂时算不了校准。';
    } else if (gap >= 15){
      text = '你当时平均押 ' + Math.round(avgPred) + '%，实际成了 ' + Math.round(rate) + '%——偏保守，这类事可以再敢一点。';
    } else if (gap <= -15){
      text = '你当时平均押 ' + Math.round(avgPred) + '%，实际成了 ' + Math.round(rate) + '%——偏乐观，下次这类事把概率往下调 10 个点再看。';
    } else {
      text = '你当时平均押 ' + Math.round(avgPred) + '%，实际成了 ' + Math.round(rate) + '%——校准得不错。';
    }
    return { n:c.length, hit:hit, avgPred: avgPred === null ? null : Math.round(avgPred), rate: Math.round(rate), gap: gap, text: text };
  };
}
