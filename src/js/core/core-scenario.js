/* ===== scripts/core-scenario.js ===== */
/* ============================================================
   耐良内核 · 模块 6：情景压力测试引擎
   基于最可能路径的六维风险与走对/走错信号，推导条件三情景
   ============================================================ */

function ScenarioEngine(){

  function clamp(v, lo, hi){ return Math.max(lo, Math.min(hi, v)); }

  // 六维中挑出最脆弱的两个维度（得分越高越脆弱）
  function fragileDims(riskDim){
    return Object.keys(NLData.RISK_DIMS)
      .map(function(k){ return { k:k, name:NLData.RISK_DIMS[k].name, v:(riskDim && riskDim[k]) || 0 }; })
      .sort(function(a, b){ return b.v - a.v; })
      .slice(0, 2);
  }

  // 六维中最稳固的两个维度
  function sturdyDims(riskDim){
    return Object.keys(NLData.RISK_DIMS)
      .map(function(k){ return { k:k, name:NLData.RISK_DIMS[k].name, v:(riskDim && riskDim[k]) || 0 }; })
      .sort(function(a, b){ return a.v - b.v; })
      .slice(0, 2);
  }

  /* 三情景概率：条件于「已经走了最可能这条路」。
     推导依据 —— 脆弱度 fragility（六维平均风险 / 5）越高，悲观情景占比越高；
     稳固维度提供乐观情景的支撑。这是启发式估计，不是精确测量。 */
  function distribute(best, risk, prob){
    var fragility = clamp((risk ? risk.total : 2.5) / 5, 0.05, 1);
    var opt = Math.round(clamp(62 - fragility * 30, 20, 62));
    var pes = Math.round(clamp(11 + fragility * 30, 10, 52));
    var neu = 100 - opt - pes;
    if (neu < 8){ neu = 8; var over = opt + pes + neu - 100; opt -= Math.round(over / 2); pes -= over - Math.round(over / 2); }
    return [
      { key:'up',   label:'乐观', p:opt, tone:'good' },
      { key:'flat', label:'中性', p:neu, tone:'flat' },
      { key:'down', label:'悲观', p:pes, tone:'bad' }
    ];
  }

  /* 这些句子字段自带句号，直接拼「，局面…」或再补「。」会出「。，」「。。」 */
  function noTail(s){ return String(s || '').replace(/[。．.；;，,\s]+$/g, ''); }

  this.build = function(result, focusIdx){
    if (!result || !result.paths || !result.prob) return null;
    var paths = result.paths, prob = result.prob;
    var bi = (typeof focusIdx === 'number' && focusIdx >= 0 && focusIdx < paths.length) ? focusIdx : (prob.bestIdx || 0);
    var best = paths[bi] || paths[0];
    var risk = result.risks ? result.risks[bi] : null;
    var fragile = fragileDims(risk ? risk.dims : null);
    var sturdy = sturdyDims(risk ? risk.dims : null);
    var dist = distribute(best, risk, prob);

    var up = dist[0], flat = dist[1], down = dist[2];
    var ev = noTail(best.evolve || '真正的变化通常需要一到两周才显形');
    var evTail = /）$/.test(ev) ? '' : '。';

    var scenarios = [
      {
        key:'up', label:'乐观', tone:'good', p:up.p,
        trigger: best.sg || '第一个「走对了」的信号出现',
        landscape: '事情往好的方向走：' + noTail(best.react || '事情比预想顺利') + '。',
        action: '先别急着加码。确认这不是碰巧，再往前多走一步。',
        basis: '这条路上' + sturdy.map(function(d){ return d.name; }).join('、') + '这两方面比较稳，托得住。'
      },
      {
        key:'flat', label:'中性', tone:'flat', p:flat.p,
        trigger: '没有明显变好，也没有变坏',
        landscape: '事情停在原地，没有明显的好转或变坏。' + ev + evTail,
        action: '照原计划走，别加码。定个日子回头看，别把「没出事」当成「稳了」。',
        basis: '这是最容易被低估的情景：它不逼你做决定，却持续消耗时间成本。'
      },
      {
        key:'down', label:'悲观', tone:'bad', p:down.p,
        trigger: best.sb || '第一个「走错了」的信号出现',
        landscape: '事情开始变糟：' + noTail(best.rtext || '原先担心的事开始发生') + '。',
        action: '提前想好退路。趁现在还冷静，先把止损那一步写下来，到时候照做就行。',
        basis: '这条路上最容易出问题的就是' + fragile.map(function(d){ return d.name; }).join('、') + '。'
      }
    ];

    // 分岔点：把走对/走错信号并列，形成可打勾的观察对
    var fork = {
      id: best.id,
      up: best.sg || '出现明确的正向信号',
      down: best.sb || '出现明确的负向信号',
      window: '建议在未来 7 天内观察，连续两周无变化也算一个信号',
      fragile: fragile,
      sturdy: sturdy
    };

    return {
      baseId: best.id,
      baseTitle: best.t,
      baseP: best.p,
      fragility: clamp((risk ? risk.total : 2.5) / 5, 0, 1),
      scenarios: scenarios,
      fork: fork,
      note: '概率是「在已经选了 ' + best.id + ' 之后」的条件分布，三者合计 100%。它由六维风险的脆弱度推导，是启发式估计，不是对命运的预测。'
    };
  };
}
