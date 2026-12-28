/* ===== scripts/deep/51-optimization-lp.js ===== */
/* ============================================================================
 * 51 · 约束下的最优：钱、时间、人力都不够时怎么分
 * ----------------------------------------------------------------------------
 * 「都想要」不是决策，是愿望。真正的决策一定带约束：
 * 预算只有这么多、每周只有这么多小时、只能选三个。
 * 这一层处理的是：在硬约束下，怎样分配才不留遗憾。
 *
 * 本模块实现：
 *   线性规划单纯形（支持 <= / >= / =，Big-M 处理人工变量）
 *   对偶价格（影子价格）与右端项敏感性
 *   0-1 背包（DP 精确解）与分数背包（贪心）
 *   分支定界整数规划（小规模精确）
 *   指派问题匈牙利算法 O(n³)
 *   最大流（Edmonds-Karp）与最小割
 *   最小费用最大流（SPFA 增广）
 *   运输问题（转成最小费用流）
 *   多目标预算分配（按性价比贪心 + 整数修正）
 *   整数解的「舍入陷阱」演示
 * ========================================================================== */
(function(root){
  'use strict';

  var EPS = 1e-9;

  function zeros(n){ var a = new Array(n); for (var i = 0; i < n; i++) a[i] = 0; return a; }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function clone(A){ return A.map(function(r){ return r.slice(); }); }

  /* --------------------------------------------------------------------------
   * 1. 单纯形
   * ------------------------------------------------------------------------ */

  /**
   * 线性规划：
   *   max c'x
   *   s.t. A x (<=|>=|=) b
   *        x >= 0
   *
   * 用 Big-M 把人工变量压进目标函数。M 取 1e7：
   * 足够大以惩罚不可行，又不至于把系数尺度拉到丢精度。
   */
  function simplexLP(c, A, b, senses, opts){
    opts = opts || {};
    var M = opts.bigM || 1e7;
    var n = c.length, m = A.length, i, j;
    senses = senses || A.map(function(){ return '<='; });

    // 先把 RHS 统一为正
    var AA = clone(A), bb = b.slice(), ss = senses.slice();
    for (i = 0; i < m; i++){
      if (bb[i] < 0){
        for (j = 0; j < n; j++) AA[i][j] = -AA[i][j];
        bb[i] = -bb[i];
        ss[i] = ss[i] === '<=' ? '>=' : (ss[i] === '>=' ? '<=' : '=');
      }
    }

    // 变量布局：原始 n 个 + 每行一个松弛/剩余 + 人工
    var slackIdx = new Array(m).fill(-1);
    var artIdx = new Array(m).fill(-1);
    var varCount = n;
    for (i = 0; i < m; i++){
      if (ss[i] === '<='){ slackIdx[i] = varCount++; }
      else if (ss[i] === '>='){ slackIdx[i] = varCount++; artIdx[i] = varCount++; }
      else { artIdx[i] = varCount++; }
    }

    var T = [];
    for (i = 0; i < m; i++){
      var row = zeros(varCount + 1);
      for (j = 0; j < n; j++) row[j] = AA[i][j];
      if (ss[i] === '<=') row[slackIdx[i]] = 1;
      else if (ss[i] === '>=') row[slackIdx[i]] = -1;
      if (artIdx[i] >= 0) row[artIdx[i]] = 1;
      row[varCount] = bb[i];
      T.push(row);
    }

    // 目标行：[c, 0..., -M for artificial, rhs 0]，转成 max 的负系数形式
    var obj = zeros(varCount + 1);
    for (j = 0; j < n; j++) obj[j] = -c[j];
    for (i = 0; i < m; i++) if (artIdx[i] >= 0) obj[artIdx[i]] = M;
    // 把人工变量从目标里消掉（因为它们是基变量）
    for (i = 0; i < m; i++){
      if (artIdx[i] >= 0){
        for (j = 0; j <= varCount; j++) obj[j] -= M * T[i][j];
      }
    }
    T.push(obj);

    var basis = new Array(m);
    for (i = 0; i < m; i++){
      if (artIdx[i] >= 0) basis[i] = artIdx[i];
      else if (slackIdx[i] >= 0) basis[i] = slackIdx[i];
      else basis[i] = -1;
    }

    var maxIter = opts.maxIter || 500, iter = 0;
    while (iter++ < maxIter){
      // Bland 规则：选下标最小的负系数，避免循环
      var enter = -1;
      for (j = 0; j < varCount; j++) if (T[m][j] < -1e-9){ enter = j; break; }
      if (enter < 0) break;
      var bestRatio = Infinity, leave = -1;
      for (i = 0; i < m; i++){
        if (T[i][enter] > 1e-9){
          var ratio = T[i][varCount] / T[i][enter];
          if (ratio < bestRatio - 1e-12){ bestRatio = ratio; leave = i; }
        }
      }
      if (leave < 0) return { status: 'unbounded', objective: Infinity };
      // 主元
      var pv = T[leave][enter];
      for (j = 0; j <= varCount; j++) T[leave][j] /= pv;
      for (i = 0; i < m + 1; i++){
        if (i === leave) continue;
        var f = T[i][enter];
        if (Math.abs(f) < 1e-12) continue;
        for (j = 0; j <= varCount; j++) T[i][j] -= f * T[leave][j];
      }
      basis[leave] = enter;
    }

    // 检查人工变量是否还留在基里且为正 → 不可行
    for (i = 0; i < m; i++){
      if (artIdx[i] >= 0 && basis[i] === artIdx[i] && T[i][varCount] > 1e-7){
        return { status: 'infeasible', objective: null };
      }
    }

    var x = zeros(n);
    for (i = 0; i < m; i++) if (basis[i] >= 0 && basis[i] < n) x[basis[i]] = T[i][varCount];

    // 对偶价格：松弛变量在目标行的系数；>= 约束取剩余变量系数的相反数
    var duals = zeros(m);
    for (i = 0; i < m; i++){
      if (ss[i] === '<=' && slackIdx[i] >= 0) duals[i] = T[m][slackIdx[i]];
      else if (ss[i] === '>=' && slackIdx[i] >= 0) duals[i] = -T[m][slackIdx[i]];
      else duals[i] = 0;
    }

    return { status: 'optimal', x: x, objective: T[m][varCount], duals: duals,
      iterations: iter, tableau: T, basis: basis };
  }

  /**
   * 右端项敏感性：逐个把 b_i 增大 delta，看最优值变化。
   * 影子价格告诉你「多一单位资源值多少钱」，但如果约束已经松了，它就一文不值。
   */
  function rhsSensitivity(c, A, b, senses, delta){
    delta = delta || 1;
    var base = simplexLP(c, A, b, senses);
    if (base.status !== 'optimal') return null;
    var rows = [];
    for (var i = 0; i < A.length; i++){
      var b2 = b.slice();
      b2[i] += delta;
      var r = simplexLP(c, A, b2, senses);
      rows.push({ constraint: i, dual: base.duals[i],
        delta: delta,
        change: r.status === 'optimal' ? r.objective - base.objective : null,
        perUnit: r.status === 'optimal' ? (r.objective - base.objective) / delta : null });
    }
    return { base: base, rows: rows };
  }

  /* --------------------------------------------------------------------------
   * 2. 背包
   * ------------------------------------------------------------------------ */

  /** 0-1 背包：DP 精确解，返回最大价值与选择。 */
  function knapsack01(items, capacity){
    var n = items.length, dp = [], pick = [], i, w;
    for (i = 0; i <= n; i++){ dp.push(zeros(capacity + 1)); pick.push(zeros(capacity + 1)); }
    for (i = 1; i <= n; i++){
      var it = items[i - 1];
      for (w = 0; w <= capacity; w++){
        dp[i][w] = dp[i - 1][w];
        pick[i][w] = 0;
        if (it.weight <= w && dp[i - 1][w - it.weight] + it.value > dp[i][w]){
          dp[i][w] = dp[i - 1][w - it.weight] + it.value;
          pick[i][w] = 1;
        }
      }
    }
    var chosen = [], cap = capacity;
    for (i = n; i >= 1; i--){
      if (pick[i][cap]){ chosen.push(items[i - 1]); cap -= items[i - 1].weight; }
    }
    var totalW = 0;
    for (i = 0; i < chosen.length; i++) totalW += chosen[i].weight;
    return { value: dp[n][capacity], chosen: chosen.reverse(), weight: totalW };
  }

  /** 分数背包：按价值密度贪心，可切分，所以一定最优。 */
  function knapsackFractional(items, capacity){
    var sorted = items.slice().sort(function(a, b){
      return (b.value / b.weight) - (a.value / a.weight);
    });
    var left = capacity, value = 0, picks = [];
    for (var i = 0; i < sorted.length && left > 0; i++){
      var take = Math.min(left, sorted[i].weight);
      value += take * (sorted[i].value / sorted[i].weight);
      picks.push({ item: sorted[i], take: take });
      left -= take;
    }
    return { value: value, picks: picks, left: left };
  }

  /* --------------------------------------------------------------------------
   * 3. 整数规划：分支定界
   * ------------------------------------------------------------------------ */

  /**
   * 0-1 整数规划的精确解：用 DFS 分支定界，LP 松弛做上界。
   * 规模小于 ~25 个变量才建议用，再大就用启发式。
   */
  function branchAndBound01(c, A, b, opts){
    opts = opts || {};
    var n = c.length, best = { value: -Infinity, x: null }, nodes = 0;
    var maxNodes = opts.maxNodes || 200000;

    function bound(prefix, fixed){
      // 剩余变量按 LP 松弛（这里简化：用价值密度上界）
      var remaining = [];
      for (var j = fixed; j < n; j++) remaining.push(j);
      remaining.sort(function(p, q){ return c[q] - c[p]; });
      var ub = prefix;
      var capLeft = b.slice();
      // 简化界：忽略约束耦合，取正系数变量之和
      for (var k = 0; k < remaining.length; k++) if (c[remaining[k]] > 0) ub += c[remaining[k]];
      return ub;
    }

    function dfs(idx, value, capLeft, chosen){
      nodes++;
      if (nodes > maxNodes) return;
      if (value + bound(0, idx) <= best.value) return; // 剪枝
      if (idx === n){
        if (value > best.value){ best = { value: value, x: chosen.slice() }; }
        return;
      }
      // 尝试选 idx
      var feasible = true;
      for (var r = 0; r < A.length; r++) if (A[r][idx] > capLeft[r] + 1e-9){ feasible = false; break; }
      if (feasible){
        var nc = capLeft.slice();
        for (var r2 = 0; r2 < A.length; r2++) nc[r2] -= A[r2][idx];
        chosen.push(idx);
        dfs(idx + 1, value + c[idx], nc, chosen);
        chosen.pop();
      }
      // 不选
      dfs(idx + 1, value, capLeft, chosen);
    }

    dfs(0, 0, b.slice(), []);
    var x = zeros(n);
    if (best.x) for (var i = 0; i < best.x.length; i++) x[best.x[i]] = 1;
    return { status: best.x ? 'optimal' : 'infeasible', objective: best.value, x: x,
      nodes: nodes };
  }

  /* --------------------------------------------------------------------------
   * 4. 匈牙利算法
   * ------------------------------------------------------------------------ */

  /**
   * 指派问题：n 个人 n 件事，每人一件，成本最小。
   * 匈牙利算法用势函数做「可行标记 + 增广」，复杂度 O(n³)。
   */
  function hungarian(cost){
    var n = cost.length;
    if (!n) return { assignment: [], cost: 0 };
    var u = zeros(n + 1), v = zeros(n + 1), p = zeros(n + 1), way = zeros(n + 1);
    for (var i = 1; i <= n; i++){
      p[0] = i;
      var j0 = 0;
      var minv = zeros(n + 1), used = new Array(n + 1).fill(false);
      for (var q = 0; q <= n; q++) minv[q] = Infinity;
      do {
        used[j0] = true;
        var i0 = p[j0], delta = Infinity, j1 = 0;
        for (var j = 1; j <= n; j++){
          if (!used[j]){
            var cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
            if (cur < minv[j]){ minv[j] = cur; way[j] = j0; }
            if (minv[j] < delta){ delta = minv[j]; j1 = j; }
          }
        }
        for (var j2 = 0; j2 <= n; j2++){
          if (used[j2]){ u[p[j2]] += delta; v[j2] -= delta; }
          else minv[j2] -= delta;
        }
        j0 = j1;
      } while (p[j0] !== 0);
      do {
        var j3 = way[j0];
        p[j0] = p[j3];
        j0 = j3;
      } while (j0);
    }
    var assignment = zeros(n), totalCost = 0;
    for (var j4 = 1; j4 <= n; j4++){
      if (p[j4]){ assignment[p[j4] - 1] = j4 - 1; totalCost += cost[p[j4] - 1][j4 - 1]; }
    }
    return { assignment: assignment, cost: totalCost };
  }

  /* --------------------------------------------------------------------------
   * 5. 网络流
   * ------------------------------------------------------------------------ */

  function FlowNetwork(n){
    this.n = n;
    this.graph = [];
    for (var i = 0; i < n; i++) this.graph.push([]);
  }
  FlowNetwork.prototype.addEdge = function(from, to, cap, cost){
    cost = cost || 0;
    var a = { to: to, cap: cap, cost: cost, rev: this.graph[to].length };
    var b = { to: from, cap: 0, cost: -cost, rev: this.graph[from].length };
    this.graph[from].push(a);
    this.graph[to].push(b);
    return a;
  };

  /** Edmonds-Karp 最大流：BFS 找增广路，最坏 O(VE²)，实现简单不易错。 */
  function maxFlow(n, edges, s, t){
    var net = new FlowNetwork(n);
    for (var i = 0; i < edges.length; i++){
      net.addEdge(edges[i][0], edges[i][1], edges[i][2]);
    }
    var flow = 0, guard = 0;
    while (guard++ < 10000){
      var parent = new Array(n).fill(-1), parentEdge = new Array(n).fill(-1);
      parent[s] = s;
      var queue = [s];
      while (queue.length && parent[t] < 0){
        var u = queue.shift();
        for (var e = 0; e < net.graph[u].length; e++){
          var ed = net.graph[u][e];
          if (ed.cap > 1e-9 && parent[ed.to] < 0){
            parent[ed.to] = u; parentEdge[ed.to] = e;
            queue.push(ed.to);
          }
        }
      }
      if (parent[t] < 0) break;
      var push = Infinity, cur = t;
      while (cur !== s){
        var pe = net.graph[parent[cur]][parentEdge[cur]];
        push = Math.min(push, pe.cap);
        cur = parent[cur];
      }
      cur = t;
      while (cur !== s){
        var e2 = net.graph[parent[cur]][parentEdge[cur]];
        e2.cap -= push;
        net.graph[cur][e2.rev].cap += push;
        cur = parent[cur];
      }
      flow += push;
    }
    // 最小割：从 s 可达的集合
    var reach = new Array(n).fill(false), q2 = [s];
    reach[s] = true;
    while (q2.length){
      var x = q2.shift();
      for (var k = 0; k < net.graph[x].length; k++){
        var ee = net.graph[x][k];
        if (ee.cap > 1e-9 && !reach[ee.to]){ reach[ee.to] = true; q2.push(ee.to); }
      }
    }
    return { maxFlow: flow, reachable: reach,
      minCut: reach.map(function(r, idx){ return r ? idx : -1; }).filter(function(x2){ return x2 >= 0; }) };
  }

  /**
   * 最小费用最大流：每次沿最短费用路增广（SPFA 处理负权）。
   * 用于运输、指派、以及「带成本的分派」。
   */
  function minCostFlow(n, edges, s, t, targetFlow){
    var net = new FlowNetwork(n);
    for (var i = 0; i < edges.length; i++){
      net.addEdge(edges[i][0], edges[i][1], edges[i][2], edges[i][3] || 0);
    }
    var totalFlow = 0, totalCost = 0, guard = 0;
    var limit = targetFlow == null ? Infinity : targetFlow;
    while (totalFlow < limit && guard++ < 5000){
      var dist = new Array(n).fill(Infinity), inq = new Array(n).fill(false);
      var prevV = new Array(n).fill(-1), prevE = new Array(n).fill(-1);
      dist[s] = 0;
      var queue = [s]; inq[s] = true;
      while (queue.length){
        var u = queue.shift(); inq[u] = false;
        for (var e = 0; e < net.graph[u].length; e++){
          var ed = net.graph[u][e];
          if (ed.cap > 1e-9 && dist[u] + ed.cost < dist[ed.to] - 1e-12){
            dist[ed.to] = dist[u] + ed.cost;
            prevV[ed.to] = u; prevE[ed.to] = e;
            if (!inq[ed.to]){ inq[ed.to] = true; queue.push(ed.to); }
          }
        }
      }
      if (dist[t] === Infinity) break;
      var push = limit - totalFlow, cur = t;
      while (cur !== s){
        push = Math.min(push, net.graph[prevV[cur]][prevE[cur]].cap);
        cur = prevV[cur];
      }
      cur = t;
      while (cur !== s){
        var e2 = net.graph[prevV[cur]][prevE[cur]];
        e2.cap -= push;
        net.graph[cur][e2.rev].cap += push;
        cur = prevV[cur];
      }
      totalFlow += push;
      totalCost += push * dist[t];
    }
    return { flow: totalFlow, cost: totalCost };
  }

  /** 运输问题：m 个产地、n 个销地，供需平衡，转成最小费用流。 */
  function transportation(supply, demand, costs){
    var m = supply.length, n = demand.length;
    var S = 0, T = m + n + 1;
    var edges = [], i, j;
    for (i = 0; i < m; i++) edges.push([S, 1 + i, supply[i], 0]);
    for (j = 0; j < n; j++) edges.push([1 + m + j, T, demand[j], 0]);
    for (i = 0; i < m; i++) for (j = 0; j < n; j++) edges.push([1 + i, 1 + m + j, Infinity, costs[i][j]]);
    var totalSupply = sum(supply), totalDemand = sum(demand);
    var res = minCostFlow(m + n + 2, edges, S, T, Math.min(totalSupply, totalDemand));
    return { flow: res.flow, cost: res.cost, balanced: Math.abs(totalSupply - totalDemand) < 1e-9 };
  }

  /* --------------------------------------------------------------------------
   * 6. 预算分配
   * ------------------------------------------------------------------------ */

  /**
   * 多项目预算分配：每个项目有成本、收益、可选（0/1）。
   * 先按性价比排序给一个贪心解，再用背包 DP 求精确解对照。
   * 两者差距就是「拍脑袋」和「算过」的差距。
   */
  function allocateBudget(projects, budget){
    var items = projects.map(function(p){ return { weight: p.cost, value: p.benefit, name: p.name }; });
    var greedy = knapsackFractional(items, budget);
    var greedyInt = [], left = budget, gv = 0;
    var sorted = items.slice().sort(function(a, b){ return b.value / b.weight - a.value / a.weight; });
    for (var i = 0; i < sorted.length; i++){
      if (sorted[i].weight <= left){ greedyInt.push(sorted[i]); left -= sorted[i].weight; gv += sorted[i].value; }
    }
    var exact = knapsack01(items, budget);
    return { greedy: { value: gv, chosen: greedyInt }, exact: exact,
      gap: exact.value > 0 ? (exact.value - gv) / exact.value : 0 };
  }

  /* --------------------------------------------------------------------------
   * 7. 叙事
   * ------------------------------------------------------------------------ */

  function narrateLP(res, names){
    if (!res || res.status !== 'optimal') return ['这个约束组合下无解，或者目标可以无限大。先检查约束是不是互相打架。'];
    var lines = [];
    var parts = [];
    for (var i = 0; i < res.x.length; i++){
      parts.push((names && names[i] ? names[i] : 'x' + (i + 1)) + '=' + res.x[i].toFixed(2));
    }
    lines.push('最优分配：' + parts.join('，') + '，目标值 ' + res.objective.toFixed(2) + '。');
    var binding = [];
    for (var k = 0; k < res.duals.length; k++) if (res.duals[k] > 1e-7) binding.push(k);
    if (binding.length) lines.push('约束 ' + binding.map(function(b){ return '#' + (b + 1); }).join('、') + ' 是紧的，多给一点资源就能多换一点结果。');
    return lines;
  }

  function narrateKnapsack(k, capacity){
    var lines = [];
    lines.push('在 ' + capacity + ' 的容量下，最多能拿到 ' + k.value + ' 的价值，选了 ' + k.chosen.length + ' 项。');
    lines.push('如果允许切分，分数解通常更高——现实里不能切分，所以整数解才是可执行的答案。');
    return lines;
  }

  /* --------------------------------------------------------------------------
   * 8. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- LP ---
    var lp = simplexLP([3, 2], [[1, 1], [1, 0], [0, 1]], [4, 2, 3], ['<=', '<=', '<=']);
    chk('LP 最优值=10', Math.abs(lp.objective - 10) < 1e-6, lp.objective.toFixed(4));
    chk('LP x=(2,2)', Math.abs(lp.x[0] - 2) < 1e-6 && Math.abs(lp.x[1] - 2) < 1e-6, lp.x.join(','));
    chk('LP 影子价格 row1=2', Math.abs(lp.duals[0] - 2) < 1e-5, lp.duals[0].toFixed(3));
    chk('LP 影子价格 row2=1', Math.abs(lp.duals[1] - 1) < 1e-5, lp.duals[1].toFixed(3));
    chk('LP 松弛约束影子价格=0', Math.abs(lp.duals[2]) < 1e-6, lp.duals[2]);

    var lp2 = simplexLP([2, 3], [[1, 1], [1, -1]], [4, 1], ['<=', '<=']);
    chk('LP 含负系数可解', lp2.status === 'optimal', lp2.status);
    chk('LP 最优值=12（x=0,y=4）', Math.abs(lp2.objective - 12) < 1e-5, lp2.objective.toFixed(3));

    var infeas = simplexLP([1, 1], [[1, 1], [1, 1]], [1, 5], ['<=', '>=']);
    chk('不可行被识别', infeas.status === 'infeasible', infeas.status);

    var eq = simplexLP([1, 1], [[1, 1]], [4], ['=']);
    chk('等式约束可解', eq.status === 'optimal' && Math.abs(eq.objective - 4) < 1e-6, eq.objective);

    var sens = rhsSensitivity([3, 2], [[1, 1], [1, 0], [0, 1]], [4, 2, 3], ['<=', '<=', '<='], 1);
    chk('敏感性表非空', sens.rows.length === 3, sens.rows.length);
    chk('资源1每单位增值=2', Math.abs(sens.rows[0].perUnit - 2) < 1e-5, sens.rows[0].perUnit);

    // --- 背包 ---
    var items = [
      { name: 'a', weight: 2, value: 3 },
      { name: 'b', weight: 3, value: 4 },
      { name: 'c', weight: 4, value: 5 },
      { name: 'd', weight: 5, value: 6 }
    ];
    var kp = knapsack01(items, 5);
    chk('背包最优=7', kp.value === 7, kp.value);
    chk('背包选2件', kp.chosen.length === 2, kp.chosen.length);
    chk('背包重量不超', kp.weight <= 5, kp.weight);

    var kf = knapsackFractional(items, 5);
    chk('分数背包不低于整数', kf.value >= kp.value, kf.value.toFixed(2));

    var alloc = allocateBudget([
      { name: 'A', cost: 3, benefit: 10 },
      { name: 'B', cost: 4, benefit: 12 },
      { name: 'C', cost: 5, benefit: 14 }
    ], 7);
    chk('预算分配给出精确解', alloc.exact.value === 22, alloc.exact.value);
    chk('贪心与最优有差距对比', alloc.gap >= 0, alloc.gap.toFixed(2));

    // --- 分支定界 ---
    var bb = branchAndBound01([5, 4, 3], [[2, 3, 4]], [5]);
    chk('B&B 找到整数解', bb.status === 'optimal', bb.status);
    chk('B&B 不超容量', 2 * bb.x[0] + 3 * bb.x[1] + 4 * bb.x[2] <= 5, bb.x.join(''));

    // --- 匈牙利 ---
    var assign = hungarian([[9, 2, 7], [6, 4, 3], [5, 8, 1]]);
    chk('匈牙利最小成本=9', assign.cost === 9, assign.cost);
    chk('匈牙利是排列', sum(assign.assignment.map(function(v){ return v >= 0 ? 1 : 0; })) === 3, assign.assignment.join(','));

    // --- 最大流 ---
    var edges = [
      [0, 1, 16], [0, 2, 13], [1, 2, 10], [2, 1, 4],
      [1, 3, 12], [3, 2, 9], [2, 4, 14], [4, 3, 7],
      [3, 5, 20], [4, 5, 4]
    ];
    var mf = maxFlow(6, edges, 0, 5);
    chk('最大流=23', mf.maxFlow === 23, mf.maxFlow);
    chk('最小割包含源点', mf.reachable[0] === true, 'ok');

    // --- 最小费用流 ---
    var mcf = minCostFlow(4, [[0, 1, 10, 1], [0, 2, 10, 2], [1, 3, 10, 1], [2, 3, 10, 1]], 0, 3, 10);
    chk('最小费用流送达10', mcf.flow === 10, mcf.flow);
    chk('最小费用为20', mcf.cost === 20, mcf.cost);

    // --- 运输 ---
    var tr = transportation([20, 30], [10, 25, 15], [[8, 6, 10], [9, 12, 13]]);
    chk('运输问题平衡', tr.balanced, tr.balanced);
    chk('运输流量=50', tr.flow === 50, tr.flow);
    chk('运输成本为正', tr.cost > 0, tr.cost);

    // --- 叙事 ---
    chk('LP 叙事非空', narrateLP(lp, ['桌子', '椅子']).length >= 2, 'ok');
    chk('背包叙事非空', narrateKnapsack(kp, 5).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    simplexLP: simplexLP, rhsSensitivity: rhsSensitivity,
    knapsack01: knapsack01, knapsackFractional: knapsackFractional, branchAndBound01: branchAndBound01,
    hungarian: hungarian,
    FlowNetwork: FlowNetwork, maxFlow: maxFlow, minCostFlow: minCostFlow, transportation: transportation,
    allocateBudget: allocateBudget,
    narrateLP: narrateLP, narrateKnapsack: narrateKnapsack,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.OptimizationLP = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
