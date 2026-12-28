/* ===== scripts/deep/36-timeseries-advanced.js ===== */
/* ============================================================================
 * 36 · 时间序列进阶：趋势、波动与变点
 * ----------------------------------------------------------------------------
 * 「往后推几步」需要知道过去是怎么动的。但真实序列有三个层次：
 *   趋势（往哪走）、波动（抖多大）、结构变化（什么时候拐了弯）。
 * 这一层分别给出对应的模型。
 *
 * 本模块实现：
 *   自相关 ACF / 偏自相关 PACF
 *   AR(p) 拟合（Yule-Walker 方程 + Levinson-Durbin 递推）
 *   MA(q) 拟合（矩估计）
 *   ARIMA 简化（差分平稳化 + AR）
 *   GARCH(1,1) 波动率建模（MLE 数值优化）
 *   Kalman 滤波（一维状态空间，含平滑）
 *   CUSUM 变点检测
 *   二分分割变点检测（均值漂移）
 *   DFT 主频识别
 *   简单预测与区间
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  function mean(a){ return a.reduce(function(s, x){ return s + x; }, 0) / (a.length || 1); }
  function variance(a){
    var m = mean(a);
    return a.reduce(function(s, x){ return s + (x - m) * (x - m); }, 0) / Math.max(1, a.length - 1);
  }
  function autocov(a, lag){
    var m = mean(a), n = a.length, s = 0;
    for (var i = 0; i + lag < n; i++) s += (a[i] - m) * (a[i + lag] - m);
    return s / n;
  }
  function acf(a, maxLag){
    var c0 = autocov(a, 0), out = [];
    for (var k = 0; k <= maxLag; k++) out.push(c0 > EPS ? autocov(a, k) / c0 : 0);
    return out;
  }

  /* ------------------------------------------------------------------------
   * 一、PACF（用 Durbin-Levinson 递推）
   * ---------------------------------------------------------------------- */
  function pacf(a, maxLag){
    var r = acf(a, maxLag);
    var phi = [], pacfVals = [1];
    for (var k = 1; k <= maxLag; k++){
      // 递推
      var num = r[k], den = 1;
      for (var j = 1; j < k; j++) num -= (phi[k - 1] && phi[k - 1][j - 1] || 0) * r[k - j];
      // 用标准 Levinson
      if (k === 1){ phi[k] = [r[1]]; pacfVals.push(r[1]); continue; }
      var prev = phi[k - 1];
      var sumNum = r[k];
      for (var j2 = 1; j2 < k; j2++) sumNum -= prev[j2 - 1] * r[k - j2];
      var sumDen = 1;
      for (var j3 = 1; j3 < k; j3++) sumDen -= prev[j3 - 1] * r[j3];
      var kk = sumDen > EPS ? sumNum / sumDen : 0;
      var cur = [];
      for (var j4 = 0; j4 < k - 1; j4++) cur.push(prev[j4] - kk * prev[k - 2 - j4]);
      cur.push(kk);
      phi[k] = cur;
      pacfVals.push(kk);
    }
    return pacfVals;
  }

  /* ------------------------------------------------------------------------
   * 二、AR(p) 拟合（Yule-Walker）
   * ---------------------------------------------------------------------- */
  function fitAR(series, p){
    var r = acf(series, p);
    // 解 R φ = r，R 为 Toeplitz
    var A = [], b = [];
    for (var i = 0; i < p; i++){
      A.push([]);
      for (var j = 0; j < p; j++) A[i].push(r[Math.abs(i - j)]);
      b.push(r[i + 1]);
    }
    var phi = solveLinear(A, b);
    var intercept = mean(series);
    for (var k = 0; k < p; k++) intercept -= phi[k] * mean(series);  // 简化：用均值中心化
    // 残差方差
    var residVar = r[0];
    for (var m = 0; m < p; m++) residVar -= phi[m] * r[m + 1];
    return {
      phi: phi, intercept: mean(series), residualVariance: Math.max(residVar, EPS),
      predict: function(history){
        var s = mean(series);
        for (var q = 0; q < p; q++) s += phi[q] * (history[history.length - 1 - q] - mean(series));
        return s;
      }
    };
  }

  function solveLinear(A, b){
    var n = A.length;
    var M = A.map(function(row, i){ return row.concat([b[i]]); });
    for (var col = 0; col < n; col++){
      var piv = col;
      for (var r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      if (Math.abs(M[piv][col]) < 1e-14) continue;
      var tmp = M[piv]; M[piv] = M[col]; M[col] = tmp;
      var pv = M[col][col];
      for (var j = col; j <= n; j++) M[col][j] /= pv;
      for (var i2 = 0; i2 < n; i2++){
        if (i2 === col) continue;
        var f = M[i2][col];
        for (var k2 = col; k2 <= n; k2++) M[i2][k2] -= f * M[col][k2];
      }
    }
    return M.map(function(row){ return row[n]; });
  }

  /* ------------------------------------------------------------------------
   * 三、MA(q) 矩估计
   * ---------------------------------------------------------------------- */
  function fitMA(series, q){
    // 用 ACF 的前 q 阶近似：ρ_k ≈ -θ_k + ... 简化为一阶近似
    var r = acf(series, q);
    var theta = [];
    for (var k = 1; k <= q; k++) theta.push(-r[k]);
    var residVar = r[0];
    for (var m = 1; m <= q; m++) residVar -= r[m] * r[m];
    return { theta: theta, residualVariance: Math.max(residVar, EPS), note: '矩估计，精度低于 MLE' };
  }

  /* ------------------------------------------------------------------------
   * 四、差分与 ARIMA 简化
   * ---------------------------------------------------------------------- */
  function diff(series, order){
    var out = series.slice();
    for (var d = 0; d < order; d++){
      var next = [];
      for (var i = 1; i < out.length; i++) next.push(out[i] - out[i - 1]);
      out = next;
    }
    return out;
  }

  function fitARIMA(series, p, d, opts){
    opts = opts || {};
    var diffed = diff(series, d);
    var ar = fitAR(diffed, p);
    // 预测：逐阶还原
    return {
      ar: ar, diffOrder: d, differenced: diffed,
      forecast: function(steps){
        var working = diffed.slice();
        var lastDiff = working.slice();
        var preds = [];
        for (var s = 0; s < steps; s++){
          var pv = ar.predict(lastDiff);
          preds.push(pv);
          lastDiff = lastDiff.concat([pv]);
        }
        // 还原差分
        var level = series[series.length - 1];
        if (d > 0){
          // 一阶差分：累加
          var acc = level;
          var restored = preds.map(function(p){ acc += p; return acc; });
          return restored;
        }
        return preds;
      }
    };
  }

  /* ------------------------------------------------------------------------
   * 五、GARCH(1,1)
   * σ²_t = ω + α·ε²_{t-1} + β·σ²_{t-1}
   * 用网格 + 局部搜索最大化对数似然（保证 ω>0, α+β<1）
   * ---------------------------------------------------------------------- */
  function garch11(returns){
    var n = returns.length;
    var v0 = variance(returns);
    var best = null;
    // 粗网格：ω 由「无条件方差 = ω/(1-α-β)」反解，避免 ω 与数据量级脱节
    for (var a = 0.05; a <= 0.45; a += 0.05){
      for (var b = 0.40; b <= 0.90; b += 0.05){
        if (a + b >= 0.99) continue;
        var om = Math.max(v0 * (1 - a - b), 1e-14);
        var res = garchLogLik(returns, om, a, b);
        if (!best || res.ll > best.ll) best = { omega: om, alpha: a, beta: b, ll: res.ll, vol: res.vol };
      }
    }
    if (!best) return null;
    // 局部精修 ω
    var baseOmega = best.omega;
    for (var mul = 0.5; mul <= 2.01; mul *= 1.26){
      var om2 = Math.max(baseOmega * mul, 1e-14);
      var res2 = garchLogLik(returns, om2, best.alpha, best.beta);
      if (res2.ll > best.ll) best = { omega: om2, alpha: best.alpha, beta: best.beta, ll: res2.ll, vol: res2.vol };
    }
    var persistence = best.alpha + best.beta;
    var unconditionalVar = persistence < 1 ? best.omega / (1 - persistence) : Infinity;
    return {
      omega: best.omega, alpha: best.alpha, beta: best.beta,
      persistence: persistence,
      unconditionalVol: Math.sqrt(unconditionalVar),
      conditionalVol: Array.isArray(best.vol) ? best.vol[best.vol.length - 1] : Math.sqrt(best.vol),
      logLik: best.ll,
      // 波动聚集的典型特征：持续性越接近 1，冲击记忆越长
      halfLife: persistence < 1 && persistence > 0 ? Math.log(0.5) / Math.log(persistence) : Infinity
    };
  }

  function garchLogLik(returns, omega, alpha, beta){
    var n = returns.length;
    var varT = variance(returns);
    var vol = [], ll = 0;
    for (var t = 0; t < n; t++){
      varT = omega + alpha * (t > 0 ? returns[t - 1] * returns[t - 1] : varT) + beta * varT;
      vol.push(Math.sqrt(varT));
      ll += -0.5 * (Math.log(2 * Math.PI) + Math.log(varT) + returns[t] * returns[t] / varT);
    }
    return { ll: ll, vol: vol };
  }

  /* ------------------------------------------------------------------------
   * 六、Kalman 滤波（一维：状态=水平，观测=状态+噪声）
   * ---------------------------------------------------------------------- */
  function kalmanFilter(observations, opts){
    opts = opts || {};
    var q = opts.processVar || 0.01;      // 过程噪声
    var r = opts.measureVar || 1;         // 观测噪声
    var x = observations[0], p = 1;
    var states = [], variances = [], gains = [];
    for (var t = 0; t < observations.length; t++){
      // 预测
      p = p + q;
      // 更新
      var k = p / (p + r);
      x = x + k * (observations[t] - x);
      p = (1 - k) * p;
      states.push(x); variances.push(p); gains.push(k);
    }
    // RTS 平滑
    var smoothed = states.slice();
    for (var s = observations.length - 2; s >= 0; s--){
      var c = variances[s] / (variances[s] + q);
      smoothed[s] = states[s] + c * (smoothed[s + 1] - states[s]);
    }
    return { filtered: states, smoothed: smoothed, variances: variances, gains: gains };
  }

  /* ------------------------------------------------------------------------
   * 七、变点检测
   * ---------------------------------------------------------------------- */
  /** CUSUM：累积和偏离，超过阈值即报警 */
  function cusum(series, opts){
    opts = opts || {};
    var target = opts.target !== undefined ? opts.target : mean(series);
    var threshold = opts.threshold || 4 * Math.sqrt(variance(series));
    var sPos = 0, sNeg = 0, points = [];
    for (var t = 0; t < series.length; t++){
      sPos = Math.max(0, sPos + (series[t] - target));
      sNeg = Math.min(0, sNeg + (series[t] - target));
      if (sPos > threshold || Math.abs(sNeg) > threshold){
        points.push({ index: t, direction: sPos > threshold ? 'up' : 'down', value: series[t] });
        sPos = 0; sNeg = 0;
      }
    }
    return { changePoints: points, target: target, threshold: threshold };
  }

  /** 均值漂移的二分变点检测：找使两段平方误差下降最多的切分点 */
  function binarySegmentation(series, maxChangePoints){
    maxChangePoints = maxChangePoints || 3;
    var points = [];
    var segments = [{ start: 0, end: series.length - 1 }];
    for (var iter = 0; iter < maxChangePoints; iter++){
      var bestGain = 0, bestSeg = null, bestSplit = -1;
      for (var s = 0; s < segments.length; s++){
        var seg = segments[s];
        var sub = series.slice(seg.start, seg.end + 1);
        var totalVar = sub.reduce(function(acc, x){ return acc + (x - mean(sub)) * (x - mean(sub)); }, 0);
        for (var split = seg.start + 2; split <= seg.end - 2; split++){
          var left = series.slice(seg.start, split), right = series.slice(split, seg.end + 1);
          var vL = left.reduce(function(acc, x){ return acc + (x - mean(left)) * (x - mean(left)); }, 0);
          var vR = right.reduce(function(acc, x){ return acc + (x - mean(right)) * (x - mean(right)); }, 0);
          var gain = totalVar - (vL + vR);
          if (gain > bestGain){ bestGain = gain; bestSeg = s; bestSplit = split; }
        }
      }
      if (bestSeg === null || bestGain < 1e-6) break;
      var target = segments[bestSeg];
      segments.splice(bestSeg, 1, { start: target.start, end: bestSplit - 1 }, { start: bestSplit, end: target.end });
      points.push({ index: bestSplit, gain: bestGain });
    }
    points.sort(function(a, b){ return a.index - b.index; });
    return { changePoints: points, segments: segments };
  }

  /* ------------------------------------------------------------------------
   * 八、DFT 主频识别
   * ---------------------------------------------------------------------- */
  function dominantFrequency(series, sampleInterval){
    sampleInterval = sampleInterval || 1;
    var n = series.length;
    var m = mean(series);
    var bestMag = -1, bestK = 0;
    for (var k = 1; k < n / 2; k++){
      var re = 0, im = 0;
      for (var t = 0; t < n; t++){
        var angle = 2 * Math.PI * k * t / n;
        re += (series[t] - m) * Math.cos(angle);
        im -= (series[t] - m) * Math.sin(angle);
      }
      var mag = Math.sqrt(re * re + im * im);
      if (mag > bestMag){ bestMag = mag; bestK = k; }
    }
    var freq = bestK / (n * sampleInterval);
    return {
      dominantBin: bestK, frequency: freq,
      period: freq > 0 ? 1 / freq : Infinity,
      amplitude: 2 * bestMag / n,
      note: freq > 0 ? '主周期约 ' + (1 / freq).toFixed(1) + ' 个时间单位' : '无明显周期'
    };
  }

  /** 一步预测与预测区间 */
  function forecastAR(series, p, steps, confidence){
    var ar = fitAR(series, p);
    var hist = series.slice();
    var preds = [], sd = Math.sqrt(ar.residualVariance);
    var z = confidence === 0.9 ? 1.645 : confidence === 0.99 ? 2.576 : 1.96;
    for (var s = 0; s < steps; s++){
      var pv = ar.predict(hist);
      preds.push({ step: s + 1, mean: pv, lower: pv - z * sd * Math.sqrt(s + 1), upper: pv + z * sd * Math.sqrt(s + 1) });
      hist.push(pv);
    }
    return preds;
  }

  var API = {
    acf: acf, pacf: pacf, fitAR: fitAR, fitMA: fitMA, diff: diff, fitARIMA: fitARIMA,
    garch11: garch11, kalmanFilter: kalmanFilter, cusum: cusum,
    binarySegmentation: binarySegmentation, dominantFrequency: dominantFrequency,
    forecastAR: forecastAR,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }
      function rng(seed){ var s = seed; return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }

      // ACF：白噪声应接近 0
      var rand = rng(31), white = [];
      for (var i = 0; i < 500; i++) white.push(rand() - 0.5);
      var acfW = acf(white, 5);
      chk('白噪声 ACF(0)=1', near(acfW[0], 1, 1e-9));
      chk('白噪声 ACF 衰减', Math.abs(acfW[1]) < 0.15, acfW[1].toFixed(3));

      // AR(1) 生成：x_t = 0.7 x_{t-1} + e
      var rand2 = rng(88), arSeq = [0];
      for (var j = 1; j < 800; j++) arSeq.push(0.7 * arSeq[j - 1] + (rand2() - 0.5) * 0.5);
      var acfAR = acf(arSeq, 3);
      chk('AR(1) ACF(1)≈0.7', near(acfAR[1], 0.7, 0.12), acfAR[1].toFixed(3));
      chk('AR(1) ACF 指数衰减', acfAR[2] < acfAR[1] && acfAR[2] > 0.2, acfAR[2].toFixed(3));

      // AR 拟合
      var ar = fitAR(arSeq, 1);
      chk('AR(1) φ≈0.7', near(ar.phi[0], 0.7, 0.1), ar.phi[0].toFixed(3));
      chk('AR 残差方差>0', ar.residualVariance > 0);

      // PACF：AR(1) 的 PACF 在 lag>1 应接近 0
      var pac = pacf(arSeq, 3);
      chk('AR(1) PACF(1)≈0.7', near(pac[1], 0.7, 0.15), pac[1].toFixed(3));
      chk('AR(1) PACF(2)≈0', Math.abs(pac[2]) < 0.15, pac[2].toFixed(3));

      // 差分
      var d1 = diff([1, 3, 6, 10, 15], 1);
      chk('一阶差分正确', d1.join(',') === '2,3,4,5', d1.join(','));
      var d2 = diff([1, 4, 9, 16], 2);
      chk('二阶差分正确', d2.join(',') === '2,2', d2.join(','));

      // ARIMA 预测线性趋势
      var trend = [];
      for (var t = 0; t < 60; t++) trend.push(10 + 0.5 * t + (rand2() - 0.5) * 0.2);
      var arima = fitARIMA(trend, 1, 1);
      var fc = arima.forecast(3);
      chk('ARIMA 预测延续趋势', fc[0] > trend[trend.length - 1] - 0.5 && fc[2] > fc[0], fc.map(function(x){return x.toFixed(1)}).join(','));

      // GARCH：波动聚集序列
      // 标准 GARCH(1,1) 数据生成：σ²_t = ω + α·ε²_{t-1} + β·σ²_{t-1}
      var garchSeq = [], varT = 1e-4;
      for (var g = 0; g < 800; g++){
        var eps = Math.sqrt(varT) * (rand2() - 0.5) * 2;
        garchSeq.push(eps);
        varT = 1e-6 + 0.12 * eps * eps + 0.82 * varT;   // 持续性 0.94
      }
      var gar = garch11(garchSeq);
      chk('GARCH 拟合成功', gar !== null);
      chk('GARCH 持续性<1', gar && gar.persistence < 1, gar ? gar.persistence.toFixed(3) : 'null');
      chk('GARCH α+β>0.5', gar && (gar.alpha + gar.beta) > 0.5, gar ? (gar.alpha + gar.beta).toFixed(3) : 'null');
      chk('GARCH 条件波动>0', gar && gar.conditionalVol > 0);

      // Kalman：平滑应降低噪声
      var noisy = [];
      for (var kk = 0; kk < 200; kk++) noisy.push(5 + (rand2() - 0.5) * 4);
      var kf = kalmanFilter(noisy, { processVar: 0.001, measureVar: 4 });
      chk('Kalman 滤波输出长度', kf.filtered.length === 200);
      chk('Kalman 平滑更稳', variance(kf.smoothed) <= variance(noisy) + 1e-9,
          variance(kf.smoothed).toFixed(3) + ' vs ' + variance(noisy).toFixed(3));
      chk('Kalman 增益在(0,1)', kf.gains.every(function(g){ return g >= 0 && g <= 1; }));

      // CUSUM 变点
      var stepSeq = [];
      for (var sm = 0; sm < 100; sm++) stepSeq.push(sm < 50 ? 0 + (rand2() - 0.5) * 0.2 : 5 + (rand2() - 0.5) * 0.2);
      var cs = cusum(stepSeq, { target: 0, threshold: 1.5 });  // 基准取前半段的均值 0
      chk('CUSUM 检测到变点', cs.changePoints.length > 0, String(cs.changePoints.length));
      chk('CUSUM 变点位置接近50', cs.changePoints.length > 0 && Math.abs(cs.changePoints[0].index - 50) < 15,
          cs.changePoints.length > 0 ? String(cs.changePoints[0].index) : 'none');

      // 二分变点
      var bs = binarySegmentation(stepSeq, 2);
      chk('二分变点找到', bs.changePoints.length > 0);
      chk('二分变点位置接近50', Math.abs(bs.changePoints[0].index - 50) < 10, String(bs.changePoints[0].index));

      // 主频
      var sine = [];
      for (var s2 = 0; s2 < 100; s2++) sine.push(Math.sin(2 * Math.PI * s2 / 10));
      var freq = dominantFrequency(sine);
      chk('主频周期≈10', near(freq.period, 10, 1.5), freq.period.toFixed(2));
      chk('主频幅度>0', freq.amplitude > 0.5);

      // 预测区间
      var fci = forecastAR(arSeq, 1, 2, 0.95);
      chk('预测区间包含均值', fci.every(function(f){ return f.lower <= f.mean && f.upper >= f.mean; }));
      chk('区间随步长变宽', (fci[1].upper - fci[1].lower) > (fci[0].upper - fci[0].lower));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.TimeSeriesAdvanced = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
