/* ===== scripts/deep/20-timeseries.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 20 层：时间序列分解与指数平滑  TimeSeries
 * ----------------------------------------------------------------------------
 * 用户的情绪、投入、外部反馈都是随时间变化的信号。本模块提供经典时间序列工具：
 *   1. 移动平均（SMA / EMA / WMA）
 *   2. 指数平滑：SES（一次）、Holt（趋势）、Holt-Winters（趋势+季节）
 *   3. 时间序列分解：趋势(T) + 季节(S) + 残差(R)，加法/乘法模型
 *   4. 自相关与偏自相关（ACF/PACF）
 *   5. AR(p) 自回归模型（Yule-Walker 估计）
 *   6. 变化点检测（CUSUM）
 *
 * 用在决策上：从波动的信号里分离出「真趋势」和「噪声」，避免被短期波动误导。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function TimeSeries(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }
  function mean(a){ return sum(a) / (a.length || 1); }

  /* ---------- 1. 移动平均 ---------- */
  this.sma = function(x, w){
    var out = [];
    for (var i = 0; i < x.length; i++){
      var lo = Math.max(0, i - w + 1), window = x.slice(lo, i+1);
      out.push(mean(window));
    }
    return out;
  };
  this.ema = function(x, alpha){
    alpha = alpha || 0.3;
    var out = [x[0]];
    for (var i = 1; i < x.length; i++) out.push(alpha * x[i] + (1-alpha) * out[i-1]);
    return out;
  };
  this.wma = function(x, w){
    var weights = [];
    for (var k = 1; k <= w; k++) weights.push(k);
    var wsum = sum(weights);
    var out = [];
    for (var i = 0; i < x.length; i++){
      var lo = Math.max(0, i - w + 1), win = x.slice(lo, i+1), ws = weights.slice(-win.length);
      out.push(sum(win.map(function(v, j){ return v * ws[j]; })) / sum(ws));
    }
    return out;
  };

  /* ---------- 2. 指数平滑 ---------- */

  /** 一次指数平滑（SES） */
  this.ses = function(x, alpha, horizon){
    alpha = alpha || 0.5;
    level = x[0];
    var fitted = [level];
    for (var i = 1; i < x.length; i++){ level = alpha*x[i] + (1-alpha)*level; fitted.push(level); }
    var forecast = [];
    for (var h = 0; h < (horizon||0); h++) forecast.push(level);
    return { fitted: fitted, forecast: forecast, level: level };
  };
  var level = 0;

  /** Holt 双参数（水平 + 趋势） */
  this.holt = function(x, alpha, beta, horizon){
    alpha = alpha || 0.5; beta = beta || 0.3;
    var l = x[0], b = x.length > 1 ? x[1] - x[0] : 0;
    var fitted = [l];
    for (var i = 1; i < x.length; i++){
      var prevL = l;
      l = alpha * x[i] + (1 - alpha) * (l + b);
      b = beta * (l - prevL) + (1 - beta) * b;
      fitted.push(l);
    }
    var forecast = [];
    for (var h = 1; h <= (horizon||0); h++) forecast.push(l + h*b);
    return { fitted: fitted, forecast: forecast, level: l, trend: b };
  };

  /** Holt-Winters（水平+趋势+季节，加法模型） */
  this.holtWinters = function(x, period, alpha, beta, gamma, horizon){
    alpha = alpha || 0.4; beta = beta || 0.2; gamma = gamma || 0.3;
    period = period || 4;
    var m = period;
    if (x.length < 2*m) return this.holt(x, alpha, beta, horizon); // 数据不足退化
    // 初始化
    var l = mean(x.slice(0, m));
    var b = (mean(x.slice(m, 2*m)) - l) / m;
    var s = [];
    for (var i = 0; i < m; i++) s.push(x[i] - l);
    var fitted = [];
    for (var t = 0; t < x.length; t++){
      var prevL = l;
      l = alpha * (x[t] - s[t % m]) + (1-alpha) * (l + b);
      b = beta * (l - prevL) + (1-beta) * b;
      s[t % m] = gamma * (x[t] - l) + (1-gamma) * s[t % m];
      fitted.push(l + b + s[t % m]);
    }
    var forecast = [];
    for (var h = 1; h <= (horizon||0); h++){
      var futureIdx = x.length + h - 1;
      forecast.push(l + h*b + s[futureIdx % m]);
    }
    return { fitted: fitted, forecast: forecast, level: l, trend: b, seasonal: s, period: m };
  };

  /* ---------- 3. 时间序列分解 ---------- */
  /** 经典分解：移动平均提取趋势，去趋势求季节，剩余是残差 */
  this.decompose = function(x, period, model){
    model = model || 'additive';
    var trend = this.sma(x, period);
    var detrended = x.map(function(v, i){ return model === 'multiplicative' ? v / (trend[i] || 1e-9) : v - trend[i]; });
    // 季节因子：按周期位置求均值
    var seasonalRaw = new Array(period).fill(0), counts = new Array(period).fill(0);
    detrended.forEach(function(v, i){ seasonalRaw[i % period] += v; counts[i % period]++; });
    var seasonal = seasonalRaw.map(function(v, i){ return v / (counts[i] || 1); });
    // 去均值（加法）或归一（乘法）
    if (model === 'additive'){
      var sm = mean(seasonal);
      seasonal = seasonal.map(function(v){ return v - sm; });
    }
    var residual = x.map(function(v, i){
      var se = seasonal[i % period];
      return model === 'multiplicative' ? v / ((trend[i]||1e-9) * (se||1e-9)) : v - trend[i] - se;
    });
    return { trend: trend, seasonal: seasonal, residual: residual, model: model, period: period };
  };

  /* ---------- 4. 自相关与偏自相关 ---------- */
  this.acf = function(x, maxLag){
    maxLag = maxLag || Math.min(20, x.length-1);
    var mu = mean(x), den = sum(x.map(function(v){ return Math.pow(v-mu,2); })) || 1;
    var out = [];
    for (var lag = 0; lag <= maxLag; lag++){
      var s = 0;
      for (var i = lag; i < x.length; i++) s += (x[i]-mu)*(x[i-lag]-mu);
      out.push(s/den);
    }
    return out;
  };
  this.pacf = function(x, maxLag){
    // 用 Levinson-Durbin 递推从 ACF 求 PACF
    var acf = this.acf(x, maxLag), phi = [], out = [1];
    for (var k = 1; k <= maxLag; k++){
      var num = acf[k], den = 1;
      for (var j = 1; j < k; j++){ num -= phi[j] * acf[k-j]; den -= phi[j] * acf[j]; }
      phik = num / (den || 1e-9);
      phi[k] = phik;
      out.push(phik);
    }
    var phik;
    return out;
  };
  var phik;

  /** AR(p) 模型：Yule-Walker 方程求自回归系数 */
  this.ar = function(x, p){
    var acf = this.acf(x, p);
    var R = [], b = [];
    for (var i = 0; i < p; i++){
      R[i] = [];
      for (var j = 0; j < p; j++) R[i][j] = acf[Math.abs(i-j)];
      b[i] = acf[i+1];
    }
    var coef;
    try { coef = X ? X.LA.solve(R, b) : solveLin(R, b); }
    catch (e){ coef = new Array(p).fill(0); }
    function solveLin(A, rhs){
      var n = A.length, M = A.map(function(r, i){ return r.slice().concat([rhs[i]]); });
      for (var c = 0; c < n; c++){
        var piv = c;
        for (var r2 = c+1; r2 < n; r2++) if (Math.abs(M[r2][c]) > Math.abs(M[piv][c])) piv = r2;
        var tmp = M[piv]; M[piv] = M[c]; M[c] = tmp;
        var pv = M[c][c] || 1e-9;
        for (var j2 = c; j2 <= n; j2++) M[c][j2] /= pv;
        for (var i2 = 0; i2 < n; i2++){ if (i2===c) continue; var f=M[i2][c]; for (var k=c;k<=n;k++) M[i2][k]-=f*M[c][k]; }
      }
      return M.map(function(r){ return r[n]; });
    }
    return { coefficients: coef, order: p };
  };

  /* ---------- 5. 变化点检测（CUSUM） ---------- */
  this.cusum = function(x, threshold, drift){
    threshold = threshold || 1; drift = drift || 0.2;
    var mu = mean(x), cumPos = 0, cumNeg = 0, changes = [];
    x.forEach(function(v, i){
      var dev = (v - mu) - drift;
      cumPos = Math.max(0, cumPos + dev);
      cumNeg = Math.max(0, cumNeg - dev);
      if (cumPos > threshold){ changes.push({ index:i, direction:'up' }); cumPos = 0; }
      if (cumNeg > threshold){ changes.push({ index:i, direction:'down' }); cumNeg = 0; }
    });
    return { changes: changes, mean: mu,
      note: changes.length ? '检测到 ' + changes.length + ' 个变化点，信号均值发生了显著偏移。' : '未检测到显著变化点，信号相对稳定。' };
  };

  /* ---------- 面向内核：信号趋势分析 ---------- */
  this.analyzeSignal = function(series){
    if (!series || series.length < 4) return { error: '信号样本太少' };
    var ses = this.ses(series, 0.4, 3);
    var holt = this.holt(series, 0.5, 0.3, 3);
    var dec = this.decompose(series, Math.min(4, Math.floor(series.length/2)), 'additive');
    var cusum = this.cusum(series);
    var trend = holt.trend;
    return {
      ses: ses, holt: holt, decomposition: dec, cusum: cusum,
      direction: trend > 0.05 ? '上升' : trend < -0.05 ? '下降' : '平稳',
      narrative: '对 ' + series.length + ' 期信号做指数平滑与分解：趋势' +
        (trend > 0 ? '向上' : trend < 0 ? '向下' : '平稳') + '（斜率 ' + trend.toFixed(3) + '）。' + cusum.note
    };
  };

  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var T = new TimeSeries();

    // 移动平均
    var sma = T.sma([1,2,3,4,5], 3);
    chk('SMA', Math.abs(sma[2] - 2) < 1e-9, String(sma[2]));
    var ema = T.ema([1,2,3,4,5], 0.5);
    chk('EMA 单调', ema[4] > ema[0]);

    // SES
    var ses = T.ses([1,2,3,4,5], 0.5, 2);
    chk('SES 预测', ses.forecast.length === 2 && ses.forecast[0] === ses.level);

    // Holt：线性增长序列
    var lin = [1,2,3,4,5,6];
    var holt = T.holt(lin, 0.8, 0.8, 3);
    chk('Holt 趋势≈1', Math.abs(holt.trend - 1) < 0.3, holt.trend.toFixed(3));
    chk('Holt 预测增长', holt.forecast[2] > holt.forecast[0]);

    // Holt-Winters
    var seasonal = [10,20,12,22,11,21,13,23];
    var hw = T.holtWinters(seasonal, 4, 0.4, 0.2, 0.3, 2);
    chk('HW 有季节', hw.seasonal && hw.seasonal.length === 4);
    chk('HW 预测', hw.forecast && hw.forecast.length === 2);

    // 分解
    var dec = T.decompose([1,3,2,4,1,3,2,4], 4, 'additive');
    chk('分解长度', dec.trend.length === 8 && dec.seasonal.length === 4);
    // 重构：trend + seasonal + residual ≈ original（内部点）
    chk('分解重构', Math.abs((dec.trend[4]+dec.seasonal[0]+dec.residual[4]) - 1) < 1e-6);

    // ACF/PACF
    var acf = T.acf([1,2,3,4,5], 3);
    chk('ACF[0]=1', Math.abs(acf[0]-1) < 1e-9);
    var pacf = T.pacf([1,2,3,4,5,6,7,8], 3);
    chk('PACF[0]=1', Math.abs(pacf[0]-1) < 1e-9, String(pacf[0]));

    // AR
    var ar = T.ar([1,2,3,4,5,6,7,8], 1);
    chk('AR 有系数', ar.coefficients.length === 1 && isFinite(ar.coefficients[0]), String(ar.coefficients[0]));

    // CUSUM
    var cs = T.cusum([1,1,1,1,5,5,5,5], 0.5, 0.1);
    chk('CUSUM 检测变化', cs.changes.length > 0, JSON.stringify(cs.changes));

    // 信号分析
    var app = T.analyzeSignal([3,3.5,4,4.5,5,5.5]);
    chk('信号分析', !!app.direction && !!app.narrative, app.direction);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = TimeSeries; }
