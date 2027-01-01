/* ===== scripts/viz.js ===== */
/* ============================================================
   耐良 · 可视化组件库 Viz
   全部由内核真实数据驱动；纯函数返回 HTML 字符串；
   内联 SVG 用 currentColor / CSS 变量，自动适配四套主题。
   ============================================================ */

function Viz(){

  /* 本地说法层：按用户原话取钩子、按内容选句架（无网络、离线可用） */
  var voice = new Voice();

  function esc(s){
    return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;')
      .replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  }
  function num(v){ return Math.round(v * 10) / 10; }
  function shorten(s, n){
    s = String(s || '');
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  /* ---------- 0. 结论摘要 ----------
     一屏之内回答：最可能是哪条、多少概率、代价多大、这个结论有多稳 */
  /* ---------- 0. 结论卡：先给人话，数字收进「想看数字」 ---------- */
  this.verdict = function(result){
    if (!result || !result.prob || !Array.isArray(result.paths) || !result.paths.length) return '';
    var p = result.prob, paths = result.paths;
    var best = paths[p.bestIdx] || paths[0];
    if (!best) return '';
    var ranked = paths.map(function(x, i){ return { i:i, id:x.id, p:x.p, t:x.t }; })
      .sort(function(a, b){ return b.p - a.p; });
    var second = ranked[1];
    var gap = second ? Math.round((best.p - second.p) * 10) / 10 : 0;
    var gw = say.gap(gap);
    var tie = gw.band === 'tie';
    var risk = result.risks && result.risks[p.bestIdx];
    var aiV = (result.__ai && result.__ai.verdict) || null;
    var aiSrc = (result.__ai && result.__ai.srcNote) || '';

    /* 问法：同一件事换个问法，该看的账不一样 */
    var syn = result.analysis && result.analysis.syntax;
    var askLine = '';
    if (syn && syn.label){
      askLine = '<div class="verdict__ask"><span class="verdict__ask-tag">问法 · ' + esc(syn.label) + '</span>' +
        (syn.left && syn.right ? '<span class="verdict__ask-txt">' + esc(syn.left) + ' / ' + esc(syn.right) + '</span>' : '') +
        '</div>' +
        (syn.hint ? '<div class="verdict__ask-hint">' + esc(syn.hint) + '</div>' : '');
    }

    var h = '<div class="verdict">';
    h += '<div class="verdict__eyebrow">这次的结论' +
         (aiSrc ? '<span class="verdict__src">' + esc(aiSrc) + '</span>' : '') + '</div>';
    h += askLine;

    /* 主句：AI 给标题就用 AI 的；本地也要说成一句完整的话 */
    if (aiV && aiV.headline) h += '<div class="verdict__headline">' + esc(aiV.headline) + '</div>';
    h += '<div class="verdict__lead">' + (tie ? '可以先走的一步' : '更稳的一步') + '</div>';
    h += '<div class="verdict__path">' + esc(aiV && aiV.path ? aiV.path : shorten(best.t, 34)) + '</div>';
    if (!(aiV && aiV.headline)){
      var first = (best.a && best.a[0]) ? say.clean(best.a[0]) : '';
      if (first) h += '<div class="verdict__leadline">' + esc(first) + '。</div>';
    }

    /* 为什么：两三句短话，不堆数字 */
    var whyLead = tie ? '它和第二名几乎打平'
      : (gap <= 9 ? '它只比第二名高一点'
        : (gap <= 15 ? '它比第二名稳一些，但不是压倒性的' : '它比第二名领先不少'));
    h += '<ul class="verdict__why">';
    h += '<li>' + esc(whyLead) + (tie ? '。先别急着定下来。' : '。') + '</li>';
    if (aiV && aiV.note){
      h += '<li>' + esc(aiV.note) + '</li>';
    } else {
      var worry = String(best.rtext || '').split(/[；;。]/).map(say.clean).filter(Boolean)[0] || '';
      if (worry) h += '<li>最要小心的是：' + esc(say.cut(worry, 44)) + '。</li>';
      if (risk && risk.dims){
        var tk = '', tv = -1;
        Object.keys(risk.dims).forEach(function(k){ if (risk.dims[k] > tv){ tv = risk.dims[k]; tk = k; } });
        if (tk && tv >= 3) h += '<li>代价主要在「' + esc((NLData.RISK_DIMS && NLData.RISK_DIMS[tk]) ? NLData.RISK_DIMS[tk].name : tk) +
          '」上——这条路上最容易' + esc(say.cost(tk)) + '。</li>';
      }
    }
    h += '</ul>';
    h += '<div class="verdict__note">' + esc(gw.long) + '</div>';

    /* 不做的账：维持 / 等待 / 退出类路径哪怕不是最优，也有成本 */
    var stay = null, stayIdx = -1;
    paths.forEach(function(x, xi){
      if (!stay && /现状|维持|观望|等待|暂缓|不选|先不动|不辞|放弃|退出|止损|收手|按兵不动|留在原地|保持原样|什么都不做|继续现在|暂不/.test(x.t) &&
          !/换品类|换位置|换方向|换货/.test(x.t)){
        stay = x; stayIdx = (x.idx !== undefined) ? x.idx : xi;
      }
    });
    if (stay && !(syn && syn.kind === 'diagnose')){
      var stayIsBest = stayIdx === p.bestIdx;
      var sRisk = (result.risks && result.risks[stayIdx]) || null;
      var sk = '', sv = 0;
      if (sRisk && sRisk.dims){
        Object.keys(sRisk.dims).forEach(function(k){ if (sRisk.dims[k] > sv){ sv = sRisk.dims[k]; sk = k; } });
      }
      if (stayIsBest){
        h += '<div class="verdict__stay">不做的账也要算清：你选的<b>' + esc(shorten(stay.t, 16)) + '</b> 也有代价' +
          (sk ? '——最吃亏的地方是容易' + esc(say.cost(sk)) : '') + '。「不动」本身也是一种选择，别把它当成没选。</div>';
      } else {
        h += '<div class="verdict__stay">不做的账：<b>' + esc(shorten(stay.t, 16)) + '</b> 也有代价' +
          (sk ? '——最吃亏的地方是容易' + esc(say.cost(sk)) : '') + '。</div>';
      }
    }

    /* 补充三问：让你看见「你填的确实被算进去了」 */
    if (result.__extra && result.__extra.items && result.__extra.items.length){
      h += '<div class="verdict__extra">已把你补充的 ' + result.__extra.items.length + ' 项（' +
        esc(shorten(result.__extra.items.join('；'), 44)) + '）算进这次推演。</div>';
    }
    var numEnts = (result.analysis && result.analysis.entities) || [];
    var numSeen = {}, numList = [];
    numEnts.forEach(function(e){
      if ((e.type === 'money' || e.type === 'time') && !numSeen[e.raw]){ numSeen[e.raw] = 1; numList.push(e.raw); }
    });
    var aiFacts = (result.__ai && result.__ai.facts && result.__ai.facts.length) ? result.__ai.facts : null;
    if (numList.length && !aiFacts){
      h += '<div class="verdict__nums">你提到的 ' + esc(numList.slice(0, 3).join('、')) + '，已按具体数字算进这次推演。</div>';
    }
    /* AI 第一步先抠出来的事实：让用户一眼看到「它真的读了我说的」 */
    if (aiFacts){
      h += '<div class="verdict__facts">它用上了你说的：' + esc(aiFacts.slice(0, 4).join(' · ')) + '</div>';
    }
    h += '<div class="verdict__honest">' +
         esc(aiV && aiV.honest ? aiV.honest : '这是按你现在说的情况估的，不是定数。多知道一件事，顺序就可能变。') +
         '</div>';

    /* AI 模式第二意见：本地模型同时算了一遍，把差异摆出来 */
    var echo = result.__localEcho;
    if (echo && echo.localPosteriors && result.prob && result.prob.posteriors){
      var dif = 0;
      echo.localPosteriors.forEach(function(v, ei){
        var av = result.prob.posteriors[ei];
        if (typeof av === 'number') dif = Math.max(dif, Math.abs(v - av));
      });
      var sameBest = echo.localBestIdx === result.prob.bestIdx;
      if (echo.aligned === false){
        /* AI 重写了四条路，两边编号对不上：直接说本地更看好哪条，不硬比第一名 */
        h += '<div class="verdict__echo"><b>第二意见 · 本地模型</b>：它单独算了一遍，更看好「' +
          esc(shorten(echo.localBestTitle || '', 22)) + '」' +
          (typeof echo.localBestP === 'number' ? '（' + echo.localBestP + '%）' : '') +
          '。AI 重排了四条路，两边的分法不同，当个参照。</div>';
      } else {
        h += '<div class="verdict__echo"><b>第二意见 · 本地模型</b>：它和 AI 的判断' +
          (dif <= 8 ? '基本一致。'
            : (sameBest ? '排出来的第一名相同，只是把握大小不同——这道题对假设比较敏感。'
              : '连第一名都不一样——这道题对假设很敏感，别只看一个数。')) + '</div>';
      }
    }

    /* 这次是怎么核出来的：多算一遍互证 / 本地复核改没改 —— 让「多想几遍」看得见 */
    var runs = result.__runs;
    if (runs){
      var rParts = [];
      if (runs.n > 1){
        rParts.push(runs.agree ? '这道题并行推了两遍，结论一致'
          : (runs.arbitrated && runs.arbiterOk ? '两遍结论不一样，已让 AI 再定夺一次'
            : (runs.arbitrated ? '两遍结论不一样，定夺没成，先用先到的那遍' : '两遍结论不一样，先用先到的那遍')));
      }
      if (runs.review && runs.review.issues && runs.review.issues.length){
        rParts.push('本地内核复核提了 ' + runs.review.issues.length + ' 点，' +
          (runs.review.failed ? 'AI 没能重写，保留原稿'
            : (runs.review.changed ? 'AI 据此改了结论' : 'AI 核对后维持原判')));
      }
      if (rParts.length) h += '<div class="verdict__runs">' + esc(rParts.join('；') + '。') + '</div>';
    }

    /* 参考过的旧经验：他以前记下的决定结果，这次算进去了 */
    var expList = result.__exp;
    if (expList && expList.length){
      h += '<details class="verdict__exp"><summary>这次参考了你以前记下的 ' + expList.length + ' 条经验</summary><ul>';
      expList.forEach(function(x){
        var t = (x && x.lesson) ? String(x.lesson) : '';
        if (t) h += '<li>' + esc(t) + '</li>';
      });
      h += '</ul></details>';
    }

    /* 数字全部收进折叠：想看再点开 */
    h += '<details class="verdict__fold"><summary>想看数字</summary>';
    h += '<div class="verdict__main"><span class="verdict__id">' + esc(best.id) + '</span>' +
         '<span class="verdict__prob">' + best.p + '<small>%</small></span></div>';
    h += '<div class="verdict__bars">';
    ranked.forEach(function(r, ri){
      h += '<div class="verdict__bar">' +
           '<span class="verdict__bar-id">' + esc(r.id) + '</span>' +
           '<span class="verdict__rank">' + esc(say.rank(ri, ranked.length)) + '</span>' +
           '<span class="verdict__track"><span class="verdict__fill' + (r.i === p.bestIdx ? ' is-best' : '') +
           '" style="width:' + Math.max(2, r.p) + '%"></span></span>' +
           '<span class="verdict__bar-p">' + r.p + '%</span></div>';
    });
    h += '</div>';
    h += '<div class="verdict__tags">';
    if (aiV && aiV.tags && aiV.tags.length){
      aiV.tags.forEach(function(tg, ti){
        if (ti < 3) h += '<span class="verdict__tag">' + esc(tg.k) + ' <strong>' + esc(tg.v) + '</strong></span>';
      });
    } else {
      h += '<span class="verdict__tag">代价 <strong>' + esc(risk ? risk.level : '—') + '</strong></span>';
      h += '<span class="verdict__tag">比第二名 <strong>' + (tie ? '几乎打平' : '高 ' + gap + ' 个点') + '</strong></span>';
    }
    h += '</div>';
    h += '</details>';

    h += '<div class="verdict__actbar">' +
         '<button type="button" class="btn btn--ghost btn--sm verdict__pin" data-action="journalOpen">记下这个决定</button>' +
         '<button type="button" class="btn btn--ghost btn--sm" data-action="ticketOpen">存成一张图</button>' +
         '<button type="button" class="btn btn--ghost btn--sm" data-action="speak">读给我听</button>' +
         '<button type="button" class="btn btn--ghost btn--sm" data-action="deepGo" data-ai-only>让 AI 再往深想想 ↓</button>' +
         '<button type="button" class="btn btn--ghost btn--sm verdict__only" data-action="onlyVerdict" aria-pressed="false">只看结论</button>' +
         '</div>';
    h += '</div>';
    return h;
  };

  /* ---------- 1. 先验 vs 后验概率对比条 ----------
     展示贝叶斯调整：灰条是先验，金条是后验，直观看到「证据如何改变判断」 */
  /* ---------- 1. 几条路，哪条更靠得住（人话排序，数字折叠） ---------- */
  this.probChart = function(result){
    if (!result || !result.prob || !Array.isArray(result.paths)) return '';
    var paths = result.paths, prob = result.prob;
    var priors = prob.priors, posts = prob.posteriors;
    var aiProb = (result.__ai && result.__ai.prob) || null;
    var ranked = paths.map(function(x, i){ return { i:i, id:x.id, p:posts[i], t:x.t }; })
      .sort(function(a, b){ return b.p - a.p; });
    var h = '<div class="viz-card">';
    h += '<p class="viz-card__hint">' + esc(aiProb && aiProb.hint ? aiProb.hint : voice.probHint(result)) + '</p>';
    h += '<ol class="prank">';
    ranked.forEach(function(r, ri){
      h += '<li class="prank__item' + (ri === 0 ? ' is-top' : '') + '">' +
           '<span class="prank__no">' + (ri + 1) + '</span>' +
           '<span class="prank__rank">' + esc(say.rank(ri, ranked.length)) + '</span>' +
           '<span class="pchart__name">' + esc(r.t) + '</span></li>';
    });
    h += '</ol>';
    h += '<details class="viz-fold"><summary>想看数字</summary>';
    h += '<div class="pchart">';
    paths.forEach(function(p, i){
      var delta = posts[i] - priors[i];
      var dsign = delta > 0 ? '+' : '';
      var dcls = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
      h += '<div class="pchart__row">';
      h += '<div class="pchart__label"><span class="pchart__id">' + esc(p.id) + '</span>' +
           '<span class="pchart__name">' + esc(p.t) + '</span></div>';
      h += '<div class="pchart__bars">';
      h += '<div class="pchart__track"><div class="pchart__fill pchart__fill--prior" style="--p:' + priors[i] + '%"></div>' +
           '<span class="pchart__val">' + priors[i] + '%</span></div>';
      h += '<div class="pchart__track"><div class="pchart__fill pchart__fill--post' +
           (i === prob.bestIdx ? ' is-best' : '') + '" style="--p:' + posts[i] + '%"></div>' +
           '<span class="pchart__val">' + posts[i] + '%</span></div>';
      h += '</div>';
      h += '<div class="pchart__delta pchart__delta--' + dcls + '">' + dsign + delta + '</div>';
      h += '</div>';
    });
    h += '</div>';
    h += '<p class="viz-card__legend">灰条是这类事的一般情况，亮条是结合你的描述估的。</p>';
    h += '</details>';
    h += '<div class="viz-card__foot">' + esc(aiProb && aiProb.foot ? aiProb.foot :
         '数字只用来排先后，不是精确测量。') + '</div>';
    h += '</div>';
    return h;
  };

  /* ---------- 2. 六维风险雷达图 ----------
     多条路径叠加，点击图例切换高亮；六维 = 财务/情绪/时间/机会/可逆/关系 */
  this.riskRadar = function(result, focusIdx){
    if (!result || !Array.isArray(result.paths)) return '';
    var paths = result.paths, risks = result.risks;
    if (!risks || !risks.length) return '';
    var dims = NLData.RISK_DIMS;
    var keys = Object.keys(dims);
    var n = keys.length;
    focusIdx = focusIdx || 0;
    var cx = 150, cy = 132, R = 96;
    function pt(i, r){
      var ang = -Math.PI / 2 + i * 2 * Math.PI / n;
      return [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r];
    }
    var colors = ['var(--gold-400)','var(--info-400)','var(--ok-400)','var(--danger-400)','var(--gold-300)'];

    var h = '<div class="viz-card">';
    var aiRadarHints = (result.__ai && result.__ai.radar && result.__ai.radar.hints) || null;
    h += '<p class="viz-card__hint">' + esc((aiRadarHints && aiRadarHints[focusIdx]) || voice.radarHint(result, focusIdx)) + '</p>';
    h += '<div class="radar">';
    h += '<svg viewBox="0 0 300 268" class="radar__svg" role="img" aria-label="六维风险雷达图">';

    // 同心网格
    for (var g = 1; g <= 5; g++){
      var pts = [];
      for (var i = 0; i < n; i++){ var q = pt(i, R * g / 5); pts.push(q[0].toFixed(1)+','+q[1].toFixed(1)); }
      h += '<polygon points="' + pts.join(' ') + '" fill="none" stroke="var(--border-1)" stroke-width="1"/>';
    }
    // 轴线 + 标签
    for (var i2 = 0; i2 < n; i2++){
      var e = pt(i2, R);
      h += '<line x1="'+cx+'" y1="'+cy+'" x2="'+e[0].toFixed(1)+'" y2="'+e[1].toFixed(1)+'" stroke="var(--border-1)" stroke-width="1"/>';
      var lp = pt(i2, R + 20);
      var anchor = Math.abs(lp[0]-cx) < 6 ? 'middle' : lp[0] > cx ? 'start' : 'end';
      h += '<text x="'+lp[0].toFixed(1)+'" y="'+(lp[1]+4).toFixed(1)+'" text-anchor="'+anchor+'" ' +
           'fill="var(--text-3)" font-size="11">' + esc(dims[keys[i2]].name) + '</text>';
    }

    // 每条路径一个多边形，聚焦路径最后画且填充
    var order = paths.map(function(p,i){ return i; }).filter(function(i){ return i !== focusIdx; }).concat([focusIdx]);
    order.forEach(function(pi){
      if (!risks[pi]) return;
      var d = risks[pi].dims;
      var pts = [];
      for (var k = 0; k < n; k++){ var val = Math.max(0.4, Math.min(5, d[keys[k]] || 0)); var q2 = pt(k, R * val / 5); pts.push(q2[0].toFixed(1)+','+q2[1].toFixed(1)); }
      var isFocus = pi === focusIdx;
      h += '<polygon points="' + pts.join(' ') + '" fill="' + (isFocus ? colors[0] : 'none') +
           '" fill-opacity="' + (isFocus ? '0.15' : '0') + '" stroke="' + colors[pi % colors.length] +
           '" stroke-width="' + (isFocus ? '2.4' : '1.3') + '" stroke-opacity="' + (isFocus ? '1' : '0.5') + '"/>';
      if (isFocus){
        for (var k2 = 0; k2 < n; k2++){
          var val2 = Math.max(0.4, Math.min(5, d[keys[k2]] || 0)); var q3 = pt(k2, R * val2 / 5);
          h += '<circle cx="'+q3[0].toFixed(1)+'" cy="'+q3[1].toFixed(1)+'" r="3" fill="'+colors[0]+'"/>';
        }
      }
    });
    h += '</svg>';

    // 图例（可点击切换）
    h += '<div class="radar__legend">';
    paths.forEach(function(p, i){
      h += '<button type="button" class="radar__chip' + (i === focusIdx ? ' is-active' : '') +
           '" data-action="radarFocus" data-index="' + i + '">' +
           '<span class="radar__swatch" style="background:' + colors[i % colors.length] + '"></span>' +
           esc(p.id) + ' <span class="radar__risk">' + (risks[i] ? risks[i].level : '') + '</span></button>';
    });
    h += '</div></div>';

    // 聚焦路径的风险明细与缓解建议
    var fr = risks[focusIdx];
    if (fr){
      h += '<div class="radar__detail"><div class="radar__detail-title">' + esc(paths[focusIdx].id) +
           ' · 代价<strong>' + esc(fr.level) + '</strong></div>';
      h += '<ul class="radar__mitig">' + fr.mitigations.map(function(m){ return '<li>' + esc(m) + '</li>'; }).join('') + '</ul></div>';
    }
    h += '</div>';
    return h;
  };

  /* ---------- 3. 往后推几步（可换路） ----------
     先给结论，再摊开四步；标出最便宜的回退点 */
  /* ---------- 3. 往后看几步：一步出手，会分出哪些叉 ---------- */
  this.chainTimeline = function(result, focusIdx, sc){
    if (!result || !Array.isArray(result.paths)) return '';
    var chains = result.chains, paths = result.paths;
    if (!chains || !chains.length) return '';
    focusIdx = Math.max(0, Math.min(chains.length - 1, focusIdx || 0));
    var c = chains[focusIdx];
    var p = paths[focusIdx] || {};
    var isBest = (result.prob && focusIdx === result.prob.bestIdx);

    var h = '<div class="viz-card">';

    var aiC = (result.__ai && result.__ai.chain) || null;
    var risk = result.risks && result.risks[focusIdx];
    if (aiC && aiC.leads && aiC.leads[focusIdx]){
      h += '<p class="chain-lead">' + esc(aiC.leads[focusIdx]) + '</p>';
    } else {
      h += '<p class="chain-lead">如果走 <b>' + esc(p.id || '?') + '</b>：代价' +
           esc(risk ? risk.level : '—') + '，' +
           (c.narrowing ? '走到第三步以后就很难掉头了' : '到第三步之前都还能退') + '。</p>';
    }

    // 变化树：第一步 → 三种回应 → 下一步 → 结果（默认收成一行，想看再展开）
    if (isBest && sc){
      h += '<details class="viz-fold tree-fold"><summary>展开看：这一步出去，后面会分出哪三种情况</summary>';
      h += '<h3 class="tree__title">走出这一步，后面会分出三种情况</h3>';
      h += say.tree(result, sc);
      h += '</details>';
      if (aiC && aiC.notes && aiC.notes[focusIdx]){
        h += '<div class="chain-note' + (c.narrowing ? ' chain-note--warn' : '') + '">' + esc(aiC.notes[focusIdx]) + '</div>';
      }
    }

    // 四步时间线：想细看再展开
    h += '<details class="viz-fold chain-fold"><summary>一步一步看</summary>';
    h += '<div class="tl">';
    var nature = { '你':'你能控制', '环境':'你控制不了，只能看反应', '局面':'开始定型，改起来变贵', '后续':'这时候才需要决定' };
    c.steps.forEach(function(s, i){
      var actorCls = {'你':'self','环境':'env','局面':'board','后续':'next'}[s.actor] || 'env';
      h += '<div class="tl__item tl__item--' + actorCls + (i === 0 ? ' is-first' : '') + '">';
      h += '<div class="tl__node"><span>' + (i + 1) + '</span></div>';
      h += '<div class="tl__body"><div class="tl__actor">' + esc(s.actor) +
           '<em class="tl__nature">' + esc(nature[s.actor] || '') + '</em></div>' +
           '<div class="tl__text">' + esc(s.text) + '</div></div>';
      h += '</div>';
    });
    h += '</div></details>';

    if (!(isBest && sc)){
      if (aiC && aiC.notes && aiC.notes[focusIdx]){
        h += '<div class="chain-note' + (c.narrowing ? ' chain-note--warn' : '') + '">' + esc(aiC.notes[focusIdx]) + '</div>';
      } else if (c.narrowing){
        h += '<div class="chain-note chain-note--warn"><b>第二步是分水岭。</b>事情一旦没按预想的发展，就别再往这条路上加码。</div>';
      } else {
        h += '<div class="chain-note"><b>前两步随时可以退。</b>这时候停下代价最小；到了第三步，改主意就贵了。</div>';
      }
    }
    h += '<p class="chain-foot">' + esc(aiC && aiC.foot ? aiC.foot : '真正的决定，等走到第四步再做。现在不用把后面几步都答应下来。') + '</p>';
    h += '</div>';
    return h;
  };

  /* ---------- 4. 三情景卡片 ----------
     乐观/中性/悲观，概率来自情景引擎基于脆弱度的推导 */
  this.scenarioBoard = function(sc, result, focusIdx, activeIdx){
    if (!sc || !result || !Array.isArray(result.paths)) return '';
    var h = '<div class="viz-card">';
    var isBase = (typeof focusIdx !== 'number') || !result.prob || focusIdx === result.prob.bestIdx;
    var aiSc = (isBase && result && result.__ai && result.__ai.scenario) || null;
    var active = 0;
    if (typeof activeIdx === 'number' && activeIdx >= 0 && activeIdx < sc.scenarios.length){
      active = activeIdx;
    } else {
      sc.scenarios.forEach(function(s, i){ if (s.tone === 'flat') active = i; });
    }
    h += '<p class="scen-scope">看这条路的三种局面：<b>' + esc(sc.baseId || '?') + '</b> · ' + esc(shorten(sc.baseTitle || '', 22)) + '</p>';
    h += '<p class="viz-card__hint">' + esc(aiSc && aiSc.hint ? aiSc.hint : voice.scenarioHint(sc, result)) + '</p>';
    h += '<div class="scen-tabs" role="tablist" aria-label="三种局面">';
    sc.scenarios.forEach(function(s, i){
      h += '<button type="button" class="scen-tab' + (i === active ? ' is-active' : '') + '" role="tab"' +
           ' aria-selected="' + (i === active ? 'true' : 'false') + '" data-action="scenTab" data-index="' + i + '">' +
           '<span>' + esc(s.label) + '</span><b>' + esc(s.p) + '%</b></button>';
    });
    h += '</div>';
    h += '<div class="scen-grid" data-active="' + active + '">';
    sc.scenarios.forEach(function(s, i){
      h += '<div class="scen scen--' + s.tone + (i === active ? ' is-active' : '') + '" data-index="' + i + '" role="tabpanel">';
      h += '<div class="scen__top"><span class="scen__label">' + esc(s.label) + '</span>' +
           '<span class="scen__p">' + esc(say.chance(s.p)) + '</span></div>';
      h += '<div class="scen__bar"><div class="scen__bar-fill" style="--p:' + s.p + '%"></div></div>';
      h += '<div class="scen__sec"><span class="scen__k">你会看到</span><span>' + esc(s.trigger) + '</span></div>';
      h += '<div class="scen__sec"><span class="scen__k">局面</span><span>' + esc(say.cut(s.landscape, 90)) + '</span></div>';
      h += '<div class="scen__sec"><span class="scen__k">你这样做</span><span>' + esc(say.cut(s.action, 70)) + '</span></div>';
      h += '</div>';
    });
    h += '</div>';
    h += '<div class="fork"><div class="fork__title">盯住这一对信号</div>';
    h += '<div class="fork__row"><span class="fork__tag fork__tag--good">往好走了</span><span>' + esc(sc.fork.up) + '</span></div>';
    h += '<div class="fork__row"><span class="fork__tag fork__tag--bad">往坏走了</span><span>' + esc(sc.fork.down) + '</span></div>';
    h += '<div class="fork__foot">' + esc(sc.fork.window) + '</div></div>';
    h += '<div class="viz-card__foot">三种局面合起来是全部可能。这是估计，不是预言。</div>';
    h += '</div>';
    return h;
  };

  /* ---------- 5. 信号看板（可勾选 + 持久化由 UI 层负责） ---------- */
  this.signalBoard = function(result, checkedMap){
    if (!result || !Array.isArray(result.paths) || !result.signals) return '';
    var signals = result.signals;
    checkedMap = checkedMap || {};
    var best = (result.paths && result.prob && result.paths[result.prob.bestIdx]) || null;
    // 只盯推荐那条路的信号：别的路的信号混进来，会让人今天就想把四件事都做了
    var watch = signals.watch.filter(function(s){ return !best || !s.source || s.source === best.id; });
    if (watch.length < 2) watch = signals.watch;
    var h = '<div class="viz-card">';
    var aiSg = (result && result.__ai && result.__ai.signals) || null;
    h += '<p class="viz-card__hint">' + esc(aiSg && aiSg.hint ? aiSg.hint : voice.signalHint(result)) + '</p>';

    h += '<div class="sig-group"><div class="sig-group__title">今天做这三件</div>';
    signals.today.forEach(function(t){
      var key = 't' + t.n;
      var on = !!checkedMap[key];
      h += '<label class="sig-item' + (on ? ' is-checked' : '') + '">' +
           '<input type="checkbox" class="sig-item__cb" data-action="signalCheck" data-key="' + key + '"' + (on ? ' checked' : '') + '>' +
           '<span class="sig-item__box" aria-hidden="true"></span>' +
           '<span class="sig-item__text">' + esc(t.text) + '</span></label>';
    });
    h += '</div>';

    h += '<div class="sig-group"><div class="sig-group__title">之后盯住这几条</div>';
    watch.slice(0, 4).forEach(function(s, i){
      var key = 'w' + i;
      var on = !!checkedMap[key];
      var mark = s.type === 'good' ? 'good' : s.type === 'bad' ? 'bad' : 'fact';
      h += '<label class="sig-item sig-item--' + mark + (on ? ' is-checked' : '') + '">' +
           '<input type="checkbox" class="sig-item__cb" data-action="signalCheck" data-key="' + key + '"' + (on ? ' checked' : '') + '>' +
           '<span class="sig-item__box" aria-hidden="true"></span>' +
           '<span class="sig-item__text"><b>' + (s.type === 'bad' ? '出现就停手：' : '出现就继续：') + '</b>' + esc(s.text) + '</span></label>';
    });
    h += '</div></div>';
    return h;
  };

  /* ---------- 6. 敏感性：哪个假设一变，结论就变 ---------- */
  this.sensitivityPanel = function(sens, levels, liveResult, result){
    if (!sens || !result || !Array.isArray(result.paths)) return '';
    levels = levels || {};
    /* 影响力太小（<3 个百分点）的假设不摆滑块：拖了也看不出变化，
       只会让人以为坏了。归到末尾一句话里。 */
    var activeRows = sens.rows.filter(function(r){ return r.swing >= 3; });
    if (!activeRows.length) activeRows = sens.rows.slice(0, 1);
    var quietRows = sens.rows.filter(function(r){ return activeRows.indexOf(r) === -1; });
    var maxSwing = 1;
    activeRows.forEach(function(r){ if (r.swing > maxSwing) maxSwing = r.swing; });
    var top = activeRows[0];

    var h = '<div class="viz-card">';

    // 结论：先告诉用户该担心哪个
    var aiSens = (result && result.__ai && result.__ai.sens) || null;
    h += '<div class="sens-verdict' + (top && top.flip ? ' is-urgent' : '') + '">';
    if (aiSens && aiSens.verdictTitle){
      h += '<b>' + esc(aiSens.verdictTitle) + '</b>' +
           '<span>' + esc(aiSens.verdictSub || '') + '</span>';
    } else if (top && top.flip){
      h += '<b>先弄清这件事：' + esc(top.label) + '</b>' +
           '<span>它一变，答案就跟着换。这是最该先去弄清楚的一件事。</span>';
    } else {
      var basePath = null;
      result.paths.forEach(function(pp){ if (pp.id === sens.baseBestId) basePath = pp; });
      h += '<b>答案比较稳</b>' +
           '<span>不管哪件事变了，最稳妥的做法都还是「' +
           esc(basePath ? shorten(basePath.t, 18) : sens.baseBestId) + '」，只是把握大小会变。</span>';
    }
    h += '</div>';

    // 当前假设下的实时结果
    if (liveResult){
      var changed = liveResult.bestIdx !== -1 && liveResult.paths[liveResult.bestIdx];
      h += '<div class="sens-live"><div class="sens-live__label">按你现在的拖动</div><div class="sens-live__bars">';
      liveResult.paths.forEach(function(pp, i){
        h += '<div class="sens-live__bar"><span>' + esc(pp.id) + '</span>' +
             '<div class="sens-live__track"><div class="sens-live__fill' + (i === liveResult.bestIdx ? ' is-best' : '') +
             '" style="width:' + Math.max(2, liveResult.posteriors[i]) + '%"></div></div>' +
             '<span class="sens-live__num">' + liveResult.posteriors[i] + '%</span></div>';
      });
      h += '</div><div class="sens-live__best">最可能 → <strong>' +
           esc(changed ? liveResult.paths[liveResult.bestIdx].id : '?') + '</strong></div></div>';
    }

    // 四个假设：按影响力排序，每个都给出「推到头会怎样」
    h += '<div class="sens-list">';
    activeRows.forEach(function(row){
      var lv = levels[row.id] || 0;
      var width = Math.max(8, Math.round(row.swing / maxSwing * 100));
      h += '<div class="sens-item' + (row.flip ? ' is-flip' : '') + '">';
      h += '<div class="sens-item__top">' +
           '<span class="sens-item__name">' + esc(row.label) + '</span>' +
           (row.flip ? '<span class="sens-item__flag">它一变，答案就变</span>'
                     : '<span class="sens-item__flag sens-item__flag--calm">只影响把握大小</span>') + '</div>';
      if (row.plain) h += '<div class="sens-item__plain">（' + esc(row.plain) + '）</div>';
      h += '<div class="sens-item__impact" title="能移动 ' + row.swing + ' 个百分点"><span style="width:' + width + '%"></span></div>';
      h += '<div class="sens-item__ends">' +
           '<span>' + esc(row.lowLabel) + '<b>' + (row.lowBestId === sens.baseBestId ? '答案不变' : '答案会变') + '</b></span>' +
           '<span>' + esc(row.highLabel) + '<b>' + (row.highBestId === sens.baseBestId ? '答案不变' : '答案会变') + '</b></span></div>';
      h += '<input type="range" class="sens-knob__range" min="-1" max="1" step="1" value="' + lv +
           '" data-action="sensSlide" data-knob="' + row.id + '" aria-label="' + esc(row.label) + '">';
      h += '</div>';
    });
    h += '</div>';

    if (quietRows.length){
      h += '<p class="sens-quiet">「' +
           quietRows.map(function(r){ return esc(r.label); }).join('」「') +
           '」不管怎么变，答案都不变，不用纠结。</p>';
    }

    h += '<button type="button" class="btn btn--sm btn--outline sens-reset" data-action="sensReset">恢复原样</button>';
    h += '<p class="chain-foot">' + esc(aiSens && aiSens.note ? aiSens.note : voice.sensFoot(sens, top)) + '</p>';
    h += '</div>';
    return h;
  };


  /* ---------- 7. 内核透视：结论是怎么算出来的 ----------
     不罗列指标，按「读懂 → 参照 → 计算 → 可信度」四步讲人话 */
  /* ---------- 7. 它是怎么想出来的：四句话说清，原始指标收起 ---------- */
  this.insightCards = function(result){
    if (!result || !Array.isArray(result.paths)) return '';
    var aiI = (result && result.__ai && result.__ai.insight) || null;
    if (aiI && aiI.steps && aiI.steps.length){
      var ah = '<div class="viz-card">';
      if (aiI.lead) ah += '<p class="ker__lead">' + esc(aiI.lead) + '</p>';
      ah += '<details class="viz-fold ker-fold"><summary>展开看它是怎么一步步推出来的</summary>';
      ah += '<ol class="ker">';
      aiI.steps.slice(0, 4).forEach(function(st, si){
        ah += '<li class="ker__item"><span class="ker__no">' + (si + 1) + '</span><div class="ker__body">' +
              '<div class="ker__title">' + esc(st.title) + '</div>' +
              '<p>' + esc(st.text) + '</p></div></li>';
      });
      ah += '</ol>';
      if (aiI.caveat) ah += '<p class="ker__caveat">' + esc(aiI.caveat) + '</p>';
      if (aiI.metrics && aiI.metrics.length){
        ah += '<details class="ker-more"><summary>看原始指标</summary><div class="metric-grid">';
        aiI.metrics.slice(0, 6).forEach(function(m){
          ah += '<div class="metric"><div class="metric__val">' + esc(m.value) + '</div>' +
                '<div class="metric__label">' + esc(m.label) + '</div>' +
                (m.sub ? '<div class="metric__sub">' + esc(m.sub) + '</div>' : '') + '</div>';
        });
        ah += '</div></details>';
      }
      ah += '</details></div>';
      return ah;
    }
    var a = result.analysis, p = result.prob, paths = result.paths;
    var best = paths[p.bestIdx] || paths[0];
    var ranked = paths.map(function(x, i){ return { i:i, id:x.id, p:x.p }; }).sort(function(x, y){ return y.p - x.p; });
    var second = ranked[1];
    var gap = second ? Math.round((best.p - second.p) * 10) / 10 : 0;
    var toneMap = { negative:'心里不太痛快', positive:'心情不错', neutral:'心态平稳' };
    var urgMap = { high:'时间很紧', medium:'有点赶', low:'时间还算宽裕' };
    var revMap = { high:'这一步走出去很难回头', medium:'回头要付点代价', low:'随时能退回来' };
    var iter = p.simulation && p.simulation.iterations ? p.simulation.iterations : 0;
    var gw = say.gap(gap);

    var h = '<div class="viz-card">';
    var insLead = voice.insightLead(result);
    if (insLead) h += '<p class="ker__lead">' + esc(insLead) + '</p>';
    h += '<details class="viz-fold ker-fold"><summary>展开看它是怎么一步步推出来的</summary>';
    h += '<ol class="ker">';

    // 1 读懂
    h += '<li class="ker__item"><span class="ker__no">1</span><div class="ker__body">' +
         '<div class="ker__title">先读懂你的问题</div>' +
         '<p>这是一件关于「<b>' + esc(a.domainName) + '</b>」的事。你写的时候' + esc(toneMap[a.emotion.tone] || '心态平稳') +
         '，' + esc(urgMap[a.urgency] || '') + '，' + esc(revMap[a.reversibility] || '') + '。</p>' +
         '<div class="ker__tags"><span>用到了你话里的 ' + a.tokens.length + ' 个词</span>' +
         '<span>对上了 ' + a.rules.length + ' 条经验</span>' +
         (a.hasMoney ? '<span>你提到了金额</span>' : '') +
         '</div></div></li>';

    // 2 参照
    h += '<li class="ker__item"><span class="ker__no">2</span><div class="ker__body">' +
         '<div class="ker__title">参照了哪些经验</div>';
    if (a.patterns.length){
      h += '<p>这种事别人也遇到过，下面的经验被拿来当了起点：</p>' +
           '<ul class="ker__list">' + a.patterns.map(function(cp){
             return '<li><b>' + esc(cp.name) + '</b>：' + esc(cp.hint) + '</li>';
           }).join('') + '</ul>';
    } else {
      h += '<p>没有完全对得上的现成经验，所以更多是按你写的内容来推的。</p>';
    }
    h += '</div></li>';

    // 3 计算
    h += '<li class="ker__item"><span class="ker__no">3</span><div class="ker__title">几种走法的先后是怎么排的</div>' +
         '<p>先按这类事通常的走法排一遍，再按你写的细节调整' +
         (iter ? '，最后反复验算了 ' + iter + ' 次确认顺序没有抖动' : '') + '。</p>' +
         '<div class="ker__flow"><span>通常的走法</span><i>→</i><span>按你的情况调整</span><i>→</i><span>反复验算</span><i>→</i><span>' + esc(best.id) + ' 最稳妥</span></div>' +
         '</li>';

    // 4 可信度
    h += '<li class="ker__item"><span class="ker__no">4</span><div class="ker__body">' +
         '<div class="ker__title">这个结论有多稳</div>';
    h += '<p><b>' + esc(best.id) + '</b>' + esc(gw.short) + '。' + esc(gw.long) + '</p>';
    h += '<p class="ker__caveat">只要多知道一件事，顺序就可能变。</p>';
    h += '</div></li>';

    h += '</ol>';

    // 想较真的人可以看原始指标
    h += '<details class="ker-more"><summary>看原始指标</summary><div class="metric-grid">';
    function metric(label, val, sub){
      return '<div class="metric"><div class="metric__val">' + esc(val) + '</div>' +
             '<div class="metric__label">' + esc(label) + '</div>' +
             (sub ? '<div class="metric__sub">' + esc(sub) + '</div>' : '') + '</div>';
    }
    h += metric('主领域', a.domainName, '把握 ' + Math.round((a.domainConfidence || 0) * 100) + '%');
    h += metric('情绪强度', Math.round(a.emotion.intensity * 100) + '%', toneMap[a.emotion.tone] || '平稳');
    h += metric('紧迫度', { high:'高', medium:'中', low:'低' }[a.urgency] || '—', '');
    h += metric('可逆性', { high:'难回头', medium:'一般', low:'易回头' }[a.reversibility] || '—', '');
    h += metric('一二名差距', gap + ' 点', gw.short);
    h += metric('命中规则', a.rules.length + ' 条', a.rules.length ? a.rules.map(function(r){ return r.id; }).slice(0, 3).join('、') : '无');
    h += '</div></details>';
    h += '</details>';

    h += '</div>';
    return h;
  };

  /* ---------- 人生账本：1667 个账目 × 6 档城市 × 5 档生活标准 = 50,010 笔本地词库（含 667 笔网络与手机消费） ---------- */
  function lifeRow(x, i, showProfile, showWhen, extra){
    var why = x.why || x.note || '';
    var p = Math.max(0, Math.min(100, Number(x.p) || 0));
    return '<li class="life__row life-lv--' + x.lv + (x.rel ? ' is-rel' : '') + (extra ? ' is-extra' : '') + '">' +
      '<span class="life__no">' + (i + 1 < 10 ? '0' : '') + (i + 1) + '</span>' +
      '<div class="life__main">' +
        '<div class="life__top">' +
          '<span class="life__name">' + esc(x.t) + '</span>' +
          '<span class="life__tier">' + esc(x.lvName) + '</span>' +
          (x.rel ? '<span class="life__tag">跟这次有关</span>' : '') +
          (x.special ? '<span class="life__tag life__tag--sp">特殊情况</span>' : '') +
          (x.custom ? '<span class="life__tag life__tag--mine">手动补充</span>' : '') +
        '</div>' +
        '<div class="life__meta"><span class="life__stage">' + esc(x.stageName) + '</span>' +
          (showWhen && x.when ? '<span class="life__when">' + esc(x.when) + '</span>' : '') +
          (showProfile && x.cityName ? '<span class="life__ver">' + esc(x.cityName + ' · ' + x.stdName) + '</span>' : '') +
          '<span class="life__cost">约 ' + esc(x.costText) + '</span></div>' +
        (why ? '<div class="life__why">' + esc(why) + '</div>' : '') +
      '</div>' +
      '<div class="life__right">' +
        '<span class="life__p">' + p + '<small>%</small></span>' +
        '<span class="life__pcap">碰上的可能</span>' +
      '</div>' +
      '<span class="life__bar" aria-hidden="true"><i style="width:' + Math.max(2, p) + '%"></i></span>' +
      '</li>';
  }
  function fmtInt(n){
    var s = String(Math.round(Number(n) || 0)), out = '';
    while (s.length > 3){ out = ',' + s.slice(-3) + out; s = s.slice(0, -3); }
    return s + out;
  }
  this.fmtInt = fmtInt;

  /* 列表片段：给主列表和词库翻阅共用 */
  this.lifeList = function(items, showProfile, showWhen){
    var h = '';
    (items || []).forEach(function(x, i){ h += lifeRow(x, i, showProfile, showWhen); });
    return h;
  };

  this.lifeBoard = function(life){
    if (!life || !life.items || !life.items.length){
      return '<div class="viz-empty"><div class="viz-empty__icon">◌</div>人生账本还没准备好</div>';
    }
    var L = life;
    var list = (L.list && L.list.length) ? L.list : L.items.slice(0, 10);
    var tiers = L.tierCount || [0, 0, 0, 0];
    var tierNames = ['轻', '中', '重', '巨'];
    var tierDescs = ['小几万', '十万上下', '几十万', '百万级'];
    var prof = L.profile || { city:'t3', cityName:'二线', std:'s2', stdName:'普通' };
    var meta = (typeof NLLife !== 'undefined') ? NLLife.meta() : null;
    var h = '<div class="life">';

    /* 总述 + 来源 */
    h += '<div class="life__lead"><span class="life__lead-tx">' + esc(L.lead || '') + '</span>' +
      '<span class="life__src' + (L.ai ? ' life__src--ai' : '') + '">' +
      (L.ai ? 'AI 按这次情况挑过' : '本地人生账本 · 粗估') + '</span></div>';

    /* 档位切换：按哪儿的开销、按什么标准过 */
    if (meta){
      h += '<div class="life__prof" role="group" aria-label="按哪个档位算金额">';
      h += '<div class="life__prof-row"><span class="life__prof-lab">按哪儿算</span>';
      meta.cities.forEach(function(c){
        h += '<button type="button" class="life__chip' + (c.id === prof.city ? ' is-active' : '') +
          '" data-action="lifeCity" data-id="' + c.id + '" aria-pressed="' + (c.id === prof.city) + '">' +
          esc(c.name) + '</button>';
      });
      h += '</div>';
      h += '<div class="life__prof-row"><span class="life__prof-lab">按什么标准</span>';
      meta.stds.forEach(function(st){
        h += '<button type="button" class="life__chip' + (st.id === prof.std ? ' is-active' : '') +
          '" data-action="lifeStd" data-id="' + st.id + '" aria-pressed="' + (st.id === prof.std) + '">' +
          esc(st.name) + '</button>';
      });
      h += '</div>';
      h += '<div class="life__profile-note">' + esc(prof.cityName + '（' + (prof.cityDesc || '') + '）× ' + prof.stdName + '（' + (prof.stdDesc || '') + '）：同一笔账在不同档位下金额不同' +
        (prof.inferred ? ' · 已按你问题里的说法推断' : '')) + '</div>';
      h += '</div>';
    }

    /* 总览数：一生粗估 / 词库总量 / 当前档位 / 跟这次有关 */
    h += '<div class="life__stats">' +
      '<div class="life__stat life__stat--wide"><span>按词库粗估这一生的大账（' + esc(prof.cityName + ' · ' + prof.stdName) + '）</span>' +
        '<strong>' + esc(L.totalLo + '–' + L.totalHi) + ' 万</strong></div>' +
      '<div class="life__stat"><span>词库共</span><strong>' + esc(fmtInt(L.count)) + ' 笔</strong></div>' +
      '<div class="life__stat"><span>当前档位</span><strong>' + esc(fmtInt(L.items.length)) + ' 笔</strong></div>' +
      '<div class="life__stat"><span>跟这次有关</span><strong>' + esc(L.nRel) + ' 笔</strong></div>' +
      '</div>';

    /* 手动补充的大账：添加 / 编辑后自动并入总账 */
    h += '<div id="lifeMine"></div>';

    /* 花钱等级：轻 / 中 / 重 / 巨 */
    h += '<div class="life__tiers" aria-label="按花钱等级分">';
    for (var t = 0; t < 4; t++){
      h += '<span class="life__tierchip life-lv--' + (t + 1) + '"><b>' + tierNames[t] + '</b>' +
        tierDescs[t] + ' · ' + (tiers[t] || 0) + ' 笔</span>';
    }
    h += '</div>';

    /* 精挑的主列表：离现在近 + 金额大 + 跟这次有关（只留眼前几年的账，远方的账去下面词库里翻） */
    h += '<div class="life__pick">' +
      '<span class="life__pick-t">这次先看这些</span>' +
      '<span class="life__pick-s">离现在近 · 金额大 · 跟这次有关 排前面' +
        (L.age ? '（按约 <b>' + esc(L.age) + '</b> 岁估）' : '') + '</span>' +
      '</div>';
    h += '<ol class="life__list">';
    list.forEach(function(x, i){ h += lifeRow(x, i, false, true, i >= 4); });
    h += '</ol>';
    if (list.length > 4){
      h += '<button type="button" class="life__morebtn" data-action="lifeShowMore">展开全部 ' + list.length + ' 笔</button>';
    }

    /* 全词库翻阅：搜索 + 按阶段筛 + 分页，避免一次渲染上万行 */
    h += '<details class="life__all"><summary>翻全部 ' + esc(fmtInt(L.count)) + ' 笔词库 · 搜账目 / 按阶段看</summary>' +
      '<div class="life__browse">' +
        '<input id="lifeSearch" class="life__search" type="search" placeholder="搜账目：月子、彩礼、墓地、房贷…" autocomplete="off" enterkeyhint="search" aria-label="搜索人生大账">' +
        '<div class="life__stages" role="group" aria-label="看哪个范围">' +
          '<button type="button" class="life__chip life__chip--sm is-active" data-action="lifeScope" data-scope="prof">当前档位 ' + esc(L.items.length) + ' 笔</button>' +
          '<button type="button" class="life__chip life__chip--sm" data-action="lifeScope" data-scope="all">全部 ' + esc(fmtInt(L.count)) + ' 笔（每笔 30 个档位版本）</button>' +
        '</div>' +
        '<div class="life__stages" role="group" aria-label="按人生阶段筛选">';
    if (meta){
      h += '<button type="button" class="life__chip life__chip--sm is-active" data-action="lifeStage" data-stage="">全部 ' + esc(fmtInt(meta.baseCount)) + '</button>';
      meta.stages.forEach(function(st){
        h += '<button type="button" class="life__chip life__chip--sm" data-action="lifeStage" data-stage="' + st.id + '">' +
          esc(st.name) + ' ' + esc(fmtInt(st.count)) + '</button>';
      });
    }
    h += '</div>' +
        '<div class="life__browsehead"><span id="lifeFound"></span></div>' +
        '<ol class="life__list life__list--all" id="lifeAllList"></ol>' +
        '<button type="button" class="life__more" data-action="lifeMore" id="lifeMore" hidden>再翻 40 笔</button>' +
      '</div></details>';

    h += '<p class="life__foot">词库 = ' + esc(meta ? meta.baseCount : '') + ' 个账目 × ' + esc(meta ? meta.cityCount : '') + ' 档城市 × ' +
      esc(meta ? meta.stdCount : '') + ' 档生活标准 = ' + esc(fmtInt(L.count)) + ' 笔；每个账目在每档都有对应金额。「碰上的可能」是按普通人一生粗估的把握，不是统计数字；金额是当下物价的常见档位，只算大账，不含吃穿和日常月供。当提醒看，别当报价。</p>';
    h += '</div>';
    return h;
  };

  /* ---------- 小店保本算账（摆摊 / 开店场景专属） ---------- */
  var shopCalc = new ShopCalc();

  function shopField(id, label, hint, val){
    return '<label class="shop-field" for="' + id + '"><span class="shop-field__label">' + esc(label) + '</span>' +
      '<input class="input shop-field__input" id="' + id + '" type="number" inputmode="decimal" min="0" step="any" value="' + esc(val) + '">' +
      (hint ? '<span class="shop-field__hint">' + esc(hint) + '</span>' : '') + '</label>';
  }

  this.shopBoard = function(){
    var d = shopCalc.defaults();
    var h = '<div class="viz-card shop-calc">';
    h += '<div class="viz-card__head"><span class="viz-card__title">保本账：每天卖多少份才不亏</span>' +
         '<span class="viz-card__badge">小店第一道题</span></div>';
    h += '<p class="viz-card__hint">数字是占位，改成你自己的。改一下当场重算，不用点按钮。</p>';
    h += '<div class="shop-grid">';
    h += shopField('shopFixed', '每月固定支出', '房租+人工+水电', d.fixed);
    h += shopField('shopPrice', '客单价', '一份卖多少', d.price);
    h += shopField('shopCost', '单份成本', '原料+包装', d.cost);
    h += shopField('shopVol', '预计日均份数', '保守一点填', d.vol);
    h += shopField('shopInvest', '启动投入', '设备+装修+转让费', d.invest);
    h += '</div>';
    h += '<div id="shopOut">' + this.shopResult(null) + '</div>';
    h += '</div>';
    return h;
  };

  this.shopResult = function(vals){
    var r = shopCalc.compute(vals);
    if (!r.ok){
      return '<div class="shop-out shop-out--warn">' + esc(r.reason) + '</div>';
    }
    var h = '<div class="shop-out">';
    h += '<div class="shop-nums">';
    h += '<div class="shop-num shop-num--key"><span class="shop-num__v">' + r.beDay + '<small> 份/天</small></span><span class="shop-num__k">保本要卖</span></div>';
    h += '<div class="shop-num"><span class="shop-num__v">' + r.beRevenue + '<small> 元/天</small></span><span class="shop-num__k">保本流水</span></div>';
    h += '<div class="shop-num"><span class="shop-num__v">' + r.margin + '<small> 元</small></span><span class="shop-num__k">单份毛利 ' + r.marginRate + '%</span></div>';
    h += '</div>';
    if (r.gap >= 0){
      h += '<p class="shop-line shop-line--ok">按每天 ' + r.vol + ' 份算：一个月大约赚 <b>' + r.monthProfit + ' 元</b>' +
        (r.payback ? '，启动投入 <b>' + r.payback + ' 个月</b>回本' : '') + '。' +
        (r.safeRatio !== null ? '现在是保本线的 ' + r.safeRatio + '%。' : '') + '</p>';
    } else {
      h += '<p class="shop-line shop-line--bad">按每天 ' + r.vol + ' 份算：还差 <b>' + (-r.gap) + ' 份</b>才保本，一个月大约亏 <b>' +
        Math.abs(r.monthProfit) + ' 元</b>。要么把这 ' + (-r.gap) + ' 份补上，要么把房租/成本压下来。</p>';
    }
    h += '<p class="viz-card__hint">保本量 = 每月固定支出 ÷ 营业天数 ÷ 单份毛利。固定成本不随销量变，销量掉下去它照扣。</p>';
    h += '</div>';
    return h;
  };
}