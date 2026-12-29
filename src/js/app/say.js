/* ===== scripts/say.js ===== */
/* ============================================================
   说话层 · 把「算出来的」翻译成「人看得懂的」
   - 数字换成人话：38% 对 26% →「明显更稳一些，但不是压倒性的」
   - 变化树：一步出手 → 三种回应 → 各自的下一步 → 最后走到哪
   所有函数都是纯函数：同样的输入，输出不变。
   ============================================================ */
function Say(){
  var self = this;

  function esc(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){
      return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c];
    });
  }
  function clean(s){
    return String(s == null ? '' : s).replace(/[。．.！!？?；;，,\s]+$/g, '');
  }
  function cut(s, n){
    s = clean(s).trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  this.clean = clean;
  this.cut = cut;

  /* ---------- 两名之间的差距 → 人话 ---------- */
  this.gap = function(gap){
    gap = Math.round((gap || 0) * 10) / 10;
    if (gap <= 5) return { band:'tie', short:'和第二名几乎打平',
      long:'它和下一名几乎打平。这种时候别急着二选一，先补上你最缺的那条信息。' };
    if (gap <= 9) return { band:'slight', short:'只比第二名高一点',
      long:'它只比下一名高一点点，顺序随时可能调过来，别把排名当定数。' };
    if (gap <= 15) return { band:'clear', short:'明显更稳一些',
      long:'它明显比别的路稳一些，但不是压倒性的——冒出一条新消息，差距就可能缩小。' };
    return { band:'strong', short:'明显领先',
      long:'它明显领先别的路。这是按你现在说的情况排的，不是保证。' };
  };

  /* ---------- 排名 → 人话 ---------- */
  this.rank = function(i, n){
    if (n === 2) return i === 0 ? '更可能' : '稍逊';
    var w = ['最有可能', '其次', '再次', '最不可能'];
    return w[Math.min(i, w.length - 1)];
  };

  /* ---------- 六项代价 → 人话 ---------- */
  var COST = { fin:'花钱', emo:'耗心神', tim:'耗时间', opp:'错过机会', rev:'难回头', rel:'伤感情' };
  this.cost = function(key){ return COST[key] || '有代价'; };

  /* ---------- 几种局面出现的可能 → 人话 ---------- */
  this.chance = function(p){
    if (p >= 40) return '很可能';
    if (p >= 25) return '有可能';
    return '机会不大';
  };

  /* ============================================================
     变化树：一步出手，后面会分出哪些叉
     你先走这一步 → 三种回应（顺利 / 不温不火 / 不顺）
                → 每种局面下你再怎么走 → 最后落到哪
     ============================================================ */
  this.tree = function(result, sc){
    if (!result || !result.prob || !Array.isArray(result.paths) || !result.paths.length) return '';
    var p = result.prob, paths = result.paths;
    var best = paths[p.bestIdx] || paths[0];
    if (!best) return '';
    var a = best.a || [];
    var list = (sc && Array.isArray(sc.scenarios) && sc.scenarios.length === 3) ? sc.scenarios : null;
    var byKey = {};
    (list || []).forEach(function(s){ byKey[s.key] = s; });
    if (!byKey.up || !byKey.flat || !byKey.down) list = null;

    var ev = String(best.evolve || '').split(/；|。/).map(clean).filter(Boolean);
    var risk = (result.risks && result.risks[p.bestIdx]) || null;
    var ranked = paths.map(function(x, i){ return { i:i, p:x.p, t:x.t }; })
      .sort(function(x, y){ return y.p - x.p; });
    var second = ranked[1] ? ranked[1].t : '';

    var none = { up:{ trigger:'事情进展得比预想顺利', landscape:'局面在往好的方向走。', action:'趁势往前，但别一次押满。' },
                 flat:{ trigger:'没有明显变好，也没有变坏', landscape:'事情停在原地，看不到方向。', action:'再观察一阵，先别加码。' },
                 down:{ trigger:'事情卡住，甚至开始变糟', landscape:'局面在变差，越拖越难回头。', action:'先停下来，别再往里投。' } };
    function scen(key){ return (list && byKey[key]) || none[key]; }

    var next = {
      up: a[1] ? '顺势走第二步：' + clean(a[1]) : (ev[0] || '这条路会越走越宽。'),
      flat: '先别加码。等到「' + cut(best.sg || '出现明确的好转迹象', 30) + '」出现，再往前走。',
      down: '停下来，别再加码。' +
        (risk && risk.mitigations && risk.mitigations[0] && (function(){ var m = 0; Object.keys(risk.dims || {}).forEach(function(k){ if (risk.dims[k] > m) m = risk.dims[k]; }); return m >= 3; })() ? clean(risk.mitigations[0]) + '。' : '') +
        (second ? '或者干脆换到「' + cut(second, 16) + '」那条路。' : '')
    };
    var leaf = {
      up: ev[0] || '路会越走越宽。',
      flat: '还在原地，只是多花了些时间。',
      down: ev[1] || '路会越走越窄，越拖越难改。'
    };
    var meta = [
      { key:'up',   cls:'good', name:'顺利的话', sign:'＋' },
      { key:'flat', cls:'flat', name:'不温不火的话', sign:'·' },
      { key:'down', cls:'bad',  name:'不顺的话', sign:'－' }
    ];

    var h = '<div class="tree">';
    h += '<div class="tree__root"><span class="tree__dot" aria-hidden="true"></span>' +
         '<div class="tree__rbody"><b>你先走出第一步</b><p>' + esc(clean(a[0] || best.t)) + '</p></div></div>';
    h += '<div class="tree__stem" aria-hidden="true"></div>';
    h += '<div class="tree__branches">';
    var chanceP = list ? null : null;
    meta.forEach(function(m){
      var s = scen(m.key);
      var chance = list ? self.chance(s.p) : '';
      h += '<section class="tree__branch tree__branch--' + m.cls + '">';
      h += '<header class="tree__bhead"><span class="tree__sign" aria-hidden="true">' + m.sign + '</span>' +
           '<b>' + m.name + '</b>' + (chance ? '<span class="tree__chance">' + chance + '</span>' : '') + '</header>';
      h += '<ol class="tree__steps">';
      h += '<li><em>你会看到</em><span>' + esc(cut(s.trigger, 46)) + '</span></li>';
      h += '<li><em>局面是</em><span>' + esc(cut(s.landscape, 64)) + '</span></li>';
      h += '<li><em>你这样做</em><span>' + esc(cut(s.action, 50)) + '</span></li>';
      h += '<li><em>下一步</em><span>' + esc(cut(next[m.key], 60)) + '</span></li>';
      h += '</ol>';
      h += '<p class="tree__leaf"><em>结果</em>' + esc(cut(leaf[m.key], 56)) + '</p>';
      h += '</section>';
    });
    h += '</div></div>';
    return h;
  };

  /* ---------- 一句话交代「几种局面」里最该看哪个 ---------- */
  this.scenarioLead = function(sc){
    if (!sc) return '';
    var frag = Math.round((sc.fragility || 0) * 100);
    var down = 0;
    (sc.scenarios || []).forEach(function(s){ if (s.key === 'down') down = s.p; });
    var head = '假设你走了这一步，后面大概率是下面三种局面之一。';
    if (down >= 35 || frag >= 55) return head + '最坏的那种不算小，先看看它会坏到哪。';
    if (down <= 15) return head + '最坏的那种机会不大，但也不是零。';
    return head + '顺和不顺都有可能，所以下面三种都摆出来。';
  };
}
var say = new Say();
