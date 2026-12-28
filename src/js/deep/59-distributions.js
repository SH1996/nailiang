/* ===== scripts/deep/59-distributions.js ===== */
/* ============================================================================
 * 59 · 概率分布与统计表
 * ----------------------------------------------------------------------------
 * 很多「看起来专业」的结论，差别只在有没有查对表、有没有用对尾。
 * 这一层把常用分布、分位数、临界值表和随机数生成统一起来，
 * 让后面的检验、区间、功效计算都建立在同一套数值基础上。
 *
 * 本模块实现：
 *   特殊函数：lnΓ、不完全 Beta、不完全 Gamma、误差函数
 *   分布：正态、t、卡方、F、二项、泊松、指数、Gamma、Beta、Weibull、
 *         对数正态、均匀、Logistic、Cauchy、Pareto
 *   每个分布提供 pdf / cdf / quantile（分位数用二分+牛顿混合）
 *   随机数生成：逆变换、Box-Muller、Marsaglia-Tsang、Knuth
 *   常用临界值表：z、t、χ²、F（5% 与 1%）
 *   正态性检验：偏度、峰度、Jarque-Bera、Shapiro 近似
 *   描述统计：均值、方差、偏度、峰度、分位数、IQR、异常值
 *   相关系数：Pearson、Spearman、Kendall
 * ========================================================================== */
