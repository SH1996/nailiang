/* ===== scripts/core-sensitivity.js ===== */
/* ============================================================
   耐良内核 · 模块 7：敏感性分析引擎
   逐个扰动关键假设并真实重算后验，找出最能改变结论的变量
   ============================================================ */

function SensitivityEngine(){

  // 四个可调假设旋钮：每个旋钮对应 analysis 上真实存在的因子
  // plain 是给用户看的大白话解释，只用于敏感性面板展示，不参与任何计算
  var KNOBS = [
    { id:'info',     label:'信息完备度', plain:'你知道得越全，判断就越有底气；缺口大就只能靠猜', lowLabel:'信息缺口大', highLabel:'信息已补齐', field:'infoWeight', delta:1.4 },
    { id:'urgency',  label:'时间压力',   plain:'这事被催得越急，越容易仓促拍板；越宽裕越能从容选', lowLabel:'时间宽裕',   highLabel:'迫在眉睫',   field:'urgency',    delta:1.8 },
    { id:'buffer',   label:'现金缓冲',   plain:'手里能动的钱越厚，越扛得住折腾和等待；越薄越输不起', lowLabel:'缓冲偏薄',   highLabel:'缓冲充足',   field:'buffer',     delta:1.5 },
    { id:'aversion', label:'风险规避',   plain:'你越怕出错，就越想选稳当的那条；越不怕就越敢搏', lowLabel:'愿意承担',   highLabel:'厌恶风险',   field:'emoWeight',  delta:1.3 }
  ];

  // 对外暴露：把旋钮档位翻译成因子覆盖表（UI 拖动时也要用同一套映射）
  this.overridesFrom = overridesFrom;

    this.knobs = function(){ return KNOBS.map(function(k){
    return { id:k.id, label:k.label, plain:k.plain, lowLabel:k.lowLabel, highLabel:k.highLabel };
  }); };

  // 把一组旋钮值翻译成因子覆盖表。level ∈ {-1, 0, 1}
  function overridesFrom(levels){
    var ov = {};
    KNOBS.forEach(function(k){
      var lv = levels[k.id];
      if (lv === undefined || lv === 0) return;
      ov[k.field] = (ov[k.field] || 0) + lv * k.delta;
    });
    // urgency 旋钮同时影响紧急等级
    if (levels.urgency !== undefined && levels.urgency !== 0){
      ov.__urgency = levels.urgency > 0 ? 'high' : 'low';
    }
    return ov;
  }

  /* 主入口：recompute(overrides) -> { posteriors, bestIdx, paths }
     由 NLCore 注入，保证用的是同一套贝叶斯引擎与领域先验 */
  this.analyze = function(baseline, recompute){
    if (!baseline || !baseline.prob || typeof recompute !== 'function') return null;
    var baseP = baseline.prob.posteriors.slice();
    var baseBest = baseline.prob.bestIdx;
    var baseBestId = baseline.paths[baseBest] ? baseline.paths[baseBest].id : 'A';
    var baseBestP = baseP[baseBest];

    var rows = KNOBS.map(function(k){
      var lo = recompute(overridesFrom((function(){ var o={}; o[k.id]=-1; return o; })()));
      var hi = recompute(overridesFrom((function(){ var o={}; o[k.id]=1; return o; })()));

      var loBestId = lo.paths[lo.bestIdx] ? lo.paths[lo.bestIdx].id : '?';
      var hiBestId = hi.paths[hi.bestIdx] ? hi.paths[hi.bestIdx].id : '?';
      var loP = lo.posteriors[baseBest];
      var hiP = hi.posteriors[baseBest];

      // 摆动幅度：最可能路径在两端假设下的最大概率位移
      var swing = Math.max(Math.abs(loP - baseBestP), Math.abs(hiP - baseBestP));
      // 是否发生「翻盘」：最可能路径在任一极端下不再是原来的那条
      var flip = (loBestId !== baseBestId || hiBestId !== baseBestId);

      return {
        id: k.id, label: k.label, plain: k.plain,
        lowLabel: k.lowLabel, highLabel: k.highLabel,
        baseP: baseBestP,
        lowP: loP, highP: hiP,
        lowBestId: loBestId, highBestId: hiBestId,
        swing: Math.round(swing),
        flip: flip,
        effect: flip
          ? (loBestId !== baseBestId && hiBestId !== baseBestId
              ? '两端都会改变最可能路径'
              : (loBestId !== baseBestId ? '信息缺口大时' : '该假设极端时') + '会改判')
          : '只改变概率，不改判结论'
      };
    });

    // 按摆动幅度排序：最能改变结论的排在最前
    rows.sort(function(a, b){
      if (a.flip !== b.flip) return a.flip ? -1 : 1;
      return b.swing - a.swing;
    });

    var top = rows[0];
    var summary = top && top.flip
      ? '结论对「' + top.label + '」最敏感：' + top.effect + '。这值得优先去核实。'
      : '在合理假设范围内，最可能路径没有翻盘；概率会浮动，但排序相对稳定。';

    return {
      baseBestId: baseBestId,
      baseBestP: baseBestP,
      rows: rows,
      mostSensitive: top ? top.label : '',
      summary: summary,
      note: '每次只扰动一个假设、其余保持现状，并用同一套贝叶斯引擎重算。这显示的是结论的稳健性，不是新的预测。'
    };
  };
}
