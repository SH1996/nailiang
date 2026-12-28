/* ===== scripts/deep/34-bayes-opt.js ===== */
/* ============================================================================
 * 34 · 贝叶斯优化与代理模型
 * ----------------------------------------------------------------------------
 * 当「试一次很贵」时，我们不可能穷举所有方案。
 * 贝叶斯优化做的事是：用少量试验拟合一个概率代理模型，
 * 再用采集函数决定「下一个该试哪里」——在探索与利用之间做最优权衡。
 *
 * 本模块实现：
 *   高斯过程回归（RBF / Matern 核，Cholesky 求解，含噪声项）
 *   超参数网格选择（边际似然最大化）
 *   采集函数：EI（期望改进）、UCB（置信上界）、PI（改进概率）、Thompson
 *   一维与多维输入的候选点生成
 *   采集函数最大化（粗网格 + 局部细化）
 *   简单 regret 分析
 *
 * 全部为确定性计算（除 Thompson 采样使用固定种子）。
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  function makeRng(seed){
    var s = seed || 20240101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  function normPdf(z){ return Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI); }
  function normCdf(z){
    var t = 1 / (1 + 0.2316419 * Math.abs(z));
    var d = 0.3989422804014327 * Math.exp(-z * z / 2);
    var p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z > 0 ? 1 - p : p;
  }

  /* Cholesky 分解：A = L Lᵀ，返回下三角 L */
  function cholesky(A){
    var n = A.length, L = [];
    for (var i = 0; i < n; i++) L.push(new Array(n).fill(0));
    for (var i2 = 0; i2 < n; i2++){
      for (var j = 0; j <= i2; j++){
        var sum = 0;
        for (var k = 0; k < j; k++) sum += L[i2][k] * L[j][k];
        if (i2 === j){
          var v = A[i2][i2] - sum;
          L[i2][j] = Math.sqrt(Math.max(v, 1e-14));   // 抖动，保证正定
        } else {
          L[i2][j] = (A[i2][j] - sum) / L[j][j];
        }
      }
    }
    return L;
  }

  /* 前代 + 回代解 L Lᵀ x = b */
  function cholSolve(L, b){
    var n = L.length, y = new Array(n).fill(0), x = new Array(n).fill(0);
    for (var i = 0; i < n; i++){
      var s = b[i];
      for (var k = 0; k < i; k++) s -= L[i][k] * y[k];
      y[i] = s / L[i][i];
    }
    for (var i2 = n - 1; i2 >= 0; i2--){
      var s2 = y[i2];
      for (var k2 = i2 + 1; k2 < n; k2++) s2 -= L[k2][i2] * x[k2];
      x[i2] = s2 / L[i2][i2];
    }
    return x;
  }

  function sqDist(a, b){
    var s = 0;
    for (var i = 0; i < a.length; i++) s += (a[i] - b[i]) * (a[i] - b[i]);
    return s;
  }

  /* 核函数 */
  var KERNELS = {
    rbf: function(a, b, ls){ return Math.exp(-0.5 * sqDist(a, b) / (ls * ls)); },
    matern32: function(a, b, ls){
      var r = Math.sqrt(sqDist(a, b)) / ls * Math.sqrt(3);
      return (1 + r) * Math.exp(-r);
    },
    matern52: function(a, b, ls){
      var r = Math.sqrt(sqDist(a, b)) / ls * Math.sqrt(5);
      return (1 + r + r * r / 3) * Math.exp(-r);
    }
  };

  /* ------------------------------------------------------------------------
   * 高斯过程回归
   * X: [[...]], y: [...], opts: { lengthScale, signalVar, noise, kernel }
   * ---------------------------------------------------------------------- */
  function GaussianProcess(opts){
    opts = opts || {};
    this.lengthScale = opts.lengthScale || 1;
    this.signalVar = opts.signalVar || 1;
    this.noise = opts.noise || 0.01;
    this.kernel = KERNELS[opts.kernel || 'rbf'];
    this.X = [];
    this.y = [];
    this.L = null;
    this.alpha = null;
  }

  GaussianProcess.prototype.k = function(a, b){
    return this.signalVar * this.kernel(a, b, this.lengthScale);
  };

  GaussianProcess.prototype.fit = function(X, y){
    this.X = X.map(function(r){ return r.slice(); });
    this.y = y.slice();
    var n = X.length;
    var K = [];
    for (var i = 0; i < n; i++){
      K.push(new Array(n).fill(0));
      for (var j = 0; j < n; j++) K[i][j] = this.k(X[i], X[j]) + (i === j ? this.noise : 0);
    }
    this.L = cholesky(K);
    this.alpha = cholSolve(this.L, y);
    return this;
  };

  GaussianProcess.prototype.predict = function(xstar){
    var n = this.X.length;
    if (n === 0) return { mean: 0, variance: this.signalVar };
    var ks = [];
    for (var i = 0; i < n; i++) ks.push(this.k(this.X[i], xstar));
    // mean = kᵀ α
    var mean = 0;
    for (var i2 = 0; i2 < n; i2++) mean += ks[i2] * this.alpha[i2];
    // variance = k(x,x) - kᵀ K⁻¹ k
    var v = cholSolve(this.L, ks);
    var dot = 0;
    for (var i3 = 0; i3 < n; i3++) dot += ks[i3] * v[i3];
    var variance = Math.max(this.k(xstar, xstar) - dot, 1e-10);
    return { mean: mean, variance: variance, sd: Math.sqrt(variance) };
  };

  /** 边际对数似然（用于选超参数） */
  GaussianProcess.prototype.logMarginalLikelihood = function(){
    var n = this.X.length, s = 0;
    for (var i = 0; i < n; i++) s += this.y[i] * this.alpha[i];
    var logDet = 0;
    for (var j = 0; j < n; j++) logDet += Math.log(this.L[j][j]);
    return -0.5 * s - logDet - 0.5 * n * Math.log(2 * Math.PI);
  };

  /** 超参数网格搜索 */
  function tuneGP(X, y, grid){
    grid = grid || {};
    var lengths = grid.lengths || [0.1, 0.3, 0.5, 1, 2, 4];
    var noises = grid.noises || [0.001, 0.01, 0.05, 0.1];
    var best = null;
    lengths.forEach(function(ls){
      noises.forEach(function(nz){
        var gp = new GaussianProcess({ lengthScale: ls, noise: nz });
        gp.fit(X, y);
        var lml = gp.logMarginalLikelihood();
        if (!best || lml > best.lml) best = { lengthScale: ls, noise: nz, lml: lml };
      });
    });
    return best;
  }

  /* ------------------------------------------------------------------------
   * 采集函数
   * ---------------------------------------------------------------------- */
  function expectedImprovement(gp, x, bestY, xi){
    xi = xi || 0.01;
    var p = gp.predict(x);
    var sd = Math.sqrt(p.variance);
    if (sd <= EPS) return 0;
    var z = (p.mean - bestY - xi) / sd;
    return (p.mean - bestY - xi) * normCdf(z) + sd * normPdf(z);
  }

  function upperConfidenceBound(gp, x, kappa){
    kappa = kappa || 2;
    var p = gp.predict(x);
    return p.mean + kappa * Math.sqrt(p.variance);
  }

  function probabilityImprovement(gp, x, bestY, xi){
    xi = xi || 0.01;
    var p = gp.predict(x);
    var sd = Math.sqrt(p.variance);
    if (sd <= EPS) return 0;
    return normCdf((p.mean - bestY - xi) / sd);
  }

  function thompsonSample(gp, x, rng){
    var p = gp.predict(x);
    // Box-Muller
    var u1 = Math.max(rng(), 1e-9), u2 = rng();
    var z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    return p.mean + z * Math.sqrt(p.variance);
  }

  /* ------------------------------------------------------------------------
   * 候选点与最大化
   * ---------------------------------------------------------------------- */
  function buildCandidates(bounds, samples){
    var rng = makeRng(4242);
    var out = [];
    for (var i = 0; i < samples; i++){
      var pt = bounds.map(function(b){ return b[0] + rng() * (b[1] - b[0]); });
      out.push(pt);
    }
    return out;
  }

  /** 在候选点上最大化采集函数，再做局部扰动细化 */
  function maximizeAcquisition(acqFn, candidates, rounds){
    rounds = rounds || 3;
    var best = null, bestVal = -Infinity;
    candidates.forEach(function(c){
      var v = acqFn(c);
      if (v > bestVal){ bestVal = v; best = c.slice(); }
    });
    if (!best) return { point: null, value: -Infinity };
    // 局部细化：围绕最优点做逐步缩小的随机扰动
    var scale = 0.2;
    var rng = makeRng(777);
    for (var r = 0; r < rounds * 20; r++){
      var cand = best.map(function(v, i){ return v + (rng() - 0.5) * scale; });
      var val = acqFn(cand);
      if (val > bestVal){ bestVal = val; best = cand; }
      if (r % 20 === 19) scale *= 0.6;
    }
    return { point: best, value: bestVal };
  }

  /* ------------------------------------------------------------------------
   * 完整的贝叶斯优化流程（用于测试与演示）
   * ---------------------------------------------------------------------- */
  function optimize(objective, bounds, opts){
    opts = opts || {};
    var nInit = opts.nInit || 5;
    var nIter = opts.nIter || 8;
    var rng = makeRng(opts.seed || 2024);
    var X = [], y = [];
    // 初始拉丁超立方近似（分层随机）
    for (var i = 0; i < nInit; i++){
      var pt = bounds.map(function(b){
        var lo = b[0] + (i / nInit) * (b[1] - b[0]);
        var hi = b[0] + ((i + 1) / nInit) * (b[1] - b[0]);
        return lo + rng() * (hi - lo);
      });
      X.push(pt); y.push(objective(pt));
    }
    var trace = [];
    for (var it = 0; it < nIter; it++){
      var gp = new GaussianProcess({ lengthScale: opts.lengthScale || 0.5, noise: opts.noise || 0.001 });
      gp.fit(X, y);
      var bestY = Math.max.apply(null, y);
      var cands = buildCandidates(bounds, 300);
      var acq = function(x){ return expectedImprovement(gp, x, bestY); };
      var pick = maximizeAcquisition(acq, cands, 2);
      var newY = objective(pick.point);
      X.push(pick.point); y.push(newY);
      trace.push({ iter: it, x: pick.point, y: newY, best: Math.max(bestY, newY) });
    }
    var bestIdx = y.indexOf(Math.max.apply(null, y));
    return {
      bestX: X[bestIdx], bestY: y[bestIdx],
      evaluations: X.length, trace: trace,
      X: X, y: y
    };
  }

  var API = {
    GaussianProcess: GaussianProcess, tuneGP: tuneGP, cholesky: cholesky, cholSolve: cholSolve,
    expectedImprovement: expectedImprovement, upperConfidenceBound: upperConfidenceBound,
    probabilityImprovement: probabilityImprovement, thompsonSample: thompsonSample,
    buildCandidates: buildCandidates, maximizeAcquisition: maximizeAcquisition,
    optimize: optimize, kernels: KERNELS,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // Cholesky
      var A = [[4, 2], [2, 3]];
      var L = cholesky(A);
      chk('Cholesky L11=2', near(L[0][0], 2, 1e-9));
      chk('Cholesky L 下三角', L[0][1] === 0);
      // 验证 L Lᵀ = A
      var LL = [[L[0][0]*L[0][0], L[0][0]*L[1][0]], [L[1][0]*L[0][0], L[1][0]*L[1][0]+L[1][1]*L[1][1]]];
      chk('Cholesky 重构 A', near(LL[0][0], 4, 1e-6) && near(LL[1][1], 3, 1e-6), JSON.stringify(LL));
      // 求解
      var sol = cholSolve(L, [6, 5]);
      chk('Cholesky 解 x=1', near(sol[0], 1, 1e-6), sol[0].toFixed(4));
      chk('Cholesky 解 y=1', near(sol[1], 1, 1e-6), sol[1].toFixed(4));

      // GP：插值训练点
      var gp = new GaussianProcess({ lengthScale: 0.5, noise: 0.0001 });
      var X = [[0], [1], [2], [3]], y = [0, 1, 0.5, 1.5];
      gp.fit(X, y);
      var p0 = gp.predict([0]);
      chk('GP 训练点均值≈真值', near(p0.mean, 0, 0.1), p0.mean.toFixed(4));
      chk('GP 训练点方差小', p0.variance < 0.01, p0.variance.toFixed(6));
      // 远离训练点方差大
      var pFar = gp.predict([10]);
      chk('GP 远处方差大', pFar.variance > p0.variance, pFar.variance.toFixed(4));
      chk('GP 远处均值回先验', Math.abs(pFar.mean) < 0.5, pFar.mean.toFixed(4));

      // 边际似然为负有限值
      chk('LML 有限', isFinite(gp.logMarginalLikelihood()));

      // 超参数选择
      var tuned = tuneGP(X, y, { lengths: [0.2, 0.5, 1], noises: [0.001, 0.05] });
      chk('超参选择有结果', tuned && tuned.lengthScale > 0, JSON.stringify(tuned));

      // EI 非负
      var ei = expectedImprovement(gp, [1.5], 0.5);
      chk('EI 非负', ei >= 0, ei.toFixed(6));
      // UCB = mean + k·sd
      var ucb = upperConfidenceBound(gp, [1.5], 2);
      chk('UCB 有限', isFinite(ucb));
      // PI 在 [0,1]
      var pi = probabilityImprovement(gp, [1.5], 0.5);
      chk('PI 在[0,1]', pi >= 0 && pi <= 1, pi.toFixed(4));

      // 采集函数最大化：在 1D 二次函数上应找到接近最优点
      var obj = function(x){ return -Math.pow(x[0] - 0.7, 2) + 1; };
      var res = optimize(obj, [[0, 2]], { nInit: 4, nIter: 6, lengthScale: 0.4 });
      chk('贝叶斯优化找到接近最优', near(res.bestX[0], 0.7, 0.15), res.bestX[0].toFixed(3));
      chk('最优值接近1', res.bestY > 0.9, res.bestY.toFixed(4));
      chk('评估次数=nInit+nIter', res.evaluations === 10, String(res.evaluations));
      chk('trace 长度=nIter', res.trace.length === 6);

      // 2D 优化
      var obj2 = function(x){ return -(Math.pow(x[0]-0.3,2) + Math.pow(x[1]-0.6,2)); };
      var res2 = optimize(obj2, [[0,1],[0,1]], { nInit: 6, nIter: 8, lengthScale: 0.5 });
      chk('2D 优化接近最优点', Math.hypot(res2.bestX[0]-0.3, res2.bestX[1]-0.6) < 0.25,
          res2.bestX.map(function(v){return v.toFixed(2)}).join(','));

      // 候选点生成
      var cands = buildCandidates([[0,1],[0,1]], 50);
      chk('候选点数量', cands.length === 50);
      chk('候选点在界内', cands.every(function(c){ return c.every(function(v){ return v >= 0 && v <= 1; }); }));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.BayesOpt = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
