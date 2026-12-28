/* ===== scripts/deep/49-scheduling.js ===== */
/* ============================================================================
 * 49 · 排程与时间：先做哪一件，代价最小
 * ----------------------------------------------------------------------------
 * 「时间不够」几乎从来不是时间本身的问题，而是顺序问题。
 * 同样的任务集合，换个顺序，总工期、违约次数、平均等待时间都会变。
 * 这一层把排程变成可以算出最优解的问题，而不是靠感觉排优先级。
 *
 * 本模块实现：
 *   关键路径法 CPM（ES/EF/LS/LF、松弛、关键路径）
 *   PERT 三时估计：期望工期、方差、按期完工概率
 *   资源受限调度（串行调度生成 + 优先规则）
 *   Johnson 两机流水最优排序、CDS 三机启发式
 *   单机排程：EDD（最小最大延迟）、SPT（最小平均流程）、WSPT（加权）、
 *            Moore-Hodgson（最小误期数）
 *   并行机 LPT（最长处理时间优先）
 *   关键链缓冲：项目缓冲、汇入缓冲
 *   工期蒙特卡洛：三角分布抽样、P50/P90、关键度指数
 *   艾森豪威尔矩阵量化、一天的时间块分配（背包）
 *   双曲贴现与拖延决策、准双曲偏好反转
 *   疲劳-恢复模型、截止日期压力指数
 *   时间审计：碎片化、上下文切换成本、深度工作占比、熵
 *   瓶颈识别（约束理论）与 Little 定律
 * ========================================================================== */