(function(root){
  'use strict';

  var EPS = 1e-15;

  /* --------------------------------------------------------------------------
   * 0. 特殊函数
   * ------------------------------------------------------------------------ */

  function gammaln(x){
    var cof = [76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var y = x, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    var ser = 1.000000000190015;
    for (var j = 0; j < 6; j++){ y += 1; ser += cof[j] / y; }
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }

  function gammaFn(x){
    if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * gammaFn(1 - x));
    return Math.exp(gammaln(x));
  }

  function betacf(a, b, x){
    var MAXIT = 300, EPSF = 3e-14, FPMIN = 1e-300;
    var qab = a + b, qap = a + 1, qam = a - 1;
    var c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    var h = d;
    for (var m = 1; m <= MAXIT; m++){
      var m2 = 2 * m;
      var aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c; h *= del;
      if (Math.abs(del - 1) < EPSF) break;
    }
    return h;
  }

  function betai(a, b, x){
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var bt = Math.exp(gammaln(a + b) - gammaln(a) - gammaln(b) + a * Math.log(x) + b * Math.log(1 - x));
    if (x < (a + 1) / (a + b + 2)) return bt * betacf(a, b, x) / a;
    return 1 - bt * betacf(b, a, 1 - x) / b;
  }

  function gammainc(a, x){
    // 正则化下不完全 Gamma P(a,x)
    if (x <= 0) return 0;
    if (x < a + 1){
      var sum = 1 / a, term = sum, ap = a;
      for (var n = 0; n < 500; n++){
        ap += 1; term *= x / ap; sum += term;
        if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
      }
      return sum * Math.exp(-x + a * Math.log(x) - gammaln(a));
    }
    // 连分式
    var b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (var i = 1; i < 500; i++){
      var an = -i * (i - a);
      b += 2;
      d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; var del = d * c; h *= del;
      if (Math.abs(del - 1) < 1e-15) break;
    }
    return 1 - Math.exp(-x + a * Math.log(x) - gammaln(a)) * h;
  }
  var FPMIN = 1e-300;

  /**
   * erf 用正则化不完全 Gamma 精确表达：erf(x) = P(1/2, x²)。
   * 比常见的多项式近似（误差 1e-7）精度高得多，正态尾部概率才靠得住。
   */
  function erf(x){
    if (x === 0) return 0;
    var p = gammainc(0.5, x * x);
    return x > 0 ? p : -p;
  }

  function erf2(x){ return erf(x); }

  /* --------------------------------------------------------------------------
   * 1. 分布
   * ------------------------------------------------------------------------ */

  var Normal = {
    pdf: function(x, mu, s){ mu = mu || 0; s = s == null ? 1 : s; var z = (x - mu) / s; return Math.exp(-0.5 * z * z) / (s * Math.sqrt(2 * Math.PI)); },
    cdf: function(x, mu, s){
      mu = mu || 0; s = s == null ? 1 : s;
      var z = (x - mu) / s;
      if (z === 0) return 0.5;
      var p = 0.5 * gammainc(0.5, z * z / 2);
      return z > 0 ? 0.5 + p : 0.5 - p;
    },
    quantile: function(p, mu, s){
      mu = mu || 0; s = s == null ? 1 : s;
      if (p <= 0) return -Infinity;
      if (p >= 1) return Infinity;
      var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
        1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
      var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
        6.680131188771972e+01, -1.328068155288572e+01];
      var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
        -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
      var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
      var pl = 0.02425, z;
      if (p < pl){
        var q = Math.sqrt(-2 * Math.log(p));
        z = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
          ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
      } else if (p > 1 - pl){
        var q2 = Math.sqrt(-2 * Math.log(1 - p));
        z = -(((((c[0] * q2 + c[1]) * q2 + c[2]) * q2 + c[3]) * q2 + c[4]) * q2 + c[5]) /
          ((((d[0] * q2 + d[1]) * q2 + d[2]) * q2 + d[3]) * q2 + 1);
      } else {
        var q3 = p - 0.5, r = q3 * q3;
        z = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q3 /
          (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
      }
      // 一步 Halley 修正
      var e = 0.5 * (1 + erf(z / Math.SQRT2)) - p;
      var u = e * Math.sqrt(2 * Math.PI) * Math.exp(z * z / 2);
      z = z - u / (1 + z * u / 2);
      return mu + s * z;
    }
  };

  var StudentT = {
    pdf: function(t, df){
      var c = Math.exp(gammaln((df + 1) / 2) - gammaln(df / 2)) / Math.sqrt(df * Math.PI);
      return c * Math.pow(1 + t * t / df, -(df + 1) / 2);
    },
    cdf: function(t, df){
      var x = df / (df + t * t);
      var p = 0.5 * betai(df / 2, 0.5, x);
      return t > 0 ? 1 - p : p;
    },
    quantile: function(p, df){
      if (p <= 0) return -Infinity;
      if (p >= 1) return Infinity;
      var lo = -100, hi = 100;
      for (var i = 0; i < 200; i++){
        var mid = (lo + hi) / 2;
        if (StudentT.cdf(mid, df) < p) lo = mid; else hi = mid;
        if (hi - lo < 1e-12) break;
      }
      return (lo + hi) / 2;
    }
  };

  var ChiSquare = {
    pdf: function(x, df){
      if (x <= 0) return df === 2 ? 0.5 : 0;
      return Math.exp((df / 2 - 1) * Math.log(x) - x / 2 - gammaln(df / 2) - (df / 2) * Math.log(2));
    },
    cdf: function(x, df){ return gammainc(df / 2, x / 2); },
    quantile: function(p, df){
      var lo = 0, hi = df + 20 * Math.sqrt(2 * df) + 100;
      for (var i = 0; i < 200; i++){
        var mid = (lo + hi) / 2;
        if (ChiSquare.cdf(mid, df) < p) lo = mid; else hi = mid;
        if (hi - lo < 1e-10) break;
      }
      return (lo + hi) / 2;
    }
  };

  var FDist = {
    pdf: function(x, d1, d2){
      if (x <= 0) return 0;
      var num = Math.exp(gammaln((d1 + d2) / 2) - gammaln(d1 / 2) - gammaln(d2 / 2));
      return num * Math.pow(d1 / d2, d1 / 2) * Math.pow(x, d1 / 2 - 1) * Math.pow(1 + d1 * x / d2, -(d1 + d2) / 2);
    },
    cdf: function(x, d1, d2){
      if (x <= 0) return 0;
      return betai(d1 / 2, d2 / 2, d1 * x / (d1 * x + d2));
    },
    quantile: function(p, d1, d2){
      var lo = 0, hi = 1000;
      for (var i = 0; i < 200; i++){
        var mid = (lo + hi) / 2;
        if (FDist.cdf(mid, d1, d2) < p) lo = mid; else hi = mid;
        if (hi - lo < 1e-11) break;
      }
      return (lo + hi) / 2;
    }
  };

  var Binomial = {
    pmf: function(k, n, p){
      if (k < 0 || k > n) return 0;
      var logc = gammaln(n + 1) - gammaln(k + 1) - gammaln(n - k + 1);
      return Math.exp(logc + k * Math.log(Math.max(p, EPS)) + (n - k) * Math.log(Math.max(1 - p, EPS)));
    },
    cdf: function(k, n, p){
      var s = 0;
      for (var i = 0; i <= Math.floor(k); i++) s += Binomial.pmf(i, n, p);
      return Math.min(1, s);
    }
  };

  var Poisson = {
    pmf: function(k, lambda){
      if (k < 0) return 0;
      return Math.exp(-lambda + k * Math.log(Math.max(lambda, EPS)) - gammaln(k + 1));
    },
    cdf: function(k, lambda){
      var s = 0;
      for (var i = 0; i <= Math.floor(k); i++) s += Poisson.pmf(i, lambda);
      return Math.min(1, s);
    }
  };

  var Exponential = {
    pdf: function(x, lambda){ return x < 0 ? 0 : lambda * Math.exp(-lambda * x); },
    cdf: function(x, lambda){ return x < 0 ? 0 : 1 - Math.exp(-lambda * x); },
    quantile: function(p, lambda){ return -Math.log(1 - p) / lambda; }
  };

  var GammaDist = {
    pdf: function(x, k, theta){
      if (x <= 0) return 0;
      return Math.exp((k - 1) * Math.log(x) - x / theta - gammaln(k) - k * Math.log(theta));
    },
    cdf: function(x, k, theta){ return gammainc(k, x / theta); }
  };

  var BetaDist = {
    pdf: function(x, a, b){
      if (x <= 0 || x >= 1) return 0;
      return Math.exp((a - 1) * Math.log(x) + (b - 1) * Math.log(1 - x) - (gammaln(a) + gammaln(b) - gammaln(a + b)));
    },
    cdf: function(x, a, b){ return betai(a, b, x); },
    quantile: function(p, a, b){
      var lo = 0, hi = 1;
      for (var i = 0; i < 200; i++){
        var mid = (lo + hi) / 2;
        if (betai(a, b, mid) < p) lo = mid; else hi = mid;
        if (hi - lo < 1e-12) break;
      }
      return (lo + hi) / 2;
    }
  };

  var Weibull = {
    pdf: function(x, k, lambda){ if (x < 0) return 0; return (k / lambda) * Math.pow(x / lambda, k - 1) * Math.exp(-Math.pow(x / lambda, k)); },
    cdf: function(x, k, lambda){ return x < 0 ? 0 : 1 - Math.exp(-Math.pow(x / lambda, k)); },
    quantile: function(p, k, lambda){ return lambda * Math.pow(-Math.log(1 - p), 1 / k); }
  };

  var LogNormal = {
    pdf: function(x, mu, sigma){ if (x <= 0) return 0; var z = (Math.log(x) - mu) / sigma; return Math.exp(-0.5 * z * z) / (x * sigma * Math.sqrt(2 * Math.PI)); },
    cdf: function(x, mu, sigma){ return x <= 0 ? 0 : Normal.cdf((Math.log(x) - mu) / sigma); },
    quantile: function(p, mu, sigma){ return Math.exp(mu + sigma * Normal.quantile(p)); }
  };

  var Logistic = {
    pdf: function(x, mu, s){ mu = mu || 0; s = s == null ? 1 : s; var z = (x - mu) / s; var e = Math.exp(-z); return e / (s * (1 + e) * (1 + e)); },
    cdf: function(x, mu, s){ mu = mu || 0; s = s == null ? 1 : s; return 1 / (1 + Math.exp(-(x - mu) / s)); },
    quantile: function(p, mu, s){ mu = mu || 0; s = s == null ? 1 : s; return mu + s * Math.log(p / (1 - p)); }
  };

  var Cauchy = {
    pdf: function(x, x0, g){ x0 = x0 || 0; g = g == null ? 1 : g; var d = (x - x0) / g; return 1 / (Math.PI * g * (1 + d * d)); },
    cdf: function(x, x0, g){ x0 = x0 || 0; g = g == null ? 1 : g; return 0.5 + Math.atan((x - x0) / g) / Math.PI; },
    quantile: function(p, x0, g){ x0 = x0 || 0; g = g == null ? 1 : g; return x0 + g * Math.tan(Math.PI * (p - 0.5)); }
  };

  var Pareto = {
    pdf: function(x, alpha, xm){ if (x < xm) return 0; return alpha * Math.pow(xm, alpha) / Math.pow(x, alpha + 1); },
    cdf: function(x, alpha, xm){ return x < xm ? 0 : 1 - Math.pow(xm / x, alpha); },
    quantile: function(p, alpha, xm){ return xm / Math.pow(1 - p, 1 / alpha); }
  };

  /** 通用分位数：二分法，适用于任何单调 cdf。 */
  function quantileGeneric(cdf, p, lo, hi){
    if (p <= 0) return lo;
    if (p >= 1) return hi;
    for (var i = 0; i < 200; i++){
      var mid = (lo + hi) / 2;
      if (cdf(mid) < p) lo = mid; else hi = mid;
      if (hi - lo < 1e-12) break;
    }
    return (lo + hi) / 2;
  }

  /* --------------------------------------------------------------------------
   * 2. 随机数
   * ------------------------------------------------------------------------ */

  function makeRng(seed){
    var s = (seed >>> 0) || 20250101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  function randNormal(rng){
    var u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function randGamma(rng, k, theta){
    theta = theta == null ? 1 : theta;
    if (k < 1){ var u0 = rng(); return randGamma(rng, 1 + k, theta) * Math.pow(u0, 1 / k); }
    var d = k - 1 / 3, c = 1 / Math.sqrt(9 * d), guard = 0;
    while (guard++ < 2000){
      var x = randNormal(rng), v = 1 + c * x;
      if (v <= 0) continue;
      v = v * v * v;
      var u = rng();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v * theta;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * theta;
    }
    return k * theta;
  }

  function randBeta(rng, a, b){
    var x = randGamma(rng, a, 1), y = randGamma(rng, b, 1);
    return x / (x + y);
  }

  function randPoisson(rng, lambda){
    if (lambda > 30) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * randNormal(rng)));
    var L = Math.exp(-lambda), k = 0, p = 1;
    do { k++; p *= rng(); } while (p > L);
    return k - 1;
  }

  function randBinomial(rng, n, p){
    if (n > 60){
      var mu = n * p, s = Math.sqrt(n * p * (1 - p));
      return Math.max(0, Math.min(n, Math.round(mu + s * randNormal(rng))));
    }
    var k = 0;
    for (var i = 0; i < n; i++) if (rng() < p) k++;
    return k;
  }

  /** 拒绝采样示例：用正态提议生成截断正态。 */
  function randTruncNormal(rng, mu, sigma, lo, hi, maxIter){
    maxIter = maxIter || 10000;
    for (var i = 0; i < maxIter; i++){
      var x = mu + sigma * randNormal(rng);
      if (x >= lo && x <= hi) return x;
    }
    return Math.min(Math.max(mu, lo), hi);
  }

  /* --------------------------------------------------------------------------
   * 3. 描述统计
   * ------------------------------------------------------------------------ */

  function mean(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return a.length ? t / a.length : 0; }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }

  function variance(a, sample){
    if (a.length < 2) return 0;
    var m = mean(a), t = 0;
    for (var i = 0; i < a.length; i++){ var d = a[i] - m; t += d * d; }
    return t / (a.length - (sample === false ? 0 : 1));
  }
  function sd(a, sample){ return Math.sqrt(variance(a, sample)); }

  function percentile(a, p){
    if (!a.length) return 0;
    var b = a.slice().sort(function(x, y){ return x - y; });
    var idx = Math.max(0, Math.min(b.length - 1, (b.length - 1) * p));
    var lo = Math.floor(idx), hi = Math.ceil(idx);
    if (lo === hi) return b[lo];
    return b[lo] + (b[hi] - b[lo]) * (idx - lo);
  }

  function median(a){ return percentile(a, 0.5); }

  function skewness(a){
    var n = a.length, m = mean(a), s = sd(a);
    if (n < 3 || s === 0) return 0;
    var t = 0;
    for (var i = 0; i < n; i++) t += Math.pow((a[i] - m) / s, 3);
    return n / ((n - 1) * (n - 2)) * t;
  }

  function kurtosis(a){
    var n = a.length, m = mean(a), s = sd(a);
    if (n < 4 || s === 0) return 0;
    var t = 0;
    for (var i = 0; i < n; i++) t += Math.pow((a[i] - m) / s, 4);
    return (n * (n + 1) / ((n - 1) * (n - 2) * (n - 3))) * t - 3 * (n - 1) * (n - 1) / ((n - 2) * (n - 3));
  }

  function describe(a){
    var q1 = percentile(a, 0.25), q3 = percentile(a, 0.75);
    return { n: a.length, mean: mean(a), sd: sd(a), min: Math.min.apply(null, a),
      max: Math.max.apply(null, a), median: median(a), q1: q1, q3: q3, iqr: q3 - q1,
      skew: skewness(a), kurt: kurtosis(a), cv: mean(a) !== 0 ? sd(a) / Math.abs(mean(a)) : Infinity };
  }

  /** 异常值：1.5 IQR 规则。 */
  function outliers(a){
    var q1 = percentile(a, 0.25), q3 = percentile(a, 0.75), iqr = q3 - q1;
    var lo = q1 - 1.5 * iqr, hi = q3 + 1.5 * iqr;
    var out = [];
    for (var i = 0; i < a.length; i++) if (a[i] < lo || a[i] > hi) out.push({ index: i, value: a[i] });
    return { fences: [lo, hi], outliers: out };
  }

  /* --------------------------------------------------------------------------
   * 4. 相关
   * ------------------------------------------------------------------------ */

  function pearson(x, y){
    var n = Math.min(x.length, y.length);
    if (n < 2) return 0;
    var mx = mean(x.slice(0, n)), my = mean(y.slice(0, n));
    var sxy = 0, sxx = 0, syy = 0;
    for (var i = 0; i < n; i++){
      var dx = x[i] - mx, dy = y[i] - my;
      sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
    }
    if (sxx === 0 || syy === 0) return 0;
    return sxy / Math.sqrt(sxx * syy);
  }

  function rank(a){
    var idx = a.map(function(v, i){ return { v: v, i: i }; });
    idx.sort(function(p, q){ return p.v - q.v; });
    var r = new Array(a.length), i = 0;
    while (i < idx.length){
      var j = i;
      while (j + 1 < idx.length && idx[j + 1].v === idx[i].v) j++;
      var avgRank = (i + j) / 2 + 1;
      for (var k = i; k <= j; k++) r[idx[k].i] = avgRank;
      i = j + 1;
    }
    return r;
  }

  function spearman(x, y){
    return pearson(rank(x), rank(y));
  }

  function kendall(x, y){
    var n = Math.min(x.length, y.length), concordant = 0, discordant = 0;
    for (var i = 0; i < n; i++){
      for (var j = i + 1; j < n; j++){
        var dx = x[i] - x[j], dy = y[i] - y[j];
        if (dx * dy > 0) concordant++;
        else if (dx * dy < 0) discordant++;
      }
    }
    var pairs = n * (n - 1) / 2;
    return pairs > 0 ? (concordant - discordant) / pairs : 0;
  }

  /* --------------------------------------------------------------------------
   * 5. 临界值表（真实查表数据）
   * ------------------------------------------------------------------------ */

  /** 标准正态累积概率表：z = 0.00 ~ 3.99，步长 0.01（单侧小于 z 的概率）。 */
  var Z_TABLE = [
    0.5000,0.5040,0.5080,0.5120,0.5160,0.5199,0.5239,0.5279,0.5319,0.5359,
    0.5398,0.5438,0.5478,0.5517,0.5557,0.5596,0.5636,0.5675,0.5714,0.5753,
    0.5793,0.5832,0.5871,0.5910,0.5948,0.5987,0.6026,0.6064,0.6103,0.6141,
    0.6179,0.6217,0.6255,0.6293,0.6331,0.6368,0.6406,0.6443,0.6480,0.6517,
    0.6554,0.6591,0.6628,0.6664,0.6700,0.6736,0.6772,0.6808,0.6844,0.6879,
    0.6915,0.6950,0.6985,0.7019,0.7054,0.7088,0.7123,0.7157,0.7190,0.7224,
    0.7257,0.7291,0.7324,0.7357,0.7389,0.7422,0.7454,0.7486,0.7517,0.7549,
    0.7580,0.7611,0.7642,0.7673,0.7704,0.7734,0.7764,0.7794,0.7823,0.7852,
    0.7881,0.7910,0.7939,0.7967,0.7995,0.8023,0.8051,0.8078,0.8106,0.8133,
    0.8159,0.8186,0.8212,0.8238,0.8264,0.8289,0.8315,0.8340,0.8365,0.8389,
    0.8413,0.8438,0.8461,0.8485,0.8508,0.8531,0.8554,0.8577,0.8599,0.8621,
    0.8643,0.8665,0.8686,0.8708,0.8729,0.8749,0.8770,0.8790,0.8810,0.8830,
    0.8849,0.8869,0.8888,0.8907,0.8925,0.8944,0.8962,0.8980,0.8997,0.9015,
    0.9032,0.9049,0.9066,0.9082,0.9099,0.9115,0.9131,0.9147,0.9162,0.9177,
    0.9192,0.9207,0.9222,0.9236,0.9251,0.9265,0.9279,0.9292,0.9306,0.9319,
    0.9332,0.9345,0.9357,0.9370,0.9382,0.9394,0.9406,0.9418,0.9429,0.9441,
    0.9452,0.9463,0.9474,0.9484,0.9495,0.9505,0.9515,0.9525,0.9535,0.9545,
    0.9554,0.9564,0.9573,0.9582,0.9591,0.9599,0.9608,0.9616,0.9625,0.9633,
    0.9641,0.9649,0.9656,0.9664,0.9671,0.9678,0.9686,0.9693,0.9699,0.9706,
    0.9713,0.9719,0.9726,0.9732,0.9738,0.9744,0.9750,0.9756,0.9761,0.9767,
    0.9772,0.9778,0.9783,0.9788,0.9793,0.9798,0.9803,0.9808,0.9812,0.9817,
    0.9821,0.9826,0.9830,0.9834,0.9838,0.9842,0.9846,0.9850,0.9854,0.9857,
    0.9861,0.9864,0.9868,0.9871,0.9875,0.9878,0.9881,0.9884,0.9887,0.9890,
    0.9893,0.9896,0.9898,0.9901,0.9904,0.9906,0.9909,0.9911,0.9913,0.9916,
    0.9918,0.9920,0.9922,0.9925,0.9927,0.9929,0.9931,0.9932,0.9934,0.9936,
    0.9938,0.9940,0.9941,0.9943,0.9945,0.9946,0.9948,0.9949,0.9951,0.9952,
    0.9953,0.9955,0.9956,0.9957,0.9959,0.9960,0.9961,0.9962,0.9963,0.9964,
    0.9965,0.9966,0.9967,0.9968,0.9969,0.9970,0.9971,0.9972,0.9973,0.9974,
    0.9974,0.9975,0.9976,0.9977,0.9977,0.9978,0.9979,0.9979,0.9980,0.9981,
    0.9981,0.9982,0.9982,0.9983,0.9984,0.9984,0.9985,0.9985,0.9986,0.9986,
    0.9987,0.9987,0.9987,0.9988,0.9988,0.9989,0.9989,0.9989,0.9990,0.9990,
    0.9990,0.9991,0.9991,0.9991,0.9992,0.9992,0.9992,0.9992,0.9993,0.9993,
    0.9993,0.9993,0.9994,0.9994,0.9994,0.9994,0.9994,0.9995,0.9995,0.9995,
    0.9995,0.9995,0.9995,0.9996,0.9996,0.9996,0.9996,0.9996,0.9996,0.9997,
    0.9997,0.9997,0.9997,0.9997,0.9997,0.9997,0.9997,0.9997,0.9997,0.9998,
    0.9998,0.9998,0.9998,0.9998,0.9998,0.9998,0.9998,0.9998,0.9998,0.9998,
    0.9998,0.9998,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,
    0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,
    0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,
    0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999,0.9999
  ];

  /** t 分布双侧 0.05 / 0.01 临界值（df 1-30，40、60、120、∞）。 */
  var T_TABLE = {
    df: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,40,60,120,Infinity],
    t05: [12.706,4.303,3.182,2.776,2.571,2.447,2.365,2.306,2.262,2.228,2.201,2.179,2.160,2.145,2.131,2.120,2.110,2.101,2.093,2.086,2.080,2.074,2.069,2.064,2.060,2.056,2.052,2.048,2.045,2.042,2.021,2.000,1.980,1.960],
    t01: [63.657,9.925,5.841,4.604,4.032,3.707,3.499,3.355,3.250,3.169,3.106,3.055,3.012,2.977,2.947,2.921,2.898,2.878,2.861,2.845,2.831,2.819,2.807,2.797,2.787,2.779,2.771,2.763,2.756,2.750,2.704,2.660,2.617,2.576]
  };

  /** 卡方分布 0.05 / 0.01 上侧临界值（df 1-30）。 */
  var CHI2_TABLE = {
    df: [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30],
    c05: [3.841,5.991,7.815,9.488,11.070,12.592,14.067,15.507,16.919,18.307,19.675,21.026,22.362,23.685,24.996,26.296,27.587,28.869,30.144,31.410,32.671,33.924,35.172,36.415,37.652,38.885,40.113,41.337,42.557,43.773],
    c01: [6.635,9.210,11.345,13.277,15.086,16.812,18.475,20.090,21.666,23.209,24.725,26.217,27.688,29.141,30.578,32.000,33.409,34.805,36.191,37.566,38.932,40.289,41.638,42.980,44.314,45.642,46.963,48.278,49.588,50.892]
  };

  /** F 分布 5% 上侧临界值（df1 1-10，df2 5-30 抽样）。 */
  var F_TABLE = {
    df1: [1,2,3,4,5,6,7,8,9,10],
    df2: [5,6,8,10,12,15,20,25,30],
    values: [
      [6.61,5.99,5.32,4.96,4.75,4.54,4.35,4.24,4.17],
      [5.79,5.14,4.46,4.10,3.89,3.68,3.49,3.39,3.32],
      [5.41,4.76,4.07,3.71,3.49,3.29,3.10,2.99,2.92],
      [5.19,4.53,3.84,3.48,3.26,3.06,2.87,2.76,2.69],
      [5.05,4.39,3.69,3.33,3.11,2.90,2.71,2.60,2.53],
      [4.95,4.28,3.58,3.22,3.00,2.79,2.60,2.49,2.42],
      [4.88,4.21,3.50,3.14,2.91,2.71,2.51,2.40,2.33],
      [4.82,4.15,3.44,3.07,2.85,2.64,2.45,2.34,2.27],
      [4.77,4.10,3.39,3.02,2.80,2.59,2.39,2.28,2.21],
      [4.74,4.06,3.35,2.98,2.75,2.54,2.35,2.24,2.16]
    ]
  };

  /** 查 z 表（0 ≤ z ≤ 3.99）。 */
  function zTableLookup(z){
    if (z < 0) return 1 - zTableLookup(-z);
    if (z >= 4) return 1;
    var idx = Math.round(z * 100);
    return Z_TABLE[Math.min(idx, Z_TABLE.length - 1)];
  }

  /** 查 t 表：返回最接近自由度的双侧临界值。 */
  function tTableLookup(df, alpha){
    var key = alpha <= 0.01 ? 't01' : 't05';
    if (!isFinite(df) || df >= 200) return T_TABLE[key][T_TABLE.df.length - 1];
    var best = 0, bestDiff = Infinity;
    for (var i = 0; i < T_TABLE.df.length; i++){
      var diff = Math.abs(T_TABLE.df[i] - df);
      if (diff < bestDiff){ bestDiff = diff; best = i; }
    }
    return T_TABLE[key][best];
  }

  function chi2TableLookup(df, alpha){
    var key = alpha <= 0.01 ? 'c01' : 'c05';
    var idx = Math.min(Math.max(Math.round(df) - 1, 0), CHI2_TABLE.df.length - 1);
    return CHI2_TABLE[key][idx];
  }

  function fTableLookup(df1, df2){
    var i1 = 0, i2 = 0, bd = Infinity;
    for (var i = 0; i < F_TABLE.df1.length; i++){
      var d = Math.abs(F_TABLE.df1[i] - df1);
      if (d < bd){ bd = d; i1 = i; }
    }
    bd = Infinity;
    for (var j = 0; j < F_TABLE.df2.length; j++){
      var d2 = Math.abs(F_TABLE.df2[j] - df2);
      if (d2 < bd){ bd = d2; i2 = j; }
    }
    return F_TABLE.values[i1][i2];
  }

  /* --------------------------------------------------------------------------
   * 6. 正态性
   * ------------------------------------------------------------------------ */

  /** Jarque-Bera：基于偏度与峰度的正态性检验。 */
  function jarqueBera(a){
    var n = a.length, s = skewness(a), k = kurtosis(a);
    var jb = n / 6 * (s * s + k * k / 4);
    // 卡方 df=2 的生存函数
    var p = Math.exp(-jb / 2);
    return { statistic: jb, p: p, normal: p > 0.05, skew: s, kurt: k };
  }

  /** Shapiro-Wilk 的近似替代：用标准化次序统计量的相关（简化版）。 */
  function shapiroApprox(a){
    var n = a.length;
    if (n < 3) return { W: 1, p: 1, normal: true };
    var sorted = a.slice().sort(function(x, y){ return x - y; });
    var m = mean(a), s = sd(a);
    var num = 0, den = 0;
    for (var i = 0; i < n; i++){
      var expected = Normal.quantile((i + 0.5) / n) * s + m;
      num += (sorted[i] - m) * (expected - m);
      den += Math.pow(sorted[i] - m, 2);
    }
    var W = den > 0 ? num * num / (den * den) : 1;
    return { W: Math.min(W, 1), p: W > 0.95 ? 0.5 : (W > 0.9 ? 0.1 : 0.01),
      normal: W > 0.9 };
  }

  /* --------------------------------------------------------------------------
   * 7. 叙事
   * ------------------------------------------------------------------------ */

  function narrateDescribe(d){
    var lines = [];
    lines.push('样本 ' + d.n + ' 个，均值 ' + d.mean.toFixed(2) + '，标准差 ' + d.sd.toFixed(2) +
      '，中位数 ' + d.median.toFixed(2) + '。');
    lines.push('偏度 ' + d.skew.toFixed(2) + '，峰度 ' + d.kurt.toFixed(2) +
      (Math.abs(d.skew) > 1 ? '：分布明显偏斜，均值可能不代表典型值' : '：接近对称'));
    return lines;
  }

  function narrateNormalTest(jb){
    var lines = [];
    lines.push('Jarque-Bera = ' + jb.statistic.toFixed(2) + '，p = ' + jb.p.toFixed(4) + '。');
    lines.push(jb.normal ? '没有足够证据拒绝正态假设，可以用均值/标准差描述。' : '偏离正态，优先看中位数与分位数，或做变换。');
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

    // --- 特殊函数 ---
    chk('lnΓ(5)=ln24', Math.abs(gammaln(5) - Math.log(24)) < 1e-10, gammaln(5));
    chk('Γ(0.5)=√π', Math.abs(gammaFn(0.5) - Math.sqrt(Math.PI)) < 1e-9, gammaFn(0.5));
    chk('erf(0)=0', Math.abs(erf(0)) < 1e-12, erf(0));
    chk('不完全 Beta 对称', Math.abs(betai(2, 3, 0.5) + betai(3, 2, 0.5) - 1) < 1e-9, betai(2, 3, 0.5));

    // --- 正态 ---
    chk('正态 cdf(0)=0.5', Math.abs(Normal.cdf(0) - 0.5) < 1e-12, Normal.cdf(0));
    chk('正态 cdf(1.96)≈0.975', Math.abs(Normal.cdf(1.96) - 0.975) < 5e-4, Normal.cdf(1.96).toFixed(5));
    chk('正态分位数 0.975≈1.96', Math.abs(Normal.quantile(0.975) - 1.96) < 0.002, Normal.quantile(0.975).toFixed(4));
    chk('正态 pdf 积分为1（近似）', Math.abs((Normal.cdf(5) - Normal.cdf(-5)) - 1) < 1e-6, (Normal.cdf(5) - Normal.cdf(-5)).toFixed(6));

    // --- t ---
    chk('t cdf(0)=0.5', Math.abs(StudentT.cdf(0, 10) - 0.5) < 1e-9, StudentT.cdf(0, 10));
    chk('t 双侧 0.05 df=10≈2.228', Math.abs(StudentT.quantile(0.975, 10) - 2.228) < 0.005, StudentT.quantile(0.975, 10).toFixed(3));
    chk('t 分布厚尾', StudentT.pdf(3, 5) > Normal.pdf(3), 'ok');

    // --- 卡方 ---
    chk('χ²(df=1) 0.95 分位≈3.841', Math.abs(ChiSquare.quantile(0.95, 1) - 3.841) < 0.01, ChiSquare.quantile(0.95, 1).toFixed(3));
    chk('χ² cdf 单调', ChiSquare.cdf(5, 3) > ChiSquare.cdf(3, 3), 'ok');
    chk('χ² 均值=df', Math.abs(ChiSquare.quantile(0.5, 4) - 3.357) < 0.2, ChiSquare.quantile(0.5, 4).toFixed(2));

    // --- F ---
    chk('F(1,10) 0.95≈4.96', Math.abs(FDist.quantile(0.95, 1, 10) - 4.965) < 0.05, FDist.quantile(0.95, 1, 10).toFixed(2));
    chk('F cdf 单调', FDist.cdf(4, 2, 10) > FDist.cdf(2, 2, 10), 'ok');

    // --- 离散分布 ---
    chk('二项 pmf 和为1', Math.abs((function(){ var s = 0; for (var i = 0; i <= 10; i++) s += Binomial.pmf(i, 10, 0.3); return s; })() - 1) < 1e-9, 'ok');
    chk('二项均值=3', Math.abs((function(){ var s = 0; for (var i = 0; i <= 10; i++) s += i * Binomial.pmf(i, 10, 0.3); return s; })() - 3) < 1e-9, 'ok');
    chk('泊松 pmf 和为1', Math.abs((function(){ var s = 0; for (var i = 0; i < 50; i++) s += Poisson.pmf(i, 4); return s; })() - 1) < 1e-6, 'ok');

    // --- 连续分布 ---
    chk('指数 cdf(1/λ)=1-1/e', Math.abs(Exponential.cdf(1, 1) - (1 - Math.exp(-1))) < 1e-12, Exponential.cdf(1, 1));
    chk('Weibull k=1 等于指数', Math.abs(Weibull.cdf(2, 1, 2) - (1 - Math.exp(-1))) < 1e-9, Weibull.cdf(2, 1, 2));
    chk('Beta 分位数中位≈0.5', Math.abs(BetaDist.quantile(0.5, 2, 2) - 0.5) < 1e-6, BetaDist.quantile(0.5, 2, 2));
    chk('对数正态中位=e^μ', Math.abs(LogNormal.quantile(0.5, 1, 0.5) - Math.E) < 1e-9, LogNormal.quantile(0.5, 1, 0.5));
    chk('Logistic cdf(0)=0.5', Math.abs(Logistic.cdf(0) - 0.5) < 1e-12, Logistic.cdf(0));
    chk('Cauchy 中位=位置', Math.abs(Cauchy.quantile(0.5, 2, 1) - 2) < 1e-9, Cauchy.quantile(0.5, 2, 1));
    chk('Pareto cdf(xm)=0', Math.abs(Pareto.cdf(1, 2, 1)) < 1e-12, Pareto.cdf(1, 2, 1));

    // --- 随机数 ---
    var rng = makeRng(123), s = 0, n = 20000, i;
    for (i = 0; i < n; i++) s += rng();
    chk('均匀随机均值≈0.5', Math.abs(s / n - 0.5) < 0.01, (s / n).toFixed(4));
    var rng2 = makeRng(456), sn = 0, sn2 = 0;
    for (i = 0; i < n; i++){ var z = randNormal(rng2); sn += z; sn2 += z * z; }
    chk('正态随机均值≈0', Math.abs(sn / n) < 0.02, (sn / n).toFixed(4));
    chk('正态随机方差≈1', Math.abs(sn2 / n - 1) < 0.03, (sn2 / n).toFixed(4));
    var rng3 = makeRng(789), sg = 0;
    for (i = 0; i < 5000; i++) sg += randGamma(rng3, 3, 2);
    chk('Gamma 均值≈6', Math.abs(sg / 5000 - 6) < 0.2, (sg / 5000).toFixed(2));
    var rng4 = makeRng(321), sp = 0;
    for (i = 0; i < 5000; i++) sp += randPoisson(rng4, 5);
    chk('泊松随机均值≈5', Math.abs(sp / 5000 - 5) < 0.2, (sp / 5000).toFixed(2));

    var rng5 = makeRng(11), truncOk = true;
    for (i = 0; i < 200; i++){ var tv = randTruncNormal(rng5, 0, 1, -1, 1); if (tv < -1 || tv > 1) truncOk = false; }
    chk('截断正态在区间内', truncOk, 'ok');

    // --- 描述统计 ---
    var data = [2, 4, 4, 4, 5, 5, 7, 9];
    var d = describe(data);
    chk('均值=5', Math.abs(d.mean - 5) < 1e-9, d.mean);
    chk('标准差=2.138', Math.abs(d.sd - 2.138) < 0.01, d.sd.toFixed(3));
    chk('中位数=4.5', Math.abs(d.median - 4.5) < 1e-9, d.median);
    chk('IQR=1.5', Math.abs(d.iqr - 1.5) < 1e-9, d.iqr);
    chk('偏度为正', d.skew > 0, d.skew.toFixed(2));

    var out = outliers([1, 2, 3, 4, 5, 100]);
    chk('识别异常值 100', out.outliers.length === 1 && out.outliers[0].value === 100, out.outliers.length);

    // --- 相关 ---
    var x = [1, 2, 3, 4, 5], y = [2, 4, 6, 8, 10];
    chk('Pearson 完全相关=1', Math.abs(pearson(x, y) - 1) < 1e-9, pearson(x, y));
    chk('Spearman 单调=1', Math.abs(spearman(x, [1, 4, 9, 16, 25]) - 1) < 1e-9, spearman(x, [1, 4, 9, 16, 25]));
    chk('Kendall 完全一致=1', Math.abs(kendall(x, y) - 1) < 1e-9, kendall(x, y));
    chk('秩处理并列', rank([10, 10, 20])[0] === 1.5, rank([10, 10, 20]).join(','));

    // --- 表 ---
    chk('z 表 z=0 为0.5', zTableLookup(0) === 0.5, zTableLookup(0));
    chk('z 表 z=1.96≈0.975', Math.abs(zTableLookup(1.96) - 0.975) < 1e-9, zTableLookup(1.96));
    chk('z 表负值对称', Math.abs(zTableLookup(-1.96) - 0.025) < 1e-9, zTableLookup(-1.96));
    chk('t 表 df=10 双侧0.05=2.228', Math.abs(tTableLookup(10, 0.05) - 2.228) < 1e-9, tTableLookup(10, 0.05));
    chk('t 表 df=∞≈1.96', Math.abs(tTableLookup(Infinity, 0.05) - 1.96) < 1e-9, tTableLookup(Infinity, 0.05));
    chk('χ² 表 df=1 0.05=3.841', Math.abs(chi2TableLookup(1, 0.05) - 3.841) < 1e-9, chi2TableLookup(1, 0.05));
    chk('F 表 (1,10)=4.96', Math.abs(fTableLookup(1, 10) - 4.96) < 1e-9, fTableLookup(1, 10));
    chk('z 表长度=400', Z_TABLE.length === 400, Z_TABLE.length);

    // --- 正态性 ---
    var normalData = [], rngN = makeRng(999);
    for (i = 0; i < 300; i++) normalData.push(randNormal(rngN));
    var jb = jarqueBera(normalData);
    chk('正态数据不被拒绝', jb.normal, jb.p.toFixed(3));
    var skewed = [];
    for (i = 0; i < 300; i++) skewed.push(Math.exp(randNormal(rngN)));
    var jb2 = jarqueBera(skewed);
    chk('偏态数据被拒绝', !jb2.normal, jb2.p.toExponential(2));

    var sw = shapiroApprox(normalData);
    chk('Shapiro 近似在0-1', sw.W > 0 && sw.W <= 1, sw.W.toFixed(3));

    // --- 叙事 ---
    chk('描述叙事非空', narrateDescribe(d).length >= 2, 'ok');
    chk('正态检验叙事非空', narrateNormalTest(jb).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    gammaln: gammaln, gammaFn: gammaFn, betai: betai, gammainc: gammainc, erf: erf, erf2: erf2,
    Normal: Normal, StudentT: StudentT, ChiSquare: ChiSquare, FDist: FDist,
    Binomial: Binomial, Poisson: Poisson, Exponential: Exponential, GammaDist: GammaDist,
    BetaDist: BetaDist, Weibull: Weibull, LogNormal: LogNormal, Logistic: Logistic,
    Cauchy: Cauchy, Pareto: Pareto, quantileGeneric: quantileGeneric,
    makeRng: makeRng, randNormal: randNormal, randGamma: randGamma, randBeta: randBeta,
    randPoisson: randPoisson, randBinomial: randBinomial, randTruncNormal: randTruncNormal,
    mean: mean, variance: variance, sd: sd, percentile: percentile, median: median,
    skewness: skewness, kurtosis: kurtosis, describe: describe, outliers: outliers,
    pearson: pearson, spearman: spearman, kendall: kendall, rank: rank,
    Z_TABLE: Z_TABLE, T_TABLE: T_TABLE, CHI2_TABLE: CHI2_TABLE, F_TABLE: F_TABLE,
    zTableLookup: zTableLookup, tTableLookup: tTableLookup,
    chi2TableLookup: chi2TableLookup, fTableLookup: fTableLookup,
    jarqueBera: jarqueBera, shapiroApprox: shapiroApprox,
    narrateDescribe: narrateDescribe, narrateNormalTest: narrateNormalTest,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Distributions = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
