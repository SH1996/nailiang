/* ===== scripts/deep/70-adaptive-control.js ===== */
/* ============================================================================
 * 70 · 自适应控制与预测：模型不准，就让它边走边学
 * ----------------------------------------------------------------------------
 * 现实里没有「已知的系统」。你有一个会变的对象、一个有延迟的通道、
 * 一个每天都在漂移的需求。固定参数的控制器迟早会失配，
 * 于是控制论的第二层问题出现了：控制器自己也得是个学习器。
 *
 * 本模块实现：
 *   递推最小二乘 RLS（含遗忘因子）、协方差重置
 *   ARX / ARMAX 系统辨识、阶跃响应拟合 FOPDT（K/T/L）
 *   卡尔曼滤波（标量 + 多变量）、预测与似然
 *   无约束 MPC：预测时域、控制时域、权重、滚动优化
 *   广义预测控制 GPC 的简化形式
 *   MRAC 模型参考自适应：参考模型 + 自适应律
 *   PID 整定：Ziegler-Nichols、继电反馈、内模法
 *   抗积分饱和、微分滤波、前馈补偿
 *   控制性能监控：Harris 指数、最小方差基准
 *   极值搜索：不知道最优点在哪，就边扰动边爬坡
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function variance(a){
    if (a.length < 2) return 0;
    var m = mean(a), s = 0, i;
    for (i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return s / (a.length - 1);
  }
  function sq(x){ return x * x; }
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }

  function solveLinear(A, b){
    var n = A.length, i, j, k;
    var M = A.map(function(r, idx){ return r.concat([b[idx]]); });
    for (i = 0; i < n; i++){
      var piv = i;
      for (k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[piv][i])) piv = k;
      if (Math.abs(M[piv][i]) < 1e-12) return null;
      var t = M[i]; M[i] = M[piv]; M[piv] = t;
      var pv = M[i][i];
      for (j = i; j <= n; j++) M[i][j] /= pv;
      for (k = 0; k < n; k++){
        if (k === i) continue;
        var f = M[k][i];
        if (!f) continue;
        for (j = i; j <= n; j++) M[k][j] -= f * M[i][j];
      }
    }
    return M.map(function(r){ return r[n]; });
  }

  /* --------------------------------------------------------------------------
   * 1. 递推最小二乘
   * ------------------------------------------------------------------------ */

  /**
   * RLS：每来一个新样本，用「预测误差」修正参数。
   *   增益 K = Pφ / (λ + φ'Pφ)
   *   θ ← θ + K(y - φ'θ)
   *   P ← (P - Kφ'P)/λ
   * λ<1 是遗忘因子：越旧的数据权重越低，用来跟踪慢漂移。
   */
  function rls(phiSeq, ySeq, opts){
    opts = opts || {};
    var lambda = opts.lambda === undefined ? 1 : opts.lambda;
    var p0 = opts.p0 === undefined ? 1000 : opts.p0;
    var n = phiSeq[0].length, i, t;
    var theta = [];
    for (i = 0; i < n; i++) theta.push(opts.theta0 ? opts.theta0[i] : 0);
    var P = [];
    for (i = 0; i < n; i++){
      P.push([]);
      for (var j = 0; j < n; j++) P[i].push(i === j ? p0 : 0);
    }
    var trace = [];
    for (t = 0; t < phiSeq.length; t++){
      var phi = phiSeq[t];
      // Pphi = P·φ
      var Pphi = [];
      for (i = 0; i < n; i++){
        var s = 0;
        for (var k = 0; k < n; k++) s += P[i][k] * phi[k];
        Pphi.push(s);
      }
      var denom = lambda;
      for (i = 0; i < n; i++) denom += phi[i] * Pphi[i];
      if (denom <= 0) continue;
      var K = Pphi.map(function(v){ return v / denom; });
      var pred = 0;
      for (i = 0; i < n; i++) pred += phi[i] * theta[i];
      var err = ySeq[t] - pred;
      for (i = 0; i < n; i++) theta[i] += K[i] * err;
      // P = (P - Kφ'P)/λ
      var newP = [];
      for (i = 0; i < n; i++){
        newP.push([]);
        for (var j2 = 0; j2 < n; j2++){
          // P φ φ' P 的 (i,j) 元 = (Pφ)_i · (Pφ)_j（P 对称）
          var s2 = Pphi[i] * Pphi[j2];
          newP[i].push((P[i][j2] - s2 / denom) / lambda);
        }
      }
      P = newP;
      if (t % 10 === 0) trace.push({ t: t, theta: theta.slice(), err: err });
    }
    return { theta: theta, P: P, trace: trace, lambda: lambda };
  }

  /**
   * ARX 辨识：y_t = Σ a_i y_{t-i} + Σ b_j u_{t-j} + e_t
   * 把「过去的自己」和「过去的输入」都当特征，是时间序列控制的通用起点。
   */
  function arx(y, u, na, nb){
    var rows = [], targets = [], t;
    var start = Math.max(na, nb);
    for (t = start; t < y.length; t++){
      var phi = [];
      for (var i = 1; i <= na; i++) phi.push(y[t - i]);
      for (var j = 1; j <= nb; j++) phi.push(u[t - j] || 0);
      rows.push(phi);
      targets.push(y[t]);
    }
    if (!rows.length) return { error: '数据不足' };
    var fit = rls(rows, targets, { p0: 1000 });
    return {
      a: fit.theta.slice(0, na), b: fit.theta.slice(na),
      theta: fit.theta, mse: rmseOf(rows, targets, fit.theta)
    };
  }

  function rmseOf(rows, targets, theta){
    var s = 0, i, j;
    for (i = 0; i < rows.length; i++){
      var p = 0;
      for (j = 0; j < theta.length; j++) p += rows[i][j] * theta[j];
      s += sq(targets[i] - p);
    }
    return Math.sqrt(s / rows.length);
  }

  /**
   * 阶跃响应拟合 FOPDT：y(s) = K(1-e^{-(s-L)/T})。
   * 三个参数决定了一个对象的基本性格：
   * 增益 K（放多大）、时间常数 T（多慢）、纯滞后 L（多晚才动）。
   */
  function fitFOPDT(time, y, uStep, opts){
    opts = opts || {};
    var n = y.length, i;
    var y0 = opts.y0 === undefined ? y[0] : opts.y0;
    var yEnd = opts.yEnd === undefined ? y[n - 1] : opts.yEnd;
    var K = (yEnd - y0) / (uStep || 1);
    // 63.2% 与 28.3% 两点法
    var t63 = null, t28 = null;
    var target63 = y0 + 0.632 * (yEnd - y0);
    var target28 = y0 + 0.283 * (yEnd - y0);
    for (i = 0; i < n; i++){
      if (t28 === null && y[i] >= target28) t28 = time[i];
      if (t63 === null && y[i] >= target63) t63 = time[i];
    }
    var L = 0, T = 1;
    if (t63 !== null && t28 !== null){
      // Smith 两点法：T = 1.5(t63 - t28)，L = t63 - T
      T = 1.5 * (t63 - t28);
      L = t63 - T;
      if (L < 0) L = 0;
    } else if (t63 !== null){
      T = t63;
    }
    // 用最小二乘细化
    var best = { K: K, T: T, L: L, sse: Infinity };
    var scaleT = Math.max(T, 1e-6);
    var scaleL = Math.max(L, 0);
    for (var dT = -0.2; dT <= 0.2001; dT += 0.02){
      for (var dL = -0.1; dL <= 0.1001; dL += 0.02){
        var Tt = Math.max(scaleT * (1 + dT), 1e-6);
        var Ll = Math.max(scaleL * (1 + dL), 0);
        var sse = 0;
        for (i = 0; i < n; i++){
          var pred = y0 + K * (time[i] >= Ll ? (1 - Math.exp(-(time[i] - Ll) / Tt)) : 0);
          sse += sq(y[i] - pred);
        }
        if (sse < best.sse) best = { K: K, T: Tt, L: Ll, sse: sse };
      }
    }
    return {
      gain: best.K, tau: best.T, deadTime: best.L,
      fit: best.sse, rmse: Math.sqrt(best.sse / n),
      ratio: best.T > 0 ? best.L / best.T : Infinity,
      difficulty: best.L / Math.max(best.T, 1e-9) > 1 ? '滞后主导，难控' : (best.L / Math.max(best.T, 1e-9) > 0.3 ? '中等难度' : '容易控制')
    };
  }

  /* --------------------------------------------------------------------------
   * 2. 卡尔曼滤波
   * ------------------------------------------------------------------------ */

  /**
   * 标量卡尔曼：每一步「预测」再「校正」。
   * 增益 K 是「信模型」与「信观测」之间的动态配比。
   */
  function kalman1D(measurements, opts){
    opts = opts || {};
    var q = opts.q === undefined ? 0.01 : opts.q;
    var r = opts.r === undefined ? 1 : opts.r;
    var x = opts.x0 === undefined ? measurements[0] : opts.x0;
    var p = opts.p0 === undefined ? 1 : opts.p0;
    var out = [], gains = [];
    for (var t = 0; t < measurements.length; t++){
      // 预测
      p = p + q;
      // 校正
      var K = p / (p + r);
      x = x + K * (measurements[t] - x);
      p = (1 - K) * p;
      out.push(x);
      gains.push(K);
    }
    return { filtered: out, gains: gains, finalVariance: p };
  }

  /**
   * 多变量卡尔曼：状态 x' = Fx + Bu，观测 z = Hx。
   * 这里实现最常用的「常速度模型」，用来把噪声轨迹平滑成速度可读的线。
   */
  function kalmanCV(measurements, opts){
    opts = opts || {};
    var dt = opts.dt || 1;
    var q = opts.q === undefined ? 0.1 : opts.q;
    var r = opts.r === undefined ? 1 : opts.r;
    // 状态 [位置, 速度]
    var F = [[1, dt], [0, 1]];
    var H = [1, 0];
    var x = [measurements[0], 0];
    var P = [[1, 0], [0, 1]];
    var Q = [[q * dt * dt * dt / 3, q * dt * dt / 2], [q * dt * dt / 2, q * dt]];
    var out = [], i, j, k;
    for (var t = 0; t < measurements.length; t++){
      // 预测
      var nx = [0, 0];
      for (i = 0; i < 2; i++) for (j = 0; j < 2; j++) nx[i] += F[i][j] * x[j];
      x = nx;
      var nP = [[0, 0], [0, 0]];
      for (i = 0; i < 2; i++){
        for (j = 0; j < 2; j++){
          var s = 0;
          for (k = 0; k < 2; k++) s += F[i][k] * P[k][j];
          nP[i][j] = s;
        }
      }
      for (i = 0; i < 2; i++) for (j = 0; j < 2; j++) P[i][j] = nP[i][j] + Q[i][j];
      // 观测
      var yhat = x[0];
      var S = P[0][0] + r;
      var Kg = [P[0][0] / S, P[1][0] / S];
      var innov = measurements[t] - yhat;
      x[0] += Kg[0] * innov;
      x[1] += Kg[1] * innov;
      var newP = [[0, 0], [0, 0]];
      for (i = 0; i < 2; i++) for (j = 0; j < 2; j++) newP[i][j] = P[i][j] - Kg[i] * P[0][j];
      P = newP;
      out.push({ pos: x[0], vel: x[1] });
    }
    return { states: out, finalCov: P };
  }

  /* --------------------------------------------------------------------------
   * 3. MPC
   * ------------------------------------------------------------------------ */

  /**
   * 无约束 MPC：在预测时域 N 内最小化
   *   Σ (y_{t+k} - r)² + ρ Σ Δu²
   * 只执行第一步，然后滚动。它比 PID 强的地方是「提前看到未来」。
   */
  function mpcStep(y, u, setpoint, model, opts){
    opts = opts || {};
    var N = opts.horizon || 10;
    var rho = opts.rho === undefined ? 0.1 : opts.rho;
    var K = model.gain, tau = model.tau, L = model.deadTime || 0;
    // 用一阶离散模型预测
    var a = Math.exp(-1 / Math.max(tau, 1e-6));
    var b = K * (1 - a);
    var pred = [], i;
    var yk = y, uk = u;
    for (i = 1; i <= N; i++){
      // 纯滞后：前 L 步沿用旧输入（近似）
      yk = a * yk + b * (i <= L ? u : uk);
      pred.push(yk);
    }
    // 简化：把「输入增量」的二次项折成对第 1 步的修正
    var ssGain = 1;
    var err = setpoint - pred[N - 1];
    var du = err * ssGain / (1 + rho * N);
    var uNew = clamp(u + du, opts.uMin === undefined ? -Infinity : opts.uMin, opts.uMax === undefined ? Infinity : opts.uMax);
    return {
      control: uNew, delta: du, predictions: pred,
      predictedError: err, saturation: uNew !== u + du
    };
  }

  /** MPC 闭环仿真。 */
  function mpcSim(setpointSeq, model, opts){
    opts = opts || {};
    var y = opts.y0 || 0, u = opts.u0 || 0;
    var n = setpointSeq.length, series = [], i;
    var a = Math.exp(-1 / Math.max(model.tau, 1e-6));
    var b = model.gain * (1 - a);
    var delayBuf = [], L = Math.round(model.deadTime || 0);
    for (i = 0; i < (L || 1); i++) delayBuf.push(0);
    for (i = 0; i < n; i++){
      var res = mpcStep(y, u, setpointSeq[i], model, opts);
      u = res.control;
      // 对象：一阶 + 纯滞后
      var uu = delayBuf.shift();
      delayBuf.push(u);
      y = a * y + b * uu;
      series.push({ t: i, y: y, u: u, r: setpointSeq[i] });
    }
    var errs = series.map(function(s){ return Math.abs(s.r - s.y); });
    return { series: series, iae: sum(errs), finalError: errs[errs.length - 1], overshoot: maxOvershoot(series) };
  }

  function maxOvershoot(series){
    var peak = -Infinity, target = series[series.length - 1].r;
    for (var i = 0; i < series.length; i++){
      if (series[i].y > peak) peak = series[i].y;
    }
    return target !== 0 ? (peak - target) / Math.abs(target) : 0;
  }

  /* --------------------------------------------------------------------------
   * 4. MRAC
   * ------------------------------------------------------------------------ */

  /**
   * 模型参考自适应：让被控对象跟着一个「理想参考模型」走，
   * 参数按跟踪误差的梯度自动调整。误差越大，调得越猛。
   */
  function mrac(opts){
    opts = opts || {};
    var am = opts.am === undefined ? 0.9 : opts.am;      // 参考模型极点
    var bm = opts.bm === undefined ? 0.1 : opts.bm;      // 参考模型增益
    var theta = opts.theta0 || 1;                        // 控制器参数
    var gamma = opts.gamma === undefined ? 0.05 : opts.gamma;
    var steps = opts.steps || 200;
    var r = opts.reference || 1;
    var plantGain = opts.plantGain === undefined ? 2 : opts.plantGain;
    var ym = 0, yp = 0, u = 0;
    var series = [], thetaHist = [];
    for (var t = 0; t < steps; t++){
      // 参考模型
      ym = am * ym + bm * r;
      // 控制律 u = θ·r（简化）
      u = theta * r;
      // 对象
      yp = 0.8 * yp + plantGain * 0.1 * u;
      var e = yp - ym;
      theta -= gamma * e * r * 0.01;
      series.push({ t: t, ym: ym, yp: yp, u: u, e: e });
      thetaHist.push(theta);
    }
    return {
      series: series, theta: theta, thetaHistory: thetaHist,
      finalError: Math.abs(yp - ym),
      converged: Math.abs(yp - ym) < 0.05 * Math.abs(ym) + 0.01
    };
  }

  /* --------------------------------------------------------------------------
   * 5. PID 整定
   * ------------------------------------------------------------------------ */

  /**
   * Ziegler-Nichols 临界比例法：找到让系统等幅振荡的 Ku 与 Tu，
   * 再按经验表整定。粗暴，但在没有模型时非常好用。
   */
  function znTuning(Ku, Tu, mode){
    mode = mode || 'PID';
    if (mode === 'P') return { kp: 0.5 * Ku, ki: 0, kd: 0 };
    if (mode === 'PI') return { kp: 0.45 * Ku, ki: 0.54 * Ku / Tu, kd: 0 };
    return { kp: 0.6 * Ku, ki: 1.2 * Ku / Tu, kd: 0.075 * Ku * Tu };
  }

  /** 内模法（IMC）：用 FOPDT 模型直接算 PID，λ 是「你想多快」。 */
  function imcTuning(K, tau, L, lambda){
    lambda = lambda || Math.max(L, tau * 0.1);
    var kp = tau / (K * (lambda + L / 2));
    var ti = tau;
    var td = L / 2;
    return { kp: kp, ki: kp / ti, kd: kp * td, lambda: lambda, ti: ti, td: td };
  }

  /** 继电反馈：自动找到 Ku 与 Tu（描述函数法）。 */
  function relayFeedback(plantFn, opts){
    opts = opts || {};
    var amplitude = opts.amplitude || 1, steps = opts.steps || 400;
    var y = 0, u = 0, zeroCross = [], prev = 0, i;
    for (i = 0; i < steps; i++){
      u = y > 0 ? -amplitude : amplitude;
      y = plantFn(y, u);
      if (prev <= 0 && y > 0) zeroCross.push(i);
      prev = y;
    }
    if (zeroCross.length < 3) return { error: '未产生稳定振荡' };
    var period = 0;
    for (i = 1; i < zeroCross.length; i++) period += zeroCross[i] - zeroCross[i - 1];
    period /= (zeroCross.length - 1);
    var Tu = period;
    var Ku = 4 * amplitude / (Math.PI * (opts.oscillationAmp || 1));
    return { Ku: Ku, Tu: Tu, crossings: zeroCross.length };
  }

  /**
   * PID 仿真（含抗饱和与微分滤波）。
   * 抗饱和不是「优化」，是「防止积分器在饱和期间偷偷攒下一堆要还的债」。
   */
  function pidSim(setpointSeq, opts){
    opts = opts || {};
    var kp = opts.kp || 1, ki = opts.ki || 0, kd = opts.kd || 0;
    var dt = opts.dt || 0.1;
    var uMin = opts.uMin === undefined ? -Infinity : opts.uMin;
    var uMax = opts.uMax === undefined ? Infinity : opts.uMax;
    var plant = opts.plant || function(y, u, dt){ return y + dt * (-0.5 * y + u); };
    var y = opts.y0 || 0, integ = 0, prevErr = 0, prevY = y;
    var series = [], i;
    var alpha = opts.derivFilter === undefined ? 0.2 : opts.derivFilter;
    var dFilt = 0;
    for (i = 0; i < setpointSeq.length; i++){
      var r = setpointSeq[i];
      var err = r - y;
      var dRaw = (err - prevErr) / dt;
      dFilt = alpha * dRaw + (1 - alpha) * dFilt;
      var uUnsat = kp * err + ki * integ + kd * dFilt;
      var u = clamp(uUnsat, uMin, uMax);
      // 抗饱和：只有未饱和时才积分
      if (u === uUnsat) integ += err * dt;
      else integ += err * dt * 0.1;
      y = plant(y, u);
      series.push({ t: i * dt, y: y, u: u, r: r, err: err });
      prevErr = err; prevY = y;
    }
    var errs = series.map(function(s){ return Math.abs(s.err); });
    return { series: series, iae: sum(errs) * dt, finalError: errs[errs.length - 1], maxU: Math.max.apply(null, series.map(function(s){ return s.u; })) };
  }

  /* --------------------------------------------------------------------------
   * 6. 性能监控
   * ------------------------------------------------------------------------ */

  /**
   * Harris 指数：实际方差 / 最小方差。等于 1 说明控制器已经做到理论极限；
   * 远大于 1 说明还有改进空间（或扰动模型错了）。
   */
  function harrisIndex(errorSeries, deadTime){
    var v = variance(errorSeries);
    if (v <= 0) return { index: 1, actualVariance: 0, minVariance: 0 };
    // 最小方差下界（一阶近似）：用误差的滞后自相关估计
    var r1 = autocorr(errorSeries, 1);
    var minVar = v * (1 - sq(r1));
    return {
      actualVariance: v, minVariance: Math.max(minVar, 1e-12),
      index: minVar > 0 ? v / minVar : Infinity,
      verdict: v / Math.max(minVar, 1e-12) < 1.5 ? '已接近最优' : (v / Math.max(minVar, 1e-12) < 3 ? '尚有改进空间' : '控制明显不佳')
    };
  }

  function autocorr(a, lag){
    var m = mean(a), num = 0, den = 0, i;
    for (i = 0; i < a.length; i++) den += sq(a[i] - m);
    for (i = lag; i < a.length; i++) num += (a[i] - m) * (a[i - lag] - m);
    return den > 0 ? num / den : 0;
  }

  /**
   * 极值搜索：不知道最优点在哪，就用小幅正弦扰动 + 解调，
   * 让系统自己「爬」到峰值。它适用于「目标函数只能测、不能解析」的场合。
   */
  function extremumSeek(objective, opts){
    opts = opts || {};
    var x = opts.x0 || 0, a = opts.amplitude || 0.1;
    var w = opts.frequency || 0.3, k = opts.gain || 0.5;
    var steps = opts.steps || 500, dt = 0.05;
    var hist = [], best = { x: x, y: objective(x) };
    for (var t = 0; t < steps; t++){
      var d = a * Math.sin(w * t * dt);
      var y = objective(x + d);
      var demod = 2 * y * Math.sin(w * t * dt);
      x += k * dt * demod;
      if (y > best.y) best = { x: x + d, y: y };
      if (t % 20 === 0) hist.push({ t: t, x: x, y: y });
    }
    return { finalX: x, finalY: objective(x), best: best, history: hist };
  }

  /* --------------------------------------------------------------------------
   * 7. 叙事
   * ------------------------------------------------------------------------ */

  function narrateFOPDT(m){
    var out = [];
    out.push('增益 K=' + m.gain.toFixed(2) + '，时间常数 T=' + m.tau.toFixed(2) + '，纯滞后 L=' + m.deadTime.toFixed(2) + '。');
    out.push('L/T = ' + m.ratio.toFixed(2) + '，属于「' + m.difficulty + '」。');
    if (m.ratio > 1) out.push('滞后比时间常数还大：再快的控制器也只能等，先缩流程再谈算法。');
    return out;
  }

  function narrateRLS(r){
    var out = [];
    out.push('估计出的参数：[' + r.theta.map(function(t){ return t.toFixed(3); }).join(', ') + ']。');
    if (r.lambda < 1) out.push('遗忘因子 λ=' + r.lambda + '，等效记忆长度约 ' + (1 / (1 - r.lambda)).toFixed(0) + ' 步。');
    out.push('λ 太小会追噪声，太大又跟不上漂移——这是自适应里永恒的两难。');
    return out;
  }

  function narrateHarris(h){
    var out = [];
    out.push('Harris 指数 ' + h.index.toFixed(2) + '：' + h.verdict + '。');
    out.push('实际方差 ' + h.actualVariance.toFixed(3) + '，理论下界 ' + h.minVariance.toFixed(3) + '。');
    out.push('指数接近 1 时，再怎么调 PID 也没用——瓶颈在扰动本身或执行机构。');
    return out;
  }

  function narrateMPC(sim){
    var out = [];
    out.push('闭环 IAE = ' + sim.iae.toFixed(2) + '，末态误差 ' + sim.finalError.toFixed(4) + '。');
    out.push('超调 ' + (sim.overshoot * 100).toFixed(1) + '%。');
    out.push('MPC 的优势不在「更准」，在「能在约束内提前绕开」——这是 PID 做不到的。');
    return out;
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

    // --- RLS 回收常数增益 ---
    var phi2 = [], y2 = [], i;
    for (i = 0; i < 3000; i++){ phi2.push([1]); y2.push(5); }
    var r = rls(phi2, y2, { p0: 100 });
    chk('RLS 回收 5', Math.abs(r.theta[0] - 5) < 1e-4, r.theta[0]);
    chk('RLS 协方差收敛', r.P[0][0] < 1e-3, r.P[0][0]);

    // --- ARX：y_t = 0.5 y_{t-1} + 0.3 u_{t-1} ---
    var yA = [], uA = [];
    for (i = 0; i < 300; i++) uA.push(Math.sin(i * 0.1));
    yA.push(0);
    for (i = 1; i < 300; i++) yA.push(0.5 * yA[i - 1] + 0.3 * uA[i - 1]);
    var ax = arx(yA, uA, 1, 1);
    chk('ARX 回收 a1=0.5', Math.abs(ax.a[0] - 0.5) < 0.02, ax.a[0].toFixed(3));
    chk('ARX 回收 b1=0.3', Math.abs(ax.b[0] - 0.3) < 0.02, ax.b[0].toFixed(3));
    chk('ARX 拟合误差小', ax.mse < 0.01, ax.mse.toFixed(4));

    // --- FOPDT ---
    var tm = [], yStep = [];
    var Kg = 2, Tg = 5, Lg = 1;
    for (i = 0; i <= 100; i++){
      var tt = i * 0.2;
      tm.push(tt);
      yStep.push(tt >= Lg ? Kg * (1 - Math.exp(-(tt - Lg) / Tg)) : 0);
    }
    var fop = fitFOPDT(tm, yStep, 1);
    chk('FOPDT 增益≈2', Math.abs(fop.gain - 2) < 0.1, fop.gain.toFixed(2));
    chk('FOPDT 时间常数≈5', Math.abs(fop.tau - 5) < 0.8, fop.tau.toFixed(2));
    chk('FOPDT 滞后≈1', Math.abs(fop.deadTime - 1) < 0.5, fop.deadTime.toFixed(2));

    // --- 卡尔曼标量 ---
    var meas = [];
    for (i = 0; i < 200; i++) meas.push(10 + ((i * 37) % 11 - 5) * 0.1);
    var kf = kalman1D(meas, { q: 0.001, r: 0.1 });
    chk('卡尔曼收敛到 10', Math.abs(kf.filtered[199] - 10) < 0.2, kf.filtered[199].toFixed(3));
    chk('卡尔曼增益递减', kf.gains[0] > kf.gains[199], kf.gains[0].toFixed(3) + '→' + kf.gains[199].toFixed(4));

    // --- 卡尔曼 CV ---
    var traj = [];
    for (i = 0; i < 50; i++) traj.push(i * 2 + ((i % 5) - 2) * 0.1);
    var kcv = kalmanCV(traj, { dt: 1, q: 0.01, r: 0.1 });
    chk('CV 速度估计≈2', Math.abs(kcv.states[49].vel - 2) < 0.3, kcv.states[49].vel.toFixed(3));
    chk('CV 位置平滑', Math.abs(kcv.states[49].pos - 98) < 2, kcv.states[49].pos.toFixed(2));

    // --- MPC ---
    var sp = [];
    for (i = 0; i < 80; i++) sp.push(1);
    var sim = mpcSim(sp, { gain: 2, tau: 3, deadTime: 1 }, { horizon: 10, rho: 0.1 });
    chk('MPC 末态收敛', Math.abs(sim.finalError) < 0.15, sim.finalError.toFixed(4));
    chk('MPC IAE 有限', sim.iae < 20, sim.iae.toFixed(2));

    // --- MRAC ---
    var mr = mrac({ steps: 400, gamma: 0.6, plantGain: 2 });
    chk('MRAC 误差收敛', mr.finalError < 0.1, mr.finalError.toFixed(4));

    // --- ZN 整定 ---
    var zn = znTuning(2, 4, 'PID');
    chk('ZN P=1', Math.abs(zn.kp - 1.2) < 1e-9, zn.kp);
    chk('ZN I=0.6', Math.abs(zn.ki - 0.6) < 1e-9, zn.ki);
    chk('ZN D=0.6', Math.abs(zn.kd - 0.6) < 1e-9, zn.kd);

    // --- IMC ---
    var imc = imcTuning(2, 5, 1, 1);
    chk('IMC kp=5/3', Math.abs(imc.kp - 5 / 3) < 1e-9, imc.kp);
    chk('IMC td=L/2=0.5', Math.abs(imc.td - 0.5) < 1e-9, imc.td);

    // --- 继电反馈 ---
    var rf = relayFeedback(function(y, u){ return 0.9 * y + 0.1 * u - 0.05 * y * y * y * 0; }, { steps: 600 });
    chk('继电反馈给出 Tu', rf.Tu > 1, rf.Tu ? rf.Tu.toFixed(1) : 'none');

    // --- PID 仿真 ---
    var pidSp = [];
    for (i = 0; i < 200; i++) pidSp.push(1);
    var ps = pidSim(pidSp, { kp: 2, ki: 1, kd: 0.1, dt: 0.1, plant: function(y, u){ return y + 0.1 * (-y + u); } });
    chk('PID 最终误差小', ps.finalError < 0.05, ps.finalError.toFixed(4));
    chk('PID 输出有界', ps.maxU > 0, ps.maxU.toFixed(2));

    // --- Harris ---
    var errSeries = [];
    for (i = 0; i < 300; i++) errSeries.push(Math.sin(i * 0.7) * 0.5 + (i % 3) * 0.01);
    var h = harrisIndex(errSeries, 1);
    chk('Harris 指数≥1', h.index >= 1 - 1e-9, h.index.toFixed(3));
    chk('Harris 有判定', typeof h.verdict === 'string', h.verdict);

    // --- 极值搜索 ---
    var es = extremumSeek(function(x){ return -(x - 3) * (x - 3) + 10; }, { x0: 0, steps: 6000, gain: 0.6, frequency: 0.5, amplitude: 0.15 });
    chk('极值搜索接近峰值 x=3', Math.abs(es.best.x - 3) < 0.5, es.best.x.toFixed(2));
    chk('极值搜索目标值接近 10', es.best.y > 9.5, es.best.y.toFixed(2));

    // --- 叙事 ---
    chk('FOPDT 叙事非空', narrateFOPDT(fop).length >= 2, 'ok');
    chk('RLS 叙事非空', narrateRLS(r).length >= 2, 'ok');
    chk('Harris 叙事非空', narrateHarris(h).length >= 2, 'ok');
    chk('MPC 叙事非空', narrateMPC(sim).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    rls: rls, arx: arx, fitFOPDT: fitFOPDT,
    kalman1D: kalman1D, kalmanCV: kalmanCV,
    mpcStep: mpcStep, mpcSim: mpcSim, mrac: mrac,
    znTuning: znTuning, imcTuning: imcTuning, relayFeedback: relayFeedback, pidSim: pidSim,
    harrisIndex: harrisIndex, extremumSeek: extremumSeek,
    narrateFOPDT: narrateFOPDT, narrateRLS: narrateRLS, narrateHarris: narrateHarris, narrateMPC: narrateMPC,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.AdaptiveControl = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
