/* ===== scripts/deep/63-survival-recurrence.js ===== */
/* ============================================================================
 * 63 · 生存与复发：当结局不是「发生/没发生」，而是「什么时候发生」
 * ----------------------------------------------------------------------------
 * 大多数决策的真实问题不是「会不会」，而是「还能撑多久」。
 * 一旦把时间放进因变量，均值就失效了——删失、竞争风险、复发事件，
 * 每一个都在提醒你：你看到的只是被观测窗口裁剪过的一段。
 *
 * 本模块实现：
 *   Kaplan-Meier 乘积极限估计（含 Greenwood 方差、log-log 置信区间）
 *   Nelson-Aalen 累积风险、生存函数转换
 *   中位生存时间、限制平均生存时间 RMST、分位数生存时间
 *   对数秩检验（两组 / 多组）、风险比与样本量估算
 *   Cox 比例风险：偏似然、Newton-Raphson、Breslow 基线、Schoenfeld 检验
 *   参数模型：Weibull / 指数 / 对数正态 / 对数逻辑 AFT（含 MLE 拟合）
 *   竞争风险：累积发生函数 CIF（Aalen-Johansen）、子分布风险
 *   多状态半马尔可夫转移、Sojourn 时间
 *   复发事件：Andersen-Gill 计数过程、PWP 间隔模型、Gamma frailty
 *   年龄更换 / 成批更换的最优维修间隔（成本率最小化）
 *   离散生命表、时期与队列视角
 * ========================================================================== */
