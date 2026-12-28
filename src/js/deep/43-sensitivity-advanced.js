/* ===== scripts/deep/43-sensitivity-advanced.js ===== */
/* ============================================================================
 * 43 · 全局敏感性分析
 * ----------------------------------------------------------------------------
 * 局部敏感性（一次动一个变量）会漏掉交互作用：
 * 两个变量单独影响都不大，一起变化却能把结论翻过来。
 * 全局敏感性要回答的是：在所有变量同时波动时，谁的贡献最大？
 *
 * 本模块实现：
 *   单变量 Tornado 图数据（局部，作为基准对照）
 *   Morris 筛选（基本效应，便宜地排序重要性）
 *   Sobol 一阶指数与总效应指数（Saltelli 采样）
 *   交互效应（总效应 - 一阶效应）
 *   FAST（傅里叶振幅敏感性检验）
 *   情景网格扫描（两变量）
 *   盈亏平衡面（两变量同时变化时的临界线）
 *   敏感性结论的稳健性评估
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  function makeRng(seed){
    var s = seed || 20240101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  /* ------------------------------------------------------------------------
   * 一、单变量 Tornado
   * model: function(params) -> number
   * baseline: 基准参数对象
   * ranges: { name: [low, high] }
   * ---------------------------------------------------------------------- */
  function tornado(model, baseline, ranges){
    var baseOut = model(baseline);
    var results = Object.keys(ranges).map(function(name){
      var lowParams = Object.assign({}, baseline);
      var highParams = Object.assign({}, baseline);
      lowParams[name] = ranges[name][0];
      highParams[name] = ranges[name][1];
      var lowOut = model(lowParams), highOut = model(highParams);
      return {
        name: name,
        low: lowOut, high: highOut,
        base: baseOut,
        swing: Math.abs(highOut - lowOut),
        // 哪一个方向影响更大
        dominantDirection: Math.abs(highOut - baseOut) > Math.abs(lowOut - baseOut) ? 'high' : 'low'
      };
    });
    results.sort(function(a, b){ return b.swing - a.swing; });
    var maxSwing = results.length > 0 ? results[0].swing : 1;
    results.forEach(function(r){ r.relative = maxSwing > EPS ? r.swing / maxSwing : 0; });
    return { baseline: baseOut, factors: results, topFactor: results[0] ? results[0].name : null };
  }

  /* ------------------------------------------------------------------------
   * 二、Morris 筛选
   * 每个变量在网格上随机跳跃，计算基本效应 EE = (f(x+Δ) - f(x)) / Δ
   * 均值 μ* 反映重要性，标准差 σ 反映非线性/交互作用
   * ---------------------------------------------------------------------- */
  function morris(model, baseline, ranges, opts){
    opts = opts || {};
    var trajectories = opts.trajectories || 20;
    var levels = opts.levels || 4;
    var rng = makeRng(opts.seed || 31);
    var names = Object.keys(ranges);
    var k = names.length;
    var delta = levels / (2 * (levels - 1));

    var ee = {};
    names.forEach(function(n){ ee[n] = []; });

    for (var t = 0; t < trajectories; t++){
      // 随机起点（在离散网格上）
      var x = {};
      names.forEach(function(n){
        var lo = ranges[n][0], hi = ranges[n][1];
        var gridPos = Math.floor(rng() * (levels / 2)) / (levels - 1);
        x[n] = lo + gridPos * (hi - lo) * 2;
        if (x[n] > hi) x[n] = hi;
      });
      // 随机顺序
      var order = names.slice();
      for (var s = order.length - 1; s > 0; s--){
        var j = Math.floor(rng() * (s + 1));
        var tmp = order[s]; order[s] = order[j]; order[j] = tmp;
      }
      var baseVal = model(x);
      order.forEach(function(n){
        var lo = ranges[n][0], hi = ranges[n][1];
        var step = delta * (hi - lo);
        var xNext = Object.assign({}, x);
        xNext[n] = Math.min(hi, x[n] + step);
        var newVal = model(xNext);
        var actualStep = xNext[n] - x[n];
        if (Math.abs(actualStep) > EPS){
          ee[n].push((newVal - baseVal) / (actualStep / (hi - lo)));
        }
        x = xNext;
        baseVal = newVal;
      });
    }

    var results = names.map(function(n){
      var arr = ee[n];
      var absArr = arr.map(Math.abs);
      var mu = arr.reduce(function(a, b){ return a + b; }, 0) / (arr.length || 1);
      var muStar = absArr.reduce(function(a, b){ return a + b; }, 0) / (arr.length || 1);
      var variance = arr.reduce(function(a, b){ return a + (b - mu) * (b - mu); }, 0) / (arr.length || 1);
      return { name: n, mu: mu, muStar: muStar, sigma: Math.sqrt(variance),
               // σ 大说明非线性强或与其他变量有交互
               interaction: Math.sqrt(variance) > Math.abs(mu) * 0.5 };
    });
    results.sort(function(a, b){ return b.muStar - a.muStar; });
    var maxMu = results.length > 0 ? results[0].muStar : 1;
    results.forEach(function(r){ r.relative = maxMu > EPS ? r.muStar / maxMu : 0; });
    return { factors: results, topFactor: results[0] ? results[0].name : null,
             trajectories: trajectories };
  }

  /* ------------------------------------------------------------------------
   * 三、Sobol 指数（Saltelli 采样）
   * 用两个独立样本矩阵 A、B，构造 AB_i（A 的第 i 列换成 B 的）
   *   V = Var(Y)
   *   Si = mean(f(B)·(f(AB_i) - f(A))) / V
   *   STi = mean((f(A) - f(AB_i))²) / (2V)
   * ---------------------------------------------------------------------- */
  function sobol(model, ranges, opts){
    opts = opts || {};
    var n = opts.samples || 200;
    var rng = makeRng(opts.seed || 77);
    var names = Object.keys(ranges);
    var k = names.length;

    function sampleMatrix(){
      var M = [];
      for (var i = 0; i < n; i++){
        var row = {};
        names.forEach(function(nm){
          var lo = ranges[nm][0], hi = ranges[nm][1];
          row[nm] = lo + rng() * (hi - lo);
        });
        M.push(row);
      }
      return M;
    }
    var A = sampleMatrix(), B = sampleMatrix();
    var fA = A.map(model), fB = B.map(model);
    var all = fA.concat(fB);
    var meanAll = all.reduce(function(a, b){ return a + b; }, 0) / all.length;
    var V = all.reduce(function(a, b){ return a + (b - meanAll) * (b - meanAll); }, 0) / all.length;
    if (V <= EPS) return { factors: [], totalVariance: 0, note: '模型输出无变化，无法做敏感性分析' };

    var factors = names.map(function(nm){
      // AB_i：A 的第 nm 列用 B 的值
      var firstOrder = 0, totalEffect = 0;
      for (var i = 0; i < n; i++){
        var abRow = Object.assign({}, A[i]);
        abRow[nm] = B[i][nm];
        var fAB = model(abRow);
        firstOrder += fB[i] * (fAB - fA[i]);
        totalEffect += (fA[i] - fAB) * (fA[i] - fAB);
      }
      var Si = firstOrder / n / V;
      var STi = totalEffect / (2 * n * V);
      // 数值上限制在 [0,1] 附近，避免采样噪声导致的负数
      Si = Math.max(0, Math.min(1, Si));
      STi = Math.max(0, Math.min(1, STi));
      return {
        name: nm,
        firstOrder: Si,
        totalEffect: STi,
        // 交互效应：总效应减去一阶效应
        interaction: Math.max(0, STi - Si)
      };
    });
    factors.sort(function(a, b){ return b.totalEffect - a.totalEffect; });
    var sumFirst = factors.reduce(function(s, f){ return s + f.firstOrder; }, 0);
    var sumTotal = factors.reduce(function(s, f){ return s + f.totalEffect; }, 0);
    return {
      factors: factors,
      totalVariance: V,
      sumFirstOrder: sumFirst,
      sumTotalEffect: sumTotal,
      // 一阶之和明显小于 1 说明交互作用重要
      interactionDominant: sumFirst < 0.7,
      note: sumFirst < 0.7
        ? '一阶指数之和只有 ' + sumFirst.toFixed(2) + '，说明大部分影响来自变量之间的交互'
        : '影响主要来自各变量的独立作用'
    };
  }

  /* ------------------------------------------------------------------------
   * 四、FAST（傅里叶振幅敏感性检验）
   * 给每个变量指定不同的频率，通过输出频谱的振幅估计敏感性。
   * ---------------------------------------------------------------------- */
  function fast(model, ranges, opts){
    opts = opts || {};
    var N = opts.samples || 256;   // 需为偶数
    if (N % 2 !== 0) N += 1;
    var M = opts.harmonics || 4;
    var names = Object.keys(ranges);
    var k = names.length;
    // 分配搜索频率（互不相同，避免混叠）
    var freqs = [];
    for (var i = 0; i < k; i++) freqs.push(1 + i * 2);
    var results = names.map(function(nm, idx){ return { name: nm, variance: 0 }; });

    // 基础输出总方差
    var outputs = [];
    for (var s = 0; s < N; s++){
      var params = {};
      names.forEach(function(nm, j){
        var lo = ranges[nm][0], hi = ranges[nm][1];
        var theta = 2 * Math.PI * freqs[j] * s / N;
        // 用正弦变换把参数映射到区间内
        var u = 0.5 + Math.asin(Math.sin(theta)) / Math.PI;
        params[nm] = lo + u * (hi - lo);
      });
      outputs.push(model(params));
    }
    var meanOut = outputs.reduce(function(a, b){ return a + b; }, 0) / N;
    var totalVar = outputs.reduce(function(a, b){ return a + (b - meanOut) * (b - meanOut); }, 0) / N;

    // 对每个变量，在它的频率及其谐波上取振幅
    results.forEach(function(res, idx){
      var sumAmp = 0;
      for (var h = 1; h <= M; h++){
        var re = 0, im = 0;
        for (var t = 0; t < N; t++){
          var angle = 2 * Math.PI * freqs[idx] * h * t / N;
          re += (outputs[t] - meanOut) * Math.cos(angle);
          im -= (outputs[t] - meanOut) * Math.sin(angle);
        }
        sumAmp += re * re + im * im;
      }
      // 归一化到方差份额
      res.variance = totalVar > EPS ? (2 * sumAmp / (N * N)) / totalVar : 0;
      res.ratio = Math.max(0, Math.min(1, res.variance));
    });
    results.sort(function(a, b){ return b.ratio - a.ratio; });
    return { factors: results, totalVariance: totalVar,
             note: 'FAST 把总方差按频率分解，比例即该变量的主效应份额' };
  }

  /* ------------------------------------------------------------------------
   * 五、情景网格
   * ---------------------------------------------------------------------- */
  function scenarioGrid(model, baseline, varA, varB, steps){
    steps = steps || 10;
    var grid = [];
    var rangeA = varA.range, rangeB = varB.range;
    var minV = Infinity, maxV = -Infinity;
    for (var i = 0; i <= steps; i++){
      var row = [];
      for (var j = 0; j <= steps; j++){
        var p = Object.assign({}, baseline);
        p[varA.name] = rangeA[0] + (rangeA[1] - rangeA[0]) * i / steps;
        p[varB.name] = rangeB[0] + (rangeB[1] - rangeB[0]) * j / steps;
        var v = model(p);
        row.push(v);
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      grid.push(row);
    }
    // 判断单调性：沿两个方向是否都单调
    function monotonic(axis){
      var inc = true, dec = true;
      for (var a = 0; a <= steps; a++){
        for (var b = 1; b <= steps; b++){
          var prev, cur;
          if (axis === 'i'){ prev = grid[b-1][a]; cur = grid[b][a]; }
          else { prev = grid[a][b-1]; cur = grid[a][b]; }
          if (cur < prev - 1e-9) inc = false;
          if (cur > prev + 1e-9) dec = false;
        }
      }
      return inc ? 'increasing' : dec ? 'decreasing' : 'non-monotonic';
    }
    return {
      grid: grid, min: minV, max: maxV, range: maxV - minV,
      directionA: monotonic('i'), directionB: monotonic('j'),
      note: (monotonic('i') === 'non-monotonic' || monotonic('j') === 'non-monotonic')
        ? '存在非单调区域，说明有临界点或饱和效应' : '在两个维度上都单调，容易判断'
    };
  }

  /* ------------------------------------------------------------------------
   * 六、两变量盈亏平衡线
   * 找使输出 = 0（或指定目标）的 (a,b) 组合
   * ---------------------------------------------------------------------- */
  function breakEvenCurve(model, baseline, varA, varB, target, steps){
    target = target || 0;
    steps = steps || 20;
    var points = [];
    var rangeA = varA.range, rangeB = varB.range;
    for (var i = 0; i <= steps; i++){
      var a = rangeA[0] + (rangeA[1] - rangeA[0]) * i / steps;
      // 固定 a，在 b 上二分找零点
      var lo = rangeB[0], hi = rangeB[1];
      var pLo = Object.assign({}, baseline); pLo[varA.name] = a; pLo[varB.name] = lo;
      var pHi = Object.assign({}, baseline); pHi[varA.name] = a; pHi[varB.name] = hi;
      var fLo = model(pLo) - target, fHi = model(pHi) - target;
      if (fLo * fHi > 0) continue;   // 该 a 下无解
      for (var it = 0; it < 60; it++){
        var mid = (lo + hi) / 2;
        var pMid = Object.assign({}, baseline); pMid[varA.name] = a; pMid[varB.name] = mid;
        var fMid = model(pMid) - target;
        if (fLo * fMid <= 0){ hi = mid; fHi = fMid; } else { lo = mid; fLo = fMid; }
      }
      points.push({ a: a, b: (lo + hi) / 2 });
    }
    return { points: points, count: points.length,
             note: points.length > 1 ? '临界线由 ' + points.length + ' 个点构成，线上方与下方结论相反' :
                   '只有一个临界点，空间几乎被单一方向决定' };
  }

  /* ------------------------------------------------------------------------
   * 七、稳健性评估
   * 综合多个方法的结论是否一致
   * ---------------------------------------------------------------------- */
  function robustness(tornadoRes, morrisRes, sobolRes){
    var t1 = tornadoRes.topFactor;
    var m1 = morrisRes.topFactor;
    var s1 = sobolRes.factors[0] ? sobolRes.factors[0].name : null;
    var agree = (t1 === m1) + (m1 === s1) + (t1 === s1);
    return {
      tornadoTop: t1, morrisTop: m1, sobolTop: s1,
      agreement: agree / 3,
      verdict: agree === 3 ? '三种方法一致指向同一个最关键变量，结论稳健' :
               agree >= 1 ? '方法间有分歧，说明该变量的影响依赖于扰动方式' :
               '各方法结论完全不同，需谨慎解读'
    };
  }

  var API = {
    tornado: tornado, morris: morris, sobol: sobol, fast: fast,
    scenarioGrid: scenarioGrid, breakEvenCurve: breakEvenCurve, robustness: robustness,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // 测试模型：y = 2a + 0.5b + 0.1ab（a 主导，b 次要，有交互）
      var model = function(p){ return 2 * p.a + 0.5 * p.b + 0.1 * p.a * p.b; };
      var baseline = { a: 1, b: 1 };
      var ranges = { a: [0, 2], b: [0, 2] };

      // Tornado
      var tor = tornado(model, baseline, ranges);
      chk('Tornado 基准值', near(tor.baseline, 2.6, 1e-9), tor.baseline.toFixed(3));
      chk('Tornado 主导因素是 a', tor.topFactor === 'a', tor.topFactor);
      chk('Tornado a 摆动更大', tor.factors[0].swing > tor.factors[1].swing,
          tor.factors[0].swing.toFixed(2) + ' vs ' + tor.factors[1].swing.toFixed(2));
      chk('Tornado 相对值归一', near(tor.factors[0].relative, 1, 1e-9));

      // Morris
      var mor = morris(model, baseline, ranges, { trajectories: 12, seed: 5 });
      chk('Morris 主导因素是 a', mor.topFactor === 'a', mor.topFactor);
      chk('Morris μ* 非负', mor.factors.every(function(f){ return f.muStar >= 0; }));
      chk('Morris a 的 μ* 大于 b', mor.factors[0].muStar > mor.factors[1].muStar,
          mor.factors[0].muStar.toFixed(3) + ' vs ' + mor.factors[1].muStar.toFixed(3));

      // Sobol
      var sob = sobol(model, ranges, { samples: 150, seed: 9 });
      chk('Sobol 有一阶指数', sob.factors.length === 2);
      chk('Sobol 总效应在[0,1]', sob.factors.every(function(f){ return f.totalEffect >= 0 && f.totalEffect <= 1.01; }),
          JSON.stringify(sob.factors.map(function(f){return f.totalEffect.toFixed(3)})));
      chk('Sobol a 主导', sob.factors[0].name === 'a', sob.factors[0].name);
      chk('Sobol a 一阶>0.5', sob.factors[0].firstOrder > 0.5, sob.factors[0].firstOrder.toFixed(3));
      // 交互效应：总效应应大于一阶
      chk('Sobol 总效应≥一阶', sob.factors.every(function(f){ return f.totalEffect >= f.firstOrder - 1e-6; }));

      // 纯可加模型应交互很小
      var additive = function(p){ return 3 * p.a + 1 * p.b; };
      var sobAdd = sobol(additive, ranges, { samples: 150, seed: 11 });
      var totalInteraction = sobAdd.factors.reduce(function(s, f){ return s + f.interaction; }, 0);
      chk('可加模型交互小', totalInteraction < 0.25, totalInteraction.toFixed(3));
      chk('可加模型一阶和≈1', near(sobAdd.sumFirstOrder, 1, 0.2), sobAdd.sumFirstOrder.toFixed(3));

      // FAST
      var fst = fast(model, ranges, { samples: 128 });
      chk('FAST 返回因素', fst.factors.length === 2);
      chk('FAST 主导是 a', fst.factors[0].name === 'a', fst.factors[0].name);
      chk('FAST 比例在[0,1]', fst.factors.every(function(f){ return f.ratio >= 0 && f.ratio <= 1; }));

      // 情景网格
      var grid = scenarioGrid(model, baseline,
        { name: 'a', range: [0, 2] }, { name: 'b', range: [0, 2] }, 8);
      chk('网格维度 9×9', grid.grid.length === 9 && grid.grid[0].length === 9);
      chk('网格单调递增', grid.directionA === 'increasing' && grid.directionB === 'increasing',
          grid.directionA + '/' + grid.directionB);
      chk('网格最大值>最小值', grid.max > grid.min);

      // 盈亏平衡线：y = a - b，target=0 → b=a
      var be = breakEvenCurve(function(p){ return p.a - p.b; }, { a: 1, b: 1 },
        { name: 'a', range: [0, 2] }, { name: 'b', range: [0, 2] }, 0, 8);
      chk('盈亏平衡线有点', be.count > 1, String(be.count));
      chk('平衡线满足 b≈a', be.points.every(function(pt){ return Math.abs(pt.a - pt.b) < 0.05; }),
          JSON.stringify(be.points.slice(0, 2)));

      // 稳健性
      var rb = robustness(tor, mor, sob);
      chk('稳健性判定一致', rb.agreement === 1, rb.agreement.toFixed(2));
      chk('稳健性有结论', rb.verdict.length > 10);

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.SensitivityAdvanced = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
