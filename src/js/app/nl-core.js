/* ===== scripts/nl-core.js ===== */
/* ============================================================
   耐良内核 · 总入口
   把所有模块串联成一次完整推演；提供 AI 上下文压缩接口
   ============================================================ */

function NLCore(){
  var self = this;
  var seg = null;
  var analyzer = null;
  var bayes = new BayesEngine();
  var pathFactory = new PathFactory();
  var riskModel = new RiskModel();
  var reasonChain = new ReasonChain();
  var signalLab = new SignalLab();
  var causalBuilder = new CausalBuilder();
  var summaryTable = new SummaryTable();
  var reportBuilder = new ReportBuilder();
  var scenarioEngine = new ScenarioEngine();
  var sensitivityEngine = new SensitivityEngine();
  var triageEngine = new Triage();
  // 深度内核编排器（8 引擎交叉验证），延迟初始化以避免拖慢基础推演
  var deepCore = null;
  // 元核心（13 引擎全景 + 跨引擎投票 + 健康自检），延迟初始化
  var metaCore = null;

  var _lastResult = null;

  function ensure(){
    if (seg) return true;
    if (typeof NLData === 'undefined' || !NLData.DICT_RAW) return false;
    seg = new Segmenter(NLData.DICT_RAW);
    analyzer = new QuestionAnalyzer(seg);
    return true;
  }

  this.ready = function(){ return ensure(); };
  this.dictSize = function(){ ensure(); return seg ? seg.size : 0; };

  this.run = function(question){
    if (!ensure()){
      return { error: '本地内核数据未加载' };
    }

    var analysis = analyzer.analyze(question);

    // 第一轮：用领域先验构建路径，供概率引擎评估
    var priorPaths = pathFactory.build(analysis, null);
    var prob = bayes.compute(priorPaths, analysis);

    // 第二轮：用后验概率重建路径（含情绪化前缀与数字注入）
    var paths = pathFactory.build(analysis, prob);
    var risks = paths.map(function(p){ return riskModel.score(p, analysis); });
    var chains = reasonChain.build(paths, analysis);
    var signals = signalLab.build(paths, analysis, prob);
    var bestPath = paths[prob.bestIdx] || paths[0];
    var causal = causalBuilder.build(bestPath, analysis, prob);
    var table = summaryTable.build(paths);

    var ctx = {
      question: question,
      analysis: analysis,
      prob: prob,
      paths: paths,
      risks: risks,
      chains: chains,
      signals: signals,
      causal: causal,
      table: table
    };

    var markdown = reportBuilder.build(ctx);
    var meta = reportBuilder.buildMeta(ctx);

    var result = {
      markdown: markdown,
      meta: meta,
      analysis: analysis,
      prob: prob,
      paths: paths,
      risks: risks,
      chains: chains,
      signals: signals,
      causal: causal,
      table: table,
      ctx: ctx
    };

    /* 人生账本：本地大账词库按「碰上的可能」排序，并和这道题挂钩 */
    if (typeof NLLife !== 'undefined') result.life = NLLife.build(question, analysis);

    // 缓存原始输入，供敏感性分析真实重算使用
    _lastResult = {
      question: question,
      analysis: analysis,
      priorPaths: priorPaths,
      result: result
    };

    return result;
  };

  /* ---------- 情景压力测试 ---------- */
  this.scenario = function(result, focusIdx){
    return scenarioEngine.build(result || (_lastResult && _lastResult.result), focusIdx);
  };

  /* ---------- 敏感性分析 ---------- */
  this.sensitivity = function(result){
    var base = result || (_lastResult && _lastResult.result);
    if (!base || !_lastResult) return null;
    return sensitivityEngine.analyze(base, function(overrides){
      return self.recompute(overrides);
    });
  };

  /* ---------- 维度分诊：这次哪几节值得先看 ---------- */
  this.triage = function(result, sc, sens){
    var base = result || (_lastResult && _lastResult.result);
    return triageEngine.build(base, sc, sens);
  };

  /* 在原始分析因子上施加覆盖，重新跑贝叶斯引擎 —— 真实重算，不是查表 */
  this.recompute = function(overrides){
    if (!_lastResult) return null;
    var src = _lastResult.analysis;
    overrides = overrides || {};

    // 深拷贝因子与权重（浅层对象足够，值都是原始类型）
    var factors = {};
    Object.keys(src.factors).forEach(function(k){ factors[k] = src.factors[k]; });
    var weights = {};
    Object.keys(src.weights).forEach(function(k){ weights[k] = src.weights[k]; });

    Object.keys(overrides).forEach(function(k){
      if (k === '__urgency'){ return; }
      if (factors[k] !== undefined) factors[k] += overrides[k];
    });

    // 重建 analysis 的轻量副本，只覆盖概率引擎真正读取的字段
    var analysis2 = {
      question: src.question,
      factors: factors,
      weights: weights,
      urgency: overrides.__urgency || src.urgency,
      reversibility: src.reversibility,
      emotion: src.emotion,
      entities: src.entities || [],
      hasMoney: src.hasMoney,
      hasTime: src.hasTime,
      domain: src.domain,
      domainName: src.domainName,
      syntax: src.syntax,
      pathSet: src.pathSet
    };

    // 用原始先验路径重新评估（路径文本在与因子无关，避免重复构建开销）
    var pp = bayes.compute(_lastResult.priorPaths, analysis2);
    var rebuilt = pathFactory.build(analysis2, pp);
    var bestIdx = pp.bestIdx;

    return {
      posteriors: pp.posteriors,
      bestIdx: bestIdx,
      paths: rebuilt,
      certainty: pp.certainty
    };
  };

  /* 拖敏感性滑块时的重算入口：UI 传的是旋钮档位（info/buffer/…），
     这里先翻译成因子覆盖（infoWeight/buffer/…），再走真实重算。
     之前 UI 直接把旋钮 id 当因子名传进来，全被过滤掉，所以拖了没反应。 */
  this.recomputeKnobs = function(levels){
    if (!sensitivityEngine || typeof sensitivityEngine.overridesFrom !== 'function') return null;
    return self.recompute(sensitivityEngine.overridesFrom(levels || {}));
  };

  /* 元核心：13 引擎全景分析 + 跨引擎投票（延迟初始化） */
  this.metaAvailable = function(){
    if (typeof MetaCore === 'undefined') return false;
    if (!metaCore) metaCore = new MetaCore();
    return metaCore.available();
  };
  this.metaRun = function(result){
    var base = result || (_lastResult && _lastResult.result);
    if (!base) return { error: '请先运行一次基础推演' };
    if (typeof MetaCore === 'undefined') return { error: '元核心未加载' };
    if (!metaCore) metaCore = new MetaCore();
    if (!metaCore.available()) return { error: '元核心引擎未完整加载' };
    // 把后验注入 analysis，供强化学习/灰色预测使用
    var analysis2 = Object.assign({}, base.analysis, { __posteriors: base.prob && base.prob.posteriors });
    var base2 = Object.assign({}, base, { analysis: analysis2 });
    var meta = metaCore.runAll(base2);
    meta.markdown = metaCore.buildReport(meta);
    if (_lastResult) _lastResult.meta = meta;
    return meta;
  };
  this.engineHealth = function(){
    if (typeof MetaCore === 'undefined') return null;
    if (!metaCore) metaCore = new MetaCore();
    return metaCore.healthCheck();
  };

  /* 深度推演：调用 8 引擎交叉验证流水线（延迟初始化，首次调用才构造） */
  this.deepAvailable = function(){
    if (typeof DeepCore === 'undefined') return false;
    if (!deepCore) deepCore = new DeepCore();
    return deepCore.available();
  };
  this.deepRun = function(result){
    var base = result || (_lastResult && _lastResult.result);
    if (!base) return { error: '请先运行一次基础推演' };
    if (typeof DeepCore === 'undefined') return { error: '深度内核未加载' };
    if (!deepCore) deepCore = new DeepCore();
    if (!deepCore.available()) return { error: '深度引擎未完整加载' };
    var deep = deepCore.run(base);
    // 缓存供 UI / AI 上下文使用
    if (_lastResult) _lastResult.deep = deep;
    return deep;
  };

  // 把页面上已经定下的结论压成 AI 可读取的上下文：
  // 报告镜头、追问、其余视角都靠它对齐同一套四条路、概率和判断，不再各说各话。
  this.aiContext = function(result){
    if (!result || !result.analysis) return '';
    var a = result.analysis, p = result.prob || {}, paths = result.paths || [];
    var ai = result.__ai || null;
    var lines = [];
    lines.push('【页面已经给出的推演 · 写报告和回答追问都以它为准】');
    if (ai && ai.verdict && ai.verdict.headline){
      lines.push('结论一句话：' + ai.verdict.headline);
      if (ai.verdict.note) lines.push('为什么：' + ai.verdict.note);
    }
    if (ai && ai.facts && ai.facts.length){
      lines.push('从用户原话里用上的事实：' + ai.facts.join('；'));
    }
    lines.push('四条路与把握：' + paths.map(function(x){
      return x.id + '｜' + x.t + '｜' + x.p + '%';
    }).join('；'));
    var best = paths[p.bestIdx];
    if (best){
      lines.push('最可能：' + best.id + '（' + best.p + '%）' + (best.t ? ' · ' + best.t : ''));
      var chains = result.chains || [];
      var ch = chains[p.bestIdx];
      if (ch && ch.steps && ch.steps.length){
        lines.push('这条路往后怎么走：' + ch.steps.map(function(st){ return st.actor + '—' + st.text; }).join('；'));
      }
    }
    if (ai && ai.sens && ai.sens.verdictTitle){
      lines.push('最该先弄清的一件事：' + ai.sens.verdictTitle + (ai.sens.verdictSub ? '。' + ai.sens.verdictSub : ''));
    }
    if (a.syntax && a.syntax.label){
      lines.push('问法：' + a.syntax.label +
        (a.syntax.left && a.syntax.right ? '（' + a.syntax.left + ' vs ' + a.syntax.right + '）' : ''));
    }
    lines.push('领域：' + a.domainName + '；情绪基调：' + ((a.emotion && a.emotion.tone) || '—') +
      '；紧迫度：' + (a.urgency || '—') + '；可逆性：' + (a.reversibility || '—'));

    // 若已跑过深度内核，把交叉验证结论压缩进上下文（用大白话，不带术语）
    var deep = (_lastResult && _lastResult.deep) || (result && result.__deep);
    if (deep && !deep.error && deep.consensus){
      lines.push('【本地多项检验的结果】');
      lines.push('整体：' + deep.consensus.narrative);
      if (deep.stages){
        lines.push('概率推算：' + (deep.stages.bayes ? deep.stages.bayes.narrative : '—'));
        lines.push('得失权衡：' + (deep.stages.prospect ? deep.stages.prospect.narrative : '—'));
        lines.push('后续演化：' + (deep.stages.markov ? deep.stages.markov.narrative : '—'));
        lines.push('思维陷阱：' + (deep.stages.argument ? deep.stages.argument.narrative : '—'));
      }
    }
    if (result.life && result.life.items && result.life.items.length){
      var lrel = result.life.items.filter(function(x){ return x.rel; }).slice(0, 4);
      if (lrel.length){
        lines.push('和这次决定相关的人生大账：' + lrel.map(function(x){
          return x.t + '（碰上可能 ' + x.p + '%）';
        }).join('、'));
      }
    }
    lines.push('回答时要和上面这份推演保持一致：沿用同样的四条路、数字和结论；如果你认为哪一条不对，明确指出是哪条、凭什么，不要另起一套。');
    return lines.join('\n');
  };
}
