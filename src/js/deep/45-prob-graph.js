/* ===== scripts/deep/45-prob-graph.js ===== */
/* ============================================================================
 * 45 · 概率图模型进阶：推断与学习
 * ----------------------------------------------------------------------------
 * 有了网络结构还不够，真正难的是「在这个结构上算出后验」。
 * 精确推断在一般图上不可行（#P-hard），所以工程上要会三件事：
 *   能精确就精确（前向-后向、消元树）
 *   不能精确就近似（变分、粒子滤波）
 *   参数不知道就从数据学（EM、Baum-Welch）
 *
 * 本模块实现：
 *   隐马尔可夫前向-后向（平滑、边缘后验）
 *   Baum-Welch 参数学习
 *   高斯混合 GMM 与 EM
 *   平均场变分推断（GMM）
 *   粒子滤波（SIR，含重采样）
 *   Metropolis-Hastings 采样
 *   Gibbs 采样
 *   消元树构建（moralize + 最小度消元）与信念传播
 *   模型选择：AIC / BIC
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-300;

  function makeRng(seed){
    var s = seed || 20240101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }
  function normalize(v){
    var s = sum(v);
    if (s <= EPS) return v.map(function(){ return 1 / v.length; });
    return v.map(function(x){ return x / s; });
  }
  function logSumExp(arr){
    var mx = Math.max.apply(null, arr);
    if (mx === -Infinity) return -Infinity;
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += Math.exp(arr[i] - mx);
    return mx + Math.log(s);
  }

  /* ========================================================================
   * 一、HMM 前向-后向
   * ====================================================================== */
  function forwardBackward(obs, A, B, pi){
    var T = obs.length, N = pi.length;
    // α[t][i] = P(o_1..o_t, s_t=i)
    var alpha = [], scale = [];
    for (var t = 0; t < T; t++) alpha.push(new Array(N).fill(0));
    for (var i = 0; i < N; i++) alpha[0][i] = pi[i] * B[i][obs[0]];
    var s0 = sum(alpha[0]);
    if (s0 > EPS) for (var i2 = 0; i2 < N; i2++) alpha[0][i2] /= s0;
    scale.push(s0);
    for (var t2 = 1; t2 < T; t2++){
      for (var j = 0; j < N; j++){
        var acc = 0;
        for (var k = 0; k < N; k++) acc += alpha[t2 - 1][k] * A[k][j];
        alpha[t2][j] = acc * B[j][obs[t2]];
      }
      var st = sum(alpha[t2]);
      if (st > EPS) for (var j2 = 0; j2 < N; j2++) alpha[t2][j2] /= st;
      scale.push(st);
    }
    // β[t][i] = P(o_{t+1}..o_T | s_t=i) / 缩放
    var beta = [];
    for (var t3 = 0; t3 < T; t3++) beta.push(new Array(N).fill(0));
    for (var i3 = 0; i3 < N; i3++) beta[T - 1][i3] = 1;
    for (var t4 = T - 2; t4 >= 0; t4--){
      for (var i4 = 0; i4 < N; i4++){
        var acc2 = 0;
        for (var j3 = 0; j3 < N; j3++) acc2 += A[i4][j3] * B[j3][obs[t4 + 1]] * beta[t4 + 1][j3];
        beta[t4][i4] = acc2 / (scale[t4 + 1] || 1);
      }
    }
    // γ[t][i] = P(s_t=i | o_1..o_T)
    var gamma = [];
    for (var t5 = 0; t5 < T; t5++){
      var g = [];
      for (var i5 = 0; i5 < N; i5++) g.push(alpha[t5][i5] * beta[t5][i5]);
      gamma.push(normalize(g));
    }
    // 对数似然
    var logLik = 0;
    for (var t6 = 0; t6 < T; t6++) logLik += Math.log(Math.max(scale[t6], EPS));
    return { alpha: alpha, beta: beta, gamma: gamma, scale: scale, logLikelihood: logLik };
  }

  /** Baum-Welch：无监督学习 HMM 参数 */
  function baumWelch(obs, N, M, opts){
    opts = opts || {};
    var iter = opts.iter || 40, rng = makeRng(opts.seed || 5);
    var T = obs.length;
    // 随机初始化
    var A = [], B = [], pi = normalize(Array.from({ length: N }, function(){ return rng() + 0.1; }));
    for (var i = 0; i < N; i++){
      A.push(normalize(Array.from({ length: N }, function(){ return rng() + 0.1; })));
      B.push(normalize(Array.from({ length: M }, function(){ return rng() + 0.1; })));
    }
    var lastLL = -Infinity;
    for (var it = 0; it < iter; it++){
      var fb = forwardBackward(obs, A, B, pi);
      // ξ[t][i][j]
      var xiSum = [];
      for (var a = 0; a < N; a++) xiSum.push(new Array(N).fill(0));
      for (var t = 0; t < T - 1; t++){
        var denom = 0, num = [];
        for (var p = 0; p < N; p++){ num.push([]); for (var q = 0; q < N; q++){ num[p][q] = fb.alpha[t][p] * A[p][q] * B[q][obs[t + 1]] * fb.beta[t + 1][q]; denom += num[p][q]; } }
        if (denom > EPS){
          for (var p2 = 0; p2 < N; p2++) for (var q2 = 0; q2 < N; q2++) xiSum[p2][q2] += num[p2][q2] / denom;
        }
      }
      // 更新
      var newPi = fb.gamma[0].slice();
      var newA = [];
      for (var i2 = 0; i2 < N; i2++){
        var rowSum = 0;
        for (var j = 0; j < N; j++) rowSum += xiSum[i2][j];
        newA.push(rowSum > EPS ? xiSum[i2].map(function(x){ return x / rowSum; }) : A[i2].slice());
      }
      var newB = [];
      for (var i3 = 0; i3 < N; i3++){
        var cnt = new Array(M).fill(0), tot = 0;
        for (var t2 = 0; t2 < T; t2++){ cnt[obs[t2]] += fb.gamma[t2][i3]; tot += fb.gamma[t2][i3]; }
        newB.push(tot > EPS ? cnt.map(function(x){ return x / tot; }) : B[i3].slice());
      }
      A = newA; B = newB; pi = newPi;
      if (Math.abs(fb.logLikelihood - lastLL) < 1e-6) break;
      lastLL = fb.logLikelihood;
    }
    return { A: A, B: B, pi: pi, logLikelihood: lastLL };
  }

  /** Viterbi 解码（最优状态序列） */
  function viterbi(obs, A, B, pi){
    var T = obs.length, N = pi.length;
    var delta = [], psi = [];
    for (var t = 0; t < T; t++){ delta.push(new Array(N).fill(0)); psi.push(new Array(N).fill(0)); }
    for (var i = 0; i < N; i++) delta[0][i] = Math.log(pi[i] + EPS) + Math.log(B[i][obs[0]] + EPS);
    for (var t2 = 1; t2 < T; t2++){
      for (var j = 0; j < N; j++){
        var best = -Infinity, arg = 0;
        for (var k = 0; k < N; k++){
          var v = delta[t2 - 1][k] + Math.log(A[k][j] + EPS);
          if (v > best){ best = v; arg = k; }
        }
        delta[t2][j] = best + Math.log(B[j][obs[t2]] + EPS);
        psi[t2][j] = arg;
      }
    }
    var last = 0, bestLast = -Infinity;
    for (var i2 = 0; i2 < N; i2++) if (delta[T - 1][i2] > bestLast){ bestLast = delta[T - 1][i2]; last = i2; }
    var path = [last];
    for (var t3 = T - 1; t3 > 0; t3--) path.unshift(psi[t3][path[0]]);
    return { path: path, logProb: bestLast };
  }

  /* ========================================================================
   * 二、GMM 与 EM
   * ====================================================================== */
  function gaussianPdf(x, mu, sigma){
    var v = sigma * sigma;
    return Math.exp(-(x - mu) * (x - mu) / (2 * v)) / Math.sqrt(2 * Math.PI * v);
  }

  function emGMM(data, K, opts){
    opts = opts || {};
    var iter = opts.iter || 100, tol = opts.tol || 1e-8;
    var rng = makeRng(opts.seed || 17);
    var n = data.length;
    // 初始化：随机选 K 个点做均值
    var means = [], vars = [], weights = [];
    for (var k = 0; k < K; k++){
      means.push(data[Math.floor(rng() * n)]);
      vars.push(1.0);
      weights.push(1 / K);
    }
    var lastLL = -Infinity, ll = 0;
    for (var it = 0; it < iter; it++){
      // E 步：责任度
      var resp = [];
      for (var i = 0; i < n; i++){
        var r = [];
        for (var k2 = 0; k2 < K; k2++) r.push(weights[k2] * gaussianPdf(data[i], means[k2], vars[k2]));
        resp.push(normalize(r));
      }
      // M 步
      ll = 0;
      for (var k3 = 0; k3 < K; k3++){
        var Nk = 0, sumX = 0, sumX2 = 0;
        for (var i2 = 0; i2 < n; i2++){
          Nk += resp[i2][k3];
          sumX += resp[i2][k3] * data[i2];
          sumX2 += resp[i2][k3] * data[i2] * data[i2];
        }
        if (Nk < 1e-6) continue;
        weights[k3] = Nk / n;
        means[k3] = sumX / Nk;
        vars[k3] = Math.max(1e-6, sumX2 / Nk - means[k3] * means[k3]);
      }
      // 对数似然
      for (var i3 = 0; i3 < n; i3++){
        var mix = 0;
        for (var k4 = 0; k4 < K; k4++) mix += weights[k4] * gaussianPdf(data[i3], means[k4], vars[k4]);
        ll += Math.log(Math.max(mix, EPS));
      }
      if (Math.abs(ll - lastLL) < tol) break;
      lastLL = ll;
    }
    // 用目标函数的参数个数算 BIC
    var nParams = 3 * K - 1;
    var bic = -2 * ll + nParams * Math.log(n);
    var aic = -2 * ll + 2 * nParams;
    return { means: means, vars: vars, weights: weights, logLikelihood: ll, bic: bic, aic: aic, K: K };
  }

  /* ========================================================================
   * 三、平均场变分推断（GMM，简化）
   * 用 q(z) 与 q(μ,σ) 的因子分解近似后验，迭代更新。
   * ====================================================================== */
  function variationalGMM(data, K, opts){
    opts = opts || {};
    var iter = opts.iter || 100;
    var rng = makeRng(opts.seed || 23);
    var n = data.length;
    var means = [], vars = [];
    for (var k = 0; k < K; k++){
      means.push(data[Math.floor(rng() * n)]);
      vars.push(1.0);
    }
    // 变分参数：每个簇的先验强度
    var alphaPrior = 1.0, betaPrior = 1e-3;
    var resp = [];
    for (var i = 0; i < n; i++) resp.push(new Array(K).fill(1 / K));
    var elbo = -Infinity;
    for (var it = 0; it < iter; it++){
      // 更新 q(z)
      for (var i2 = 0; i2 < n; i2++){
        var logR = [];
        for (var k2 = 0; k2 < K; k2++){
          logR.push(Math.log(1 / K + EPS) - 0.5 * Math.log(vars[k2] + EPS) -
                    0.5 * (data[i2] - means[k2]) * (data[i2] - means[k2]) / (vars[k2] + EPS));
        }
        var mx = Math.max.apply(null, logR);
        var ex = logR.map(function(v){ return Math.exp(v - mx); });
        resp[i2] = normalize(ex);
      }
      // 更新 q(μ)
      for (var k3 = 0; k3 < K; k3++){
        var Nk = 0, sumX = 0;
        for (var i3 = 0; i3 < n; i3++){ Nk += resp[i3][k3]; sumX += resp[i3][k3] * data[i3]; }
        var posteriorPrec = alphaPrior + Nk / Math.max(vars[k3], EPS);
        means[k3] = (Nk * (sumX / Math.max(Nk, EPS)) / Math.max(vars[k3], EPS)) / posteriorPrec;
        vars[k3] = 1 / posteriorPrec + betaPrior;
      }
      // ELBO 近似（只算重构项，够用于收敛判断）
      var newElbo = 0;
      for (var i4 = 0; i4 < n; i4++){
        for (var k4 = 0; k4 < K; k4++){
          if (resp[i4][k4] > 1e-6){
            newElbo -= resp[i4][k4] * (0.5 * Math.log(vars[k4] + EPS) +
                      0.5 * (data[i4] - means[k4]) * (data[i4] - means[k4]) / (vars[k4] + EPS));
          }
        }
      }
      if (Math.abs(newElbo - elbo) < 1e-6) break;
      elbo = newElbo;
    }
    return { means: means, vars: vars, responsibilities: resp, elbo: elbo,
             note: '变分推断给的是后验的近似，不是精确值；但比 MCMC 快得多' };
  }

  /* ========================================================================
   * 四、粒子滤波（SIR）
   * 状态转移 x_t = x_{t-1} + 噪声；观测 y_t = x_t + 噪声
   * ====================================================================== */
  function particleFilter(observations, opts){
    opts = opts || {};
    var nParticles = opts.particles || 500;
    var processNoise = opts.processNoise || 1;
    var measureNoise = opts.measureNoise || 1;
    var rng = makeRng(opts.seed || 31);
    var particles = [], weights = [];
    for (var i = 0; i < nParticles; i++){
      particles.push(rng() * 10);
      weights.push(1 / nParticles);
    }
    var estimates = [], ess = [];
    function gaussNoise(sd){
      var u1 = Math.max(rng(), 1e-12), u2 = rng();
      return sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    }
    for (var t = 0; t < observations.length; t++){
      // 传播
      for (var p = 0; p < nParticles; p++) particles[p] += gaussNoise(processNoise);
      // 加权
      var totalW = 0;
      for (var q = 0; q < nParticles; q++){
        var d = observations[t] - particles[q];
        weights[q] *= Math.exp(-d * d / (2 * measureNoise * measureNoise));
        totalW += weights[q];
      }
      if (totalW > EPS) for (var w = 0; w < nParticles; w++) weights[w] /= totalW;
      else for (var w2 = 0; w2 < nParticles; w2++) weights[w2] = 1 / nParticles;
      // 估计
      var est = 0;
      for (var e = 0; e < nParticles; e++) est += weights[e] * particles[e];
      estimates.push(est);
      // 有效样本量
      var essVal = 1 / weights.reduce(function(s, x){ return s + x * x; }, 0);
      ess.push(essVal);
      // 重采样（系统重采样）
      if (essVal < nParticles / 2){
        var newParticles = [];
        var step = 1 / nParticles, u = rng() * step, cum = weights[0], idx = 0;
        for (var r = 0; r < nParticles; r++){
          var target = u + r * step;
          while (target > cum && idx < nParticles - 1){ idx++; cum += weights[idx]; }
          newParticles.push(particles[idx]);
        }
        particles = newParticles;
        for (var w3 = 0; w3 < nParticles; w3++) weights[w3] = 1 / nParticles;
      }
    }
    return { estimates: estimates, effectiveSampleSize: ess, particles: particles,
             note: '粒子滤波适合非线性非高斯的动态系统，重采样防止权重退化' };
  }

  /* ========================================================================
   * 五、MCMC
   * ====================================================================== */
  function metropolisHastings(logTarget, initial, opts){
    opts = opts || {};
    var n = opts.samples || 2000, burnIn = opts.burnIn || 500, proposalSd = opts.proposalSd || 1;
    var rng = makeRng(opts.seed || 41);
    var cur = initial, curLP = logTarget(cur);
    var samples = [], accepted = 0;
    for (var i = 0; i < n + burnIn; i++){
      var prop = cur + (rng() * 2 - 1) * proposalSd;
      var propLP = logTarget(prop);
      // 对称提议，接受率 = min(1, exp(lp_prop - lp_cur))
      if (Math.log(rng() + 1e-300) < propLP - curLP){
        cur = prop; curLP = propLP;
        if (i >= burnIn) accepted++;
      }
      if (i >= burnIn) samples.push(cur);
    }
    var mean = samples.reduce(function(a, b){ return a + b; }, 0) / samples.length;
    var variance = samples.reduce(function(s, x){ return s + (x - mean) * (x - mean); }, 0) / (samples.length - 1);
    return { samples: samples, mean: mean, sd: Math.sqrt(variance),
             acceptanceRate: accepted / n, note: '接受率在 0.2~0.5 之间通常较好' };
  }

  function gibbsSampler(conditionals, initial, opts){
    opts = opts || {};
    var n = opts.samples || 1000, burnIn = opts.burnIn || 200;
    var rng = makeRng(opts.seed || 43);
    var state = initial.slice();
    var samples = [];
    for (var i = 0; i < n + burnIn; i++){
      for (var d = 0; d < state.length; d++){
        state[d] = conditionals[d](state, rng);
      }
      if (i >= burnIn) samples.push(state.slice());
    }
    var means = [];
    for (var k = 0; k < state.length; k++){
      means.push(samples.reduce(function(s, x){ return s + x[k]; }, 0) / samples.length);
    }
    return { samples: samples, means: means, note: 'Gibbs 每次只更新一个维度，适合条件分布易采样的模型' };
  }

  /* ========================================================================
   * 六、消元树与信念传播
   * ====================================================================== */
  /** 道德化：有向图 → 无向图，父母之间连边 */
  function moralize(dag){
    var nodes = Object.keys(dag);
    var adj = {};
    nodes.forEach(function(n){ adj[n] = {}; });
    nodes.forEach(function(n){
      var parents = Object.keys(dag).filter(function(p){ return (dag[p] || []).indexOf(n) >= 0; });
      // 父与子连边
      parents.forEach(function(p){ adj[p][n] = true; adj[n][p] = true; });
      // 父母两两相连
      for (var i = 0; i < parents.length; i++) for (var j = i + 1; j < parents.length; j++){
        adj[parents[i]][parents[j]] = true;
        adj[parents[j]][parents[i]] = true;
      }
    });
    return adj;
  }

  /** 最小度消元序 → 消元过程中产生的团（即消元树节点） */
  function eliminationCliques(adj){
    var work = {};
    Object.keys(adj).forEach(function(n){ work[n] = Object.keys(adj[n]); });
    var remaining = Object.keys(work);
    var cliques = [], order = [];
    while (remaining.length > 0){
      // 选度最小的节点
      var best = remaining[0], bestDeg = work[best].length;
      for (var i = 1; i < remaining.length; i++){
        var d = work[remaining[i]].length;
        if (d < bestDeg){ best = remaining[i]; bestDeg = d; }
      }
      var clique = [best].concat(work[best]);
      cliques.push(clique);
      order.push(best);
      // 把 best 的邻居两两相连（fill-in）
      var nbrs = work[best].slice();
      for (var a = 0; a < nbrs.length; a++){
        for (var b = a + 1; b < nbrs.length; b++){
          if (work[nbrs[a]].indexOf(nbrs[b]) < 0) work[nbrs[a]].push(nbrs[b]);
          if (work[nbrs[b]].indexOf(nbrs[a]) < 0) work[nbrs[b]].push(nbrs[a]);
        }
        work[nbrs[a]] = work[nbrs[a]].filter(function(x){ return x !== best; });
      }
      delete work[best];
      remaining = remaining.filter(function(x){ return x !== best; });
    }
    return { cliques: cliques, order: order };
  }

  /** 团树的边：相邻两个团共享变量即是分离集 */
  function junctionTreeEdges(cliques){
    var edges = [];
    for (var i = 0; i < cliques.length - 1; i++){
      for (var j = i + 1; j < cliques.length; j++){
        var shared = cliques[i].filter(function(v){ return cliques[j].indexOf(v) >= 0; });
        if (shared.length > 0){ edges.push({ from: i, to: j, separator: shared }); break; }
      }
    }
    return edges;
  }

  /**
   * 在团树上做信念传播，返回各变量的边缘分布。
   * 这里用「消元树」的性质：按消元顺序从叶到根传递消息即可得到精确边缘。
   * factors: { 变量名: [值域...] }，potentials: [{ vars: [...], table: [...] }]
   */
  function beliefPropagation(factors, potentials){
    var names = Object.keys(factors);
    var domainSize = {};
    names.forEach(function(n){ domainSize[n] = factors[n].length; });

    function factorIndex(vars, table, assign){
      var idx = 0;
      for (var i = 0; i < vars.length; i++) idx = idx * domainSize[vars[i]] + assign[vars[i]];
      return idx;
    }

    // 变量消元（精确），返回边缘
    function variableElimination(query){
      var current = potentials.map(function(p){ return { vars: p.vars.slice(), table: p.table.slice() }; });
      // 按名字顺序消去非查询变量
      var elim = names.filter(function(n){ return n !== query; });
      elim.forEach(function(v){
        var involved = current.filter(function(p){ return p.vars.indexOf(v) >= 0; });
        var others = current.filter(function(p){ return p.vars.indexOf(v) < 0; });
        if (involved.length === 0) return;
        // 合并
        var mergedVars = [];
        involved.forEach(function(p){ p.vars.forEach(function(x){ if (mergedVars.indexOf(x) < 0) mergedVars.push(x); }); });
        var size = 1;
        mergedVars.forEach(function(x){ size *= domainSize[x]; });
        var table = new Array(size).fill(1);
        for (var idx = 0; idx < size; idx++){
          // 解码
          var assign = {}, rem = idx;
          for (var k = mergedVars.length - 1; k >= 0; k--){
            var dv = domainSize[mergedVars[k]];
            assign[mergedVars[k]] = rem % dv; rem = Math.floor(rem / dv);
          }
          for (var p2 = 0; p2 < involved.length; p2++){
            table[idx] *= involved[p2].table[factorIndex(involved[p2].vars, involved[p2].table, assign)];
          }
        }
        // 对 v 求和
        var newVars = mergedVars.filter(function(x){ return x !== v; });
        var newSize = 1;
        newVars.forEach(function(x){ newSize *= domainSize[x]; });
        var newTable = new Array(newSize).fill(0);
        for (var idx2 = 0; idx2 < size; idx2++){
          var assign2 = {}, rem2 = idx2;
          for (var k2 = mergedVars.length - 1; k2 >= 0; k2--){
            var dv2 = domainSize[mergedVars[k2]];
            assign2[mergedVars[k2]] = rem2 % dv2; rem2 = Math.floor(rem2 / dv2);
          }
          var nidx = 0;
          for (var k3 = 0; k3 < newVars.length; k3++) nidx = nidx * domainSize[newVars[k3]] + assign2[newVars[k3]];
          newTable[nidx] += table[idx2];
        }
        current = others.concat([{ vars: newVars, table: newTable }]);
      });
      // 剩余因子合并
      var result = new Array(domainSize[query]).fill(1);
      current.forEach(function(p){
        var pos = p.vars.indexOf(query);
        if (pos < 0) return;
        for (var v = 0; v < domainSize[query]; v++){
          // 单变量边缘化：其他变量求和
          var acc = 0;
          var total = p.table.length;
          for (var idx = 0; idx < total; idx++){
            var rem = idx, vals = [];
            for (var k = p.vars.length - 1; k >= 0; k--){
              var dv = domainSize[p.vars[k]];
              vals[k] = rem % dv; rem = Math.floor(rem / dv);
            }
            if (vals[pos] === v) acc += p.table[idx];
          }
          result[v] *= acc;
        }
      });
      return normalize(result);
    }

    var marginals = {};
    names.forEach(function(n){ marginals[n] = variableElimination(n); });
    return marginals;
  }

  /** 模型选择：AIC 与 BIC */
  function modelSelection(logLik, nParams, nData){
    var aic = 2 * nParams - 2 * logLik;
    var bic = nParams * Math.log(nData) - 2 * logLik;
    return {
      aic: aic, bic: bic,
      // BIC 对参数惩罚更重，偏向简单模型
      preferredBy: bic > aic ? 'AIC 更宽容，BIC 更保守' : '一致',
      note: '两个指标都只用于比较，绝对值没有意义'
    };
  }

  var API = {
    forwardBackward: forwardBackward, baumWelch: baumWelch, viterbi: viterbi,
    gaussianPdf: gaussianPdf, emGMM: emGMM, variationalGMM: variationalGMM,
    particleFilter: particleFilter, metropolisHastings: metropolisHastings, gibbsSampler: gibbsSampler,
    moralize: moralize, eliminationCliques: eliminationCliques, junctionTreeEdges: junctionTreeEdges,
    beliefPropagation: beliefPropagation, modelSelection: modelSelection,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // HMM 前向-后向：两状态，观测只有 0
      var A = [[0.7, 0.3], [0.4, 0.6]];
      var B = [[0.9, 0.1], [0.2, 0.8]];
      var pi = [0.6, 0.4];
      var obs = [0, 0, 1, 0];
      var fb = forwardBackward(obs, A, B, pi);
      chk('前向后向返回 gamma', fb.gamma.length === 4);
      chk('gamma 每帧归一', fb.gamma.every(function(g){ return near(sum(g), 1, 1e-6); }));
      chk('对数似然为负有限值', isFinite(fb.logLikelihood) && fb.logLikelihood < 0, fb.logLikelihood.toFixed(3));
      // 观测 0 时状态 0 后验应更大
      chk('观测0偏向状态0', fb.gamma[0][0] > fb.gamma[0][1], fb.gamma[0].map(function(x){return x.toFixed(3)}).join(','));

      // Viterbi
      var vt = viterbi(obs, A, B, pi);
      chk('Viterbi 给出路径', vt.path.length === 4);
      chk('Viterbi 路径合法', vt.path.every(function(s){ return s === 0 || s === 1; }));
      chk('Viterbi 对数概率有限', isFinite(vt.logProb));

      // Baum-Welch：应从数据学到非均匀参数
      var seq = [];
      for (var i = 0; i < 200; i++) seq.push(i % 3 === 0 ? 1 : 0);
      var bw = baumWelch(seq, 2, 2, { iter: 20, seed: 7 });
      chk('Baum-Welch 参数归一', bw.A.every(function(row){ return near(sum(row), 1, 1e-6); }));
      chk('Baum-Welch 似然有限', isFinite(bw.logLikelihood));
      chk('Baum-Welch 学出差异', Math.abs(bw.B[0][0] - bw.B[1][0]) > 0.05,
          bw.B.map(function(r){return r[0].toFixed(3)}).join(','));

      // GMM：两个明显分离的簇
      var data = [];
      var rng = makeRng(99);
      for (var g1 = 0; g1 < 100; g1++) data.push(-5 + (rng() - 0.5) * 0.8);
      for (var g2 = 0; g2 < 100; g2++) data.push(5 + (rng() - 0.5) * 0.8);
      var gmm = emGMM(data, 2, { iter: 100, seed: 3 });
      var sortedMeans = gmm.means.slice().sort(function(a, b){ return a - b; });
      chk('GMM 找到两个簇中心', near(sortedMeans[0], -5, 1.5) && near(sortedMeans[1], 5, 1.5),
          sortedMeans.map(function(m){return m.toFixed(2)}).join(','));
      chk('GMM 权重和为1', near(sum(gmm.weights), 1, 1e-6));
      chk('GMM BIC 有限', isFinite(gmm.bic));

      // 变分 GMM
      var vg = variationalGMM(data, 2, { iter: 100, seed: 5 });
      chk('变分 GMM 返回均值', vg.means.length === 2);
      chk('变分 GMM ELBO 有限', isFinite(vg.elbo));

      // 粒子滤波：追踪常数观测
      var obsSeq = new Array(50).fill(5);
      var pf = particleFilter(obsSeq, { particles: 300, processNoise: 0.3, measureNoise: 0.3, seed: 9 });
      chk('粒子滤波估计数=观测数', pf.estimates.length === 50);
      chk('粒子滤波收敛到观测值', near(pf.estimates[49], 5, 1.0), pf.estimates[49].toFixed(3));
      chk('有效样本量>0', pf.effectiveSampleSize.every(function(e){ return e > 0; }));

      // MH：采样 N(0,1)
      var mh = metropolisHastings(function(x){ return -x * x / 2; }, 0, { samples: 3000, burnIn: 500, proposalSd: 1.5, seed: 11 });
      chk('MH 均值≈0', Math.abs(mh.mean) < 0.2, mh.mean.toFixed(3));
      chk('MH 标准差≈1', near(mh.sd, 1, 0.25), mh.sd.toFixed(3));
      chk('MH 接受率合理', mh.acceptanceRate > 0.1 && mh.acceptanceRate < 0.9, mh.acceptanceRate.toFixed(2));

      // Gibbs：二维高斯（条件独立）
      var gibbs = gibbsSampler([
        function(state, rnd){ var u1 = Math.max(rnd(), 1e-12), u2 = rnd(); return Math.sqrt(-2*Math.log(u1))*Math.cos(2*Math.PI*u2); },
        function(state, rnd){ var u1 = Math.max(rnd(), 1e-12), u2 = rnd(); return Math.sqrt(-2*Math.log(u1))*Math.cos(2*Math.PI*u2); }
      ], [0, 0], { samples: 2000, burnIn: 300, seed: 13 });
      chk('Gibbs 均值为 2 维', gibbs.means.length === 2);
      chk('Gibbs 均值接近0', Math.abs(gibbs.means[0]) < 0.2 && Math.abs(gibbs.means[1]) < 0.2,
          gibbs.means.map(function(m){return m.toFixed(2)}).join(','));

      // 道德化
      var dag = { A: ['C'], B: ['C'], C: [] };
      var moral = moralize(dag);
      chk('道德化父子相连', moral.A.C === true && moral.B.C === true);
      chk('道德化父母相连', moral.A.B === true, 'A-B 应相连（共享子节点 C）');

      // 消元团
      var ec = eliminationCliques(moral);
      chk('消元团非空', ec.cliques.length === 3, String(ec.cliques.length));
      chk('消元顺序完整', ec.order.length === 3);
      // 第一个团应包含全部三个节点（因为 A-B-C 全连通）
      chk('首团含三节点', ec.cliques[0].length === 3, ec.cliques[0].join(','));

      // 团树边
      var jt = junctionTreeEdges(ec.cliques);
      chk('团树有边', jt.length > 0, String(jt.length));
      chk('分离集非空', jt[0].separator.length > 0);

      // 信念传播：链 A→B→C，全部二值
      var factors = { A: [0, 1], B: [0, 1], C: [0, 1] };
      var potentials = [
        { vars: ['A'], table: [0.6, 0.4] },
        { vars: ['A', 'B'], table: [0.9, 0.1, 0.2, 0.8] },   // P(B|A)
        { vars: ['B', 'C'], table: [0.7, 0.3, 0.1, 0.9] }    // P(C|B)
      ];
      var bp = beliefPropagation(factors, potentials);
      chk('信念传播给 A', near(sum(bp.A), 1, 1e-6));
      chk('信念传播 A 边缘=先验', near(bp.A[0], 0.6, 1e-6), bp.A[0].toFixed(4));
      // P(B=0) = 0.6*0.9 + 0.4*0.2 = 0.54+0.08 = 0.62
      chk('信念传播 B 边缘', near(bp.B[0], 0.62, 1e-6), bp.B[0].toFixed(4));
      // P(C=0) = P(B=0)*0.7 + P(B=1)*0.1 = 0.62*0.7 + 0.38*0.1 = 0.434+0.038 = 0.472
      chk('信念传播 C 边缘', near(bp.C[0], 0.472, 1e-6), bp.C[0].toFixed(4));

      // 模型选择
      var ms = modelSelection(-100, 3, 50);
      chk('AIC 计算', near(ms.aic, 206, 1e-9), ms.aic.toFixed(2));
      chk('BIC 计算', near(ms.bic, 3 * Math.log(50) + 200, 1e-9), ms.bic.toFixed(2));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.ProbGraphModels = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
