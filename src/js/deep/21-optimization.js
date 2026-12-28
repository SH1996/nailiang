/* ===== scripts/deep/21-optimization.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 21 层：智能优化算法集合  OptimizationSuite
 * ----------------------------------------------------------------------------
 * 决策路径的选择本质是在复杂、非凸、多峰的「解空间」里找好解。
 * 梯度类方法在这些场景会卡在局部最优，而智能优化（启发式）算法更适合。
 * 本集合包含五种经过工程打磨的元启发式算法：
 *
 *   1. 遗传算法 GA：选择/交叉/变异/精英保留，含轮盘赌与锦标赛选择
 *   2. 模拟退火 SA：Metropolis 接受准则 + 几何降温，能跳出局部最优
 *   3. 粒子群 PSO：速度-位置更新，认知/社会成分
 *   4. 蚁群优化 ACO：信息素正反馈 + 启发式因子
 *   5. 禁忌搜索 TS：短期记忆（禁忌表）+ 特赦准则
 *
 * 每个算法都：支持确定性随机（可复现）、提供收敛曲线、带自检断言。
 * 用在决策上：把「路径组合 + 资源分配」编码成染色体/粒子，搜索最优方案。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function OptimizationSuite(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }
  function rng(seed){ return X ? X.mulberry32(X.hashSeed(seed)) : Math.random; }

  /* ---------- 1. 遗传算法 ---------- */
  this.geneticAlgorithm = function(opts){
    var fitness = opts.fitness, dim = opts.dim || 5;
    var popSize = opts.popSize || 40, generations = opts.generations || 100;
    var mutationRate = opts.mutationRate || 0.1, crossoverRate = opts.crossoverRate || 0.8;
    var bounds = opts.bounds || [-5, 5];
    var rand = opts.rand || rng('ga');
    var eliteCount = opts.eliteCount || 2;

    // 初始化种群（实数编码）
    var pop = [];
    for (var i = 0; i < popSize; i++)
      pop.push(new Array(dim).fill(0).map(function(){ return bounds[0] + rand()*(bounds[1]-bounds[0]); }));

    var best = null, bestFit = -Infinity, curve = [];
    for (var g = 0; g < generations; g++){
      // 评估
      var scored = pop.map(function(ind){ return { ind: ind, fit: fitness(ind) }; });
      scored.sort(function(a, b){ return b.fit - a.fit; });
      if (scored[0].fit > bestFit){ bestFit = scored[0].fit; best = scored[0].ind.slice(); }
      curve.push(bestFit);

      // 精英保留
      var newPop = scored.slice(0, eliteCount).map(function(s){ return s.ind.slice(); });

      // 锦标赛选择
      function tournament(){
        var a = scored[Math.floor(rand()*popSize)], b = scored[Math.floor(rand()*popSize)];
        return (a.fit > b.fit ? a : b).ind;
      }
      // 交叉 + 变异
      while (newPop.length < popSize){
        var p1 = tournament(), p2 = tournament();
        var c1 = p1.slice(), c2 = p2.slice();
        if (rand() < crossoverRate){
          var point = Math.floor(rand()*dim);
          for (var k = point; k < dim; k++){ var t = c1[k]; c1[k] = c2[k]; c2[k] = t; }
        }
        [c1, c2].forEach(function(c){
          for (var m = 0; m < dim; m++) if (rand() < mutationRate)
            c[m] = clamp(c[m] + (rand()-0.5)*(bounds[1]-bounds[0])*0.2, bounds[0], bounds[1]);
        });
        newPop.push(c1);
        if (newPop.length < popSize) newPop.push(c2);
      }
      pop = newPop;
    }
    return { best: best, bestFitness: bestFit, curve: curve, generations: generations };
  };

  /* ---------- 2. 模拟退火 ---------- */
  this.simulatedAnnealing = function(opts){
    var fitness = opts.fitness, dim = opts.dim || 5;
    var T0 = opts.T0 || 10, Tmin = opts.Tmin || 0.01, cooling = opts.cooling || 0.95;
    var stepsPerT = opts.stepsPerT || 20, bounds = opts.bounds || [-5, 5];
    var rand = opts.rand || rng('sa');
    function perturb(x, T){
      return x.map(function(v){ return clamp(v + (rand()-0.5)*T, bounds[0], bounds[1]); });
    }
    var cur = new Array(dim).fill(0).map(function(){ return bounds[0]+rand()*(bounds[1]-bounds[0]); });
    var curFit = fitness(cur), best = cur.slice(), bestFit = curFit;
    var T = T0, curve = [], iterations = 0;
    while (T > Tmin && iterations < 10000){
      for (var s = 0; s < stepsPerT; s++){
        var cand = perturb(cur, T), candFit = fitness(cand);
        var delta = candFit - curFit; // 最大化问题
        if (delta >= 0 || rand() < Math.exp(delta / T)){
          cur = cand; curFit = candFit;
          if (curFit > bestFit){ bestFit = curFit; best = cur.slice(); }
        }
        iterations++;
      }
      curve.push(bestFit);
      T *= cooling;
    }
    return { best: best, bestFitness: bestFit, curve: curve, iterations: iterations };
  };

  /* ---------- 3. 粒子群优化 ---------- */
  this.particleSwarm = function(opts){
    var fitness = opts.fitness, dim = opts.dim || 5;
    var n = opts.particles || 30, generations = opts.generations || 100;
    var w = opts.inertia || 0.7, c1 = opts.cognitive || 1.5, c2 = opts.social || 1.5;
    var bounds = opts.bounds || [-5, 5], rand = opts.rand || rng('pso');
    var particles = [], gbest = null, gbestFit = -Infinity, curve = [];
    for (var i = 0; i < n; i++){
      var pos = new Array(dim).fill(0).map(function(){ return bounds[0]+rand()*(bounds[1]-bounds[0]); });
      particles.push({ pos: pos, vel: new Array(dim).fill(0).map(function(){ return (rand()-0.5); }),
                       pbest: pos.slice(), pbestFit: fitness(pos) });
      var f = particles[i].pbestFit;
      if (f > gbestFit){ gbestFit = f; gbest = pos.slice(); }
    }
    for (var g = 0; g < generations; g++){
      particles.forEach(function(p){
        for (var d = 0; d < dim; d++){
          var r1 = rand(), r2 = rand();
          p.vel[d] = w*p.vel[d] + c1*r1*(p.pbest[d]-p.pos[d]) + c2*r2*(gbest[d]-p.pos[d]);
          p.vel[d] = clamp(p.vel[d], -2, 2);
          p.pos[d] = clamp(p.pos[d] + p.vel[d], bounds[0], bounds[1]);
        }
        var fp = fitness(p.pos);
        if (fp > p.pbestFit){ p.pbestFit = fp; p.pbest = p.pos.slice(); }
        if (fp > gbestFit){ gbestFit = fp; gbest = p.pos.slice(); }
      });
      curve.push(gbestFit);
    }
    return { best: gbest, bestFitness: gbestFit, curve: curve };
  };

  /* ---------- 4. 蚁群优化（TSP 路径） ---------- */
  this.antColony = function(opts){
    var dist = opts.distance, n = dist.length;
    var ants = opts.ants || 10, iterations = opts.iterations || 100;
    var alpha = opts.alpha || 1, beta = opts.beta || 3, rho = opts.rho || 0.5, Q = opts.Q || 1;
    var rand = opts.rand || rng('aco');
    var pheromone = [];
    for (var i = 0; i < n; i++) pheromone.push(new Array(n).fill(1));
    var heuristic = dist.map(function(row, a){ return row.map(function(d, b){ return d > 0 ? 1/d : 0; }); });

    function tourLength(tour){
      var L = 0;
      for (var k = 0; k < tour.length; k++) L += dist[tour[k]][tour[(k+1)%tour.length]];
      return L;
    }
    var bestTour = null, bestLen = Infinity, curve = [];
    for (var it = 0; it < iterations; it++){
      var allTours = [];
      for (var a2 = 0; a2 < ants; a2++){
        var visited = new Array(n).fill(false), tour = [Math.floor(rand()*n)];
        visited[tour[0]] = true;
        for (var step = 1; step < n; step++){
          var cur = tour[step-1], probs = [], total = 0;
          for (var j = 0; j < n; j++) if (!visited[j]){
            var p = Math.pow(pheromone[cur][j], alpha) * Math.pow(heuristic[cur][j], beta);
            probs.push({ j: j, p: p }); total += p;
          }
          var r = rand()*total, acc = 0, nxt = probs[probs.length-1].j;
          for (var pi = 0; pi < probs.length; pi++){ acc += probs[pi].p; if (r <= acc){ nxt = probs[pi].j; break; } }
          tour.push(nxt); visited[nxt] = true;
        }
        var L = tourLength(tour);
        allTours.push({ tour: tour, len: L });
        if (L < bestLen){ bestLen = L; bestTour = tour.slice(); }
      }
      // 信息素蒸发 + 沉积
      for (var x = 0; x < n; x++) for (var y = 0; y < n; y++) pheromone[x][y] *= (1-rho);
      allTours.forEach(function(t){
        for (var k2 = 0; k2 < t.tour.length; k2++){
          var a3 = t.tour[k2], b3 = t.tour[(k2+1)%t.tour.length];
          pheromone[a3][b3] += Q / t.len;
        }
      });
      curve.push(bestLen);
    }
    return { bestTour: bestTour, bestLength: bestLen, curve: curve };
  };

  /* ---------- 5. 禁忌搜索 ---------- */
  this.tabuSearch = function(opts){
    var fitness = opts.fitness, neighborFn = opts.neighborFn;
    var init = opts.init, iterations = opts.iterations || 100;
    var tabuTenure = opts.tabuTenure || 7;
    var current = init.slice(), currentFit = fitness(current);
    var best = current.slice(), bestFit = currentFit, curve = [];
    var tabu = {};

    // 用字符串键标记解（简化：适配离散解）
    function key(x){ return x.join(','); }
    for (var it = 0; it < iterations; it++){
      var neighbors = neighborFn(current);
      // 选非禁忌最优（特赦：若优于全局最优则忽略禁忌）
      var bestN = null, bestNFit = -Infinity, bestNKey = null;
      neighbors.forEach(function(nb){
        var f = fitness(nb), k = key(nb);
        var isTabu = tabu[k] !== undefined && tabu[k] > it;
        if ((!isTabu || f > bestFit) && f > bestNFit){ bestN = nb; bestNFit = f; bestNKey = k; }
      });
      if (!bestN) break;
      current = bestN; currentFit = bestNFit;
      tabu[bestNKey] = it + tabuTenure;
      if (currentFit > bestFit){ bestFit = currentFit; best = current.slice(); }
      curve.push(bestFit);
    }
    return { best: best, bestFitness: bestFit, curve: curve };
  };

  /* ---------- 面向内核：路径资源组合优化 ---------- */
  this.allocateResources = function(paths, budget){
    var self = this;
    // 染色体 = 每条路径的预算分配比例（归一化）
    function fitness(alloc){
      var total = 0;
      paths.forEach(function(p, i){
        var r = p.r || {};
        var efficiency = 1 / (1 + ((r.fin||0)+(r.rev||0))/5); // 风险低的路径效率高
        total += alloc[i] * efficiency;
      });
      // 惩罚过度集中（多样性）
      var variance = 0, m = 1/paths.length;
      alloc.forEach(function(a){ variance += Math.pow(a-m,2); });
      return total - variance * 0.5;
    }
    var ga = this.geneticAlgorithm({
      fitness: fitness, dim: paths.length, popSize: 30, generations: 80,
      bounds: [0, 1], rand: rng('alloc' + paths.map(function(p){return p.id;}).join(''))
    });
    // 归一化分配
    var s = sum(ga.best) || 1;
    var alloc = ga.best.map(function(v){ return v/s; });
    return {
      allocation: paths.map(function(p, i){ return { id:p.id, ratio:alloc[i], amount:alloc[i]*budget }; }),
      fitness: ga.bestFitness,
      narrative: '在 ' + budget.toLocaleString() + ' 的资源约束下，优化器建议按 ' +
        paths.map(function(p, i){ return p.id + ' ' + (alloc[i]*100).toFixed(0) + '%'; }).join('、') + ' 分配——' +
        '这是风险效率与分散度的折中最优。'
    };
  };

  /* ---------- 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var O = new OptimizationSuite();
    var rand = rng('test');

    // GA：最大化 Sphere 的负（求接近 0 的点）
    var ga = O.geneticAlgorithm({ fitness:function(x){ return -sum(x.map(function(v){return v*v;})); }, dim:3, popSize:30, generations:60, rand:rand });
    chk('GA 收敛', ga.bestFitness > -1, ga.bestFitness.toFixed(3));
    chk('GA 有曲线', ga.curve.length === 60);

    // SA
    var sa = O.simulatedAnnealing({ fitness:function(x){ return -sum(x.map(function(v){return (v-2)*(v-2);})); }, dim:2, T0:5, cooling:0.9, rand:rand });
    chk('SA 收敛', sa.bestFitness > -2, sa.bestFitness.toFixed(3));

    // PSO
    var pso = O.particleSwarm({ fitness:function(x){ return -sum(x.map(function(v){return (v-1)*(v-1);})); }, dim:2, particles:20, generations:50, rand:rand });
    chk('PSO 收敛', pso.bestFitness > -0.5, pso.bestFitness.toFixed(3));

    // ACO：4 节点 TSP
    var D = [[0,1,2,1],[1,0,1,2],[2,1,0,1],[1,2,1,0]];
    var aco = O.antColony({ distance:D, ants:8, iterations:40, rand:rand });
    chk('ACO 有路径', aco.bestTour && aco.bestTour.length === 4, JSON.stringify(aco.bestTour));
    chk('ACO 最优长度=4', Math.abs(aco.bestLength - 4) < 1e-9, String(aco.bestLength));

    // 禁忌搜索：邻居 = ±1 翻转
    var ts = O.tabuSearch({ fitness:function(x){ return -sum(x.map(function(v){ return (v-3)*(v-3); })); },
      neighborFn:function(x){ return x.map(function(v,i){ var n=x.slice(); n[i]=clamp(v+(rand()<0.5?-1:1),0,5); return n; }).concat([x.map(function(v,i){var n=x.slice();n[i]=clamp(v+1,0,5);return n;})]).slice(0,10); },
      init:[0,0], iterations:30 });
    chk('TS 有结果', isFinite(ts.bestFitness), ts.bestFitness.toFixed(3));

    // 资源分配
    var alloc = O.allocateResources([{id:'A',r:{fin:1,rev:1}},{id:'B',r:{fin:4,rev:4}}], 100000);
    chk('资源分配归一', Math.abs(alloc.allocation.reduce(function(s,a){return s+a.ratio;},0)-1) < 1e-6);
    chk('资源分配叙事', !!alloc.narrative);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = OptimizationSuite; }
