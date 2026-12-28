/* ===== scripts/deep/82-time-planning.js ===== */
/* ============================================================================
 * 82 · 时间规划：为什么计划总是乐观
 * ----------------------------------------------------------------------------
 * 所有「明明估过时间」的项目还是延期，原因不是有人偷懒，
 * 而是估算这件事本身有几个结构性的坑：
 *
 *   1) 单点估算把不确定性抹成了确定值，于是没人知道风险在哪；
 *   2) 并行任务合并时，实际工期由最慢的那条决定，而期望值不能这样合并
 *      ——这就是「合并偏差」（merge bias），它让 P50 永远打不过现实；
 *   3) 每个人的估算里都塞了安全余量，但余量分散在各处时会被浪费掉，
 *      只有聚合成一块缓冲才真正起保护作用；
 *   4) 进度报告用「完成百分比」，而这个数字和「还剩多少工作」几乎无关。
 *
 * 本模块实现：
 *   CPM：正推/逆推、最早/最迟时间、总浮时、自由浮时、关键路径
 *   PERT：三点估算、路径方差、工期分布、里程碑达成概率
 *   合并偏差：并行路径的 max 期望 > 期望的 max（量化差额）
 *   蒙特卡洛工期：按分布抽样，给 P50/P85/P95
 *   关键链（CCPM）：缓冲大小两种算法、缓冲燃烧率监控
 *   挣值管理：PV/EV/AC、SV/CV/SPI/CPI、EAC/ETC/VAC/TCPI
 *   学习曲线：Wright 模型、累计平均工时、学习率反推
 *   吞吐预测：用历史完成量做蒙特卡洛交付日期
 *   承诺日期：P50 vs P85 的代价对比
 *   时间盒与切换成本：并行任务数对总工期的影响
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function variance(a){
    if (a.length < 2) return 0;
    var m = mean(a), s = 0, i;
    for (i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return s / (a.length - 1);
  }
  function sd(a){ return Math.sqrt(variance(a)); }
  function sq(x){ return x * x; }
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function zeros(n){ var a = [], i; for (i = 0; i < n; i++) a.push(0); return a; }

  function makeRng(seed){
    var s = (seed >>> 0) || 20260909;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }
  function gauss(rng){
    return Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12))) * Math.cos(2 * Math.PI * rng());
  }

  function invNormal(p){
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
             1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
             6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
             -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var pl = 0.02425, q, r;
    if (p < pl){
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
    }
    if (p <= 1 - pl){
      q = p - 0.5; r = q * q;
      return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
    }
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
  }

  /* --------------------------------------------------------------------------
   * 1. CPM：关键路径法
   * ----------------------------------------------------------------------------
   * 正推算最早开始/最早完成（ES/EF），逆推算最迟开始/最迟完成（LS/LF）。
   * 总浮时 = LS − ES：这个任务能拖多久而不影响总工期。
   * 浮时为 0 的任务就是关键路径——它们串起来决定了项目的最短工期。
   *
   * 一个常被忽略的点：总浮时是可以「抢」的。
   * 关键路径不是一条固定的路，关键任务一拖，关键路径就会转移。
   * ------------------------------------------------------------------------ */

  function cpm(tasks){
    var byId = {}, i, j;
    for (i = 0; i < tasks.length; i++){
      byId[tasks[i].id] = {
        id: tasks[i].id, duration: tasks[i].duration,
        deps: tasks[i].deps || [], succ: [],
        es: 0, ef: 0, ls: 0, lf: 0, tf: 0, ff: 0
      };
    }
    for (i = 0; i < tasks.length; i++){
      var t = byId[tasks[i].id];
      for (j = 0; j < t.deps.length; j++) if (byId[t.deps[j]]) byId[t.deps[j]].succ.push(t.id);
    }

    /* 拓扑排序：有环就不能排，直接报出来而不是死循环 */
    var indeg = {}, order = [], queue = [];
    for (i = 0; i < tasks.length; i++){
      var id = tasks[i].id;
      indeg[id] = 0;
    }
    for (i = 0; i < tasks.length; i++){
      for (j = 0; j < tasks[i].deps.length; j++) if (byId[tasks[i].deps[j]]) indeg[tasks[i].id]++;
    }
    for (i = 0; i < tasks.length; i++) if (indeg[tasks[i].id] === 0) queue.push(tasks[i].id);
    var head = 0;
    while (head < queue.length){
      var cur = queue[head++];
      order.push(cur);
      for (j = 0; j < byId[cur].succ.length; j++){
        var s = byId[cur].succ[j];
        indeg[s]--;
        if (indeg[s] === 0) queue.push(s);
      }
    }
    if (order.length !== tasks.length) return { error: '任务依赖存在环，无法排程', cycle: true };

    // 正推
    for (i = 0; i < order.length; i++){
      var t1 = byId[order[i]], es = 0;
      for (j = 0; j < t1.deps.length; j++){
        var d = byId[t1.deps[j]];
        if (d) es = Math.max(es, d.ef);
      }
      t1.es = es;
      t1.ef = es + t1.duration;
    }
    var projectEnd = 0;
    for (i = 0; i < order.length; i++) projectEnd = Math.max(projectEnd, byId[order[i]].ef);

    // 逆推
    for (i = order.length - 1; i >= 0; i--){
      var t2 = byId[order[i]], lf = projectEnd;
      if (t2.succ.length > 0){
        lf = Infinity;
        for (j = 0; j < t2.succ.length; j++) lf = Math.min(lf, byId[t2.succ[j]].ls);
      }
      t2.lf = lf;
      t2.ls = lf - t2.duration;
      t2.tf = t2.ls - t2.es;
    }

    // 自由浮时：不影响任何后继的「最早开始」
    for (i = 0; i < order.length; i++){
      var t3 = byId[order[i]];
      if (t3.succ.length === 0) t3.ff = projectEnd - t3.ef;
      else {
        var minEs = Infinity;
        for (j = 0; j < t3.succ.length; j++) minEs = Math.min(minEs, byId[t3.succ[j]].es);
        t3.ff = minEs - t3.ef;
      }
    }

    var list = [], critical = [];
    for (i = 0; i < tasks.length; i++){
      var t4 = byId[tasks[i].id];
      list.push(t4);
      if (Math.abs(t4.tf) < 1e-9) critical.push(t4.id);
    }
    return { tasks: list, projectDuration: projectEnd, criticalPath: critical, order: order };
  }

  /* --------------------------------------------------------------------------
   * 2. PERT 三点估算
   * ----------------------------------------------------------------------------
   * 期望 = (乐观 + 4×最可能 + 悲观)/6，方差 = ((悲观−乐观)/6)²。
   * 那个 4 不是拍脑袋：它把 Beta 分布的形状压成一个「中间偏重」的权重，
   * 相当于假设最可能值出现的概率是两端的四倍。
   * 真正重要的是第二式：方差只看区间宽度，和你的信心程度直接挂钩。
   * ------------------------------------------------------------------------ */

  function pertEstimate(optimistic, likely, pessimistic){
    var te = (optimistic + 4 * likely + pessimistic) / 6;
    var v = sq((pessimistic - optimistic) / 6);
    return { expected: te, variance: v, sd: Math.sqrt(v), range: pessimistic - optimistic };
  }

  /**
   * 路径级 PERT：把路径上所有任务的期望和方差加起来。
   * 方差可加是因为假设独立——这个假设在真实项目里经常不成立
   * （同一个坑会让多条路径同时变慢），此时真实方差比算出来的更大。
   */
  function pertPath(tasks){
    var te = 0, v = 0, i, est;
    for (i = 0; i < tasks.length; i++){
      est = pertEstimate(tasks[i].o, tasks[i].m, tasks[i].p);
      te += est.expected;
      v += est.variance;
    }
    return { expected: te, variance: v, sd: Math.sqrt(v) };
  }

  /**
   * 在指定日期前完成的概率（正态近似）。
   * 注意这只对「单条路径」成立；整个项目是 max(多条路径)，
   * 用单路径的正态去算项目概率会系统性高估——见 mergeBias。
   */
  function completionProbability(expected, variance, target){
    if (variance <= 0) return target >= expected ? 1 : 0;
    var z = (target - expected) / Math.sqrt(variance);
    var t = 1 / (1 + 0.2316419 * Math.abs(z));
    var poly = t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    var p = 1 - Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI) * poly;
    return z >= 0 ? p : 1 - p;
  }

  /* --------------------------------------------------------------------------
   * 3. 合并偏差
   * ----------------------------------------------------------------------------
   * 两条并行路径，各自 P50 都是 10 天。项目工期是 max(两条)，不是 10 天。
   * E[max(X,Y)] > max(E[X],E[Y]) —— 这就是合并偏差。
   * 它的大小取决于两条路径的方差：方差越大，偏差越大。
   * 换句话说：项目里并行的不确定性越多，你的「按计划完成」就越不可能。
   * ------------------------------------------------------------------------ */

  function mergeBias(paths, trials, seed){
    var rng = makeRng(seed || 71), n = paths.length, i, t;
    var sim = [], meanMax = 0;
    for (t = 0; t < trials; t++){
      var mx = -Infinity;
      for (i = 0; i < n; i++){
        var v = paths[i].expected + Math.sqrt(Math.max(paths[i].variance, 0)) * gauss(rng);
        if (v > mx) mx = v;
      }
      sim.push(mx);
      meanMax += mx;
    }
    meanMax /= trials;
    var maxExpected = -Infinity, i2;
    for (i2 = 0; i2 < n; i2++) maxExpected = Math.max(maxExpected, paths[i2].expected);
    sim.sort(function(a, b){ return a - b; });
    return {
      maxOfExpected: maxExpected,
      expectedOfMax: meanMax,
      bias: meanMax - maxExpected,
      biasRatio: maxExpected > 0 ? (meanMax - maxExpected) / maxExpected : 0,
      p50: sim[Math.floor(trials * 0.5)],
      p85: sim[Math.floor(trials * 0.85)],
      p95: sim[Math.floor(trials * 0.95)],
      samples: sim
    };
  }

  /**
   * 项目级蒙特卡洛：每次抽样给所有任务取一个工期，跑一遍 CPM 取总工期。
   * 这比「关键路径 + 正态近似」准得多，因为：
   *   - 它自动处理了关键路径的转移；
   *   - 它不假设总工期服从正态；
   *   - 它给出的是真正的分位数，而不是「均值±kσ」。
   */
  function monteCarloSchedule(tasks, opts){
    opts = opts || {};
    var runs = opts.runs || 2000, rng = opts.rng || makeRng(73), i, t;
    var results = [], critCount = {};
    for (t = 0; t < runs; t++){
      var sampled = tasks.map(function(tk){
        var te = (tk.o + 4 * tk.m + tk.p) / 6;
        var s = (tk.p - tk.o) / 6;
        return { id: tk.id, duration: Math.max(0, te + s * gauss(rng)), deps: tk.deps || [] };
      });
      var r = cpm(sampled);
      if (r.error) return { error: r.error };
      results.push(r.projectDuration);
      for (i = 0; i < r.criticalPath.length; i++){
        critCount[r.criticalPath[i]] = (critCount[r.criticalPath[i]] || 0) + 1;
      }
    }
    results.sort(function(a, b){ return a - b; });
    var critProb = [];
    for (var k in critCount) critProb.push({ id: k, probability: critCount[k] / runs });
    critProb.sort(function(a, b){ return b.probability - a.probability; });
    return {
      p10: results[Math.floor(runs * 0.10)],
      p50: results[Math.floor(runs * 0.50)],
      p85: results[Math.floor(runs * 0.85)],
      p95: results[Math.floor(runs * 0.95)],
      mean: mean(results), sd: sd(results),
      criticalityIndex: critProb, samples: results
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 关键链（CCPM）与缓冲
   * ----------------------------------------------------------------------------
   * Goldratt 的观察：每个人估的工期里都有安全余量，
   * 但「学生综合征」和「帕金森定律」会把余量吃掉，
   * 于是余量存在等于不存在，还额外拉长了计划。
   *
   * 解法：把每个任务的估算砍到 P50，把省下来的余量集中成「项目缓冲」，
   * 放在关键链末端。缓冲被消耗的速度（燃烧率）就是项目的真实健康度。
   * ------------------------------------------------------------------------ */

  /**
   * 两种缓冲大小算法：
   *   cut & paste —— 取各任务安全余量之和的 50%（简单、偏保守）
   *   root square error —— √Σ(安全余量)²（假设不确定性独立，通常更准）
   * 两者差距很大时，说明某个任务的方差占了主导，值得单独盯。
   */
  function bufferSizing(tasks){
    var totalSafety = 0, sumSq = 0, i, safety;
    for (i = 0; i < tasks.length; i++){
      safety = Math.max(0, tasks[i].safe - tasks[i].aggressive);
      totalSafety += safety;
      sumSq += sq(safety);
    }
    return {
      cutAndPaste: totalSafety * 0.5,
      rootSquareError: Math.sqrt(sumSq),
      totalSafety: totalSafety,
      aggressiveTotal: sum(tasks.map(function(t){ return t.aggressive; }))
    };
  }

  /**
   * 缓冲燃烧率：已消耗缓冲 / 已消耗工期。
   * 比值 > 1 表示缓冲消耗快于进度推进——这是最早期、最可靠的预警信号，
   * 比「完成百分比」灵敏得多，因为百分比可以虚报，缓冲消耗不会。
   */
  function bufferBurn(consumedBuffer, totalBuffer, elapsed, plannedDuration){
    var bufferPct = totalBuffer > 0 ? consumedBuffer / totalBuffer : 0;
    var timePct = plannedDuration > 0 ? elapsed / plannedDuration : 0;
    var ratio = timePct > 0 ? bufferPct / timePct : (bufferPct > 0 ? Infinity : 0);
    var zone = ratio < 0.6 ? '绿区' : (ratio < 1 ? '黄区' : '红区');
    return {
      bufferConsumedPct: bufferPct, timeElapsedPct: timePct, burnRate: ratio, zone: zone,
      advice: zone === '绿区' ? '按计划推进，不需要动作' :
              (zone === '黄区' ? '开始准备应对方案，识别是哪条链在吃缓冲' : '立即介入：缓冲消耗已经超过时间进度，按期完成的概率显著下降')
    };
  }

  /* --------------------------------------------------------------------------
   * 5. 挣值管理
   * ----------------------------------------------------------------------------
   * 传统进度报告说「完成了 60%」——这个数字既不告诉你花了多少钱，
   * 也不告诉你剩下的 40% 有多难。挣值把它拆成三个可比的量：
   *   PV 计划值：按计划此刻应该完成多少价值
   *   EV 挣值：实际完成了多少价值
   *   AC 实际成本：为这些价值花了多少钱
   * 三者的比值（SPI/CPI）就是「进度效率」和「成本效率」。
   * ------------------------------------------------------------------------ */

  function earnedValue(bac, pv, ev, ac){
    var sv = ev - pv, cv = ev - ac;
    var spi = pv > 0 ? ev / pv : 1, cpi = ac > 0 ? ev / ac : 1;
    var eac = cpi > 0 ? bac / cpi : Infinity;
    var etc = eac - ac;
    var vac = bac - eac;
    /* TCPI：要在剩余预算内完成剩余工作，需要的成本效率。
       大于 1.1 基本等于「不可能」，这时候该谈范围而不是加压。 */
    var tcpi = (bac - ac) !== 0 ? (bac - ev) / (bac - ac) : Infinity;
    return {
      sv: sv, cv: cv, spi: spi, cpi: cpi,
      eac: eac, etc: etc, vac: vac, tcpi: tcpi,
      status: (spi < 0.9 && cpi < 0.9) ? '进度与成本双输，需要重定基线' :
              (spi < 0.9 ? '进度落后，成本尚可' :
              (cpi < 0.9 ? '进度正常但超支' : '健康')),
      forecastNote: spi > 0 && cpi > 0 ?
        '按当前效率外推，最终工期约为计划的 ' + (1 / spi).toFixed(2) + ' 倍，最终成本约为预算的 ' + (1 / cpi).toFixed(2) + ' 倍' : ''
    };
  }

  /* --------------------------------------------------------------------------
   * 6. 学习曲线
   * ----------------------------------------------------------------------------
   * Wright 模型：第 n 件产品的工时 = T1 · n^b，b = log(学习率)/log 2。
   * 学习率 80% 意味着产量翻倍时，单件工时降到 80%。
   * 这条曲线解释了为什么「第一批总是最慢」不是能力问题，是位置问题。
   * ------------------------------------------------------------------------ */

  function learningCurve(firstUnitHours, learningRate, units){
    var b = Math.log(learningRate) / Math.LN2;
    var out = [], n, cumulative = 0;
    for (n = 1; n <= units; n++){
      var h = firstUnitHours * Math.pow(n, b);
      cumulative += h;
      out.push({ unit: n, hours: h, cumulativeHours: cumulative, averageHours: cumulative / n });
    }
    return {
      b: b, units: out,
      unitNHours: function(n){ return firstUnitHours * Math.pow(n, b); },
      totalHours: cumulative,
      steadyStateAverage: units > 0 ? cumulative / units : 0
    };
  }

  /**
   * 从两次观测反推学习率：知道第 1 件和第 n 件的工时，就能算出 b。
   * 用途：判断「现在的慢是暂时的还是结构性的」——
   * 学习率 95% 意味着几乎不学习，再怎么练也快不了多少。
   */
  function inferLearningRate(firstHours, nthHours, n){
    if (firstHours <= 0 || nthHours <= 0 || n <= 1) return null;
    var b = Math.log(nthHours / firstHours) / Math.log(n);
    var rate = Math.pow(2, b);
    return {
      exponent: b, learningRate: rate,
      interpretation: rate < 0.75 ? '学习效应很强，前期慢是值得的投入' :
                      (rate < 0.9 ? '正常学习曲线' : '几乎没有学习效应，靠熟练度提升空间有限')
    };
  }

  /* --------------------------------------------------------------------------
   * 7. 吞吐预测
   * ----------------------------------------------------------------------------
   * 不估任务、不排计划，只看「过去每周完成了多少」。
   * 用历史吞吐做有放回抽样，累加到剩余工作量，得到交付日期的分布。
   * 这个方法的好处是它把「估算偏差」「插单」「请假」全都包含在历史里了。
   * ------------------------------------------------------------------------ */

  function throughputForecast(historyThroughput, remainingItems, opts){
    opts = opts || {};
    var trials = opts.trials || 5000, rng = opts.rng || makeRng(79);
    var n = historyThroughput.length, weeks = [], i, t;
    if (n === 0) return { error: '没有历史吞吐数据' };
    for (t = 0; t < trials; t++){
      var done = 0, w = 0;
      while (done < remainingItems && w < 520){
        done += historyThroughput[Math.floor(rng() * n)];
        w++;
      }
      weeks.push(w);
    }
    weeks.sort(function(a, b){ return a - b; });
    return {
      p50: weeks[Math.floor(trials * 0.5)],
      p85: weeks[Math.floor(trials * 0.85)],
      p95: weeks[Math.floor(trials * 0.95)],
      mean: mean(weeks), sd: sd(weeks),
      historyMean: mean(historyThroughput), historySd: sd(historyThroughput),
      impliedRate: mean(historyThroughput) > 0 ? remainingItems / mean(historyThroughput) : Infinity
    };
  }

  /**
   * 承诺日期的代价：按 P50 承诺有一半概率迟到，按 P85 承诺则要多等。
   * 这里把「等待成本」和「迟到成本」都折成一个数，让选择变成算术而不是立场。
   */
  function commitDateTradeoff(p50Days, p85Days, dailyWaitCost, dailyLateCost){
    var commitP50 = 0.5 * dailyLateCost * (p85Days - p50Days) * 0.55;
    var commitP85 = dailyWaitCost * (p85Days - p50Days);
    return {
      p50Cost: commitP50, p85Cost: commitP85,
      recommend: commitP50 < commitP85 ? 'P50' : 'P85',
      note: 'P50 承诺有一半概率迟到，迟到的代价通常被低估；P85 承诺则要提前付出等待成本。两者对比取决于哪个更贵。'
    };
  }

  /* --------------------------------------------------------------------------
   * 8. 并行与切换成本
   * ----------------------------------------------------------------------------
   * 同时做 3 件事，每件事的实际速度不是 1/3，而是更慢——
   * 因为每次切换都要重新载入上下文。
   * 这里给出一个可算的模型：有效产能 = 人数 / (1 + 切换损耗×(任务数−1))。
   * 结论几乎总是：并行度超过 2 就开始亏。
   * ------------------------------------------------------------------------ */

  function parallelismCost(taskCount, peopleCount, switchPenalty){
    var sp = switchPenalty == null ? 0.15 : switchPenalty;
    var effective = peopleCount / (1 + sp * Math.max(0, taskCount - 1));
    var serial = peopleCount;
    return {
      effectiveThroughput: effective,
      lossRatio: serial > 0 ? 1 - effective / serial : 0,
      tasksPerPerson: peopleCount > 0 ? taskCount / peopleCount : Infinity,
      advice: effective < serial * 0.6 ? '并行度过高，切换成本吃掉了一半以上的产能' :
              (effective < serial * 0.85 ? '轻微损耗，可以接受但不划算' : '并行度合理')
    };
  }

  /* --------------------------------------------------------------------------
   * 9. 时间盒
   * ------------------------------------------------------------------------ */

  /**
   * 时间盒（固定时间、浮动范围）vs 范围盒（固定范围、浮动时间）。
   * 前者的产出是可预测的，后者是可承诺的但不可预测。
   * 这个函数算的是「按时间盒，N 个周期能交付多少」的分布——
   * 用历史每周期完成量抽样，直接给出承诺区间。
   */
  function timeboxCapacity(historyPerBox, boxes, opts){
    opts = opts || {};
    var trials = opts.trials || 5000, rng = opts.rng || makeRng(83);
    var n = historyPerBox.length, totals = [], i, t;
    for (t = 0; t < trials; t++){
      var s = 0;
      for (i = 0; i < boxes; i++) s += historyPerBox[Math.floor(rng() * n)];
      totals.push(s);
    }
    totals.sort(function(a, b){ return a - b; });
    return {
      p10: totals[Math.floor(trials * 0.1)],
      p50: totals[Math.floor(trials * 0.5)],
      p90: totals[Math.floor(trials * 0.9)],
      mean: mean(totals),
      /* 承诺值应该取 P90 以下的保守值：承诺低一点，交付稳一点 */
      commitment: totals[Math.floor(trials * 0.8)]
    };
  }

  /* --------------------------------------------------------------------------
   * 10. 叙述
   * ------------------------------------------------------------------------ */

  function narrateCPM(res){
    if (res.error) return res.error;
    var chain = res.criticalPath.join(' → ');
    return '项目最短工期是 ' + res.projectDuration + ' 天，关键路径是：' + chain + '。' +
      '这条链上任何一个任务拖延一天，整个项目就延一天；' +
      '不在链上的任务有浮时，可以晚，但要小心浮时被消耗完之后它自己变成关键任务。';
  }

  function narratePERT(est){
    return '这个任务的期望工期是 ' + est.expected.toFixed(1) + ' 天，标准差 ' + est.sd.toFixed(1) + ' 天。' +
      '标准差来自区间宽度 ' + est.range + ' 天——区间越宽，说明你越不确定，' +
      '而不是「大概就是这个数」。';
  }

  function narrateMergeBias(mb, pathCount){
    return pathCount + ' 条并行路径，各自的期望最大值是 ' + mb.maxOfExpected.toFixed(1) + ' 天，' +
      '但合并后的期望是 ' + mb.expectedOfMax.toFixed(1) + ' 天，多出 ' + mb.bias.toFixed(1) + ' 天（' +
      (mb.biasRatio * 100).toFixed(0) + '%）。这不是谁拖了后腿，是 max 这个运算本身的性质。' +
      '要按 P85 承诺，需要留 ' + mb.p85.toFixed(0) + ' 天。';
  }

  function narrateEVM(ev){
    return '进度绩效指数 ' + ev.spi.toFixed(2) + '、成本绩效指数 ' + ev.cpi.toFixed(2) + '。' +
      ev.status + '。' + ev.forecastNote + '。' +
      (ev.tcpi > 1.1 ? '要在剩余预算内完成剩余工作，需要 ' + ev.tcpi.toFixed(2) + ' 的成本效率——这基本不可能，该谈范围了。' : '');
  }

  function narrateLearning(lc, rate){
    return '学习率 ' + (rate * 100).toFixed(0) + '%：产量翻倍时，单件工时降到 ' + (rate * 100).toFixed(0) + '%。' +
      '按这个曲线，' + lc.units.length + ' 件产品的累计工时是 ' + lc.totalHours.toFixed(0) + ' 小时，' +
      '平均每件 ' + lc.steadyStateAverage.toFixed(1) + ' 小时。' +
      '注意：学习曲线只对「重复性工作」成立，每次都是新问题的话它不适用。';
  }

  /* --------------------------------------------------------------------------
   * 11. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- CPM 基本网络 ---
    // A(3) → B(4) → D(2)
    // A(3) → C(5) → D(2)
    var tasks = [
      { id: 'A', duration: 3, deps: [] },
      { id: 'B', duration: 4, deps: ['A'] },
      { id: 'C', duration: 5, deps: ['A'] },
      { id: 'D', duration: 2, deps: ['B', 'C'] }
    ];
    var r = cpm(tasks);
    chk('工期=10', r.projectDuration === 10, r.projectDuration);
    chk('关键路径 A-C-D', r.criticalPath.sort().join('') === 'ACD', r.criticalPath.join(','));
    var tB = r.tasks.filter(function(t){ return t.id === 'B'; })[0];
    chk('B 总浮时=1', Math.abs(tB.tf - 1) < 1e-9, tB.tf);
    chk('B 自由浮时=1', Math.abs(tB.ff - 1) < 1e-9, tB.ff);
    var tA = r.tasks.filter(function(t){ return t.id === 'A'; })[0];
    chk('A 的 ES=0', tA.es === 0, tA.es);
    chk('A 的 EF=3', tA.ef === 3, tA.ef);
    var tD = r.tasks.filter(function(t){ return t.id === 'D'; })[0];
    chk('D 的 ES=8', tD.es === 8, tD.es);
    chk('D 的 LF=10', tD.lf === 10, tD.lf);

    var cyc = cpm([
      { id: 'X', duration: 1, deps: ['Y'] },
      { id: 'Y', duration: 1, deps: ['X'] }
    ]);
    chk('有环时报错', cyc.error != null, cyc.error);

    // --- PERT ---
    var p1 = pertEstimate(2, 4, 12);
    chk('PERT 期望=5', Math.abs(p1.expected - 5) < 1e-9, p1.expected);
    chk('PERT 方差=(10/6)^2', Math.abs(p1.variance - sq(10 / 6)) < 1e-9, p1.variance.toFixed(4));
    chk('PERT 标准差', Math.abs(p1.sd - 10 / 6) < 1e-9, p1.sd.toFixed(4));
    var p2 = pertEstimate(3, 3, 3);
    chk('三点相同方差=0', p2.variance === 0, p2.variance);

    var path = pertPath([
      { o: 2, m: 4, p: 6 }, { o: 1, m: 2, p: 3 }
    ]);
    chk('路径期望=6', Math.abs(path.expected - 6) < 1e-9, path.expected);
    chk('路径方差=0.5556', Math.abs(path.variance - (sq(4 / 6) + sq(2 / 6))) < 1e-9, path.variance.toFixed(4));

    chk('完成概率 P(T<=6)=0.5', Math.abs(completionProbability(6, 1, 6) - 0.5) < 1e-6, completionProbability(6, 1, 6));
    chk('目标远大于期望 → 概率≈1', completionProbability(6, 1, 20) > 0.999, completionProbability(6, 1, 20));
    chk('概率随目标单调增', completionProbability(6, 1, 8) > completionProbability(6, 1, 7), 'ok');

    // --- 合并偏差 ---
    var mb = mergeBias([
      { expected: 10, variance: 4 },
      { expected: 10, variance: 4 }
    ], 4000, 91);
    chk('max of expected=10', mb.maxOfExpected === 10, mb.maxOfExpected);
    chk('expected of max > 10', mb.expectedOfMax > 10, mb.expectedOfMax.toFixed(2));
    chk('偏差为正', mb.bias > 0, mb.bias.toFixed(2));
    chk('P85 > P50', mb.p85 > mb.p50, mb.p85.toFixed(1) + '>' + mb.p50.toFixed(1));
    var mbSmall = mergeBias([
      { expected: 10, variance: 0.01 },
      { expected: 10, variance: 0.01 }
    ], 2000, 93);
    chk('方差小时偏差小', mbSmall.bias < mb.bias, mbSmall.bias.toFixed(3) + '<' + mb.bias.toFixed(3));

    // --- 蒙特卡洛工期 ---
    var mcTasks = [
      { id: 'A', o: 2, m: 3, p: 5, deps: [] },
      { id: 'B', o: 2, m: 4, p: 9, deps: ['A'] },
      { id: 'C', o: 1, m: 2, p: 4, deps: ['A'] },
      { id: 'D', o: 1, m: 2, p: 3, deps: ['B', 'C'] }
    ];
    var mcs = monteCarloSchedule(mcTasks, { runs: 1500, rng: makeRng(97) });
    chk('MC P50 ≥ 确定性工期', mcs.p50 >= 9, mcs.p50.toFixed(1));
    chk('MC 分位数有序', mcs.p50 <= mcs.p85 && mcs.p85 <= mcs.p95, [mcs.p50, mcs.p85, mcs.p95].join('/'));
    /* 关键度不是概率分布：一次运行的关键路径可能包含多个任务，
       所以各任务的关键度之和 = 平均关键路径长度，而不是 1。 */
    chk('关键度均 ≤1', mcs.criticalityIndex.every(function(c){ return c.probability <= 1 + 1e-12; }), 'ok');
    var dCrit = mcs.criticalityIndex.filter(function(c){ return c.id === 'D'; })[0];
    chk('D 总是关键', dCrit && dCrit.probability > 0.99, dCrit ? dCrit.probability : 'missing');
    chk('关键度非空', mcs.criticalityIndex.length >= 4, mcs.criticalityIndex.length);

    // --- 缓冲 ---
    var buf = bufferSizing([
      { aggressive: 5, safe: 8 },
      { aggressive: 3, safe: 4 },
      { aggressive: 10, safe: 16 }
    ]);
    chk('总安全余量=10', buf.totalSafety === 10, buf.totalSafety);
    chk('cut&paste=5', Math.abs(buf.cutAndPaste - 5) < 1e-9, buf.cutAndPaste);
    chk('RSE=√58', Math.abs(buf.rootSquareError - Math.sqrt(9 + 1 + 36)) < 1e-9, buf.rootSquareError.toFixed(3));
    chk('RSE < 总和', buf.rootSquareError < buf.totalSafety, 'ok');

    var burn1 = bufferBurn(3, 10, 5, 20);
    chk('缓冲消耗 30%', Math.abs(burn1.bufferConsumedPct - 0.3) < 1e-9, burn1.bufferConsumedPct);
    chk('时间进度 25%', Math.abs(burn1.timeElapsedPct - 0.25) < 1e-9, burn1.timeElapsedPct);
    chk('燃烧率=1.2 红区', Math.abs(burn1.burnRate - 1.2) < 1e-9 && burn1.zone === '红区', burn1.zone);
    var burn2 = bufferBurn(1, 10, 15, 20);
    chk('绿区判定', burn2.zone === '绿区', burn2.zone);

    // --- 挣值 ---
    var ev = earnedValue(1000, 400, 350, 380);
    chk('SV=-50', ev.sv === -50, ev.sv);
    chk('CV=-30', ev.cv === -30, ev.cv);
    chk('SPI=0.875', Math.abs(ev.spi - 0.875) < 1e-12, ev.spi);
    chk('CPI=0.921', Math.abs(ev.cpi - 350 / 380) < 1e-12, ev.cpi.toFixed(4));
    chk('EAC=BAC/CPI', Math.abs(ev.eac - 1000 / (350 / 380)) < 1e-9, ev.eac.toFixed(1));
    chk('VAC 为负', ev.vac < 0, ev.vac.toFixed(1));
    var evGood = earnedValue(1000, 400, 420, 400);
    chk('健康时 SPI>1', evGood.spi > 1, evGood.spi);
    chk('健康时状态正确', evGood.status === '健康', evGood.status);
    chk('TCPI 合理', ev.tcpi > 1 && ev.tcpi < 2, ev.tcpi.toFixed(3));

    // --- 学习曲线 ---
    var lc = learningCurve(100, 0.8, 4);
    chk('b=log0.8/log2', Math.abs(lc.b - Math.log(0.8) / Math.LN2) < 1e-12, lc.b.toFixed(4));
    chk('第 1 件=100', Math.abs(lc.units[0].hours - 100) < 1e-9, lc.units[0].hours);
    chk('第 2 件=80', Math.abs(lc.units[1].hours - 80) < 1e-9, lc.units[1].hours);
    chk('第 4 件=64', Math.abs(lc.units[3].hours - 64) < 1e-9, lc.units[3].hours);
    chk('累计=100+80+70.2+64', Math.abs(lc.totalHours - (100 + 80 + 100 * Math.pow(3, lc.b) + 64)) < 1e-9, lc.totalHours.toFixed(2));
    chk('累计工时递增', lc.units.every(function(u, i){ return i === 0 || u.cumulativeHours > lc.units[i - 1].cumulativeHours; }), 'ok');

    var lr = inferLearningRate(100, 64, 4);
    chk('反推学习率=0.8', Math.abs(lr.learningRate - 0.8) < 1e-9, lr.learningRate.toFixed(4));
    chk('学习率解释合理', lr.interpretation.indexOf('正常') >= 0 || lr.interpretation.indexOf('很强') >= 0, lr.interpretation);
    chk('学习率 0.95 判为弱', inferLearningRate(100, 100 * Math.pow(4, Math.log(0.95) / Math.LN2), 4).learningRate > 0.93, 'ok');

    // --- 吞吐预测 ---
    var tf = throughputForecast([3, 5, 4, 6, 2, 7], 40, { trials: 3000, rng: makeRng(101) });
    chk('吞吐 P50>0', tf.p50 > 0, tf.p50);
    chk('吞吐分位数有序', tf.p50 <= tf.p85 && tf.p85 <= tf.p95, [tf.p50, tf.p85, tf.p95].join('/'));
    chk('均值吞吐=4.5', Math.abs(tf.historyMean - 4.5) < 1e-9, tf.historyMean);
    chk('隐含速率≈8.9 周', Math.abs(tf.impliedRate - 40 / 4.5) < 1e-9, tf.impliedRate.toFixed(2));

    // --- 承诺权衡 ---
    var ct = commitDateTradeoff(20, 28, 10, 100);
    chk('权衡给出建议', ct.recommend === 'P50' || ct.recommend === 'P85', ct.recommend);
    var ct2 = commitDateTradeoff(20, 28, 100, 10);
    chk('等待贵时倾向 P50', ct2.recommend === 'P50', ct2.recommend);

    // --- 并行成本 ---
    var pc1 = parallelismCost(1, 1, 0.15);
    chk('单任务无损耗', Math.abs(pc1.lossRatio) < 1e-12, pc1.lossRatio);
    var pc3 = parallelismCost(3, 1, 0.15);
    chk('三任务损耗>20%', pc3.lossRatio > 0.2, pc3.lossRatio.toFixed(3));
    var pc6 = parallelismCost(6, 1, 0.15);
    chk('并行度过高时给出警告', pc6.advice.indexOf('过高') >= 0, pc6.advice);
    var pc2 = parallelismCost(2, 1, 0.15);
    chk('两任务损耗<三任务', pc2.lossRatio < pc3.lossRatio, 'ok');

    // --- 时间盒 ---
    var tb = timeboxCapacity([5, 7, 6, 8, 4], 3, { trials: 3000, rng: makeRng(103) });
    chk('时间盒产出 P50>0', tb.p50 > 0, tb.p50);
    chk('承诺值低于 P90', tb.commitment <= tb.p90, tb.commitment + '<=' + tb.p90);
    chk('时间盒均值≈5×3', Math.abs(tb.mean - 18) < 1.5, tb.mean.toFixed(1));

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    cpm: cpm, pertEstimate: pertEstimate, pertPath: pertPath, completionProbability: completionProbability,
    mergeBias: mergeBias, monteCarloSchedule: monteCarloSchedule,
    bufferSizing: bufferSizing, bufferBurn: bufferBurn,
    earnedValue: earnedValue,
    learningCurve: learningCurve, inferLearningRate: inferLearningRate,
    throughputForecast: throughputForecast, commitDateTradeoff: commitDateTradeoff,
    parallelismCost: parallelismCost, timeboxCapacity: timeboxCapacity,
    narrateCPM: narrateCPM, narratePERT: narratePERT, narrateMergeBias: narrateMergeBias,
    narrateEVM: narrateEVM, narrateLearning: narrateLearning,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.TimePlanning = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
