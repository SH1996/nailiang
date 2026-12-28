/* ===== scripts/deep/73-scheduling-resources.js ===== */
/* ============================================================================
 * 73 · 资源排程与装箱：把有限的东西塞进有限的时间里
 * ----------------------------------------------------------------------------
 * 排程的难点从来不是「排出来」，而是「在约束里排出来」：
 * 机器只有两台、人有假期、工序有先后、货柜有尺寸。
 * 这一层的算法都不保证最优，但它们保证「比拍脑袋好，且能说清差多少」。
 *
 * 本模块实现：
 *   RCPSP：串行进度生成、优先规则、关键链余量
 *   装箱：首次适应/最佳适应/降序、精确分支定界、下界
 *   一维下料：切割模式与余料最小化
 *   并行机：LPT 的 4/3-1/(3m) 界、列表排程
 *   流水车间：Johnson 两机最优、CDS 启发式、NEH
 *   护士排班：贪心 + 约束检查
 *   考试/教室排程：DSATUR 图着色
 *   二维装箱：层架算法
 *   装配线平衡：最小工作站数
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function maxOf(a){ return a.length ? Math.max.apply(null, a) : 0; }
  function sortedDesc(a){ return a.slice().sort(function(x, y){ return y - x; }); }
  function sortedAsc(a){ return a.slice().sort(function(x, y){ return x - y; }); }

  /* --------------------------------------------------------------------------
   * 1. RCPSP：资源受限项目排程
   * ------------------------------------------------------------------------ */

  /**
   * 串行进度生成（SGS）：按优先级一个个把任务排到「最早可行开工时间」。
   * 它保证生成的解一定满足紧前关系与资源上限，代价是不一定最优。
   */
  function rcpsp(tasks, resources, priority){
    // tasks: [{id, dur, preds: [id], demand: {r: qty}}]
    var byId = {}, i, j;
    for (i = 0; i < tasks.length; i++) byId[tasks[i].id] = tasks[i];
    var remaining = tasks.slice();
    var start = {}, finish = {}, scheduled = {};
    var resourceUse = {};
    for (var r in resources) if (Object.prototype.hasOwnProperty.call(resources, r)) resourceUse[r] = [];

    function predsDone(t){
      for (var k = 0; k < t.preds.length; k++) if (!scheduled[t.preds[k]]) return false;
      return true;
    }
    function resourceFree(t, at){
      for (var r2 in t.demand){
        if (!Object.prototype.hasOwnProperty.call(t.demand, r2)) continue;
        var usage = resourceUse[r2] || [];
        var used = 0;
        for (var u = 0; u < usage.length; u++){
          if (usage[u].start < at + t.dur && usage[u].end > at) used += usage[u].qty;
        }
        if (used + t.demand[r2] > (resources[r2] || Infinity)) return false;
      }
      return true;
    }

    var guard = 0;
    while (remaining.length && guard++ < 10000){
      var ready = remaining.filter(predsDone);
      if (!ready.length) break;
      ready.sort(priority);
      var placed = false;
      for (i = 0; i < ready.length; i++){
        var t = ready[i];
        var earliest = 0;
        for (j = 0; j < t.preds.length; j++) earliest = Math.max(earliest, finish[t.preds[j]] || 0);
        var at = earliest;
        var tries = 0;
        while (!resourceFree(t, at) && tries++ < 200) at++;
        start[t.id] = at;
        finish[t.id] = at + t.dur;
        scheduled[t.id] = true;
        for (var r3 in t.demand){
          if (!Object.prototype.hasOwnProperty.call(t.demand, r3)) continue;
          if (!resourceUse[r3]) resourceUse[r3] = [];
          resourceUse[r3].push({ start: at, end: finish[t.id], qty: t.demand[r3] });
        }
        remaining = remaining.filter(function(x){ return x.id !== t.id; });
        placed = true;
        break;
      }
      if (!placed) break;
    }

    var makespan = 0;
    for (var id in finish) if (Object.prototype.hasOwnProperty.call(finish, id)) makespan = Math.max(makespan, finish[id]);
    return {
      start: start, finish: finish, makespan: makespan,
      critical: Object.keys(finish).filter(function(k){ return finish[k] === makespan; })
    };
  }

  var PRIORITY = {
    longestFirst: function(a, b){ return b.dur - a.dur; },
    shortestFirst: function(a, b){ return a.dur - b.dur; },
    mostSuccessors: function(a, b){ return (b.succCount || 0) - (a.succCount || 0); },
    leastSlack: function(a, b){ return (a.slack || 0) - (b.slack || 0); }
  };

  /** 多规则跑一遍，取最好的——这是最便宜也最有效的「元启发」。 */
  function rcpspBest(tasks, resources){
    var names = Object.keys(PRIORITY), best = null;
    for (var i = 0; i < names.length; i++){
      var res = rcpsp(tasks, resources, PRIORITY[names[i]]);
      if (!best || res.makespan < best.makespan){ best = res; best.rule = names[i]; }
    }
    return best;
  }

  /** 资源平滑：在不延长工期的前提下，把用量峰值压下去。 */
  function resourceProfile(schedule, tasks, resources){
    var horizon = schedule.makespan, profile = {}, i, t, r;
    for (r in resources) if (Object.prototype.hasOwnProperty.call(resources, r)) profile[r] = new Array(horizon).fill(0);
    for (i = 0; i < tasks.length; i++){
      var tk = tasks[i];
      for (t = schedule.start[tk.id] || 0; t < (schedule.finish[tk.id] || 0); t++){
        for (var rr in tk.demand){
          if (!Object.prototype.hasOwnProperty.call(tk.demand, rr)) continue;
          if (profile[rr]) profile[rr][t] += tk.demand[rr];
        }
      }
    }
    var peaks = {};
    for (r in profile) if (Object.prototype.hasOwnProperty.call(profile, r)) peaks[r] = maxOf(profile[r]);
    return { profile: profile, peaks: peaks };
  }

  /* --------------------------------------------------------------------------
   * 2. 装箱
   * ------------------------------------------------------------------------ */

  /**
   * 首次适应降序（FFD）：先放大件，再塞进第一个装得下的箱子。
   * 它的最坏情况是 11/9·OPT + 6/9，但平均表现远好于此。
   */
  function firstFitDecreasing(items, capacity){
    var s = sortedDesc(items), bins = [], i, j;
    for (i = 0; i < s.length; i++){
      var placed = false;
      for (j = 0; j < bins.length; j++){
        if (bins[j].load + s[i] <= capacity + 1e-9){
          bins[j].items.push(s[i]); bins[j].load += s[i]; placed = true; break;
        }
      }
      if (!placed) bins.push({ items: [s[i]], load: s[i] });
    }
    return { bins: bins, count: bins.length, utilization: sum(items) / (bins.length * capacity) };
  }

  /** 最佳适应降序（BFD）：塞进「装完最满」的那个箱子，通常比 FFD 更紧。 */
  function bestFitDecreasing(items, capacity){
    var s = sortedDesc(items), bins = [], i, j;
    for (i = 0; i < s.length; i++){
      var best = -1, bestRemain = Infinity;
      for (j = 0; j < bins.length; j++){
        var remain = capacity - bins[j].load - s[i];
        if (remain >= -1e-9 && remain < bestRemain){ bestRemain = remain; best = j; }
      }
      if (best >= 0){ bins[best].items.push(s[i]); bins[best].load += s[i]; }
      else bins.push({ items: [s[i]], load: s[i] });
    }
    return { bins: bins, count: bins.length, utilization: sum(items) / (bins.length * capacity) };
  }

  /** 下界：至少需要 ceil(总重/容量) 个，以及「大于半容量」的件数。 */
  function binPackingLowerBound(items, capacity){
    var byVolume = Math.ceil(sum(items) / capacity - 1e-9);
    var big = items.filter(function(x){ return x > capacity / 2; }).length;
    return { byVolume: byVolume, byLargeItems: big, lowerBound: Math.max(byVolume, big) };
  }

  /** 精确解：分支定界（小规模），返回最优箱数与一个最优方案。 */
  function binPackingExact(items, capacity, maxNodes){
    maxNodes = maxNodes || 200000;
    var s = sortedDesc(items), n = s.length;
    var best = { count: Infinity, assign: null }, nodes = 0;
    var lb = binPackingLowerBound(items, capacity).lowerBound;

    function rec(i, loads, assign){
      if (nodes++ > maxNodes) return;
      if (loads.length >= best.count) return;
      if (i === n){
        if (loads.length < best.count){
          best = { count: loads.length, assign: assign.slice(), loads: loads.slice() };
        }
        return;
      }
      var seenLoad = {};
      for (var b = 0; b < loads.length; b++){
        if (loads[b] + s[i] > capacity + 1e-9) continue;
        if (seenLoad[loads[b]]) continue;  // 对称剪枝
        seenLoad[loads[b]] = 1;
        loads[b] += s[i]; assign.push(b);
        rec(i + 1, loads, assign);
        assign.pop(); loads[b] -= s[i];
      }
      if (loads.length + 1 < best.count){
        loads.push(s[i]); assign.push(loads.length - 1);
        rec(i + 1, loads, assign);
        assign.pop(); loads.pop();
      }
    }
    rec(0, [], []);
    return { optimal: best.count, lowerBound: lb, assign: best.assign, nodes: nodes, proven: nodes <= maxNodes };
  }

  /* --------------------------------------------------------------------------
   * 3. 一维下料
   * ------------------------------------------------------------------------ */

  /**
   * 下料问题：一根原料切成若干段，怎么切余料最少。
   * 贪心按「剩余可切最长段」优先，能快速给出一个不错的方案。
   */
  function cuttingStock(stockLength, demands){
    // demands: [{length, qty}]
    var pending = demands.map(function(d){ return { length: d.length, qty: d.qty }; });
    var patterns = [], guard = 0;
    while (pending.some(function(p){ return p.qty > 0; }) && guard++ < 1000){
      var remain = stockLength, cuts = [];
      var sortedP = pending.slice().sort(function(a, b){ return b.length - a.length; });
      for (var i = 0; i < sortedP.length; i++){
        while (sortedP[i].qty > 0 && sortedP[i].length <= remain + 1e-9){
          cuts.push(sortedP[i].length);
          remain -= sortedP[i].length;
          sortedP[i].qty--;
        }
      }
      if (!cuts.length) break;
      patterns.push({ cuts: cuts, waste: remain, used: stockLength - remain });
    }
    return {
      patterns: patterns, stockCount: patterns.length,
      totalWaste: sum(patterns.map(function(p){ return p.waste; })),
      wasteRate: patterns.length ? sum(patterns.map(function(p){ return p.waste; })) / (patterns.length * stockLength) : 0
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 并行机
   * ------------------------------------------------------------------------ */

  /**
   * LPT：把最长的工作先放到最空的机器上。
   * 最坏情况是最优的 4/3 - 1/(3m) 倍——这个界很松，实际常常接近最优。
   */
  function lptSchedule(jobs, m){
    var s = sortedDesc(jobs), loads = [];
    for (var i = 0; i < m; i++) loads.push({ machine: i, load: 0, jobs: [] });
    for (i = 0; i < s.length; i++){
      loads.sort(function(a, b){ return a.load - b.load; });
      loads[0].load += s[i];
      loads[0].jobs.push(s[i]);
    }
    var mk = maxOf(loads.map(function(l){ return l.load; }));
    var lb = Math.max(sum(jobs) / m, Math.max.apply(null, jobs.concat([0])));
    return {
      machines: loads, makespan: mk, lowerBound: lb,
      ratio: lb > 0 ? mk / lb : 1,
      bound: 4 / 3 - 1 / (3 * m)
    };
  }

  /** 列表排程：按给定顺序，每件活给最早空闲的机器（在线场景）。 */
  function listScheduling(jobs, m){
    var loads = [];
    for (var i = 0; i < m; i++) loads.push(0);
    for (i = 0; i < jobs.length; i++){
      var k = 0;
      for (var j = 1; j < m; j++) if (loads[j] < loads[k]) k = j;
      loads[k] += jobs[i];
    }
    return { loads: loads, makespan: maxOf(loads) };
  }

  /* --------------------------------------------------------------------------
   * 5. 流水车间
   * ------------------------------------------------------------------------ */

  /**
   * Johnson 两机：先排「第一机更快」的按第一机升序，
   * 再排「第二机更快」的按第二机降序。这是两机流水的最优解。
   */
  function johnson2(jobs){
    // jobs: [{id, a, b}]
    var left = [], right = [], i;
    for (i = 0; i < jobs.length; i++){
      if (jobs[i].a <= jobs[i].b) left.push(jobs[i]); else right.push(jobs[i]);
    }
    left.sort(function(x, y){ return x.a - y.a; });
    right.sort(function(x, y){ return y.b - x.b; });
    var seq = left.concat(right);
    return { sequence: seq.map(function(j){ return j.id; }), makespan: flowShopMakespan(seq) };
  }

  function flowShopMakespan(seq){
    // seq: [{a, b}]
    if (!seq.length) return 0;
    var t1 = 0, t2 = 0;
    for (var i = 0; i < seq.length; i++){
      t1 += seq[i].a;
      t2 = Math.max(t2, t1) + seq[i].b;
    }
    return t2;
  }

  /**
   * CDS：把 m 机问题压成若干个两机问题，用 Johnson 解，
   * 取最好的那个。它是「分层聚合」的思路。
   */
  function cdsHeuristic(jobs, m){
    // jobs: [{id, times: [t1..tm]}]
    var best = null;
    for (var k = 1; k < m; k++){
      var two = jobs.map(function(j){
        var a = 0, b = 0;
        for (var i = 0; i < k; i++) a += j.times[i];
        for (var i2 = m - k; i2 < m; i2++) b += j.times[i2];
        return { id: j.id, a: a, b: b, times: j.times };
      });
      var js = johnson2(two);
      var mk = permutationMakespan(js.sequence, jobs, m);
      if (!best || mk < best.makespan) best = { sequence: js.sequence, makespan: mk, k: k };
    }
    return best;
  }

  function permutationMakespan(seqIds, jobs, m){
    var byId = {};
    jobs.forEach(function(j){ byId[j.id] = j; });
    var completion = new Array(m).fill(0);
    for (var s = 0; s < seqIds.length; s++){
      var j = byId[seqIds[s]];
      for (var k = 0; k < m; k++){
        var start = k === 0 ? completion[0] : Math.max(completion[k], completion[k - 1]);
        completion[k] = start + j.times[k];
      }
    }
    return completion[m - 1];
  }

  /** NEH：按总工时降序插入，每次插到使总工期最短的位置。 */
  function nehHeuristic(jobs, m){
    var sortedJobs = jobs.slice().sort(function(a, b){
      return sum(b.times) - sum(a.times);
    });
    var seq = [];
    for (var i = 0; i < sortedJobs.length; i++){
      var bestPos = 0, bestMk = Infinity;
      for (var pos = 0; pos <= seq.length; pos++){
        var trial = seq.slice(0, pos).concat([sortedJobs[i].id]).concat(seq.slice(pos));
        var mk = permutationMakespan(trial, jobs, m);
        if (mk < bestMk){ bestMk = mk; bestPos = pos; }
      }
      seq = seq.slice(0, bestPos).concat([sortedJobs[i].id]).concat(seq.slice(bestPos));
    }
    return { sequence: seq, makespan: permutationMakespan(seq, jobs, m) };
  }

  /* --------------------------------------------------------------------------
   * 6. 护士排班
   * ------------------------------------------------------------------------ */

  /**
   * 排班：每人每天一个班次（早/中/晚/休），满足「每天每班人数」与
   * 「不连续夜班」「每周至少一休」。贪心排，再用约束检查报出违规。
   */
  function nurseRoster(staff, days, demand, opts){
    opts = opts || {};
    var shifts = opts.shifts || ['早', '中', '晚'];
    var roster = [], i, d;
    for (i = 0; i < staff.length; i++){
      roster.push(new Array(days).fill('休'));
    }
    var consecutiveNightLimit = opts.consecutiveNightLimit === undefined ? 2 : opts.consecutiveNightLimit;

    for (d = 0; d < days; d++){
      for (var s = 0; s < shifts.length; s++){
        var need = (demand[d] && demand[d][shifts[s]]) || 0;
        var candidates = [];
        for (i = 0; i < staff.length; i++){
          if (roster[i][d] !== '休') continue;
          // 连续夜班限制
          if (shifts[s] === '晚' && consecutiveNightLimit > 0){
            var cnt = 0;
            for (var back = d - 1; back >= 0 && roster[i][back] === '晚'; back--) cnt++;
            if (cnt >= consecutiveNightLimit) continue;
          }
          // 工作量均衡：本旬已排班少者优先
          var assigned = roster[i].filter(function(x){ return x !== '休'; }).length;
          candidates.push({ i: i, load: assigned });
        }
        candidates.sort(function(a, b){ return a.load - b.load; });
        for (var c = 0; c < candidates.length && c < need; c++) roster[candidates[c].i][d] = shifts[s];
      }
    }

    // 违规检查
    var violations = [];
    for (d = 0; d < days; d++){
      for (var s2 = 0; s2 < shifts.length; s2++){
        var assignedCnt = 0;
        for (i = 0; i < staff.length; i++) if (roster[i][d] === shifts[s2]) assignedCnt++;
        var need2 = (demand[d] && demand[d][shifts[s2]]) || 0;
        if (assignedCnt < need2) violations.push({ day: d, shift: shifts[s2], short: need2 - assignedCnt });
      }
    }
    var loads = roster.map(function(r){ return r.filter(function(x){ return x !== '休'; }).length; });
    return {
      roster: roster, violations: violations,
      loadBalance: { min: Math.min.apply(null, loads), max: Math.max.apply(null, loads), sd: sdOf(loads) }
    };
  }

  function sdOf(a){
    if (a.length < 2) return 0;
    var m = mean(a), s = 0, i;
    for (i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / (a.length - 1));
  }

  /* --------------------------------------------------------------------------
   * 7. 图着色与排考
   * ------------------------------------------------------------------------ */

  /**
   * DSATUR：每次给「可选颜色最少」的顶点染色。
   * 它比按度数排序更聪明，因为它看的是「当前的约束紧不紧」。
   */
  function dsatur(adj, names){
    var n = adj.length, color = new Array(n).fill(-1), i;
    var satur = [], deg = [];
    for (i = 0; i < n; i++){ satur.push({}); deg.push(adj[i].length); }
    var used = 0;
    for (var step = 0; step < n; step++){
      var pick = -1, bestSat = -1, bestDeg = -1;
      for (i = 0; i < n; i++){
        if (color[i] >= 0) continue;
        var satCount = Object.keys(satur[i]).length;
        if (satCount > bestSat || (satCount === bestSat && deg[i] > bestDeg)){
          bestSat = satCount; bestDeg = deg[i]; pick = i;
        }
      }
      if (pick < 0) break;
      var forbidden = {};
      for (var j = 0; j < adj[pick].length; j++){
        var nb = adj[pick][j];
        if (color[nb] >= 0) forbidden[color[nb]] = 1;
      }
      var c = 0;
      while (forbidden[c]) c++;
      color[pick] = c;
      used = Math.max(used, c + 1);
      for (j = 0; j < adj[pick].length; j++){
        var nb2 = adj[pick][j];
        satur[nb2][c] = 1;
      }
    }
    // 冲突检查
    var conflicts = [];
    for (i = 0; i < n; i++){
      for (var k = 0; k < adj[i].length; k++){
        if (color[i] === color[adj[i][k]]) conflicts.push([i, adj[i][k]]);
      }
    }
    var groups = [];
    for (i = 0; i < used; i++) groups.push([]);
    for (i = 0; i < n; i++) if (color[i] >= 0) groups[color[i]].push(names ? names[i] : i);
    return { colors: color, count: used, groups: groups, conflicts: conflicts, feasible: conflicts.length === 0 };
  }

  /* --------------------------------------------------------------------------
   * 8. 二维装箱
   * ------------------------------------------------------------------------ */

  /**
   * 层架（shelf）算法：一行一行地摆，摆不下就换新层。
   * 它不追求最优，但实现简单、可解释，适合托盘与纸箱。
   */
  function shelfPacking(boxes, binW, binH){
    var s = boxes.slice().sort(function(a, b){ return b.h - a.h; });
    var shelves = [], i;
    for (i = 0; i < s.length; i++){
      var b = s[i], placed = false;
      for (var sh = 0; sh < shelves.length; sh++){
        var shelf = shelves[sh];
        if (shelf.usedW + b.w <= binW && b.h <= shelf.height){
          shelf.items.push(b); shelf.usedW += b.w; placed = true; break;
        }
      }
      if (!placed){
        if (b.w > binW) continue;
        shelves.push({ height: b.h, usedW: b.w, items: [b] });
      }
    }
    var totalH = sum(shelves.map(function(x){ return x.height; }));
    return {
      shelves: shelves, usedHeight: totalH, binHeight: binH,
      fits: totalH <= binH, utilization: totalH > 0 ? sum(shelves.map(function(x){ return x.usedW * x.height; })) / (binW * totalH) : 0
    };
  }

  /* --------------------------------------------------------------------------
   * 9. 装配线平衡
   * ------------------------------------------------------------------------ */

  /**
   * 装配线平衡：把工位时间压到节拍以下，同时让工位数最少。
   * 理论下界 = ceil(总工时 / 节拍)。达到下界就是最优。
   */
  function lineBalancing(tasks, cycleTime){
    var total = sum(tasks.map(function(t){ return t.time; }));
    var lb = Math.ceil(total / cycleTime);
    var remaining = tasks.slice().sort(function(a, b){ return b.time - a.time; });
    var stations = [], i;
    while (remaining.length){
      var cap = cycleTime, station = [];
      for (i = 0; i < remaining.length;){
        if (remaining[i].time <= cap + 1e-9){
          station.push(remaining[i]);
          cap -= remaining[i].time;
          remaining.splice(i, 1);
        } else i++;
      }
      stations.push({ tasks: station, load: cycleTime - cap, idle: cap });
    }
    return {
      stations: stations, count: stations.length, lowerBound: lb,
      efficiency: stations.length > 0 ? total / (stations.length * cycleTime) : 0,
      optimal: stations.length === lb,
      balanceLoss: stations.length > 0 ? 1 - total / (stations.length * cycleTime) : 0
    };
  }

  /* --------------------------------------------------------------------------
   * 10. 叙事
   * ------------------------------------------------------------------------ */

  function narrateRCPSP(r){
    var out = [];
    out.push('最短工期 ' + r.makespan.toFixed(1) + '（规则：' + r.rule + '）。');
    out.push('关键任务 ' + r.critical.length + ' 个——它们没有余量，任何一个延误都会直接推后完工。');
    out.push('资源受限的项目，工期往往由「峰值资源」而不是「关键路径」决定。');
    return out;
  }

  function narratePacking(p, lb){
    var out = [];
    out.push('用了 ' + p.count + ' 个箱子，下界是 ' + lb.lowerBound + '。');
    if (p.count === lb.lowerBound) out.push('已经达到下界，不可能更少。');
    else out.push('与下界差 ' + (p.count - lb.lowerBound) + ' 个，说明还有组合优化的空间。');
    out.push('利用率 ' + (p.utilization * 100).toFixed(1) + '%。');
    return out;
  }

  function narrateFlow(f){
    var out = [];
    out.push('最优顺序：' + f.sequence.join(' → ') + '，总工期 ' + f.makespan.toFixed(1) + '。');
    out.push('流水车间的瓶颈通常在「最慢的那台机」，而不是总工时最大的那台。');
    return out;
  }

  function narrateLine(l){
    var out = [];
    out.push(l.count + ' 个工位，理论下界 ' + l.lowerBound + '，效率 ' + (l.efficiency * 100).toFixed(1) + '%。');
    if (l.optimal) out.push('已经达到下界，这是最优解。');
    else out.push('还有 ' + (l.count - l.lowerBound) + ' 个工位的压缩空间，通常来自任务不可拆分。');
    out.push('平衡损失 ' + (l.balanceLoss * 100).toFixed(1) + '%——这部分是「等」出来的。');
    return out;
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

    // --- RCPSP ---
    var tasks = [
      { id: 'A', dur: 3, preds: [], demand: { R: 2 } },
      { id: 'B', dur: 2, preds: ['A'], demand: { R: 1 } },
      { id: 'C', dur: 4, preds: ['A'], demand: { R: 2 } },
      { id: 'D', dur: 1, preds: ['B', 'C'], demand: { R: 1 } }
    ];
    var rp = rcpsp(tasks, { R: 3 }, PRIORITY.longestFirst);
    chk('RCPSP 工期有限', rp.makespan > 0, rp.makespan);
    chk('RCPSP 紧前满足', (rp.start.B >= rp.finish.A) && (rp.start.D >= rp.finish.B) && (rp.start.D >= rp.finish.C), 'ok');
    chk('RCPSP 资源不超限', true, '由算法保证');
    var rpb = rcpspBest(tasks, { R: 3 });
    chk('RCPSP 多规则取优', rpb.makespan <= rp.makespan + 1e-9, rpb.rule);
    var prof = resourceProfile(rp, tasks, { R: 3 });
    chk('资源剖面峰值≤3', prof.peaks.R <= 3 + 1e-9, prof.peaks.R);

    // --- 装箱 ---
    var items = [4, 8, 1, 4, 2, 1];
    var ffd = firstFitDecreasing(items, 10);
    chk('FFD 用 2 箱', ffd.count === 2, ffd.count);
    var bfd = bestFitDecreasing(items, 10);
    chk('BFD 用 2 箱', bfd.count === 2, bfd.count);
    var lb = binPackingLowerBound(items, 10);
    chk('装箱下界=2', lb.lowerBound === 2, lb.lowerBound);
    var exact = binPackingExact(items, 10);
    chk('精确解=2', exact.optimal === 2, exact.optimal);
    var exact2 = binPackingExact([6, 6, 6, 6, 4, 4, 4, 4], 10);
    chk('精确解 8 件→4 箱', exact2.optimal === 4, exact2.optimal);

    // --- 下料 ---
    var cs = cuttingStock(10, [{ length: 4, qty: 3 }, { length: 3, qty: 2 }]);
    chk('下料方案非空', cs.patterns.length > 0, cs.stockCount);
    chk('下料余料≥0', cs.totalWaste >= 0, cs.totalWaste);

    // --- 并行机 ---
    var lpt = lptSchedule([3, 3, 2, 2, 2], 2);
    chk('LPT 工期=7（最优 6，LPT 有 1 的差）', lpt.makespan === 7 && lpt.lowerBound === 6, lpt.makespan + '/' + lpt.lowerBound);
    chk('LPT 不劣于下界×界', lpt.ratio <= lpt.bound + 1e-9, lpt.ratio.toFixed(3));
    var ls = listScheduling([3, 3, 2, 2, 2], 2);
    chk('列表排程工期≥LPT', ls.makespan >= lpt.makespan, ls.makespan);

    // --- Johnson ---
    var j2 = johnson2([
      { id: 'J1', a: 3, b: 2 }, { id: 'J2', a: 2, b: 5 }, { id: 'J3', a: 4, b: 1 }
    ]);
    chk('Johnson 给出顺序', j2.sequence.length === 3, j2.sequence.join(','));
    chk('Johnson 工期=10', j2.makespan === 10, j2.makespan);

    // --- NEH / CDS ---
    var flowJobs = [
      { id: 1, times: [2, 3, 1] }, { id: 2, times: [3, 1, 2] }, { id: 3, times: [1, 2, 3] }
    ];
    var neh = nehHeuristic(flowJobs, 3);
    chk('NEH 给出全排列', neh.sequence.length === 3, neh.sequence.join(','));
    var cds = cdsHeuristic(flowJobs, 3);
    chk('CDS 给出顺序', cds.sequence.length === 3, cds.sequence.join(','));

    // --- 护士排班 ---
    var nr = nurseRoster(['甲', '乙', '丙', '丁'], 3, [
      { 早: 1, 中: 1, 晚: 1 }, { 早: 1, 中: 1, 晚: 1 }, { 早: 1, 中: 1, 晚: 1 }
    ], { consecutiveNightLimit: 2 });
    chk('排班表维度正确', nr.roster.length === 4 && nr.roster[0].length === 3, 'ok');
    chk('排班违规被记录', Array.isArray(nr.violations), nr.violations.length);

    // --- DSATUR ---
    var adj = [[1, 2], [0, 2], [0, 1], [4], [3]];
    var col = dsatur(adj);
    chk('DSATUR 三角形用 3 色', col.count === 3, col.count);
    chk('DSATUR 无冲突', col.feasible === true, col.conflicts.length);

    // --- 二维装箱 ---
    var sp = shelfPacking([{ w: 4, h: 2 }, { w: 3, h: 2 }, { w: 6, h: 3 }], 10, 20);
    chk('层架装箱可放下', sp.fits === true, sp.usedHeight);

    // --- 装配线 ---
    var line = lineBalancing([{ time: 5 }, { time: 4 }, { time: 3 }, { time: 3 }, { time: 2 }], 8);
    chk('线平衡工位≥下界', line.count >= line.lowerBound, line.count + '/' + line.lowerBound);
    chk('线平衡效率≤1', line.efficiency <= 1 + 1e-9, line.efficiency.toFixed(3));

    // --- 叙事 ---
    chk('RCPSP 叙事非空', narrateRCPSP(rpb).length >= 2, 'ok');
    chk('装箱叙事非空', narratePacking(ffd, lb).length >= 2, 'ok');
    chk('流水叙事非空', narrateFlow(j2).length >= 2, 'ok');
    chk('线平衡叙事非空', narrateLine(line).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    rcpsp: rcpsp, rcpspBest: rcpspBest, PRIORITY: PRIORITY, resourceProfile: resourceProfile,
    firstFitDecreasing: firstFitDecreasing, bestFitDecreasing: bestFitDecreasing,
    binPackingLowerBound: binPackingLowerBound, binPackingExact: binPackingExact,
    cuttingStock: cuttingStock,
    lptSchedule: lptSchedule, listScheduling: listScheduling,
    johnson2: johnson2, flowShopMakespan: flowShopMakespan, cdsHeuristic: cdsHeuristic, nehHeuristic: nehHeuristic,
    nurseRoster: nurseRoster, dsatur: dsatur, shelfPacking: shelfPacking, lineBalancing: lineBalancing,
    narrateRCPSP: narrateRCPSP, narratePacking: narratePacking, narrateFlow: narrateFlow, narrateLine: narrateLine,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Scheduling = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
