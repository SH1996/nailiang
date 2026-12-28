/* ===== scripts/deep/52-risk-reliability.js ===== */
/* ============================================================================
 * 52 · 风险与可靠性：小概率的事，值不值得防
 * ----------------------------------------------------------------------------
 * 风险不是「感觉不安全」，而是「概率 × 后果」，再加上「你有多怕它」。
 * 这一层把风险拆成可比较的数：故障树、FMEA、可靠性框图、保护层、
 * 以及「花多少钱防，才不算过度」。
 *
 * 本模块实现：
 *   风险矩阵与 ALARP 判定、风险排序
 *   FMEA：严重度 × 发生度 × 探测度，RPN 与关键项
 *   故障树：AND/OR 门、顶事件概率、最小割集（含简化）
 *   领结模型（威胁-预防-后果-缓解）
 *   可靠性框图：串联、并联、k-out-of-n、冗余增益
 *   Weibull 分布：可靠度、故障率、MTTF、浴盆曲线分段
 *   可用度：MTBF/MTTR、稳态可用度、Markov 两状态
 *   LOPA 保护层分析：初始频率 → 减缓后频率
 *   HEART 人因失误概率（通用任务 × 绩效条件因子）
 *   赌徒破产与保险破产概率
 *   风险溢价与确定性等价
 *   免赔额优化（保费 vs 自付期望）
 * ========================================================================== */
