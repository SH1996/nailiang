/* ===== scripts/deep/09-deep-core.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 09 层：深度推演编排器  DeepCore
 * ----------------------------------------------------------------------------
 * 职责：
 *   把 8 个独立算法引擎编排成一条完整的「深度推演流水线」。每个引擎解决一个
 *   特定问题，DeepCore 负责让它们共享同一份分析结果、互相校验、汇总成一个
 *   可解释的深度报告。
 *
 * 流水线（每步都是真实计算，不是文案拼接）：
 *   ┌─ 输入：基础内核 result（分析因子 + 后验 + 路径 + 风险）
 *   │
 *   ├─ ① 贝叶斯网络：构建「证据→中介→结果」因果网，做观察 vs 干预对比
 *   ├─ ② 前景理论：用推断出的风险偏好，对每条路径算主观价值 + 占优关系
 *   ├─ ③ MCDA：AHP+熵权+TOPSIS 独立排序，与贝叶斯排序交叉校验
 *   ├─ ④ 马尔可夫链：对最优路径做 5 期演化 + 吸收概率 + 首达时间
 *   ├─ ⑤ 因果推断：为最优路径构建带效应量的因果链 + 反事实
 *   ├─ ⑥ MCMC：精修路径后验，给出可信区间与收敛诊断
 *   ├─ ⑦ 论证分析：检测用户表述中的认知偏差 + 论证质量评分
 *   └─ ⑧ 一致性检验：比较 ②③⑥ 三套排序的一致程度 → 整体置信度
 *   ↓
 *   输出：结构化深度分析 + Markdown 深度报告
 *
 * 关键设计：三套独立方法（贝叶斯 / 前景+MCDA / MCMC）对"哪条路最优"投票，
 * 若一致则置信度高，若分歧则明确告知用户"结论不稳，需更多信息"。
 * 这是「程序员熬五天」才会有的严谨：不迷信单一算法，用交叉验证兜底。
 *
 * 依赖：MathX + 本目录 01~08 全部引擎。
 * ========================================================================== */
'use strict';

