/* ===== scripts/deep/39-network-dynamics.js ===== */
/* ============================================================================
 * 39 · 网络动力学与传播
 * ----------------------------------------------------------------------------
 * 现实里的许多风险不是线性的：一个坏消息会沿着关系网扩散，
 * 一家关键供应商出问题会引发连锁停摆。
 * 这一层把「扩散」和「连锁」写成可模拟的动力学。
 *
 * 本模块实现：
 *   SIR / SIS 传染病模型（含 R0、峰值、最终规模解析与数值解）
 *   网络上的 SIR 模拟（随机接触）
 *   级联失效（负载-容量模型）
 *   PageRank（阻尼迭代，含收敛判定）
 *   标签传播社区发现（LPA）
 *   贪心影响力最大化（边际增益）
 *   网络韧性指标（连通性、最大连通片）
 *   阈值模型（Granovetter 参与阈值）
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  function makeRng(seed){
    var s = seed || 20240101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  /* ------------------------------------------------------------------------
   * 一、SIR 与 SIS（连续时间离散化）
   * S: 易感 I: 感染 R: 恢复
   * dS/dt = -βSI/N, dI/dt = βSI/N - γI, dR/dt = γI
   * ---------------------------------------------------------------------- */
  function sir(beta, gamma, N, initialInfected, days, opts){
    opts = opts || {};
    var dt = opts.dt || 0.1;
    var steps = Math.ceil(days / dt);
    var S = N - initialInfected, I = initialInfected, R = 0;
    var history = [{ t: 0, S: S, I: I, R: R }];
    var peakI = I, peakDay = 0;
    for (var s = 0; s < steps; s++){
      var dS = -beta * S * I / N * dt;
      var dI = (beta * S * I / N - gamma * I) * dt;
      var dR = gamma * I * dt;
      S += dS; I += dI; R += dR;
      if (I > peakI){ peakI = I; peakDay = (s + 1) * dt; }
      history.push({ t: (s + 1) * dt, S: S, I: I, R: R });
    }
    var r0 = gamma > EPS ? beta / gamma : Infinity;
    return {
      r0: r0, peakInfected: peakI, peakDay: peakDay,
      finalSize: R, finalSusceptible: S,
      attackRate: N > 0 ? R / N : 0,
      history: history,
      // R0<1 时疫情自然消退
      willOutbreak: r0 > 1,
      note: r0 <= 1 ? 'R0≤1，传播会自然衰减' : 'R0=' + r0.toFixed(2) + '，会扩散'
    };
  }

  function sis(beta, gamma, N, initialInfected, days, opts){
    opts = opts || {};
    var dt = opts.dt || 0.1;
    var steps = Math.ceil(days / dt);
    var S = N - initialInfected, I = initialInfected;
    var history = [{ t: 0, S: S, I: I }];
    for (var s = 0; s < steps; s++){
      var dS = (-beta * S * I / N + gamma * I) * dt;
      var dI = (beta * S * I / N - gamma * I) * dt;
      S += dS; I += dI;
      history.push({ t: (s + 1) * dt, S: S, I: I });
    }
    var r0 = gamma > EPS ? beta / gamma : Infinity;
    // 地方性流行平衡点 I* = N(1 - 1/R0)
    var endemic = r0 > 1 ? N * (1 - 1 / r0) : 0;
    return { r0: r0, endemicLevel: endemic, finalInfected: I, history: history };
  }

  /** 网络上的 SIR：每个节点有邻居列表，按概率传播 */
  function networkSIR(adj, beta, gamma, initialNodes, steps, opts){
    opts = opts || {};
    var rng = makeRng(opts.seed || 9);
    var n = adj.length;
    var state = new Array(n).fill('S');   // S / I / R
    initialNodes.forEach(function(x){ state[x] = 'I'; });
    var history = [];
    function count(st){
      var c = 0;
      for (var i = 0; i < n; i++) if (state[i] === st) c++;
      return c;
    }
    history.push({ step: 0, S: count('S'), I: count('I'), R: count('R') });
    for (var t = 1; t <= steps; t++){
      var newState = state.slice();
      for (var i = 0; i < n; i++){
        if (state[i] === 'I'){
          // 传给邻居
          (adj[i] || []).forEach(function(nb){
            if (state[nb] === 'S' && rng() < beta) newState[nb] = 'I';
          });
          // 恢复
          if (rng() < gamma) newState[i] = 'R';
        }
      }
      state = newState;
      history.push({ step: t, S: count('S'), I: count('I'), R: count('R') });
    }
    return { history: history, finalR: count('R'), peakI: Math.max.apply(null, history.map(function(h){ return h.I; })) };
  }

  /* ------------------------------------------------------------------------
   * 二、级联失效
   * 每个节点有负载与容量，节点失效后负载重新分配，超载继续失效。
   * ---------------------------------------------------------------------- */
  function cascadeFailure(nodes, adj, initialFailed){
    // nodes: [{ load, capacity }]
    var n = nodes.length;
    var failed = new Array(n).fill(false);
    initialFailed.forEach(function(x){ failed[x] = true; });
    var loads = nodes.map(function(nd){ return nd.load; });
    var rounds = [], changed = true, round = 0;
    while (changed && round < 20){
      changed = false; round++;
      // 把失效节点的负载均分给其邻居
      for (var i = 0; i < n; i++){
        if (failed[i] && loads[i] > 0){
          var aliveNeighbors = (adj[i] || []).filter(function(nb){ return !failed[nb]; });
          if (aliveNeighbors.length > 0){
            var share = loads[i] / aliveNeighbors.length;
            aliveNeighbors.forEach(function(nb){ loads[nb] += share; });
            loads[i] = 0;
            changed = true;
          }
        }
      }
      // 检查过载
      for (var k = 0; k < n; k++){
        if (!failed[k] && loads[k] > nodes[k].capacity){
          failed[k] = true;
          changed = true;
        }
      }
      rounds.push({ round: round, failed: failed.filter(function(f){ return f; }).length });
    }
    var cascadeSize = failed.filter(function(f){ return f; }).length;
    return {
      failed: failed, cascadeSize: cascadeSize,
      cascadeRatio: n > 0 ? cascadeSize / n : 0,
      rounds: rounds,
      note: cascadeSize > initialFailed.length + 2 ? '发生了级联放大，单个故障拖垮了多个节点' : '级联可控'
    };
  }

  /* ------------------------------------------------------------------------
   * 三、PageRank
   * ---------------------------------------------------------------------- */
  function pageRank(adj, opts){
    opts = opts || {};
    var d = opts.damping || 0.85, iter = opts.iter || 200, tol = opts.tol || 1e-10;
    var n = adj.length;
    if (n === 0) return { ranks: [], iterations: 0 };
    var rank = new Array(n).fill(1 / n);
    var outCount = adj.map(function(a){ return a.length; });
    var iterations = 0;
    for (var it = 0; it < iter; it++){
      var next = new Array(n).fill((1 - d) / n);
      // 悬空节点（无出边）把权重均分给所有节点
      var dangling = 0;
      for (var i = 0; i < n; i++){
        if (outCount[i] === 0) dangling += rank[i];
        else {
          var share = d * rank[i] / outCount[i];
          adj[i].forEach(function(j){ next[j] += share; });
        }
      }
      for (var k = 0; k < n; k++) next[k] += d * dangling / n;
      var diff = 0;
      for (var q = 0; q < n; q++) diff += Math.abs(next[q] - rank[q]);
      rank = next;
      iterations++;
      if (diff < tol) break;
    }
    var sum = rank.reduce(function(a, b){ return a + b; }, 0);
    return { ranks: rank.map(function(r){ return r / sum; }), iterations: iterations };
  }

  /* ------------------------------------------------------------------------
   * 四、标签传播社区发现（LPA）
   * ---------------------------------------------------------------------- */
  function labelPropagation(adj, opts){
    opts = opts || {};
    var rng = makeRng(opts.seed || 13);
    var n = adj.length;
    var labels = [];
    for (var i = 0; i < n; i++) labels.push(i);
    var rounds = 0, changed = true;
    while (changed && rounds < 30){
      changed = false; rounds++;
      // 随机顺序遍历
      var order = [];
      for (var k = 0; k < n; k++) order.push(k);
      for (var s = order.length - 1; s > 0; s--){
        var j = Math.floor(rng() * (s + 1));
        var tmp = order[s]; order[s] = order[j]; order[j] = tmp;
      }
      order.forEach(function(node){
        var counts = {};
        (adj[node] || []).forEach(function(nb){ counts[labels[nb]] = (counts[labels[nb]] || 0) + 1; });
        var bestLabel = labels[node], bestCount = 0;
        Object.keys(counts).forEach(function(lb){
          if (counts[lb] > bestCount || (counts[lb] === bestCount && rng() < 0.5)){
            bestCount = counts[lb]; bestLabel = +lb;
          }
        });
        if (bestLabel !== labels[node]){ labels[node] = bestLabel; changed = true; }
      });
    }
    // 归一化标签为 0..k-1
    var map = {}, nextId = 0;
    var normalized = labels.map(function(l){
      if (map[l] === undefined) map[l] = nextId++;
      return map[l];
    });
    var communities = {};
    normalized.forEach(function(c, i){ (communities[c] = communities[c] || []).push(i); });
    return { labels: normalized, communities: communities, numCommunities: nextId, rounds: rounds };
  }

  /** 模块度：衡量社区划分质量 */
  function modularity(adj, labels){
    var n = adj.length;
    var m = 0;
    for (var i = 0; i < n; i++) m += adj[i].length;
    m = m / 2;
    if (m <= EPS) return 0;
    var deg = adj.map(function(a){ return a.length; });
    var Q = 0;
    for (var i2 = 0; i2 < n; i2++){
      for (var j = 0; j < n; j++){
        if (labels[i2] !== labels[j]) continue;
        var Aij = adj[i2].indexOf(j) >= 0 ? 1 : 0;
        Q += (Aij - deg[i2] * deg[j] / (2 * m));
      }
    }
    return Q / (2 * m);
  }

  /* ------------------------------------------------------------------------
   * 五、影响力最大化（贪心）
   * ---------------------------------------------------------------------- */
  function influenceMaximization(adj, k, opts){
    opts = opts || {};
    function reach(seedSet){
      // 用 BFS 近似可达规模（确定性）
      var seen = {}, queue = seedSet.slice();
      seedSet.forEach(function(x){ seen[x] = true; });
      while (queue.length){
        var cur = queue.shift();
        (adj[cur] || []).forEach(function(nb){
          if (!seen[nb]){ seen[nb] = true; queue.push(nb); }
        });
      }
      return Object.keys(seen).length;
    }
    var selected = [], currentReach = 0;
    for (var step = 0; step < k; step++){
      var bestNode = -1, bestGain = -1;
      for (var i = 0; i < adj.length; i++){
        if (selected.indexOf(i) >= 0) continue;
        var newReach = reach(selected.concat([i]));
        var gain = newReach - currentReach;
        if (gain > bestGain){ bestGain = gain; bestNode = i; }
      }
      if (bestNode < 0) break;
      selected.push(bestNode);
      currentReach += bestGain;
    }
    return { seeds: selected, reach: reach(selected), totalNodes: adj.length,
             coverage: adj.length > 0 ? reach(selected) / adj.length : 0 };
  }

  /* ------------------------------------------------------------------------
   * 六、网络韧性
   * ---------------------------------------------------------------------- */
  function connectivity(adj){
    var n = adj.length;
    if (n === 0) return { components: 0, largestSize: 0, largestRatio: 0 };
    var visited = new Array(n).fill(false);
    var sizes = [];
    for (var i = 0; i < n; i++){
      if (visited[i]) continue;
      var size = 0, stack = [i];
      visited[i] = true;
      while (stack.length){
        var cur = stack.pop(); size++;
        (adj[cur] || []).forEach(function(nb){
          if (!visited[nb]){ visited[nb] = true; stack.push(nb); }
        });
      }
      sizes.push(size);
    }
    sizes.sort(function(a, b){ return b - a; });
    return {
      components: sizes.length,
      largestSize: sizes[0],
      largestRatio: sizes[0] / n,
      sizes: sizes,
      // 韧性判断：最大连通片占比
      note: sizes[0] / n > 0.8 ? '网络连通性良好' : sizes[0] / n > 0.5 ? '存在明显分裂' : '网络已碎片化'
    };
  }

  /* ------------------------------------------------------------------------
   * 七、阈值模型（Granovetter）
   * 每个人有参与阈值，当参与比例超过阈值就加入。
   * ---------------------------------------------------------------------- */
  function thresholdModel(thresholds, initialParticipants){
    var n = thresholds.length;
    var participating = new Array(n).fill(false);
    initialParticipants.forEach(function(x){ participating[x] = true; });
    var history = [{ round: 0, count: initialParticipants.length }];
    var round = 0, changed = true;
    while (changed && round < 50){
      changed = false; round++;
      var current = participating.filter(function(p){ return p; }).length / n;
      for (var i = 0; i < n; i++){
        if (!participating[i] && current >= thresholds[i]){
          participating[i] = true;
          changed = true;
        }
      }
      history.push({ round: round, count: participating.filter(function(p){ return p; }).length });
    }
    var finalCount = participating.filter(function(p){ return p; }).length;
    return {
      participants: participating, finalCount: finalCount,
      finalRatio: finalCount / n, history: history,
      // 临界点：初始参与者少一个是否就熄火
      note: finalCount > initialParticipants.length * 1.5 ? '产生了滚雪球效应' : '没能扩散开'
    };
  }

  var API = {
    sir: sir, sis: sis, networkSIR: networkSIR, cascadeFailure: cascadeFailure,
    pageRank: pageRank, labelPropagation: labelPropagation, modularity: modularity,
    influenceMaximization: influenceMaximization, connectivity: connectivity,
    thresholdModel: thresholdModel,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // SIR：R0 = β/γ
      var r = sir(0.3, 0.1, 1000, 1, 120, { dt: 0.1 });
      chk('SIR R0=3', near(r.r0, 3, 1e-9), r.r0.toFixed(2));
      chk('SIR 会爆发', r.willOutbreak);
      chk('SIR 有峰值', r.peakInfected > 1);
      chk('SIR 最终有人恢复', r.finalSize > 0);
      chk('SIR 攻击率合理', r.attackRate > 0.5 && r.attackRate < 1, r.attackRate.toFixed(3));
      // R0<1 不爆发
      var rLow = sir(0.05, 0.1, 1000, 1, 120);
      chk('低 R0 不爆发', !rLow.willOutbreak && rLow.attackRate < 0.1, rLow.attackRate.toFixed(4));
      // 峰值时间随 β 增大而提前
      var rFast = sir(0.5, 0.1, 1000, 1, 120);
      chk('高传染峰值更早', rFast.peakDay < r.peakDay, rFast.peakDay.toFixed(1) + ' vs ' + r.peakDay.toFixed(1));

      // SIS 地方性流行
      var s2 = sis(0.3, 0.1, 1000, 10, 200);
      chk('SIS 有地方性水平', s2.endemicLevel > 0, s2.endemicLevel.toFixed(1));
      chk('SIS 地方性≈667', near(s2.endemicLevel, 666.67, 5), s2.endemicLevel.toFixed(1));

      // 网络 SIR：星形图
      var star = [[1,2,3,4],[0],[0],[0],[0]];
      var ns = networkSIR(star, 0.9, 0.3, [0], 30, { seed: 5 });
      chk('网络 SIR 扩散到叶子', ns.finalR >= 3, String(ns.finalR));
      chk('网络 SIR 历史完整', ns.history.length === 31);

      // 级联失效
      var nodes = [
        { load: 1, capacity: 2 },
        { load: 1, capacity: 2 },
        { load: 1, capacity: 1.5 },
        { load: 1, capacity: 5 }
      ];
      var adjC = [[1,2],[0,2],[0,1,3],[2]];
      var cf = cascadeFailure(nodes, adjC, [0]);
      chk('级联有失效', cf.cascadeSize >= 1, String(cf.cascadeSize));
      chk('级联比例在[0,1]', cf.cascadeRatio >= 0 && cf.cascadeRatio <= 1);

      // PageRank：中心节点排名最高
      var pr = pageRank(star);
      chk('PageRank 中心最高', pr.ranks[0] === Math.max.apply(null, pr.ranks), pr.ranks[0].toFixed(4));
      chk('PageRank 和为1', near(pr.ranks.reduce(function(a,b){return a+b;},0), 1, 1e-6));
      chk('PageRank 迭代收敛', pr.iterations < 200, String(pr.iterations));

      // 社区发现：两个三角
      var twoCliques = [
        [1,2], [0,2], [0,1],        // 团 1
        [4,5], [3,5], [3,4]          // 团 2
      ];
      var lpa = labelPropagation(twoCliques, { seed: 3 });
      chk('LPA 发现 2 个社区', lpa.numCommunities === 2, String(lpa.numCommunities));
      // 模块度应为正
      var mod = modularity(twoCliques, lpa.labels);
      chk('模块度为正', mod > 0, mod.toFixed(3));

      // 影响力最大化
      var imAdj = [[1,2],[3],[4],[],[],[]];
      var im = influenceMaximization(imAdj, 1);
      chk('影响力选中 0', im.seeds[0] === 0, String(im.seeds[0]));
      chk('覆盖率>0.5', im.coverage > 0.5, im.coverage.toFixed(2));

      // 连通性
      var conn = connectivity([[1],[0],[3],[2],[5],[4]]);
      chk('连通片数=3', conn.components === 3, String(conn.components));
      chk('最大片=2', conn.largestSize === 2);
      var conn2 = connectivity(star);
      chk('星形全连通', conn2.components === 1 && conn2.largestSize === 5);

      // 阈值模型：初始 2/6=33% 的参与度，逐级点燃更高阈值
      var th = [0.0, 0.2, 0.3, 0.4, 0.5, 0.6];
      var tm = thresholdModel(th, [0, 1]);
      chk('阈值模型产生雪崩', tm.finalCount > 2, String(tm.finalCount));
      chk('阈值模型最终全参与', tm.finalCount === 6, String(tm.finalCount));
      // 同样的阈值，只点燃一个人（16.7%）就熄火——这是 Granovetter 的临界点
      var tmWeak = thresholdModel(th, [0]);
      chk('初始参与不足则熄火', tmWeak.finalCount === 1, String(tmWeak.finalCount));
      // 极高阈值不扩散
      var thHigh = [0.9, 0.9, 0.9, 0.9];
      var tmHigh = thresholdModel(thHigh, [0]);
      chk('高阈值不扩散', tmHigh.finalCount === 1, String(tmHigh.finalCount));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.NetworkDynamics = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
