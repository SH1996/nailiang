/* ===== scripts/deep/22-graph.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 22 层：图论与网络分析  GraphAnalysis
 * ----------------------------------------------------------------------------
 * 决策情境是一张网：因素互相影响，路径互相交织。图论工具帮我们看清结构：
 *   1. 图表示：邻接表 / 邻接矩阵（有向/无向、加权）
 *   2. 最短路径：Dijkstra（非负权）、Floyd-Warshall（全对）、Bellman-Ford（负权）
 *   3. 中心性：度中心性、介数中心性（Brandes 算法）、接近中心性、特征向量中心性
 *   4. 连通性：强连通分量（Tarjan）、弱连通分量
 *   5. 环检测与拓扑排序
 *   6. 网络密度与聚类系数
 *
 * 用在决策上：找出因果网络里的「关键枢纽」（介数高的因素）——那些牵一发而动全身
 * 的杠杆点；找出「最短干预路径」——用最小代价改变局面的切入点。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function GraphAnalysis(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  var INF = Infinity;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }

  function Graph(n, directed){
    this.n = n; this.directed = directed !== false;
    this.adj = [];
    for (var i = 0; i < n; i++) this.adj.push([]); // [{to, w}]
  }
  Graph.prototype.addEdge = function(u, v, w){
    w = w === undefined ? 1 : w;
    this.adj[u].push({ to:v, w:w });
    if (!this.directed) this.adj[v].push({ to:u, w:w });
    return this;
  };
  Graph.prototype.neighbors = function(u){ return this.adj[u].map(function(e){ return e.to; }); };

  /** Dijkstra 单源最短路径（二叉堆用简单数组实现，规模小够用） */
  Graph.prototype.dijkstra = function(src){
    var dist = new Array(this.n).fill(INF), visited = new Array(this.n).fill(false);
    dist[src] = 0;
    for (var iter = 0; iter < this.n; iter++){
      var u = -1, best = INF;
      for (var i = 0; i < this.n; i++) if (!visited[i] && dist[i] < best){ best = dist[i]; u = i; }
      if (u < 0) break;
      visited[u] = true;
      var self = this;
      this.adj[u].forEach(function(e){
        if (!visited[e.to] && dist[u] + e.w < dist[e.to]) dist[e.to] = dist[u] + e.w;
      });
    }
    return dist;
  };

  /** Floyd-Warshall 全对最短路径 */
  Graph.prototype.floydWarshall = function(){
    var n = this.n, D = [];
    for (var i = 0; i < n; i++){ D[i] = []; for (var j = 0; j < n; j++) D[i][j] = i===j ? 0 : INF; }
    for (var a = 0; a < n; a++) this.adj[a].forEach(function(e){ if (e.w < D[a][e.to]) D[a][e.to] = e.w; });
    for (var k = 0; k < n; k++)
      for (var i2 = 0; i2 < n; i2++)
        for (var j2 = 0; j2 < n; j2++)
          if (D[i2][k] + D[k][j2] < D[i2][j2]) D[i2][j2] = D[i2][k] + D[k][j2];
    return D;
  };

  /** Bellman-Ford：支持负权，检测负环 */
  Graph.prototype.bellmanFord = function(src){
    var n = this.n, dist = new Array(n).fill(INF);
    dist[src] = 0;
    var edges = [];
    for (var u = 0; u < n; u++) this.adj[u].forEach(function(e){ edges.push({u:u,v:e.to,w:e.w}); });
    for (var it = 0; it < n-1; it++){
      var changed = false;
      edges.forEach(function(e){ if (dist[e.u] !== INF && dist[e.u] + e.w < dist[e.v]){ dist[e.v] = dist[e.u]+e.w; changed = true; } });
      if (!changed) break;
    }
    var negCycle = false;
    edges.forEach(function(e){ if (dist[e.u] !== INF && dist[e.u]+e.w < dist[e.v]) negCycle = true; });
    return { dist: dist, negativeCycle: negCycle };
  };

  /** 度中心性 */
  Graph.prototype.degreeCentrality = function(){
    return this.adj.map(function(neis, i){ return neis.length / (this.n - 1 || 1); }, this);
  };

  /** 接近中心性：1/平均最短距离 */
  Graph.prototype.closenessCentrality = function(){
    var self = this;
    return this.adj.map(function(_, i){
      var d = self.dijkstra(i), s = 0, reachable = 0;
      d.forEach(function(v, j){ if (j !== i && v < INF){ s += v; reachable++; } });
      return reachable > 0 ? reachable / s : 0;
    });
  };

  /** 介数中心性（Brandes 算法，无权图简化版） */
  Graph.prototype.betweennessCentrality = function(){
    var n = this.n, C = new Array(n).fill(0);
    for (var s = 0; s < n; s++){
      var S = [], P = [], sigma = new Array(n).fill(0), d = new Array(n).fill(-1);
      sigma[s] = 1; d[s] = 0;
      var Q = [s];
      while (Q.length){
        var v = Q.shift(); S.push(v);
        this.adj[v].forEach(function(e){
          if (d[e.to] < 0){ d[e.to] = d[v]+1; Q.push(e.to); }
          if (d[e.to] === d[v]+1){ sigma[e.to] += sigma[v]; P[e.to] = P[e.to] || []; P[e.to].push(v); }
        });
      }
      var delta = new Array(n).fill(0);
      while (S.length){
        var w = S.pop();
        (P[w] || []).forEach(function(v){ delta[v] += (sigma[v]/sigma[w]) * (1 + delta[w]); });
        if (w !== s) C[w] += delta[w];
      }
    }
    // 归一化（无向图除以2）
    var scale = this.directed ? 1 : 2;
    return C.map(function(v){ return v / scale; });
  };

  /** 特征向量中心性（幂迭代） */
  Graph.prototype.eigenvectorCentrality = function(damping){
    // 带阻尼的幂迭代（PageRank 式）：x = d·A·x + (1-d)/n
    // 纯幂迭代在二分图/周期图上会振荡不收敛（如星形图中心与叶子交替占优），
    // 加阻尼后转移矩阵变为本原矩阵，对任意图都收敛——这是工程上的必要修正。
    var n = this.n, d = damping === undefined ? 0.85 : damping;
    var x = new Array(n).fill(1/n);
    for (var it = 0; it < 300; it++){
      var y = new Array(n).fill((1-d)/n);
      for (var u = 0; u < n; u++) this.adj[u].forEach(function(e){ y[e.to] += d * x[u]; });
      var norm = y.reduce(function(s,v){ return s+v; },0) || 1;
      var xn = y.map(function(v){ return v/norm; });
      var diff = xn.reduce(function(s,v,i){ return s+Math.abs(v-x[i]); },0);
      x = xn;
      if (diff < 1e-11) break;
    }
    return x;
  };

  /** Tarjan 强连通分量 */
  Graph.prototype.scc = function(){
    var n = this.n, index = 0, stack = [], onStack = new Array(n).fill(false);
    var idx = new Array(n).fill(-1), low = new Array(n).fill(-1), comps = [];
    var self = this;
    function strong(v){
      idx[v] = low[v] = index++; stack.push(v); onStack[v] = true;
      self.adj[v].forEach(function(e){
        var w = e.to;
        if (idx[w] < 0){ strong(w); low[v] = Math.min(low[v], low[w]); }
        else if (onStack[w]) low[v] = Math.min(low[v], idx[w]);
      });
      if (low[v] === idx[v]){
        var comp = [], w;
        do { w = stack.pop(); onStack[w] = false; comp.push(w); } while (w !== v);
        comps.push(comp);
      }
    }
    for (var v = 0; v < n; v++) if (idx[v] < 0) strong(v);
    return comps;
  };

  /** 拓扑排序（Kahn），若有环返回 null */
  Graph.prototype.topologicalSort = function(){
    var n = this.n, indeg = new Array(n).fill(0);
    for (var u = 0; u < n; u++) this.adj[u].forEach(function(e){ indeg[e.to]++; });
    var Q = [];
    for (var i = 0; i < n; i++) if (indeg[i] === 0) Q.push(i);
    var order = [];
    while (Q.length){
      var u = Q.shift(); order.push(u);
      this.adj[u].forEach(function(e){ if (--indeg[e.to] === 0) Q.push(e.to); });
    }
    return order.length === n ? order : null;
  };

  /** 网络密度与平均聚类系数 */
  Graph.prototype.density = function(){
    var e = 0;
    this.adj.forEach(function(neis){ e += neis.length; });
    if (!this.directed) e /= 2; // 无向图邻接表每条边存了两次
    var maxE = this.directed ? this.n*(this.n-1) : this.n*(this.n-1)/2;
    return maxE > 0 ? e/maxE : 0;
  };
  Graph.prototype.clusteringCoefficient = function(){
    var self = this;
    return this.adj.map(function(neis, u){
      var k = neis.length;
      if (k < 2) return 0;
      var links = 0;
      // neis 是 [{to,w}]，取 .to 得到邻居节点索引
      var nbrs = neis.map(function(e){ return e.to; });
      for (var i = 0; i < k; i++) for (var j = i+1; j < k; j++){
        if (self.adj[nbrs[i]].some(function(e){ return e.to === nbrs[j]; })) links++;
      }
      return 2*links / (k*(k-1));
    });
  };

  this.Graph = Graph;

  /* ---------- 面向内核：因果网络分析 ---------- */
  this.analyzeCausalNetwork = function(chain, analysis){
    var nodes = chain.graph ? chain.graph.nodes : ['证据','风险中介','路径结果'];
    var edges = chain.graph ? chain.graph.edges : [];
    var g = new Graph(nodes.length, true);
    var nameIdx = {};
    nodes.forEach(function(n, i){ nameIdx[n] = i; });
    edges.forEach(function(e){
      if (nameIdx[e.from] !== undefined && nameIdx[e.to] !== undefined)
        g.addEdge(nameIdx[e.from], nameIdx[e.to]);
    });
    var between = g.betweennessCentrality();
    // 找介数最高的枢纽
    var hubIdx = between.indexOf(Math.max.apply(null, between));
    var topo = g.topologicalSort();
    return {
      nodes: nodes,
      centrality: {
        degree: g.degreeCentrality(),
        betweenness: between,
        eigenvector: g.eigenvectorCentrality()
      },
      hub: nodes[hubIdx],
      acyclic: !!topo,
      density: g.density(),
      narrative: '因果网络的枢纽是「' + nodes[hubIdx] + '」（介数中心性 ' + between[hubIdx].toFixed(3) +
        '）——它是牵一发而动全身的关键变量，优先干预它效率最高。' +
        (topo ? ' 网络无环，因果方向清晰。' : ' 网络存在环，需注意反馈效应。')
    };
  };

  /* ---------- 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var G = new GraphAnalysis();

    // Dijkstra
    var g1 = new G.Graph(5, true);
    g1.addEdge(0,1,4).addEdge(0,2,1).addEdge(2,1,2).addEdge(1,3,5).addEdge(2,3,8).addEdge(3,4,3);
    var d = g1.dijkstra(0);
    chk('Dijkstra', d[3] === 8 && d[4] === 11, JSON.stringify(d));

    // Floyd
    var F = g1.floydWarshall();
    chk('Floyd-Warshall', F[0][4] === 11 && F[1][4] === 8, JSON.stringify(F[0]));

    // Bellman-Ford
    var g2 = new G.Graph(3, true);
    g2.addEdge(0,1,1).addEdge(1,2,-2).addEdge(2,0,-2);
    var bf = g2.bellmanFord(0);
    chk('Bellman-Ford 距离', bf.dist[2] < -1, JSON.stringify(bf.dist));
    chk('Bellman-Ford 负环', bf.negativeCycle === true);

    // 中心性
    var star = new G.Graph(5, false);
    for (var i = 1; i < 5; i++) star.addEdge(0, i);
    var deg = star.degreeCentrality();
    chk('度中心性', deg[0] === 1 && deg[1] === 0.25, JSON.stringify(deg));
    var betw = star.betweennessCentrality();
    chk('介数中心性枢纽', betw[0] > betw[1], JSON.stringify(betw.map(function(v){return v.toFixed(2);})));
    var eig = star.eigenvectorCentrality();
    chk('特征向量中心性', eig[0] > eig[1], JSON.stringify(eig.map(function(v){return v.toFixed(3);})));
    var close = star.closenessCentrality();
    chk('接近中心性', close[0] > close[1], JSON.stringify(close.map(function(v){return v.toFixed(3);})));

    // SCC
    var g3 = new G.Graph(4, true);
    g3.addEdge(0,1).addEdge(1,0).addEdge(2,3);
    var scc = g3.scc();
    chk('强连通分量', scc.length === 3, JSON.stringify(scc));

    // 拓扑排序
    var dag = new G.Graph(4, true);
    dag.addEdge(0,1).addEdge(0,2).addEdge(1,3).addEdge(2,3);
    chk('拓扑排序', !!dag.topologicalSort() && dag.topologicalSort()[0] === 0);
    chk('有环检测', g3.topologicalSort() === null);

    // 密度与聚类
    chk('网络密度', Math.abs(star.density() - 4/10) < 1e-9, String(star.density()));
    var cc = star.clusteringCoefficient();
    chk('聚类系数', cc[0] === 0, JSON.stringify(cc));

    // 因果网络应用
    var app = G.analyzeCausalNetwork({ graph:{ nodes:['A','B','C'], edges:[['A','B'],['B','C'],['A','C']] } }, {});
    chk('因果网络有枢纽', !!app.hub && !!app.narrative, app.hub);
    chk('因果网络无环', app.acyclic === true);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = GraphAnalysis; }