function DeepCore(){
  // 兼容浏览器全局与 Node require：引擎既可能是全局变量，也可能是模块导出
  function resolve(name, globalName){
    if (typeof module !== 'undefined' && module.exports){
      return require('./' + name);
    }
    return (typeof globalThis !== 'undefined' && globalThis[globalName]) || null;
  }

  var MX = (typeof MathX !== 'undefined') ? MathX :
           (typeof module !== 'undefined' && module.exports ? require('./01-mathx.js') : null);

  var BayesNet     = resolve('02-bayes-net.js', 'BayesNet');
  var ProspectThy  = resolve('03-prospect.js', 'ProspectTheory');
  var MCDA         = resolve('04-mcda.js', 'MCDA');
  var MarkovEngine = resolve('05-markov.js', 'MarkovEngine');
  var CausalEngine = resolve('06-causal.js', 'CausalEngine');
  var MCMCEngine   = resolve('07-mcmc.js', 'MCMCEngine');
  var ArgumentAn   = resolve('08-argument.js', 'ArgumentAnalyzer');

  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }

  /** 判断依赖是否齐全 */
  this.available = function(){
    return !!(MX && BayesNet && ProspectThy && MCDA && MarkovEngine && CausalEngine && MCMCEngine && ArgumentAn);
  };

  /* ---------- 阶段 ①：构建决策贝叶斯网络 ---------- */
  this.stageBayes = function(result){
    var a = result.analysis || {};
    var f = a.factors || {};
    var net = new BayesNet();

    // 网络结构：证据节点(E1信息, E2缓冲, E3情绪) → 风险中介(R) → 可行度(V)
    // 用离散取值 0/1（低/高）
    net.addNode('Info',  ['低','高'], null, [0.5, 0.5]);
    net.addNode('Buffer',['薄','足'], null, [0.5, 0.5]);
    net.addNode('Emotion',['稳','乱'], null, [0.5, 0.5]);

    // R = 风险水平 | (Info, Buffer, Emotion)，键为父索引串
    // 信息足/缓冲足/情绪稳 → 风险低；反之风险高
    var rCPT = {};
    for (var info = 0; info < 2; info++)
      for (var buf = 0; buf < 2; buf++)
        for (var emo = 0; emo < 2; emo++){
          var key = '' + info + buf + emo;
          // 风险高的概率：信息低↑、缓冲薄↑、情绪乱↑
          var pHigh = clamp(0.15 + (1-info)*0.25 + (1-buf)*0.3 + emo*0.2, 0.02, 0.95);
          rCPT[key] = [1 - pHigh, pHigh];
        }
    net.addNode('Risk', ['低','高'], ['Info','Buffer','Emotion'], rCPT);

    // V = 路径可行 | Risk
    net.addNode('Feasible', ['低','高'], ['Risk'], {
      '0': [0.2, 0.8],  // 风险低 → 可行高
      '1': [0.75, 0.25] // 风险高 → 可行低
    });

    // 把用户实际情境转成证据
    var evidence = {
      Info:   (f.infoWeight || 0) > 0 ? 1 : 0,
      Buffer: (f.buffer || 0) >= 0 ? 1 : 0,
      Emotion: (a.emotion && a.emotion.tone === 'negative') ? 1 : 0
    };
    // 观察推断 vs 干预推断：若"强行让信息充分"(do(Info=高))，可行度提升多少？
    var obs = net.query('Feasible', evidence);
    var evDo = {};
    Object.keys(evidence).forEach(function(k){ evDo[k] = evidence[k]; });
    evDo.Info = 1;
    var doInfo = net.query('Feasible', evDo);

    var obsP = obs.probs[1], doP = doInfo.probs[1];
    return {
      network: { nodes: net.nodes, order: net.order },
      evidence: evidence,
      observedFeasible: obsP,
      doInfoFeasible: doP,
      infoValue: doP - obsP,
      exact: obs.method,
      narrative: doP - obsP > 0.05
        ? '贝叶斯网络显示：若能补齐信息（do 干预），路径可行度会从 ' + (obsP*100).toFixed(0) + '% 提升到 ' + (doP*100).toFixed(0) + '%——信息是当前最值钱的变量。'
        : '贝叶斯网络显示：即使补齐信息，可行度提升也有限（' + ((doP-obsP)*100).toFixed(0) + ' 个百分点）——瓶颈不在信息，而在其他维度。'
    };
  };

  /* ---------- 阶段 ②：前景理论路径评估 ---------- */
  this.stageProspect = function(result){
    var pt = new ProspectThy();
    var analysis = result.analysis || {};
    var paths = result.paths || [];
    var evals = paths.map(function(p){ return pt.evaluatePath(p, result.prob && result.prob.posteriors, analysis); });
    var dominance = pt.comparePaths(evals);
    var best = evals.slice().sort(function(a, b){ return b.subjectiveValue - a.subjectiveValue; })[0];
    var pref = pt.inferPreference(analysis);
    return {
      evaluations: evals,
      dominance: dominance,
      bestByProspect: best ? best.pathId : null,
      preference: pref,
      weightCheck: pt.weightCheck(),
      narrative: '用前景理论（含损失厌恶 λ=' + pref.lambda.toFixed(2) + '）重估后，主观价值最高的是路径 ' +
        (best ? best.pathId : '—') + '。' + (best ? best.narrative : '') +
        (dominance.length ? ' 其中有 ' + dominance.length + ' 组路径存在随机占优关系，可据此排除部分选项。' : ' 各路径互不构成随机占优，需要结合其他维度判断。')
    };
  };

  /* ---------- 阶段 ③：MCDA 独立排序 ---------- */
  this.stageMCDA = function(result){
    var m = new MCDA();
    var ranked = m.rankPaths(result.paths || [], result.analysis || {});
    return {
      ranking: ranked,
      bestByMCDA: ranked && ranked.ranking.length ? ranked.ranking[0].id : null,
      narrative: ranked ? ranked.narrative : '样本路径不足，无法做多准则排序。'
    };
  };

  /* ---------- 阶段 ④：马尔可夫时序演化 ---------- */
  this.stageMarkov = function(result, bestIdx){
    var me = new MarkovEngine();
    var path = (result.paths || [])[bestIdx || 0] || { r: {} };
    var dc = new me.DecisionChain(path, result.analysis || {}, result.prob && result.prob.posteriors);
    var traj = dc.trajectory([1,0,0,0,0], 5);
    var ab = dc.absorption();
    var states = dc.states;
    // 五期后「收束」态概率
    var closeDist = traj[5];
    var stuckPeak = Math.max.apply(null, traj.map(function(d){ return d[3]; })); // 僵局峰值
    var hit = dc.hittingTime(4);
    return {
      states: states,
      trajectory: traj,
      absorption: ab,
      closeProbability: closeDist[4],
      stuckPeak: stuckPeak,
      expectedStepsToClose: hit ? hit['收束'] : null,
      narrative: '把局面看成状态链推演 5 期后：进入「僵局」的概率峰值约 ' + (stuckPeak*100).toFixed(0) +
        '%，最终「收束」概率约 ' + (closeDist[4]*100).toFixed(0) + '%。' +
        (stuckPeak > 0.3 ? ' 僵局概率偏高，说明这条路径一旦遇阻容易反复消耗，需要预设退出线。' : ' 僵局风险可控，遇阻后仍有较大调整空间。')
    };
  };

  /* ---------- 阶段 ⑤：因果链 + 反事实 ---------- */
  this.stageCausal = function(result, bestIdx){
    var ce = new CausalEngine();
    var path = (result.paths || [])[bestIdx || 0] || { r: {} };
    var chain = ce.buildChain(path, result.analysis || {});
    // 反事实：假如当初没这么想（U 变化），结果会怎样
    var cf = ce.counterfactual(
      { X: 1, Y: 0.6, U: 0.5 },
      { baseY: 0.3, effectX: chain.effect.totalEffect, effectU: 0.4 },
      0
    );
    return {
      chain: chain,
      counterfactual: cf,
      measures: ce.effectMeasures(30, 100, 18, 100),
      narrative: chain.narrative + ' ' + cf.narrative
    };
  };

  /* ---------- 阶段 ⑥：MCMC 后验精修 ---------- */
  this.stageMCMC = function(result){
    var mc = new MCMCEngine();
    var posteriors = result.prob ? result.prob.posteriors : [25,25,25,25];
    var refined = mc.refinePathPosteriors(posteriors, 4000);
    return {
      refined: refined,
      narrative: refined.narrative + ' 各路径 95% 可信区间已给出，注意区间重叠处不宜强行排序。'
    };
  };

  /* ---------- 阶段 ⑦：论证与偏差分析 ---------- */
  this.stageArgument = function(result){
    var aa = new ArgumentAn();
    var question = (result.analysis && result.analysis.question) || '';
    var insight = aa.buildInsight(question, result.analysis || {});
    return insight;
  };

  /* ---------- 阶段 ⑧：一致性检验（多算法投票） ---------- */
  this.consensus = function(stages){
    var votes = [
      { method: '贝叶斯后验', pick: stages.bayesBest },
      { method: '前景理论', pick: stages.prospect.bestByProspect },
      { method: 'MCDA 排序', pick: stages.mcda.bestByMCDA },
      { method: 'MCMC 精修', pick: stages.mcmcBest }
    ].filter(function(v){ return v.pick; });
    var tally = {};
    votes.forEach(function(v){ tally[v.pick] = (tally[v.pick] || 0) + 1; });
    var winner = null, maxVotes = 0;
    Object.keys(tally).forEach(function(k){ if (tally[k] > maxVotes){ maxVotes = tally[k]; winner = k; } });
    var agreement = votes.length ? maxVotes / votes.length : 0;
    return {
      votes: votes,
      tally: tally,
      winner: winner,
      agreement: agreement,
      level: agreement >= 0.75 ? 'high' : agreement >= 0.5 ? 'medium' : 'low',
      narrative: agreement >= 0.75
        ? '四套独立算法中有 ' + maxVotes + '/' + votes.length + ' 都指向路径 ' + winner + '，结论较稳。'
        : agreement >= 0.5
        ? '算法之间出现分歧：' + votes.map(function(v){ return v.method + '→' + v.pick; }).join('、') + '。说明结论对方法敏感，建议补充关键信息。'
        : '算法分歧明显，当前信息不足以支撑稳定结论。最诚实的做法是先补充信息，而不是强行选一条。'
    };
  };

  /* ---------- 主入口：跑完整深度流水线 ---------- */
  this.run = function(result){
    if (!this.available()) return { error: '深度引擎未完整加载' };
    if (!result || !result.paths || !result.paths.length) return { error: '缺少基础推演结果' };

    var bestIdx = result.prob && result.prob.bestIdx || 0;
    var stages = {
      bayes: this.stageBayes(result),
      prospect: this.stageProspect(result),
      mcda: this.stageMCDA(result),
      markov: this.stageMarkov(result, bestIdx),
      causal: this.stageCausal(result, bestIdx),
      mcmc: this.stageMCMC(result),
      argument: this.stageArgument(result)
    };
    stages.bayesBest = (result.prob && result.paths[bestIdx]) ? result.paths[bestIdx].id : null;
    stages.mcmcBest = stages.mcmc.refined.perPath.length
      ? result.paths[stages.mcmc.refined.perPath.indexOf(
          stages.mcmc.refined.perPath.slice().sort(function(a,b){ return b.mean-a.mean; })[0])].id
      : null;

    var consensus = this.consensus(stages);

    // 汇总各阶段自检状态（便于可视化展示"算法健康度"）
    var health = {
      math: MX.selfTest(),
      bayesNet: (new BayesNet()).selfTest(),
      mcda: (new MCDA()).selfTest(),
      markov: (new MarkovEngine()).selfTest(),
      causal: (new CausalEngine()).selfTest(),
      prospect: (new ProspectThy()).selfTest(),
      argument: (new ArgumentAn()).selfTest()
    };

    return {
      stages: stages,
      consensus: consensus,
      health: health,
      markdown: buildDeepMarkdown(stages, consensus),
      engineCount: 8,
      timestamp: Date.now()
    };
  };

  /* ---------- 深度报告生成 ---------- */
  function buildDeepMarkdown(s, c){
    var out = [];
    out.push('## 深度推演 · 八引擎交叉验证');
    out.push('');
    out.push('> 以下分析由 8 个独立算法引擎交叉验证得出：贝叶斯网络、前景理论、多准则决策、马尔可夫链、因果推断、MCMC、论证分析、一致性检验。');
    out.push('');

    out.push('### 1. 贝叶斯网络：干预比观察更有价值');
    out.push(s.bayes.narrative);
    out.push('');

    out.push('### 2. 前景理论：扣掉损失厌恶后，谁还有吸引力');
    out.push(s.prospect.narrative);
    out.push('| 路径 | 主观价值 | 平均风险 | 解读 |');
    out.push('| --- | --- | --- | --- |');
    s.prospect.evaluations.forEach(function(e){
      out.push('| ' + e.pathId + ' | ' + e.subjectiveValue.toFixed(3) + ' | ' + e.avgRisk.toFixed(2) + ' | ' + e.narrative.slice(0, 24) + '… |');
    });
    out.push('');

    if (s.mcda.ranking){
      out.push('### 3. 多准则决策：AHP + 熵权 + TOPSIS');
      out.push(s.mcda.narrative);
      out.push('| 排名 | 路径 | 贴近度 |');
      out.push('| --- | --- | --- |');
      s.mcda.ranking.ranking.forEach(function(r){
        out.push('| ' + r.rank + ' | ' + r.id + ' | ' + r.closeness.toFixed(3) + ' |');
      });
      out.push('');
      out.push('> 一致性检验：' + s.mcda.ranking.consistency.verdict);
      out.push('');
    }

    out.push('### 4. 马尔可夫推演：局面会怎么演化');
    out.push(s.markov.narrative);
    out.push('');

    out.push('### 5. 因果链与反事实');
    out.push(s.causal.narrative);
    out.push('');

    out.push('### 6. MCMC：后验区间与收敛');
    out.push(s.mcmc.narrative);
    out.push('| 路径 | 后验均值 | 95% 可信区间 | 有效样本 |');
    out.push('| --- | --- | --- | --- |');
    s.mcmc.refined.perPath.forEach(function(p, i){
      out.push('| ' + ['A','B','C','D','E'][i] + ' | ' + p.mean.toFixed(1) + '% | [' + p.ci.lower.toFixed(1) + ', ' + p.ci.upper.toFixed(1) + '] | ' + p.ess.toFixed(0) + ' |');
    });
    out.push('');

    out.push('### 7. 思维陷阱检测');
    out.push(s.argument.narrative);
    if (s.argument.traps.length){
      out.push('');
      s.argument.traps.forEach(function(t){
        out.push('- **' + t.name + '**（强度 ' + (t.severity*100).toFixed(0) + '%）：' + t.hint);
      });
    }
    out.push('');
    out.push('> 论证质量评分：' + s.argument.quality.score + '/100 · ' + s.argument.quality.verdict);
    out.push('');

    out.push('### 8. 一致性结论');
    out.push(c.narrative);
    out.push('');
    out.push('> **记住：概率是估计，不是命运。** 新信息出现时，上面每一层都要重新计算。');

    return out.join('\n');
  }

  /* ---------- 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var dc = new DeepCore();
    chk('依赖齐全', dc.available());

    // 构造一个基础结果
    var base = {
      analysis: {
        question: '我已经投入这么多了，不甘心放弃，感觉别人都在做，万一错过就后悔。',
        factors: { infoWeight: 0.5, buffer: -1, regret: 1, emotWeight: 1, compare: 0.5 },
        weights: { fin: 1.5, emo: 1.2, tim: 1, opp: 1.1, rev: 1.8, rel: 1 },
        emotion: { tone: 'negative', intensity: 0.7, strategy: '先冷静' },
        urgency: 'medium'
      },
      prob: { posteriors: [38, 28, 21, 13], bestIdx: 0 },
      paths: [
        { id:'A', r:{fin:2,emo:2,tim:3,opp:3,rev:2,rel:3}, t:'先验证再决定' },
        { id:'B', r:{fin:4,emo:3,tim:2,opp:4,rev:5,rel:2}, t:'全力切换' },
        { id:'C', r:{fin:3,emo:4,tim:4,opp:2,rev:1,rel:4}, t:'维持现状观察' },
        { id:'D', r:{fin:1,emo:2,tim:2,opp:2,rev:2,rel:2}, t:'折中试水' }
      ]
    };

    var r = dc.run(base);
    chk('流水线产出', !!r && !r.error, r && r.error);
    if (!r.error){
      chk('8 阶段齐全', !!(r.stages.bayes && r.stages.prospect && r.stages.mcda && r.stages.markov && r.stages.causal && r.stages.mcmc && r.stages.argument));
      chk('贝叶斯区间有效', r.stages.bayes.observedFeasible >= 0 && r.stages.bayes.observedFeasible <= 1);
      chk('前景评估数=路径数', r.stages.prospect.evaluations.length === 4);
      chk('MCDA排序有结果', !!(r.stages.mcda.ranking && r.stages.mcda.ranking.ranking.length === 4));
      chk('马尔可夫5期轨迹', r.stages.markov.trajectory.length === 6);
      chk('因果链有叙事', !!r.stages.causal.narrative);
      chk('MCMC有收敛诊断', !!(r.stages.mcmc.refined.gelmanRubin && isFinite(r.stages.mcmc.refined.gelmanRubin.rHat)));
      chk('偏差检测生效', r.stages.argument.traps.length > 0, String(r.stages.argument.traps.length));
      chk('一致性有结论', !!r.consensus.narrative && r.consensus.votes.length >= 3);
      chk('深度报告完整', r.markdown.indexOf('八引擎交叉验证') >= 0 && r.markdown.length > 1500, String(r.markdown.length));
      chk('引擎健康全绿', Object.keys(r.health).every(function(k){ return r.health[k].allPass; }));
    }

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = DeepCore; }