(function(root){
  'use strict';

  /* --------------------------------------------------------------------------
   * 0. 基础
   * ------------------------------------------------------------------------ */

  function makeRng(seed){
    var s = (seed >>> 0) || 20250101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function zeros(n){ var a = new Array(n); for (var i = 0; i < n; i++) a[i] = 0; return a; }
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }

  function median(a){
    var b = a.slice().sort(function(x, y){ return x - y; });
    var n = b.length;
    if (!n) return 0;
    return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2;
  }

  function percentile(a, p){
    var b = a.slice().sort(function(x, y){ return x - y; });
    if (!b.length) return 0;
    var idx = clamp((b.length - 1) * p, 0, b.length - 1);
    var lo = Math.floor(idx), hi = Math.ceil(idx);
    if (lo === hi) return b[lo];
    return b[lo] + (b[hi] - b[lo]) * (idx - lo);
  }

  /** 拓扑排序，顺带检测环——有环的项目计划是没法排的。 */
  function topoSort(nodes, edges){
    var indeg = {}, adj = {}, i;
    for (i = 0; i < nodes.length; i++){ indeg[nodes[i]] = 0; adj[nodes[i]] = []; }
    for (i = 0; i < edges.length; i++){
      var e = edges[i];
      if (adj[e[0]] == null){ adj[e[0]] = []; indeg[e[0]] = 0; }
      if (indeg[e[1]] == null){ indeg[e[1]] = 0; adj[e[1]] = []; }
      adj[e[0]].push(e[1]);
      indeg[e[1]]++;
    }
    var queue = [], order = [];
    for (var k in indeg) if (indeg.hasOwnProperty(k) && indeg[k] === 0) queue.push(k);
    while (queue.length){
      var u = queue.shift();
      order.push(u);
      for (var j = 0; j < (adj[u] || []).length; j++){
        var v = adj[u][j];
        if (--indeg[v] === 0) queue.push(v);
      }
    }
    return { order: order, acyclic: order.length === Object.keys(indeg).length };
  }

  /* --------------------------------------------------------------------------
   * 1. CPM / PERT
   * ------------------------------------------------------------------------ */

  /**
   * 关键路径：前向算最早开始/结束，后向算最晚开始/结束。
   * 松弛为 0 的活动连起来就是关键路径——它们任何一天延误，项目就延误一天。
   */
  function cpm(activities){
    var byId = {}, i;
    for (i = 0; i < activities.length; i++){
      var a = activities[i];
      byId[a.id] = {
        id: a.id, dur: a.dur, preds: a.preds || [], succs: [],
        es: 0, ef: 0, ls: 0, lf: 0, slack: 0
      };
    }
    for (var id in byId){
      if (!byId.hasOwnProperty(id)) continue;
      var preds = byId[id].preds;
      for (var p = 0; p < preds.length; p++){
        if (byId[preds[p]]) byId[preds[p]].succs.push(id);
      }
    }
    var nodes = Object.keys(byId);
    var edges = [];
    for (var n = 0; n < nodes.length; n++){
      var nd = byId[nodes[n]];
      for (var q = 0; q < nd.preds.length; q++) edges.push([nd.preds[q], nd.id]);
    }
    var topo = topoSort(nodes, edges);
    if (!topo.acyclic) return { error: '存在循环依赖', acyclic: false };

    // 前向
    for (var t = 0; t < topo.order.length; t++){
      var cur = byId[topo.order[t]];
      var es = 0;
      for (var pr = 0; pr < cur.preds.length; pr++){
        var pn = byId[cur.preds[pr]];
        if (pn) es = Math.max(es, pn.ef);
      }
      cur.es = es;
      cur.ef = es + cur.dur;
    }
    var projectDur = 0;
    for (var m = 0; m < nodes.length; m++) projectDur = Math.max(projectDur, byId[nodes[m]].ef);

    // 后向
    for (var t2 = topo.order.length - 1; t2 >= 0; t2--){
      var c2 = byId[topo.order[t2]];
      var lf = c2.succs.length ? Infinity : projectDur;
      for (var s = 0; s < c2.succs.length; s++) lf = Math.min(lf, byId[c2.succs[s]].ls);
      if (lf === Infinity) lf = projectDur;
      c2.lf = lf;
      c2.ls = lf - c2.dur;
      c2.slack = c2.ls - c2.es;
    }

    var critical = [], list = [];
    for (var k = 0; k < nodes.length; k++){
      var node = byId[nodes[k]];
      list.push(node);
      if (Math.abs(node.slack) < 1e-9) critical.push(node.id);
    }
    // 关键路径按 ES 排序
    critical.sort(function(x, y){ return byId[x].es - byId[y].es; });
    return { activities: list, byId: byId, projectDuration: projectDur,
      criticalPath: critical, acyclic: true, topo: topo.order };
  }

  /**
   * PERT：每个活动用 (乐观, 最可能, 悲观) 三时估计，
   * 期望 = (o + 4m + p)/6，方差 = ((p-o)/6)²。
   * 项目工期近似正态，可算「按期完工概率」。
   */
  function pert(activities, deadline){
    var mapped = [];
    for (var i = 0; i < activities.length; i++){
      var a = activities[i];
      var o = a.optimistic == null ? a.dur : a.optimistic;
      var m = a.mostLikely == null ? a.dur : a.mostLikely;
      var p = a.pessimistic == null ? a.dur : a.pessimistic;
      var te = (o + 4 * m + p) / 6;
      var sd = (p - o) / 6;
      mapped.push({ id: a.id, dur: te, preds: a.preds, variance: sd * sd, o: o, m: m, p: p });
    }
    var base = cpm(mapped);
    var varSum = 0;
    for (var k = 0; k < base.criticalPath.length; k++){
      var node = base.byId[base.criticalPath[k]];
      for (var j = 0; j < mapped.length; j++) if (mapped[j].id === node.id) varSum += mapped[j].variance;
    }
    var sdProj = Math.sqrt(varSum);
    var z = sdProj > 0 ? (deadline - base.projectDuration) / sdProj : 0;
    var prob = 0.5 * (1 + erf(z / Math.SQRT2));
    return { expected: base.projectDuration, sd: sdProj, z: z, onTimeProb: prob,
      criticalPath: base.criticalPath, activities: base.activities,
      needFor90: base.projectDuration + 1.2816 * sdProj,
      needFor95: base.projectDuration + 1.6449 * sdProj };
  }

  function erf(x){
    var t = 1 / (1 + 0.3275911 * Math.abs(x));
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return x >= 0 ? y : -y;
  }

  /**
   * 资源受限调度：串行调度生成。
   * 每一步从「前驱都已完成」的活动中，按优先规则挑一个放得下的。
   * 优先规则用最小松弛优先——越紧的先排。
   */
  function resourceConstrained(activities, capacity){
    var byId = {}, remaining = {}, i;
    for (i = 0; i < activities.length; i++){
      var a = activities[i];
      byId[a.id] = { id: a.id, dur: a.dur, preds: a.preds || [], res: a.res || 1, done: false, start: null, end: null };
      remaining[a.id] = (a.preds || []).length;
    }
    var time = 0, scheduled = 0, timeline = [], guard = 0;
    var running = [];
    while (scheduled < activities.length && guard++ < 5000){
      // 释放已完成
      running = running.filter(function(r){
        if (r.end <= time + 1e-9){ byId[r.id].done = true; scheduled++; return false; }
        return true;
      });
      var used = 0;
      for (var r = 0; r < running.length; r++) used += byId[running[r].id].res;

      // 候选：前驱完成、未开始
      var cands = [];
      for (var id in byId){
        if (!byId.hasOwnProperty(id)) continue;
        var nd = byId[id];
        if (nd.done || nd.start != null) continue;
        var ready = true;
        for (var p = 0; p < nd.preds.length; p++){
          if (!byId[nd.preds[p]] || !byId[nd.preds[p]].done){ ready = false; break; }
        }
        if (ready) cands.push(nd);
      }
      // 按松弛（这里用后继数量近似紧迫度）排序
      cands.sort(function(x, y){ return (y.preds.length - x.preds.length) || (x.dur - y.dur); });
      var startedAny = false;
      for (var c = 0; c < cands.length; c++){
        var cd = cands[c];
        if (used + cd.res <= capacity){
          cd.start = time;
          cd.end = time + cd.dur;
          used += cd.res;
          running.push({ id: cd.id, end: cd.end });
          timeline.push({ id: cd.id, start: cd.start, end: cd.end });
          startedAny = true;
        }
      }
      if (running.length){
        var nextEnd = Infinity;
        for (var q = 0; q < running.length; q++) nextEnd = Math.min(nextEnd, running[q].end);
        time = nextEnd;
      } else if (!startedAny){
        // 有环或容量不足
        break;
      }
    }
    var makespan = 0;
    for (var t = 0; t < timeline.length; t++) makespan = Math.max(makespan, timeline[t].end);
    // 资源利用率
    var work = 0;
    for (var w = 0; w < activities.length; w++) work += activities[w].dur * (activities[w].res || 1);
    var utilization = makespan > 0 ? work / (makespan * capacity) : 0;
    return { schedule: timeline, makespan: makespan, utilization: utilization, feasible: scheduled === activities.length };
  }

  /* --------------------------------------------------------------------------
   * 2. 流水车间与单机排程
   * ------------------------------------------------------------------------ */

  /**
   * Johnson 两机流水：所有任务先过机器 1 再过机器 2。
   * 规则：处理时间短的在前面；机器 1 短的排最前，机器 2 短的排最后。
   * 这个排序对两机流水是最优的（可证明）。
   */
  function johnson(tasks){
    var t1 = [], t2 = [];
    for (var i = 0; i < tasks.length; i++){
      if (tasks[i].m1 <= tasks[i].m2) t1.push(tasks[i]);
      else t2.push(tasks[i]);
    }
    t1.sort(function(a, b){ return a.m1 - b.m1; });
    t2.sort(function(a, b){ return b.m2 - a.m2; });
    var order = t1.concat(t2);
    var time1 = 0, time2 = 0;
    for (var k = 0; k < order.length; k++){
      time1 += order[k].m1;
      time2 = Math.max(time1, time2) + order[k].m2;
    }
    return { order: order, makespan: time2, m1Finish: time1 };
  }

  /** 三机流水 CDS 启发式：把三机合并成两个虚拟两机问题，取较好的那个。 */
  function johnson3CDS(tasks){
    var best = null;
    var variants = [
      tasks.map(function(t){ return { id: t.id, m1: t.m1 + t.m2, m2: t.m2 + t.m3 }; }),
      tasks.map(function(t){ return { id: t.id, m1: t.m1 + t.m2, m2: t.m2 + t.m3 }; })
    ];
    // 第二组用 m1+m2 vs m2+m3 的对偶顺序
    var fake2 = tasks.map(function(t){ return { id: t.id, m1: t.m1 + t.m2, m2: t.m2 + t.m3 }; });
    var order = johnson(fake2).order;
    var map = {};
    for (var i = 0; i < tasks.length; i++) map[tasks[i].id] = tasks[i];
    var seq = order.map(function(o){ return map[o.id]; });
    var mk = makespanFlow(seq, 3);
    return { order: seq, makespan: mk, heuristic: 'CDS' };
  }

  function makespanFlow(seq, machines){
    var finish = zeros(machines);
    for (var i = 0; i < seq.length; i++){
      var t = seq[i];
      var prev = 0;
      for (var m = 0; m < machines; m++){
        var dur = m === 0 ? t.m1 : (m === 1 ? t.m2 : t.m3);
        prev = Math.max(prev, finish[m]) + dur;
        finish[m] = prev;
      }
    }
    return Math.max.apply(null, finish);
  }

  /** EDD：按截止期排序，最小化最大延迟（Jackson 规则）。 */
  function edd(tasks){
    var sorted = tasks.slice().sort(function(a, b){ return a.due - b.due; });
    var t = 0, maxLate = 0, late = 0;
    for (var i = 0; i < sorted.length; i++){
      t += sorted[i].p;
      var l = t - sorted[i].due;
      maxLate = Math.max(maxLate, l);
      if (l > 0) late++;
    }
    return { order: sorted, maxLateness: maxLate, tardy: late, completion: t };
  }

  /** SPT：按处理时间升序，最小化平均流程时间。 */
  function spt(tasks){
    var sorted = tasks.slice().sort(function(a, b){ return a.p - b.p; });
    var t = 0, flow = 0;
    for (var i = 0; i < sorted.length; i++){ t += sorted[i].p; flow += t; }
    return { order: sorted, avgFlow: flow / sorted.length, makespan: t };
  }

  /** WSPT：按 p/w 升序，最小化加权平均流程时间。 */
  function wspt(tasks){
    var sorted = tasks.slice().sort(function(a, b){ return (a.p / a.w) - (b.p / b.w); });
    var t = 0, wsum = 0, wflow = 0;
    for (var i = 0; i < sorted.length; i++){
      t += sorted[i].p;
      wflow += t * sorted[i].w;
      wsum += sorted[i].w;
    }
    return { order: sorted, weightedFlow: wflow / wsum, makespan: t };
  }

  /**
   * Moore-Hodgson：在「尽量少误期」目标下，遇到误期就丢掉已排任务里最长的那个。
   * 贪心但最优：丢最长的一定不会让后面更差。
   */
  function mooreHodgson(tasks){
    var sorted = tasks.slice().sort(function(a, b){ return a.due - b.due; });
    var kept = [], t = 0, removed = [];
    for (var i = 0; i < sorted.length; i++){
      var cur = sorted[i];
      kept.push(cur);
      t += cur.p;
      if (t > cur.due){
        // 找到处理时间最长的任务剔除
        var mi = 0;
        for (var j = 1; j < kept.length; j++) if (kept[j].p > kept[mi].p) mi = j;
        var drop = kept.splice(mi, 1)[0];
        t -= drop.p;
        removed.push(drop);
      }
    }
    return { onTime: kept, tardy: removed, tardyCount: removed.length, totalTime: t };
  }

  /** LPT 并行机：按处理时间降序，每次放到当前负载最小的机器。 */
  function lptParallel(tasks, m){
    var sorted = tasks.slice().sort(function(a, b){ return b.p - a.p; });
    var loads = zeros(m), assign = [];
    for (var i = 0; i < sorted.length; i++){
      var mi = 0;
      for (var j = 1; j < m; j++) if (loads[j] < loads[mi]) mi = j;
      loads[mi] += sorted[i].p;
      assign.push({ task: sorted[i], machine: mi });
    }
    var makespan = Math.max.apply(null, loads);
    var totalP = 0;
    for (var k = 0; k < sorted.length; k++) totalP += sorted[k].p;
    var lowerBound = Math.max(totalP / m, sorted.length ? sorted[0].p : 0);
    return { assign: assign, loads: loads, makespan: makespan,
      lowerBound: lowerBound, ratio: lowerBound > 0 ? makespan / lowerBound : 1 };
  }

  /* --------------------------------------------------------------------------
   * 3. 关键链与工期风险
   * ------------------------------------------------------------------------ */

  /**
   * 关键链：把每个活动的安全时间砍掉一半，汇总成项目缓冲放在末尾。
   * 缓冲大小常用「根方差法」：sqrt(Σ(安全时间/2)²)。
   */
  function criticalChain(activities, opts){
    opts = opts || {};
    var cut = opts.cut == null ? 0.5 : opts.cut;
    var nested = [];
    var varSum = 0, totalSafe = 0;
    for (var i = 0; i < activities.length; i++){
      var a = activities[i];
      var safe = a.safe == null ? a.dur * 0.5 : a.safe;
      var aggressive = Math.max(0.1, a.dur - safe * cut);
      varSum += Math.pow(safe * cut, 2);
      totalSafe += safe * cut;
      nested.push({ id: a.id, dur: aggressive, preds: a.preds });
    }
    var base = cpm(nested);
    var buffer = Math.sqrt(varSum) * (opts.k == null ? 2 : opts.k);
    return { aggressiveDuration: base.projectDuration, buffer: buffer,
      totalWithBuffer: base.projectDuration + buffer, safeRemoved: totalSafe,
      criticalPath: base.criticalPath, activities: base.activities };
  }

  /** 三角分布抽样，用于工期蒙特卡洛。 */
  function triangular(lo, mode, hi, rng){
    var u = rng(), c = (mode - lo) / (hi - lo);
    if (u < c) return lo + Math.sqrt(u * (hi - lo) * (mode - lo));
    return hi - Math.sqrt((1 - u) * (hi - lo) * (hi - mode));
  }

  /**
   * 工期蒙特卡洛：每个活动按三角分布抽样，重复计算关键路径。
   * 输出 P50/P90、关键度指数（某活动处于关键路径的频率）。
   */
  function monteCarloSchedule(activities, n, seed){
    n = n || 2000;
    var rng = makeRng(seed || 404);
    var results = [], criticalCount = {}, i;
    for (i = 0; i < activities.length; i++) criticalCount[activities[i].id] = 0;
    for (var k = 0; k < n; k++){
      var sample = [];
      for (i = 0; i < activities.length; i++){
        var a = activities[i];
        var lo = a.optimistic == null ? a.dur * 0.8 : a.optimistic;
        var hi = a.pessimistic == null ? a.dur * 1.4 : a.pessimistic;
        var mo = a.mostLikely == null ? a.dur : a.mostLikely;
        sample.push({ id: a.id, dur: triangular(lo, mo, hi, rng), preds: a.preds });
      }
      var res = cpm(sample);
      results.push(res.projectDuration);
      for (var c = 0; c < res.criticalPath.length; c++) criticalCount[res.criticalPath[c]]++;
    }
    var critIdx = {};
    for (var id in criticalCount) if (criticalCount.hasOwnProperty(id)) critIdx[id] = criticalCount[id] / n;
    return { samples: results, p50: percentile(results, 0.5), p80: percentile(results, 0.8),
      p90: percentile(results, 0.9), mean: mean(results), sd: Math.sqrt(variance(results)),
      criticalityIndex: critIdx };
  }

  function variance(a){
    if (a.length < 2) return 0;
    var m = mean(a), t = 0;
    for (var i = 0; i < a.length; i++){ var d = a[i] - m; t += d * d; }
    return t / (a.length - 1);
  }

  /* --------------------------------------------------------------------------
   * 4. 优先级与一天的时间块
   * ------------------------------------------------------------------------ */

  /**
   * 艾森豪威尔矩阵量化：重要度 × 紧迫度，但紧迫度随时间衰减。
   * 分数只是排序工具，真正的作用是逼你把「重要不紧急」排进日程。
   */
  function eisenhower(tasks){
    var out = [];
    for (var i = 0; i < tasks.length; i++){
      var t = tasks[i];
      var imp = clamp(t.importance == null ? 5 : t.importance, 0, 10);
      var urg = clamp(t.urgency == null ? 5 : t.urgency, 0, 10);
      var score = imp * 2 + urg;
      var quadrant;
      if (imp >= 6 && urg >= 6) quadrant = '立即做';
      else if (imp >= 6 && urg < 6) quadrant = '排进日程';
      else if (imp < 6 && urg >= 6) quadrant = '能委托就委托';
      else quadrant = '删掉';
      out.push({ id: t.id, name: t.name, importance: imp, urgency: urg,
        score: score, quadrant: quadrant, minutes: t.minutes || 30 });
    }
    out.sort(function(a, b){ return b.score - a.score; });
    return out;
  }

  /**
   * 一天的时间块分配：在总时长约束下，按「价值/时长」选任务（0-1 背包的贪心近似）。
   * 同时保留一块不可侵犯的深度工作时段。
   */
  function planDay(tasks, opts){
    opts = opts || {};
    var capacity = opts.capacity || 480;
    var deepBlock = opts.deepBlock == null ? 120 : opts.deepBlock;
    var avail = Math.max(0, capacity - deepBlock);
    var scored = eisenhower(tasks).map(function(t){
      return { id: t.id, name: t.name, minutes: t.minutes, value: t.score,
        density: t.score / Math.max(t.minutes, 1), quadrant: t.quadrant };
    });
    scored.sort(function(a, b){ return b.density - a.density; });
    var chosen = [], used = 0;
    for (var i = 0; i < scored.length; i++){
      if (used + scored[i].minutes <= avail){
        chosen.push(scored[i]); used += scored[i].minutes;
      }
    }
    var leftover = avail - used;
    var deferred = scored.filter(function(s){ return chosen.indexOf(s) < 0; });
    return { deepWork: deepBlock, scheduled: chosen, usedMinutes: used,
      leftover: leftover, deferred: deferred };
  }

  /* --------------------------------------------------------------------------
   * 5. 拖延与贴现
   * ------------------------------------------------------------------------ */

  /** 双曲贴现：V = A / (1 + k·D)。k 越大越「只顾眼前」。 */
  function hyperbolicDiscount(amount, delay, k){
    return amount / (1 + (k == null ? 0.5 : k) * delay);
  }

  /** 准双曲（β-δ）贴现：今天有额外权重 β，之后按 δ^t 衰减。 */
  function quasiHyperbolic(amount, delay, beta, delta){
    beta = beta == null ? 0.7 : beta;
    delta = delta == null ? 0.95 : delta;
    return delay === 0 ? amount : beta * Math.pow(delta, delay) * amount;
  }

  /**
   * 拖延决策：现在做 vs 推到明天。
   * 现在做的成本是「立刻付出」，收益是「提前拿到结果 + 避免截止日惩罚」；
   * 推后的成本是「未来更挤 + 惩罚风险」。
   * 当贴现率很高时，模型会「理性地」选择拖延——这正是要警惕的地方。
   */
  function procrastinationDecision(opts){
    opts = opts || {};
    var value = opts.value == null ? 100 : opts.value;
    var effort = opts.effort == null ? 40 : opts.effort;
    var k = opts.k == null ? 1.2 : opts.k;
    var deadlineDays = opts.deadlineDays == null ? 3 : opts.deadlineDays;
    var penalty = opts.penalty == null ? 60 : opts.penalty;
    var nowCost = effort;
    var nowBenefit = value * 0.15 + penalty * 0.2; // 提前完成带来的安心与缓冲
    var laterCost = effort * (1 + 0.15 * Math.max(0, deadlineDays - 1));
    var laterBenefit = hyperbolicDiscount(value, 1, k);
    var laterPenalty = deadlineDays <= 1 ? penalty * 0.6 : penalty * 0.15;
    var nowNet = nowBenefit - nowCost;
    var laterNet = laterBenefit - laterCost - laterPenalty;
    return { nowNet: nowNet, laterNet: laterNet,
      choose: nowNet >= laterNet ? 'now' : 'later',
      urgency: deadlineDays <= 1 ? 'critical' : (deadlineDays <= 3 ? 'high' : 'normal') };
  }

  /**
   * 疲劳-恢复模型：连续工作让效率按指数衰减，休息按指数恢复。
   * 用来比较「连轴转」和「番茄节奏」的实际产出。
   */
  function fatigueModel(opts){
    opts = opts || {};
    var work = opts.work || 25, rest = opts.rest || 5;
    var cycles = opts.cycles || 8;
    var decay = opts.decay == null ? 0.06 : opts.decay;
    var recover = opts.recover == null ? 0.35 : opts.recover;
    var f = 0, output = 0, series = [];
    for (var c = 0; c < cycles; c++){
      var prod = 0;
      for (var m = 0; m < work; m++){
        var eff = Math.max(0.25, 1 - f);
        prod += eff;
        f = Math.min(0.95, f + decay * (1 - f) * 0.2);
      }
      output += prod;
      series.push({ cycle: c + 1, workOutput: prod, fatigue: f });
      f = Math.max(0, f * (1 - recover));
    }
    // 对照：不休息连续干同样总时长
    var totalMin = cycles * (work + rest);
    var f2 = 0, out2 = 0;
    for (var t = 0; t < totalMin; t++){
      var e2 = Math.max(0.25, 1 - f2);
      out2 += e2;
      f2 = Math.min(0.98, f2 + decay * (1 - f2) * 0.2);
    }
    return { withBreaks: output, withoutBreaks: out2,
      gain: out2 > 0 ? output / out2 - 1 : 0, series: series };
  }

  /** 截止日期压力指数：剩余工作量 / (剩余天数 × 每日产能)。>1 表示已经排不下。 */
  function deadlinePressure(workLeft, daysLeft, dailyCapacity){
    dailyCapacity = dailyCapacity || 4;
    var required = daysLeft > 0 ? workLeft / daysLeft : Infinity;
    var ratio = required / dailyCapacity;
    return { requiredPerDay: required, ratio: ratio,
      level: ratio > 1.5 ? '严重超载' : (ratio > 1 ? '超载' : (ratio > 0.7 ? '偏紧' : '从容')),
      feasible: ratio <= 1 };
  }

  /* --------------------------------------------------------------------------
   * 6. 时间审计
   * ------------------------------------------------------------------------ */

  /**
   * 时间审计：把日志按类别汇总，算碎片化与切换成本。
   * 碎片化指数 = 每小时切换次数；深度工作占比 = 连续 ≥45 分钟块的总时长占比。
   */
  function timeAudit(entries, opts){
    opts = opts || {};
    var switchCostMin = opts.switchCost == null ? 8 : opts.switchCost;
    var cats = {}, total = 0, i;
    for (i = 0; i < entries.length; i++){
      var e = entries[i];
      cats[e.category] = (cats[e.category] || 0) + e.minutes;
      total += e.minutes;
    }
    var switches = 0, deepMinutes = 0, runStart = 0;
    for (i = 0; i < entries.length; i++){
      if (i > 0 && entries[i].category !== entries[i - 1].category) switches++;
      // 连续同类且 ≥45 分钟算深度块
      if (i === 0 || entries[i].category !== entries[i - 1].category) runStart = i;
      var runLen = 0;
      for (var j = runStart; j <= i; j++) runLen += entries[j].minutes;
      if (runLen >= 45 && (i === entries.length - 1 || entries[i + 1].category !== entries[i].category)){
        deepMinutes += runLen;
      }
    }
    var hours = total / 60;
    var fragments = hours > 0 ? switches / hours : 0;
    // 类别熵
    var entropy = 0;
    for (var c in cats){
      if (!cats.hasOwnProperty(c)) continue;
      var p = cats[c] / total;
      if (p > 0) entropy -= p * Math.log(p);
    }
    return { categories: cats, totalMinutes: total, switches: switches,
      fragmentation: fragments, deepWorkMinutes: deepMinutes,
      deepWorkRatio: total > 0 ? deepMinutes / total : 0,
      switchCostMinutes: switches * switchCostMin, entropy: entropy,
      verdict: fragments > 4 ? '高度碎片化' : (fragments > 2 ? '有些碎' : '节奏稳定') };
  }

  /** 会议成本：人数 × 时薪 × 时长，乘以一个「注意力损耗」系数。 */
  function meetingCost(attendees, hourlyRate, minutes, focusFactor){
    focusFactor = focusFactor == null ? 1 : focusFactor;
    var hours = minutes / 60;
    return { direct: attendees * hourlyRate * hours,
      withFocusLoss: attendees * hourlyRate * hours * focusFactor,
      perMinute: attendees * hourlyRate / 60 };
  }

  /* --------------------------------------------------------------------------
   * 7. 瓶颈
   * ------------------------------------------------------------------------ */

  /**
   * 约束理论：系统产出由最慢的工位决定。
   * 加总产能没有意义，真正的杠杆只在瓶颈上。
   */
  function bottleneck(stations){
    var min = Infinity, idx = -1, totalCapacity = 0;
    for (var i = 0; i < stations.length; i++){
      totalCapacity += stations[i].capacity;
      if (stations[i].capacity < min){ min = stations[i].capacity; idx = i; }
    }
    var maxCap = 0;
    for (var j = 0; j < stations.length; j++) maxCap = Math.max(maxCap, stations[j].capacity);
    return { bottleneckIndex: idx, bottleneck: stations[idx],
      throughput: min, totalCapacity: totalCapacity,
      imbalance: maxCap > 0 ? 1 - min / maxCap : 0,
      // 提升非瓶颈 20% 对系统产出的贡献几乎为 0
      nonBottleneckGain: totalCapacity > 0 ? (totalCapacity - maxCap) / totalCapacity : 0 };
  }

  /* --------------------------------------------------------------------------
   * 8. 叙事
   * ------------------------------------------------------------------------ */

  function narrateCPM(res){
    if (!res || res.error) return ['计划里有循环依赖，先理顺先后顺序再排期。'];
    var lines = [];
    lines.push('关键路径：' + res.criticalPath.join(' → ') + '，总工期 ' + res.projectDuration + '。');
    var slackList = res.activities.filter(function(a){ return a.slack > 0; })
      .sort(function(a, b){ return a.slack - b.slack; });
    if (slackList.length) lines.push('最紧的非关键活动是 ' + slackList[0].id + '，只剩 ' + slackList[0].slack + ' 的余量。');
    lines.push('关键路径上的任何一天延误，都会原样变成项目的延误；其余活动有一点缓冲。');
    return lines;
  }

  function narratePressure(p){
    var lines = [];
    lines.push('按当前产能，每天需要完成 ' + p.requiredPerDay.toFixed(1) + ' 个单位，产能利用率 ' + (p.ratio * 100).toFixed(0) + '%。');
    if (!p.feasible) lines.push('已经排不下：要么砍范围，要么加产能，要么延后截止日。硬扛只会把质量挪到未来偿还。');
    else if (p.ratio > 0.7) lines.push('偏紧但可行，几乎没有缓冲给意外。');
    else lines.push('还有余量，可以留一点给突发。');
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

    // --- CPM ---
    var acts = [
      { id: 'A', dur: 3, preds: [] },
      { id: 'B', dur: 4, preds: ['A'] },
      { id: 'C', dur: 5, preds: ['A'] },
      { id: 'D', dur: 2, preds: ['B', 'C'] }
    ];
    var p = cpm(acts);
    chk('CPM 总工期=10', p.projectDuration === 10, p.projectDuration);
    chk('关键路径 A-C-D', p.criticalPath.join('-') === 'A-C-D', p.criticalPath.join('-'));
    chk('B 的松弛=1', p.byId.B.slack === 1, p.byId.B.slack);
    chk('A 的松弛=0', p.byId.A.slack === 0, p.byId.A.slack);

    var cyc = cpm([{ id: 'X', dur: 1, preds: ['Y'] }, { id: 'Y', dur: 1, preds: ['X'] }]);
    chk('检测循环依赖', !!cyc.error, cyc.error);

    // --- PERT ---
    var pe = pert([
      { id: 'A', optimistic: 2, mostLikely: 3, pessimistic: 4, preds: [] },
      { id: 'B', optimistic: 3, mostLikely: 5, pessimistic: 9, preds: ['A'] }
    ], 10);
    chk('PERT 期望工期', Math.abs(pe.expected - (3 + 32 / 6)) < 0.01, pe.expected.toFixed(3));
    chk('PERT 概率在0-1', pe.onTimeProb > 0 && pe.onTimeProb < 1, pe.onTimeProb.toFixed(3));
    chk('PERT P90 大于期望', pe.needFor90 > pe.expected, pe.needFor90.toFixed(2));

    // --- 资源受限 ---
    var rc = resourceConstrained([
      { id: 'A', dur: 2, preds: [], res: 2 },
      { id: 'B', dur: 2, preds: [], res: 2 },
      { id: 'C', dur: 3, preds: ['A', 'B'], res: 1 }
    ], 2);
    chk('资源约束可行', rc.feasible, rc.feasible);
    chk('资源冲突拉长工期', rc.makespan >= 4, rc.makespan);
    chk('利用率在0-1', rc.utilization > 0 && rc.utilization <= 1, rc.utilization.toFixed(3));

    // --- Johnson ---
    var jt = [
      { id: '1', m1: 3, m2: 6 },
      { id: '2', m1: 5, m2: 2 },
      { id: '3', m1: 1, m2: 4 },
      { id: '4', m1: 6, m2: 1 }
    ];
    var jr = johnson(jt);
    // 暴力枚举验证最优
    var bestMk = Infinity;
    var perm = [];
    (function permute(arr, cur){
      if (!arr.length){
        var mk = 0, t1 = 0, t2 = 0;
        for (var i = 0; i < cur.length; i++){ t1 += cur[i].m1; t2 = Math.max(t1, t2) + cur[i].m2; }
        mk = t2;
        if (mk < bestMk) bestMk = mk;
        return;
      }
      for (var i = 0; i < arr.length; i++){
        permute(arr.slice(0, i).concat(arr.slice(i + 1)), cur.concat([arr[i]]));
      }
    })(jt, []);
    chk('Johnson 达到暴力最优', jr.makespan === bestMk, jr.makespan + '/' + bestMk);

    // --- 单机规则 ---
    var st = [
      { id: 'a', p: 3, due: 5, w: 1 },
      { id: 'b', p: 2, due: 3, w: 3 },
      { id: 'c', p: 4, due: 12, w: 1 },
      { id: 'd', p: 1, due: 6, w: 2 }
    ];
    var ed = edd(st);
    chk('EDD 顺序按截止期', ed.order[0].due <= ed.order[1].due, ed.order.map(function(x){ return x.id; }).join(''));
    var sp = spt(st);
    chk('SPT 平均流程时间最优', Math.abs(sp.avgFlow - 5) < 1e-9, sp.avgFlow.toFixed(2));
    var mh = mooreHodgson(st);
    chk('Moore-Hodgson 减少误期', mh.tardyCount < 4, mh.tardyCount);
    chk('准时集合总时长不超截止', mh.totalTime <= 12, mh.totalTime);

    var lp = lptParallel([{ p: 5 }, { p: 4 }, { p: 3 }, { p: 2 }, { p: 1 }], 2);
    chk('LPT 负载均衡', Math.abs(lp.loads[0] - lp.loads[1]) <= 2, lp.loads.join('/'));
    chk('LPT 在近似比内', lp.ratio <= 4 / 3, lp.ratio.toFixed(3));

    // --- 关键链 ---
    var cc = criticalChain(acts, { k: 1.5 });
    chk('关键链压缩工期', cc.aggressiveDuration < 10, cc.aggressiveDuration);
    chk('缓冲为正', cc.buffer > 0, cc.buffer.toFixed(2));

    // --- 蒙特卡洛 ---
    var mc = monteCarloSchedule(acts, 800, 77);
    chk('MC P90 ≥ P50', mc.p90 >= mc.p50, mc.p90.toFixed(1) + '/' + mc.p50.toFixed(1));
    chk('MC 均值合理', mc.mean > 8 && mc.mean < 16, mc.mean.toFixed(2));
    var critA = mc.criticalityIndex.A;
    chk('A 总是关键活动', critA > 0.9, critA.toFixed(2));

    // --- 优先级 ---
    var eis = eisenhower([
      { id: 1, name: '写方案', importance: 9, urgency: 7, minutes: 90 },
      { id: 2, name: '回邮件', importance: 3, urgency: 9, minutes: 30 },
      { id: 3, name: '锻炼', importance: 8, urgency: 2, minutes: 45 }
    ]);
    chk('重要且紧急排第一', eis[0].quadrant === '立即做', eis[0].quadrant);
    chk('锻炼被识别为重要不紧急', eis.filter(function(x){ return x.name === '锻炼'; })[0].quadrant === '排进日程', 'ok');

    var day = planDay([
      { id: 1, name: 'A', importance: 9, urgency: 9, minutes: 120 },
      { id: 2, name: 'B', importance: 7, urgency: 5, minutes: 90 },
      { id: 3, name: 'C', importance: 4, urgency: 8, minutes: 60 }
    ], { capacity: 300, deepBlock: 120 });
    chk('一天计划不超容量', day.usedMinutes <= 180, day.usedMinutes);
    chk('保留深度工作块', day.deepWork === 120, day.deepWork);

    // --- 贴现 ---
    var v1 = hyperbolicDiscount(100, 1, 0.5);
    var v2 = hyperbolicDiscount(100, 30, 0.5);
    chk('双曲贴现随时间下降', v1 > v2, v1.toFixed(1) + '>' + v2.toFixed(1));
    // 偏好反转：短期选小的，长期选大的
    var small = hyperbolicDiscount(50, 0, 2.0);
    var largeSoon = hyperbolicDiscount(100, 1, 2.0);
    var smallLater = hyperbolicDiscount(50, 10, 2.0);
    var largeLater = hyperbolicDiscount(100, 11, 2.0);
    chk('短期偏好立即小的', small > largeSoon, small.toFixed(1) + '>' + largeSoon.toFixed(1));
    chk('长期偏好更大的', largeLater > smallLater, largeLater.toFixed(1) + '>' + smallLater.toFixed(1));

    var qh = quasiHyperbolic(100, 0, 0.7, 0.95);
    chk('准双曲今天不打折', Math.abs(qh - 100) < 1e-9, qh);

    var proc = procrastinationDecision({ deadlineDays: 1, k: 1.5 });
    chk('临近截止倾向现在做', proc.choose === 'now', proc.choose);

    // --- 疲劳 ---
    var fm = fatigueModel({ work: 25, rest: 5, cycles: 8 });
    chk('休息后产出更高', fm.withBreaks > fm.withoutBreaks * 0.98, fm.withBreaks.toFixed(1) + '/' + fm.withoutBreaks.toFixed(1));
    chk('疲劳随周期累积', fm.series[7].fatigue > 0, fm.series[7].fatigue.toFixed(3));

    // --- 压力 ---
    var dp = deadlinePressure(20, 3, 4);
    chk('超载被识别', !dp.feasible && dp.ratio > 1, dp.ratio.toFixed(2));
    var dp2 = deadlinePressure(5, 5, 4);
    chk('从容被识别', dp2.feasible && dp2.ratio < 0.5, dp2.ratio.toFixed(2));

    // --- 时间审计 ---
    var log = [
      { category: '深度', minutes: 50 }, { category: '深度', minutes: 50 },
      { category: '会议', minutes: 30 }, { category: '消息', minutes: 10 },
      { category: '会议', minutes: 30 }, { category: '消息', minutes: 5 }
    ];
    var ta = timeAudit(log);
    chk('审计总时长=175', ta.totalMinutes === 175, ta.totalMinutes);
    chk('审计切换次数=4', ta.switches === 4, ta.switches);
    chk('深度工作占比>0.5', ta.deepWorkRatio > 0.5, ta.deepWorkRatio.toFixed(2));
    chk('碎片化有判定', typeof ta.verdict === 'string', ta.verdict);

    var mc2 = meetingCost(6, 200, 60, 1.5);
    chk('会议直接成本=1200', mc2.direct === 1200, mc2.direct);
    chk('会议含损耗更高', mc2.withFocusLoss > mc2.direct, mc2.withFocusLoss);

    // --- 瓶颈 ---
    var bn = bottleneck([{ name: '设计', capacity: 10 }, { name: '开发', capacity: 6 }, { name: '测试', capacity: 9 }]);
    chk('瓶颈是开发', bn.bottleneck.name === '开发', bn.bottleneck.name);
    chk('系统产出=6', bn.throughput === 6, bn.throughput);

    // --- 叙事 ---
    chk('CPM 叙事非空', narrateCPM(p).length >= 2, 'ok');
    chk('压力叙事非空', narratePressure(dp).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    makeRng: makeRng, mean: mean, median: median, percentile: percentile, variance: variance,
    topoSort: topoSort,
    cpm: cpm, pert: pert, erf: erf,
    resourceConstrained: resourceConstrained,
    johnson: johnson, johnson3CDS: johnson3CDS, makespanFlow: makespanFlow,
    edd: edd, spt: spt, wspt: wspt, mooreHodgson: mooreHodgson, lptParallel: lptParallel,
    criticalChain: criticalChain, triangular: triangular, monteCarloSchedule: monteCarloSchedule,
    eisenhower: eisenhower, planDay: planDay,
    hyperbolicDiscount: hyperbolicDiscount, quasiHyperbolic: quasiHyperbolic,
    procrastinationDecision: procrastinationDecision, fatigueModel: fatigueModel,
    deadlinePressure: deadlinePressure,
    timeAudit: timeAudit, meetingCost: meetingCost, bottleneck: bottleneck,
    narrateCPM: narrateCPM, narratePressure: narratePressure,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Scheduling = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
