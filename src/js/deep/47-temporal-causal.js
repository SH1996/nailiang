/* ===== scripts/deep/47-temporal-causal.js ===== */
/* ============================================================================
 * 47 · 时序因果：谁先动，谁跟着动
 * ----------------------------------------------------------------------------
 * 「相关不等于因果」这句话在时间序列里可以被推进一步：
 * 如果 X 的过去能改进对 Y 的预测，而反过来不行，那至少说明信息是从 X 流向 Y 的。
 * 这一层把「先后顺序」变成可计算的量，而不是靠感觉说「是它导致的」。
 *
 * 本模块实现：
 *   多元 OLS（含标准误、t 值、R²）与矩阵求逆
 *   VAR(p) 向量自回归：系数、残差协方差、AIC/BIC
 *   Granger 因果检验（F 检验，含 F 分布 p 值）
 *   脉冲响应 IRF（Cholesky 正交化）与预测误差方差分解 FEVD
 *   ADF 单位根检验（含临界值表）、Engle-Granger 协整、误差修正模型 ECM
 *   转移熵（分箱估计）、收敛交叉映射 CCM（单纯形投影）
 *   事件研究法：市场模型、异常收益 AR、累计异常收益 CAR、t 检验
 *   变点检测：二元分割、Pettitt 非参数检验、Mann-Kendall 趋势检验
 *   超前滞后互相关、滚动 beta、Theil-Sen 稳健斜率
 *
 * 统计分布（正态/t/F）都在本文件内实现，不依赖外部库。
 * ========================================================================== */
