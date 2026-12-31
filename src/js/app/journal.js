/* ===== scripts/journal.js ===== */
/* ============================================================
   耐良 · 决策日志（本机 localStorage）
   推演完只是「想过」；钉住、到期回访、记下结果，才算「做过」。
   数据结构：
     { id, q, ts, due, plan, verdict, bestId, bestP, myPick, myP,
       domain, domainName, mode, outcome: null|'good'|'bad'|'pending', note, closedAt }
   myPick / myP = 钉住时用户自己押的那条路与把握（和 AI 的 bestId / bestP 对赌）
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
      myPick: rec.myPick ? String(rec.myPick).slice(0, 4) : '',
      myP: num(rec.myP),
      domain: String(rec.domain || ''),
      domainName: String(rec.domainName || ''),
      mode: rec.mode === 'ai' ? 'ai' : 'local',
      outcome: null,
      note: '',
      lesson: '',
      loopIds: Array.isArray(rec.loopIds) ? rec.loopIds.slice(0, 6) : [],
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
        if (note !== undefined && note !== null){
          arr[i].note = String(note).slice(0, 120);
          /* 用户自己补的那句复盘，就是最实在的经验 */
          if (arr[i].note && !arr[i].lesson) arr[i].lesson = arr[i].note;
        }
        arr[i].closedAt = Date.now();
        hit = arr[i];
        /* 回访结果回流到教训库：当时注入过的教训，按这次成没成调置信度 */
        if (outcome === 'good' || outcome === 'bad'){
          try {
            if (typeof NLLoop !== 'undefined' && NLLoop.recordOutcome) NLLoop.recordOutcome(arr[i].loopIds, outcome);
          } catch (e) {}
        }
        break;
      }
    }
    save(arr);
    return hit;
  };

  /* 一条经验：回访后留下的一句话，下次同类题会带上它 */
  this.setLesson = function(id, text){
    var arr = load(), hit = null;
    var t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 90);
    for (var i = 0; i < arr.length; i++){
      if (arr[i].id === id){
        arr[i].lesson = t;
        hit = arr[i];
        break;
      }
    }
    save(arr);
    return hit;
  };

  /* 取最近结案、留有经验的条目：同领域优先，不够再拿其他领域补 */
  this.lessonsFor = function(domain, limit){
    limit = limit || 3;
    var c = load().filter(function(x){
      return (x.outcome === 'good' || x.outcome === 'bad') && x.lesson;
    });
    c.sort(function(a, b){ return (b.closedAt || 0) - (a.closedAt || 0); });
    var out = [];
    if (domain){
      c.forEach(function(x){ if (out.length < limit && x.domain === domain) out.push(x); });
    }
    c.forEach(function(x){ if (out.length < limit && out.indexOf(x) < 0) out.push(x); });
    return out.map(function(x){
      return { id: x.id, q: x.q, lesson: x.lesson, outcome: x.outcome, domain: x.domain };
    });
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

  /* 人机对赌记分牌：钉住时你押的把握 vs AI 的 bestP，回访结果出来后按 Brier 误差（越低越准）分胜负 */
  this.duel = function(){
    var c = this.closed().filter(function(x){
      return x.myP !== null && x.myP !== undefined && x.bestP !== null && x.bestP !== undefined;
    });
    if (!c.length) return null;
    var aiB = 0, myB = 0, aiWins = 0, myWins = 0, ties = 0, aiSum = 0, mySum = 0, hit = 0;
    c.forEach(function(x){
      var y = x.outcome === 'good' ? 1 : 0;
      var ae = Math.pow(x.bestP / 100 - y, 2);
      var me = Math.pow(x.myP / 100 - y, 2);
      aiB += ae; myB += me; aiSum += x.bestP; mySum += x.myP; hit += y;
      if (Math.abs(ae - me) < 1e-9) ties++;
      else if (ae < me) aiWins++;
      else myWins++;
    });
    var n = c.length;
    var aiBrier = Math.round(aiB / n * 1000) / 1000;
    var myBrier = Math.round(myB / n * 1000) / 1000;
    var rate = Math.round(hit / n * 100);
    var aiAvg = Math.round(aiSum / n), myAvg = Math.round(mySum / n);
    var who;
    if (n < 3){
      who = '已经攒了 ' + n + ' 条对赌记录，满 3 条出正式记分牌。';
    } else if (Math.abs(aiBrier - myBrier) < 0.02){
      who = '这轮你和 AI 打平：两边都押在 ' + ((aiAvg + myAvg) / 2).toFixed(0) + '% 左右，实际成了 ' + rate + '%。';
    } else if (myBrier < aiBrier){
      who = '这轮你比 AI 准：你平均押 ' + myAvg + '%，AI 押 ' + aiAvg + '%，实际成了 ' + rate + '%——下次可以更信自己的判断。';
    } else {
      who = '这轮 AI 比你准：你平均押 ' + myAvg + '%，AI 押 ' + aiAvg + '%，实际成了 ' + rate + '%——下次押注前把把握往下收 10 个点。';
    }
    return {
      n:n, aiWins:aiWins, myWins:myWins, ties:ties,
      aiBrier:aiBrier, myBrier:myBrier,
      aiAvg:aiAvg, myAvg:myAvg, rate:rate, text: who
    };
  };
}
