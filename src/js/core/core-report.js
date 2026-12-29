/* ===== scripts/core-report.js ===== */
/* ============================================================
   耐良内核 · 模块 5：结构化报告生成器
   严格对齐六段结构；使用克制、可验证、非宿命论的表达
   ============================================================ */

function ReportBuilder(){

  function shorten(s, n){
    s = String(s || '');
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  // 概率依据：优先给出真实触发的调整理由，其次声明只能定性判断
  function probBasis(path, analysis, prob){
    var aff = prob && prob.affinities[path.idx] ? prob.affinities[path.idx] : null;
    var reasons = aff && aff.reasons ? aff.reasons : [];
    if (reasons.length){
      if (path.prior === path.p){
        return '我估计 **' + path.p + '%**。在该类情境的经验先验为 ' + path.prior +
          '%；' + reasons.slice(0, 2).join('，') + '，几项修正相互抵销，最后仍落在原值。';
      }
      return '我估计 **' + path.p + '%**。在该类情境的经验先验为 ' + path.prior +
        '%；因为' + reasons.slice(0, 2).join('，') + '，所以做了这次调整。';
    }
    /* 先验=后验时不说「被调整」也不说「没有足够证据」——只是没有触发明显修正 */
    if (path.prior === path.p){
      return '我估计 **' + path.p + '%**。该类情境的经验先验为 ' + path.prior +
        '%，你的描述没有触发明显修正，暂维持这个估计；这一部分**只能定性判断**。';
    }
    return '我估计 **' + path.p + '%**。该类情境的经验先验为 ' + path.prior +
      '%，这一条本身没有单独的加分项，是被其他路径的修正相对挤到 ' + path.p + '% 的；这一部分**只能定性判断**。';
  }

  // 此刻最不该做的事：由真实因子与问法驱动（不同问法先提醒不同的坑）
  function worstThing(analysis){
    var f = analysis.factors;
    var syn = analysis.syntax || {};
    if (analysis.urgency === 'high'){
      return '此刻最不该做的是在情绪最高点上立刻拍板。紧迫感会压缩你对风险的感知，让你把「快」误当成「对」。';
    }
    if (analysis.emotion.tone === 'negative' && analysis.emotion.intensity > 0.35){
      return '此刻最不该做的是把情绪当成事实来推演。它描述的是你的状态，不是局面的走向。';
    }
    if (f.reversibility > 0){
      return '此刻最不该做的是在已有不可撤回动作的情况下再追加承诺。先确认退路，再谈下一步。';
    }
    if (syn.kind === 'diagnose'){
      return '此刻最不该做的是还没找到原因就先下重手。先查漏点，一次只改一个变量。';
    }
    if (syn.kind === 'choice'){
      return '此刻最不该做的是只比两边的好处。先把各自的代价和最坏结果摆上桌，再谈选哪边。';
    }
    if (syn.kind === 'howmuch'){
      return '此刻最不该做的是先定金额、后想止损。顺序反过来，数字只会越算越大。';
    }
    if (syn.kind === 'when'){
      return '此刻最不该做的是只问「以后会不会更好」。时机题先看哪件事拖下去会变贵。';
    }
    if (syn.kind === 'howtalk'){
      return '此刻最不该做的是带着情绪先开口。先想清对方在意什么、你的底线在哪、谈崩了还有什么。';
    }
    if (f.infoWeight > 0.8){
      return '此刻最不该做的是用猜测填补信息空白。你缺的不是决心，是一个可以被核实的事实。';
    }
    if (f.pattern > 0){
      return '此刻最不该做的是期待同样的方式产生不同的结果。重复出现的模式需要新的处理方式。';
    }
    if (analysis.domain === 'shop'){
      return '此刻最不该做的是没算清保本就先加投入。先算每天卖多少份才保本，再谈加不加。';
    }
    if (analysis.domain === 'career'){
      return '此刻最不该做的是只拿「新机会好不好」来比。把留在原地的这一年也会得到什么，一起摆上桌。';
    }
    if (analysis.domain === 'finance'){
      return '此刻最不该做的是只算收益、不算最坏情况下的现金流。先问：最坏撑不撑得住。';
    }
    if (analysis.patterns.length){
      return '此刻最不该做的是跳过最要紧的那一步：**' + analysis.patterns[0].hint + '**。';
    }
    return '此刻最不该做的是把「还没想清楚」当作继续拖延的理由。等待本身也有成本，只是不明显。';
  }

  // 复述问题：保留核心，去掉冗长口语
  function restate(question, analysis){
    /* 问题本身可能自带句号/问号，包进「」后不要再加一个「。」，否则出现「。」。」 */
    var q = shorten(String(question || '').trim().replace(/[。．.!！?？\s]+$/g, ''), 78);
    var syn = analysis.syntax || {};
    if (syn.kind === 'diagnose'){
      return '你在琢磨一个卡住的问题：「' + q + '」。';
    }
    if (syn.kind === 'choice' && syn.left && syn.right){
      return '你在「' + syn.left + '」和「' + syn.right + '」之间做选择：「' + q + '」。';
    }
    if (syn.kind === 'when'){
      return '你在琢磨一个时机问题：「' + q + '」。';
    }
    var prefix = analysis.domainConfidence > 0.5
      ? '你正在权衡一个「' + analysis.domainName + '」方向的选择：'
      : '你正在权衡一个选择：';
    return prefix + '「' + q + '」。';
  }

  this.build = function(ctx){
    var analysis = ctx.analysis, prob = ctx.prob, paths = ctx.paths;
    var signals = ctx.signals;
    var syn = analysis.syntax || {};
    var out = [];
    function clean(x){ return String(x == null ? '' : x).replace(/[。．.！!？?；;，,\s]+$/g, ''); }
    var ranked = paths.map(function(x){ return x; }).sort(function(a, b){ return b.p - a.p; });
    var rankW = ['最有可能', '其次', '再次', '最不可能'];
    var best = paths[prob.bestIdx] || paths[0];

    /* ------ 先说结论 ------ */
    out.push('## 先说结论');
    out.push(restate(analysis.question, analysis) + '\n\n' + worstThing(analysis));
    if (analysis.emotion.strategy) out.push('> ' + analysis.emotion.strategy);

    /* ------ 几条路，各是什么：一条一句，只讲动作 ------ */
    var sec2 = syn.kind === 'choice' ? '两边和两条备选，各是什么'
             : syn.kind === 'diagnose' ? '四种做法，各是什么'
             : syn.kind === 'howmuch' ? '几档投入，各是什么'
             : syn.kind === 'when' ? '几种时机走法，各是什么'
             : '几条路，各是什么';
    out.push('## ' + sec2);
    out.push(ranked.map(function(x, ri){
      var line = '**' + x.id + '、' + x.t + '**（' + (rankW[Math.min(ri, 3)]) + '）：' +
        (x.a || []).map(clean).join('；') + '。';
      var reasons = x.affinity && x.affinity.reasons ? x.affinity.reasons : [];
      if (reasons.length) line += ' 排在这个位置，是因为' + clean(reasons[0]) + '。';
      return '- ' + line;
    }).join('\n'));

    /* ------ 把最稳妥的那条走下去：每一步，顺利和不顺各会怎样 ------ */
    out.push('## 把 ' + best.id + ' 这条路走下去');
    var a = best.a || [];
    var ev = String(best.evolve || '').split(/；|。/).map(clean).filter(Boolean);
    if (a[0]){
      out.push('### 第 1 步：' + clean(a[0]));
      out.push('做对了，你会看到：' + clean(best.sg) + '。\n\n做错了，你会看到：' + clean(best.sb) + '。');
    }
    if (a[1]){
      out.push('### 第 2 步：' + clean(a[1]));
      out.push('接下来多半会发生：' + clean(best.react) + '。');
    }
    if (a[2]){
      out.push('### 第 3 步：' + clean(a[2]));
      out.push('顺利的话，' + (ev[0] || '路会越走越宽') + '；\n\n不顺的话，' + (ev[1] || '路会越走越窄') + '。');
    }

    /* ------ 最后一句 ------ */
    out.push('## 最后一句');
    out.push('这些判断是按你现在的说法估的，不是定数。出现新情况，重推一次就好。');

    return out.join('\n\n');
  };

  // 内核透视：把真实分析过程展示给用户，证明推理不是黑箱
  this.buildMeta = function(ctx){
    var a = ctx.analysis, p = ctx.prob;
    var lines = [];
    lines.push('## 内核透视');
    var mt = ['| 项目 | 结果 |', '| --- | --- |'];
    mt.push('| 主领域 | ' + a.domainName + '（置信度 ' + Math.round(a.domainConfidence * 100) + '%） |');
    if (a.secondaryName) mt.push('| 次领域 | ' + a.secondaryName + ' |');
    mt.push('| 情绪基调 | ' + (a.emotion.tone === 'negative' ? '偏负面' : a.emotion.tone === 'positive' ? '偏正面' : '平稳') +
      '（强度 ' + Math.round(a.emotion.intensity * 100) + '%） |');
    mt.push('| 紧迫度 | ' + ({high:'高', medium:'中', low:'低'}[a.urgency]) + ' |');
    mt.push('| 可逆性 | ' + ({high:'难回头', medium:'一般', low:'易回头'}[a.reversibility]) + ' |');
    mt.push('| 命中规则 | ' + (a.rules.length ? a.rules.length + ' 条：' + a.rules.map(function(r){ return r.id; }).join('、') : '无') + ' |');
    mt.push('| 蒙特卡洛 | ' + p.simulation.iterations + ' 次抽样，分布熵 ' + p.entropy.toFixed(3) + ' |');
    mt.push('| 识别实体 | ' + (a.entities.length ? a.entities.map(function(e){ return e.raw; }).join('、') : '无具体数字') + ' |');
    lines.push(mt.join('\n'));
    if (a.patterns.length){
      lines.push('\n**匹配到的典型情境**：');
      lines.push(a.patterns.map(function(cp){ return '- ' + cp.name + '：' + cp.hint; }).join('\n'));
    }
    lines.push('\n> 以上内容由本地内核计算得出，未调用任何网络服务。');
    return lines.join('\n');
  };
}
