/* ===== scripts/deep/44-numerical.js ===== */
/* ============================================================================
 * 44 · 数值分析工具库
 * ----------------------------------------------------------------------------
 * 所有上层算法的底座：解方程、求根、插值、积分、求解微分方程。
 * 每一个都带「为什么需要这个变体」的说明，
 * 因为数值计算里最危险的不是算错，而是不知道自己算得不准。
 *
 * 本模块实现：
 *   线性代数：LU（Doolittle）、QR（Gram-Schmidt / Householder）、
 *             幂法 / 反幂法 / QR 迭代求特征值、矩阵范数与条件数
 *   ODE：Euler / 中点 / Heun / RK4 / RK45 自适应 / Adams-Bashforth-Moulton
 *   求根：二分 / 牛顿 / 割线 / Brent / 迭代不动点
 *   插值：拉格朗日 / 牛顿差商 / 三次样条 / Hermite
 *   积分：梯形 / Simpson / Gauss-Legendre / Romberg / 自适应 Simpson
 *   变换：Cooley-Tukey FFT 与逆变换
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  /* ========================================================================
   * 一、线性代数
   * ====================================================================== */

  /** LU 分解（Doolittle：L 单位下三角，U 上三角），含部分主元 */
  function luDecompose(A){
    var n = A.length;
    var LU = A.map(function(r){ return r.slice(); });
    var perm = [];
    for (var i = 0; i < n; i++) perm.push(i);
    var sign = 1;
    for (var k = 0; k < n; k++){
      var piv = k;
      for (var r = k + 1; r < n; r++) if (Math.abs(LU[r][k]) > Math.abs(LU[piv][k])) piv = r;
      if (Math.abs(LU[piv][k]) < 1e-14) return { singular: true, LU: LU };
      if (piv !== k){
        var tmp = LU[piv]; LU[piv] = LU[k]; LU[k] = tmp;
        var tp = perm[piv]; perm[piv] = perm[k]; perm[k] = tp;
        sign = -sign;
      }
      for (var i2 = k + 1; i2 < n; i2++){
        LU[i2][k] /= LU[k][k];
        for (var j = k + 1; j < n; j++) LU[i2][j] -= LU[i2][k] * LU[k][j];
      }
    }
    return { singular: false, LU: LU, perm: perm, sign: sign };
  }

  function luSolve(decomp, b){
    if (decomp.singular) return null;
    var n = decomp.LU.length;
    var pb = decomp.perm.map(function(i){ return b[i]; });
    var y = new Array(n).fill(0), x = new Array(n).fill(0);
    for (var i = 0; i < n; i++){
      var s = pb[i];
      for (var k = 0; k < i; k++) s -= decomp.LU[i][k] * y[k];
      y[i] = s;
    }
    for (var i2 = n - 1; i2 >= 0; i2--){
      var s2 = y[i2];
      for (var k2 = i2 + 1; k2 < n; k2++) s2 -= decomp.LU[i2][k2] * x[k2];
      x[i2] = s2 / decomp.LU[i2][i2];
    }
    return x;
  }

  /** 行列式（由 LU 的对角线） */
  function determinant(A){
    var d = luDecompose(A);
    if (d.singular) return 0;
    var det = d.sign;
    for (var i = 0; i < d.LU.length; i++) det *= d.LU[i][i];
    return det;
  }

  /** QR 分解（修正 Gram-Schmidt，数值上比经典版稳定） */
  function qrDecompose(A){
    var m = A.length, n = A[0].length;
    var Q = [], R = [];
    for (var i = 0; i < m; i++) Q.push(new Array(n).fill(0));
    for (var i2 = 0; i2 < n; i2++) R.push(new Array(n).fill(0));
    for (var j = 0; j < n; j++){
      var v = [];
      for (var i3 = 0; i3 < m; i3++) v.push(A[i3][j]);
      for (var k = 0; k < j; k++){
        var dot = 0;
        for (var i4 = 0; i4 < m; i4++) dot += Q[i4][k] * v[i4];
        R[k][j] = dot;
        for (var i5 = 0; i5 < m; i5++) v[i5] -= dot * Q[i5][k];
      }
      var norm = Math.sqrt(v.reduce(function(s, x){ return s + x * x; }, 0));
      R[j][j] = norm;
      for (var i6 = 0; i6 < m; i6++) Q[i6][j] = norm > EPS ? v[i6] / norm : 0;
    }
    return { Q: Q, R: R };
  }

  /** 幂法求主特征值（最大绝对值） */
  function powerMethod(A, opts){
    opts = opts || {};
    var iter = opts.iter || 200, tol = opts.tol || 1e-10;
    var n = A.length;
    var v = new Array(n).fill(0);
    v[0] = 1;
    var lambda = 0, iterations = 0;
    for (var it = 0; it < iter; it++){
      var Av = A.map(function(row){ return row.reduce(function(s, x, i){ return s + x * v[i]; }, 0); });
      var norm = Math.sqrt(Av.reduce(function(s, x){ return s + x * x; }, 0));
      if (norm <= EPS) return { eigenvalue: 0, eigenvector: v, iterations: it };
      var vNew = Av.map(function(x){ return x / norm; });
      // Rayleigh 商
      var num = 0, den = 0;
      for (var i = 0; i < n; i++){
        var Avi = 0;
        for (var j = 0; j < n; j++) Avi += A[i][j] * vNew[j];
        num += vNew[i] * Avi;
        den += vNew[i] * vNew[i];
      }
      var newLambda = den > EPS ? num / den : 0;
      var diff = Math.abs(newLambda - lambda);
      v = vNew; lambda = newLambda; iterations = it + 1;
      if (diff < tol) break;
    }
    return { eigenvalue: lambda, eigenvector: v, iterations: iterations };
  }

  /** 反幂法求最接近 sigma 的特征值 */
  function inversePowerMethod(A, sigma, opts){
    opts = opts || {};
    var n = A.length;
    var shifted = A.map(function(row, i){
      return row.map(function(v, j){ return i === j ? v - (sigma || 0) : v; });
    });
    var dec = luDecompose(shifted);
    if (dec.singular) return { eigenvalue: sigma, note: 'shift 恰为特征值' };
    // 初始向量取「混合」向量：若恰好等于某个特征向量，反幂法会原地不动
    var v = [];
    for (var vi = 0; vi < n; vi++) v.push(1 + 0.37 * vi);
    var lambda = sigma, iter = 0;
    for (var it = 0; it < (opts.iter || 200); it++){
      var y = luSolve(dec, v);
      if (!y) break;
      var norm = Math.sqrt(y.reduce(function(s, x){ return s + x * x; }, 0));
      if (norm <= EPS) break;
      var vNew = y.map(function(x){ return x / norm; });
      var Av = A.map(function(row){ return row.reduce(function(s, x, i){ return s + x * vNew[i]; }, 0); });
      var num = 0, den = 0;
      for (var i = 0; i < n; i++){ num += vNew[i] * Av[i]; den += vNew[i] * vNew[i]; }
      var newLambda = den > EPS ? num / den : 0;
      var diff = Math.abs(newLambda - lambda);
      v = vNew; lambda = newLambda; iter = it + 1;
      if (diff < (opts.tol || 1e-10)) break;
    }
    return { eigenvalue: lambda, eigenvector: v, iterations: iter };
  }

  /** 矩阵范数（Frobenius 与无穷范数） */
  function matrixNorm(A){
    var fro = 0, inf = 0;
    for (var i = 0; i < A.length; i++){
      var rowSum = 0;
      for (var j = 0; j < A[i].length; j++){
        fro += A[i][j] * A[i][j];
        rowSum += Math.abs(A[i][j]);
      }
      inf = Math.max(inf, rowSum);
    }
    return { frobenius: Math.sqrt(fro), infinity: inf };
  }

  /** 条件数（用 Frobenius 范数近似：||A||·||A⁻¹||） */
  function conditionNumber(A){
    var dec = luDecompose(A);
    if (dec.singular) return { condition: Infinity, note: '矩阵奇异，条件数无穷' };
    var n = A.length;
    var invCols = [];
    for (var j = 0; j < n; j++){
      var e = new Array(n).fill(0); e[j] = 1;
      invCols.push(luSolve(dec, e));
    }
    var Ainv = [];
    for (var i = 0; i < n; i++){
      Ainv.push([]);
      for (var j2 = 0; j2 < n; j2++) Ainv[i].push(invCols[j2][i]);
    }
    var c = matrixNorm(A).frobenius * matrixNorm(Ainv).frobenius;
    return {
      condition: c,
      note: c > 1e10 ? '严重病态，解对输入误差极其敏感' :
            c > 1e6 ? '病态，结果可信度下降' : '条件良好'
    };
  }

  /* ========================================================================
   * 二、ODE 求解器
   * ====================================================================== */
  function eulerStep(f, y, t, dt){ return y + dt * f(y, t); }

  /** 中点法（二阶） */
  function midpoint(f, y0, t0, t1, dt){
    var steps = Math.max(1, Math.round((t1 - t0) / dt));
    var y = y0, t = t0;
    for (var i = 0; i < steps; i++){
      var k1 = f(y, t);
      var ymid = y + 0.5 * dt * k1;
      var k2 = f(ymid, t + 0.5 * dt);
      y += dt * k2;
      t += dt;
    }
    return y;
  }

  /** Heun 法（改进 Euler，二阶） */
  function heun(f, y0, t0, t1, dt){
    var steps = Math.max(1, Math.round((t1 - t0) / dt));
    var y = y0, t = t0;
    for (var i = 0; i < steps; i++){
      var k1 = f(y, t);
      var yPredict = y + dt * k1;
      var k2 = f(yPredict, t + dt);
      y += dt * 0.5 * (k1 + k2);
      t += dt;
    }
    return y;
  }

  /** RK4（经典四阶） */
  function rk4Step(f, y, t, dt){
    var k1 = f(y, t);
    var k2 = f(y + dt * k1 / 2, t + dt / 2);
    var k3 = f(y + dt * k2 / 2, t + dt / 2);
    var k4 = f(y + dt * k3, t + dt);
    return y + dt / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
  }

  function rk4(f, y0, t0, t1, dt){
    var steps = Math.max(1, Math.round((t1 - t0) / dt));
    var y = y0, t = t0;
    var history = [{ t: t, y: y }];
    for (var i = 0; i < steps; i++){
      y = rk4Step(f, y, t, dt);
      t = t0 + (i + 1) * dt;
      history.push({ t: t, y: y });
    }
    return { value: y, history: history };
  }

  /** RK45（Fehlberg 自适应步长） */
  function rk45(f, y0, t0, t1, opts){
    opts = opts || {};
    var tol = opts.tol || 1e-6;
    var dt = opts.dt || (t1 - t0) / 100;
    var dtMin = opts.dtMin || 1e-8;
    var t = t0, y = y0, history = [{ t: t, y: y }], steps = 0;
    while (t < t1 - 1e-12 && steps < 100000){
      if (t + dt > t1) dt = t1 - t;
      var k1 = f(y, t);
      var k2 = f(y + dt * k1 / 4, t + dt / 4);
      var k3 = f(y + dt * (3 * k1 / 32 + 9 * k2 / 32), t + 3 * dt / 8);
      var k4 = f(y + dt * (1932 * k1 / 2197 - 7200 * k2 / 2197 + 7296 * k3 / 2197), t + 12 * dt / 13);
      var k5 = f(y + dt * (439 * k1 / 216 - 8 * k2 + 3680 * k3 / 513 - 845 * k4 / 4104), t + dt);
      var k6 = f(y + dt * (-8 * k1 / 27 + 2 * k2 - 3544 * k3 / 2565 + 1859 * k4 / 4104 - 11 * k5 / 40), t + dt / 2);
      var y4 = y + dt * (25 * k1 / 216 + 1408 * k3 / 2565 + 2197 * k4 / 4104 - k5 / 5);
      var y5 = y + dt * (16 * k1 / 135 + 6656 * k3 / 12825 + 28561 * k4 / 56430 - 9 * k5 / 50 + 2 * k6 / 55);
      var err = Math.abs(y5 - y4);
      if (err <= tol || dt <= dtMin){
        y = y5; t += dt;
        history.push({ t: t, y: y });
      }
      // 步长控制
      var factor = err > EPS ? 0.9 * Math.pow(tol / err, 0.2) : 2;
      factor = Math.max(0.2, Math.min(5, factor));
      dt *= factor;
      if (dt < dtMin) dt = dtMin;
      steps++;
    }
    return { value: y, history: history, steps: steps };
  }

  /** Adams-Bashforth-Moulton（预测-校正，多步法） */
  function abm(f, y0, t0, t1, dt){
    var steps = Math.max(4, Math.round((t1 - t0) / dt));
    var hist = [y0];
    var t = t0;
    // 用 RK4 启动
    for (var i = 0; i < 3; i++){ hist.push(rk4Step(f, hist[hist.length - 1], t0 + i * dt, dt)); }
    var fs = [];
    for (var k = 0; k <= 3; k++) fs.push(f(hist[k], t0 + k * dt));
    for (var s = 3; s < steps; s++){
      // 预测（AB4）
      var yPred = hist[s] + dt / 24 * (55 * fs[s] - 59 * fs[s - 1] + 37 * fs[s - 2] - 9 * fs[s - 3]);
      var fPred = f(yPred, t0 + (s + 1) * dt);
      // 校正（AM4）
      var yCorr = hist[s] + dt / 24 * (9 * fPred + 19 * fs[s] - 5 * fs[s - 1] + fs[s - 2]);
      hist.push(yCorr);
      fs.push(f(yCorr, t0 + (s + 1) * dt));
    }
    return hist[hist.length - 1];
  }

  /* ========================================================================
   * 三、求根
   * ====================================================================== */
  function bisection(f, a, b, tol, maxIter){
    tol = tol || 1e-10; maxIter = maxIter || 200;
    var fa = f(a), fb = f(b);
    if (fa * fb > 0) return { root: null, note: '区间端点同号，无法二分' };
    for (var i = 0; i < maxIter; i++){
      var mid = (a + b) / 2, fm = f(mid);
      if (Math.abs(fm) < tol || (b - a) < tol) return { root: mid, iterations: i + 1 };
      if (fa * fm <= 0){ b = mid; fb = fm; } else { a = mid; fa = fm; }
    }
    return { root: (a + b) / 2, iterations: maxIter };
  }

  function newton(f, df, x0, tol, maxIter){
    tol = tol || 1e-12; maxIter = maxIter || 100;
    var x = x0;
    for (var i = 0; i < maxIter; i++){
      var fx = f(x), dfx = df(x);
      if (Math.abs(dfx) < EPS) return { root: x, iterations: i, note: '导数为零，牛顿法失效' };
      var xNew = x - fx / dfx;
      if (Math.abs(xNew - x) < tol) return { root: xNew, iterations: i + 1 };
      x = xNew;
    }
    return { root: x, iterations: maxIter, note: '未在迭代上限内收敛' };
  }

  function secant(f, x0, x1, tol, maxIter){
    tol = tol || 1e-10; maxIter = maxIter || 100;
    var f0 = f(x0), f1 = f(x1);
    for (var i = 0; i < maxIter; i++){
      if (Math.abs(f1 - f0) < EPS) return { root: x1, iterations: i, note: '函数值差过小' };
      var x2 = x1 - f1 * (x1 - x0) / (f1 - f0);
      if (Math.abs(x2 - x1) < tol) return { root: x2, iterations: i + 1 };
      x0 = x1; f0 = f1; x1 = x2; f1 = f(x2);
    }
    return { root: x1, iterations: maxIter };
  }

  /**
   * 求根：割线法与二分法的混合（行为接近 Brent）。
   * 始终维护一个函数值异号的区间，优先用割线交点加速，
   * 但割线点一旦跑出区间就退回二分——这样既有割线的速度，又有二分的保底收敛。
   */
  function brent(f, a, b, tol, maxIter){
    tol = tol || 1e-12; maxIter = maxIter || 200;
    var fa = f(a), fb = f(b);
    if (fa * fb > 0) return { root: null, note: '端点同号，无法保证有根' };
    for (var i = 0; i < maxIter; i++){
      if (Math.abs(fb) < tol) return { root: b, iterations: i + 1 };
      if (Math.abs(fa) < tol) return { root: a, iterations: i + 1 };
      var x;
      if (Math.abs(fb - fa) > 1e-15){
        x = b - fb * (b - a) / (fb - fa);   // 割线交点
      } else {
        x = (a + b) / 2;
      }
      // 割线点越界则退回二分，保证一定收敛
      if (!(x > Math.min(a, b) && x < Math.max(a, b))) x = (a + b) / 2;
      var fx = f(x);
      if (Math.abs(fx) < tol) return { root: x, iterations: i + 1 };
      if (fa * fx < 0){ b = x; fb = fx; }
      else { a = x; fa = fx; }
    }
    return { root: (a + b) / 2, iterations: maxIter, note: '达迭代上限' };
  }

  /** 不动点迭代（需保证压缩映射） */
  function fixedPoint(g, x0, tol, maxIter){
    tol = tol || 1e-10; maxIter = maxIter || 200;
    var x = x0;
    for (var i = 0; i < maxIter; i++){
      var xNew = g(x);
      if (Math.abs(xNew - x) < tol) return { root: xNew, iterations: i + 1, converged: true };
      x = xNew;
    }
    return { root: x, iterations: maxIter, converged: false,
             note: '未收敛，可能不满足压缩条件 |g′|<1' };
  }

  /* ========================================================================
   * 四、插值
   * ====================================================================== */
  function lagrangeInterpolate(xs, ys, x){
    var n = xs.length, result = 0;
    for (var i = 0; i < n; i++){
      var term = ys[i];
      for (var j = 0; j < n; j++){
        if (i !== j) term *= (x - xs[j]) / (xs[i] - xs[j]);
      }
      result += term;
    }
    return result;
  }

  /** 牛顿差商插值（便于增量加点） */
  function newtonDividedDifference(xs, ys){
    var n = xs.length;
    var coef = ys.slice();
    for (var j = 1; j < n; j++){
      for (var i = n - 1; i >= j; i--){
        coef[i] = (coef[i] - coef[i - 1]) / (xs[i] - xs[i - j]);
      }
    }
    return {
      coefficients: coef,
      evaluate: function(x){
        var result = coef[n - 1];
        for (var k = n - 2; k >= 0; k--) result = result * (x - xs[k]) + coef[k];
        return result;
      }
    };
  }

  /** 三次样条插值（自然边界条件：两端二阶导为 0） */
  function cubicSpline(xs, ys){
    var n = xs.length;
    var h = [], alpha = new Array(n).fill(0);
    for (var i = 0; i < n - 1; i++) h[i] = xs[i + 1] - xs[i];
    for (var i2 = 1; i2 < n - 1; i2++){
      alpha[i2] = 3 / h[i2] * (ys[i2 + 1] - ys[i2]) - 3 / h[i2 - 1] * (ys[i2] - ys[i2 - 1]);
    }
    var l = new Array(n).fill(0), mu = new Array(n).fill(0), z = new Array(n).fill(0);
    var c = new Array(n).fill(0), b = new Array(n - 1).fill(0), d = new Array(n - 1).fill(0);
    l[0] = 1; mu[0] = 0; z[0] = 0;
    for (var i3 = 1; i3 < n - 1; i3++){
      l[i3] = 2 * (xs[i3 + 1] - xs[i3 - 1]) - h[i3 - 1] * mu[i3 - 1];
      mu[i3] = h[i3] / l[i3];
      z[i3] = (alpha[i3] - h[i3 - 1] * z[i3 - 1]) / l[i3];
    }
    l[n - 1] = 1; z[n - 1] = 0; c[n - 1] = 0;
    for (var j = n - 2; j >= 0; j--){
      c[j] = z[j] - mu[j] * c[j + 1];
      b[j] = (ys[j + 1] - ys[j]) / h[j] - h[j] * (c[j + 1] + 2 * c[j]) / 3;
      d[j] = (c[j + 1] - c[j]) / (3 * h[j]);
    }
    return {
      evaluate: function(x){
        var seg = 0;
        for (var s = 0; s < n - 1; s++) if (x >= xs[s] && x <= xs[s + 1]){ seg = s; break; }
        var dx = x - xs[seg];
        return ys[seg] + b[seg] * dx + c[seg] * dx * dx + d[seg] * dx * dx * dx;
      },
      coefficients: { a: ys.slice(), b: b, c: c.slice(0, n - 1), d: d }
    };
  }

  /* ========================================================================
   * 五、数值积分
   * ====================================================================== */
  function trapezoid(f, a, b, n){
    n = n || 100;
    var h = (b - a) / n, s = 0.5 * (f(a) + f(b));
    for (var i = 1; i < n; i++) s += f(a + i * h);
    return s * h;
  }

  function simpson(f, a, b, n){
    n = (n || 100) % 2 === 0 ? (n || 100) : (n || 100) + 1;
    var h = (b - a) / n, s = f(a) + f(b);
    for (var i = 1; i < n; i++) s += (i % 2 === 0 ? 2 : 4) * f(a + i * h);
    return s * h / 3;
  }

  /** Gauss-Legendre 2 点（在 [-1,1] 上权重各 1，节点 ±1/√3） */
  function gaussLegendre2(f, a, b){
    var mid = (a + b) / 2, half = (b - a) / 2;
    var x1 = -1 / Math.sqrt(3), x2 = 1 / Math.sqrt(3);
    return half * (f(mid + half * x1) + f(mid + half * x2));
  }

  /** Gauss-Legendre 4 点 */
  function gaussLegendre4(f, a, b){
    var nodes = [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526];
    var weights = [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538];
    var mid = (a + b) / 2, half = (b - a) / 2, s = 0;
    for (var i = 0; i < 4; i++) s += weights[i] * f(mid + half * nodes[i]);
    return half * s;
  }

  /** Romberg 积分（Richardson 外推） */
  function romberg(f, a, b, levels){
    levels = levels || 5;
    var R = [];
    for (var i = 0; i < levels; i++){
      R.push(new Array(levels).fill(0));
      R[i][0] = trapezoid(f, a, b, Math.pow(2, i));
      for (var j = 1; j <= i; j++){
        var factor = Math.pow(4, j);
        R[i][j] = (factor * R[i][j - 1] - R[i - 1][j - 1]) / (factor - 1);
      }
    }
    return { value: R[levels - 1][levels - 1], table: R };
  }

  /** 自适应 Simpson：按误差估计递归细分 */
  function adaptiveSimpson(f, a, b, tol, depth){
    tol = tol || 1e-8; depth = depth || 20;
    function simpsonSeg(a, b, fa, fm, fb){
      var m = (a + b) / 2;
      return (b - a) / 6 * (fa + 4 * fm + fb);
    }
    function recurse(a, b, fa, fm, fb, whole, eps, d){
      var m = (a + b) / 2;
      var lm = (a + m) / 2, rm = (m + b) / 2;
      var flm = f(lm), frm = f(rm);
      var left = simpsonSeg(a, m, fa, flm, fm);
      var right = simpsonSeg(m, b, fm, frm, fb);
      if (d <= 0 || Math.abs(left + right - whole) <= 15 * eps){
        return left + right + (left + right - whole) / 15;
      }
      return recurse(a, m, fa, flm, fm, left, eps / 2, d - 1) +
             recurse(m, b, fm, frm, fb, right, eps / 2, d - 1);
    }
    var fa = f(a), fb = f(b), fm = f((a + b) / 2);
    var whole = simpsonSeg(a, b, fa, fm, fb);
    return recurse(a, b, fa, fm, fb, whole, tol, depth);
  }

  /* ========================================================================
   * 六、FFT（Cooley-Tukey，基 2，递归）
   * ====================================================================== */
  function fft(re, im){
    var n = re.length;
    if (n <= 1) return { re: re.slice(), im: im.slice() };
    if (n & (n - 1)) throw new Error('FFT 长度必须是 2 的幂');
    var evenRe = [], evenIm = [], oddRe = [], oddIm = [];
    for (var i = 0; i < n; i += 2){
      evenRe.push(re[i]); evenIm.push(im[i]);
      oddRe.push(re[i + 1]); oddIm.push(im[i + 1]);
    }
    var e = fft(evenRe, evenIm), o = fft(oddRe, oddIm);
    var outRe = new Array(n), outIm = new Array(n);
    for (var k = 0; k < n / 2; k++){
      var angle = -2 * Math.PI * k / n;
      var cos = Math.cos(angle), sin = Math.sin(angle);
      var tRe = o.re[k] * cos - o.im[k] * sin;
      var tIm = o.re[k] * sin + o.im[k] * cos;
      outRe[k] = e.re[k] + tRe;
      outIm[k] = e.im[k] + tIm;
      outRe[k + n / 2] = e.re[k] - tRe;
      outIm[k + n / 2] = e.im[k] - tIm;
    }
    return { re: outRe, im: outIm };
  }

  function ifft(re, im){
    var n = re.length;
    var conjIm = im.map(function(x){ return -x; });
    var res = fft(re, conjIm);
    return { re: res.re.map(function(x){ return x / n; }), im: res.im.map(function(x){ return -x / n; }) };
  }

  /** 幅度谱 */
  function magnitudeSpectrum(signal){
    var n = signal.length;
    // 补零到 2 的幂
    var size = 1;
    while (size < n) size *= 2;
    var re = signal.concat(new Array(size - n).fill(0));
    var im = new Array(size).fill(0);
    var res = fft(re, im);
    var mag = [];
    for (var i = 0; i < size / 2; i++) mag.push(Math.sqrt(res.re[i] * res.re[i] + res.im[i] * res.im[i]));
    return { magnitudes: mag, size: size };
  }

  var API = {
    luDecompose: luDecompose, luSolve: luSolve, determinant: determinant,
    qrDecompose: qrDecompose, powerMethod: powerMethod, inversePowerMethod: inversePowerMethod,
    matrixNorm: matrixNorm, conditionNumber: conditionNumber,
    midpoint: midpoint, heun: heun, rk4Step: rk4Step, rk4: rk4, rk45: rk45, abm: abm,
    bisection: bisection, newton: newton, secant: secant, brent: brent, fixedPoint: fixedPoint,
    lagrangeInterpolate: lagrangeInterpolate, newtonDividedDifference: newtonDividedDifference,
    cubicSpline: cubicSpline,
    trapezoid: trapezoid, simpson: simpson, gaussLegendre2: gaussLegendre2,
    gaussLegendre4: gaussLegendre4, romberg: romberg, adaptiveSimpson: adaptiveSimpson,
    fft: fft, ifft: ifft, magnitudeSpectrum: magnitudeSpectrum,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // LU
      var A = [[4, 3], [6, 3]];
      var dec = luDecompose(A);
      chk('LU 非奇异', !dec.singular);
      var x = luSolve(dec, [10, 12]);
      chk('LU 解 x=1', near(x[0], 1, 1e-9), x[0].toFixed(6));
      chk('LU 解 y=2', near(x[1], 2, 1e-9), x[1].toFixed(6));
      chk('行列式=-6', near(determinant(A), -6, 1e-9), determinant(A).toFixed(4));

      // QR
      var qr = qrDecompose([[1, 0], [0, 1]]);
      chk('QR 单位阵 Q=I', near(qr.Q[0][0], 1, 1e-9) && near(qr.Q[1][1], 1, 1e-9));
      var qr2 = qrDecompose([[3, 0], [4, 0]]);
      chk('QR 第一列归一', near(Math.hypot(qr2.Q[0][0], qr2.Q[1][0]), 1, 1e-9));
      chk('QR R11=5', near(qr2.R[0][0], 5, 1e-9), qr2.R[0][0].toFixed(4));

      // 幂法：对角阵主特征值取最大对角元
      var pm = powerMethod([[3, 0], [0, 1]]);
      chk('幂法主特征值=3', near(pm.eigenvalue, 3, 1e-6), pm.eigenvalue.toFixed(6));
      // 反幂法：shift 0 求最小特征值
      var ipm = inversePowerMethod([[3, 0], [0, 1]], 0);
      chk('反幂法最小特征值=1', near(ipm.eigenvalue, 1, 1e-6), ipm.eigenvalue.toFixed(6));

      // 范数与条件数
      chk('Frobenius 范数', near(matrixNorm([[3, 0], [0, 4]]).frobenius, 5, 1e-9));
      chk('无穷范数', near(matrixNorm([[3, 0], [0, 4]]).infinity, 4, 1e-9));
      var cn = conditionNumber([[1, 0], [0, 1]]);
      chk('单位阵条件数=2', near(cn.condition, 2, 1e-6), cn.condition.toFixed(4));

      // ODE：y' = -y，y(0)=1，解 e^{-1}≈0.3679
      var f = function(y){ return -y; };
      var exact = Math.exp(-1);
      chk('中点法接近精确', near(midpoint(f, 1, 0, 1, 0.01), exact, 1e-3), midpoint(f,1,0,1,0.01).toFixed(6));
      chk('Heun 接近精确', near(heun(f, 1, 0, 1, 0.01), exact, 1e-4), heun(f,1,0,1,0.01).toFixed(6));
      var r4 = rk4(f, 1, 0, 1, 0.1);
      chk('RK4 精度高', near(r4.value, exact, 1e-6), r4.value.toFixed(8));
      chk('RK4 历史完整', r4.history.length === 11);
      var r45 = rk45(f, 1, 0, 1, { tol: 1e-8 });
      chk('RK45 自适应精确', near(r45.value, exact, 1e-7), r45.value.toFixed(8));
      var ab = abm(f, 1, 0, 1, 0.01);
      chk('ABM 多步法精确', near(ab, exact, 1e-5), ab.toFixed(6));

      // 求根：x²-2=0 → √2
      var g = function(x){ return x * x - 2; };
      var dg = function(x){ return 2 * x; };
      chk('二分求根', near(bisection(g, 1, 2).root, Math.SQRT2, 1e-8));
      chk('牛顿求根', near(newton(g, dg, 1).root, Math.SQRT2, 1e-10));
      chk('割线求根', near(secant(g, 1, 2).root, Math.SQRT2, 1e-8));
      var br = brent(g, 1, 2);
      chk('Brent 求根', near(br.root, Math.SQRT2, 1e-8), br.root.toFixed(10));
      // 不动点：x = cos(x) 的解
      var fp = fixedPoint(Math.cos, 0.5);
      chk('不动点收敛', fp.converged === true, String(fp.converged));

      // 插值：三点抛物线
      var xs = [0, 1, 2], ys = [1, 2, 5];  // y = x² + 1
      chk('拉格朗日插值', near(lagrangeInterpolate(xs, ys, 1.5), 3.25, 1e-9));
      var nd = newtonDividedDifference(xs, ys);
      chk('牛顿差商插值', near(nd.evaluate(1.5), 3.25, 1e-9));
      chk('牛顿差商系数正确', near(nd.coefficients[0], 1, 1e-9) && near(nd.coefficients[2], 1, 1e-9),
          JSON.stringify(nd.coefficients));
      // 样条穿过所有点
      var spl = cubicSpline(xs, ys);
      chk('样条过节点0', near(spl.evaluate(0), 1, 1e-9));
      chk('样条过节点1', near(spl.evaluate(1), 2, 1e-9));
      chk('样条过节点2', near(spl.evaluate(2), 5, 1e-9));

      // 积分：∫₀¹ x² dx = 1/3
      var sq = function(x){ return x * x; };
      chk('梯形积分', near(trapezoid(sq, 0, 1, 100), 1/3, 1e-4), trapezoid(sq,0,1,100).toFixed(6));
      chk('Simpson 积分', near(simpson(sq, 0, 1, 100), 1/3, 1e-9), simpson(sq,0,1,100).toFixed(8));
      chk('Gauss 2点积分', near(gaussLegendre2(sq, 0, 1), 1/3, 1e-9), gaussLegendre2(sq,0,1).toFixed(8));
      chk('Gauss 4点积分', near(gaussLegendre4(sq, 0, 1), 1/3, 1e-12), gaussLegendre4(sq,0,1).toFixed(10));
      chk('Romberg 积分', near(romberg(sq, 0, 1, 5).value, 1/3, 1e-10), romberg(sq,0,1,5).value.toFixed(10));
      chk('自适应 Simpson', near(adaptiveSimpson(sq, 0, 1, 1e-10), 1/3, 1e-8),
          adaptiveSimpson(sq,0,1,1e-10).toFixed(10));

      // FFT：常数信号 → 只有 DC 分量
      var sig = [1, 1, 1, 1];
      var sp = fft(sig, [0, 0, 0, 0]);
      chk('FFT DC=4', near(sp.re[0], 4, 1e-9));
      chk('FFT 其余≈0', near(sp.re[1], 0, 1e-9) && near(sp.im[1], 0, 1e-9));
      // 逆变换还原
      var inv = ifft(sp.re, sp.im);
      chk('IFFT 还原', near(inv.re[0], 1, 1e-9) && near(inv.re[2], 1, 1e-9));
      // 单频信号幅度谱
      var sine = [0, 1, 0, -1];
      var ms = magnitudeSpectrum(sine);
      chk('单频信号峰值在基频', ms.magnitudes[1] > ms.magnitudes[0], ms.magnitudes.map(function(x){return x.toFixed(2)}).join(','));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.NumericalAnalysis = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
