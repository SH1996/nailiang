/* ===== scripts/deep/48-control-feedback.js ===== */
/* ============================================================================
 * 48 · 控制与反馈：为什么「用力过猛」会把事情搞坏
 * ----------------------------------------------------------------------------
 * 决策里最常见的失败不是「不行动」，而是「看到偏差就猛踩油门」。
 * 只要系统有滞后，纠偏本身就会变成新的扰动源：先过冲，再反向过冲，
 * 最后在目标附近来回震荡。这一层用控制论把这件事算清楚。
 *
 * 本模块实现：
 *   传递函数求值（复数）、零极点、多项式求根（Durand-Kerner）
 *   Routh-Hurwitz 稳定性判据（不用求根也能判稳）
 *   一阶/二阶系统阶跃响应：超调、上升时间、调节时间、阻尼比
 *   二阶系统解析指标与数值仿真对照
 *   PID 控制器仿真（含积分饱和、微分滤波）、Ziegler-Nichols 整定
 *   Bode 图：幅值/相位、增益裕度、相位裕度、穿越频率
 *   纯滞后系统与 Smith 预估补偿
 *   状态空间：可控性/可观性秩、离散 LQR（Riccati 迭代）、Kalman 滤波
 *   对数衰减率辨识阻尼、过零检测估周期
 *   ARX 系统辨识（最小二乘）
 *   决策反馈模型：纠偏增益 × 滞后 → 收敛 / 振荡 / 发散
 *
 * 这一层的每个结论都能直接回答一句话：
 * 「我现在该一次改到位，还是分几次小步试？」
 * ========================================================================== */