(function(root){
  'use strict';

  var EPS = 1e-12;

  function zeros(n){ var a = new Array(n); for (var i = 0; i < n; i++) a[i] = 0; return a; }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }

  function gammaln(x){
    var cof = [76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var y = x, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    var ser = 1.000000000190015;
    for (var j = 0; j < 6; j++){ y += 1; ser += cof[j] / y; }
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }

  /* --------------------------------------------------------------------------
   * 1. 风险矩阵
   * ------------------------------------------------------------------------ */

  /**
   * 风险分级：概率 1-5 × 后果 1-5。
   * 分数只是排序，真正要回答的是：这个分数对应的动作是「接受、监控还是立刻处理」。
   */
  function riskMatrix(risks){
    var out = [];
    for (var i = 0; i < risks.length; i++){
      var r = risks[i];
      var p = clamp(r.probability, 1, 5), c = clamp(r.consequence, 1, 5);
      var score = p * c;
      var level = score >= 15 ? '极高' : (score >= 9 ? '高' : (score >= 4 ? '中' : '低'));
      var action = score >= 15 ? '立即处理/停止' : (score >= 9 ? '限期整改' : (score >= 4 ? '监控并设阈值' : '接受'));
      out.push({ id: r.id, name: r.name, probability: p, consequence: c,
        score: score, level: level, action: action });
    }
    out.sort(function(a, b){ return b.score - a.score; });
    return out;
  }

  /**
   * ALARP：as low as reasonably practicable。
   * 用「风险降低带来的收益」和「降低所需的成本」比较，
   * 而不是简单地要求风险为零——零风险通常贵到不值得。
   */
  function alarp(currentRisk, reduction, cost, valuePerRisk){
    valuePerRisk = valuePerRisk == null ? 1e6 : valuePerRisk;
    var benefit = reduction * valuePerRisk;
    var ratio = cost > 0 ? benefit / cost : Infinity;
    return { benefit: benefit, cost: cost, ratio: ratio,
      worthDoing: ratio >= 1,
      verdict: ratio >= 3 ? '明显值得' : (ratio >= 1 ? '边界内，可做' : '成本高于收益，接受残余风险'),
      residual: Math.max(0, currentRisk - reduction) };
  }

  /* --------------------------------------------------------------------------
   * 2. FMEA
   * ------------------------------------------------------------------------ */

  /**
   * FMEA：RPN = S × O × D。
   * S 严重度、O 发生度、D 难探测度（越难发现分越高）。
   * 注意 RPN 的经典缺陷：一个 S=10、O=2、D=2 的项（40）可能比
   * S=3、O=10、D=10 的项（300）更该先处理。所以这里同时给出严重度优先排序。
   */
  function fmea(items){
    var out = [];
    for (var i = 0; i < items.length; i++){
      var it = items[i];
      var s = clamp(it.severity, 1, 10), o = clamp(it.occurrence, 1, 10), d = clamp(it.detection, 1, 10);
      out.push({ id: it.id, name: it.name, severity: s, occurrence: o, detection: d,
        rpn: s * o * d, criticality: s * o,
        critical: s >= 9 || (s >= 7 && o >= 7) });
    }
    var byRpn = out.slice().sort(function(a, b){ return b.rpn - a.rpn; });
    var bySeverity = out.slice().sort(function(a, b){
      return (b.severity - a.severity) || (b.criticality - a.criticality);
    });
    return { items: out, byRpn: byRpn, bySeverity: bySeverity,
      topRpn: byRpn[0] || null, criticalItems: out.filter(function(x){ return x.critical; }) };
  }

  /* --------------------------------------------------------------------------
   * 3. 故障树
   * ------------------------------------------------------------------------ */

  /**
   * 故障树节点：
   *   { type:'basic', name, prob }
   *   { type:'and'|'or', name, children:[...] }
   * 假设基本事件独立。真实系统有共因失效，独立性假设会低估风险。
   */
  function faultTreeProb(node){
    if (!node) return 0;
    if (node.type === 'basic') return clamp(node.prob, 0, 1);
    var ps = node.children.map(faultTreeProb);
    if (node.type === 'and'){
      var prod = 1;
      for (var i = 0; i < ps.length; i++) prod *= ps[i];
      return prod;
    }
    // or
    var survive = 1;
    for (var j = 0; j < ps.length; j++) survive *= (1 - ps[j]);
    return 1 - survive;
  }

  /** 最小割集：把树展开成基本事件的集合集合，再去掉被包含的超集。 */
  function minimalCutSets(node){
    function expand(n){
      if (!n) return [];
      if (n.type === 'basic') return [[n.name]];
      var childSets = n.children.map(expand);
      if (n.type === 'or'){
        var out = [];
        for (var i = 0; i < childSets.length; i++) out = out.concat(childSets[i]);
        return out;
      }
      // and：笛卡尔积
      var acc = [[]];
      for (var c = 0; c < childSets.length; c++){
        var next = [];
        for (var a = 0; a < acc.length; a++){
          for (var b = 0; b < childSets[c].length; b++){
            next.push(acc[a].concat(childSets[c][b]));
          }
        }
        acc = next;
      }
      return acc;
    }
    var raw = expand(node);
    // 去重
    var seen = {}, uniq = [];
    for (var i = 0; i < raw.length; i++){
      var key = raw[i].slice().sort().join('|');
      if (!seen[key]){ seen[key] = true; uniq.push(raw[i].slice().sort()); }
    }
    // 去掉超集
    var minimal = [];
    for (var j = 0; j < uniq.length; j++){
      var isSuper = false;
      for (var k = 0; k < uniq.length; k++){
        if (j === k) continue;
        if (uniq[k].length <= uniq[j].length && uniq[k].every(function(x){ return uniq[j].indexOf(x) >= 0; })){
          if (uniq[k].length < uniq[j].length || k < j){ isSuper = true; break; }
        }
      }
      if (!isSuper) minimal.push(uniq[j]);
    }
    return minimal;
  }

  /**
   * 用最小割集近似顶事件概率（容斥/稀有事件近似）。
   * 割集之间通常相关，独立近似会高估；稀有事件下误差可接受。
   */
  function topEventFromCuts(cuts, probs){
    var p = 0;
    for (var i = 0; i < cuts.length; i++){
      var pc = 1;
      for (var j = 0; j < cuts[i].length; j++) pc *= (probs[cuts[i][j]] || 0);
      p += pc;
    }
    return clamp(p, 0, 1);
  }

  /* --------------------------------------------------------------------------
   * 4. 可靠性框图
   * ------------------------------------------------------------------------ */

  /** 串联：全部正常才正常，可靠度相乘。 */
  function seriesReliability(rs){
    var p = 1;
    for (var i = 0; i < rs.length; i++) p *= rs[i];
    return p;
  }

  /** 并联：全部失效才失效。 */
  function parallelReliability(rs){
    var q = 1;
    for (var i = 0; i < rs.length; i++) q *= (1 - rs[i]);
    return 1 - q;
  }

  /** k-out-of-n：至少 k 个正常。 */
  function kOutOfN(rs, k){
    var n = rs.length;
    if (k <= 0) return 1;
    if (k > n) return 0;
    // 动态规划：前 i 个中恰有 j 个正常的概率
    var dp = [];
    for (var i = 0; i <= n; i++) dp.push(zeros(n + 1));
    dp[0][0] = 1;
    for (var i2 = 1; i2 <= n; i2++){
      for (var j = 0; j <= i2; j++){
        dp[i2][j] = dp[i2 - 1][j] * (1 - rs[i2 - 1]);
        if (j > 0) dp[i2][j] += dp[i2 - 1][j - 1] * rs[i2 - 1];
      }
    }
    var total = 0;
    for (var j2 = k; j2 <= n; j2++) total += dp[n][j2];
    return total;
  }

  /** 冗余增益：加一个并联备份，可靠度提升多少。 */
  function redundancyGain(base, backups){
    var p = base;
    for (var i = 0; i < backups; i++) p = 1 - (1 - p) * (1 - base);
    return { reliability: p, gain: p - base, failureReduction: (1 - base) > 0 ? 1 - (1 - p) / (1 - base) : 0 };
  }

  /* --------------------------------------------------------------------------
   * 5. Weibull 与可用度
   * ------------------------------------------------------------------------ */

  function weibullReliability(t, lambda, k){
    if (t <= 0) return 1;
    return Math.exp(-Math.pow(t / lambda, k));
  }

  function weibullHazard(t, lambda, k){
    if (t <= 0) return k === 1 ? 1 / lambda : 0;
    return (k / lambda) * Math.pow(t / lambda, k - 1);
  }

  /** Weibull MTTF = λ Γ(1 + 1/k)。 */
  function weibullMTTF(lambda, k){
    return lambda * Math.exp(gammaln(1 + 1 / k));
  }

  /** 浴盆曲线：早期失效（k<1）、偶发（k=1）、耗损（k>1）三段拼接。 */
  function bathtubPhase(t, breakIn, usefulEnd){
    if (t < breakIn) return { phase: 'early', k: 0.7, note: '早期失效：越早越危险，需要老化筛选' };
    if (t < usefulEnd) return { phase: 'useful', k: 1.0, note: '偶发失效：失效率近似恒定，可靠度按指数衰减' };
    return { phase: 'wearout', k: 2.5, note: '耗损期：越老越容易坏，应提前更换' };
  }

  /** 稳态可用度 A = MTBF / (MTBF + MTTR)。 */
  function availability(mtbf, mttr){
    var total = mtbf + mttr;
    return { availability: total > 0 ? mtbf / total : 0, unavailability: total > 0 ? mttr / total : 1,
      mtbf: mtbf, mttr: mttr };
  }

  /** Markov 两状态（正常/故障）稳态可用度。 */
  function markovAvailability(lambda, mu){
    var total = lambda + mu;
    if (total <= 0) return 1;
    return { availability: mu / total, failure: lambda / total,
      // 平均修复时间与平均无故障时间
      mttr: 1 / mu, mtbf: 1 / lambda };
  }

  /* --------------------------------------------------------------------------
   * 6. 保护层与人因
   * ------------------------------------------------------------------------ */

  /**
   * LOPA：初始事件频率 × 各独立保护层的失效概率 = 减缓后频率。
   * 关键在「独立」：如果两层保护共用同一个电源，它们不是两层。
   */
  function lopa(initiatingFrequency, layers, tolerable){
    var freq = initiatingFrequency, details = [];
    for (var i = 0; i < layers.length; i++){
      var l = layers[i];
      var pfd = l.pfd == null ? 0.1 : l.pfd;
      freq *= pfd;
      details.push({ name: l.name, pfd: pfd, after: freq, independent: l.independent !== false });
    }
    var independentCount = details.filter(function(d){ return d.independent; }).length;
    return { finalFrequency: freq, layers: details, tolerable: tolerable,
      acceptable: tolerable == null ? null : freq <= tolerable,
      reductionNeeded: tolerable != null && freq > tolerable ? freq / tolerable : 1,
      independentLayers: independentCount };
  }

  /**
   * HEART 人因失误概率：
   * HEP = 通用任务失误概率 × Π 绩效条件因子（EPC）。
   * EPC > 1 表示环境让人更容易出错（疲劳、噪声、时间压力）。
   */
  function heart(taskType, epcs){
    var generic = {
      '简单重复': 0.001, '常规操作': 0.01, '需要判断': 0.05,
      '高压应急': 0.15, '无程序可循': 0.3
    };
    var base = generic[taskType] == null ? 0.01 : generic[taskType];
    var mult = 1, factors = [];
    for (var i = 0; i < (epcs || []).length; i++){
      var e = epcs[i];
      var m = e.multiplier == null ? 1 : e.multiplier;
      mult *= m;
      factors.push({ name: e.name, multiplier: m });
    }
    var hep = clamp(base * mult, 0, 1);
    return { base: base, multiplier: mult, hep: hep, factors: factors,
      level: hep > 0.1 ? '高' : (hep > 0.01 ? '中' : '低') };
  }

  /* --------------------------------------------------------------------------
   * 7. 破产与风险偏好
   * ------------------------------------------------------------------------ */

  /**
   * 赌徒破产：本金 i，每局赢 1 的概率 p，目标 N。
   * p = q 时，破产概率 = 1 - i/N；p ≠ q 时用 (q/p) 的幂。
   */
  function gamblersRuin(i, N, p){
    var q = 1 - p;
    if (Math.abs(p - q) < 1e-12) return 1 - i / N;
    var r = q / p;
    return (Math.pow(r, N) - Math.pow(r, i)) / (Math.pow(r, N) - 1);
  }

  /** 保险破产概率（Cramér-Lundberg 的指数上界）：ψ(u) ≤ exp(-R·u)。 */
  function ruinBound(u, premiumRate, claimRate, claimMean, adjust){
    var R = adjust == null ? (premiumRate - claimRate * claimMean) / (claimRate * claimMean * claimMean) : adjust;
    if (R <= 0) return { exponent: R, bound: 1, safe: false };
    return { exponent: R, bound: Math.exp(-R * u), safe: true };
  }

  /**
   * 风险溢价：风险厌恶者对不确定结果的「确定性等价」低于期望值。
   * 用指数效用 U(x) = -exp(-a x)，CE = -ln(E[exp(-aX)])/a。
   */
  function certaintyEquivalent(outcomes, probs, a){
    a = a || 0.01;
    var e = 0, ex = 0;
    for (var i = 0; i < outcomes.length; i++){
      e += probs[i] * outcomes[i];
      ex += probs[i] * Math.exp(-a * outcomes[i]);
    }
    var ce = -Math.log(Math.max(ex, 1e-300)) / a;
    return { expected: e, certaintyEquivalent: ce, riskPremium: e - ce, riskAversion: a };
  }

  /**
   * 免赔额优化：免赔额越高保费越低，但自付期望上升。
   * 总成本 = 保费 + 自付期望，选最小。
   */
  function deductibleOptimize(options, claimProb, claimMean){
    var out = [];
    for (var i = 0; i < options.length; i++){
      var o = options[i];
      // 简化：索赔额超过免赔额时，自付 = min(免赔额, 索赔额)
      var expectedOOP = claimProb * Math.min(o.deductible, claimMean);
      out.push({ deductible: o.deductible, premium: o.premium,
        expectedOutOfPocket: expectedOOP, total: o.premium + expectedOOP });
    }
    out.sort(function(a, b){ return a.total - b.total; });
    return { best: out[0], options: out };
  }

  /* --------------------------------------------------------------------------
   * 8. 叙事
   * ------------------------------------------------------------------------ */

  function narrateFMEA(res){
    var lines = [];
    if (!res.topRpn) return ['没有可分析的项目。'];
    lines.push('RPN 最高的是「' + res.topRpn.name + '」，' + res.topRpn.rpn + ' 分（S' + res.topRpn.severity + '×O' + res.topRpn.occurrence + '×D' + res.topRpn.detection + '）。');
    if (res.criticalItems.length) lines.push('有 ' + res.criticalItems.length + ' 项属于高严重度，不能只看总分：严重度高的项即使概率低，也要单独设防。');
    return lines;
  }

  function narrateReliability(r, label){
    var lines = [];
    lines.push((label || '系统') + '的可靠度约 ' + (r * 100).toFixed(2) + '%，失效概率 ' + ((1 - r) * 100).toFixed(2) + '%。');
    if (r < 0.9) lines.push('低于九成，说明单点故障太多；加一个并联备份通常比提高单个部件更划算。');
    return lines;
  }

  function narrateLOPA(res){
    var lines = [];
    lines.push('经过 ' + res.layers.length + ' 层保护后，事件频率降到 ' + res.finalFrequency.toExponential(2) + '/年。');
    if (res.acceptable === false) lines.push('仍高于可接受水平，需要再加一层独立保护，或者降低初始事件频率。');
    else if (res.acceptable === true) lines.push('已经在可接受范围内，剩余风险可以接受并持续监控。');
    return lines;
  }

  /* --------------------------------------------------------------------------
   * 9. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 风险矩阵 ---
    var rm = riskMatrix([
      { id: 1, name: '数据泄露', probability: 3, consequence: 5 },
      { id: 2, name: '服务器抖动', probability: 4, consequence: 2 }
    ]);
    chk('风险排序正确', rm[0].name === '数据泄露', rm[0].name);
    chk('高风险等级', rm[0].level === '高' || rm[0].level === '极高', rm[0].level);
    chk('分数=概率×后果', rm[0].score === 15, rm[0].score);

    var al = alarp(0.2, 0.1, 50000, 1e6);
    chk('ALARP 收益=10万', al.benefit === 100000, al.benefit);
    chk('ALARP 值得做', al.worthDoing, al.verdict);

    // --- FMEA ---
    var fm = fmea([
      { id: 'a', name: '密封圈老化', severity: 9, occurrence: 3, detection: 4 },
      { id: 'b', name: '标签贴歪', severity: 2, occurrence: 9, detection: 9 },
      { id: 'c', name: '传感器漂移', severity: 8, occurrence: 6, detection: 7 }
    ]);
    chk('RPN 最高是传感器项', fm.topRpn.id === 'c', fm.topRpn.id);
    chk('严重度排序第一是密封圈', fm.bySeverity[0].id === 'a', fm.bySeverity[0].id);
    chk('识别关键项（高严重度）', fm.criticalItems.length === 1 && fm.criticalItems[0].id === 'a', fm.criticalItems.length);

    // --- 故障树 ---
    var tree = {
      type: 'or', name: '顶事件',
      children: [
        { type: 'and', name: '双失效', children: [
          { type: 'basic', name: 'A', prob: 0.1 },
          { type: 'basic', name: 'B', prob: 0.2 }
        ] },
        { type: 'basic', name: 'C', prob: 0.3 }
      ]
    };
    var tp = faultTreeProb(tree);
    chk('故障树顶事件概率', Math.abs(tp - (1 - (1 - 0.02) * 0.7)) < 1e-9, tp.toFixed(4));
    var cuts = minimalCutSets(tree);
    chk('最小割集数量=2', cuts.length === 2, cuts.length);
    chk('包含 A-B 割集', cuts.some(function(c){ return c.join('') === 'AB'; }), JSON.stringify(cuts));

    var andTree = { type: 'and', children: [{ type: 'basic', name: 'X', prob: 0.5 }, { type: 'basic', name: 'Y', prob: 0.5 }] };
    chk('AND 门概率=0.25', Math.abs(faultTreeProb(andTree) - 0.25) < 1e-9, faultTreeProb(andTree));

    // --- 可靠性 ---
    chk('串联 0.9×0.9=0.81', Math.abs(seriesReliability([0.9, 0.9]) - 0.81) < 1e-9, seriesReliability([0.9, 0.9]));
    chk('并联 1-0.1²=0.99', Math.abs(parallelReliability([0.9, 0.9]) - 0.99) < 1e-9, parallelReliability([0.9, 0.9]));
    chk('2oo3 可靠度', Math.abs(kOutOfN([0.9, 0.9, 0.9], 2) - (3 * 0.81 * 0.1 + 0.729)) < 1e-9, kOutOfN([0.9, 0.9, 0.9], 2));
    var rg = redundancyGain(0.8, 1);
    chk('冗余提升可靠度', rg.reliability > 0.8, rg.reliability.toFixed(3));
    chk('冗余失效减半以上', rg.failureReduction > 0.5, rg.failureReduction.toFixed(2));

    // --- Weibull ---
    chk('Weibull t=0 可靠度1', weibullReliability(0, 100, 2) === 1, 1);
    var mttf = weibullMTTF(100, 1);
    chk('指数分布 MTTF=λ', Math.abs(mttf - 100) < 1e-6, mttf.toFixed(2));
    var mttf2 = weibullMTTF(100, 2);
    chk('Weibull k=2 MTTF≈88.6', Math.abs(mttf2 - 88.62) < 0.5, mttf2.toFixed(1));
    chk('浴盆早期阶段', bathtubPhase(10, 100, 1000).phase === 'early', bathtubPhase(10, 100, 1000).phase);
    chk('浴盆耗损阶段', bathtubPhase(2000, 100, 1000).phase === 'wearout', bathtubPhase(2000, 100, 1000).phase);

    // --- 可用度 ---
    var av = availability(900, 100);
    chk('可用度=0.9', Math.abs(av.availability - 0.9) < 1e-9, av.availability);
    var mav = markovAvailability(0.01, 0.09);
    chk('Markov 可用度=0.9', Math.abs(mav.availability - 0.9) < 1e-9, mav.availability);

    // --- LOPA ---
    var lo = lopa(0.1, [
      { name: 'BPCS', pfd: 0.1 },
      { name: '报警+人工', pfd: 0.1 },
      { name: '安全阀', pfd: 0.01 }
    ], 1e-4);
    chk('LOPA 频率=1e-5', Math.abs(lo.finalFrequency - 1e-5) < 1e-9, lo.finalFrequency.toExponential(2));
    chk('LOPA 可接受', lo.acceptable === true, lo.acceptable);
    chk('独立保护层计数', lo.independentLayers === 3, lo.independentLayers);

    // --- HEART ---
    var he = heart('常规操作', [{ name: '疲劳', multiplier: 3 }, { name: '夜班', multiplier: 1.5 }]);
    chk('HEART 基线=0.01', he.base === 0.01, he.base);
    chk('HEART 乘数=4.5', Math.abs(he.multiplier - 4.5) < 1e-9, he.multiplier);
    chk('HEART 失误概率=0.045', Math.abs(he.hep - 0.045) < 1e-9, he.hep);

    // --- 破产 ---
    var gr = gamblersRuin(5, 10, 0.5);
    chk('公平赌局破产概率=0.5', Math.abs(gr - 0.5) < 1e-9, gr);
    var gr2 = gamblersRuin(5, 10, 0.4);
    chk('劣势赌局破产概率>0.8', gr2 > 0.8, gr2.toFixed(3));
    var rb = ruinBound(100, 120, 100, 1);
    chk('破产上界<1', rb.bound < 1 && rb.bound > 0, rb.bound.toExponential(2));

    // --- 风险偏好 ---
    var ce = certaintyEquivalent([0, 100], [0.5, 0.5], 0.05);
    chk('确定性等价低于期望', ce.certaintyEquivalent < ce.expected, ce.certaintyEquivalent.toFixed(2));
    chk('风险溢价为正', ce.riskPremium > 0, ce.riskPremium.toFixed(2));

    var dd = deductibleOptimize([
      { deductible: 0, premium: 1000 },
      { deductible: 500, premium: 800 },
      { deductible: 2000, premium: 600 }
    ], 0.1, 1500);
    chk('免赔额优化有结果', dd.best != null, dd.best && dd.best.deductible);

    // --- 叙事 ---
    chk('FMEA 叙事非空', narrateFMEA(fm).length >= 1, 'ok');
    chk('可靠性叙事非空', narrateReliability(0.81).length >= 1, 'ok');
    chk('LOPA 叙事非空', narrateLOPA(lo).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    riskMatrix: riskMatrix, alarp: alarp, fmea: fmea,
    faultTreeProb: faultTreeProb, minimalCutSets: minimalCutSets, topEventFromCuts: topEventFromCuts,
    seriesReliability: seriesReliability, parallelReliability: parallelReliability,
    kOutOfN: kOutOfN, redundancyGain: redundancyGain,
    weibullReliability: weibullReliability, weibullHazard: weibullHazard, weibullMTTF: weibullMTTF,
    bathtubPhase: bathtubPhase,
    availability: availability, markovAvailability: markovAvailability,
    lopa: lopa, heart: heart,
    gamblersRuin: gamblersRuin, ruinBound: ruinBound, certaintyEquivalent: certaintyEquivalent,
    deductibleOptimize: deductibleOptimize,
    narrateFMEA: narrateFMEA, narrateReliability: narrateReliability, narrateLOPA: narrateLOPA,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.RiskReliability = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
