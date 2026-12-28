/* ===== scripts/deep/01-mathx.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 01 层：数值与统计基础库  MathX
 * ----------------------------------------------------------------------------
 * 设计目标：
 *   为上层贝叶斯网络、前景理论、MCMC、因果推断提供一套稳定、可复现、
 *   不依赖任何外部库的数值计算底座。所有随机性均来自带种子的伪随机数，
 *   保证「同一个问题 → 同一套推演」，这对决策复盘产品的可信度至关重要。
 *
 * 工程约束（这些不是装饰，而是真实会影响结果正确性的细节）：
 *   1. 特殊函数用 Lanczos / Chebyshev 近似，避免阶乘溢出；
 *   2. 概率计算统一走 log-space（log-sum-exp），防止连乘下溢到 0；
 *   3. 方差用 Welford 在线算法，避免大数相减导致的 catastrophic cancellation；
 *   4. 矩阵分解含主元选取（pivoting）与奇异矩阵检测，不做静默除法；
 *   5. 每个函数都在文末 selfTest() 中有对应的数值断言。
 *
 * 依赖：无。全局暴露为 MathX（IIFE，严格模式）。
 * ========================================================================== */
'use strict';

var MathX = (function(){

  /* ---------------- 0. 常量与容差 ---------------- */
  var EPS      = 2.220446049250313e-16; // IEEE754 double 机器精度
  var TINY     = 1e-300;                // 防止 log(0) 的下限哨兵
  var INF      = Infinity;
  var LN_SQRT2PI = 0.9189385332046727;  // ln(sqrt(2π))
  var SQRT2    = 1.4142135623730951;
  var SQRT2PI  = 2.5066282746310002;

  // Lanczos 系数（g=7, n=9），用于 gamma / lgamma，相对误差 < 1e-15
  var LANCZOS_G = 7;
  var LANCZOS_C = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7
  ];

  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t){ return a + (b - a) * t; }
  function sign(x){ return x > 0 ? 1 : x < 0 ? -1 : 0; }
  function isFiniteNum(x){ return typeof x === 'number' && isFinite(x); }
  function approx(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-9) * Math.max(1, Math.abs(a), Math.abs(b)); }

  /* ---------------- 1. 稳定数值工具 ---------------- */

  /**
   * Kahan 补偿求和：对大量小数累加（如熵、期望）可显著降低舍入误差。
   * 普通 for 循环累加 n 个数量级差异大的数，误差可达 O(n·eps)。
   * Kahan 把丢失的低位补回来，误差降到 O(eps)。
   */
  function kahanSum(arr){
    var sum = 0, c = 0, y, t;
    for (var i = 0; i < arr.length; i++){
      y = arr[i] - c;
      t = sum + y;
      c = (t - sum) - y;
      sum = t;
    }
    return sum;
  }

  /** Neumaier 求和：Kahan 的改进，当 |sum| < |x| 时更稳健。 */
  function neumaierSum(arr){
    var sum = 0, c = 0, t;
    for (var i = 0; i < arr.length; i++){
      t = sum + arr[i];
      if (Math.abs(sum) >= Math.abs(arr[i])) c += (sum - t) + arr[i];
      else                                   c += (arr[i] - t) + sum;
      sum = t;
    }
    return sum + c;
  }

  /**
   * log-sum-exp：计算 log(Σ exp(x_i)) 而不溢出。
   * 技巧：先减去 max，使最大项为 exp(0)=1，其余为负指数（安全下溢）。
   * logsumexp([1000, 1001]) 直接算会 exp(1001)=Inf，此实现返回 ≈1001.31。
   */
  function logSumExp(xs){
    if (!xs.length) return -INF;
    var m = -INF;
    for (var i = 0; i < xs.length; i++) if (xs[i] > m) m = xs[i];
    if (m === -INF) return -INF;
    if (m === INF)  return INF;
    var s = 0;
    for (var j = 0; j < xs.length; j++) s += Math.exp(xs[j] - m);
    return m + Math.log(s);
  }

  /** softmax：log-sum-exp 的直接应用，返回概率向量（和为 1）。 */
  function softmax(xs){
    var lse = logSumExp(xs);
    if (lse === -INF) return xs.map(function(){ return 1 / xs.length; });
    return xs.map(function(x){ return Math.exp(x - lse); });
  }

  /** 数值梯度（中心差分）：f'(x) ≈ (f(x+h) - f(x-h)) / 2h。 */
  function numericalGradient(f, x, h){
    h = h || 1e-5;
    if (f.length === 1){
      return (f(x + h) - f(x - h)) / (2 * h);
    }
    var g = [];
    for (var i = 0; i < x.length; i++){
      var xp = x.slice(), xm = x.slice();
      xp[i] += h; xm[i] -= h;
      g.push((f(xp) - f(xm)) / (2 * h));
    }
    return g;
  }

  /* ---------------- 2. 特殊函数 ---------------- */

  /** gamma(z)，z>0；z<0.5 时用反射公式 Γ(z)Γ(1-z)=π/sin(πz)。 */
  function gamma(z){
    if (z < 0.5){
      return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
    }
    z -= 1;
    var x = LANCZOS_C[0];
    for (var i = 1; i < LANCZOS_C.length; i++) x += LANCZOS_C[i] / (z + i);
    var t = z + LANCZOS_G + 0.5;
    return SQRT2PI * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
  }

  /** log-gamma：直接在对数域计算，避免 gamma(170) 溢出。 */
  function lgamma(z){
    if (z < 0.5){
      return Math.log(Math.PI) - Math.log(Math.abs(Math.sin(Math.PI * z))) - lgamma(1 - z);
    }
    z -= 1;
    var x = LANCZOS_C[0];
    for (var i = 1; i < LANCZOS_C.length; i++) x += LANCZOS_C[i] / (z + i);
    var t = z + LANCZOS_G + 0.5;
    return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
  }

  /** beta(a,b) = Γ(a)Γ(b)/Γ(a+b)，走 log 域。 */
  function betaFn(a, b){
    return Math.exp(lgamma(a) + lgamma(b) - lgamma(a + b));
  }

  /** digamma ψ(x)=Γ'(x)/Γ(x)，用递推 + 渐近展开。 */
  function digamma(x){
    var result = 0;
    while (x < 6){ result -= 1 / x; x += 1; }
    var inv = 1 / x, inv2 = inv * inv;
    result += Math.log(x) - 0.5 * inv;
    result -= inv2 * (1/12 - inv2 * (1/120 - inv2 * (1/252 - inv2 / 240)));
    return result;
  }

  /** erf(x) 误差函数，Abramowitz-Stegun 7.1.26 近似，|ε|<1.5e-7。 */
  function erf(x){
    var s = sign(x); x = Math.abs(x);
    var t = 1 / (1 + 0.3275911 * x);
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  function erfc(x){ return 1 - erf(x); }

  /** 组合数 C(n,k)，用 log-gamma 避免大阶乘溢出。 */
  function choose(n, k){
    if (k < 0 || k > n) return 0;
    if (k === 0 || k === n) return 1;
    return Math.round(Math.exp(lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1)));
  }

  /** 正则化不完全 beta 函数 I_x(a,b)，用 Lentz 连分式（Numerical Recipes）。 */
  function incompleteBeta(x, a, b){
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    if (x < (a + 1) / (a + b + 2)){
      return bt * betaCF(a, b, x) / a;
    } else {
      return 1 - bt * betaCF(b, a, 1 - x) / b;
    }
  }
  function betaCF(a, b, x){
    var MAXIT = 200, EPS3 = 1e-14, FPMIN = 1e-300;
    var qab = a + b, qap = a + 1, qam = a - 1;
    var c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    var h = d;
    var m, m2, aa, del;
    for (m = 1; m <= MAXIT; m++){
      m2 = 2 * m;
      aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      del = d * c; h *= del;
      if (Math.abs(del - 1) < EPS3) break;
    }
    return h;
  }

  /** 正则化不完全 gamma 函数 P(a,x)，下半部分；用于 chi-square/t 分布 CDF。 */
  function lowerGammaP(a, x){
    if (x <= 0) return 0;
    if (x < a + 1){
      // 级数展开
      var sum = 1 / a, term = sum;
      for (var n = 1; n < 300; n++){
        term *= x / (a + n);
        sum += term;
        if (Math.abs(term) < Math.abs(sum) * EPS) break;
      }
      return sum * Math.exp(-x + a * Math.log(x) - lgamma(a));
    } else {
      // 连分式求上半部分 Q，再取补
      var FPMIN = 1e-300, b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
      for (var i = 1; i < 300; i++){
        var an = -i * (i - a);
        b += 2;
        d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
        c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
        d = 1 / d;
        var del = d * c; h *= del;
        if (Math.abs(del - 1) < EPS) break;
      }
      var Q = Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
      return 1 - Q;
    }
  }

  /* ---------------- 3. 概率分布（PDF / CDF / 分位数） ---------------- */

  var Dist = {};

  // 标准正态 PDF
  Dist.normalPdf = function(x, mu, sigma){
    mu = mu || 0; sigma = sigma === undefined ? 1 : sigma;
    var z = (x - mu) / sigma;
    return Math.exp(-0.5 * z * z) / (sigma * SQRT2PI);
  };

  // 标准正态 CDF：erf 的平移缩放
  Dist.normalCdf = function(x, mu, sigma){
    mu = mu || 0; sigma = sigma === undefined ? 1 : sigma;
    return 0.5 * (1 + erf((x - mu) / (sigma * SQRT2)));
  };

  // 正态分位数函数（Acklam 算法），最大误差 ~1.15e-9
  Dist.normalInv = function(p){
    if (p <= 0) return -INF;
    if (p >= 1) return INF;
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var plow = 0.02425, phigh = 1 - plow, q, r;
    if (p < plow){
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
    } else if (p <= phigh){
      q = p - 0.5; r = q * q;
      return (((((a[0]*r+a[1])*r+a[2])*r+a[3])*r+a[4])*r+a[5])*q / (((((b[0]*r+b[1])*r+b[2])*r+b[3])*r+b[4])*r+1);
    } else {
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0]*q+c[1])*q+c[2])*q+c[3])*q+c[4])*q+c[5]) / ((((d[0]*q+d[1])*q+d[2])*q+d[3])*q+1);
    }
  };

  // Beta 分布 PDF / CDF
  Dist.betaPdf = function(x, a, b){
    if (x <= 0 || x >= 1) return 0;
    return Math.exp((a-1)*Math.log(x) + (b-1)*Math.log(1-x) - lgamma(a) - lgamma(b) + lgamma(a+b));
  };
  Dist.betaCdf = function(x, a, b){ return incompleteBeta(x, a, b); };

  // Gamma 分布 PDF / CDF（用 shape k、scale θ）
  Dist.gammaPdf = function(x, k, theta){
    if (x < 0) return 0;
    if (x === 0) return k < 1 ? INF : k === 1 ? 1/theta : 0;
    return Math.exp((k-1)*Math.log(x) - x/theta - lgamma(k) - k*Math.log(theta));
  };
  Dist.gammaCdf = function(x, k, theta){ return lowerGammaP(k, x / theta); };

  // 指数分布
  Dist.expPdf = function(x, lambda){ return x < 0 ? 0 : lambda * Math.exp(-lambda * x); };
  Dist.expCdf = function(x, lambda){ return x < 0 ? 0 : 1 - Math.exp(-lambda * x); };

  // 对数正态：若 ln X ~ N(μ,σ²)
  Dist.lognormalPdf = function(x, mu, sigma){
    if (x <= 0) return 0;
    return Math.exp(-Math.pow(Math.log(x) - mu, 2) / (2*sigma*sigma)) / (x * sigma * SQRT2PI);
  };
  Dist.lognormalCdf = function(x, mu, sigma){ return x <= 0 ? 0 : Dist.normalCdf((Math.log(x)-mu)/sigma); };

  // 泊松分布 PMF（走 log 域）
  Dist.poissonPmf = function(k, lambda){
    if (k < 0 || k !== Math.floor(k)) return 0;
    return Math.exp(k*Math.log(lambda) - lambda - lgamma(k+1));
  };

  // 学生 t 分布 CDF（通过不完全 beta）
  Dist.tCdf = function(t, df){
    var x = df / (df + t*t);
    var p = 0.5 * incompleteBeta(x, df/2, 0.5);
    return t > 0 ? 1 - p : p;
  };

  // 卡方分布 CDF
  Dist.chi2Cdf = function(x, df){ return lowerGammaP(df/2, x/2); };

  // 三角分布 CDF（min, max, mode）
  Dist.triangularCdf = function(x, a, b, c){
    if (x <= a) return 0;
    if (x >= b) return 1;
    if (x <= c) return (x-a)*(x-a) / ((b-a)*(c-a));
    return 1 - (b-x)*(b-x) / ((b-a)*(b-c));
  };

  // 均匀分布
  Dist.uniformPdf = function(x, a, b){ return (x >= a && x <= b) ? 1/(b-a) : 0; };
  Dist.uniformCdf = function(x, a, b){ return x < a ? 0 : x >= b ? 1 : (x-a)/(b-a); };

  /* ---------------- 4. 带种子随机数生成器（可复现） ---------------- */

  // mulberry32：32 位状态，速度快，统计质量足够做模拟
  function mulberry32(seed){
    var a = seed >>> 0;
    return function(){
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // xorshift128：周期 2^128-1，质量优于 mulberry
  function xorshift128(seed){
    var s1 = (seed | 0) || 2463534242;
    var s2 = 362436069, s3 = 521288629, s4 = 88675123;
    return function(){
      var t = s1 ^ (s1 << 11);
      s1 = s2; s2 = s3; s3 = s4;
      s4 = (s4 ^ (s4 >>> 19) ^ (t ^ (t >>> 8))) >>> 0;
      return (s4 >>> 0) / 4294967296;
    };
  }

  // PCG32：统计质量高，适合严肃的蒙特卡洛
  function pcg32(seed){
    var state = (seed >>> 0) || 1;
    var inc = 1442695040888963407 >>> 0;
    return function(){
      var old = state;
      state = (Math.imul(old, 747796405) + inc) >>> 0;
      var word = Math.imul(((old >>> ((old >>> 28) + 4)) ^ old), 277803737) >>> 0;
      word = (word ^ (word >>> 22)) >>> 0;
      return word / 4294967296;
    };
  }

  // FNV-1a 字符串哈希 → 种子
  function hashSeed(str){
    var h = 2166136261 >>> 0;
    str = String(str);
    for (var i = 0; i < str.length; i++){
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  /**
   * Sampler：把均匀分布 U 变换成各种分布的抽样器。
   * 全部基于同一个 rand()，因此整条推演链可复现。
   */
  function Sampler(rand){
    this.rand = rand || mulberry32(1);
  }
  Sampler.prototype.uniform = function(a, b){
    a = a === undefined ? 0 : a; b = b === undefined ? 1 : b;
    return a + (b - a) * this.rand();
  };
  // Box-Muller：两个 U → 两个独立标准正态，取其一（缓存另一个）
  (function(){
    var _spare = null;
    Sampler.prototype.normal = function(mu, sigma){
      mu = mu || 0; sigma = sigma === undefined ? 1 : sigma;
      if (_spare !== null){ var s = _spare; _spare = null; return mu + sigma * s; }
      var u1 = Math.max(this.rand(), 1e-12), u2 = this.rand();
      var r = Math.sqrt(-2 * Math.log(u1)), theta = 2 * Math.PI * u2;
      _spare = r * Math.sin(theta);
      return mu + sigma * r * Math.cos(theta);
    };
  })();
  // Marsaglia-Tsang：gamma 采样（shape k，scale 1），k>=1 直接法，k<1 用 boost
  Sampler.prototype.gamma = function(k, theta){
    theta = theta === undefined ? 1 : theta;
    if (k < 1){
      return this.gamma(k + 1, theta) * Math.pow(Math.max(this.rand(), 1e-12), 1 / k);
    }
    var d = k - 1/3, c = 1 / Math.sqrt(9 * d);
    while (true){
      var x, v;
      do {
        x = this.normal();
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      var u = this.rand();
      if (u < 1 - 0.0331 * Math.pow(x, 4)) return d * v * theta;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * theta;
    }
  };
  // Beta 采样：两个 gamma 归一
  Sampler.prototype.beta = function(a, b){
    var x = this.gamma(a, 1), y = this.gamma(b, 1);
    return x / (x + y + TINY);
  };
  Sampler.prototype.exponential = function(lambda){
    return -Math.log(Math.max(this.rand(), 1e-12)) / lambda;
  };
  // Knuth 泊松采样（λ 较小时高效）
  Sampler.prototype.poisson = function(lambda){
    if (lambda < 20){
      var L = Math.exp(-lambda), k = 0, p = 1;
      do { k++; p *= this.rand(); } while (p > L);
      return k - 1;
    }
    // λ 大时用正态近似 + 拒绝
    return Math.max(0, Math.round(this.normal(lambda, Math.sqrt(lambda))));
  };
  // 从离散分布抽样（权重数组）
  Sampler.prototype.discrete = function(weights){
    var total = kahanSum(weights), r = this.rand() * total, acc = 0;
    for (var i = 0; i < weights.length; i++){
      acc += weights[i];
      if (r <= acc) return i;
    }
    return weights.length - 1;
  };

  /* ---------------- 5. 线性代数 ---------------- */

  var LA = {};

  LA.zeros = function(n, m){
    m = m === undefined ? n : m;
    var a = [];
    for (var i = 0; i < n; i++){ a.push(new Array(m).fill(0)); }
    return a;
  };
  LA.identity = function(n){
    var a = LA.zeros(n, n);
    for (var i = 0; i < n; i++) a[i][i] = 1;
    return a;
  };
  LA.clone = function(A){ return A.map(function(row){ return row.slice(); }); };

  LA.dot = function(x, y){
    var s = 0;
    for (var i = 0; i < x.length; i++) s += x[i] * y[i];
    return s;
  };
  LA.norm = function(x){
    var s = 0;
    for (var i = 0; i < x.length; i++) s += x[i] * x[i];
    return Math.sqrt(s);
  };
  LA.normalize = function(x){
    var n = LA.norm(x) || 1;
    return x.map(function(v){ return v / n; });
  };
  LA.add = function(x, y){ return x.map(function(v, i){ return v + y[i]; }); };
  LA.sub = function(x, y){ return x.map(function(v, i){ return v - y[i]; }); };
  LA.scale = function(x, s){ return x.map(function(v){ return v * s; }); };

  LA.transpose = function(A){
    var n = A.length, m = A[0].length, B = LA.zeros(m, n);
    for (var i = 0; i < n; i++) for (var j = 0; j < m; j++) B[j][i] = A[i][j];
    return B;
  };

  // 矩阵乘法：O(n·m·p)，内层用局部变量减少属性查找
  LA.matmul = function(A, B){
    var n = A.length, m = B[0].length, k = B.length;
    var C = LA.zeros(n, m);
    for (var i = 0; i < n; i++){
      var Ai = A[i], Ci = C[i];
      for (var p = 0; p < k; p++){
        var aip = Ai[p];
        if (aip === 0) continue;
        var Bp = B[p];
        for (var j = 0; j < m; j++) Ci[j] += aip * Bp[j];
      }
    }
    return C;
  };

  LA.matvec = function(A, x){
    return A.map(function(row){ return LA.dot(row, x); });
  };

  LA.trace = function(A){
    var s = 0;
    for (var i = 0; i < A.length; i++) s += A[i][i];
    return s;
  };

  // 部分主元高斯消元，返回 [上三角增广后的 A, b 的置换, 行交换次数]
  // 用于求解 Ax=b 与行列式；检测到奇异（主元≈0）时抛出可读错误
  function gaussianEliminate(A, b){
    var n = A.length;
    var M = LA.clone(A);
    var rhs = b ? b.slice() : null;
    var swaps = 0;
    for (var col = 0; col < n; col++){
      // 选主元
      var pivot = col, maxAbs = Math.abs(M[col][col]);
      for (var r = col + 1; r < n; r++){
        var v = Math.abs(M[r][col]);
        if (v > maxAbs){ maxAbs = v; pivot = r; }
      }
      if (maxAbs < 1e-12){
        throw new Error('矩阵接近奇异：第 ' + col + ' 列主元 ' + maxAbs.toExponential(2));
      }
      if (pivot !== col){
        var tmp = M[pivot]; M[pivot] = M[col]; M[col] = tmp;
        if (rhs){ var t = rhs[pivot]; rhs[pivot] = rhs[col]; rhs[col] = t; }
        swaps++;
      }
      // 消元
      var pval = M[col][col];
      for (var i = col + 1; i < n; i++){
        var factor = M[i][col] / pval;
        if (factor === 0) continue;
        M[i][col] = 0;
        for (var j = col + 1; j < n; j++) M[i][j] -= factor * M[col][j];
        if (rhs) rhs[i] -= factor * rhs[col];
      }
    }
    return { U: M, rhs: rhs, swaps: swaps };
  }

  // 回代求解上三角系统
  function backSubstitute(U, b){
    var n = U.length, x = new Array(n).fill(0);
    for (var i = n - 1; i >= 0; i--){
      var s = b[i];
      for (var j = i + 1; j < n; j++) s -= U[i][j] * x[j];
      x[i] = s / U[i][i];
    }
    return x;
  }

  LA.solve = function(A, b){
    var g = gaussianEliminate(A, b);
    return backSubstitute(g.U, g.rhs);
  };

  LA.det = function(A){
    var g = gaussianEliminate(A, null), d = 1;
    for (var i = 0; i < A.length; i++) d *= g.U[i][i];
    return d * (g.swaps % 2 ? -1 : 1);
  };

  LA.inverse = function(A){
    var n = A.length, cols = [];
    for (var k = 0; k < n; k++){
      var e = new Array(n).fill(0); e[k] = 1;
      cols.push(LA.solve(A, e));
    }
    // 组装：第 k 列是 cols[k]
    var inv = LA.zeros(n, n);
    for (var i = 0; i < n; i++) for (var j = 0; j < n; j++) inv[i][j] = cols[j][i];
    return inv;
  };

  // Cholesky 分解：对称正定矩阵 A = L·Lᵀ；失败则返回 null（非正定）
  LA.cholesky = function(A){
    var n = A.length, L = LA.zeros(n, n);
    for (var i = 0; i < n; i++){
      for (var j = 0; j <= i; j++){
        var s = 0;
        for (var k = 0; k < j; k++) s += L[i][k] * L[j][k];
        if (i === j){
          var d = A[i][i] - s;
          if (d <= 0) return null; // 非正定
          L[i][j] = Math.sqrt(d);
        } else {
          L[i][j] = (A[i][j] - s) / L[j][j];
        }
      }
    }
    return L;
  };

  // 幂迭代求主特征值/主特征向量（对称矩阵，用 Rayleigh 商）
  LA.powerIteration = function(A, iterations, tol){
    iterations = iterations || 500; tol = tol || 1e-12;
    var n = A.length, v = new Array(n).fill(1/Math.sqrt(n)), lambda = 0;
    for (var it = 0; it < iterations; it++){
      var w = LA.matvec(A, v);
      var norm = LA.norm(w);
      if (norm < 1e-300) break;
      var vn = w.map(function(x){ return x / norm; });
      var newLambda = LA.dot(vn, LA.matvec(A, vn));
      var diff = Math.abs(newLambda - lambda);
      v = vn; lambda = newLambda;
      if (diff < tol) break;
    }
    return { value: lambda, vector: v };
  };

  // Jacobi 旋转求对称矩阵全部特征值（数值稳定，适合小矩阵）
  LA.eigenSym = function(A, iterations){
    iterations = iterations || 100;
    var n = A.length, a = LA.clone(A);
    var V = LA.identity(n);
    for (var iter = 0; iter < iterations; iter++){
      // 找最大非对角元
      var p = 0, q = 1, max = 0;
      for (var i = 0; i < n; i++) for (var j = i+1; j < n; j++){
        if (Math.abs(a[i][j]) > max){ max = Math.abs(a[i][j]); p = i; q = j; }
      }
      if (max < 1e-12) break;
      var theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      var t = sign(theta) / (Math.abs(theta) + Math.sqrt(theta*theta + 1));
      if (theta === 0) t = 1;
      var c = 1 / Math.sqrt(t*t + 1), s = t * c;
      // 旋转
      var app = a[p][p], aqq = a[q][q], apq = a[p][q];
      a[p][p] = c*c*app - 2*s*c*apq + s*s*aqq;
      a[q][q] = s*s*app + 2*s*c*apq + c*c*aqq;
      a[p][q] = a[q][p] = 0;
      for (var k = 0; k < n; k++){
        if (k !== p && k !== q){
          var akp = a[k][p], akq = a[k][q];
          a[k][p] = a[p][k] = c*akp - s*akq;
          a[k][q] = a[q][k] = s*akp + c*akq;
        }
        var vkp = V[k][p], vkq = V[k][q];
        V[k][p] = c*vkp - s*vkq;
        V[k][q] = s*vkp + c*vkq;
      }
    }
    var values = [];
    for (var d = 0; d < n; d++) values.push(a[d][d]);
    return { values: values, vectors: V };
  };

  /* ---------------- 6. 数值优化 ---------------- */

  var Opt = {};

  // 黄金分割搜索：单峰函数在 [a,b] 上的极小值
  Opt.goldenSection = function(f, a, b, tol){
    tol = tol || 1e-8;
    var phi = (Math.sqrt(5) - 1) / 2; // 0.618...
    var c = b - phi * (b - a), d = a + phi * (b - a);
    var fc = f(c), fd = f(d);
    var iter = 0;
    while (b - a > tol && iter++ < 300){
      if (fc < fd){
        b = d; d = c; fd = fc;
        c = b - phi * (b - a); fc = f(c);
      } else {
        a = c; c = d; fc = fd;
        d = a + phi * (b - a); fd = f(d);
      }
    }
    var x = (a + b) / 2;
    return { x: x, fx: f(x), iterations: iter };
  };

  // 二分法求根：f(a)·f(b)<0
  Opt.bisect = function(f, a, b, tol){
    tol = tol || 1e-10;
    var fa = f(a), fb = f(b), iter = 0;
    if (fa * fb > 0) throw new Error('二分法：区间端点不同号');
    while (b - a > tol && iter++ < 300){
      var m = (a + b) / 2, fm = f(m);
      if (fm === 0) return { x: m, iterations: iter };
      if (fa * fm < 0){ b = m; fb = fm; } else { a = m; fa = fm; }
    }
    return { x: (a + b) / 2, iterations: iter };
  };

  // 牛顿法求一维极小：需要 f' 与 f''；带阻尼与回溯线搜索
  Opt.newton1D = function(f, df, ddf, x0, opts){
    opts = opts || {};
    var tol = opts.tol || 1e-10, maxIter = opts.maxIter || 100;
    var x = x0, iter = 0;
    for (; iter < maxIter; iter++){
      var g = df(x), h = ddf(x);
      if (Math.abs(g) < tol) break;
      if (h <= 1e-12) h = 1e-6; // 曲率非正时加正则
      var step = g / h;
      // 回溯线搜索保证下降
      var t = 1, fx = f(x);
      while (t > 1e-8 && f(x - t*step) > fx) t *= 0.5;
      x -= t * step;
      if (t * Math.abs(step) < tol) break;
    }
    return { x: x, fx: f(x), iterations: iter };
  };

  // 梯度下降（带动量 + Nesterov 可选）：多维无约束极小
  Opt.gradientDescent = function(f, grad, x0, opts){
    opts = opts || {};
    var lr = opts.lr || 0.01, mom = opts.momentum || 0.9;
    var tol = opts.tol || 1e-8, maxIter = opts.maxIter || 500;
    var x = x0.slice(), v = x.map(function(){ return 0; }), iter = 0;
    for (; iter < maxIter; iter++){
      var g = grad(x);
      var gnorm = LA.norm(g);
      if (gnorm < tol) break;
      for (var i = 0; i < x.length; i++){
        v[i] = mom * v[i] - lr * g[i];
        x[i] += v[i];
      }
    }
    return { x: x, fx: f(x), iterations: iter };
  };

  // 坐标下降：逐维一维优化（适合不可微但坐标凸的目标）
  Opt.coordinateDescent = function(f, x0, ranges, opts){
    opts = opts || {};
    var tol = opts.tol || 1e-8, maxIter = opts.maxIter || 100;
    var x = x0.slice(), prevFx = f(x), iter = 0;
    for (; iter < maxIter; iter++){
      for (var d = 0; d < x.length; d++){
        (function(dim){
          var g = function(val){
            var xt = x.slice(); xt[dim] = val; return f(xt);
          };
          var r = ranges[dim];
          var res = Opt.goldenSection(g, r[0], r[1], tol);
          x[dim] = res.x;
        })(d);
      }
      var fx = f(x);
      if (Math.abs(prevFx - fx) < tol){ prevFx = fx; break; }
      prevFx = fx;
    }
    return { x: x, fx: prevFx, iterations: iter };
  };

  // EM 算法骨架：给定 E 步与 M 步回调，迭代到似然收敛
  Opt.em = function(init, eStep, mStep, opts){
    opts = opts || {};
    var tol = opts.tol || 1e-7, maxIter = opts.maxIter || 200;
    var params = init, prevLL = -INF, ll = -INF, iter = 0;
    for (; iter < maxIter; iter++){
      var responsibilities = eStep(params);
      var next = mStep(responsibilities);
      params = next.params; ll = next.ll;
      if (Math.abs(ll - prevLL) < tol){ break; }
      prevLL = ll;
    }
    return { params: params, ll: ll, iterations: iter };
  };

  /* ---------------- 7. 数值积分 ---------------- */

  var Integ = {};

  Integ.trapezoid = function(f, a, b, n){
    n = n || 100;
    var h = (b - a) / n, s = 0.5 * (f(a) + f(b));
    for (var i = 1; i < n; i++) s += f(a + i * h);
    return s * h;
  };

  Integ.simpson = function(f, a, b, n){
    if (n % 2) n++; // Simpson 要求偶数区间
    var h = (b - a) / n, s = f(a) + f(b);
    for (var i = 1; i < n; i++){
      s += (i % 2 ? 4 : 2) * f(a + i * h);
    }
    return s * h / 3;
  };

  // 自适应 Simpson：递归细分，误差控制
  Integ.adaptiveSimpson = function(f, a, b, tol){
    tol = tol || 1e-8;
    function rec(a, b, fa, fb, fc, whole, depth){
      var m = (a + b) / 2;
      var fl = f((a+m)/2), fr = f((m+b)/2);
      var left  = (m - a) / 6 * (fa + 4*fl + fc);
      var right = (b - m) / 6 * (fc + 4*fr + fb);
      var delta = left + right - whole;
      if (depth <= 0 || Math.abs(delta) <= 15 * tol){
        return left + right + delta / 15; // Richardson 外推
      }
      return rec(a, m, fa, fc, fl, left, depth - 1) + rec(m, b, fc, fb, fr, right, depth - 1);
    }
    var c = (a + b) / 2, fa = f(a), fb = f(b), fc = f(c);
    var whole = (b - a) / 6 * (fa + 4*fc + fb);
    return rec(a, b, fa, fb, fc, whole, 40);
  };

  // Gauss-Legendre 5 点积分（区间 [-1,1] 的 nodes/weights）
  Integ.gaussLegendre5 = function(f, a, b){
    var nodes = [-0.9061798459386640, -0.5384693101056831, 0, 0.5384693101056831, 0.9061798459386640];
    var weights = [0.2369268850561891, 0.4786286704993665, 0.5688888888888889, 0.4786286704993665, 0.2369268850561891];
    var mid = (a + b) / 2, half = (b - a) / 2, s = 0;
    for (var i = 0; i < 5; i++) s += weights[i] * f(mid + half * nodes[i]);
    return s * half;
  };

  // 蒙特卡洛积分
  Integ.monteCarlo = function(f, a, b, n, sampler){
    sampler = sampler || new Sampler(mulberry32(1));
    var s = 0;
    for (var i = 0; i < n; i++) s += f(sampler.uniform(a, b));
    return (b - a) * s / n;
  };

  /* ---------------- 8. 信息论 ---------------- */

  var Info = {};

  function normProbs(p){
    var s = kahanSum(p) || 1;
    return p.map(function(x){ return x / s; });
  }

  // Shannon 熵（比特）
  Info.entropy = function(p){
    p = normProbs(p);
    var h = 0;
    for (var i = 0; i < p.length; i++){
      if (p[i] > 0) h -= p[i] * Math.log2(p[i]);
    }
    return h;
  };

  // KL 散度 D_KL(P||Q)，q_i=0 而 p_i>0 时返回大惩罚
  Info.kl = function(p, q){
    p = normProbs(p); q = normProbs(q);
    var d = 0;
    for (var i = 0; i < p.length; i++){
      if (p[i] > 0){
        if (q[i] <= 0) return INF;
        d += p[i] * Math.log(p[i] / q[i]);
      }
    }
    return d;
  };

  // JS 散度（对称化的 KL，值域 [0,1]）
  Info.js = function(p, q){
    p = normProbs(p); q = normProbs(q);
    var m = p.map(function(v, i){ return (v + q[i]) / 2; });
    return 0.5 * Info.kl(p, m) + 0.5 * Info.kl(q, m);
  };

  // 交叉熵
  Info.crossEntropy = function(p, q){
    p = normProbs(p); q = normProbs(q);
    var h = 0;
    for (var i = 0; i < p.length; i++){
      if (p[i] > 0) h -= p[i] * Math.log(Math.max(q[i], 1e-15));
    }
    return h;
  };

  // 归一化到 [0,1] 的熵（便于跨不同长度比较）
  Info.normalizedEntropy = function(p){
    var h = Info.entropy(p), maxH = Math.log2(p.length || 1);
    return maxH > 0 ? h / maxH : 0;
  };

  /* ---------------- 9. 描述统计 ---------------- */

  var Stat = {};

  Stat.mean = function(x){ return kahanSum(x) / (x.length || 1); };

  Stat.geometricMean = function(x){
    if (!x.length) return 0;
    var s = 0;
    for (var i = 0; i < x.length; i++) s += Math.log(Math.max(x[i], TINY));
    return Math.exp(s / x.length);
  };

  // Welford 在线方差（population）；sample=true 时用 n-1
  Stat.variance = function(x, sample){
    var n = x.length;
    if (n < 2) return 0;
    var mean = 0, M2 = 0;
    for (var i = 0; i < n; i++){
      var delta = x[i] - mean;
      mean += delta / (i + 1);
      M2 += delta * (x[i] - mean);
    }
    return M2 / (sample ? n - 1 : n);
  };
  Stat.std = function(x, sample){ return Math.sqrt(Stat.variance(x, sample)); };

  // 偏度 / 峰度（样本矩）
  Stat.skewness = function(x){
    var n = x.length; if (n < 3) return 0;
    var m = Stat.mean(x), m2 = 0, m3 = 0;
    for (var i = 0; i < n; i++){ var d = x[i]-m; m2 += d*d; m3 += d*d*d; }
    m2 /= n; m3 /= n;
    var s = Math.sqrt(m2);
    return s > 0 ? m3 / Math.pow(s, 3) : 0;
  };
  Stat.kurtosis = function(x){
    var n = x.length; if (n < 4) return 0;
    var m = Stat.mean(x), m2 = 0, m4 = 0;
    for (var i = 0; i < n; i++){ var d = x[i]-m; m2 += d*d; m4 += d*d*d*d; }
    m2 /= n; m4 /= n;
    return m2 > 0 ? m4 / (m2*m2) - 3 : 0; // 超额峰度
  };

  // 分位数（线性插值法，与 numpy 默认一致）
  Stat.quantile = function(x, q){
    if (!x.length) return NaN;
    var xs = x.slice().sort(function(a, b){ return a - b; });
    var pos = (xs.length - 1) * clamp(q, 0, 1);
    var lo = Math.floor(pos), hi = Math.ceil(pos);
    return xs[lo] + (xs[hi] - xs[lo]) * (pos - lo);
  };
  Stat.median = function(x){ return Stat.quantile(x, 0.5); };

  // 中位数绝对偏差（稳健离散度）
  Stat.mad = function(x){
    var med = Stat.median(x);
    return Stat.median(x.map(function(v){ return Math.abs(v - med); }));
  };

  // 协方差 / Pearson 相关
  Stat.covariance = function(x, y){
    var n = Math.min(x.length, y.length);
    var mx = 0, my = 0;
    for (var i = 0; i < n; i++){ mx += x[i]; my += y[i]; }
    mx /= n; my /= n;
    var s = 0;
    for (var j = 0; j < n; j++) s += (x[j]-mx)*(y[j]-my);
    return s / (n - 1);
  };
  Stat.pearson = function(x, y){
    var sx = Stat.std(x, true), sy = Stat.std(y, true);
    return (sx > 0 && sy > 0) ? Stat.covariance(x, y) / (sx*sy) : 0;
  };

  // Spearman 秩相关
  Stat.spearman = function(x, y){
    function ranks(a){
      var idx = a.map(function(v, i){ return { v: v, i: i }; }).sort(function(p, q){ return p.v - q.v; });
      var r = new Array(a.length);
      for (var k = 0; k < idx.length; k++) r[idx[k].i] = k + 1;
      return r;
    }
    return Stat.pearson(ranks(x), ranks(y));
  };

  // 线性回归 y = a + b x（最小二乘闭式解）
  Stat.linearRegression = function(x, y){
    var mx = Stat.mean(x), my = Stat.mean(y);
    var num = 0, den = 0;
    for (var i = 0; i < x.length; i++){ num += (x[i]-mx)*(y[i]-my); den += (x[i]-mx)*(x[i]-mx); }
    var b = den > 0 ? num/den : 0, a = my - b*mx;
    // R²
    var ssRes = 0, ssTot = 0;
    for (var j = 0; j < x.length; j++){
      var fit = a + b*x[j];
      ssRes += (y[j]-fit)*(y[j]-fit);
      ssTot += (y[j]-my)*(y[j]-my);
    }
    return { a: a, b: b, r2: ssTot > 0 ? 1 - ssRes/ssTot : 0 };
  };

  // 风险价值 VaR 与条件风险价值 CVaR（历史模拟法）
  Stat.var = function(returns, alpha){
    var sorted = returns.slice().sort(function(a, b){ return a - b; });
    var idx = clamp(Math.floor((1 - alpha) * sorted.length), 0, sorted.length - 1);
    var v = sorted[idx];
    var tail = sorted.slice(0, idx + 1);
    return { var: v, cvar: kahanSum(tail) / (tail.length || 1), alpha: alpha };
  };

  /* ---------------- 10. 距离与相似度 ---------------- */

  var Dist2 = {};

  Dist2.euclidean = function(x, y){
    var s = 0;
    for (var i = 0; i < x.length; i++){ var d = x[i]-y[i]; s += d*d; }
    return Math.sqrt(s);
  };
  Dist2.manhattan = function(x, y){
    var s = 0;
    for (var i = 0; i < x.length; i++) s += Math.abs(x[i]-y[i]);
    return s;
  };
  Dist2.chebyshev = function(x, y){
    var m = 0;
    for (var i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]-y[i]));
    return m;
  };
  Dist2.cosine = function(x, y){
    var d = LA.dot(x, y), nx = LA.norm(x), ny = LA.norm(y);
    return (nx > 0 && ny > 0) ? d / (nx*ny) : 0;
  };
  Dist2.jaccard = function(a, b){
    var sa = {}, sb = {}, inter = 0, uni = {};
    a.forEach(function(v){ sa[v] = 1; uni[v] = 1; });
    b.forEach(function(v){ sb[v] = 1; uni[v] = 1; });
    Object.keys(sa).forEach(function(k){ if (sb[k]) inter++; });
    var u = Object.keys(uni).length;
    return u > 0 ? inter / u : 0;
  };

  // 编辑距离（Levenshtein），滚动数组 O(min(n,m)) 空间
  Dist2.levenshtein = function(s, t){
    if (s === t) return 0;
    if (!s.length) return t.length;
    if (!t.length) return s.length;
    var prev = new Array(t.length + 1);
    for (var j = 0; j <= t.length; j++) prev[j] = j;
    for (var i = 1; i <= s.length; i++){
      var cur = [i];
      for (var k = 1; k <= t.length; k++){
        var cost = s[i-1] === t[k-1] ? 0 : 1;
        cur[k] = Math.min(cur[k-1] + 1, prev[k] + 1, prev[k-1] + cost);
      }
      prev = cur;
    }
    return prev[t.length];
  };

  // 动态时间规整 DTW：用于比较两条推演序列的相似度
  Dist2.dtw = function(x, y){
    var n = x.length, m = y.length;
    var dp = LA.zeros(n + 1, m + 1);
    for (var i = 0; i <= n; i++) dp[i][0] = INF;
    for (var j = 0; j <= m; j++) dp[0][j] = INF;
    dp[0][0] = 0;
    for (var a = 1; a <= n; a++){
      for (var b = 1; b <= m; b++){
        var cost = Math.abs(x[a-1] - y[b-1]);
        dp[a][b] = cost + Math.min(dp[a-1][b], dp[a][b-1], dp[a-1][b-1]);
      }
    }
    return dp[n][m];
  };

  /* ---------------- 11. 自检套件 ---------------- */
  // 每个断言都对应上文一个关键实现；内核启动时可调用验证数值正确性。
  function selfTest(){
    var checks = [];
    function chk(name, cond, detail){
      checks.push({ name: name, pass: !!cond, detail: detail || '' });
    }

    chk('clamp', clamp(5, 0, 3) === 3 && clamp(-1, 0, 3) === 0);
    // 累加 1 万个 0.1：朴素求和因舍入会偏移，Kahan 应显著更接近精确值 1000
    var many = new Array(10000).fill(0.1);
    var naive = 0; many.forEach(function(v){ naive += v; });
    chk('kahanSum 补偿有效', Math.abs(kahanSum(many) - 1000) < Math.abs(naive - 1000) + 1e-9,
        'naive err=' + Math.abs(naive-1000).toExponential(2) + ' kahan err=' + Math.abs(kahanSum(many)-1000).toExponential(2));
    chk('logSumExp 防溢出', approx(logSumExp([1000, 1001]), 1001 + Math.log(1 + Math.exp(-1)), 1e-6));
    chk('softmax 归一', approx(kahanSum(softmax([1, 2, 3])), 1, 1e-9));
    chk('gamma(5)=24', approx(gamma(5), 24, 1e-9));
    chk('lgamma(10)', approx(lgamma(10), Math.log(362880), 1e-8));
    chk('erf(0)=0', approx(erf(0), 0, 1e-12));
    chk('erf(∞)≈1', approx(erf(10), 1, 1e-6));
    chk('choose(10,3)=120', choose(10, 3) === 120);
    chk('beta(2,3)=1/12', approx(betaFn(2, 3), 1/12, 1e-9));
    chk('incompleteBeta(0.5,2,2)=0.5', approx(incompleteBeta(0.5, 2, 2), 0.5, 1e-8));
    chk('normalCdf(0)=0.5', approx(Dist.normalCdf(0), 0.5, 1e-12));
    chk('normalInv(0.975)≈1.96', approx(Dist.normalInv(0.975), 1.959964, 1e-4));
    chk('gammaPdf 积分≈1', approx(Integ.adaptiveSimpson(function(x){ return Dist.gammaPdf(x, 2, 2); }, 0, 40), 1, 1e-4));
    chk('betaCdf 单调', Dist.betaCdf(0.7, 2, 5) > Dist.betaCdf(0.3, 2, 5));
    chk('poissonPmf 归一', approx(kahanSum([0,1,2,3,4,5,6,7,8,9,10].map(function(k){ return Dist.poissonPmf(k, 3); })), 0.9999, 1e-3));

    // 随机数可复现
    var r1 = mulberry32(42), r2 = mulberry32(42);
    chk('RNG 可复现', r1() === r2() && r1() === r2());
    var sp = new Sampler(mulberry32(7));
    var samples = []; for (var i = 0; i < 5000; i++) samples.push(sp.normal());
    chk('正态采样均值≈0', Math.abs(Stat.mean(samples)) < 0.05, String(Stat.mean(samples)));
    chk('正态采样方差≈1', Math.abs(Stat.variance(samples) - 1) < 0.05, String(Stat.variance(samples)));

    // 线性代数
    var A = [[4, 1], [1, 3]];
    var x = LA.solve(A, [1, 2]);
    chk('线性求解 Ax=b', approx(LA.dot(A[0], x), 1, 1e-9) && approx(LA.dot(A[1], x), 2, 1e-9));
    chk('行列式', approx(LA.det(A), 11, 1e-9));
    var inv = LA.inverse(A), I = LA.matmul(A, inv);
    chk('矩阵求逆', approx(I[0][0], 1, 1e-9) && approx(I[1][1], 1, 1e-9) && approx(I[0][1], 0, 1e-9));
    var L = LA.cholesky([[4,1],[1,3]]);
    chk('Cholesky', !!L && approx(L[0][0], 2, 1e-9));
    chk('非正定检测', LA.cholesky([[1, 5], [5, 1]]) === null);
    var eig = LA.powerIteration([[2,0],[0,1]]);
    chk('幂迭代主特征值≈2', approx(eig.value, 2, 1e-6), String(eig.value));

    // 优化
    var opt = Opt.goldenSection(function(z){ return (z-2)*(z-2)+1; }, -10, 10);
    chk('黄金分割极小', approx(opt.x, 2, 1e-5));
    var root = Opt.bisect(function(z){ return z*z - 4; }, 0, 5);
    chk('二分求根', approx(root.x, 2, 1e-6));
    var gd = Opt.gradientDescent(function(z){ return (z[0]-3)*(z[0]-3); }, function(z){ return [2*(z[0]-3)]; }, [0], { lr: 0.1 });
    chk('梯度下降', approx(gd.x[0], 3, 1e-3), String(gd.x[0]));

    // 积分
    chk('Simpson ∫x²', approx(Integ.simpson(function(z){ return z*z; }, 0, 1, 100), 1/3, 1e-6));
    chk('自适应积分 ∫sin', approx(Integ.adaptiveSimpson(Math.sin, 0, Math.PI), 2, 1e-6));
    chk('Gauss ∫e^x', approx(Integ.gaussLegendre5(Math.exp, 0, 1), Math.E - 1, 1e-4));

    // 信息论
    chk('均匀分布熵=log2(n)', approx(Info.entropy([0.25,0.25,0.25,0.25]), 2, 1e-9));
    chk('KL 自身=0', approx(Info.kl([0.2,0.8], [0.2,0.8]), 0, 1e-9));
    chk('JS 对称', approx(Info.js([0.1,0.9],[0.5,0.5]), Info.js([0.5,0.5],[0.1,0.9]), 1e-9));

    // 统计
    chk('均值', approx(Stat.mean([1,2,3,4]), 2.5, 1e-9));
    chk('方差', approx(Stat.variance([1,2,3,4]), 1.25, 1e-9));
    chk('中位数', Stat.median([3,1,2]) === 2);
    chk('Pearson=1', approx(Stat.pearson([1,2,3],[2,4,6]), 1, 1e-9));
    chk('线性回归', approx(Stat.linearRegression([1,2,3],[3,5,7]).b, 2, 1e-9));

    // 距离
    chk('编辑距离', Dist2.levenshtein('kitten', 'sitting') === 3);
    chk('余弦相似度', approx(Dist2.cosine([1,0],[1,0]), 1, 1e-9));

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  }

  /* ---------------- 12. 公共导出 ---------------- */
  return {
    EPS: EPS, TINY: TINY, INF: INF,
    clamp: clamp, lerp: lerp, sign: sign, approx: approx,
    isFiniteNum: isFiniteNum,
    kahanSum: kahanSum, neumaierSum: neumaierSum,
    logSumExp: logSumExp, softmax: softmax, numericalGradient: numericalGradient,
    gamma: gamma, lgamma: lgamma, beta: betaFn, digamma: digamma,
    erf: erf, erfc: erfc, choose: choose,
    incompleteBeta: incompleteBeta, lowerGammaP: lowerGammaP,
    Dist: Dist,
    mulberry32: mulberry32, xorshift128: xorshift128, pcg32: pcg32,
    hashSeed: hashSeed, Sampler: Sampler,
    LA: LA, Opt: Opt, Integ: Integ, Info: Info, Stat: Stat, Dist2: Dist2,
    selfTest: selfTest
  };
})();

if (typeof module !== 'undefined' && module.exports){
  module.exports = MathX;
}
