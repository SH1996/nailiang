/* ===== scripts/deep/37-multi-objective.js ===== */
/* ============================================================================
 * 37 · 多目标决策
 * ----------------------------------------------------------------------------
 * 现实决策几乎没有单一目标：想赚钱，又不想太累；想稳定，又想有成长。
 * 多目标优化不给你「唯一最优解」，而是给你一条「谁也不比谁全面更好」的前沿，
 * 让你看清每个取舍点付出的代价。
 *
 * 本模块实现：
 *   帕累托支配判定
 *   快速非支配排序（NSGA-II 核心）
 *   拥挤距离
 *   NSGA-II 简化版（选择 + 交叉 + 变异）
 *   加权和法（含权重扫描）
 *   ε-约束法
 *   TOPSIS（含正负理想解）
 *   VIKOR（折中排序，含群体效用与个体遗憾）
 *   理想点距离与折中解
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  function makeRng(seed){
    var s = seed || 20240101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  /* ------------------------------------------------------------------------
   * 一、帕累托支配
   * 全部目标均为「越大越好」。若需最小化，调用方先取负。
   * ---------------------------------------------------------------------- */
  function dominates(a, b){
    var better = false;
    for (var i = 0; i < a.objectives.length; i++){
      if (a.objectives[i] < b.objectives[i] - EPS) return false;
      if (a.objectives[i] > b.objectives[i] + EPS) better = true;
    }
    return better;
  }

  /** 快速非支配排序：返回按层级分的集合 */
  function nonDominatedSort(population){
    var S = [], nDom = [], fronts = [[]];
    population.forEach(function(p, i){ S.push([]); nDom.push(0); });
    for (var i = 0; i < population.length; i++){
      for (var j = 0; j < population.length; j++){
        if (i === j) continue;
        if (dominates(population[i], population[j])) S[i].push(j);
        else if (dominates(population[j], population[i])) nDom[i]++;
      }
      if (nDom[i] === 0){
        population[i].rank = 0;
        fronts[0].push(i);
      }
    }
    var f = 0;
    while (fronts[f] && fronts[f].length){
      var next = [];
      fronts[f].forEach(function(i){
        S[i].forEach(function(j){
          nDom[j]--;
          if (nDom[j] === 0){
            population[j].rank = f + 1;
            next.push(j);
          }
        });
      });
      f++;
      fronts.push(next);
    }
    if (fronts[fronts.length - 1].length === 0) fronts.pop();
    return fronts;
  }

  /** 拥挤距离：同一前沿上，个体与邻居的间距，用于保持多样性 */
  function crowdingDistance(front, population){
    var l = front.length;
    if (l === 0) return [];
    var dist = new Array(l).fill(0);
    var m = population[front[0]].objectives.length;
    for (var obj = 0; obj < m; obj++){
      var idx = front.slice().sort(function(a, b){
        return population[a].objectives[obj] - population[b].objectives[obj];
      });
      dist[idx.indexOf ? 0 : 0] = dist[idx.indexOf ? 0 : 0]; // 占位避免语法歧义
      var sorted = idx;
      dist[front.indexOf(sorted[0])] = Infinity;
      dist[front.indexOf(sorted[l - 1])] = Infinity;
      var range = population[sorted[l - 1]].objectives[obj] - population[sorted[0]].objectives[obj];
      if (range < EPS) continue;
      for (var k = 1; k < l - 1; k++){
        var a = population[sorted[k - 1]].objectives[obj];
        var b = population[sorted[k + 1]].objectives[obj];
        dist[front.indexOf(sorted[k])] += (b - a) / range;
      }
    }
    return dist;
  }

  /* ------------------------------------------------------------------------
   * 二、NSGA-II 简化版
   * ---------------------------------------------------------------------- */
  function nsga2(objectivesFn, bounds, opts){
    opts = opts || {};
    var popSize = opts.popSize || 40;
    var generations = opts.generations || 40;
    var crossoverRate = opts.crossoverRate || 0.8;
    var mutationRate = opts.mutationRate || 0.1;
    var dim = bounds.length;
    var rng = makeRng(opts.seed || 2025);

    function randomIndividual(){
      var genes = bounds.map(function(b){ return b[0] + rng() * (b[1] - b[0]); });
      return { genes: genes, objectives: objectivesFn(genes) };
    }
    var pop = [];
    for (var i = 0; i < popSize; i++) pop.push(randomIndividual());

    function evaluate(ind){ ind.objectives = objectivesFn(ind.genes); return ind; }

    for (var gen = 0; gen < generations; gen++){
      // 二元锦标赛（按 rank，再按拥挤距离）
      var fronts = nonDominatedSort(pop);
      pop.forEach(function(p, idx){ p._idx = idx; });
      var crowd = {};
      fronts.forEach(function(f){
        var d = crowdingDistance(f, pop);
        f.forEach(function(idx, k){ crowd[idx] = d[k]; });
      });
      function tournament(){
        var a = pop[Math.floor(rng() * pop.length)];
        var b = pop[Math.floor(rng() * pop.length)];
        if (a.rank !== b.rank) return a.rank < b.rank ? a : b;
        return (crowd[a._idx] || 0) > (crowd[b._idx] || 0) ? a : b;
      }
      var offspring = [];
      while (offspring.length < popSize){
        var p1 = tournament(), p2 = tournament();
        var c1 = { genes: p1.genes.slice() }, c2 = { genes: p2.genes.slice() };
        if (rng() < crossoverRate){
          // 模拟二进制交叉
          for (var g = 0; g < dim; g++){
            if (rng() < 0.5){
              var alpha = rng();
              c1.genes[g] = alpha * p1.genes[g] + (1 - alpha) * p2.genes[g];
              c2.genes[g] = (1 - alpha) * p1.genes[g] + alpha * p2.genes[g];
            }
          }
        }
        // 多项式变异
        [c1, c2].forEach(function(c){
          for (var g2 = 0; g2 < dim; g2++){
            if (rng() < mutationRate){
              var span = bounds[g2][1] - bounds[g2][0];
              c.genes[g2] += (rng() - 0.5) * span * 0.2;
              c.genes[g2] = Math.max(bounds[g2][0], Math.min(bounds[g2][1], c.genes[g2]));
            }
          }
          evaluate(c);
        });
        offspring.push(c1); if (offspring.length < popSize) offspring.push(c2);
      }
      // 合并 + 精英保留
      var combined = pop.concat(offspring);
      var newFronts = nonDominatedSort(combined);
      var next = [];
      for (var fi = 0; fi < newFronts.length && next.length < popSize; fi++){
        var f = newFronts[fi].map(function(idx){ return combined[idx]; });
        if (next.length + f.length <= popSize){
          next = next.concat(f);
        } else {
          var cd = crowdingDistance(newFronts[fi], combined);
          var order = newFronts[fi].map(function(idx, k){ return { idx: idx, d: cd[k] }; })
                                   .sort(function(x, y){ return y.d - x.d; });
          for (var oi = 0; oi < order.length && next.length < popSize; oi++) next.push(combined[order[oi].idx]);
        }
      }
      pop = next.slice(0, popSize);
    }
    var finalFronts = nonDominatedSort(pop);
    var pareto = finalFronts[0].map(function(idx){ return pop[idx]; });
    return { population: pop, paretoFront: pareto, fronts: finalFronts.length };
  }

  /* ------------------------------------------------------------------------
   * 三、加权和法
   * ---------------------------------------------------------------------- */
  function weightedSum(options, weights){
    // options: [{ name, objectives: [...] }]，目标越大越好
    var scored = options.map(function(o){
      var s = 0;
      for (var i = 0; i < weights.length; i++) s += weights[i] * o.objectives[i];
      return { name: o.name, score: s };
    });
    scored.sort(function(a, b){ return b.score - a.score; });
    return { ranking: scored, best: scored[0] };
  }

  /** 权重扫描：看不同权重下最优解如何切换 */
  function weightSweep(options, steps){
    steps = steps || 10;
    var m = options[0].objectives.length;
    if (m !== 2) return { note: '仅支持二维目标的完整扫描' };
    var regions = [], prevBest = null;
    for (var k = 0; k <= steps; k++){
      var w1 = k / steps;
      var ws = weightedSum(options, [w1, 1 - w1]);
      if (prevBest !== ws.best.name){
        regions.push({ w1: w1, best: ws.best.name });
        prevBest = ws.best.name;
      }
    }
    return { regions: regions, note: '每个区间内最优解稳定，切换点即权衡的临界权重' };
  }

  /* ------------------------------------------------------------------------
   * 四、ε-约束法
   * ---------------------------------------------------------------------- */
  function epsilonConstraint(options, primaryIdx, constraints){
    // 在满足其它目标下限的可行解中，最大化主目标
    var feasible = options.filter(function(o){
      return constraints.every(function(c){ return o.objectives[c.index] >= c.min - EPS; });
    });
    if (feasible.length === 0) return { feasible: false, best: null };
    feasible.sort(function(a, b){ return b.objectives[primaryIdx] - a.objectives[primaryIdx]; });
    return { feasible: true, best: feasible[0], count: feasible.length };
  }

  /* ------------------------------------------------------------------------
   * 五、TOPSIS
   * ---------------------------------------------------------------------- */
  function topsis(options, weights, benefitFlags){
    // benefitFlags: true 表示越大越好，false 表示越小越好
    var m = options.length, n = options[0].objectives.length;
    // 向量归一化
    var norms = new Array(n).fill(0);
    for (var j = 0; j < n; j++) for (var i = 0; i < m; i++) norms[j] += options[i].objectives[j] * options[i].objectives[j];
    norms = norms.map(function(v){ return Math.sqrt(v) || 1; });
    var weighted = options.map(function(o){
      return o.objectives.map(function(v, j){ return weights[j] * v / norms[j]; });
    });
    // 正负理想解
    var idealBest = [], idealWorst = [];
    for (var j2 = 0; j2 < n; j2++){
      var col = weighted.map(function(row){ return row[j2]; });
      if (benefitFlags[j2]){
        idealBest.push(Math.max.apply(null, col));
        idealWorst.push(Math.min.apply(null, col));
      } else {
        idealBest.push(Math.min.apply(null, col));
        idealWorst.push(Math.max.apply(null, col));
      }
    }
    var results = weighted.map(function(row, i){
      var dPlus = 0, dMinus = 0;
      for (var j3 = 0; j3 < n; j3++){
        dPlus += Math.pow(row[j3] - idealBest[j3], 2);
        dMinus += Math.pow(row[j3] - idealWorst[j3], 2);
      }
      dPlus = Math.sqrt(dPlus); dMinus = Math.sqrt(dMinus);
      var closeness = (dPlus + dMinus) > EPS ? dMinus / (dPlus + dMinus) : 0.5;
      return { name: options[i].name, closeness: closeness, dPlus: dPlus, dMinus: dMinus };
    });
    results.sort(function(a, b){ return b.closeness - a.closeness; });
    return { ranking: results, best: results[0], idealBest: idealBest, idealWorst: idealWorst };
  }

  /* ------------------------------------------------------------------------
   * 六、VIKOR
   * 返回群体效用 S、个体遗憾 R、折中值 Q。
   * ---------------------------------------------------------------------- */
  function vikor(options, weights, benefitFlags, v){
    v = v === undefined ? 0.5 : v;
    var m = options.length, n = options[0].objectives.length;
    var best = [], worst = [];
    for (var j = 0; j < n; j++){
      var col = options.map(function(o){ return o.objectives[j]; });
      if (benefitFlags[j]){ best.push(Math.max.apply(null, col)); worst.push(Math.min.apply(null, col)); }
      else { best.push(Math.min.apply(null, col)); worst.push(Math.max.apply(null, col)); }
    }
    var S = [], R = [];
    for (var i = 0; i < m; i++){
      var s = 0, r = 0;
      for (var j2 = 0; j2 < n; j2++){
        var range = best[j2] - worst[j2];
        var ratio = Math.abs(range) > EPS ? (best[j2] - options[i].objectives[j2]) / range : 0;
        if (!benefitFlags[j2]) ratio = -ratio;
        ratio = Math.max(0, ratio);
        s += weights[j2] * ratio;
        r = Math.max(r, weights[j2] * ratio);
      }
      S.push(s); R.push(r);
    }
    var sStar = Math.min.apply(null, S), sMinus = Math.max.apply(null, S);
    var rStar = Math.min.apply(null, R), rMinus = Math.max.apply(null, R);
    var Q = S.map(function(s, i){
      var q1 = (sMinus - sStar) > EPS ? (s - sStar) / (sMinus - sStar) : 0;
      var q2 = (rMinus - rStar) > EPS ? (R[i] - rStar) / (rMinus - rStar) : 0;
      return v * q1 + (1 - v) * q2;
    });
    var ranking = options.map(function(o, i){ return { name: o.name, S: S[i], R: R[i], Q: Q[i] }; })
                         .sort(function(a, b){ return a.Q - b.Q; });
    return { ranking: ranking, best: ranking[0], sStar: sStar, rStar: rStar };
  }

  /** 理想点距离（欧氏，归一化后） */
  function idealDistance(options, weights, benefitFlags){
    var n = options[0].objectives.length;
    var best = [], worst = [];
    for (var j = 0; j < n; j++){
      var col = options.map(function(o){ return o.objectives[j]; });
      if (benefitFlags[j]){ best.push(Math.max.apply(null, col)); worst.push(Math.min.apply(null, col)); }
      else { best.push(Math.min.apply(null, col)); worst.push(Math.max.apply(null, col)); }
    }
    var res = options.map(function(o){
      var d = 0;
      for (var j2 = 0; j2 < n; j2++){
        var range = Math.abs(best[j2] - worst[j2]);
        var norm = range > EPS ? (o.objectives[j2] - best[j2]) / range : 0;
        d += weights[j2] * norm * norm;
      }
      return { name: o.name, distance: Math.sqrt(d) };
    });
    res.sort(function(a, b){ return a.distance - b.distance; });
    return { ranking: res, best: res[0] };
  }

  var API = {
    dominates: dominates, nonDominatedSort: nonDominatedSort, crowdingDistance: crowdingDistance,
    nsga2: nsga2, weightedSum: weightedSum, weightSweep: weightSweep,
    epsilonConstraint: epsilonConstraint, topsis: topsis, vikor: vikor, idealDistance: idealDistance,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // 支配
      chk('支配判定', dominates({ objectives: [3, 3] }, { objectives: [2, 2] }));
      chk('不支配（一优一劣）', !dominates({ objectives: [3, 2] }, { objectives: [2, 3] }));
      chk('相同不支配', !dominates({ objectives: [2, 2] }, { objectives: [2, 2] }));

      // 非支配排序
      var pop = [
        { objectives: [3, 3] },  // 前沿0
        { objectives: [2, 2] },  // 被 [3,3] 支配
        { objectives: [4, 1] },  // 前沿0
        { objectives: [1, 1] }   // 被多个支配
      ];
      var fronts = nonDominatedSort(pop);
      chk('分层数≥2', fronts.length >= 2, String(fronts.length));
      chk('前沿0含2个', fronts[0].length === 2, String(fronts[0].length));
      chk('[3,3] 在第一层', fronts[0].indexOf(0) >= 0);

      // 拥挤距离
      var cd = crowdingDistance(fronts[0], pop);
      chk('边界拥挤距离为无穷', cd.some(function(d){ return d === Infinity; }));

      // NSGA-II：双目标权衡（收益 vs 风险）
      var objFn = function(g){
        var ret = g[0];                    // 收益
        var risk = Math.abs(g[0] - 0.5) + 0.3 * Math.abs(g[1]);  // 风险
        return [ret, -risk];               // 收益越大越好，风险取负
      };
      var res = nsga2(objFn, [[0, 1], [0, 1]], { popSize: 30, generations: 25, seed: 3 });
      chk('NSGA-II 产生前沿', res.paretoFront.length > 0, String(res.paretoFront.length));
      chk('前沿解互不支配', (function(){
        var f = res.paretoFront;
        for (var i = 0; i < f.length; i++) for (var j = 0; j < f.length; j++){
          if (i !== j && dominates(f[i], f[j])) return false;
        }
        return true;
      })());
      chk('前沿覆盖较宽收益', (function(){
        var rets = res.paretoFront.map(function(p){ return p.objectives[0]; });
        return Math.max.apply(null, rets) - Math.min.apply(null, rets) > 0.1;
      })());

      // 加权和
      var opts = [
        { name: 'A', objectives: [8, 3] },
        { name: 'B', objectives: [5, 7] },
        { name: 'C', objectives: [3, 9] }
      ];
      var ws = weightedSum(opts, [0.5, 0.5]);
      chk('加权和最优=B', ws.best.name === 'B', ws.best.name);
      // 权重极端化
      chk('重收益选A', weightedSum(opts, [0.9, 0.1]).best.name === 'A');
      chk('重稳定选C', weightedSum(opts, [0.1, 0.9]).best.name === 'C');

      // 权重扫描
      var sweep = weightSweep(opts, 10);
      chk('权重扫描有切换', sweep.regions.length >= 2, String(sweep.regions.length));

      // ε 约束
      var ec = epsilonConstraint(opts, 0, [{ index: 1, min: 5 }]);
      chk('ε约束可行', ec.feasible);
      // A 的稳定度=3 低于下限 5，被排除；可行解 {B,C} 中收益最高者为 B
      chk('ε约束选B', ec.best.name === 'B', ec.best.name);
      var ec2 = epsilonConstraint(opts, 0, [{ index: 1, min: 10 }]);
      chk('ε约束不可行识别', !ec2.feasible);

      // TOPSIS
      var tp = topsis(opts, [0.6, 0.4], [true, true]);
      chk('TOPSIS 有排序', tp.ranking.length === 3);
      chk('TOPSIS 贴近度在[0,1]', tp.ranking.every(function(r){ return r.closeness >= 0 && r.closeness <= 1; }));
      chk('TOPSIS 最优贴近度最高', tp.ranking[0].closeness >= tp.ranking[1].closeness);
      // 一优一劣时，均衡解应胜出
      var tp2 = topsis([
        { name: 'X', objectives: [10, 1] },
        { name: 'Y', objectives: [1, 10] },
        { name: 'Z', objectives: [6, 6] }
      ], [0.5, 0.5], [true, true]);
      chk('TOPSIS 均衡解胜出', tp2.best.name === 'Z', tp2.best.name);

      // VIKOR
      var vk = vikor(opts, [0.5, 0.5], [true, true], 0.5);
      chk('VIKOR 有排序', vk.ranking.length === 3);
      chk('VIKOR Q 最小为最优', vk.ranking[0].Q <= vk.ranking[1].Q);
      // v=0 完全看个体遗憾 → 应倾向均衡解
      var vk0 = vikor([
        { name: 'X', objectives: [10, 1] },
        { name: 'Y', objectives: [1, 10] },
        { name: 'Z', objectives: [6, 6] }
      ], [0.5, 0.5], [true, true], 0);
      chk('VIKOR v=0 倾向均衡', vk0.best.name === 'Z', vk0.best.name);

      // 理想点距离
      var id = idealDistance(opts, [0.5, 0.5], [true, true]);
      chk('理想点距离有排序', id.ranking.length === 3);
      chk('理想点距离非负', id.ranking.every(function(r){ return r.distance >= 0; }));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.MultiObjective = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