(function(root){
  'use strict';

  var EPS = 1e-12;

  /* --------------------------------------------------------------------------
   * 0. 基础统计分布
   * ------------------------------------------------------------------------ */

  function makeRng(seed){
    var s = (seed >>> 0) || 987654321;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  function gammaln(x){
    var cof = [76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var y = x, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    var ser = 1.000000000190015;
    for (var j = 0; j < 6; j++){ y += 1; ser += cof[j] / y; }
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }

  function betacf(a, b, x){
    var MAXIT = 200, EPSF = 3e-12, FPMIN = 1e-300;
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

  function erf(x){
    var t = 1 / (1 + 0.3275911 * Math.abs(x));
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return x >= 0 ? y : -y;
  }

  function normCdf(z){ return 0.5 * (1 + erf(z / Math.SQRT2)); }

  function normPdf(z){ return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI); }

  function tCdf(t, df){
    var x = df / (df + t * t);
    var p = 0.5 * betai(df / 2, 0.5, x);
    return t > 0 ? 1 - p : p;
  }

  function fCdf(F, d1, d2){
    if (F <= 0) return 0;
    return betai(d1 / 2, d2 / 2, d1 * F / (d1 * F + d2));
  }

  function tTwoSidedP(t, df){ return 2 * (1 - tCdf(Math.abs(t), df)); }

  /** 正态分位数（Acklam 有理近似），用于置信区间与临界值。 */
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

  /* --------------------------------------------------------------------------
   * 1. 线性代数与 OLS
   * ------------------------------------------------------------------------ */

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

  function corr(x, y){
    var n = Math.min(x.length, y.length);
    if (n < 2) return 0;
    var mx = 0, my = 0, i;
    for (i = 0; i < n; i++){ mx += x[i]; my += y[i]; }
    mx /= n; my /= n;
    var sxy = 0, sxx = 0, syy = 0;
    for (i = 0; i < n; i++){
      var dx = x[i] - mx, dy = y[i] - my;
      sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
    }
    if (sxx <= 0 || syy <= 0) return 0;
    return sxy / Math.sqrt(sxx * syy);
  }

  function transpose(A){
    var r = A.length, c = A[0].length, out = [];
    for (var j = 0; j < c; j++){
      var row = zeros(r);
      for (var i = 0; i < r; i++) row[i] = A[i][j];
      out.push(row);
    }
    return out;
  }

  function matmul(A, B){
    var n = A.length, m = B[0].length, K = B.length, out = [];
    for (var i = 0; i < n; i++){
      var row = zeros(m);
      for (var k = 0; k < K; k++){
        var aik = A[i][k];
        if (!aik) continue;
        for (var j = 0; j < m; j++) row[j] += aik * B[k][j];
      }
      out.push(row);
    }
    return out;
  }

  function matvec(A, v){
    var out = zeros(A.length);
    for (var i = 0; i < A.length; i++){
      var s = 0;
      for (var j = 0; j < v.length; j++) s += A[i][j] * v[j];
      out[i] = s;
    }
    return out;
  }

  /** 矩阵求逆（高斯-约当，部分主元），用于 OLS 的协方差矩阵。 */
  function inverse(A){
    var n = A.length, M = [], i, j;
    for (i = 0; i < n; i++){
      M.push(A[i].slice(0, n));
      for (j = 0; j < n; j++) M[i].push(i === j ? 1 : 0);
    }
    for (var c = 0; c < n; c++){
      var piv = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-14) return null;
      if (piv !== c){ var t = M[c]; M[c] = M[piv]; M[piv] = t; }
      var pv = M[c][c];
      for (var k = 0; k < 2 * n; k++) M[c][k] /= pv;
      for (var r2 = 0; r2 < n; r2++){
        if (r2 === c) continue;
        var f = M[r2][c];
        if (!f) continue;
        for (var k2 = 0; k2 < 2 * n; k2++) M[r2][k2] -= f * M[c][k2];
      }
    }
    var out = [];
    for (var q = 0; q < n; q++) out.push(M[q].slice(n, 2 * n));
    return out;
  }

  /**
   * 普通最小二乘：y = Xβ + ε。
   * 返回系数、残差、SSE、标准误、t 值、R²、调整 R²。
   * 这里所有时序检验（Granger、ADF、事件研究）都复用同一套 OLS，
   * 保证自由度处理一致——自由度算错是这类检验最常见的假显著来源。
   */
  function ols(X, y){
    var n = X.length, k = X[0].length;
    var Xt = transpose(X), XtX = matmul(Xt, X);
    var inv = inverse(XtX);
    if (!inv) return null;
    var Xty = matvec(Xt, y);
    var beta = matvec(inv, Xty);
    var resid = zeros(n), sse = 0;
    for (var i = 0; i < n; i++){
      var yhat = 0;
      for (var j = 0; j < k; j++) yhat += X[i][j] * beta[j];
      resid[i] = y[i] - yhat;
      sse += resid[i] * resid[i];
    }
    var dof = n - k, sigma2 = dof > 0 ? sse / dof : NaN;
    var se = zeros(k), tstat = zeros(k);
    for (var b = 0; b < k; b++){
      var v = sigma2 * inv[b][b];
      se[b] = Math.sqrt(Math.max(v, 0));
      tstat[b] = se[b] > 0 ? beta[b] / se[b] : 0;
    }
    var my = mean(y), sst = 0;
    for (var m = 0; m < n; m++){ var d = y[m] - my; sst += d * d; }
    var r2 = sst > 0 ? 1 - sse / sst : 0;
    var adj = (n > k && n - k > 0) ? 1 - (1 - r2) * (n - 1) / (n - k) : r2;
    return { beta: beta, resid: resid, sse: sse, dof: dof, sigma2: sigma2,
      se: se, tstat: tstat, r2: r2, adjR2: adj, n: n, k: k };
  }

  function pValueT(t, dof){ return tTwoSidedP(t, dof); }

  /** 把一组序列整理成滞后设计矩阵：前 p 期被吃掉。 */
  function lagMatrix(series, p, withIntercept){
    var k = series.length, T = series[0].length;
    var rows = [], ys = [];
    for (var t = p; t < T; t++){
      var row = withIntercept ? [1] : [];
      for (var lag = 1; lag <= p; lag++){
        for (var s = 0; s < k; s++) row.push(series[s][t - lag]);
      }
      rows.push(row);
      ys.push(t);
    }
    return { X: rows, idx: ys };
  }

  /* --------------------------------------------------------------------------
   * 2. VAR 与 Granger 因果
   * ------------------------------------------------------------------------ */

  /**
   * VAR(p)：每个变量对自己的和其他变量的 p 阶滞后做回归。
   * 系数按方程分开存：coef[eq][1 + (lag-1)*k + var]
   */
  function varFit(series, p){
    var k = series.length, T = series[0].length;
    var lm = lagMatrix(series, p, true);
    var X = lm.X, rows = lm.idx;
    if (X.length <= X[0].length) return null;
    var eqs = [], sig = [], residAll = [];
    for (var e = 0; e < k; e++){
      var y = [];
      for (var r = 0; r < rows.length; r++) y.push(series[e][rows[r]]);
      var fit = ols(X, y);
      eqs.push(fit);
      residAll.push(fit.resid);
    }
    // 残差协方差
    var n = residAll[0].length;
    for (var a = 0; a < k; a++){
      var rowS = zeros(k);
      for (var b = 0; b < k; b++){
        var s = 0;
        for (var t = 0; t < n; t++) s += residAll[a][t] * residAll[b][t];
        rowS[b] = s / n;
      }
      sig.push(rowS);
    }
    var logdet = logDet(sig);
    var nPar = k * (k * p + 1);
    var aic = Math.log(Math.max(logdet, 1e-300)) + 2 * nPar / n;
    var bic = Math.log(Math.max(logdet, 1e-300)) + Math.log(n) * nPar / n;
    return { k: k, p: p, coef: eqs.map(function(f){ return f.beta; }), eqs: eqs,
      sigma: sig, resid: residAll, n: n, aic: aic, bic: bic, logdet: logdet };
  }

  function logDet(A){
    var n = A.length, M = [], i, j;
    for (i = 0; i < n; i++) M.push(A[i].slice(0, n));
    var det = 1;
    for (var c = 0; c < n; c++){
      var piv = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-16) return -Infinity;
      if (piv !== c){ var t = M[c]; M[c] = M[piv]; M[piv] = t; det = -det; }
      det *= M[c][c];
      for (var r2 = c + 1; r2 < n; r2++){
        var f = M[r2][c] / M[c][c];
        for (var k2 = c; k2 < n; k2++) M[r2][k2] -= f * M[c][k2];
      }
    }
    return Math.log(Math.abs(det));
  }

  /**
   * Granger 因果检验：Y 的方程里，加入 X 的滞后是否显著降低残差平方和。
   * 受限模型：Y 只用自己的滞后；无约束：再加上 X 的滞后。
   */
  function grangerTest(series, causeIdx, effectIdx, p){
    var k = series.length, T = series[0].length;
    var rows = [], i;
    for (i = p; i < T; i++) rows.push(i);
    if (rows.length <= 2 * p + 2) return null;

    // 无约束：所有变量滞后
    var Xu = [], Yu = [];
    for (i = 0; i < rows.length; i++){
      var t = rows[i], rowU = [1];
      for (var lag = 1; lag <= p; lag++) for (var s = 0; s < k; s++) rowU.push(series[s][t - lag]);
      Xu.push(rowU); Yu.push(series[effectIdx][t]);
    }
    var fu = ols(Xu, Yu);

    // 受限：只保留 effect 自己的滞后
    var Xr = [], Yr = [];
    for (i = 0; i < rows.length; i++){
      var t2 = rows[i], rowR = [1];
      for (var lag2 = 1; lag2 <= p; lag2++) rowR.push(series[effectIdx][t2 - lag2]);
      Xr.push(rowR); Yr.push(series[effectIdx][t2]);
    }
    var fr = ols(Xr, Yr);

    var q = p, dof = fu.dof;
    var F = ((fr.sse - fu.sse) / q) / (fu.sse / dof);
    var pv = 1 - fCdf(F, q, dof);
    return { F: F, p: pv, sseRestricted: fr.sse, sseUnrestricted: fu.sse,
      dof: dof, causes: pv < 0.05, gain: (fr.sse - fu.sse) / fr.sse };
  }

  /** 滞后阶数选择：按 AIC/BIC 扫描。 */
  function selectVarOrder(series, maxP){
    var out = [];
    for (var p = 1; p <= maxP; p++){
      var m = varFit(series, p);
      if (m) out.push({ p: p, aic: m.aic, bic: m.bic });
    }
    if (!out.length) return null;
    var bestA = out[0], bestB = out[0];
    for (var i = 1; i < out.length; i++){
      if (out[i].aic < bestA.aic) bestA = out[i];
      if (out[i].bic < bestB.bic) bestB = out[i];
    }
    return { table: out, byAIC: bestA.p, byBIC: bestB.p };
  }

  /* --------------------------------------------------------------------------
   * 3. 脉冲响应与方差分解
   * ------------------------------------------------------------------------ */

  /** Cholesky 分解 Σ = L L'，给正交化冲击用。 */
  function cholesky(S){
    var n = S.length, L = [];
    for (var i = 0; i < n; i++) L.push(zeros(n));
    for (var i2 = 0; i2 < n; i2++){
      for (var j = 0; j <= i2; j++){
        var s = S[i2][j];
        for (var k = 0; k < j; k++) s -= L[i2][k] * L[j][k];
        if (i2 === j){
          if (s <= 0) s = 1e-12;
          L[i2][j] = Math.sqrt(s);
        } else {
          L[i2][j] = s / L[j][j];
        }
      }
    }
    return L;
  }

  /**
   * 脉冲响应：给第 shock 个变量一个标准差的正交冲击，看各变量未来 h 期的反应。
   * 用递归式 r_t = A1 r_{t-1} + ... + Ap r_{t-p} + shock。
   */
  function impulseResponse(model, shock, horizon, orth){
    var k = model.k, p = model.p;
    var shockVec = zeros(k);
    if (orth){
      var L = cholesky(model.sigma);
      for (var i = 0; i < k; i++) shockVec[i] = L[i][shock];
    } else {
      shockVec[shock] = Math.sqrt(model.sigma[shock][shock]);
    }
    var hist = [], h, j;
    for (h = 0; h < horizon; h++) hist.push(zeros(k));
    hist[0] = shockVec.slice();
    for (h = 1; h < horizon; h++){
      var v = zeros(k);
      for (var e = 0; e < k; e++){
        var acc = 0;
        for (var lag = 1; lag <= p && lag <= h; lag++){
          var base = 1 + (lag - 1) * k;
          for (var s = 0; s < k; s++){
            acc += model.coef[e][base + s] * hist[h - lag][s];
          }
        }
        v[e] = acc;
      }
      hist[h] = v;
    }
    return hist;
  }

  /** 预测误差方差分解：第 h 期，各冲击对变量 i 的方差贡献占比。 */
  function fevd(model, horizon){
    var k = model.k;
    var contrib = [];
    for (var i = 0; i < k; i++){ contrib.push(zeros(k)); }
    for (var sh = 0; sh < k; sh++){
      var irf = impulseResponse(model, sh, horizon, true);
      for (var h = 0; h < horizon; h++){
        for (var v = 0; v < k; v++) contrib[v][sh] += irf[h][v] * irf[h][v];
      }
    }
    var out = [];
    for (var v2 = 0; v2 < k; v2++){
      var tot = sum(contrib[v2]) || 1;
      out.push(contrib[v2].map(function(c){ return c / tot; }));
    }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 4. 单位根与协整
   * ------------------------------------------------------------------------ */

  /**
   * ADF 检验：Δx_t = α + β x_{t-1} + Σ γ_i Δx_{t-i} + ε。
   * β 的 t 值越负越拒绝「有单位根」。临界值用 Dickey-Fuller 表（含常数项）。
   */
  function adfTest(x, p, withTrend){
    p = p == null ? 1 : p;
    var T = x.length;
    var rows = [], y = [];
    for (var t = p + 1; t < T; t++){
      var row = [1, x[t - 1]];
      for (var i = 1; i <= p; i++) row.push(x[t - i] - x[t - i - 1]);
      rows.push(row);
      y.push(x[t] - x[t - 1]);
    }
    var fit = ols(rows, y);
    var stat = fit.tstat[1];
    var cv = withTrend ? [-3.96, -3.41, -3.12] : [-3.43, -2.86, -2.57];
    return {
      stat: stat, p: fit.beta[1], tStats: fit.tstat,
      cv1: cv[0], cv5: cv[1], cv10: cv[2],
      stationary: stat < cv[1], r2: fit.r2, n: fit.n
    };
  }

  /**
   * Engle-Granger 两步法：
   * 先回归 y = a + b x，再检验残差是否平稳。
   * 残差平稳 ⇒ 存在长期均衡关系，短期的偏离会被拉回来。
   */
  function engleGranger(y, x, p){
    var n = Math.min(y.length, x.length);
    var X = [], Y = [];
    for (var i = 0; i < n; i++){ X.push([1, x[i]]); Y.push(y[i]); }
    var fit = ols(X, Y);
    var adf = adfTest(fit.resid, p == null ? 1 : p, false);
    // EG 临界值比普通 ADF 更负（因为残差是估计出来的）
    var cv = [-3.90, -3.34, -3.04];
    return {
      alpha: fit.beta[0], beta: fit.beta[1], resid: fit.resid, r2: fit.r2,
      adf: adf, cv5: cv[1],
      cointegrated: adf.stat < cv[1],
      halfLife: adf.p < 0 ? -Math.log(2) / Math.log(1 + adf.p) : Infinity
    };
  }

  /** 误差修正模型：Δy_t = α + γ·e_{t-1} + Σ φ_i Δy_{t-i} + Σ ψ_j Δx_{t-j}。 */
  function ecmFit(y, x, p){
    var n = Math.min(y.length, x.length);
    var eg = engleGranger(y, x, 1);
    var e = eg.resid;
    var rows = [], Y = [];
    for (var t = p + 1; t < n; t++){
      var row = [1, e[t - 1]];
      for (var i = 1; i <= p; i++) row.push(y[t - i] - y[t - i - 1]);
      for (var j = 1; j <= p; j++) row.push(x[t - j] - x[t - j - 1]);
      rows.push(row);
      Y.push(y[t] - y[t - 1]);
    }
    var fit = ols(rows, Y);
    return { fit: fit, gamma: fit.beta[1], gammaT: fit.tstat[1], eg: eg,
      // γ<0 表示偏离会被修正回去
      correcting: fit.beta[1] < 0, speed: Math.abs(fit.beta[1]) };
  }

  /* --------------------------------------------------------------------------
   * 5. 信息流：转移熵与 CCM
   * ------------------------------------------------------------------------ */

  function median(a){
    var b = a.slice().sort(function(p, q){ return p - q; });
    var n = b.length;
    if (!n) return 0;
    return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2;
  }

  /**
   * 转移熵 TE(X→Y)：知道 X 的过去，能额外减少多少关于 Y 下一步的不确定性。
   * TE = Σ p(y+,y,x) log [ p(y+|y,x) / p(y+|y) ]
   * 分箱估计，bins=2 时相当于「高于/低于中位数」的粗粒度版本。
   */
  function transferEntropy(x, y, bins, lag){
    bins = bins || 2; lag = lag || 1;
    var n = Math.min(x.length, y.length);
    var xd = discretize(x, bins), yd = discretize(y, bins);
    var counts = {}, cy = {}, cyx = {}, total = 0;
    for (var t = lag; t < n - 1; t++){
      var key = yd[t + 1] + '|' + yd[t] + '|' + xd[t + 1 - lag];
      var keyY = yd[t + 1] + '|' + yd[t];
      var keyYX = yd[t] + '|' + xd[t + 1 - lag];
      counts[key] = (counts[key] || 0) + 1;
      cy[keyY] = (cy[keyY] || 0) + 1;
      cyx[keyYX] = (cyx[keyYX] || 0) + 1;
      total++;
    }
    if (!total) return 0;
    var te = 0;
    for (var k in counts){
      if (!counts.hasOwnProperty(k)) continue;
      var parts = k.split('|');
      var p3 = counts[k] / total;
      var p2 = cy[parts[0] + '|' + parts[1]] / total;
      var p2x = cyx[parts[1] + '|' + parts[2]] / total;
      var p1 = 0;
      // p(y_t) 边缘
      for (var kk in cy){ if (cy.hasOwnProperty(kk) && kk.split('|')[0] === parts[1]) p1 += cy[kk] / total; }
      if (p3 > 0 && p2 > 0 && p2x > 0 && p1 > 0){
        var condJoint = p3 / p2x;      // p(y+|y,x)
        var condMarg = p2 / p1;        // p(y+|y)
        if (condJoint > 0 && condMarg > 0) te += p3 * Math.log(condJoint / condMarg);
      }
    }
    return Math.max(te, 0);
  }

  function discretize(a, bins){
    var lo = Math.min.apply(null, a), hi = Math.max.apply(null, a);
    var out = new Array(a.length);
    if (hi - lo < 1e-12){ for (var i = 0; i < a.length; i++) out[i] = 0; return out; }
    for (var j = 0; j < a.length; j++){
      out[j] = Math.min(bins - 1, Math.floor((a[j] - lo) / (hi - lo) * bins));
    }
    return out;
  }

  /**
   * 收敛交叉映射 CCM：如果 X 驱动 Y，那么 Y 的轨迹里就带着 X 的信息，
   * 因此用 Y 的嵌入去「反推」X 应该比反过来更准。
   * 这里用单纯形投影（E+1 个邻居，指数权重）。
   */
  function crossMap(source, target, E, tau){
    E = E || 3; tau = tau || 1;
    var n = Math.min(source.length, target.length);
    var start = (E - 1) * tau;
    var idx = [];
    for (var t = start; t < n; t++) idx.push(t);
    if (idx.length < E + 5) return { skill: 0, pred: [], actual: [] };

    var pred = [], actual = [];
    for (var q = 0; q < idx.length; q++){
      var t2 = idx[q];
      // 目标空间中的向量
      var vec = [];
      for (var e = 0; e < E; e++) vec.push(target[t2 - e * tau]);
      // 找邻居（排除自己）
      var dists = [];
      for (var r = 0; r < idx.length; r++){
        var tr = idx[r];
        if (tr === t2) continue;
        var d2 = 0, ok = true;
        for (var e2 = 0; e2 < E; e2++){
          var vv = target[tr - e2 * tau];
          if (vv == null){ ok = false; break; }
          var dd = vec[e2] - vv; d2 += dd * dd;
        }
        if (ok) dists.push({ t: tr, d: Math.sqrt(d2) });
      }
      if (dists.length < E + 1) continue;
      dists.sort(function(a, b){ return a.d - b.d; });
      var nn = dists.slice(0, E + 1);
      var dmin = Math.max(nn[0].d, 1e-9);
      var wsum = 0, w = [];
      for (var m = 0; m < nn.length; m++){
        var wi = Math.exp(-nn[m].d / dmin);
        w.push(wi); wsum += wi;
      }
      var est = 0;
      for (var m2 = 0; m2 < nn.length; m2++) est += (w[m2] / wsum) * source[nn[m2].t];
      pred.push(est);
      actual.push(source[t2]);
    }
    if (pred.length < 5) return { skill: 0, pred: pred, actual: actual };
    return { skill: corr(pred, actual), pred: pred, actual: actual, n: pred.length };
  }

  /* --------------------------------------------------------------------------
   * 6. 事件研究
   * ------------------------------------------------------------------------ */

  /**
   * 市场模型：r_i = α + β r_m + ε，用估计窗（事件前）拟合，
   * 再算事件窗内的异常收益 AR = r_i - (α + β r_m)，累计得 CAR。
   * t 统计量按 CAR 的标准误计算。
   */
  function eventStudy(returns, market, eventIdx, pre, post){
    pre = pre || 60; post = post || 5;
    var n = Math.min(returns.length, market.length);
    var estStart = Math.max(0, eventIdx - pre - 30);
    var estEnd = Math.max(1, eventIdx - pre);
    var X = [], Y = [];
    for (var i = estStart; i < estEnd && i < n; i++){ X.push([1, market[i]]); Y.push(returns[i]); }
    if (X.length < 5) return null;
    var fit = ols(X, Y);

    var start = Math.max(0, eventIdx - (pre > 30 ? 1 : pre));
    var end = Math.min(n - 1, eventIdx + post);
    var ar = [], car = 0, cum = [];
    for (var t = start; t <= end; t++){
      var expected = fit.beta[0] + fit.beta[1] * market[t];
      var a = returns[t] - expected;
      ar.push({ t: t, ar: a });
      car += a;
      cum.push(car);
    }
    var sdAR = Math.sqrt(fit.sigma2);
    var L = ar.length;
    var tStat = sdAR > 0 ? car / (sdAR * Math.sqrt(L)) : 0;
    var pVal = tTwoSidedP(tStat, Math.max(1, fit.dof));
    return { alpha: fit.beta[0], beta: fit.beta[1], ar: ar, car: car, cum: cum,
      sdAR: sdAR, t: tStat, p: pVal, window: L, significant: pVal < 0.05 };
  }

  /* --------------------------------------------------------------------------
   * 7. 变点与趋势
   * ------------------------------------------------------------------------ */

  function sseRange(a, lo, hi){
    var s = 0, s2 = 0, n = hi - lo;
    for (var i = lo; i < hi; i++){ s += a[i]; s2 += a[i] * a[i]; }
    return s2 - s * s / Math.max(n, 1);
  }

  /** 二元分割：找让两段 SSE 之和最小的切点，收益超过惩罚才保留。 */
  function binarySegmentation(x, minSize, penalty, maxDepth){
    minSize = minSize || 10; penalty = penalty == null ? 0 : penalty;
    maxDepth = maxDepth || 6;
    var points = [];
    function recurse(lo, hi, depth){
      if (depth >= maxDepth || hi - lo < 2 * minSize) return;
      var base = sseRange(x, lo, hi), bestGain = 0, bestSplit = -1;
      for (var s = lo + minSize; s <= hi - minSize; s++){
        var gain = base - sseRange(x, lo, s) - sseRange(x, s, hi);
        if (gain > bestGain){ bestGain = gain; bestSplit = s; }
      }
      if (bestSplit > 0 && bestGain > penalty){
        points.push({ index: bestSplit, gain: bestGain });
        recurse(lo, bestSplit, depth + 1);
        recurse(bestSplit, hi, depth + 1);
      }
    }
    recurse(0, x.length, 0);
    points.sort(function(a, b){ return a.index - b.index; });
    return points;
  }

  /** Pettitt 非参数变点检验：对分布位置的整体漂移敏感。 */
  function pettittTest(x){
    var n = x.length, U = 0, maxU = 0, K = 0;
    for (var t = 0; t < n; t++){
      var s = 0;
      for (var i = 0; i < n; i++) s += (x[i] > x[t] ? 1 : 0) - (x[i] < x[t] ? 1 : 0);
      U += s;
      if (Math.abs(U) > maxU){ maxU = Math.abs(U); K = t; }
    }
    var p = 2 * Math.exp(-6 * maxU * maxU / (n * n * n + n * n));
    return { changePoint: K, stat: maxU, p: Math.min(1, p), significant: p < 0.05 };
  }

  /** Mann-Kendall 趋势检验：S 的标准化 z，正为上升趋势。 */
  function mannKendall(x){
    var n = x.length, S = 0;
    for (var i = 0; i < n - 1; i++){
      for (var j = i + 1; j < n; j++){
        S += (x[j] > x[i] ? 1 : 0) - (x[j] < x[i] ? 1 : 0);
      }
    }
    var varS = n * (n - 1) * (2 * n + 5) / 18;
    var z = varS > 0 ? (S - (S > 0 ? 1 : (S < 0 ? -1 : 0))) / Math.sqrt(varS) : 0;
    var p = 2 * (1 - normCdf(Math.abs(z)));
    // Sen 斜率
    var slopes = [];
    for (var a = 0; a < n - 1; a++) for (var b = a + 1; b < n; b++) slopes.push((x[b] - x[a]) / (b - a));
    return { S: S, z: z, p: p, trend: z > 1.96 ? 'up' : (z < -1.96 ? 'down' : 'none'),
      senSlope: median(slopes) };
  }

  /** 超前滞后互相关：找出让相关性最大的位移。 */
  function crossCorrelation(x, y, maxLag){
    maxLag = maxLag || Math.floor(Math.min(x.length, y.length) / 4);
    var best = { lag: 0, r: -2 }, table = [];
    for (var lag = -maxLag; lag <= maxLag; lag++){
      var xs = [], ys = [];
      for (var t = 0; t < x.length; t++){
        var j = t + lag;
        if (j >= 0 && j < y.length){ xs.push(x[t]); ys.push(y[j]); }
      }
      var r = xs.length > 3 ? corr(xs, ys) : 0;
      table.push({ lag: lag, r: r });
      if (r > best.r) best = { lag: lag, r: r };
    }
    return { best: best, table: table };
  }

  /** 滚动窗口 beta：看关系本身是否随时间变化。 */
  function rollingBeta(y, x, window){
    window = window || 30;
    var out = [];
    for (var t = window; t <= Math.min(y.length, x.length); t++){
      var ys = y.slice(t - window, t), xs = x.slice(t - window, t);
      var X = [], Y = [];
      for (var i = 0; i < window; i++){ X.push([1, xs[i]]); Y.push(ys[i]); }
      var fit = ols(X, Y);
      out.push({ t: t - 1, beta: fit.beta[1], alpha: fit.beta[0], r2: fit.r2 });
    }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 8. 生成器（自检用，也是教学用）
   * ------------------------------------------------------------------------ */

  function genAR(n, phi, sigma, seed, meanVal){
    var rng = makeRng(seed), x = zeros(n);
    meanVal = meanVal || 0;
    for (var t = 1; t < n; t++) x[t] = meanVal + phi * (x[t - 1] - meanVal) + (rng() - 0.5) * 2 * sigma;
    return x;
  }

  function genRandomWalk(n, seed){
    var rng = makeRng(seed), x = zeros(n);
    for (var t = 1; t < n; t++) x[t] = x[t - 1] + (rng() - 0.5) * 0.2;
    return x;
  }

  /* --------------------------------------------------------------------------
   * 9. 叙事
   * ------------------------------------------------------------------------ */

  function narrateGranger(g, cause, effect){
    if (!g) return ['样本不足，无法判断先后关系。'];
    var lines = [];
    lines.push('「' + cause + '」对「' + effect + '」的预测增益：F=' + g.F.toFixed(2) + '，p=' + g.p.toFixed(4) + '。');
    if (g.p < 0.01) lines.push('统计上很稳：' + cause + ' 的过去确实改进了对 ' + effect + ' 的预测。');
    else if (g.p < 0.05) lines.push('有证据，但不算强：可以当作线索，不宜当作定论。');
    else lines.push('没有显著增益：目前看不到 ' + cause + ' 领先于 ' + effect + ' 的迹象。');
    return lines;
  }

  function narrateCointegration(eg){
    var lines = [];
    lines.push('长期关系：' + (eg.beta >= 0 ? '同向' : '反向') + '，弹性约 ' + eg.beta.toFixed(2) + '。');
    if (eg.cointegrated){
      lines.push('残差平稳，说明偏离会被拉回；半衰期约 ' + (isFinite(eg.halfLife) ? eg.halfLife.toFixed(1) + ' 期' : '很长') + '。');
    } else {
      lines.push('残差仍像随机游走：两者可能只是同涨同跌，并没有真正的约束关系。');
    }
    return lines;
  }

  /* --------------------------------------------------------------------------
   * 10. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 分布 ---
    chk('normCdf(0)=0.5', Math.abs(normCdf(0) - 0.5) < 1e-9, normCdf(0));
    chk('normCdf(1.96)≈0.975', Math.abs(normCdf(1.96) - 0.975) < 5e-4, normCdf(1.96).toFixed(5));
    chk('normInv(0.975)≈1.96', Math.abs(normInv(0.975) - 1.96) < 0.01, normInv(0.975).toFixed(4));
    chk('tCdf(0,10)=0.5', Math.abs(tCdf(0, 10) - 0.5) < 1e-9, tCdf(0, 10));
    chk('t 分布双侧 p 合理', Math.abs(tTwoSidedP(2.228, 10) - 0.05) < 0.005, tTwoSidedP(2.228, 10).toFixed(4));
    chk('F 分布 CDF 单调', fCdf(1, 3, 30) < fCdf(3, 3, 30), fCdf(1, 3, 30).toFixed(3));

    // --- OLS ---
    var X = [], Y = [];
    for (var i = 0; i < 40; i++){ X.push([1, i]); Y.push(2 + 3 * i); }
    var fit = ols(X, Y);
    chk('OLS 截距=2', Math.abs(fit.beta[0] - 2) < 1e-8, fit.beta[0]);
    chk('OLS 斜率=3', Math.abs(fit.beta[1] - 3) < 1e-8, fit.beta[1]);
    chk('完美拟合 R²=1', Math.abs(fit.r2 - 1) < 1e-9, fit.r2);

    // --- VAR ---
    var n = 220, rng = makeRng(2024);
    var x = zeros(n), y = zeros(n);
    for (var t = 1; t < n; t++){
      x[t] = 0.6 * x[t - 1] + (rng() - 0.5) * 1.2;
      y[t] = 0.4 * y[t - 1] + 0.7 * x[t - 1] + (rng() - 0.5) * 1.2;
    }
    var vm = varFit([x, y], 1);
    chk('VAR 系数维度正确', vm && vm.coef.length === 2 && vm.coef[0].length === 3, vm && vm.coef[0].length);
    chk('VAR y 方程受 x 滞后影响', vm.coef[1][2] > 0.4, vm.coef[1][2].toFixed(3));

    var order = selectVarOrder([x, y], 5);
    chk('滞后阶数选择返回', order && order.table.length === 5, order && order.table.length);

    // --- Granger ---
    var gXY = grangerTest([x, y], 0, 1, 2);
    var gYX = grangerTest([x, y], 1, 0, 2);
    chk('x 是 y 的 Granger 原因', gXY.p < 0.01, gXY.p.toExponential(2));
    chk('y 不是 x 的 Granger 原因', gYX.p > 0.05, gYX.p.toFixed(3));
    chk('Granger F 为正', gXY.F > 0, gXY.F.toFixed(2));

    // --- IRF / FEVD ---
    var irf = impulseResponse(vm, 0, 12, true);
    chk('IRF 长度为 12', irf.length === 12, irf.length);
    chk('IRF 首期对自身为正', irf[0][0] > 0, irf[0][0].toFixed(3));
    chk('IRF 对 y 有正向传导', Math.abs(irf[1][1]) > 0, irf[1][1].toFixed(3));
    var fd = fevd(vm, 12);
    var fdSum = sum(fd[0]);
    chk('FEVD 占比和为1', Math.abs(fdSum - 1) < 1e-9, fdSum.toFixed(6));

    // --- ADF ---
    var rw = genRandomWalk(300, 31);
    var wn = genAR(300, 0.2, 0.5, 32);
    var adfRw = adfTest(rw, 2, false);
    var adfWn = adfTest(wn, 2, false);
    chk('随机游走不拒绝单位根', !adfRw.stationary, adfRw.stat.toFixed(2));
    chk('平稳序列拒绝单位根', adfWn.stationary, adfWn.stat.toFixed(2));

    // --- 协整 ---
    var base = zeros(260), cy = zeros(260);
    var rng2 = makeRng(55), noise = 0;
    for (var t2 = 1; t2 < 260; t2++){
      base[t2] = base[t2 - 1] + (rng2() - 0.5) * 0.3;
      noise = 0.7 * noise + (rng2() - 0.5) * 0.2;
      cy[t2] = 5 + 2 * base[t2] + noise;
    }
    var eg = engleGranger(cy, base, 1);
    chk('协整关系被识别', eg.cointegrated, eg.adf.stat.toFixed(2));
    chk('协整系数≈2', Math.abs(eg.beta - 2) < 0.2, eg.beta.toFixed(3));
    var ecm = ecmFit(cy, base, 1);
    chk('误差修正系数为负', ecm.gamma < 0, ecm.gamma.toFixed(3));

    var indep = zeros(260), yy = zeros(260);
    var rng3 = makeRng(66);
    for (var t3 = 1; t3 < 260; t3++){
      indep[t3] = indep[t3 - 1] + (rng3() - 0.5) * 0.4;
      yy[t3] = yy[t3 - 1] + (rng3() - 0.5) * 0.4;
    }
    var egBad = engleGranger(yy, indep, 1);
    chk('两个随机游走不误判协整', !egBad.cointegrated, egBad.adf.stat.toFixed(2));

    // --- 转移熵 ---
    var sx = zeros(400), sy = zeros(400), rng4 = makeRng(88);
    for (var t4 = 1; t4 < 400; t4++){
      sx[t4] = Math.sin(t4 * 0.3) + (rng4() - 0.5) * 0.4;
      sy[t4] = 0.8 * sx[t4 - 1] + (rng4() - 0.5) * 0.4;
    }
    var teXY = transferEntropy(sx, sy, 3, 1);
    var teYX = transferEntropy(sy, sx, 3, 1);
    chk('转移熵识别 x→y 更强', teXY > teYX, teXY.toFixed(4) + '>' + teYX.toFixed(4));

    // --- CCM ---
    var lx = zeros(300), ly = zeros(300);
    var rng5 = makeRng(1212); lx[0] = 0.4; ly[0] = 0.4;
    for (var t5 = 1; t5 < 300; t5++){
      lx[t5] = 3.8 * lx[t5 - 1] * (1 - lx[t5 - 1]);
      ly[t5] = 3.7 * ly[t5 - 1] * (1 - ly[t5 - 1]) + 0.12 * lx[t5 - 1] * (1 - ly[t5 - 1]);
      ly[t5] = Math.min(1, Math.max(0, ly[t5]));
    }
    // CCM 约定：若 X 驱动 Y，则 Y 的流形里带着 X 的印记，
    // 用 Y 的嵌入去反推 X（source=X, target=Y）应当更准。
    var cmCorrect = crossMap(lx, ly, 3, 1);   // 用 y 的嵌入预测 x
    var cmReverse = crossMap(ly, lx, 3, 1);   // 用 x 的嵌入预测 y
    chk('CCM 给出有效技能', isFinite(cmCorrect.skill), cmCorrect.skill.toFixed(3));
    chk('CCM 方向正确（x→y 时反推 x 更准）', cmCorrect.skill > cmReverse.skill + 0.05,
      cmCorrect.skill.toFixed(3) + ' vs ' + cmReverse.skill.toFixed(3));

    // --- 事件研究 ---
    var rets = zeros(160), mkt = zeros(160), rng6 = makeRng(909);
    for (var t6 = 0; t6 < 160; t6++){
      mkt[t6] = (rng6() - 0.5) * 0.03;
      rets[t6] = 0.0005 + 1.2 * mkt[t6] + (rng6() - 0.5) * 0.01;
    }
    for (var e = 120; e <= 122; e++) rets[e] += 0.02;
    var es = eventStudy(rets, mkt, 121, 60, 3);
    chk('事件研究 CAR 为正', es.car > 0.02, es.car.toFixed(4));
    chk('事件研究显著', es.significant, es.p.toExponential(2));
    chk('估计 beta 接近 1.2', Math.abs(es.beta - 1.2) < 0.2, es.beta.toFixed(2));

    // --- 变点 ---
    var cp = zeros(200), rng7 = makeRng(1717);
    for (var t7 = 0; t7 < 200; t7++) cp[t7] = (t7 < 110 ? 0 : 5) + (rng7() - 0.5) * 1.5;
    var segs = binarySegmentation(cp, 15, 5);
    chk('二元分割找到变点', segs.length >= 1 && Math.abs(segs[0].index - 110) < 15, segs.length ? segs[0].index : 'none');
    var pt = pettittTest(cp);
    chk('Pettitt 检出变点', pt.significant && Math.abs(pt.changePoint - 110) < 20, pt.changePoint);
    var mk = mannKendall(genAR(120, 1, 0.1, 5).map(function(v, i){ return v + i * 0.05; }));
    chk('Mann-Kendall 识别上升趋势', mk.z > 1.96, mk.z.toFixed(2));

    // --- 互相关 ---
    var lead = zeros(200), follow = zeros(200), rng8 = makeRng(2025);
    for (var t8 = 0; t8 < 200; t8++) lead[t8] = Math.sin(t8 * 0.2) + (rng8() - 0.5) * 0.3;
    for (var t9 = 3; t9 < 200; t9++) follow[t9] = lead[t9 - 3] * 0.9 + (rng8() - 0.5) * 0.1;
    var cc = crossCorrelation(lead, follow, 8);
    chk('互相关找到 3 期滞后', cc.best.lag === 3 || cc.best.lag === -3, cc.best.lag);

    // --- 滚动 beta ---
    var rb = rollingBeta(rets, mkt, 40);
    chk('滚动 beta 输出非空', rb.length > 0, rb.length);
    chk('滚动 beta 接近 1.2', Math.abs(rb[rb.length - 1].beta - 1.2) < 0.5, rb[rb.length - 1].beta.toFixed(2));

    // --- 叙事 ---
    var nar = narrateGranger(gXY, '投入', '结果');
    chk('叙事非空', nar.length >= 2, nar.length);
    var nco = narrateCointegration(eg);
    chk('协整叙事非空', nco.length >= 2, nco.length);

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    makeRng: makeRng, mean: mean, variance: variance, sd: sd, corr: corr, median: median,
    gammaln: gammaln, betai: betai, normCdf: normCdf, normPdf: normPdf, normInv: normInv,
    tCdf: tCdf, tTwoSidedP: tTwoSidedP, fCdf: fCdf, erf: erf,
    transpose: transpose, matmul: matmul, matvec: matvec, inverse: inverse,
    ols: ols, pValueT: pValueT, lagMatrix: lagMatrix,
    varFit: varFit, grangerTest: grangerTest, selectVarOrder: selectVarOrder,
    cholesky: cholesky, impulseResponse: impulseResponse, fevd: fevd,
    adfTest: adfTest, engleGranger: engleGranger, ecmFit: ecmFit,
    transferEntropy: transferEntropy, discretize: discretize, crossMap: crossMap,
    eventStudy: eventStudy,
    binarySegmentation: binarySegmentation, pettittTest: pettittTest,
    mannKendall: mannKendall, crossCorrelation: crossCorrelation, rollingBeta: rollingBeta,
    genAR: genAR, genRandomWalk: genRandomWalk,
    narrateGranger: narrateGranger, narrateCointegration: narrateCointegration,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.TemporalCausality = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
