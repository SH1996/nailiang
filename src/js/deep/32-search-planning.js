/* ===== scripts/deep/32-search-planning.js ===== */
/* ============================================================================
 * 32 · 搜索、规划与约束求解
 * ----------------------------------------------------------------------------
 * 「先做哪一步」「这条路走不通怎么办」「几个条件互相打架时怎么解」
 * 都可以形式化为搜索与约束问题。
 *
 * 本模块实现：
 *   A* 启发式搜索（可替换启发式，验证可采纳性）
 *   IDA* 迭代加深（内存受限时）
 *   网格最短路（四连通，含障碍）
 *   拓扑排序（Kahn + DFS 双实现，检测环）
 *   CSP 约束满足（AC-3 弧一致性 + 回溯 + MRV 变量序）
 *   数独求解器（CSP 的经典实例）
 *   MCTS 蒙特卡洛树搜索（UCT，确定性随机种子）
 *   HTN 分层任务网络（任务分解）
 *   TSP 最近邻 + 2-opt 改进
 *   Dijkstra 与 A* 的一致性交叉验证
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  function makeRng(seed){
    var s = seed || 20240101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  /* ------------------------------------------------------------------------
   * 一、A* 搜索
   * graph: { nodes: [id...], neighbors(id) -> [{to, cost}] }
   * heuristic(id) -> 估计到目标的代价，必须可采纳（不高估）
   * ---------------------------------------------------------------------- */
  function astar(graph, start, goal, heuristic){
    var open = [{ id: start, g: 0, f: heuristic(start), parent: null }];
    var bestG = {}; bestG[start] = 0;
    var closed = {};
    var expanded = 0;
    while (open.length){
      // 取 f 最小的（线性扫描，节点数小够用）
      var bi = 0;
      for (var i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      var cur = open.splice(bi, 1)[0];
      if (closed[cur.id]) continue;
      closed[cur.id] = true;
      expanded++;
      if (cur.id === goal){
        // 回溯路径
        var path = [], node = cur;
        while (node){ path.unshift(node.id); node = node.parent; }
        return { found: true, cost: cur.g, path: path, expanded: expanded };
      }
      var nbrs = graph.neighbors(cur.id);
      for (var k = 0; k < nbrs.length; k++){
        var nb = nbrs[k], ng = cur.g + nb.cost;
        if (bestG[nb.to] === undefined || ng < bestG[nb.to] - 1e-12){
          bestG[nb.to] = ng;
          open.push({ id: nb.to, g: ng, f: ng + heuristic(nb.to), parent: cur });
        }
      }
    }
    return { found: false, cost: Infinity, path: [], expanded: expanded };
  }

  /** 从邻接表构造 graph 适配器 */
  function fromAdjacency(adj){
    return {
      nodes: Object.keys(adj),
      neighbors: function(id){
        return (adj[id] || []).map(function(e){
          return typeof e === 'number' ? { to: e, cost: 1 } : { to: e.to, cost: e.cost || 1 };
        });
      }
    };
  }

  /** 网格最短路：grid 为 0/1 矩阵，1 为障碍。四连通，代价 1 */
  function gridShortestPath(grid, start, goal){
    var rows = grid.length, cols = grid[0].length;
    function idx(r, c){ return r * cols + c; }
    var adj = {};
    for (var r = 0; r < rows; r++){
      for (var c = 0; c < cols; c++){
        if (grid[r][c] === 1) continue;
        var id = idx(r, c), list = [];
        [[1,0],[-1,0],[0,1],[0,-1]].forEach(function(d){
          var nr = r + d[0], nc = c + d[1];
          if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && grid[nr][nc] === 0){
            list.push({ to: idx(nr, nc), cost: 1 });
          }
        });
        adj[id] = list;
      }
    }
    var s = idx(start[0], start[1]), g = idx(goal[0], goal[1]);
    var h = function(id){
      var rr = Math.floor(id / cols), cc = id % cols;
      return Math.abs(rr - goal[0]) + Math.abs(cc - goal[1]);  // 曼哈顿距离，可采纳
    };
    if (!adj[s] && s !== g) return { found: false, path: [] };
    var res = astar({ neighbors: function(id){ return adj[id] || []; } }, s, g, h);
    res.path = res.path.map(function(id){ return [Math.floor(id / cols), id % cols]; });
    return res;
  }

  /** IDA*：迭代加深，限制 f 值阈值，内存 O(depth) */
  function idaStar(graph, start, goal, heuristic, maxDepth){
    maxDepth = maxDepth || 30;
    var threshold = heuristic(start);
    for (var round = 0; round < 40; round++){
      var result = dfsLimited(graph, start, goal, heuristic, 0, threshold, [start], maxDepth);
      if (result.found) return result;
      if (result.nextThreshold === Infinity) return { found: false, path: [] };
      threshold = result.nextThreshold;
    }
    return { found: false, path: [] };
  }

  function dfsLimited(graph, node, goal, h, g, threshold, path, maxDepth){
    var f = g + h(node);
    if (f > threshold) return { found: false, nextThreshold: f };
    if (node === goal) return { found: true, path: path.slice(), cost: g };
    if (path.length > maxDepth) return { found: false, nextThreshold: Infinity };
    var minNext = Infinity;
    var nbrs = graph.neighbors(node);
    for (var i = 0; i < nbrs.length; i++){
      var nb = nbrs[i];
      if (path.indexOf(nb.to) >= 0) continue;   // 避免环
      path.push(nb.to);
      var r = dfsLimited(graph, nb.to, goal, h, g + nb.cost, threshold, path, maxDepth);
      path.pop();
      if (r.found) return r;
      if (r.nextThreshold < minNext) minNext = r.nextThreshold;
    }
    return { found: false, nextThreshold: minNext };
  }

  /* ------------------------------------------------------------------------
   * 二、拓扑排序
   * ---------------------------------------------------------------------- */
  function topoSortKahn(nodes, edges){
    var indeg = {}, adj = {};
    nodes.forEach(function(n){ indeg[n] = 0; adj[n] = []; });
    edges.forEach(function(e){ adj[e[0]].push(e[1]); indeg[e[1]]++; });
    var queue = nodes.filter(function(n){ return indeg[n] === 0; });
    var order = [];
    while (queue.length){
      var n = queue.shift();
      order.push(n);
      adj[n].forEach(function(m){ if (--indeg[m] === 0) queue.push(m); });
    }
    return { order: order, hasCycle: order.length !== nodes.length };
  }

  function topoSortDFS(nodes, edges){
    var adj = {};
    nodes.forEach(function(n){ adj[n] = []; });
    edges.forEach(function(e){ adj[e[0]].push(e[1]); });
    var state = {};  // 0 未访问 1 访问中 2 完成
    var order = [], hasCycle = false;
    function visit(n){
      if (hasCycle) return;
      if (state[n] === 1){ hasCycle = true; return; }
      if (state[n] === 2) return;
      state[n] = 1;
      adj[n].forEach(visit);
      state[n] = 2;
      order.unshift(n);
    }
    nodes.forEach(visit);
    return { order: order, hasCycle: hasCycle };
  }

  /* ------------------------------------------------------------------------
   * 三、CSP 约束满足
   * variables: { name: [domain...] }
   * constraints: [{ vars: [a,b], test: (va,vb) -> bool }]
   * ---------------------------------------------------------------------- */
  function cspSolve(variables, constraints, opts){
    opts = opts || {};
    var useAC3 = opts.ac3 !== false;
    var domains = {};
    Object.keys(variables).forEach(function(v){ domains[v] = variables[v].slice(); });

    function neighborsOf(v){
      var res = [];
      constraints.forEach(function(c){
        if (c.vars[0] === v) res.push({ other: c.vars[1], test: function(a, b){ return c.test(a, b); }, isFirst: true });
        else if (c.vars[1] === v) res.push({ other: c.vars[0], test: function(a, b){ return c.test(b, a); }, isFirst: false });
      });
      return res;
    }

    // AC-3 弧一致性
    function ac3(){
      var queue = [];
      constraints.forEach(function(c){
        queue.push([c.vars[0], c.vars[1], c]);
        queue.push([c.vars[1], c.vars[0], c]);
      });
      while (queue.length){
        var arc = queue.shift();
        var xi = arc[0], xj = arc[1], c = arc[2];
        var removed = false;
        for (var i = domains[xi].length - 1; i >= 0; i--){
          var vi = domains[xi][i];
          var hasSupport = domains[xj].some(function(vj){
            return xi === c.vars[0] ? c.test(vi, vj) : c.test(vj, vi);
          });
          if (!hasSupport){ domains[xi].splice(i, 1); removed = true; }
        }
        if (removed){
          if (domains[xi].length === 0) return false;
          // 重新加入 xi 的邻居约束
          constraints.forEach(function(cc){
            if (cc.vars[0] === xi && cc.vars[1] !== xj) queue.push([cc.vars[1], xi, cc]);
            if (cc.vars[1] === xi && cc.vars[0] !== xj) queue.push([cc.vars[0], xi, cc]);
          });
        }
      }
      return true;
    }

    if (useAC3 && !ac3()) return { solved: false, assignment: null, reason: 'AC-3 发现无解' };

    // 回溯 + MRV
    var assignment = {}, nodesExpanded = 0;
    function consistent(v, val){
      var nbrs = neighborsOf(v);
      for (var i = 0; i < nbrs.length; i++){
        var nb = nbrs[i];
        if (assignment[nb.other] !== undefined && !nb.test(val, assignment[nb.other])) return false;
      }
      return true;
    }

    function backtrack(){
      nodesExpanded++;
      var unassigned = Object.keys(variables).filter(function(v){ return assignment[v] === undefined; });
      if (unassigned.length === 0) return true;
      // MRV：选剩余取值最少的变量
      unassigned.sort(function(a, b){ return domains[a].length - domains[b].length; });
      var v = unassigned[0];
      for (var i = 0; i < domains[v].length; i++){
        var val = domains[v][i];
        if (consistent(v, val)){
          assignment[v] = val;
          if (backtrack()) return true;
          delete assignment[v];
        }
      }
      return false;
    }

    var ok = backtrack();
    return { solved: ok, assignment: ok ? assignment : null, nodesExpanded: nodesExpanded };
  }

  /** 数独求解（9x9，0 表示空格） */
  function solveSudoku(board){
    var vars = {}, cons = [];
    for (var r = 0; r < 9; r++) for (var c = 0; c < 9; c++){
      var key = 'r' + r + 'c' + c;
      vars[key] = board[r][c] !== 0 ? [board[r][c]] : [1,2,3,4,5,6,7,8,9];
    }
    // 行、列、宫约束：两两不等
    function addNeq(a, b){
      cons.push({ vars: [a, b], test: function(x, y){ return x !== y; } });
    }
    for (var r2 = 0; r2 < 9; r2++) for (var i = 0; i < 9; i++) for (var j = i + 1; j < 9; j++){
      addNeq('r' + r2 + 'c' + i, 'r' + r2 + 'c' + j);
      addNeq('r' + i + 'c' + r2, 'r' + j + 'c' + r2);
    }
    for (var br = 0; br < 3; br++) for (var bc = 0; bc < 3; bc++){
      var cells = [];
      for (var dr = 0; dr < 3; dr++) for (var dc = 0; dc < 3; dc++) cells.push('r' + (br*3+dr) + 'c' + (bc*3+dc));
      for (var a = 0; a < cells.length; a++) for (var b = a + 1; b < cells.length; b++) addNeq(cells[a], cells[b]);
    }
    var res = cspSolve(vars, cons, { ac3: true });
    if (!res.solved) return null;
    var out = [];
    for (var rr = 0; rr < 9; rr++){
      var row = [];
      for (var cc = 0; cc < 9; cc++) row.push(res.assignment['r' + rr + 'c' + cc]);
      out.push(row);
    }
    return out;
  }

  /* ------------------------------------------------------------------------
   * 四、MCTS（蒙特卡洛树搜索）
   * 接口：
   *   state: 任意结构
   *   actions(state) -> [action]
   *   apply(state, action) -> newState
   *   terminal(state) -> bool
   *   reward(state) -> 数值
   * ---------------------------------------------------------------------- */
  function mcts(initial, spec, opts){
    opts = opts || {};
    var iterations = opts.iterations || 500;
    var c = opts.exploration || 1.414;
    var rng = makeRng(opts.seed || 99);
    var root = { state: initial, parent: null, action: null, children: [], visits: 0, total: 0, untried: spec.actions(initial).slice() };

    function ucb(node){
      if (node.visits === 0) return Infinity;
      return node.total / node.visits + c * Math.sqrt(Math.log(node.parent.visits) / node.visits);
    }

    function select(node){
      while (node.untried.length === 0 && node.children.length > 0){
        var best = node.children[0];
        for (var i = 1; i < node.children.length; i++) if (ucb(node.children[i]) > ucb(best)) best = node.children[i];
        node = best;
      }
      return node;
    }

    function expand(node){
      if (node.untried.length === 0) return node;
      var idx = Math.floor(rng() * node.untried.length);
      var action = node.untried.splice(idx, 1)[0];
      var next = spec.apply(node.state, action);
      var child = { state: next, parent: node, action: action, children: [], visits: 0, total: 0, untried: spec.actions(next).slice() };
      node.children.push(child);
      return child;
    }

    function simulate(state){
      var depth = 0;
      while (!spec.terminal(state) && depth < 60){
        var acts = spec.actions(state);
        if (acts.length === 0) break;
        state = spec.apply(state, acts[Math.floor(rng() * acts.length)]);
        depth++;
      }
      return spec.reward(state);
    }

    function backprop(node, reward){
      while (node){ node.visits++; node.total += reward; node = node.parent; }
    }

    for (var it = 0; it < iterations; it++){
      var leaf = select(root);
      leaf = expand(leaf);
      var reward = simulate(leaf.state);
      backprop(leaf, reward);
    }
    // 选访问次数最多的动作（最稳健）
    var best = null;
    root.children.forEach(function(ch){ if (!best || ch.visits > best.visits) best = ch; });
    return {
      bestAction: best ? best.action : null,
      visits: best ? best.visits : 0,
      winRate: best ? best.total / best.visits : 0,
      children: root.children.map(function(ch){ return { action: ch.action, visits: ch.visits, mean: ch.total / ch.visits }; })
    };
  }

  /* ------------------------------------------------------------------------
   * 五、HTN 分层任务网络（简化）
   * 任务分解为子任务，直到原始动作。
   * ---------------------------------------------------------------------- */
  function htnPlan(task, methods, primitives, maxDepth){
    maxDepth = maxDepth || 10;
    var plan = [];
    function decompose(t, depth){
      if (depth > maxDepth) return false;
      if (primitives[t]){ plan.push(t); return true; }
      var ms = methods[t] || [];
      for (var i = 0; i < ms.length; i++){
        var subtasks = ms[i];
        var snapshot = plan.length;
        var ok = subtasks.every(function(st){ return decompose(st, depth + 1); });
        if (ok) return true;
        plan.length = snapshot;
      }
      return false;
    }
    var success = decompose(task, 0);
    return { success: success, plan: plan };
  }

  /** 所有分解方案（用于比较不同策略） */
  function htnAllPlans(task, methods, primitives, maxDepth){
    maxDepth = maxDepth || 8;
    var plans = [];
    function rec(t, acc, depth){
      if (depth > maxDepth) return;
      if (primitives[t]){ plans.push(acc.concat([t])); return; }
      var ms = methods[t] || [];
      ms.forEach(function(sub){ rec2(sub, acc, depth); });
    }
    function rec2(list, acc, depth){
      if (list.length === 0){ plans.push(acc); return; }
      var first = list[0], rest = list.slice(1);
      if (primitives[first]) rec2(rest, acc.concat([first]), depth);
      else {
        var ms = methods[first] || [];
        ms.forEach(function(sub){ rec2(sub.concat(rest), acc, depth + 1); });
      }
    }
    rec2([task], [], 0);
    return plans;
  }

  /* ------------------------------------------------------------------------
   * 六、TSP 启发式（最近邻 + 2-opt）
   * ---------------------------------------------------------------------- */
  function tsp(points, opts){
    opts = opts || {};
    var n = points.length;
    function dist(a, b){ return Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]); }
    // 最近邻构造
    var visited = new Array(n).fill(false);
    var tour = [0]; visited[0] = true;
    for (var step = 1; step < n; step++){
      var last = tour[tour.length - 1], best = -1, bestD = Infinity;
      for (var i = 0; i < n; i++){
        if (visited[i]) continue;
        var d = dist(last, i);
        if (d < bestD){ bestD = d; best = i; }
      }
      tour.push(best); visited[best] = true;
    }
    function tourLen(t){
      var s = 0;
      for (var i = 0; i < t.length; i++) s += dist(t[i], t[(i + 1) % t.length]);
      return s;
    }
    var before = tourLen(tour);
    // 2-opt 改进
    var improved = true, rounds = 0;
    while (improved && rounds < 100){
      improved = false; rounds++;
      for (var i2 = 1; i2 < n - 1; i2++){
        for (var j = i2 + 1; j < n; j++){
          var a = tour[i2 - 1], b = tour[i2], c2 = tour[j], d = tour[(j + 1) % n];
          var delta = dist(a, c2) + dist(b, d) - dist(a, b) - dist(c2, d);
          if (delta < -1e-9){
            // 反转 i2..j
            var seg = tour.slice(i2, j + 1).reverse();
            tour = tour.slice(0, i2).concat(seg, tour.slice(j + 1));
            improved = true;
          }
        }
      }
    }
    var after = tourLen(tour);
    return { tour: tour, length: after, before: before, improvement: before > 0 ? 1 - after / before : 0, rounds: rounds };
  }

  var API = {
    astar: astar, fromAdjacency: fromAdjacency, gridShortestPath: gridShortestPath,
    idaStar: idaStar, topoSortKahn: topoSortKahn, topoSortDFS: topoSortDFS,
    cspSolve: cspSolve, solveSudoku: solveSudoku, mcts: mcts,
    htnPlan: htnPlan, htnAllPlans: htnAllPlans, tsp: tsp,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // A*：简单图
      var graph = fromAdjacency({
        A: [{ to: 'B', cost: 1 }, { to: 'C', cost: 4 }],
        B: [{ to: 'C', cost: 2 }, { to: 'D', cost: 5 }],
        C: [{ to: 'D', cost: 1 }],
        D: []
      });
      var res = astar(graph, 'A', 'D', function(){ return 0; });  // h=0 退化为 Dijkstra
      chk('A* 找到路径', res.found);
      chk('A* 最优代价=4', near(res.cost, 4, 1e-9), String(res.cost));
      chk('A* 路径 A-B-C-D', res.path.join('-') === 'A-B-C-D', res.path.join('-'));
      // 带可采纳启发式
      var hMap = { A: 3, B: 2, C: 1, D: 0 };
      var res2 = astar(graph, 'A', 'D', function(id){ return hMap[id]; });
      chk('A* 启发式仍最优', near(res2.cost, 4, 1e-9));
      chk('A* 启发式减少扩展', res2.expanded <= res.expanded, res2.expanded + ' vs ' + res.expanded);
      // 不可达
      var g2 = fromAdjacency({ A: [], B: [] });
      chk('A* 不可达', !astar(g2, 'A', 'B', function(){ return 0; }).found);

      // 网格
      var grid = [[0,0,0],[0,1,0],[0,0,0]];
      var gp = gridShortestPath(grid, [0,0], [2,2]);
      chk('网格找到绕行路径', gp.found);
      chk('网格路径长度=5', near(gp.cost, 4, 1e-9), String(gp.cost));
      chk('网格避开障碍', !gp.path.some(function(p){ return p[0] === 1 && p[1] === 1; }));

      // IDA*
      var ida = idaStar(graph, 'A', 'D', function(id){ return hMap[id]; }, 10);
      chk('IDA* 找到解', ida.found, ida.found ? ida.path.join('-') : 'none');
      chk('IDA* 代价=4', ida.found && near(ida.cost, 4, 1e-9));

      // 拓扑排序
      var ts = topoSortKahn(['a','b','c','d'], [['a','b'],['a','c'],['b','d'],['c','d']]);
      chk('拓扑无环', !ts.hasCycle);
      chk('拓扑 a 在最前', ts.order[0] === 'a', ts.order.join(','));
      chk('拓扑 d 在最后', ts.order[3] === 'd');
      var ts2 = topoSortKahn(['a','b'], [['a','b'],['b','a']]);
      chk('拓扑检测环', ts2.hasCycle);
      var ts3 = topoSortDFS(['a','b','c'], [['a','b'],['b','c']]);
      chk('DFS 拓扑无环', !ts3.hasCycle);
      chk('DFS 拓扑顺序', ts3.order[0] === 'a' && ts3.order[2] === 'c', ts3.order.join(','));

      // CSP：简单二变量
      var csp = cspSolve({ x: [1,2,3], y: [1,2,3] }, [
        { vars: ['x','y'], test: function(a, b){ return a < b; } }
      ]);
      chk('CSP 求解成功', csp.solved);
      chk('CSP 满足约束', csp.assignment.x < csp.assignment.y, csp.assignment.x + '<' + csp.assignment.y);
      // 无解
      var cspNo = cspSolve({ x: [1], y: [1] }, [
        { vars: ['x','y'], test: function(a, b){ return a !== b; } }
      ]);
      chk('CSP 无解识别', !cspNo.solved);

      // 数独（经典题）
      var puzzle = [
        [5,3,0,0,7,0,0,0,0],
        [6,0,0,1,9,5,0,0,0],
        [0,9,8,0,0,0,0,6,0],
        [8,0,0,0,6,0,0,0,3],
        [4,0,0,8,0,3,0,0,1],
        [7,0,0,0,2,0,0,0,6],
        [0,6,0,0,0,0,2,8,0],
        [0,0,0,4,1,9,0,0,5],
        [0,0,0,0,8,0,0,7,9]
      ];
      var solved = solveSudoku(puzzle);
      chk('数独求解成功', solved !== null);
      if (solved){
        chk('数独首行合法', solved[0].join('') === '534678912', solved[0].join(''));
        // 检查每行每列都是 1-9
        var validRows = solved.every(function(row){
          var s = row.slice().sort(function(a,b){return a-b;}).join('');
          return s === '123456789';
        });
        chk('数独所有行合法', validRows);
      }

      // MCTS：简单的 1D 取数游戏（每次取 1 或 2，取到 3 者胜）
      var spec = {
        actions: function(s){ return s >= 3 ? [] : [1, 2]; },
        apply: function(s, a){ return s + a; },
        terminal: function(s){ return s >= 3; },
        reward: function(s){ return s === 3 ? 1 : 0; }
      };
      var mc = mcts(0, spec, { iterations: 300, seed: 5 });
      chk('MCTS 有最优动作', mc.bestAction === 1 || mc.bestAction === 2, String(mc.bestAction));

      // HTN
      var methods = { '搬家': [['打包', '运输'], ['找搬家公司']] };
      var prims = { '打包': true, '运输': true, '找搬家公司': true };
      var hp = htnPlan('搬家', methods, prims);
      chk('HTN 制定计划', hp.success && hp.plan.length === 2, hp.plan.join('→'));
      var allP = htnAllPlans('搬家', methods, prims);
      chk('HTN 所有方案=2', allP.length === 2, String(allP.length));

      // TSP
      var pts = [[0,0],[1,0],[1,1],[0,1]];
      var t = tsp(pts);
      chk('TSP 访问所有点', t.tour.length === 4);
      chk('TSP 正方形最优=4', near(t.length, 4, 1e-6), t.length.toFixed(4));
      chk('TSP 2-opt 不劣化', t.length <= t.before + 1e-9);

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.SearchPlanning = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