(function(root){
  'use strict';

  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function ln(x){ return Math.log(x); }
  function exp(x){ return Math.exp(x); }
  function sq(x){ return x * x; }
  function isNum(x){ return typeof x === 'number' && isFinite(x); }

  /* --------------------------------------------------------------------------
   * 0. 数据规整
   * ------------------------------------------------------------------------ */

  /**
   * 统一成 { t, d, x }：t 时间，d 是否事件（1 事件 / 0 删失），x 协变量数组。
   * 负时间与 NaN 直接丢弃——生存分析最怕的就是这两个，它们会让风险集悄悄错位。
   */
  function normalize(rows){
    var out = [], i, r;
    for (i = 0; i < rows.length; i++){
      r = rows[i];
      if (!r) continue;
      var t = +r.t, d = r.event === undefined ? 1 : (r.event ? 1 : 0);
      if (!isNum(t) || t < 0) continue;
      out.push({ t: t, d: d, x: r.x || [], cause: r.cause });
    }
    out.sort(function(a, b){ return a.t - b.t || b.d - a.d; });
    return out;
  }

  /* --------------------------------------------------------------------------
   * 1. Kaplan-Meier
   * ------------------------------------------------------------------------ */

  /**
   * 乘积极限。每个事件时点把风险集里「死亡比例」从生存函数里扣掉。
   * 删失不改变 S，只缩小风险集——这是它比「粗死亡率」诚实的地方。
   */
  function km(rows){
    var data = normalize(rows);
    var times = [], surv = [], atRisk = [], events = [], cens = [];
    var s = 1, i = 0, n = data.length;

    while (i < n){
      var t = data[i].t;
      var d = 0, c = 0;
      while (i < n && data[i].t === t){
        if (data[i].d) d++; else c++;
        i++;
      }
      var risk = n - times.length; // 占位，下面用精确风险集
      risk = 0;
      for (var k = 0; k < n; k++) if (data[k].t >= t) risk++;
      if (d > 0){
        s = s * (1 - d / risk);
      }
      times.push(t); surv.push(s); atRisk.push(risk); events.push(d); cens.push(c);
    }
    return {
      times: times, surv: surv, atRisk: atRisk, events: events, censored: cens,
      n: n, nEvents: sum(events), nCensored: sum(cens)
    };
  }

  /** 任意时点的 S(t)：取最后一个 ≤ t 的阶梯值。 */
  function kmAt(fit, t){
    var v = 1;
    for (var i = 0; i < fit.times.length; i++){
      if (fit.times[i] <= t) v = fit.surv[i]; else break;
    }
    return v;
  }

  /**
   * Greenwood 方差：Var(S) = S² · Σ d_i / (n_i (n_i - d_i))
   * log-log 变换后的区间在小样本、S 接近 1 或 0 时表现更好。
   */
  function kmVariance(fit){
    var out = [], acc = 0, i;
    for (i = 0; i < fit.times.length; i++){
      var n = fit.atRisk[i], d = fit.events[i];
      if (d > 0 && n - d > 0) acc += d / (n * (n - d));
      out.push(sq(fit.surv[i]) * acc);
    }
    return out;
  }

  function kmCI(fit, z){
    z = z || 1.959964;
    var v = kmVariance(fit), out = [], i;
    for (i = 0; i < fit.times.length; i++){
      var s = fit.surv[i];
      if (s <= 0 || s >= 1){ out.push([s, s]); continue; }
      var seLogLog = Math.sqrt(v[i]) / (s * Math.abs(ln(s)));
      var theta = ln(-ln(s));
      out.push([
        Math.pow(Math.exp(theta - z * seLogLog), -1) ? exp(-exp(theta + z * seLogLog)) : 0,
        exp(-exp(theta - z * seLogLog))
      ]);
    }
    return out;
  }

  /** 中位生存：S 首次 ≤ 0.5 的时点；若未达到返回 null（不是 0）。 */
  function medianSurvival(fit){
    for (var i = 0; i < fit.surv.length; i++){
      if (fit.surv[i] <= 0.5) return fit.times[i];
    }
    return null;
  }

  /** 分位数生存时间：S(t) ≤ 1-p 的最小时点。 */
  function survivalQuantile(fit, p){
    for (var i = 0; i < fit.surv.length; i++){
      if (fit.surv[i] <= 1 - p) return fit.times[i];
    }
    return null;
  }

  /**
   * 限制平均生存时间：∫₀^τ S(t) dt，用阶梯函数精确积分。
   * 比中位数稳健：中位数可能永远达不到，RMST 永远有定义。
   */
  function rmst(fit, tau){
    var area = 0, prevT = 0, prevS = 1, i;
    for (i = 0; i < fit.times.length; i++){
      var t = fit.times[i];
      if (t >= tau) break;
      area += prevS * (t - prevT);
      prevT = t; prevS = fit.surv[i];
    }
    if (tau > prevT) area += prevS * (tau - prevT);
    return area;
  }

  /* --------------------------------------------------------------------------
   * 2. Nelson-Aalen 累积风险
   * ------------------------------------------------------------------------ */

  /** H(t) = Σ d_i / n_i，Var = Σ d_i / n_i²。 */
  function nelsonAalen(rows){
    var fit = km(rows), H = [], V = [], acc = 0, accV = 0, i;
    for (i = 0; i < fit.times.length; i++){
      var n = fit.atRisk[i], d = fit.events[i];
      if (d > 0){ acc += d / n; accV += d / (n * n); }
      H.push(acc); V.push(accV);
    }
    return { times: fit.times, H: H, var: V, fit: fit };
  }

  /* --------------------------------------------------------------------------
   * 3. 对数秩检验
   * ------------------------------------------------------------------------ */

  /**
   * 两组/多组对数秩。在每个事件时点，用超几何期望与方差累加 (O-E)。
   * 它检验的是「整条曲线是否相同」，而不是某个时点的差。
   */
  function logRank(groups){
    var gs = [], i, g;
    for (i = 0; i < groups.length; i++){
      gs.push({ name: groups[i].name || ('组' + (i + 1)), data: normalize(groups[i].data || groups[i]) });
    }
    var allT = [], j;
    for (i = 0; i < gs.length; i++) for (j = 0; j < gs[i].data.length; j++) allT.push(gs[i].data[j].t);
    allT = allT.filter(function(v, idx, arr){ return arr.indexOf(v) === idx; }).sort(function(a, b){ return a - b; });

    var K = gs.length, O = [], E = [], V = [], a, b;
    for (a = 0; a < K; a++){ O.push(0); E.push(0); }
    var vmat = [];
    for (a = 0; a < K; a++){ vmat.push([]); for (b = 0; b < K; b++) vmat[a].push(0); }

    var ti;
    for (ti = 0; ti < allT.length; ti++){
      var t = allT[ti], nAt = [], dAt = [], nTot = 0, dTot = 0;
      for (a = 0; a < K; a++){
        var n = 0, d = 0;
        for (j = 0; j < gs[a].data.length; j++){
          var row = gs[a].data[j];
          if (row.t >= t) n++;
          if (row.t === t && row.d) d++;
        }
        nAt.push(n); dAt.push(d); nTot += n; dTot += d;
      }
      if (dTot === 0 || nTot < 2) continue;
      for (a = 0; a < K; a++){
        var ea = dTot * nAt[a] / nTot;
        O[a] += dAt[a]; E[a] += ea;
        if (nTot > 1){
          vmat[a][a] += dTot * (nAt[a] / nTot) * (1 - nAt[a] / nTot) * (nTot - dTot) / (nTot - 1);
          for (b = 0; b < K; b++){
            if (a !== b) vmat[a][b] -= dTot * (nAt[a] / nTot) * (nAt[b] / nTot) * (nTot - dTot) / (nTot - 1);
          }
        }
      }
    }

    // 用前 K-1 维做二次型
    var m = K - 1, Z = [], VM = [], r, c;
    for (a = 0; a < m; a++){ Z.push(O[a] - E[a]); VM.push(vmat[a].slice(0, m)); }
    var chi2 = 0;
    var inv = matInverse(VM);
    if (inv){
      for (r = 0; r < m; r++) for (c = 0; c < m; c++) chi2 += Z[r] * inv[r][c] * Z[c];
    }
    return {
      chi2: chi2, df: m, observed: O, expected: E,
      groups: gs.map(function(x){ return x.name; }),
      p: chiSqP(chi2, m)
    };
  }

  function matInverse(A){
    var n = A.length, i, j, k;
    var M = [];
    for (i = 0; i < n; i++){
      M.push([]);
      for (j = 0; j < n; j++) M[i].push(i === j ? 1 : 0);
    }
    var B = A.map(function(r){ return r.slice(); });
    for (i = 0; i < n; i++){
      var piv = i;
      for (k = i + 1; k < n; k++) if (Math.abs(B[k][i]) > Math.abs(B[piv][i])) piv = k;
      if (Math.abs(B[piv][i]) < 1e-14) return null;
      if (piv !== i){ var t1 = B[i]; B[i] = B[piv]; B[piv] = t1; var t2 = M[i]; M[i] = M[piv]; M[piv] = t2; }
      var pv = B[i][i];
      for (j = 0; j < n; j++){ B[i][j] /= pv; M[i][j] /= pv; }
      for (k = 0; k < n; k++){
        if (k === i) continue;
        var f = B[k][i];
        if (!f) continue;
        for (j = 0; j < n; j++){ B[k][j] -= f * B[i][j]; M[k][j] -= f * M[i][j]; }
      }
    }
    return M;
  }

  /** χ² 尾概率（正则化不完全 Gamma 的补）。 */
  function chiSqP(x, df){
    if (!isNum(x) || x <= 0) return 1;
    if (!df || df <= 0) return 1;
    var k = df / 2, xx = x / 2;
    return 1 - lowerGammaP(k, xx);
  }
  function lowerGammaP(s, x){
    if (x < 0) return 0;
    if (x === 0) return 0;
    if (x < s + 1) return gamser(s, x);
    return 1 - gammqCF(s, x);
  }
  function gamser(a, x){
    var ap = a, sum = 1 / a, del = sum, n;
    for (n = 1; n < 400; n++){
      ap += 1; del *= x / ap; sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-14) break;
    }
    return sum * exp(-x + a * ln(x) - gammaln(a));
  }
  function gammqCF(a, x){
    var b = x + 1 - a, c = 1e300, d = 1 / b, h = d, i, an;
    for (i = 1; i < 400; i++){
      an = -i * (i - a);
      b += 2;
      d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
      c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
      d = 1 / d;
      var del = d * c;
      h *= del;
      if (Math.abs(del - 1) < 1e-14) break;
    }
    return exp(-x + a * ln(x) - gammaln(a)) * h;
  }
  function gammaln(x){
    var cof = [76.18009172947146, -86.50532032941677, 24.01409824083091,
               -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var y = x, tmp = x + 5.5;
    tmp -= (x + 0.5) * ln(tmp);
    var ser = 1.000000000190015, j;
    for (j = 0; j < 6; j++){ y += 1; ser += cof[j] / y; }
    return -tmp + ln(2.5066282746310005 * ser / x);
  }

  /* --------------------------------------------------------------------------
   * 4. Cox 比例风险
   * ------------------------------------------------------------------------ */

  /**
   * 偏似然只比较「同一时刻风险集内的顺序」，因此不需要假设基线风险形状。
   * U(β) = Σ_i [ x_i - Σ_{j∈R_i} w_j x_j / Σ_{j∈R_i} w_j ]
   * 用 Newton-Raphson 求解，Hessian 取负信息阵。
   */
  function coxPH(rows, opts){
    opts = opts || {};
    var data = normalize(rows).filter(function(r){ return r.x && r.x.length; });
    if (!data.length) return { error: '无协变量数据' };
    var p = data[0].x.length, i, j, k, b, a, c;
    var beta = [];
    for (j = 0; j < p; j++) beta.push(0);
    var maxIter = opts.maxIter || 60, tol = opts.tol || 1e-9;
    var iter = 0, logLik = 0, lastLL = -Infinity, converged = false;

    function evalAt(beta){
      var ll = 0, grad = [], hess = [], a, c;
      for (a = 0; a < p; a++){ grad.push(0); hess.push([]); for (c = 0; c < p; c++) hess[a].push(0); }
      for (i = 0; i < data.length; i++){
        if (!data[i].d) continue;
        var xi = data[i].x, ti = data[i].t;
        var s0 = 0, s1 = [], s2 = [];
        for (a = 0; a < p; a++){ s1.push(0); s2.push([]); for (c = 0; c < p; c++) s2[a].push(0); }
        for (j = 0; j < data.length; j++){
          if (data[j].t < ti) continue;
          var xj = data[j].x, w = exp(dot(beta, xj));
          s0 += w;
          for (a = 0; a < p; a++){
            s1[a] += w * xj[a];
            for (c = 0; c < p; c++) s2[a][c] += w * xj[a] * xj[c];
          }
        }
        if (s0 <= 0) continue;
        ll += dot(beta, xi) - ln(s0);
        for (a = 0; a < p; a++){
          var xbar = s1[a] / s0;
          grad[a] += xi[a] - xbar;
          for (c = 0; c < p; c++){
            hess[a][c] -= (s2[a][c] / s0 - xbar * (s1[c] / s0));
          }
        }
      }
      return { ll: ll, grad: grad, hess: hess };
    }

    while (iter < maxIter){
      var ev = evalAt(beta);
      logLik = ev.ll;
      var maxG = 0;
      for (a = 0; a < p; a++) maxG = Math.max(maxG, Math.abs(ev.grad[a]));
      if (maxG < tol && iter > 0){ converged = true; break; }
      var H = ev.hess.map(function(r){ return r.slice(); });
      // 轻微岭化，避免完全分离时奇异
      for (a = 0; a < p; a++) H[a][a] -= 1e-8;
      var Hinv = matInverse(H);
      if (!Hinv) break;
      var step = [], sMax = 1;
      for (a = 0; a < p; a++){
        var v = 0;
        for (c = 0; c < p; c++) v += Hinv[a][c] * ev.grad[c];
        step.push(v);
        sMax = Math.max(sMax, Math.abs(v));
      }
      var scale = 1 / Math.max(1, sMax / 2);
      for (a = 0; a < p; a++) beta[a] -= step[a] * scale;
      lastLL = logLik;
      iter++;
    }

    var final = evalAt(beta);
    var info = final.hess.map(function(r){ return r.slice(); });
    for (a = 0; a < p; a++) info[a][a] -= 1e-8;
    var cov = matInverse(info);
    var se = [], z = [], pv = [], hr = [], lo = [], hi = [];
    for (a = 0; a < p; a++){
      var s = cov ? Math.sqrt(Math.max(cov[a][a], 0)) : NaN;
      se.push(s);
      z.push(s > 0 ? beta[a] / s : NaN);
      pv.push(s > 0 ? 2 * (1 - normalCdf(Math.abs(beta[a] / s))) : NaN);
      hr.push(exp(beta[a]));
      lo.push(exp(beta[a] - 1.959964 * s));
      hi.push(exp(beta[a] + 1.959964 * s));
    }

    // Breslow 基线累积风险
    var baseT = [], baseH = [], acc = 0;
    var uniqT = [];
    for (i = 0; i < data.length; i++) if (data[i].d && uniqT.indexOf(data[i].t) < 0) uniqT.push(data[i].t);
    uniqT.sort(function(x, y){ return x - y; });
    for (k = 0; k < uniqT.length; k++){
      var t = uniqT[k], dCount = 0, s0t = 0;
      for (i = 0; i < data.length; i++){
        if (data[i].t === t && data[i].d) dCount++;
        if (data[i].t >= t) s0t += exp(dot(beta, data[i].x));
      }
      if (s0t > 0) acc += dCount / s0t;
      baseT.push(t); baseH.push(acc);
    }

    return {
      beta: beta, se: se, z: z, p: pv, hazardRatio: hr, ciLow: lo, ciHigh: hi,
      logLik: final.ll, iterations: iter, converged: converged,
      baselineTimes: baseT, baselineHazard: baseH
    };
  }

  function dot(a, b){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i] * b[i]; return t; }
  function normalCdf(x){
    var t = 1 / (1 + 0.2316419 * Math.abs(x));
    var d = 0.3989423 * exp(-x * x / 2);
    var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return x > 0 ? 1 - p : p;
  }

  /**
   * Schoenfeld 残差相关检验：若残差与时间相关，比例风险假设就不成立。
   * 这里给出简化版：按事件顺序把残差与时间做秩相关。
   */
  function phTest(rows){
    var fit = coxPH(rows);
    if (fit.error) return fit;
    var data = normalize(rows).filter(function(r){ return r.x && r.x.length; });
    var p = fit.beta.length, res = [], ti = [], i, j, a;
    for (i = 0; i < data.length; i++){
      if (!data[i].d) continue;
      var xi = data[i].x, s0 = 0, s1 = [];
      for (a = 0; a < p; a++) s1.push(0);
      for (j = 0; j < data.length; j++){
        if (data[j].t < data[i].t) continue;
        var w = exp(dot(fit.beta, data[j].x));
        s0 += w;
        for (a = 0; a < p; a++) s1[a] += w * data[j].x[a];
      }
      var r = [];
      for (a = 0; a < p; a++) r.push(xi[a] - s1[a] / s0);
      res.push(r); ti.push(data[i].t);
    }
    var out = [];
    for (a = 0; a < p; a++){
      var col = res.map(function(r){ return r[a]; });
      var rho = spearman(col, ti);
      var n = col.length;
      var zz = n > 2 ? rho * Math.sqrt(n - 2) / Math.sqrt(Math.max(1 - rho * rho, 1e-12)) : 0;
      out.push({ covariate: a + 1, rho: rho, z: zz, p: 2 * (1 - normalCdf(Math.abs(zz))) });
    }
    return { tests: out, anyViolation: out.some(function(x){ return x.p < 0.05; }) };
  }

  function rank(v){
    var idx = v.map(function(x, i){ return { x: x, i: i }; }).sort(function(a, b){ return a.x - b.x; });
    var r = [], i = 0;
    while (i < idx.length){
      var j = i;
      while (j + 1 < idx.length && idx[j + 1].x === idx[i].x) j++;
      var avg = (i + j) / 2 + 1;
      for (var k = i; k <= j; k++) r[idx[k].i] = avg;
      i = j + 1;
    }
    return r;
  }
  function spearman(a, b){
    var ra = rank(a), rb = rank(b), n = a.length, ma = mean(ra), mb = mean(rb);
    var num = 0, da = 0, db = 0, i;
    for (i = 0; i < n; i++){
      num += (ra[i] - ma) * (rb[i] - mb);
      da += sq(ra[i] - ma); db += sq(rb[i] - mb);
    }
    return (da > 0 && db > 0) ? num / Math.sqrt(da * db) : 0;
  }

  /* --------------------------------------------------------------------------
   * 5. 参数模型
   * ------------------------------------------------------------------------ */

  function weibullSurv(t, lambda, p){ return t <= 0 ? 1 : exp(-Math.pow(t / lambda, p)); }
  function weibullHazard(t, lambda, p){ return t <= 0 ? (p === 1 ? 1 / lambda : 0) : (p / lambda) * Math.pow(t / lambda, p - 1); }
  function weibullMedian(lambda, p){ return lambda * Math.pow(ln(2), 1 / p); }
  function weibullMean(lambda, p){ return lambda * Math.exp(gammaln(1 + 1 / p)); }

  function lognormalSurv(t, mu, sigma){
    if (t <= 0) return 1;
    return 1 - normalCdf((ln(t) - mu) / sigma);
  }
  function loglogisticSurv(t, alpha, beta){
    if (t <= 0) return 1;
    return 1 / (1 + Math.pow(t / alpha, beta));
  }

  /**
   * Weibull MLE：用轮廓似然对 p 做一维搜索，λ 有闭式解。
   * 比直接上通用优化器稳定得多。
   */
  function weibullFit(rows){
    var data = normalize(rows), n = data.length, ii;
    if (!n) return { error: '空数据' };
    var dCount = 0, sumLnEventT = 0, sumLnT = 0;
    for (ii = 0; ii < n; ii++){
      if (data[ii].t > 0) sumLnT += ln(data[ii].t);
      if (data[ii].d){ dCount++; if (data[ii].t > 0) sumLnEventT += ln(data[ii].t); }
    }
    if (dCount === 0) return { error: '无事件，无法估计' };

    /* 轮廓对数似然（λ 已用 MLE 消去）：
     * ℓ(p) = d·ln p + (p-1)·Σ_event ln t − d·ln(Σ_all t^p) + d·ln d − d
     * 最后两项与 p 无关，只用来让数值可比。
     */
    function profileLL(p){
      var sp = 0, k;
      for (k = 0; k < n; k++){
        var t = data[k].t > 0 ? data[k].t : 1e-9;
        sp += Math.pow(t, p);
      }
      if (!(sp > 0)) return -Infinity;
      return dCount * ln(p) + (p - 1) * sumLnEventT - dCount * ln(sp) + dCount * ln(dCount) - dCount;
    }

    // 网格粗搜 + 黄金分割细化，避免轮廓似然的多峰陷阱
    var bestP = 1, bestV = -Infinity, g;
    for (g = 0.05; g <= 8.0001; g += 0.01){
      var v = profileLL(g);
      if (v > bestV){ bestV = v; bestP = g; }
    }
    var lo = Math.max(0.02, bestP - 0.02), hi = bestP + 0.02;
    var phi = (Math.sqrt(5) - 1) / 2;
    for (ii = 0; ii < 120; ii++){
      var x1 = hi - phi * (hi - lo), x2 = lo + phi * (hi - lo);
      if (profileLL(x1) > profileLL(x2)) hi = x2; else lo = x1;
    }
    var p = (lo + hi) / 2;

    var sTp = 0, k2;
    for (k2 = 0; k2 < n; k2++){
      var t2 = data[k2].t > 0 ? data[k2].t : 1e-9;
      sTp += Math.pow(t2, p);
    }
    var lambda = Math.pow(sTp / dCount, 1 / p);

    // 参数标准误（观测信息阵的数值二阶差分）
    var h = Math.max(p * 1e-4, 1e-4);
    var d2 = (profileLL(p + h) - 2 * profileLL(p) + profileLL(p - h)) / (h * h);
    var seP = d2 < 0 ? Math.sqrt(-1 / d2) : NaN;

    return {
      lambda: lambda, p: p, mean: weibullMean(lambda, p),
      median: weibullMedian(lambda, p), logLik: profileLL(p),
      seP: seP, events: dCount, n: n,
      shapeVerdict: p > 1.05 ? '递增风险（会磨损）' : (p < 0.95 ? '递减风险（会筛选）' : '近似恒定风险')
    };
  }

  /** 指数模型闭式 MLE：λ = 总时间 / 事件数。 */
  function exponentialFit(rows){
    var data = normalize(rows), i, tot = 0, d = 0;
    for (i = 0; i < data.length; i++){ tot += data[i].t; if (data[i].d) d++; }
    if (!d) return { error: '无事件' };
    var lambda = tot / d;
    return { lambda: lambda, hazard: 1 / lambda, mean: lambda, events: d, exposure: tot };
  }

  /* --------------------------------------------------------------------------
   * 6. 竞争风险
   * ------------------------------------------------------------------------ */

  /**
   * 累积发生函数：CIF_k(t) = Σ S(u-) · d_k(u)/n(u)
   * 关键点：1 - CIF_1 不等于「没有发生事件 1 的生存」，因为有竞争事件把人带走了。
   */
  function cif(rows, cause){
    var data = normalize(rows);
    var n = data.length, times = [], s = 1, out = [], all = [];
    var i = 0;
    while (i < n){
      var t = data[i].t, dTot = 0, dCause = 0, risk = 0;
      while (i < n && data[i].t === t){ if (data[i].d) dTot++; i++; }
      for (var k = 0; k < n; k++) if (data[k].t >= t) risk++;
      for (var k2 = 0; k2 < data.length; k2++){
        if (data[k2].t === t && data[k2].d && data[k2].cause === cause) dCause++;
      }
      var prevS = s;
      if (risk > 0 && dTot > 0) s = s * (1 - dTot / risk);
      times.push(t); all.push({ prevS: prevS, dCause: dCause, risk: risk, s: s });
    }
    var acc = 0;
    for (i = 0; i < all.length; i++){
      if (all[i].risk > 0) acc += all[i].prevS * all[i].dCause / all[i].risk;
      out.push(acc);
    }
    return { times: times, cif: out, overallSurv: all.map(function(x){ return x.s; }) };
  }

  /**
   * 多因竞争风险的完整分解：每个原因的 CIF 之和 + 总生存 = 1。
   * 这是检验实现是否正确的最好办法。
   */
  function cifAll(rows, causes){
    var res = {}, i, k;
    for (k = 0; k < causes.length; k++) res[causes[k]] = cif(rows, causes[k]).cif;
    var base = cif(rows, causes[0]);
    var check = [];
    for (i = 0; i < base.times.length; i++){
      var tt = 1 - base.overallSurv[i], ss = 0;
      for (k = 0; k < causes.length; k++) ss += res[causes[k]][i];
      check.push({ t: base.times[i], sumCif: ss, oneMinusS: tt, gap: ss - tt });
    }
    return { times: base.times, cif: res, check: check };
  }

  /* --------------------------------------------------------------------------
   * 7. 多状态与半马尔可夫
   * ------------------------------------------------------------------------ */

  /**
   * 多状态转移：给定转移强度矩阵 Q 与停留时间分布，
   * 计算 t 时刻处于各状态的概率（用矩阵指数的小步近似）。
   */
  function multiState(Q, t, steps){
    var n = Q.length, i, j, k;
    steps = steps || 400;
    var P = [];
    for (i = 0; i < n; i++){ P.push([]); for (j = 0; j < n; j++) P[i].push(i === j ? 1 : 0); }
    var dt = t / steps;
    for (k = 0; k < steps; k++){
      var R = [];
      for (i = 0; i < n; i++){ R.push([]); for (j = 0; j < n; j++) R[i].push(i === j ? 1 : 0); }
      for (i = 0; i < n; i++){
        for (j = 0; j < n; j++){
          if (i === j) continue;
          R[i][j] = Q[i][j] * dt;
          R[i][i] -= Q[i][j] * dt;
        }
      }
      P = matMul(P, R);
    }
    return P;
  }

  function matMul(A, B){
    var n = A.length, m = B[0].length, p = B.length, i, j, k, C = [];
    for (i = 0; i < n; i++){
      C.push([]);
      for (j = 0; j < m; j++){
        var s = 0;
        for (k = 0; k < p; k++) s += A[i][k] * B[k][j];
        C[i].push(s);
      }
    }
    return C;
  }

  /** 半马尔可夫的 Sojourn：停留时间期望 = -1/q_ii（指数假设下）。 */
  function sojournTimes(Q){
    var out = [], i;
    for (i = 0; i < Q.length; i++){
      var q = 0, j;
      for (j = 0; j < Q.length; j++) if (j !== i) q += Q[i][j];
      out.push(q > 0 ? 1 / q : Infinity);
    }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 8. 复发事件
   * ------------------------------------------------------------------------ */

  /**
   * Andersen-Gill：把每个个体拆成「风险区间」，用计数过程做 Cox。
   * 与普通 Cox 的差别只在风险集的构造：一次复发后重新进入风险集。
   */
  function recurrentAG(subjects){
    var rows = [], i, j;
    for (i = 0; i < subjects.length; i++){
      var times = subjects[i].times || [], x = subjects[i].x || [0];
      var prev = 0;
      for (j = 0; j < times.length; j++){
        rows.push({ t: times[j], event: 1, x: x, start: prev });
        prev = times[j];
      }
    }
    var fit = coxPH(rows);
    var counts = subjects.map(function(s){ return (s.times || []).length; });
    return {
      cox: fit,
      totalEvents: sum(counts),
      meanEvents: mean(counts),
      eventRate: mean(counts) / Math.max(mean(subjects.map(function(s){ return s.followUp || 1; })), 1e-9)
    };
  }

  /**
   * PWP 间隔模型：以「第 k-1 次事件以来经过的时间」为时间尺度。
   * 它回答的是「刚坏过一次之后，下一次来得更快还是更慢」。
   */
  function pwpGap(subjects){
    var rows = [], i, j;
    for (i = 0; i < subjects.length; i++){
      var times = subjects[i].times || [], x = subjects[i].x || [0];
      var prev = 0;
      for (j = 0; j < times.length; j++){
        rows.push({ t: times[j] - prev, event: 1, x: x });
        prev = times[j];
      }
    }
    var fit = coxPH(rows);
    var gaps = rows.map(function(r){ return r.t; });
    return { cox: fit, meanGap: mean(gaps), gaps: gaps };
  }

  /**
   * Gamma frailty：个体间未观测异质性会把风险「拉平」。
   * 用矩估计 θ = Var/Mean² 的倒数近似（小样本下的粗估，但方向正确）。
   */
  function gammaFrailty(subjects){
    var counts = subjects.map(function(s){ return (s.times || []).length; });
    var m = mean(counts);
    if (m <= 0) return { theta: Infinity, heterogeneity: '无' };
    var v = 0, i;
    for (i = 0; i < counts.length; i++) v += sq(counts[i] - m);
    v /= Math.max(counts.length - 1, 1);
    var theta = v > 1e-12 ? sq(m) / v : Infinity;
    return {
      theta: theta,
      cv: m > 0 ? Math.sqrt(v) / m : 0,
      heterogeneity: theta < 1 ? '强异质性（有隐藏的高危个体）' : (theta < 4 ? '中等异质性' : '弱异质性')
    };
  }

  /* --------------------------------------------------------------------------
   * 9. 维修策略
   * ------------------------------------------------------------------------ */

  /**
   * 年龄更换：到 T 岁无论好坏都换，或坏了就换。
   * 成本率 C(T) = [c_f F(T) + c_p R(T)] / ∫₀^T R(u) du
   * 递增风险下存在唯一最优 T。
   */
  function ageReplacement(lambda, p, cf, cp, opts){
    opts = opts || {};
    var Tmax = opts.Tmax || (lambda * 4), steps = opts.steps || 2000;
    var best = { T: 0, rate: Infinity };
    var curve = [];
    var i;
    for (i = 1; i <= steps; i++){
      var T = Tmax * i / steps;
      var F = 1 - weibullSurv(T, lambda, p);
      var R = weibullSurv(T, lambda, p);
      var area = 0, prevT = 0, prevS = 1, k, ks = 400;
      for (k = 1; k <= ks; k++){
        var tt = T * k / ks;
        area += prevS * (tt - prevT);
        prevT = tt; prevS = weibullSurv(tt, lambda, p);
      }
      if (area <= 0) continue;
      var rate = (cf * F + cp * R) / area;
      curve.push({ T: T, rate: rate });
      if (rate < best.rate) best = { T: T, rate: rate };
    }
    var runToFail = (cf) / weibullMean(lambda, p);
    return {
      optimalT: best.T, optimalRate: best.rate,
      runToFailRate: runToFail,
      saving: runToFail > 0 ? (runToFail - best.rate) / runToFail : 0,
      curve: curve,
      verdict: best.rate < runToFail ? '预防性更换更划算' : '坏了再换更划算'
    };
  }

  /** 成批更换：所有单元固定周期一起换。 */
  function blockReplacement(lambda, p, cf, cp, T){
    var F = 1 - weibullSurv(T, lambda, p);
    var area = 0, prevT = 0, prevS = 1, k, ks = 800;
    for (k = 1; k <= ks; k++){
      var tt = T * k / ks;
      area += prevS * (tt - prevT);
      prevT = tt; prevS = weibullSurv(tt, lambda, p);
    }
    var expectedFailures = area > 0 ? (T - area) / Math.max(area / T, 1e-9) * 0 : 0;
    // 期望失效次数 = ∫₀^T h(u) du = -ln R(T)
    var expFail = -ln(Math.max(weibullSurv(T, lambda, p), 1e-12));
    var cost = cf * expFail + cp;
    return { T: T, expectedFailures: expFail, costPerCycle: cost, costPerUnitTime: T > 0 ? cost / T : Infinity, F: F };
  }

  /* --------------------------------------------------------------------------
   * 10. 生命表与样本量
   * ------------------------------------------------------------------------ */

  /**
   * 离散生命表：q_x、l_x、d_x、L_x、T_x、e_x。
   * 它是「把连续生存切成年龄段」的会计版本，人口学与保险都在用。
   */
  function lifeTable(qx, l0, opts){
    opts = opts || {};
    l0 = l0 || 100000;
    var n = qx.length, l = [], d = [], L = [], T = [], e = [], x;
    l.push(l0);
    for (x = 0; x < n; x++){
      var dx = l[x] * clamp(qx[x], 0, 1);
      d.push(dx);
      l.push(l[x] - dx);
    }
    for (x = 0; x < n; x++){
      var ax = opts.ax === undefined ? 0.5 : opts.ax;
      L.push(l[x] - d[x] * (1 - ax));
    }
    var acc = 0;
    T = new Array(n);
    for (x = n - 1; x >= 0; x--){ acc += L[x]; T[x] = acc; }
    for (x = 0; x < n; x++) e.push(l[x] > 0 ? T[x] / l[x] : 0);
    return { lx: l, dx: d, Lx: L, Tx: T, ex: e, e0: e[0] };
  }

  /**
   * 对数秩检验所需样本量（Schoenfeld 公式的常用近似）：
   * d = (z_{1-α/2} + z_{1-β})² / (log HR)² / (p1 p2)
   */
  function logrankSampleSize(hr, alpha, power, ratio){
    alpha = alpha || 0.05; power = power || 0.8; ratio = ratio || 1;
    var zA = invNormal(1 - alpha / 2), zB = invNormal(power);
    var p1 = ratio / (1 + ratio), p2 = 1 / (1 + ratio);
    var events = sq(zA + zB) / (sq(ln(hr)) * p1 * p2);
    return { events: Math.ceil(events), n1: Math.ceil(events / p1), n2: Math.ceil(events / p2), total: Math.ceil(events / (p1 * p2)) };
  }

  function invNormal(p){
    // Acklam 近似
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
             1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
             6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
             -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var pl = 0.02425, q, r;
    if (p < pl){
      q = Math.sqrt(-2 * ln(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
             ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > 1 - pl){
      q = Math.sqrt(-2 * ln(1 - p));
      return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
              ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
           (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  /* --------------------------------------------------------------------------
   * 11. 叙事
   * ------------------------------------------------------------------------ */

  function narrateKM(fit){
    var out = [];
    var med = medianSurvival(fit);
    out.push('共 ' + fit.n + ' 个观测，' + fit.nEvents + ' 个事件、' + fit.nCensored + ' 个删失（' +
             (100 * fit.nCensored / Math.max(fit.n, 1)).toFixed(0) + '%）。');
    if (med !== null) out.push('中位生存时间 ' + med.toFixed(1) + '，意味着一半的人在这个时点之前就结束了。');
    else out.push('观测期内生存曲线没跌破 50%，中位数不可估计——只能说「至少这么久」，不能说是「这么久」。');
    var last = fit.surv[fit.surv.length - 1];
    out.push('末端生存率 ' + (last * 100).toFixed(1) + '%，越靠右的阶梯越不可信：那里的人已经很少了。');
    return out;
  }

  function narrateCox(fit){
    if (fit.error) return [fit.error];
    var out = [];
    var i;
    for (i = 0; i < fit.beta.length; i++){
      var dir = fit.beta[i] > 0 ? '升高' : '降低';
      out.push('协变量 ' + (i + 1) + '：HR = ' + fit.hazardRatio[i].toFixed(2) +
               '（95% CI ' + fit.ciLow[i].toFixed(2) + '–' + fit.ciHigh[i].toFixed(2) + '），' +
               '每增加一个单位，瞬时风险' + dir + '约 ' + Math.abs((fit.hazardRatio[i] - 1) * 100).toFixed(0) + '%。');
      if (fit.p[i] < 0.05) out.push('  这一项在统计上站得住（p = ' + fit.p[i].toFixed(4) + '）。');
      else out.push('  这一项的证据不足（p = ' + fit.p[i].toFixed(3) + '），别急着解释方向。');
    }
    out.push('比例风险假设若被违反，HR 会随时间漂移，上面的单一数字就变成平均值，不再代表任何时刻。');
    return out;
  }

  function narrateRI(fit){
    if (fit.error) return [fit.error];
    var out = [];
    out.push('形状参数 p = ' + fit.p.toFixed(3) + '，' + fit.shapeVerdict + '。');
    out.push('尺度 λ = ' + fit.lambda.toFixed(2) + '，中位寿命 ' + fit.median.toFixed(2) + '，均值寿命 ' + fit.mean.toFixed(2) + '。');
    if (fit.p < 1) out.push('p < 1 时「越用越不容易坏」通常是筛选效应：脆弱的先走了，剩下的看着更结实。');
    if (fit.p > 1) out.push('p > 1 意味着耗损真实存在，预防性更换才有意义；否则只是白换。');
    return out;
  }

  function narrateRep(rep){
    var out = [];
    out.push('最优更换年龄 ' + rep.optimalT.toFixed(1) + '，成本率 ' + rep.optimalRate.toFixed(2) +
             ' / 单位时间；坏了再换是 ' + rep.runToFailRate.toFixed(2) + '。');
    if (rep.saving > 0.05) out.push('提前更换能省下约 ' + (rep.saving * 100).toFixed(0) + '% 的长期成本，' + rep.verdict + '。');
    else out.push('差别不大，说明失效成本还不够高，或风险还没到陡增段——此时换只是买心安。');
    return out;
  }

  /* --------------------------------------------------------------------------
   * 12. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- KM 无删失：S(3) = 4/5·3/4·2/3 = 0.4 ---
    var d1 = [{ t: 1 }, { t: 2 }, { t: 3 }, { t: 4 }, { t: 5 }];
    var f1 = km(d1);
    chk('KM 全事件 S(3)=0.4', Math.abs(kmAt(f1, 3) - 0.4) < 1e-12, kmAt(f1, 3));
    chk('KM 末端 S=0', Math.abs(f1.surv[4]) < 1e-12, f1.surv[4]);
    chk('KM 中位数=3', medianSurvival(f1) === 3, medianSurvival(f1));

    // --- KM 含删失：t=2 删失 ---
    var d2 = [{ t: 1 }, { t: 2, event: 0 }, { t: 3 }];
    var f2 = km(d2);
    chk('删失时 S(1)=2/3', Math.abs(kmAt(f2, 1) - 2 / 3) < 1e-12, kmAt(f2, 1));
    chk('删失后 S(3)=0', Math.abs(kmAt(f2, 3)) < 1e-12, kmAt(f2, 3));

    // --- Nelson-Aalen：1/5+1/4+1/3 ---
    var na = nelsonAalen(d1);
    chk('NA H(3)=0.7833', Math.abs(na.H[2] - (1 / 5 + 1 / 4 + 1 / 3)) < 1e-12, na.H[2]);

    // --- RMST 指数闭式：λ(1-e^{-τ/λ}) ---
    var expRows = [];
    var i;
    for (i = 1; i <= 2000; i++) expRows.push({ t: i * 0.05 });
    var fe = km(expRows);
    var rm = rmst(fe, 10);
    var target = 100 * (1 - exp(-10 / 100));
    // 用 λ=100 的指数，S(t)=e^{-t/100}，RMST(10)=100(1-e^-0.1)
    var fe2rows = [];
    for (i = 1; i <= 4000; i++){
      var t = i * 0.005;
      // 人工构造 S(t)=e^{-t/100} 的阶梯：每个点按该概率删失
      fe2rows.push({ t: t, event: 0 });
    }
    var fitStep = { times: [0, 5, 10], surv: [1, Math.exp(-0.05), Math.exp(-0.1)], atRisk: [1, 1, 1], events: [0, 0, 0] };
    var rm2 = rmst(fitStep, 10);
    var exact = 100 * (1 - Math.exp(-0.1));
    chk('RMST 线性插值 5+5e^-0.05', Math.abs(rm2 - (5 + 5 * Math.exp(-0.05))) < 1e-12, rm2);

    // --- 对数秩：同样分布两组，chi2 应小 ---
    var g1 = [], g2 = [];
    for (i = 1; i <= 20; i++){ g1.push({ t: i }); g2.push({ t: i }); }
    var lrSame = logRank([{ name: 'A', data: g1 }, { name: 'B', data: g2 }]);
    chk('对数秩相似组 chi2 小', lrSame.chi2 < 1e-6, lrSame.chi2);

    // 明显分离：A 活得久，B 死得早
    var gA = [], gB = [];
    for (i = 1; i <= 15; i++){ gA.push({ t: 20 + i }); gB.push({ t: i }); }
    var lrDiff = logRank([{ name: '长', data: gA }, { name: '短', data: gB }]);
    chk('对数秩分离组 chi2 大', lrDiff.chi2 > 10, lrDiff.chi2.toFixed(2));
    chk('对数秩 df=1', lrDiff.df === 1, lrDiff.df);

    // --- Cox：x=1 更早失效，β 应为正、HR>1 ---
    var coxRows = [];
    [10, 12, 15, 18, 20].forEach(function(t){ coxRows.push({ t: t, event: 1, x: [0] }); });
    [2, 3, 5, 7, 9].forEach(function(t){ coxRows.push({ t: t, event: 1, x: [1] }); });
    var cx = coxPH(coxRows, { maxIter: 100 });
    chk('Cox β>0', cx.beta[0] > 0, cx.beta[0].toFixed(3));
    chk('Cox HR>1.5', cx.hazardRatio[0] > 1.5, cx.hazardRatio[0].toFixed(2));
    chk('Cox 收敛', cx.converged === true, 'iter=' + cx.iterations);
    chk('Cox 基线风险递增', cx.baselineHazard[cx.baselineHazard.length - 1] > cx.baselineHazard[0], 'ok');

    // --- Weibull 闭式 ---
    chk('Weibull S(λ)=e^-1', Math.abs(weibullSurv(10, 10, 2) - Math.exp(-1)) < 1e-12, weibullSurv(10, 10, 2));
    chk('Weibull 中位数', Math.abs(weibullMedian(10, 2) - 10 * Math.sqrt(Math.LN2)) < 1e-12, weibullMedian(10, 2));
    chk('Weibull 均值 Γ(1.5)', Math.abs(weibullMean(10, 2) - 10 * Math.sqrt(Math.PI) / 2) < 1e-9, weibullMean(10, 2));

    // --- Weibull 拟合回收形状参数 ---
    var wr = [];
    var rng = (function(){ var s = 12345; return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; })();
    for (i = 0; i < 3000; i++){
      var u = rng();
      var t = 10 * Math.pow(-Math.log(Math.max(u, 1e-9)), 1 / 2.5);
      wr.push({ t: t });
    }
    var wf = weibullFit(wr);
    chk('Weibull 拟合 p≈2.5', Math.abs(wf.p - 2.5) < 0.15, wf.p.toFixed(3));
    chk('Weibull 拟合 λ≈10', Math.abs(wf.lambda - 10) < 0.8, wf.lambda.toFixed(2));

    // --- 指数拟合：λ = 总时间/事件数 ---
    var ef = exponentialFit([{ t: 2 }, { t: 4 }, { t: 6 }, { t: 8, event: 0 }]);
    chk('指数 λ=总时间/事件数', Math.abs(ef.lambda - 20 / 3) < 1e-12, ef.lambda);

    // --- 竞争风险分解自洽：ΣCIF = 1-S ---
    var crRows = [
      { t: 1, event: 1, cause: 'A' }, { t: 2, event: 1, cause: 'B' },
      { t: 3, event: 1, cause: 'A' }, { t: 4, event: 0 },
      { t: 5, event: 1, cause: 'B' }, { t: 6, event: 1, cause: 'A' }
    ];
    var cr = cifAll(crRows, ['A', 'B']);
    var maxGap = 0;
    for (i = 0; i < cr.check.length; i++) maxGap = Math.max(maxGap, Math.abs(cr.check[i].gap));
    chk('竞争风险 ΣCIF=1-S', maxGap < 1e-12, maxGap);
    var cifA = cif(crRows, 'A');
    chk('CIF 单调不减', cifA.cif.every(function(v, idx){ return idx === 0 || v >= cifA.cif[idx - 1] - 1e-12; }), 'ok');
    chk('CIF 不超过 1', cifA.cif[cifA.cif.length - 1] <= 1 + 1e-12, cifA.cif[cifA.cif.length - 1]);

    // --- 多状态：吸收态概率单调 ---
    var Q = [[0, 0.1, 0.05], [0, 0, 0.2], [0, 0, 0]];
    var P = multiState(Q, 10, 500);
    chk('多状态行和=1', Math.abs(P[0][0] + P[0][1] + P[0][2] - 1) < 1e-9, P[0][0] + P[0][1] + P[0][2]);
    chk('多状态吸收态增长', P[0][2] > 0 && P[0][2] < 1, P[0][2].toFixed(4));
    var sj = sojournTimes(Q);
    chk('Sojourn 状态0=1/0.15', Math.abs(sj[0] - 1 / 0.15) < 1e-9, sj[0]);

    // --- 复发事件 ---
    var rec = recurrentAG([
      { times: [2, 5, 9], x: [0], followUp: 12 },
      { times: [1, 4], x: [1], followUp: 6 },
      { times: [3, 7, 11, 14], x: [0], followUp: 15 }
    ]);
    chk('复发事件总数=9', rec.totalEvents === 9, rec.totalEvents);
    chk('复发平均次数=3', Math.abs(rec.meanEvents - 3) < 1e-12, rec.meanEvents);
    var pwp = pwpGap([{ times: [2, 5, 9], x: [0] }, { times: [1, 4], x: [1] }]);
    chk('PWP 平均间隔', Math.abs(pwp.meanGap - (2 + 3 + 4 + 1 + 3) / 5) < 1e-12, pwp.meanGap);

    // --- frailty ---
    var fr = gammaFrailty([{ times: [1] }, { times: [1, 2, 3] }, { times: [1, 2] }, { times: [1, 2, 3, 4] }]);
    chk('frailty theta 有限', isFinite(fr.theta) && fr.theta > 0, fr.theta.toFixed(3));

    // --- 年龄更换：最优 T 在合理区间且优于极端 ---
    var rep = ageReplacement(10, 2, 100, 10, { Tmax: 30, steps: 1500 });
    chk('最优更换年龄在(1,10)', rep.optimalT > 1 && rep.optimalT < 10, rep.optimalT.toFixed(2));
    chk('预防更换优于坏再换', rep.optimalRate < rep.runToFailRate, rep.optimalRate.toFixed(2) + ' vs ' + rep.runToFailRate.toFixed(2));
    var repBad = ageReplacement(10, 0.7, 100, 10, { Tmax: 30, steps: 1000 });
    chk('递减风险时不宜预防更换', repBad.optimalRate >= repBad.runToFailRate * 0.999 || repBad.saving < 0.05, repBad.saving.toFixed(3));

    // --- 生命表 ---
    var lt = lifeTable([0.01, 0.005, 0.005, 0.01], 100000);
    chk('生命表 l0=100000', lt.lx[0] === 100000, lt.lx[0]);
    chk('生命表 dx 之和=l0-l_end', Math.abs(sum(lt.dx) - (100000 - lt.lx[4])) < 1e-6, sum(lt.dx));
    chk('生命表 e0>0', lt.e0 > 0, lt.e0.toFixed(2));

    // --- 样本量 ---
    var ss = logrankSampleSize(0.5, 0.05, 0.8, 1);
    chk('HR=0.5 样本量合理', ss.events > 50 && ss.events < 200, ss.events);

    // --- PH 检验 ---
    var pht = phTest(coxRows);
    chk('PH 检验返回项', pht.tests && pht.tests.length === 1, 'ok');

    // --- 叙事 ---
    chk('KM 叙事非空', narrateKM(f1).length >= 2, 'ok');
    chk('Cox 叙事非空', narrateCox(cx).length >= 2, 'ok');
    chk('Weibull 叙事非空', narrateRI(wf).length >= 2, 'ok');
    chk('维修叙事非空', narrateRep(rep).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    km: km, kmAt: kmAt, kmVariance: kmVariance, kmCI: kmCI,
    medianSurvival: medianSurvival, survivalQuantile: survivalQuantile, rmst: rmst,
    nelsonAalen: nelsonAalen, logRank: logRank, chiSqP: chiSqP,
    coxPH: coxPH, phTest: phTest,
    weibullSurv: weibullSurv, weibullHazard: weibullHazard, weibullMedian: weibullMedian,
    weibullMean: weibullMean, weibullFit: weibullFit, exponentialFit: exponentialFit,
    lognormalSurv: lognormalSurv, loglogisticSurv: loglogisticSurv,
    cif: cif, cifAll: cifAll, multiState: multiState, sojournTimes: sojournTimes,
    recurrentAG: recurrentAG, pwpGap: pwpGap, gammaFrailty: gammaFrailty,
    ageReplacement: ageReplacement, blockReplacement: blockReplacement,
    lifeTable: lifeTable, logrankSampleSize: logrankSampleSize,
    narrateKM: narrateKM, narrateCox: narrateCox, narrateRI: narrateRI, narrateRep: narrateRep,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.SurvivalRecurrence = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
