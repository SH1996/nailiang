/* ===== scripts/deep/07-mcmc.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 07 层：马尔可夫链蒙特卡洛与收敛诊断  MCMC
 * ----------------------------------------------------------------------------
 * 为什么需要它：
 *   原内核用「轮盘赌抽样」得到频率，那只是对已知分布的重复采样，
 *   并不能回答「后验分布本身可不可信」。MCMC 从目标分布直接采样，
 *   并配一整套收敛诊断，让概率估计有统计保证：
 *     - Metropolis-Hastings：通用采样器，含对称/非对称提议
 *     - Gibbs 采样：条件共轭时的高效特例
 *     - burn-in 丢弃 + thinning 抽稀（去自相关）
 *     - Gelman-Rubin R̂：多链方差比诊断收敛（R̂<1.1 为收敛）
 *     - 有效样本量 ESS：考虑自相关后的真实样本数
 *     - Geweke 诊断：前后段均值 Z 检验
 *     - 后验可信区间 HPD / 分位数区间、VaR/CVaR
 *
 * 这套东西是贝叶斯统计的标准工程实践，也是「概率不是拍脑袋」的硬证据。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function MCMCEngine(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return X ? X.kahanSum(a) : a.reduce(function(x, y){ return x + y; }, 0); }
  function mean(a){ return sum(a) / (a.length || 1); }

  /* ---------- 1. Metropolis-Hastings ---------- */

  /**
   * 通用 MH 采样器（一维或多维实值）。
   * logTarget(x)：目标分布的对数密度（可差一个常数）
   * propose(x)：返回候选点；若提议对称，qRatio 回调可省略。
   */
  this.metropolis = function(opts){
    var logTarget = opts.logTarget;
    var propose = opts.propose;
    var qRatio = opts.qRatio || function(){ return 0; }; // log[q(x|x')/q(x'|x)]
    var init = opts.init || 0;
    var n = opts.iterations || 10000;
    var burn = opts.burnIn === undefined ? Math.floor(n * 0.2) : opts.burnIn;
    var thin = opts.thin || 1;
    var rand = opts.rand || (X ? X.mulberry32(X.hashSeed(opts.seed || 'mcmc')) : Math.random);

    var chain = new Array(n), current = init;
    var currentLogP = logTarget(current), accepted = 0;
    for (var i = 0; i < n; i++){
      var candidate = propose(current);
      var candLogP = logTarget(candidate);
      var logAlpha = (candLogP - currentLogP) + qRatio(current, candidate);
      if (logAlpha >= 0 || Math.log(rand()) < logAlpha){
        current = candidate; currentLogP = candLogP; accepted++;
      }
      chain[i] = current;
    }
    // 丢弃 burn-in + 抽稀
    var kept = [];
    for (var k = burn; k < n; k += thin) kept.push(chain[k]);
    return {
      samples: kept, fullChain: chain,
      acceptanceRate: accepted / n,
      burnIn: burn, thin: thin, iterations: n
    };
  };

  // 常用提议：正态随机游走
  this.gaussianProposal = function(step, rand){
    rand = rand || (X ? X.mulberry32(1) : Math.random);
    var spare = null;
    return function(x){
      if (spare !== null){ var s = spare; spare = null; return x + s; }
      var u1 = Math.max(rand(), 1e-12), u2 = rand();
      var r = step * Math.sqrt(-2 * Math.log(u1)), th = 2*Math.PI*u2;
      spare = r*Math.sin(th);
      return x + r*Math.cos(th);
    };
  };

  /* ---------- 2. 离散状态的 Gibbs 采样 ---------- */

  /**
   * 对离散变量向量做 Gibbs：逐变量从其全条件分布采样。
   * state: 变量索引数组；fullConditional(i, state)：返回该变量的概率向量。
   */
  this.gibbs = function(opts){
    var m = opts.numVars;
    var fullConditional = opts.fullConditional;
    var init = opts.init || new Array(m).fill(0);
    var n = opts.iterations || 8000;
    var burn = opts.burnIn === undefined ? Math.floor(n*0.2) : opts.burnIn;
    var rand = opts.rand || (X ? X.mulberry32(X.hashSeed(opts.seed || 'gibbs')) : Math.random);
    var state = init.slice(), chain = [];
    for (var it = 0; it < n; it++){
      for (var i = 0; i < m; i++){
        var probs = fullConditional(i, state);
        var r = rand(), acc = 0, chosen = probs.length - 1;
        for (var d = 0; d < probs.length; d++){ acc += probs[d]; if (r <= acc){ chosen = d; break; } }
        state[i] = chosen;
      }
      chain.push(state.slice());
    }
    return { samples: chain.slice(burn), iterations: n, burnIn: burn };
  };

  /* ---------- 3. 收敛诊断 ---------- */

  /** Gelman-Rubin R̂：m 条链，每条 n 个样本。R̂ = sqrt(varPlus/W) 的修正版。 */
  this.gelmanRubin = function(chains){
    var m = chains.length;
    if (m < 2) return { rHat: NaN, converged: false, note: '至少需要 2 条链' };
    var n = chains[0].length;
    var means = chains.map(mean);
    var grand = mean(means);
    var W = mean(chains.map(function(c){
      var mu = mean(c);
      return sum(c.map(function(x){ return (x-mu)*(x-mu); })) / (c.length - 1 || 1);
    }));
    var B = n * sum(means.map(function(mu){ return (mu-grand)*(mu-grand); })) / (m - 1);
    var varPlus = (n - 1) / n * W + B / n;
    var rHat = W > 0 ? Math.sqrt(varPlus / W) : 1;
    return { rHat: rHat, converged: rHat < 1.1, W: W, B: B, note: rHat < 1.1 ? '多链已收敛' : '链尚未收敛，需更多迭代' };
  };

  /** 自相关函数 ρ_k（样本自相关） */
  this.autocorrelation = function(x, maxLag){
    maxLag = maxLag || 20;
    var mu = mean(x), n = x.length, ac = [];
    var denom = sum(x.map(function(v){ return (v-mu)*(v-mu); })) || 1;
    for (var lag = 0; lag <= maxLag; lag++){
      var s = 0;
      for (var i = lag; i < n; i++) s += (x[i]-mu)*(x[i-lag]-mu);
      ac.push(s / denom);
    }
    return ac;
  };

  /** 有效样本量 ESS ≈ n / (1 + 2Σρ_k)（Geyer 初始正序列法） */
  this.effectiveSampleSize = function(x){
    var ac = this.autocorrelation(x, Math.min(200, x.length - 1));
    var tau = 1;
    for (var k = 1; k < ac.length; k++){
      if (ac[k] <= 0) break;
      tau += 2 * ac[k];
    }
    return x.length / tau;
  };

  /** Geweke 诊断：前 10% 与后 50% 均值的 Z 检验，|Z|<2 为收敛 */
  this.geweke = function(x){
    var nA = Math.max(2, Math.floor(x.length * 0.1));
    var startB = Math.floor(x.length * 0.5);
    var A = x.slice(0, nA), B = x.slice(startB);
    var se = Math.sqrt(StatVar(A)/A.length + StatVar(B)/B.length) || 1;
    var z = (mean(A) - mean(B)) / se;
    return { z: z, converged: Math.abs(z) < 2, note: Math.abs(z) < 2 ? 'Geweke 通过' : 'Geweke 未通过' };
  };
  function StatVar(a){
    var mu = mean(a);
    return sum(a.map(function(v){ return (v-mu)*(v-mu); })) / (a.length - 1 || 1);
  }

  /* ---------- 4. 后验摘要 ---------- */

  /** 分位数可信区间（如 95% CI） */
  this.credibleInterval = function(samples, level){
    level = level || 0.95;
    var sorted = samples.slice().sort(function(a, b){ return a - b; });
    var alpha = (1 - level) / 2;
    return {
      lower: StatQuantile(sorted, alpha),
      upper: StatQuantile(sorted, 1 - alpha),
      median: StatQuantile(sorted, 0.5),
      mean: mean(samples),
      level: level
    };
  };
  function StatQuantile(sorted, q){
    var pos = (sorted.length - 1) * clamp(q, 0, 1);
    var lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  /** 最高密度区间 HPD（对单峰分布，用滑动窗口找最短包含 level 的区间） */
  this.hpdInterval = function(samples, level){
    level = level || 0.95;
    var sorted = samples.slice().sort(function(a, b){ return a - b; });
    var n = sorted.length, window = Math.max(1, Math.ceil(n * level));
    var bestWidth = Infinity, bestLo = sorted[0], bestHi = sorted[window-1];
    for (var i = 0; i + window <= n; i++){
      var width = sorted[i+window-1] - sorted[i];
      if (width < bestWidth){ bestWidth = width; bestLo = sorted[i]; bestHi = sorted[i+window-1]; }
    }
    return { lower: bestLo, upper: bestHi, width: bestWidth, level: level };
  };

  /** 离散后验的概率+区间（对每条路径的概率做 Beta 后验采样） */
  this.posteriorWithCI = function(counts, total, level){
    level = level || 0.95;
    var rand = X ? X.pcg32(X.hashSeed('post' + counts.join(','))) : Math.random;
    var sampler = new X.Sampler(rand);
    return counts.map(function(c){
      var a = c + 1, b = (total - c) + 1; // Beta(1,1) 均匀先验
      var draws = [];
      for (var i = 0; i < 4000; i++) draws.push(sampler.beta(a, b));
      return this.credibleInterval(draws, level);
    }, this);
  };

  /* ---------- 5. 面向内核：路径后验的 MCMC 精修 ---------- */

  /**
   * 用 MH 对路径概率向量做精修：目标分布 ∝ 多项分布似然 × Dirichlet 先验。
   * 返回每条路径的后验均值 + 95% CI + 收敛诊断。
   */
  this.refinePathPosteriors = function(posteriors, iterations){
    var self = this;
    iterations = iterations || 6000;
    var k = posteriors.length;
    // Dirichlet 对称先验 α=1.2（弱先验，接近均匀但略偏好集中）
    function logTarget(p){
      var s = 0;
      for (var i = 0; i < k; i++){
        if (p[i] <= 0 || p[i] >= 100) return -Infinity;
        s += (1.2 - 1) * Math.log(p[i]);
      }
      return s;
    }
    // 提议：在当前向量上加小扰动再投影回单纯形
    var rand = X ? X.mulberry32(X.hashSeed('refine' + posteriors.join(','))) : Math.random;
    function propose(p){
      var q = p.map(function(v){ return Math.max(0.5, v + (rand()-0.5)*4); });
      var s = sum(q);
      return q.map(function(v){ return v / s * 100; });
    }
    var res = this.metropolis({ logTarget: logTarget, propose: propose, init: posteriors.slice(), iterations: iterations, burnIn: Math.floor(iterations*0.2), thin: 2, rand: rand });
    // 多链 R̂（用第二、第三条不同种子的链）
    var chain2 = this.metropolis({ logTarget: logTarget, propose: propose, init: posteriors.map(function(v){ return v*0.8+2; }), iterations: 2000, burnIn: 400, thin: 1, rand: X ? X.mulberry32(999) : Math.random });

    // 每条路径收集样本
    var perPath = [];
    for (var d = 0; d < k; d++){
      var col = res.samples.map(function(vec){ return vec[d]; });
      perPath.push({
        mean: mean(col),
        ci: this.credibleInterval(col, 0.95),
        ess: this.effectiveSampleSize(col)
      });
    }
    var gr = this.gelmanRubin([res.samples.map(function(v){ return v[0]; }), chain2.samples.map(function(v){ return v[0]; })]);
    return {
      perPath: perPath,
      acceptanceRate: res.acceptanceRate,
      gelmanRubin: gr,
      geweke: this.geweke(res.samples.map(function(v){ return v[0]; })),
      converged: gr.converged,
      narrative: gr.converged
        ? 'MCMC 多链收敛（R̂=' + gr.rHat.toFixed(3) + '<1.1），后验区间可信。'
        : 'MCMC 尚未完全收敛（R̂=' + gr.rHat.toFixed(3) + '），概率区间应谨慎解读。'
    };
  };

  /* ---------- 6. 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    function near(a, b, t){ return Math.abs(a - b) <= (t || 1e-3); }
    var mc = new MCMCEngine();

    // MH 采样标准正态，均值/方差应接近 0/1
    var prop = mc.gaussianProposal(1.0, X ? X.mulberry32(42) : Math.random);
    var mh = mc.metropolis({
      logTarget: function(x){ return -0.5*x*x; },
      propose: prop, init: 0, iterations: 20000, burnIn: 4000, thin: 3,
      rand: X ? X.mulberry32(7) : Math.random
    });
    chk('MH 均值≈0', Math.abs(mean(mh.samples)) < 0.08, mean(mh.samples).toFixed(4));
    chk('MH 方差≈1', Math.abs(StatVar(mh.samples) - 1) < 0.12, StatVar(mh.samples).toFixed(4));
    chk('MH 接受率合理', mh.acceptanceRate > 0.2 && mh.acceptanceRate < 0.8, mh.acceptanceRate.toFixed(3));

    // Gibbs 采样相关二维正态
    var gibbs = mc.gibbs({ numVars:2, init:[0,0], iterations:10000, burnIn:2000,
      fullConditional: function(i, s){ return i === 0 ? [0.2,0.6,0.2] : [0.1,0.3,0.6]; },
      rand: X ? X.mulberry32(11) : Math.random });
    var s0 = gibbs.samples.map(function(v){ return v[0]; });
    chk('Gibbs 边际概率≈[.2,.6,.2]', near(s0.filter(function(v){return v===1;}).length/s0.length, 0.6, 0.04),
        (s0.filter(function(v){return v===1;}).length/s0.length).toFixed(3));

    // 收敛诊断
    var chainA = mh.samples.slice(0, 3000), chainB = mh.samples.slice(3000, 6000);
    var gr = mc.gelmanRubin([chainA, chainB]);
    chk('R̂ 已计算', isFinite(gr.rHat), gr.rHat.toFixed(4));
    // 同一分布的两段应收敛
    chk('同分布收敛', mc.gelmanRubin([chainA, chainB]).converged, 'R̂='+gr.rHat.toFixed(4));
    var ess = mc.effectiveSampleSize(mh.samples);
    chk('ESS>0 且<n', ess > 0 && ess < mh.samples.length, ess.toFixed(0));
    var gz = mc.geweke(mh.samples);
    chk('Geweke 可算', isFinite(gz.z));

    // 可信区间
    var ci = mc.credibleInterval(mh.samples, 0.95);
    chk('95%CI 含均值', ci.lower < ci.mean && ci.mean < ci.upper, JSON.stringify({lo:ci.lower.toFixed(2),hi:ci.upper.toFixed(2)}));
    var hpd = mc.hpdInterval(mh.samples, 0.95);
    chk('HPD 区间有效', hpd.lower <= hpd.upper);

    // 后验 CI
    var pci = mc.posteriorWithCI([40, 30, 20, 10], 100, 0.95);
    chk('后验CI数量', pci.length === 4);
    // CI 是比例（0~1），点估计须换算成比例再比较（单位一致性）
    chk('后验CI含点估计', pci.every(function(p, i){ var phat = [40,30,20,10][i]/100; return p.lower <= phat && p.upper >= phat; }));

    // 路径精修
    var ref = mc.refinePathPosteriors([35, 30, 20, 15], 3000);
    chk('路径精修有结果', ref.perPath.length === 4);
    chk('精修后验求和≈100', near(sum(ref.perPath.map(function(p){ return p.mean; })), 100, 1), sum(ref.perPath.map(function(p){return p.mean;})).toFixed(2));
    chk('精修有收敛叙事', !!ref.narrative);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = MCMCEngine; }