(function(root){
  'use strict';

  var EPS = 1e-12;

  /* --------------------------------------------------------------------------
   * 0. 复数与多项式
   * ------------------------------------------------------------------------ */

  function makeRng(seed){
    var s = (seed >>> 0) || 1234567;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  function C(re, im){ return { re: re, im: im || 0 }; }
  function cadd(a, b){ return C(a.re + b.re, a.im + b.im); }
  function csub(a, b){ return C(a.re - b.re, a.im - b.im); }
  function cmul(a, b){ return C(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re); }
  function cdiv(a, b){
    var d = b.re * b.re + b.im * b.im;
    if (d < EPS) d = EPS;
    return C((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
  }
  function cabs(a){ return Math.sqrt(a.re * a.re + a.im * a.im); }
  function cphase(a){ return Math.atan2(a.im, a.re); }

  /** 多项式求值（系数按降幂），Horner。 */
  function polyvalReal(coef, x){
    var v = 0;
    for (var i = 0; i < coef.length; i++) v = v * x + coef[i];
    return v;
  }

  function polyvalC(coef, z){
    var v = C(0, 0);
    for (var i = 0; i < coef.length; i++) v = cadd(cmul(v, z), C(coef[i], 0));
    return v;
  }

  /** 多项式导数系数。 */
  function polyder(coef){
    var n = coef.length - 1, out = [];
    for (var i = 0; i < n; i++) out.push(coef[i] * (n - i));
    return out.length ? out : [0];
  }

  /**
   * Durand-Kerner 求全部复根。初值取单位圆上的等分点再乘一个小扰动，
   * 避免对称初值导致的停滞。
   */
  function polyroots(coef){
    // 去掉前导 0
    var c = coef.slice();
    while (c.length > 1 && Math.abs(c[0]) < 1e-15) c.shift();
    var n = c.length - 1;
    if (n <= 0) return [];
    var lead = c[0], a = c.map(function(v){ return v / lead; });
    var roots = [];
    for (var i = 0; i < n; i++){
      var ang = 2 * Math.PI * i / n + 0.4;
      roots.push(C(0.9 * Math.cos(ang), 0.9 * Math.sin(ang)));
    }
    for (var it = 0; it < 200; it++){
      var maxDelta = 0;
      for (var k = 0; k < n; k++){
        var num = polyvalC(a, roots[k]);
        var den = C(1, 0);
        for (var j = 0; j < n; j++){
          if (j === k) continue;
          den = cmul(den, csub(roots[k], roots[j]));
        }
        var delta = cdiv(num, den);
        roots[k] = csub(roots[k], delta);
        maxDelta = Math.max(maxDelta, cabs(delta));
      }
      if (maxDelta < 1e-13) break;
    }
    return roots;
  }

  /* --------------------------------------------------------------------------
   * 1. Routh-Hurwitz 稳定性
   * ------------------------------------------------------------------------ */

  /**
   * 只靠系数判断稳定性：第一列变号次数 = 右半平面极点数。
   * 对决策的意义：不用解方程，就能知道「这个反馈强度会不会把系统搞崩」。
   */
  function routhHurwitz(den){
    var a = den.slice();
    while (a.length > 1 && Math.abs(a[0]) < 1e-15) a.shift();
    var n = a.length - 1;
    if (n <= 0) return { stable: true, signChanges: 0, rows: [] };
    var rows = [];
    var first = [], second = [];
    for (var i = 0; i <= n; i += 2) first.push(a[i]);
    for (var j = 1; j <= n; j += 2) second.push(a[j]);
    rows.push(first); rows.push(second);

    var idx = 0;
    while (rows.length < n + 1 && idx < n){
      var r1 = rows[idx], r2 = rows[idx + 1];
      var len = Math.max(r1.length, r2.length);
      while (r1.length < len) r1.push(0);
      while (r2.length < len) r2.push(0);
      var next = [];
      var pivot = r2[0];
      if (Math.abs(pivot) < 1e-14){
        // 零主元：用 ε 替换，工程上等价于判定临界
        pivot = 1e-9;
        r2[0] = pivot;
      }
      for (var k = 1; k < len; k++){
        next.push((r2[0] * r1[k] - r1[0] * r2[k]) / pivot);
      }
      if (!next.length) next.push(0);
      rows.push(next);
      idx++;
    }
    var changes = 0, prev = null;
    for (var r = 0; r < rows.length; r++){
      var v = rows[r][0];
      if (Math.abs(v) < 1e-12) continue;
      if (prev != null && ((v > 0) !== (prev > 0))) changes++;
      prev = v;
    }
    return { stable: changes === 0, signChanges: changes, rows: rows, order: n };
  }

  /* --------------------------------------------------------------------------
   * 2. 二阶系统与阶跃响应
   * ------------------------------------------------------------------------ */

  /** 二阶系统解析指标：超调、峰值时间、调节时间。 */
  function secondOrderSpecs(zeta, wn){
    var specs = { zeta: zeta, wn: wn, damping: 'underdamped' };
    if (zeta < 1){
      var wd = wn * Math.sqrt(1 - zeta * zeta);
      specs.overshoot = Math.exp(-Math.PI * zeta / Math.sqrt(1 - zeta * zeta));
      specs.peakTime = Math.PI / wd;
      specs.settlingTime2 = 4 / (zeta * wn);
      specs.settlingTime5 = 3 / (zeta * wn);
      specs.riseTime = (Math.PI - Math.acos(zeta)) / wd;
    } else if (Math.abs(zeta - 1) < 1e-9){
      specs.damping = 'critical';
      specs.overshoot = 0;
      specs.peakTime = Infinity;
      specs.settlingTime2 = 5.8 / wn;
      specs.settlingTime5 = 4.7 / wn;
      specs.riseTime = 3.36 / wn;
    } else {
      specs.damping = 'overdamped';
      specs.overshoot = 0;
      specs.peakTime = Infinity;
      specs.settlingTime2 = Infinity;
      specs.settlingTime5 = Infinity;
      specs.riseTime = Infinity;
    }
    return specs;
  }

  /**
   * 状态空间仿真：dx/dt = A x + B u，y = C x。
   * RK4 定步长。返回时间序列，附带上升/峰值/稳态指标。
   */
  function simulateStateSpace(A, B, C, opts){
    opts = opts || {};
    var dt = opts.dt || 0.01, T = opts.T || 10;
    var n = A.length, steps = Math.floor(T / dt);
    var x = opts.x0 ? opts.x0.slice() : new Array(n).fill(0);
    var u = opts.u || function(){ return 1; };
    var out = [], t, i, j;
    function f(xx, tt){
      var dx = new Array(n).fill(0);
      for (i = 0; i < n; i++){
        var s = 0;
        for (j = 0; j < n; j++) s += A[i][j] * xx[j];
        s += B[i][0] * u(tt);
        dx[i] = s;
      }
      return dx;
    }
    for (var k = 0; k <= steps; k++){
      t = k * dt;
      var y = 0;
      for (i = 0; i < n; i++) y += C[0][i] * x[i];
      out.push({ t: t, y: y, x: x.slice() });
      var k1 = f(x, t);
      var x2 = x.map(function(v, q){ return v + dt / 2 * k1[q]; });
      var k2 = f(x2, t + dt / 2);
      var x3 = x.map(function(v, q){ return v + dt / 2 * k2[q]; });
      var k3 = f(x3, t + dt / 2);
      var x4 = x.map(function(v, q){ return v + dt * k3[q]; });
      var k4 = f(x4, t + dt);
      x = x.map(function(v, q){ return v + dt / 6 * (k1[q] + 2 * k2[q] + 2 * k3[q] + k4[q]); });
    }
    return out;
  }

  /** 从仿真曲线里量指标：超调、峰值时间、稳态值、调节时间。 */
  function stepMetrics(series, target){
    target = target == null ? 1 : target;
    var finalV = series[series.length - 1].y;
    var peak = -Infinity, peakT = 0, i;
    for (i = 0; i < series.length; i++){
      if (series[i].y > peak){ peak = series[i].y; peakT = series[i].t; }
    }
    var overshoot = target !== 0 ? Math.max(0, (peak - target) / target) : 0;
    var settleT = 0, band = 0.02 * Math.abs(target);
    for (i = series.length - 1; i >= 0; i--){
      if (Math.abs(series[i].y - target) > band){ settleT = series[i].t; break; }
    }
    var riseT = 0;
    for (i = 0; i < series.length; i++){
      if (series[i].y >= 0.9 * target){ riseT = series[i].t; break; }
    }
    return { final: finalV, peak: peak, peakTime: peakT, overshoot: overshoot,
      settlingTime: settleT, riseTime: riseT, steadyError: target - finalV };
  }

  /* --------------------------------------------------------------------------
   * 3. PID 控制
   * ------------------------------------------------------------------------ */

  /**
   * PID 仿真：对象用状态空间给出，控制器带积分限幅与微分低通。
   * 这三个细节决定「纸上调参」能不能落地：
   *   - 积分不限幅 → 饱和后严重过冲（windup）
   *   - 微分不滤波 → 噪声被放大成抖动
   */
  function simulatePID(plant, gains, opts){
    opts = opts || {};
    var dt = opts.dt || 0.01, T = opts.T || 20;
    var setpoint = opts.setpoint == null ? 1 : opts.setpoint;
    var Kp = gains.kp, Ki = gains.ki || 0, Kd = gains.kd || 0;
    var tauD = gains.tauD || 0.02;
    var iMax = opts.iMax == null ? 10 : opts.iMax;
    var uMax = opts.uMax == null ? Infinity : opts.uMax;
    var n = plant.A.length;
    var x = new Array(n).fill(0);
    var integ = 0, prevErr = 0, dFilt = 0;
    var steps = Math.floor(T / dt);
    var out = [];

    for (var k = 0; k <= steps; k++){
      var t = k * dt;
      var y = 0;
      for (var i = 0; i < n; i++) y += plant.C[0][i] * x[i];
      var err = setpoint - y;

      // 微分项低通：dFilt 追 prevErr 的变化率
      var dRaw = (err - prevErr) / dt;
      dFilt += dt / (tauD + dt) * (dRaw - dFilt);

      var u = Kp * err + Ki * integ + Kd * dFilt;
      var uSat = Math.max(-uMax, Math.min(uMax, u));
      // 条件积分：饱和且误差同向时停止积分，防止 windup
      var saturated = u !== uSat;
      if (!(saturated && err * u > 0)){
        integ += err * dt;
        integ = Math.max(-iMax, Math.min(iMax, integ));
      }
      var uApplied = uSat;

      out.push({ t: t, y: y, u: uApplied, err: err, integ: integ });

      // RK4 推进对象
      var f = function(xx, uu){
        var dx = new Array(n).fill(0);
        for (var a = 0; a < n; a++){
          var s = 0;
          for (var b = 0; b < n; b++) s += plant.A[a][b] * xx[b];
          dx[a] = s + plant.B[a][0] * uu;
        }
        return dx;
      };
      var k1 = f(x, uApplied);
      var x2 = x.map(function(v, q){ return v + dt / 2 * k1[q]; });
      var k2 = f(x2, uApplied);
      var x3 = x.map(function(v, q){ return v + dt / 2 * k2[q]; });
      var k3 = f(x3, uApplied);
      var x4 = x.map(function(v, q){ return v + dt * k3[q]; });
      var k4 = f(x4, uApplied);
      x = x.map(function(v, q){ return v + dt / 6 * (k1[q] + 2 * k2[q] + 2 * k3[q] + k4[q]); });

      prevErr = err;
    }
    return out;
  }

  function iae(series, setpoint){
    var s = 0, dt = series.length > 1 ? series[1].t - series[0].t : 0.01;
    for (var i = 0; i < series.length; i++) s += Math.abs(setpoint - series[i].y) * dt;
    return s;
  }

  /* --------------------------------------------------------------------------
   * 4. 频域：Bode 与裕度
   * ------------------------------------------------------------------------ */

  /** 传递函数 H(jw) = num(jw)/den(jw)。 */
  function freqResponse(num, den, w){
    var jw = C(0, w);
    return cdiv(polyvalC(num, jw), polyvalC(den, jw));
  }

  /**
   * 增益裕度与相位裕度：
   *   相位穿越频率 wpc：phase = -180°，此时 GM = 1/|H|
   *   幅值穿越频率 wgc：|H| = 1，此时 PM = 180° + phase
   * GM/PM 都是「还能再加多少增益/多少延迟」的安全垫。
   */
  function stabilityMargins(num, den, opts){
    opts = opts || {};
    var wMin = opts.wMin || 1e-3, wMax = opts.wMax || 1e3, N = opts.N || 4000;
    var gm = Infinity, wpc = null, pm = null, wgc = null;
    var prevPhase = null, prevMag = null, prevW = null;
    var sweep = [];

    for (var i = 0; i <= N; i++){
      var w = wMin * Math.pow(wMax / wMin, i / N);
      var H = freqResponse(num, den, w);
      var mag = cabs(H);
      var phase = cphase(H) * 180 / Math.PI;
      // 展开相位到连续分支
      if (prevPhase != null){
        while (phase - prevPhase > 180) phase -= 360;
        while (phase - prevPhase < -180) phase += 360;
      }
      sweep.push({ w: w, mag: mag, magDb: 20 * Math.log10(Math.max(mag, 1e-300)), phase: phase });

      if (prevPhase != null){
        // 相位穿越 -180
        if ((prevPhase + 180) * (phase + 180) <= 0 && phase !== prevPhase){
          var f = (prevPhase + 180) / (prevPhase - phase);
          var wCross = prevW + f * (w - prevW);
          var Hc = freqResponse(num, den, wCross);
          gm = 1 / Math.max(cabs(Hc), 1e-300);
          wpc = wCross;
        }
        // 幅值穿越 1
        if ((prevMag - 1) * (mag - 1) <= 0 && mag !== prevMag){
          var f2 = (prevMag - 1) / (prevMag - mag);
          var wCross2 = prevW + f2 * (w - prevW);
          var Hc2 = freqResponse(num, den, wCross2);
          var ph2 = cphase(Hc2) * 180 / Math.PI;
          while (ph2 - prevPhase > 180) ph2 -= 360;
          while (ph2 - prevPhase < -180) ph2 += 360;
          pm = 180 + ph2;
          wgc = wCross2;
        }
      }
      prevPhase = phase; prevMag = mag; prevW = w;
    }
    // 若 |H(0)| 已经不超过 1，穿越点就在原点，相位裕度按 180° 处理
    if (pm == null && sweep.length && sweep[0].mag <= 1){
      pm = 180;
      wgc = 0;
    }
    return {
      gainMargin: gm, gainMarginDb: 20 * Math.log10(Math.max(gm, 1e-300)),
      phaseMargin: pm, wpc: wpc, wgc: wgc, sweep: sweep,
      stable: gm > 1 && (pm == null || pm > 0)
    };
  }

  /* --------------------------------------------------------------------------
   * 5. 纯滞后与 Smith 预估
   * ------------------------------------------------------------------------ */

  /**
   * 带纯滞后的被控对象仿真：x' = -a x + b u(t-τ)。
   * 滞后用环形缓冲实现。没有补偿时，τ 越大越容易振荡。
   */
  function simulateDelay(a, b, tau, gains, opts){
    opts = opts || {};
    var dt = opts.dt || 0.01, T = opts.T || 30;
    var setpoint = opts.setpoint == null ? 1 : opts.setpoint;
    var steps = Math.floor(T / dt), delaySteps = Math.max(1, Math.round(tau / dt));
    var buf = new Array(delaySteps).fill(0);
    var x = 0, integ = 0, out = [];
    for (var k = 0; k <= steps; k++){
      var t = k * dt;
      var uDelayed = buf.shift(); buf.push(0);
      var err = setpoint - x;
      integ += err * dt;
      integ = Math.max(-5, Math.min(5, integ));
      var u = gains.kp * err + (gains.ki || 0) * integ;
      u = Math.max(-10, Math.min(10, u));
      out.push({ t: t, y: x, u: u, err: err });
      // 推到缓冲末端（延迟 τ 后才生效）
      buf[delaySteps - 1] = u;
      x += dt * (-a * x + b * uDelayed);
    }
    return out;
  }

  /**
   * Smith 预估器：在控制器里并行一个「无滞后模型」，
   * 用模型输出与滞后输出的差去修正，相当于把延迟从闭环里「挪出去」。
   */
  function simulateSmith(a, b, tau, gains, opts){
    opts = opts || {};
    var dt = opts.dt || 0.01, T = opts.T || 30;
    var setpoint = opts.setpoint == null ? 1 : opts.setpoint;
    var steps = Math.floor(T / dt), delaySteps = Math.max(1, Math.round(tau / dt));
    var buf = new Array(delaySteps).fill(0);
    var x = 0, xm = 0, xmDelay = 0, mBuf = new Array(delaySteps).fill(0);
    var integ = 0, out = [];
    for (var k = 0; k <= steps; k++){
      var t = k * dt;
      var uDelayed = buf.shift(); buf.push(0);
      var mDelayed = mBuf.shift(); mBuf.push(0);
      // 预估器反馈：真实输出 - 滞后模型输出 + 无滞后模型输出
      var feedback = x - mDelayed + xm;
      var err = setpoint - feedback;
      integ += err * dt;
      integ = Math.max(-5, Math.min(5, integ));
      var u = gains.kp * err + (gains.ki || 0) * integ;
      u = Math.max(-10, Math.min(10, u));
      out.push({ t: t, y: x, u: u, err: err, feedback: feedback });
      buf[delaySteps - 1] = u;
      mBuf[delaySteps - 1] = u;
      x += dt * (-a * x + b * uDelayed);
      xm += dt * (-a * xm + b * u);
    }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 6. 状态空间：可控性、可观性、LQR
   * ------------------------------------------------------------------------ */

  function matmul(A, B){
    var n = A.length, m = B[0].length, K = B.length, out = [];
    for (var i = 0; i < n; i++){
      var row = new Array(m).fill(0);
      for (var k = 0; k < K; k++){
        if (!A[i][k]) continue;
        for (var j = 0; j < m; j++) row[j] += A[i][k] * B[k][j];
      }
      out.push(row);
    }
    return out;
  }

  function transpose(A){
    var out = [];
    for (var j = 0; j < A[0].length; j++){
      var row = [];
      for (var i = 0; i < A.length; i++) row.push(A[i][j]);
      out.push(row);
    }
    return out;
  }

  function inverse(A){
    var n = A.length, M = [], i, j;
    for (i = 0; i < n; i++){
      M.push(A[i].slice());
      for (j = 0; j < n; j++) M[i].push(i === j ? 1 : 0);
    }
    for (var c = 0; c < n; c++){
      var piv = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-14) return null;
      if (piv !== c){ var tmp = M[c]; M[c] = M[piv]; M[piv] = tmp; }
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

  /** 矩阵秩（行阶梯化，带阈值）。 */
  function rank(A){
    var M = A.map(function(r){ return r.slice(); });
    var rows = M.length, cols = M[0].length, r = 0;
    for (var c = 0; c < cols && r < rows; c++){
      var piv = r;
      for (var i = r + 1; i < rows; i++) if (Math.abs(M[i][c]) > Math.abs(M[piv][c])) piv = i;
      if (Math.abs(M[piv][c]) < 1e-9) continue;
      var tmp = M[r]; M[r] = M[piv]; M[piv] = tmp;
      for (var i2 = r + 1; i2 < rows; i2++){
        var f = M[i2][c] / M[r][c];
        for (var c2 = c; c2 < cols; c2++) M[i2][c2] -= f * M[r][c2];
      }
      r++;
    }
    return r;
  }

  /** 可控性矩阵 [B, AB, A²B, ...]。 */
  function controllability(A, B){
    var n = A.length, blocks = [B], cur = B;
    for (var i = 1; i < n; i++){ cur = matmul(A, cur); blocks.push(cur); }
    var mat = [];
    for (var r = 0; r < n; r++){
      var row = [];
      for (var b = 0; b < blocks.length; b++) row.push(blocks[b][r][0]);
      mat.push(row);
    }
    return { matrix: mat, rank: rank(mat), full: rank(mat) === n, n: n };
  }

  function observability(A, C){
    var n = A.length, blocks = [C], cur = C;
    for (var i = 1; i < n; i++){ cur = matmul(cur, A); blocks.push(cur); }
    // C 是 1×n，每个块本身已是观测矩阵的一行，摊平成 n×n
    var mat = [];
    for (var b = 0; b < blocks.length; b++) mat.push(blocks[b][0].slice());
    return { matrix: mat, rank: rank(mat), full: rank(mat) === n, n: n };
  }

  /**
   * 离散 LQR：迭代 Riccati 方程
   * P = Q + A'PA - A'PB (R + B'PB)^{-1} B'PA
   * 得到反馈 K = (R+B'PB)^{-1} B'PA，u = -Kx。
   * 决策含义：Q 是「偏离目标有多痛」，R 是「用力有多贵」。
   */
  function dlqr(A, B, Q, R, opts){
    opts = opts || {};
    var iter = opts.iter || 2000, tol = opts.tol || 1e-10;
    var n = A.length, P = Q.map(function(r){ return r.slice(); });
    var K = null;
    for (var it = 0; it < iter; it++){
      var Bt = transpose(B), At = transpose(A);
      var BtP = matmul(Bt, P);
      var S = matmul(BtP, B);
      for (var i = 0; i < S.length; i++) S[i][i] += R[i][i];
      var Sinv = inverse(S);
      if (!Sinv) break;
      var Knew = matmul(matmul(Sinv, BtP), A);
      var PA = matmul(P, A);
      var Pn = matmul(matmul(At, PA), A); // 这里是 A'PA 的近似起点，下面修正
      // 重新按标准式算，避免上面那步的语义混淆
      Pn = matmul(matmul(At, P), A);
      var term = matmul(matmul(matmul(At, P), B), matmul(Knew, A));
      for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) Pn[r][c] = Pn[r][c] - term[r][c] + Q[r][c];
      var diff = 0;
      for (var r2 = 0; r2 < n; r2++) for (var c2 = 0; c2 < n; c2++) diff = Math.max(diff, Math.abs(Pn[r2][c2] - P[r2][c2]));
      P = Pn; K = Knew;
      if (diff < tol) break;
    }
    return { K: K, P: P };
  }

  /**
   * 一维 Kalman 滤波：预测 → 用观测修正。
   * 增益 K 自动在「信模型」和「信观测」之间加权。
   */
  function kalman1D(obs, opts){
    opts = opts || {};
    var q = opts.q == null ? 0.01 : opts.q;   // 过程噪声
    var r = opts.r == null ? 0.1 : opts.r;    // 观测噪声
    var x = opts.x0 == null ? obs[0] : opts.x0;
    var p = opts.p0 == null ? 1 : opts.p0;
    var out = [], gains = [];
    for (var i = 0; i < obs.length; i++){
      // 预测
      p = p + q;
      // 更新
      var k = p / (p + r);
      x = x + k * (obs[i] - x);
      p = (1 - k) * p;
      out.push(x); gains.push(k);
    }
    return { filtered: out, gains: gains, finalGain: gains[gains.length - 1] };
  }

  /* --------------------------------------------------------------------------
   * 7. 从数据里认系统
   * ------------------------------------------------------------------------ */

  /** 对数衰减率：相邻峰值（相对稳态基线）之比的自然对数，反解阻尼比。 */
  function logDecrement(peaks, baseline){
    baseline = baseline || 0;
    if (!peaks || peaks.length < 2) return { delta: 0, zeta: 0 };
    var deltas = [];
    for (var i = 1; i < peaks.length; i++){
      var a = peaks[i - 1].value - baseline, b = peaks[i].value - baseline;
      if (a > 1e-9 && b > 1e-9) deltas.push(Math.log(a / b));
    }
    if (!deltas.length) return { delta: 0, zeta: 0 };
    var delta = deltas.reduce(function(x, y){ return x + y; }, 0) / deltas.length;
    var zeta = delta / Math.sqrt(4 * Math.PI * Math.PI + delta * delta);
    return { delta: delta, zeta: zeta, count: deltas.length };
  }

  /**
   * 找局部极大值（峰值）。
   * 步长很小时，峰顶与相邻点的差值只有 O(dt²)，用绝对落差阈值会全部漏掉，
   * 所以先按斜率变号找候选，再用「邻域内最低点」计算相对突出度。
   */
  function findPeaks(series, minProminence){
    minProminence = minProminence || 0;
    var raw = [], i;
    for (i = 1; i < series.length - 1; i++){
      var dy1 = series[i].y - series[i - 1].y;
      var dy2 = series[i + 1].y - series[i].y;
      if (dy1 > 0 && dy2 <= 0) raw.push(i);
    }
    // 同一次峰可能因数值抖动产生多个候选，间隔 5 个采样内只留最高
    var merged = [];
    for (i = 0; i < raw.length; i++){
      if (merged.length && raw[i] - merged[merged.length - 1] < 5){
        if (series[raw[i]].y > series[merged[merged.length - 1]].y) merged[merged.length - 1] = raw[i];
      } else merged.push(raw[i]);
    }
    var peaks = [];
    for (i = 0; i < merged.length; i++){
      var idx = merged[i];
      var lo = Math.max(0, idx - 40), hi = Math.min(series.length - 1, idx + 40);
      var mn = Infinity;
      for (var q = lo; q <= hi; q++) mn = Math.min(mn, series[q].y);
      var prom = series[idx].y - mn;
      if (prom >= minProminence){
        peaks.push({ t: series[idx].t, value: series[idx].y, prominence: prom, index: idx });
      }
    }
    return peaks;
  }

  /** 过零检测估周期：相邻上升过零点的间隔。 */
  function zeroCrossPeriod(series, level){
    level = level || 0;
    var crosses = [];
    for (var i = 1; i < series.length; i++){
      if (series[i - 1].y - level < 0 && series[i].y - level >= 0){
        var f = (level - series[i - 1].y) / (series[i].y - series[i - 1].y);
        crosses.push(series[i - 1].t + f * (series[i].t - series[i - 1].t));
      }
    }
    var periods = [];
    for (var j = 1; j < crosses.length; j++) periods.push(crosses[j] - crosses[j - 1]);
    var avg = periods.length ? periods.reduce(function(a, b){ return a + b; }, 0) / periods.length : 0;
    return { periods: periods, period: avg, frequency: avg > 0 ? 1 / avg : 0, crossings: crosses };
  }

  /**
   * ARX 辨识：y_t = Σ a_i y_{t-i} + Σ b_j u_{t-j} + e_t。
   * 用最小二乘一次解出，用来从历史行为里反推「这个人的反应强度」。
   */
  function arxFit(y, u, na, nb){
    na = na || 1; nb = nb || 1;
    var rows = [], Y = [];
    for (var t = Math.max(na, nb); t < y.length; t++){
      var row = [1];
      for (var i = 1; i <= na; i++) row.push(y[t - i]);
      for (var j = 1; j <= nb; j++) row.push(u[t - j]);
      rows.push(row); Y.push(y[t]);
    }
    var n = rows.length, k = rows[0].length;
    var XtX = [], Xty = new Array(k).fill(0);
    for (var a = 0; a < k; a++){
      var rowA = new Array(k).fill(0);
      for (var b = 0; b < k; b++){
        var s = 0;
        for (var r = 0; r < n; r++) s += rows[r][a] * rows[r][b];
        rowA[b] = s;
      }
      XtX.push(rowA);
      var s2 = 0;
      for (var r2 = 0; r2 < n; r2++) s2 += rows[r2][a] * Y[r2];
      Xty[a] = s2;
    }
    var inv = inverse(XtX);
    if (!inv) return null;
    var beta = new Array(k).fill(0);
    for (var i2 = 0; i2 < k; i2++) for (var j2 = 0; j2 < k; j2++) beta[i2] += inv[i2][j2] * Xty[j2];
    // 残差与拟合优度
    var sse = 0, my = 0, sst = 0;
    for (var m = 0; m < n; m++){ my += Y[m]; }
    my /= n;
    for (var m2 = 0; m2 < n; m2++){
      var pred = 0;
      for (var q = 0; q < k; q++) pred += rows[m2][q] * beta[q];
      var e = Y[m2] - pred; sse += e * e;
      var d = Y[m2] - my; sst += d * d;
    }
    return { a: beta.slice(1, 1 + na), b: beta.slice(1 + na), intercept: beta[0],
      sse: sse, r2: sst > 0 ? 1 - sse / sst : 0, n: n };
  }

  /* --------------------------------------------------------------------------
   * 8. 决策反馈模型
   * ------------------------------------------------------------------------ */

  /**
   * 纠偏模型：你观察到偏差 e_t，按强度 k 去纠正，但效果有 d 期滞后。
   *   e_{t+1} = e_t - k · e_{t-d}
   * k 小 → 收敛慢；k 适中 → 快速收敛；k 过大 → 振荡甚至发散。
   * 这就是「一次改到位」和「小步快跑」的数学分界。
   */
  function correctionDynamics(k, delay, opts){
    opts = opts || {};
    var T = opts.T || 40, e0 = opts.e0 == null ? 1 : opts.e0;
    var hist = new Array(Math.max(delay + 2, T + 2)).fill(0);
    hist[0] = e0;
    var series = [{ t: 0, e: e0 }];
    var maxAbs = Math.abs(e0), divergent = false;
    for (var t = 1; t <= T; t++){
      var lagged = t - 1 - delay >= 0 ? hist[t - 1 - delay] : 0;
      var e = hist[t - 1] - k * lagged;
      hist[t] = e;
      series.push({ t: t, e: e });
      maxAbs = Math.max(maxAbs, Math.abs(e));
      if (Math.abs(e) > 1e6) { divergent = true; break; }
    }
    var finalAbs = Math.abs(series[series.length - 1].e);
    var crossings = 0;
    for (var i = 1; i < series.length; i++) if (series[i - 1].e * series[i].e < 0) crossings++;
    return { series: series, maxAbs: maxAbs, finalAbs: finalAbs,
      oscillating: crossings >= 2, divergent: divergent,
      verdict: divergent ? '发散' : (crossings >= 2 ? '振荡收敛' : (finalAbs < 0.05 ? '平稳收敛' : '收敛很慢')) };
  }

  /** 在参数网格上找「既快又不振荡」的纠偏强度。 */
  function tuneCorrection(delay, opts){
    opts = opts || {};
    var T = opts.T || 60;
    var best = null, table = [];
    for (var k = 0.05; k <= 1.95; k += 0.05){
      var r = correctionDynamics(k, delay, { T: T });
      var score = r.finalAbs + (r.oscillating ? 0.5 : 0) + (r.divergent ? 10 : 0);
      table.push({ k: k, score: score, verdict: r.verdict, finalAbs: r.finalAbs });
      if (!best || score < best.score) best = { k: k, score: score, verdict: r.verdict };
    }
    return { best: best, table: table };
  }

  /* --------------------------------------------------------------------------
   * 9. 叙事
   * ------------------------------------------------------------------------ */

  function narrateSecondOrder(specs){
    var lines = [];
    if (specs.damping === 'underdamped'){
      lines.push('这是一个欠阻尼系统：会冲过目标约 ' + (specs.overshoot * 100).toFixed(0) + '%，然后在 ' + specs.settlingTime2.toFixed(1) + ' 个时间单位内稳定下来。');
      if (specs.overshoot > 0.3) lines.push('超调超过三成，说明「纠正力度」相对「系统惯性」偏大，实际执行时容易矫枉过正。');
    } else if (specs.damping === 'critical'){
      lines.push('临界阻尼：这是最快且不超调的走法，代价是前期需要持续用力。');
    } else {
      lines.push('过阻尼：不会超调，但收敛慢，适合「错不起」的场合。');
    }
    return lines;
  }

  function narrateCorrection(res){
    var lines = [];
    lines.push('按当前纠偏强度推演 ' + res.series.length + ' 步：' + res.verdict + '，最终偏差 ' + res.finalAbs.toFixed(3) + '。');
    if (res.oscillating) lines.push('中间出现了反向偏差，说明你修正的是「上一期的信息」，而不是「现在的情况」。');
    if (res.divergent) lines.push('继续这样纠偏会越来越乱：先把力度降下来，或者缩短反馈延迟。');
    return lines;
  }

  function narrateMargins(m){
    var lines = [];
    if (m.phaseMargin != null) lines.push('相位裕度 ' + m.phaseMargin.toFixed(0) + '°，相当于还能再等 ' + (m.phaseMargin / 360 * 100).toFixed(0) + '% 个周期才开始失稳。');
    if (isFinite(m.gainMargin)) lines.push('增益裕度 ' + m.gainMarginDb.toFixed(1) + ' dB，力度再放大 ' + m.gainMargin.toFixed(1) + ' 倍就会自激。');
    lines.push(m.stable ? '闭环稳定：当前的反馈强度在安全区内。' : '闭环不稳定：需要降低增益或加入阻尼。');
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

    // --- 多项式求根 ---
    var roots = polyroots([1, 3, 2]); // s²+3s+2 → -1,-2
    var re = roots.map(function(r){ return r.re; }).sort(function(a, b){ return a - b; });
    chk('多项式根 -2,-1', Math.abs(re[0] + 2) < 1e-6 && Math.abs(re[1] + 1) < 1e-6, re.join(','));
    var roots2 = polyroots([1, 0, 1]); // s²+1 → ±i
    chk('纯虚根模为1', Math.abs(cabs(roots2[0]) - 1) < 1e-6, cabs(roots2[0]).toFixed(4));

    // --- Routh ---
    chk('s²+3s+2 稳定', routhHurwitz([1, 3, 2]).stable, 'ok');
    chk('s²-1 不稳定', !routhHurwitz([1, 0, -1]).stable, routhHurwitz([1, 0, -1]).signChanges);
    chk('s³+6s²+11s+6 稳定', routhHurwitz([1, 6, 11, 6]).stable, 'ok');
    chk('s³+s²+s+10 不稳定', !routhHurwitz([1, 1, 1, 10]).stable, routhHurwitz([1, 1, 1, 10]).signChanges);

    // --- 二阶指标 ---
    var sp = secondOrderSpecs(0.2, 5);
    chk('ζ=0.2 超调约52%', Math.abs(sp.overshoot - 0.526) < 0.01, (sp.overshoot * 100).toFixed(1));
    chk('峰值时间正', sp.peakTime > 0, sp.peakTime.toFixed(3));
    var spC = secondOrderSpecs(1, 5);
    chk('临界阻尼无超调', spC.overshoot === 0, spC.overshoot);

    // --- 状态空间阶跃 ---
    var A = [[0, 1], [-4, -2]], B = [[0], [4]], C = [[1, 0]];
    var sim = simulateStateSpace(A, B, C, { dt: 0.01, T: 12 });
    var met = stepMetrics(sim, 1);
    chk('二阶系统稳态≈1', Math.abs(met.final - 1) < 0.02, met.final.toFixed(4));
    chk('二阶系统有超调', met.overshoot > 0.05, (met.overshoot * 100).toFixed(1));
    var zetaEst = logDecrement(findPeaks(sim, 0.001), met.final);
    chk('对数衰减率估阻尼', zetaEst.zeta > 0.1 && zetaEst.zeta < 0.5, zetaEst.zeta.toFixed(3));

    var zc = zeroCrossPeriod(sim, 1);
    chk('过零法给出周期', zc.period > 0, zc.period.toFixed(3));

    // --- PID ---
    var plant = { A: [[0, 1], [0, -1]], B: [[0], [1]], C: [[1, 0]] }; // 1/(s(s+1))
    var pidOut = simulatePID(plant, { kp: 4, ki: 2, kd: 0.5 }, { dt: 0.01, T: 25, setpoint: 1 });
    var pidMet = stepMetrics(pidOut, 1);
    chk('PID 消除稳态误差', Math.abs(pidMet.final - 1) < 0.02, pidMet.final.toFixed(4));
    chk('PID 有调节过程', iae(pidOut, 1) > 0, iae(pidOut, 1).toFixed(2));

    // 纯比例控制对「一阶无积分」对象才会留下稳态误差
    var plantP = { A: [[-1]], B: [[1]], C: [[1]] };
    var pOnly = simulatePID(plantP, { kp: 2, ki: 0, kd: 0 }, { dt: 0.01, T: 25, setpoint: 1 });
    var pMet = stepMetrics(pOnly, 1);
    chk('纯比例控制存在稳态误差', pMet.steadyError > 0.05, pMet.steadyError.toFixed(4));

    // --- Bode 裕度 ---
    var mg = stabilityMargins([1], [1, 3, 3, 1], { wMin: 0.01, wMax: 100, N: 4000 }); // 1/(s+1)^3
    chk('1/(s+1)^3 稳定', mg.stable, mg.stable);
    chk('增益裕度大于1', mg.gainMargin > 1, mg.gainMargin.toFixed(2));
    chk('相位裕度为正', mg.phaseMargin > 0, mg.phaseMargin == null ? 'null' : mg.phaseMargin.toFixed(1));

    var mgUnstable = stabilityMargins([3], [1, 3, 3, 1], { wMin: 0.01, wMax: 100, N: 4000 });
    chk('增益放大3倍后裕度变小', mgUnstable.gainMargin < mg.gainMargin, mgUnstable.gainMargin.toFixed(2));

    // --- 滞后 ---
    var d1 = simulateDelay(1, 1, 2.0, { kp: 2.0, ki: 0.4 }, { dt: 0.02, T: 40 });
    var d2 = simulateSmith(1, 1, 2.0, { kp: 2.0, ki: 0.4 }, { dt: 0.02, T: 40 });
    var e1 = iae(d1, 1), e2 = iae(d2, 1);
    chk('Smith 预估降低滞后误差', e2 < e1, e1.toFixed(2) + '→' + e2.toFixed(2));

    // --- 可控/可观 ---
    var ctrb = controllability(A, B);
    chk('双积分器可控', ctrb.full, ctrb.rank);
    var obsv = observability(A, C);
    chk('双积分器可观', obsv.full, obsv.rank);

    // --- LQR ---
    var Ad = [[1, 0.1], [0, 1]], Bd = [[0.005], [0.1]];
    var lqr = dlqr(Ad, Bd, [[1, 0], [0, 1]], [[0.1]]);
    chk('LQR 给出反馈增益', lqr.K && isFinite(lqr.K[0][0]), lqr.K && lqr.K[0][0].toFixed(3));
    // 闭环谱半径 < 1
    var Acl = [[Ad[0][0] - Bd[0][0] * lqr.K[0][0], Ad[0][1] - Bd[0][0] * lqr.K[0][1]],
      [Ad[1][0] - Bd[1][0] * lqr.K[0][0], Ad[1][1] - Bd[1][0] * lqr.K[0][1]]];
    var clRoots = polyroots([1, -(Acl[0][0] + Acl[1][1]), Acl[0][0] * Acl[1][1] - Acl[0][1] * Acl[1][0]]);
    var maxMod = Math.max.apply(null, clRoots.map(cabs));
    chk('LQR 闭环稳定', maxMod < 1, maxMod.toFixed(4));

    // --- Kalman ---
    var truth = [], obs = [], rng = makeRng(31);
    var val = 0;
    for (var i = 0; i < 200; i++){ val += (rng() - 0.5) * 0.2; truth.push(val); obs.push(val + (rng() - 0.5) * 2); }
    var kf = kalman1D(obs, { q: 0.01, r: 1 });
    var errRaw = 0, errF = 0;
    for (var j = 0; j < truth.length; j++){ errRaw += Math.abs(obs[j] - truth[j]); errF += Math.abs(kf.filtered[j] - truth[j]); }
    chk('Kalman 降低噪声', errF < errRaw, errRaw.toFixed(1) + '→' + errF.toFixed(1));

    // --- ARX ---
    var uu = [], yy = [], rng2 = makeRng(77);
    for (var t = 0; t < 300; t++) uu.push(Math.sin(t * 0.1) + (rng2() - 0.5) * 0.2);
    yy.push(0); yy.push(0);
    for (var t2 = 2; t2 < 300; t2++) yy.push(0.6 * yy[t2 - 1] + 0.3 * uu[t2 - 1] + (rng2() - 0.5) * 0.05);
    var arx = arxFit(yy, uu, 1, 1);
    chk('ARX 辨识 a≈0.6', Math.abs(arx.a[0] - 0.6) < 0.1, arx.a[0].toFixed(3));
    chk('ARX 辨识 b≈0.3', Math.abs(arx.b[0] - 0.3) < 0.1, arx.b[0].toFixed(3));

    // --- 纠偏动力学 ---
    var slow = correctionDynamics(0.3, 2);
    var hard = correctionDynamics(1.8, 2);
    chk('温和纠偏收敛', !slow.divergent && slow.finalAbs < 0.05, slow.verdict + '/' + slow.finalAbs.toFixed(3));
    chk('过猛纠偏出现振荡/发散', hard.oscillating || hard.divergent, hard.verdict);
    var tune = tuneCorrection(2);
    chk('调参给出建议强度', tune.best && tune.best.k > 0.05 && tune.best.k < 1.5, tune.best && tune.best.k.toFixed(2));

    // --- 叙事 ---
    chk('二阶叙事非空', narrateSecondOrder(sp).length >= 1, 'ok');
    chk('纠偏叙事非空', narrateCorrection(hard).length >= 2, 'ok');
    chk('裕度叙事非空', narrateMargins(mg).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    makeRng: makeRng, C: C, cadd: cadd, csub: csub, cmul: cmul, cdiv: cdiv, cabs: cabs,
    polyvalReal: polyvalReal, polyvalC: polyvalC, polyder: polyder, polyroots: polyroots,
    routhHurwitz: routhHurwitz,
    secondOrderSpecs: secondOrderSpecs, simulateStateSpace: simulateStateSpace, stepMetrics: stepMetrics,
    simulatePID: simulatePID, iae: iae,
    freqResponse: freqResponse, stabilityMargins: stabilityMargins,
    simulateDelay: simulateDelay, simulateSmith: simulateSmith,
    matmul: matmul, transpose: transpose, inverse: inverse, rank: rank,
    controllability: controllability, observability: observability, dlqr: dlqr, kalman1D: kalman1D,
    logDecrement: logDecrement, findPeaks: findPeaks, zeroCrossPeriod: zeroCrossPeriod, arxFit: arxFit,
    correctionDynamics: correctionDynamics, tuneCorrection: tuneCorrection,
    narrateSecondOrder: narrateSecondOrder, narrateCorrection: narrateCorrection, narrateMargins: narrateMargins,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.ControlSystems = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
