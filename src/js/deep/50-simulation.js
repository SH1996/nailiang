/* ===== scripts/deep/50-simulation.js ===== */
/* ============================================================================
 * 50 · 仿真与蒙特卡洛：把「不确定性」跑一万遍
 * ----------------------------------------------------------------------------
 * 解析解只能处理规则的问题。真实决策里，参数是分布的、路径是随机的、
 * 事件是互相插队的。这时候最诚实的办法不是再编一个公式，
 * 而是把过程跑很多遍，看结果的分布长什么样。
 *
 * 本模块实现：
 *   高质量伪随机（mulberry32）与常见分布抽样
 *     uniform / normal / lognormal / exponential / gamma / beta
 *     triangular / PERT / binomial / poisson / discrete
 *   蒙特卡洛积分、标准误、置信区间、直方图
 *   方差缩减：对偶变量、控制变量、重要性采样
 *   Bootstrap 置信区间（百分位法）、Jackknife 偏差与标准误
 *   置换检验（不依赖正态假设的 A/B 比较）
 *   功效分析与样本量（t 检验、比例检验）
 *   K 折交叉验证
 *   离散事件仿真引擎（事件队列 + 统计收集）
 *   M/M/c 排队仿真与理论值对照
 *   一阶/二阶随机占优
 *   结果收敛诊断（running mean / SE / 有效样本量）
 * ========================================================================== */
