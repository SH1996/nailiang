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
  this.verdict = function(result){
    if (!result || !result.prob || !Array.isArray(result.paths) || !result.paths.length) return '';
    var p = result.prob, paths = result.paths;
    var best = paths[p.bestIdx] || paths[0];
    if (!best) return '';
    var ranked = paths.map(function(x, i){ return { i:i, id:x.id, p:x.p, t:x.t }; })
      .sort(function(a, b){ return b.p - a.p; });
    var second = ranked[1];
    var gap = second ? Math.round((best.p - second.p) * 10) / 10 : 0;
    var risk = result.risks && result.risks[p.bestIdx];
    // 差距分档：≤5 并列；6~9 略领先；10~15 有优势但不算稳；>15 排序较清楚
    var gapBand = gap <= 5 ? 'tie' : gap <= 9 ? 'slight' : gap <= 15 ? 'clear' : 'strong';
    var tie = gapBand === 'tie';

    var aiV = (result.__ai && result.__ai.verdict) || null;
    var aiSrc = (result.__ai && result.__ai.srcNote) || '';

    /* 问法分型：同一件事换个问法，该看的账不一样（要不要 / 二选一 / 时机 / 投多少 / 怎么谈） */
    var syn = result.analysis && result.analysis.syntax;
    var askLine = '';
    if (syn && syn.label){
      askLine = '<div class="verdict__ask"><span class="verdict__ask-tag">问法 · ' + esc(syn.label) + '</span>' +
        (syn.left && syn.right ? '<span class="verdict__ask-txt">' + esc(syn.left) + ' / ' + esc(syn.right) + '</span>' : '') +
        '</div>' +
        (syn.hint ? '<div class="verdict__ask-hint">' + esc(syn.hint) + '</div>' : '');
    }

    var h = '<div class="verdict">';
    h += '<div class="verdict__eyebrow">这次推演的结论' +
         (aiSrc ? '<span class="verdict__src">' + esc(aiSrc) + '</span>' : '') + '</div>';
    h += askLine;
    h += '<div class="verdict__main"><span class="verdict__id">' + esc(best.id) + '</span>' +
         '<span class="verdict__prob">' + best.p + '<small>%</small></span></div>';
    h += '<div class="verdict__path">' + esc(aiV && aiV.path ? aiV.path : shorten(best.t, 34)) + '</div>';
    if (aiV && aiV.headline) h += '<div class="verdict__headline">' + esc(aiV.headline) + '</div>';

    h += '<div class="verdict__bars">';
    ranked.forEach(function(r){
      h += '<div class="verdict__bar">' +
           '<span class="verdict__bar-id">' + esc(r.id) + '</span>' +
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
      h += '<span class="verdict__tag">第二名 <strong>' + esc(second ? second.id + ' ' + second.p + '%' : '—') + '</strong></span>';
      /* 「确定性 X%」会被读成「这个结论只有 X% 可信」——方向正好反了。
         改成人话：直接说前两名差多少点、够不够拉开。 */
      h += '<span class="verdict__tag">领先幅度 <strong>' +
           (tie ? '并列' : ('差 ' + gap + ' 点')) + '</strong></span>';
    }
    h += '</div>';

    if (aiV && aiV.note){
      h += '<div class="verdict__note">' + esc(aiV.note) + '</div>';
    } else if (tie){
      h += '<div class="verdict__note">前两名只差 ' + gap + ' 个百分点，可以当作并列。这类事别押注单一答案，先补上最缺的那个信息再定。' +
           '</div>';
    } else if (gapBand === 'strong'){
      h += '<div class="verdict__note">第一条领先第二名 ' + gap + ' 个百分点，排序比较清楚——但仍是估计，不是定数。</div>';
    } else if (gapBand === 'clear'){
      h += '<div class="verdict__note">第一条领先第二名 ' + gap + ' 个百分点，有一定优势，但还谈不上稳——一次新信息就可能把差距抹平。</div>';
    } else {
      h += '<div class="verdict__note">第一条略领先 ' + gap + ' 个百分点，差距不大。这几个数字是排序参考，不是精确测算。</div>';
    }
    /* 不做的账：维持/等待/退出类路径哪怕不是最优，也有成本 */
    var stay = null, stayIdx = -1;
    paths.forEach(function(x, xi){
      if (!stay && /现状|维持|观望|等待|暂缓|不选|先不动|放弃|退出|止损|收手/.test(x.t) &&
          !/换品类|换位置|换方向|换货/.test(x.t)){
        stay = x; stayIdx = (x.idx !== undefined) ? x.idx : xi;
      }
    });
    // 「找原因」不是做不做的题，不摆「不做的账」；即使不动本身就是最可能的，也把代价说清
    if (stay && !(syn && syn.kind === 'diagnose')){
      var stayIsBest = stayIdx === p.bestIdx;
      var sRisk = (result.risks && result.risks[stayIdx]) || null;
      var sDim = '', sVal = 0;
      if (sRisk && sRisk.dims){
        Object.keys(sRisk.dims).forEach(function(k){
          if (sRisk.dims[k] > sVal){ sVal = sRisk.dims[k]; sDim = (NLData.RISK_DIMS && NLData.RISK_DIMS[k]) ? NLData.RISK_DIMS[k].name : ''; }
        });
      }
      h += '<div class="verdict__stay">不做的账：<b>' + esc(shorten(stay.t, 16)) + '</b> 这条占 ' + stay.p + '%' +
        (sDim ? '，最吃紧的是' + esc(sDim) + '（' + (Math.round(sVal * 10) / 10) + '/5）' : '') +
        (stayIsBest ? '。它本身是目前最可能的——但「不动」也有成本，别把它当成没做选择。'
          : (stay.p >= 30 ? '。它本身就是最可能的结果之一，别只盯着「做还是不做」。' : '。')) +
        '</div>';
    }

    /* 补充三问：让用户看见「你填的确实被算进去了」 */
    if (result.__extra && result.__extra.items && result.__extra.items.length){
      h += '<div class="verdict__extra">已把你补充的 ' + result.__extra.items.length + ' 项（' +
        esc(shorten(result.__extra.items.join('；'), 44)) + '）算进这次推演。</div>';
    }

    // 你提到的具体数字（金额/时间）只用一句话交代，不再往每条动作里塞括号
    var numEnts = (result.analysis && result.analysis.entities) || [];
    var numSeen = {};
    var numList = [];
    numEnts.forEach(function(e){
      if ((e.type === 'money' || e.type === 'time') && !numSeen[e.raw]){ numSeen[e.raw] = 1; numList.push(e.raw); }
    });
    if (numList.length){
      h += '<div class="verdict__nums">你提到的 ' + esc(numList.slice(0, 3).join('、')) + '，已按具体数字算进这次推演。</div>';
    }

    h += '<div class="verdict__honest">' +
         esc(aiV && aiV.honest ? aiV.honest : '这些百分比是结合你描述的排序估计，换个说法或补一条信息就会变。看相对高低，别看小数点。') +
         '</div>';

    /* AI 模式第二意见：本地模型同时算了一遍，把差异摆出来 */
    var echo = result.__localEcho;
    if (echo && echo.localPosteriors && result.prob && result.prob.posteriors){
      var dif = 0;
      echo.localPosteriors.forEach(function(v, ei){
        var av = result.prob.posteriors[ei];
        if (typeof av === 'number') dif = Math.max(dif, Math.abs(v - av));
      });
      var locStr = echo.localPosteriors.map(function(v, ei){
        return (echo.localIds[ei] || ('#' + (ei + 1))) + ' ' + v + '%';
      }).join(' · ');
      var sameBest = echo.localBestIdx === result.prob.bestIdx;
      h += '<div class="verdict__echo"><b>第二意见 · 本地模型</b>：' + esc(locStr) +
        '。和 AI 的估计最大差 ' + Math.round(dif) + ' 点' +
        (dif <= 8 ? '，两套算法基本一致。'
          : (sameBest ? '，排序一致但数字不同——这题对假设比较敏感。'
            : '，连最可能的那条都不一样——这题对假设很敏感，别只看一个数。')) +
        '</div>';
    }

    h += '<div class="verdict__actbar">' +
         '<button type="button" class="btn btn--ghost btn--sm verdict__pin" data-action="journalOpen">钉住这个决定</button>' +
         '<button type="button" class="btn btn--ghost btn--sm" data-action="ticketOpen">存一张小票</button>' +
         '<button type="button" class="btn btn--ghost btn--sm" data-action="speak">朗读结论</button>' +
         '<button type="button" class="btn btn--ghost btn--sm" data-action="deepGo" data-ai-only>DeepSeek 深挖 ↓</button>' +
         '<button type="button" class="btn btn--ghost btn--sm verdict__only" data-action="onlyVerdict" aria-pressed="false">收起长报告 · 只看结论</button>' +
         '</div>';
    h += '</div>';
    return h;
  };

  /* ---------- 1. 先验 vs 后验概率对比条 ----------
     展示贝叶斯调整：灰条是先验，金条是后验，直观看到「证据如何改变判断」 */
  this.probChart = function(result){
    if (!result || !result.prob || !Array.isArray(result.paths)) return '';
    var paths = result.paths, prob = result.prob;
    var priors = prob.priors, posts = prob.posteriors;
    var h = '<div class="viz-card">';
    h += '<div class="viz-card__head"><span class="viz-card__title">先验 → 后验</span>' +
         '<span class="viz-card__badge">贝叶斯调整</span></div>';
    var aiProb = (result.__ai && result.__ai.prob) || null;
    h += '<p class="viz-card__hint">' + esc(aiProb && aiProb.hint ? aiProb.hint : voice.probHint(result)) + '</p>';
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
    h += '<div class="viz-card__foot">' + esc(aiProb && aiProb.foot ? aiProb.foot :
         ('四条路径后验合计 100% · ' + prob.simulation.iterations +
          ' 次蒙特卡洛抽样验证 · 分布熵 ' + prob.entropy.toFixed(2))) + '</div>';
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
    h += '<div class="viz-card__head"><span class="viz-card__title">六维风险形状</span>' +
         '<span class="viz-card__badge">越靠外风险越高</span></div>';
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
           ' · 综合风险 <strong>' + esc(fr.level) + '</strong>（' + num(fr.total) + '/5）</div>';
      h += '<ul class="radar__mitig">' + fr.mitigations.map(function(m){ return '<li>' + esc(m) + '</li>'; }).join('') + '</ul></div>';
    }
    h += '</div>';
    return h;
  };

  /* ---------- 3. 往后推几步（可换路） ----------
     先给结论，再摊开四步；标出最便宜的回退点 */
  this.chainTimeline = function(result, focusIdx){
    if (!result || !Array.isArray(result.paths)) return '';
    var chains = result.chains, paths = result.paths;
    if (!chains || !chains.length) return '';
    focusIdx = Math.max(0, Math.min(chains.length - 1, focusIdx || 0));
    var c = chains[focusIdx];
    var p = paths[focusIdx] || {};

    var h = '<div class="viz-card">';

    // 换一条路看推演
    h += '<div class="chain-pick" role="tablist" aria-label="选择路径">';
    paths.forEach(function(x, i){
      h += '<button type="button" class="chain-pick__item' + (i === focusIdx ? ' is-active' : '') +
           '" role="tab" aria-selected="' + (i === focusIdx ? 'true' : 'false') + '"' +
           ' data-action="chainFocus" data-index="' + i + '">' +
           '<b>' + esc(x.id) + '</b><span>' + x.p + '%</span></button>';
    });
    h += '</div>';

    // 结论前置：说代价和窗口，不重复第 3 步的原文
    var aiC = (result.__ai && result.__ai.chain) || null;
    var risk = result.risks && result.risks[focusIdx];
    if (aiC && aiC.leads && aiC.leads[focusIdx]){
      h += '<p class="chain-lead">' + esc(aiC.leads[focusIdx]) + '</p>';
    } else {
      h += '<p class="chain-lead">如果走 <b>' + esc(p.id || '?') + '</b>：代价' +
           esc(risk ? risk.level : '—') + '，' +
           (c.narrowing ? '到第 3 步以后就很难掉头了' : '第 3 步开始定型，之前都还能退') + '。</p>';
    }

    h += '<div class="tl">';
    var nature = { '你':'你能控制', '环境':'你控制不了，只能看反应', '局面':'开始固化，改起来变贵', '后续':'这时候才需要决定' };
    c.steps.forEach(function(s, i){
      var actorCls = {'你':'self','环境':'env','局面':'board','后续':'next'}[s.actor] || 'env';
      h += '<div class="tl__item tl__item--' + actorCls + (i === 0 ? ' is-first' : '') + '">';
      h += '<div class="tl__node"><span>' + (i + 1) + '</span></div>';
      h += '<div class="tl__body"><div class="tl__actor">' + esc(s.actor) +
           '<em class="tl__nature">' + esc(nature[s.actor] || '') + '</em></div>' +
           '<div class="tl__text">' + esc(s.text) + '</div></div>';
      h += '</div>';
    });
    h += '</div>';

    if (aiC && aiC.notes && aiC.notes[focusIdx]){
      h += '<div class="chain-note' + (c.narrowing ? ' chain-note--warn' : '') + '">' + esc(aiC.notes[focusIdx]) + '</div>';
    } else if (c.narrowing){
      h += '<div class="chain-note chain-note--warn"><b>分水岭在第 2 步。</b>环境一旦没按预期回应，就别再往这条路上加码。</div>';
    } else {
      h += '<div class="chain-note"><b>最便宜的回退点在第 1、2 步之间。</b>这时候停下，代价最小；等到第 3 步，改主意的成本就高了。</div>';
    }
    h += '<p class="chain-foot">' + esc(aiC && aiC.foot ? aiC.foot : '第 4 步才需要做真正的决定。现在不用把后面几步都答应下来。') + '</p>';
    h += '</div>';
    return h;
  };


  /* ---------- 4. 三情景卡片 ----------
     乐观/中性/悲观，概率来自情景引擎基于脆弱度的推导 */
  this.scenarioBoard = function(sc, result){
    if (!sc || !result || !Array.isArray(result.paths)) return '';
    var h = '<div class="viz-card">';
    h += '<div class="viz-card__head"><span class="viz-card__title">情景压力测试</span>' +
         '<span class="viz-card__badge">条件于已选 ' + esc(sc.baseId) + '</span></div>';
    var aiSc = (result && result.__ai && result.__ai.scenario) || null;
    h += '<p class="viz-card__hint">' + esc(aiSc && aiSc.hint ? aiSc.hint : voice.scenarioHint(sc, result)) + '</p>';
    h += '<div class="scen-grid">';
    sc.scenarios.forEach(function(s){
      h += '<div class="scen scen--' + s.tone + '">';
      h += '<div class="scen__top"><span class="scen__label">' + esc(s.label) + '</span>' +
           '<span class="scen__p">' + s.p + '%</span></div>';
      h += '<div class="scen__bar"><div class="scen__bar-fill" style="--p:' + s.p + '%"></div></div>';
      h += '<div class="scen__sec"><span class="scen__k">触发信号</span><span>' + esc(s.trigger) + '</span></div>';
      h += '<div class="scen__sec"><span class="scen__k">局面</span><span>' + esc(s.landscape) + '</span></div>';
      h += '<div class="scen__sec"><span class="scen__k">应对</span><span>' + esc(s.action) + '</span></div>';
      h += '</div>';
    });
    h += '</div>';
    h += '<div class="fork"><div class="fork__title">分岔点 · 盯住这一对信号</div>';
    h += '<div class="fork__row"><span class="fork__tag fork__tag--good">走对了</span><span>' + esc(sc.fork.up) + '</span></div>';
    h += '<div class="fork__row"><span class="fork__tag fork__tag--bad">走错了</span><span>' + esc(sc.fork.down) + '</span></div>';
    h += '<div class="fork__foot">' + esc(sc.fork.window) + '</div></div>';
    h += '<div class="viz-card__foot">' + esc(sc.note) + '</div>';
    h += '</div>';
    return h;
  };

  /* ---------- 5. 信号看板（可勾选 + 持久化由 UI 层负责） ---------- */
  this.signalBoard = function(result, checkedMap){
    if (!result || !Array.isArray(result.paths)) return '';
    var signals = result.signals;
    checkedMap = checkedMap || {};
    var h = '<div class="viz-card">';
    h += '<div class="viz-card__head"><span class="viz-card__title">落子清单</span>' +
         '<span class="viz-card__badge">可打勾 · 自动保存</span></div>';
    var aiSg = (result && result.__ai && result.__ai.signals) || null;
    h += '<p class="viz-card__hint">' + esc(aiSg && aiSg.hint ? aiSg.hint : voice.signalHint(result)) + '</p>';

    h += '<div class="sig-group"><div class="sig-group__title">今天就能做</div>';
    signals.today.forEach(function(t){
      var key = 't' + t.n;
      var on = !!checkedMap[key];
      h += '<label class="sig-item' + (on ? ' is-checked' : '') + '">' +
           '<input type="checkbox" class="sig-item__cb" data-action="signalCheck" data-key="' + key + '"' + (on ? ' checked' : '') + '>' +
           '<span class="sig-item__box" aria-hidden="true"></span>' +
           '<span class="sig-item__text">' + esc(t.text) + '</span></label>';
    });
    h += '</div>';

    h += '<div class="sig-group"><div class="sig-group__title">未来一两周盯住</div>';
    signals.watch.slice(0, 6).forEach(function(s, i){
      var key = 'w' + i;
      var on = !!checkedMap[key];
      var mark = s.type === 'good' ? 'good' : s.type === 'bad' ? 'bad' : 'fact';
      h += '<label class="sig-item sig-item--' + mark + (on ? ' is-checked' : '') + '">' +
           '<input type="checkbox" class="sig-item__cb" data-action="signalCheck" data-key="' + key + '"' + (on ? ' checked' : '') + '>' +
           '<span class="sig-item__box" aria-hidden="true"></span>' +
           '<span class="sig-item__text">' + esc(s.text) + ' <em>（' + esc(s.freq) + '核对）</em></span></label>';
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
      h += '<b>结论对「' + esc(top.label) + '」最敏感</b>' +
           '<span>把这个假设推到另一头，最可能的路会从 ' + esc(sens.baseBestId) + ' 换成别的。这是第一个该去核实的东西。</span>';
    } else {
      h += '<b>结论比较稳</b>' +
           '<span>把任何一个假设推到极端，最可能的仍然大概率是 ' + esc(sens.baseBestId) + '，只是概率会浮动。</span>';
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
           (row.flip ? '<span class="sens-item__flag">拖到头会换答案</span>'
                     : '<span class="sens-item__flag sens-item__flag--calm">只动概率</span>') + '</div>';
      if (row.plain) h += '<div class="sens-item__plain">（' + esc(row.plain) + '）</div>';
      h += '<div class="sens-item__impact" title="能移动 ' + row.swing + ' 个百分点"><span style="width:' + width + '%"></span></div>';
      h += '<div class="sens-item__ends">' +
           '<span>' + esc(row.lowLabel) + ' <b>' + row.lowP + '%</b></span>' +
           '<span>' + esc(row.highLabel) + ' <b>' + row.highP + '%</b></span></div>';
      h += '<input type="range" class="sens-knob__range" min="-1" max="1" step="1" value="' + lv +
           '" data-action="sensSlide" data-knob="' + row.id + '" aria-label="' + esc(row.label) + '">';
      h += '</div>';
    });
    h += '</div>';

    if (quietRows.length){
      h += '<p class="sens-quiet">这次结论对「' +
           quietRows.map(function(r){ return esc(r.label); }).join('」「') +
           '」几乎不敏感（拖到头也只动不到 3 个百分点），可以不必纠结。</p>';
    }

    h += '<button type="button" class="btn btn--sm btn--outline sens-reset" data-action="sensReset">恢复现状</button>';
    h += '<p class="chain-foot">' + esc(aiSens && aiSens.note ? aiSens.note : voice.sensFoot(sens, top)) + '</p>';
    h += '</div>';
    return h;
  };


  /* ---------- 7. 内核透视：结论是怎么算出来的 ----------
     不罗列指标，按「读懂 → 参照 → 计算 → 可信度」四步讲人话 */
  this.insightCards = function(result){
    if (!result || !Array.isArray(result.paths)) return '';
    var aiI = (result && result.__ai && result.__ai.insight) || null;
    if (aiI && aiI.steps && aiI.steps.length){
      var ah = '<div class="viz-card">';
      if (aiI.lead) ah += '<p class="ker__lead">' + esc(aiI.lead) + '</p>';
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
      ah += '</div>';
      return ah;
    }
    var a = result.analysis, p = result.prob, paths = result.paths;
    var best = paths[p.bestIdx] || paths[0];
    var ranked = paths.map(function(x, i){ return { i:i, id:x.id, p:x.p }; }).sort(function(x, y){ return y.p - x.p; });
    var second = ranked[1];
    var gap = second ? Math.round((best.p - second.p) * 10) / 10 : 0;
    var toneMap = { negative:'偏负面', positive:'偏正面', neutral:'平稳' };
    var urgMap = { high:'时间很紧', medium:'有点赶但还来得及', low:'时间相对宽裕' };
    var revMap = { high:'这一步很难回头', medium:'回头要付一点代价', low:'随时可以退回来' };
    var iter = p.simulation && p.simulation.iterations ? p.simulation.iterations : 0;

    var h = '<div class="viz-card">';
    var insLead = voice.insightLead(result);
    if (insLead) h += '<p class="ker__lead">' + esc(insLead) + '</p>';
    h += '<ol class="ker">';

    // 1 读懂
    h += '<li class="ker__item"><span class="ker__no">1</span><div class="ker__body">' +
         '<div class="ker__title">先读懂你的问题</div>' +
         '<p>判成 <b>' + esc(a.domainName) + '</b> 这一类；语气' + esc(toneMap[a.emotion.tone] || '平稳') +
         '（强度 ' + Math.round(a.emotion.intensity * 100) + '%）；' + esc(urgMap[a.urgency] || '') +
         '；' + esc(revMap[a.reversibility] || '') + '。</p>' +
         '<div class="ker__tags"><span>切出 ' + a.tokens.length + ' 个词</span>' +
         '<span>命中 ' + a.rules.length + ' 条经验</span>' +
         (a.hasMoney ? '<span>你提到了金额</span>' : '<span>没提具体金额</span>') +
         '</div></div></li>';

    // 2 参照
    h += '<li class="ker__item"><span class="ker__no">2</span><div class="ker__body">' +
         '<div class="ker__title">参照了哪些经验</div>';
    if (a.patterns.length){
      h += '<p>这件事和下面这些常见情境对得上，它们的走法被拿来当起点：</p>' +
           '<ul class="ker__list">' + a.patterns.map(function(cp){
             return '<li><b>' + esc(cp.name) + '</b>：' + esc(cp.hint) + '</li>';
           }).join('') + '</ul>';
    } else {
      h += '<p>没有完全对得上的现成情境，所以更多依赖你描述里的具体线索，参考价值会低一些。</p>';
    }
    h += '</div></li>';

    // 3 计算
    var synK = (a.syntax && a.syntax.kind) || 'binary';
    var baseSrc = synK === 'choice' ? '两边摆上桌的直接比较'
                : synK === 'howmuch' ? '按投入档位排的经验'
                : synK === 'diagnose' ? '找原因、单变量试的做法'
                : '「' + esc(a.domainName) + '」这类事的一般走法';
    h += '<li class="ker__item"><span class="ker__no">3</span><div class="ker__body">' +
         '<div class="ker__title">' + (synK === 'choice' ? '两边和备选的概率是怎么来的' : synK === 'howmuch' ? '几档投入的概率是怎么来的' : synK === 'diagnose' ? '四类做法的概率是怎么来的' : '四条路和概率是怎么来的') + '</div>' +
         '<p>' + paths.length + ' 条路的起点是' + (synK === 'choice' || synK === 'howmuch' || synK === 'diagnose' ? '「' + baseSrc + '」' : baseSrc) + '（先验），' +
         '再按你描述里的线索逐条加减，得到上面的概率（后验）' +
         (iter ? '，最后用 ' + iter + ' 次随机抽样确认排序没有抖' : '') + '。</p>' +
         '<div class="ker__flow"><span>领域先验</span><i>→</i><span>贝叶斯修正</span><i>→</i><span>抽样验证</span><i>→</i><span>' + esc(best.id) + ' ' + best.p + '%</span></div>' +
         '</div></li>';

    // 4 可信度
    h += '<li class="ker__item"><span class="ker__no">4</span><div class="ker__body">' +
         '<div class="ker__title">这个结论有多可信</div>';
    if (gap <= 5){
      h += '<p>第一名 <b>' + esc(best.id) + '</b> 和第二名 <b>' + esc(second ? second.id : '—') + '</b> 只差 ' +
           gap + ' 个百分点，<b>请把它们当作并列</b>——这个差距落在误差范围内，先补上缺的那个数字再排序。</p>';
    } else if (gap <= 9){
      h += '<p>第一名 <b>' + esc(best.id) + '</b> 领先第二名 ' + gap +
           ' 个百分点，差距不大，排序只能当参考；但这仍是当前信息下的估计，不是命运。</p>';
    } else if (gap <= 15){
      h += '<p>第一名 <b>' + esc(best.id) + '</b> 领先第二名 ' + gap +
           ' 个百分点，有一点点优势，但还谈不上稳；一次新信息就可能把差距抹平。</p>';
    } else {
      h += '<p>第一名 <b>' + esc(best.id) + '</b> 领先第二名 ' + gap +
           ' 个百分点，排序方向比较清楚；但这仍是当前信息下的估计，不是命运。</p>';
    }
    h += '<p class="ker__caveat">凡是数字都可能更新：只要你补进一个新事实，重推一次，排序就可能变。</p>';
    h += '</div></li>';

    h += '</ol>';

    // 想较真的人可以看原始指标
    h += '<details class="ker-more"><summary>看原始指标</summary><div class="metric-grid">';
    function metric(label, val, sub){
      return '<div class="metric"><div class="metric__val">' + esc(val) + '</div>' +
             '<div class="metric__label">' + esc(label) + '</div>' +
             (sub ? '<div class="metric__sub">' + esc(sub) + '</div>' : '') + '</div>';
    }
    h += metric('主领域', a.domainName, '置信 ' + Math.round((a.domainConfidence || 0) * 100) + '%');
    h += metric('情绪强度', Math.round(a.emotion.intensity * 100) + '%', toneMap[a.emotion.tone] || '平稳');
    h += metric('紧迫度', { high:'高', medium:'中', low:'低' }[a.urgency] || '—', '');
    h += metric('可逆性', { high:'难回头', medium:'一般', low:'易回头' }[a.reversibility] || '—', '');
    h += metric('一二名差距', gap + ' 点', gap <= 5 ? '在误差范围内，算并列' : gap <= 9 ? '差距不大，会随新信息变' : gap <= 15 ? '有优势，但不算稳' : '差距清楚，但仍非定数');
    h += metric('命中规则', a.rules.length + ' 条', a.rules.length ? a.rules.map(function(r){ return r.id; }).slice(0, 3).join('、') : '无');
    h += '</div></details>';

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