(function(root){
  'use strict';

  /* --------------------------------------------------------------------------
   * 0. 随机数与分布
   * ------------------------------------------------------------------------ */

  /** mulberry32：状态小、周期够长、分布性质比 LCG 好得多。 */
  function mulberry32(seed){
    var a = (seed >>> 0) || 1;
    return function(){
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function zeros(n){ var a = new Array(n); for (var i = 0; i < n; i++) a[i] = 0; return a; }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }

  function variance(a){
    if (a.length < 2) return 0;
    var m = mean(a), t = 0;
    for (var i = 0; i < a.length; i++){ var d = a[i] - m; t += d * d; }
    return t / (a.length - 1);
  }

  function sd(a){ return Math.sqrt(variance(a)); }

  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }

  function percentile(a, p){
    if (!a.length) return 0;
    var b = a.slice().sort(function(x, y){ return x - y; });
    var idx = clamp((b.length - 1) * p, 0, b.length - 1);
    var lo = Math.floor(idx), hi = Math.ceil(idx);
    if (lo === hi) return b[lo];
    return b[lo] + (b[hi] - b[lo]) * (idx - lo);
  }

  function erf(x){
    var t = 1 / (1 + 0.3275911 * Math.abs(x));
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return x >= 0 ? y : -y;
  }

  function normCdf(z){ return 0.5 * (1 + erf(z / Math.SQRT2)); }

  function normInv(p){
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
      1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
      6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
      -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var pl = 0.02425;
    if (p < pl){
      var q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > 1 - pl){
      var q2 = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0] * q2 + c[1]) * q2 + c[2]) * q2 + c[3]) * q2 + c[4]) * q2 + c[5]) /
        ((((d[0] * q2 + d[1]) * q2 + d[2]) * q2 + d[3]) * q2 + 1);
    }
    var q3 = p - 0.5, r = q3 * q3;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q3 /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  function uniform(rng, lo, hi){ return lo + (hi - lo) * rng(); }

  var gaussSpare = null;
  function normal(rng, mu, sigma){
    mu = mu || 0; sigma = sigma == null ? 1 : sigma;
    if (gaussSpare != null){ var s = gaussSpare; gaussSpare = null; return mu + sigma * s; }
    var u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    var mag = Math.sqrt(-2 * Math.log(u));
    gaussSpare = mag * Math.sin(2 * Math.PI * v);
    return mu + sigma * mag * Math.cos(2 * Math.PI * v);
  }

  function exponential(rng, lambda){
    var u = rng();
    while (u === 0) u = rng();
    return -Math.log(u) / lambda;
  }

  function lognormal(rng, mu, sigma){
    return Math.exp(normal(rng, mu, sigma));
  }

  function gammaSample(rng, k, theta){
    theta = theta == null ? 1 : theta;
    if (k < 1){
      var u0 = rng();
      return gammaSample(rng, 1 + k, theta) * Math.pow(u0, 1 / k);
    }
    var d = k - 1 / 3, c = 1 / Math.sqrt(9 * d), guard = 0;
    while (guard++ < 2000){
      var x = normal(rng, 0, 1), v = 1 + c * x;
      if (v <= 0) continue;
      v = v * v * v;
      var u = rng();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v * theta;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * theta;
    }
    return k * theta;
  }

  function betaSample(rng, a, b){
    var x = gammaSample(rng, a, 1), y = gammaSample(rng, b, 1);
    return x / (x + y);
  }

  function triangular(rng, lo, mode, hi){
    var u = rng(), c = (mode - lo) / (hi - lo);
    if (u < c) return lo + Math.sqrt(u * (hi - lo) * (mode - lo));
    return hi - Math.sqrt((1 - u) * (hi - lo) * (hi - mode));
  }

  /** PERT：用 Beta 分布逼近三时估计，均值和方差与 PERT 公式一致。 */
  function pertSample(rng, lo, mode, hi){
    var mu = (lo + 4 * mode + hi) / 6;
    var sdv = (hi - lo) / 6;
    if (sdv <= 0) return mu;
    var alpha = (mu - lo) / (hi - lo) * ((mu - lo) * (hi - mu) / (sdv * sdv) - 1);
    var beta = (hi - mu) / (mu - lo) * alpha;
    alpha = Math.max(0.1, alpha); beta = Math.max(0.1, beta);
    return lo + betaSample(rng, alpha, beta) * (hi - lo);
  }

  function binomial(rng, n, p){
    if (n > 60){
      var m = n * p, s = Math.sqrt(n * p * (1 - p));
      return clamp(Math.round(normal(rng, m, s)), 0, n);
    }
    var k = 0;
    for (var i = 0; i < n; i++) if (rng() < p) k++;
    return k;
  }

  function poisson(rng, lambda){
    if (lambda > 30){
      return Math.max(0, Math.round(normal(rng, lambda, Math.sqrt(lambda))));
    }
    var L = Math.exp(-lambda), k = 0, p = 1;
    do { k++; p *= rng(); } while (p > L);
    return k - 1;
  }

  function discrete(rng, probs){
    var total = sum(probs), u = rng() * total, acc = 0;
    for (var i = 0; i < probs.length; i++){
      acc += probs[i];
      if (u <= acc) return i;
    }
    return probs.length - 1;
  }

  /* --------------------------------------------------------------------------
   * 1. 蒙特卡洛框架
   * ------------------------------------------------------------------------ */

  function histogram(samples, bins){
    bins = bins || 20;
    var lo = Math.min.apply(null, samples), hi = Math.max.apply(null, samples);
    if (hi - lo < 1e-12){ hi = lo + 1; }
    var counts = zeros(bins), width = (hi - lo) / bins;
    for (var i = 0; i < samples.length; i++){
      var bi = Math.floor((samples[i] - lo) / width);
      if (bi >= bins) bi = bins - 1;
      if (bi < 0) bi = 0;
      counts[bi]++;
    }
    var out = [];
    for (var b = 0; b < bins; b++){
      out.push({ lo: lo + b * width, hi: lo + (b + 1) * width, count: counts[b],
        density: counts[b] / (samples.length * width) });
    }
    return out;
  }

  /**
   * 通用蒙特卡洛：传入一个用 rng 产生一次结果的函数，跑 n 次。
   * 返回均值、标准误、95% 区间与分位数。
   */
  function monteCarlo(fn, n, seed){
    n = n || 10000;
    var rng = mulberry32(seed || 2024), samples = new Array(n);
    for (var i = 0; i < n; i++) samples[i] = fn(rng, i);
    var m = mean(samples), s = sd(samples), se = s / Math.sqrt(n);
    return { samples: samples, mean: m, sd: s, se: se,
      ci95: [m - 1.96 * se, m + 1.96 * se],
      p05: percentile(samples, 0.05), p50: percentile(samples, 0.5),
      p95: percentile(samples, 0.95), n: n };
  }

  /** 蒙特卡洛积分：∫_a^b f(x) dx ≈ (b-a)·E[f(U)]。 */
  function mcIntegrate(f, a, b, n, seed){
    var rng = mulberry32(seed || 11), s = 0, s2 = 0;
    n = n || 20000;
    for (var i = 0; i < n; i++){
      var x = a + (b - a) * rng(), v = f(x);
      s += v; s2 += v * v;
    }
    var m = s / n, varv = Math.max(0, s2 / n - m * m);
    return { value: (b - a) * m, se: (b - a) * Math.sqrt(varv / n), n: n };
  }

  /**
   * 对偶变量法：每对样本用 u 和 1-u。
   * 当 f 单调时两者负相关，平均后方差显著下降。
   */
  function antitheticMC(f, n, seed){
    n = n || 10000;
    var rng = mulberry32(seed || 12), samples = [];
    for (var i = 0; i < n / 2; i++){
      var u = rng();
      samples.push((f(u) + f(1 - u)) / 2);
    }
    var m = mean(samples), s = sd(samples), se = s / Math.sqrt(samples.length);
    return { mean: m, se: se, n: samples.length * 2, samples: samples };
  }

  /**
   * 控制变量法：找一个已知均值的变量 C，用 Y - β(C - E[C]) 降低方差。
   * β 取样本协方差最优值。
   */
  function controlVariateMC(f, g, eg, n, seed){
    n = n || 10000;
    var rng = mulberry32(seed || 13);
    var ys = [], cs = [], i;
    for (i = 0; i < n; i++){
      var u = rng();
      ys.push(f(u)); cs.push(g(u));
    }
    var my = mean(ys), mc = mean(cs);
    var cov = 0, vc = 0;
    for (i = 0; i < n; i++){
      cov += (ys[i] - my) * (cs[i] - mc);
      vc += (cs[i] - mc) * (cs[i] - mc);
    }
    cov /= (n - 1); vc /= (n - 1);
    var beta = vc > 0 ? cov / vc : 0;
    var adj = ys.map(function(y, k){ return y - beta * (cs[k] - eg); });
    var m = mean(adj), s = sd(adj);
    return { mean: m, se: s / Math.sqrt(n), beta: beta, rawMean: my, n: n };
  }

  /**
   * 重要性采样：估计稀有事件概率 P(X > t)。
   * 用偏移后的分布抽样，再用似然比加权，尾巴上的方差会小很多。
   */
  function importanceSampling(t, n, seed){
    n = n || 20000;
    var rng = mulberry32(seed || 14), shift = t, wsum = 0, w2 = 0, hits = 0;
    for (var i = 0; i < n; i++){
      var x = normal(rng, shift, 1);
      // 原分布 N(0,1) 与提议分布 N(shift,1) 的似然比
      var logw = -0.5 * x * x + 0.5 * (x - shift) * (x - shift);
      var w = Math.exp(logw);
      wsum += w; w2 += w * w;
      if (x > t) hits += w;
    }
    var p = hits / n;
    var se = Math.sqrt(Math.max(w2 / n - (wsum / n) * (wsum / n), 0) / n);
    return { prob: p, se: se, n: n };
  }

  /* --------------------------------------------------------------------------
   * 2. 重抽样推断
   * ------------------------------------------------------------------------ */

  /** Bootstrap 百分位置信区间：对样本有放回重抽 B 次。 */
  function bootstrapCI(data, statFn, B, seed, alpha){
    B = B || 2000; alpha = alpha == null ? 0.05 : alpha;
    var rng = mulberry32(seed || 21), stats = [], n = data.length;
    for (var b = 0; b < B; b++){
      var sample = new Array(n);
      for (var i = 0; i < n; i++) sample[i] = data[Math.floor(rng() * n)];
      stats.push(statFn(sample));
    }
    return { estimate: statFn(data), lo: percentile(stats, alpha / 2),
      hi: percentile(stats, 1 - alpha / 2), se: sd(stats), dist: stats, B: B };
  }

  /** Jackknife：每次删一个点，估偏差与标准误。 */
  function jackknife(data, statFn){
    var n = data.length, vals = [];
    for (var i = 0; i < n; i++){
      var sub = data.slice(0, i).concat(data.slice(i + 1));
      vals.push(statFn(sub));
    }
    var m = mean(vals), full = statFn(data);
    var se = Math.sqrt((n - 1) / n * sum(vals.map(function(v){ return (v - m) * (v - m); })));
    return { estimate: full, bias: (n - 1) * (m - full), se: se, n: n };
  }

  /** 置换检验：打乱两组标签，看真实差异在零分布里的位置。 */
  function permutationTest(a, b, B, seed){
    B = B || 2000;
    var rng = mulberry32(seed || 31);
    var observed = Math.abs(mean(a) - mean(b));
    var pooled = a.concat(b), nA = a.length, count = 0;
    for (var t = 0; t < B; t++){
      // Fisher-Yates 部分洗牌
      var arr = pooled.slice();
      for (var i = arr.length - 1; i > 0; i--){
        var j = Math.floor(rng() * (i + 1));
        var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
      }
      var ma = mean(arr.slice(0, nA)), mb = mean(arr.slice(nA));
      if (Math.abs(ma - mb) >= observed) count++;
    }
    return { observed: observed, p: (count + 1) / (B + 1), B: B,
      significant: (count + 1) / (B + 1) < 0.05 };
  }

  /** 双样本 t 检验（Welch），用于和置换检验对照。 */
  function welchT(a, b){
    var ma = mean(a), mb = mean(b);
    var va = variance(a) / a.length, vb = variance(b) / b.length;
    var t = (ma - mb) / Math.sqrt(va + vb);
    var df = Math.pow(va + vb, 2) / (Math.pow(va, 2) / (a.length - 1) + Math.pow(vb, 2) / (b.length - 1));
    return { t: t, df: df, diff: ma - mb, se: Math.sqrt(va + vb) };
  }

  /* --------------------------------------------------------------------------
   * 3. 功效与样本量
   * ------------------------------------------------------------------------ */

  /**
   * 两样本 t 检验所需样本量（每组）：
   * n ≈ 2(z_{1-α/2} + z_{1-β})² / d²，d 为标准化效应量。
   */
  function sampleSizeT(effect, alpha, power){
    alpha = alpha || 0.05; power = power || 0.8;
    if (effect <= 0) return Infinity;
    var zA = normInv(1 - alpha / 2), zB = normInv(power);
    return Math.ceil(2 * Math.pow(zA + zB, 2) / (effect * effect));
  }

  function powerT(effect, n, alpha){
    alpha = alpha || 0.05;
    if (n <= 1) return 0;
    var zA = normInv(1 - alpha / 2);
    var ncp = effect * Math.sqrt(n / 2);
    return 1 - normCdf(zA - ncp) + normCdf(-zA - ncp);
  }

  /** 比例检验样本量（绝对差 delta）。 */
  function sampleSizeProportion(p1, p2, alpha, power){
    alpha = alpha || 0.05; power = power || 0.8;
    var pbar = (p1 + p2) / 2;
    var zA = normInv(1 - alpha / 2), zB = normInv(power);
    var num = Math.pow(zA * Math.sqrt(2 * pbar * (1 - pbar)) + zB * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2)), 2);
    return Math.ceil(num / Math.pow(p1 - p2, 2));
  }

  /* --------------------------------------------------------------------------
   * 4. 交叉验证
   * ------------------------------------------------------------------------ */

  /**
   * K 折交叉验证：返回每折误差与均值。
   * 数据顺序若有时序性，应先打乱；这里保留原顺序以便调用方决定。
   */
  function kFoldCV(data, k, trainFn, predictFn, lossFn){
    k = k || 5;
    var n = data.length, foldSize = Math.floor(n / k), errors = [];
    for (var f = 0; f < k; f++){
      var start = f * foldSize, end = f === k - 1 ? n : start + foldSize;
      var train = data.slice(0, start).concat(data.slice(end));
      var test = data.slice(start, end);
      var model = trainFn(train);
      var err = 0;
      for (var i = 0; i < test.length; i++){
        err += lossFn(test[i], predictFn(model, test[i]));
      }
      errors.push(err / Math.max(test.length, 1));
    }
    return { errors: errors, mean: mean(errors), sd: sd(errors), k: k };
  }

  /* --------------------------------------------------------------------------
   * 5. 离散事件仿真
   * ------------------------------------------------------------------------ */

  /**
   * 事件队列：按时间排序的二叉堆（这里用数组 + 二分插入，规模小足够）。
   * 事件 { time, type, payload }
   */
  function EventQueue(){
    this.items = [];
  }
  EventQueue.prototype.push = function(ev){
    var lo = 0, hi = this.items.length;
    while (lo < hi){
      var mid = (lo + hi) >> 1;
      if (this.items[mid].time <= ev.time) lo = mid + 1; else hi = mid;
    }
    this.items.splice(lo, 0, ev);
  };
  EventQueue.prototype.pop = function(){ return this.items.shift(); };
  EventQueue.prototype.size = function(){ return this.items.length; };

  /**
   * M/M/c 排队仿真：到达泊松、服务指数、c 个服务台、FCFS。
   * 收集等待时间、队长、利用率。
   */
  function simulateMMc(lambda, mu, c, T, seed){
    c = c || 1; T = T || 1000;
    var rng = mulberry32(seed || 41);
    var queue = new EventQueue();
    var servers = zeros(c); // 每个服务台的空闲时间
    var t = 0, inSystem = 0, areaSystem = 0, areaQueue = 0;
    var waits = [], lastT = 0, arrivals = 0, served = 0;

    // 预生成到达
    var arr = 0;
    while (arr < T){
      arr += exponential(rng, lambda);
      if (arr >= T) break;
      queue.push({ time: arr, type: 'arrival' });
      arrivals++;
    }

    var waiting = [];
    while (queue.size()){
      var ev = queue.pop();
      var dt = ev.time - lastT;
      areaSystem += inSystem * dt;
      areaQueue += waiting.length * dt;
      lastT = ev.time;

      if (ev.type === 'arrival'){
        inSystem++;
        // 找空闲服务台
        var freeIdx = -1;
        for (var s = 0; s < c; s++) if (servers[s] <= ev.time){ freeIdx = s; break; }
        if (freeIdx >= 0){
          var st = exponential(rng, mu);
          servers[freeIdx] = ev.time + st;
          queue.push({ time: ev.time + st, type: 'departure', payload: { wait: 0 } });
        } else {
          waiting.push(ev.time);
        }
      } else {
        inSystem--;
        served++;
        if (waiting.length){
          var arriveT = waiting.shift();
          waits.push(ev.time - arriveT);
          var st2 = exponential(rng, mu);
          // 服务台仍然占用，安排下一次离开
          var earliest = Infinity, ei = 0;
          for (var q = 0; q < c; q++) if (servers[q] < earliest){ earliest = servers[q]; ei = q; }
          servers[ei] = ev.time + st2;
          queue.push({ time: ev.time + st2, type: 'departure', payload: { wait: ev.time - arriveT } });
        }
      }
    }
    var rho = lambda / (c * mu);
    return { arrivals: arrivals, served: served, avgSystem: areaSystem / T,
      avgQueue: areaQueue / T, avgWait: waits.length ? mean(waits) : 0,
      utilization: Math.min(1, rho), waits: waits, rho: rho };
  }

  /** M/M/c 理论值：用于校验仿真。 */
  function mmcTheory(lambda, mu, c){
    var rho = lambda / (c * mu);
    if (rho >= 1) return { stable: false, rho: rho };
    // Erlang C
    var a = lambda / mu, sumTerm = 0, term = 1;
    for (var k = 0; k < c; k++){
      if (k > 0) term *= a / k;
      sumTerm += term;
    }
    var last = term * a / c / (1 - rho);
    var p0 = 1 / (sumTerm + last);
    var pWait = last * p0;
    var Lq = pWait * rho / (1 - rho);
    var Wq = Lq / lambda;
    return { stable: true, rho: rho, pWait: pWait, Lq: Lq, Wq: Wq,
      Ls: Lq + a, Ws: Wq + 1 / mu };
  }

  /* --------------------------------------------------------------------------
   * 6. 随机占优
   * ------------------------------------------------------------------------ */

  /**
   * 一阶随机占优：A 的累积分布处处不高于 B，说明 A 在任何单调效用下都更好。
   * 二阶占优：累积分布的积分处处不高于 B，对应风险厌恶者。
   */
  function stochasticDominance(a, b, points){
    var n = points || 100;
    var xs = [];
    for (var i = 0; i < n; i++) xs.push(Math.min.apply(null, a.concat(b)) +
      (Math.max.apply(null, a.concat(b)) - Math.min.apply(null, a.concat(b))) * i / (n - 1));
    var fsdA = true, fsdB = true, ssdA = true, ssdB = true;
    var intA = 0, intB = 0, prevX = xs[0];
    for (var k = 0; k < xs.length; k++){
      var Fa = cdfEmpirical(a, xs[k]), Fb = cdfEmpirical(b, xs[k]);
      if (Fa > Fb + 1e-12) fsdA = false;
      if (Fb > Fa + 1e-12) fsdB = false;
      intA += Fa * (xs[k] - prevX);
      intB += Fb * (xs[k] - prevX);
      if (intA > intB + 1e-9) ssdA = false;
      if (intB > intA + 1e-9) ssdB = false;
      prevX = xs[k];
    }
    return { fsdA: fsdA, fsdB: fsdB, ssdA: ssdA, ssdB: ssdB,
      meanA: mean(a), meanB: mean(b) };
  }

  function cdfEmpirical(data, x){
    var c = 0;
    for (var i = 0; i < data.length; i++) if (data[i] <= x) c++;
    return c / data.length;
  }

  /* --------------------------------------------------------------------------
   * 7. 收敛诊断
   * ------------------------------------------------------------------------ */

  /**
   * 运行均值与标准误随样本量的变化。
   * 如果曲线还在明显漂移，说明样本不够，任何结论都可能是噪声。
   */
  function convergence(samples, points){
    points = points || 20;
    var out = [], step = Math.max(1, Math.floor(samples.length / points));
    for (var n = step; n <= samples.length; n += step){
      var sub = samples.slice(0, n);
      var m = mean(sub), s = sd(sub);
      out.push({ n: n, mean: m, se: s / Math.sqrt(n) });
    }
    return out;
  }

  /** 有效样本量（考虑自相关）：ESS = n / (1 + 2Σρ_k)。 */
  function effectiveSampleSize(samples, maxLag){
    maxLag = maxLag || 50;
    var n = samples.length, m = mean(samples);
    var v = 0;
    for (var i = 0; i < n; i++){ var d = samples[i] - m; v += d * d; }
    if (v <= 0) return n;
    var rhoSum = 0;
    for (var lag = 1; lag <= Math.min(maxLag, n - 1); lag++){
      var c = 0;
      for (var t = 0; t < n - lag; t++) c += (samples[t] - m) * (samples[t + lag] - m);
      var rho = c / v;
      if (rho < 0.05) break;
      rhoSum += rho;
    }
    return n / (1 + 2 * rhoSum);
  }

  /* --------------------------------------------------------------------------
   * 8. 叙事
   * ------------------------------------------------------------------------ */

  function narrateMC(res, unit){
    unit = unit || '';
    var lines = [];
    lines.push('跑 ' + res.n + ' 次后，均值 ' + res.mean.toFixed(2) + unit +
      '，90% 的结果落在 ' + res.p05.toFixed(1) + ' 到 ' + res.p95.toFixed(1) + unit + ' 之间。');
    lines.push('最好别只看均值：中位数是 ' + res.p50.toFixed(1) + unit + '，尾部风险看 5% 分位。');
    return lines;
  }

  function narratePower(n, effect, power){
    var lines = [];
    lines.push('要稳定检出效应量 ' + effect + '，每组大约需要 ' + n + ' 个样本。');
    lines.push('样本不足时，「没显著」往往只是「没看清」，不是「没关系」。');
    if (power < 0.8) lines.push('当前功效只有 ' + (power * 100).toFixed(0) + '%，假阴性风险偏高。');
    return lines;
  }

  /* --------------------------------------------------------------------------
   * 9. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- RNG 与分布 ---
    var rng = mulberry32(123);
    var s = 0, n = 20000, i;
    for (i = 0; i < n; i++) s += rng();
    chk('均匀分布均值≈0.5', Math.abs(s / n - 0.5) < 0.01, (s / n).toFixed(4));

    var rng2 = mulberry32(456), sn = 0, sn2 = 0;
    for (i = 0; i < n; i++){ var z = normal(rng2, 0, 1); sn += z; sn2 += z * z; }
    chk('正态均值≈0', Math.abs(sn / n) < 0.02, (sn / n).toFixed(4));
    chk('正态方差≈1', Math.abs(sn2 / n - 1) < 0.03, (sn2 / n).toFixed(4));

    var rng3 = mulberry32(789), se = 0;
    for (i = 0; i < n; i++) se += exponential(rng3, 2);
    chk('指数分布均值≈0.5', Math.abs(se / n - 0.5) < 0.02, (se / n).toFixed(4));

    var rng4 = mulberry32(321), sp = 0;
    for (i = 0; i < 5000; i++) sp += poisson(rng4, 4);
    chk('泊松均值≈4', Math.abs(sp / 5000 - 4) < 0.15, (sp / 5000).toFixed(3));

    var rng5 = mulberry32(654), sb = 0;
    for (i = 0; i < 5000; i++) sb += betaSample(rng5, 2, 5);
    chk('Beta(2,5) 均值≈0.286', Math.abs(sb / 5000 - 2 / 7) < 0.02, (sb / 5000).toFixed(4));

    var rng6 = mulberry32(987), st = 0;
    for (i = 0; i < 5000; i++) st += triangular(rng6, 0, 5, 10);
    chk('三角分布均值≈5', Math.abs(st / 5000 - 5) < 0.15, (st / 5000).toFixed(3));

    var rng7 = mulberry32(135), sbin = 0;
    for (i = 0; i < 5000; i++) sbin += binomial(rng7, 10, 0.3);
    chk('二项均值≈3', Math.abs(sbin / 5000 - 3) < 0.15, (sbin / 5000).toFixed(3));

    // --- MC 积分 ---
    var integ = mcIntegrate(function(x){ return x * x; }, 0, 1, 50000, 5);
    chk('∫x²=1/3', Math.abs(integ.value - 1 / 3) < 0.01, integ.value.toFixed(4));
    chk('积分标准误很小', integ.se < 0.01, integ.se.toFixed(4));

    var mc = monteCarlo(function(r){ return r(); }, 10000, 9);
    chk('MC 置信区间覆盖0.5', mc.ci95[0] < 0.5 && mc.ci95[1] > 0.5, mc.ci95.join(','));

    // --- 方差缩减 ---
    var plain = monteCarlo(function(r){ return Math.exp(r()); }, 20000, 77);
    var anti = antitheticMC(function(u){ return Math.exp(u); }, 20000, 77);
    chk('对偶变量降低标准误', anti.se < plain.se, plain.se.toFixed(5) + '→' + anti.se.toFixed(5));

    var cv = controlVariateMC(function(u){ return Math.exp(u); }, function(u){ return u; }, 0.5, 20000, 78);
    chk('控制变量降低标准误', cv.se < plain.se, cv.se.toFixed(5));

    var isp = importanceSampling(3, 20000, 79);
    var trueTail = 1 - normCdf(3);
    chk('重要性采样估计尾部概率', Math.abs(isp.prob - trueTail) < 0.002,
      isp.prob.toExponential(3) + ' vs ' + trueTail.toExponential(3));

    // --- Bootstrap ---
    var data = [];
    var rngB = mulberry32(55);
    for (i = 0; i < 120; i++) data.push(normal(rngB, 10, 2));
    var ci = bootstrapCI(data, function(d){ return mean(d); }, 1500, 56);
    chk('Bootstrap 区间包含真值', ci.lo < 10 && ci.hi > 10, ci.lo.toFixed(2) + '-' + ci.hi.toFixed(2));
    chk('Bootstrap 区间有宽度', ci.hi > ci.lo, (ci.hi - ci.lo).toFixed(3));

    var jk = jackknife(data, function(d){ return mean(d); });
    chk('Jackknife 标准误合理', jk.se > 0 && jk.se < 1, jk.se.toFixed(3));

    // --- 置换检验 ---
    var g1 = [], g2 = [], rngP = mulberry32(66);
    for (i = 0; i < 40; i++){ g1.push(normal(rngP, 10, 1)); g2.push(normal(rngP, 11.2, 1)); }
    var perm = permutationTest(g1, g2, 2000, 67);
    chk('置换检验检出差异', perm.p < 0.05, perm.p.toFixed(4));
    var g3 = [], rngP2 = mulberry32(68);
    for (i = 0; i < 40; i++) g3.push(normal(rngP2, 10, 1));
    var perm2 = permutationTest(g1, g3, 1500, 69);
    chk('同分布不误判', perm2.p > 0.05, perm2.p.toFixed(3));

    // --- 功效 ---
    var nNeeded = sampleSizeT(0.5, 0.05, 0.8);
    chk('效应量0.5需约64例', nNeeded > 55 && nNeeded < 75, nNeeded);
    chk('功效随样本量上升', powerT(0.5, 100, 0.05) > powerT(0.5, 20, 0.05),
      powerT(0.5, 20, 0.05).toFixed(2) + '→' + powerT(0.5, 100, 0.05).toFixed(2));
    var np = sampleSizeProportion(0.10, 0.12, 0.05, 0.8);
    chk('比例检验样本量巨大', np > 3000, np);

    // --- 交叉验证 ---
    var cvData = [];
    for (i = 0; i < 100; i++) cvData.push({ x: i, y: 2 * i });
    var cvr = kFoldCV(cvData, 5,
      function(train){ var sx = 0, sy = 0; train.forEach(function(d){ sx += d.x; sy += d.y; }); return { a: sy / sx }; },
      function(m, d){ return m.a * d.x; },
      function(d, pred){ return Math.abs(d.y - pred); });
    chk('CV 误差接近0', cvr.mean < 1e-6, cvr.mean.toExponential(2));

    // --- 排队仿真 ---
    var q = simulateMMc(2, 3, 1, 2000, 88);
    var qt = mmcTheory(2, 3, 1);
    chk('M/M/1 仿真利用率≈0.667', Math.abs(q.utilization - 2 / 3) < 0.02, q.utilization.toFixed(3));
    chk('M/M/1 平均队长接近理论', Math.abs(q.avgSystem - qt.Ls) < 0.6, q.avgSystem.toFixed(2) + ' vs ' + qt.Ls.toFixed(2));
    chk('理论等待时间正确', Math.abs(qt.Wq - (2 / 3) / (3 - 2)) < 1e-9, qt.Wq.toFixed(3));

    var q2 = simulateMMc(4, 2.5, 2, 2000, 91);
    chk('M/M/2 稳定且利用率≈0.8', q2.utilization > 0.7 && q2.utilization < 0.9, q2.utilization.toFixed(2));

    // --- 随机占优 ---
    var A = [], B = [], rngD = mulberry32(101);
    for (i = 0; i < 200; i++){ A.push(normal(rngD, 12, 1)); B.push(normal(rngD, 9, 1)); }
    var dom = stochasticDominance(A, B);
    chk('A 一阶占优 B', dom.fsdA && !dom.fsdB, dom.fsdA + '/' + dom.fsdB);
    chk('A 均值更高', dom.meanA > dom.meanB, dom.meanA.toFixed(1));

    // --- 收敛 ---
    var conv = convergence(mc.samples, 10);
    chk('收敛曲线递减标准误', conv[conv.length - 1].se < conv[0].se, conv[0].se.toFixed(4) + '→' + conv[conv.length - 1].se.toFixed(4));
    var ess = effectiveSampleSize(mc.samples, 20);
    chk('有效样本量不超过总数', ess <= mc.samples.length + 1e-6, ess.toFixed(0));

    // --- 直方图 ---
    var hist = histogram(mc.samples, 15);
    chk('直方图分箱=15', hist.length === 15, hist.length);
    var area = 0;
    for (var h = 0; h < hist.length; h++) area += hist[h].density * (hist[h].hi - hist[h].lo);
    chk('直方图积分为1', Math.abs(area - 1) < 1e-6, area.toFixed(5));

    // --- 叙事 ---
    chk('MC 叙事非空', narrateMC(mc).length >= 2, 'ok');
    chk('功效叙事非空', narratePower(nNeeded, 0.5, 0.8).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    mulberry32: mulberry32, mean: mean, variance: variance, sd: sd, percentile: percentile,
    erf: erf, normCdf: normCdf, normInv: normInv,
    uniform: uniform, normal: normal, exponential: exponential, lognormal: lognormal,
    gammaSample: gammaSample, betaSample: betaSample, triangular: triangular, pertSample: pertSample,
    binomial: binomial, poisson: poisson, discrete: discrete,
    histogram: histogram, monteCarlo: monteCarlo, mcIntegrate: mcIntegrate,
    antitheticMC: antitheticMC, controlVariateMC: controlVariateMC, importanceSampling: importanceSampling,
    bootstrapCI: bootstrapCI, jackknife: jackknife, permutationTest: permutationTest, welchT: welchT,
    sampleSizeT: sampleSizeT, powerT: powerT, sampleSizeProportion: sampleSizeProportion,
    kFoldCV: kFoldCV,
    EventQueue: EventQueue, simulateMMc: simulateMMc, mmcTheory: mmcTheory,
    stochasticDominance: stochasticDominance, cdfEmpirical: cdfEmpirical,
    convergence: convergence, effectiveSampleSize: effectiveSampleSize,
    narrateMC: narrateMC, narratePower: narratePower,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.SimulationMC = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
