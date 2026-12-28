/* ===== scripts/deep/65-causal-advanced.js ===== */
/* ============================================================================
 * 65 · 因果推断进阶：把「相关」逼到墙角，问它敢不敢承认自己是因果
 * ----------------------------------------------------------------------------
 * 因果推断的全部功夫，不在公式，在找一个「本来会一样、后来不一样」的对照。
 * DID 找时间上的对照，RDD 找阈值两侧的对照，IV 找外生的推动，
 * 合成控制找一个「假想的你」。每一种都在回答同一个问题：
 * 如果不做这件事，现在会是什么样？
 *
 * 本模块实现：
 *   多元 OLS（含标准误、t、p、R²、F）
 *   双重差分 2×2、面板双向固定效应（组内变换）、交错采纳的队列 DID
 *   事件研究：动态效应、平行趋势检验、安慰剂检验
 *   合成控制：单纯形约束下的权重求解、前后期拟合优度、 placebo 推断
 *   断点回归：局部线性、三角核、带宽选择、模糊 RDD 的 Wald 比
 *   工具变量 2SLS、弱工具 F、过度识别检验
 *   倾向得分：logit、最近邻匹配 ATT、IPTW、重叠诊断
 *   双重稳健 AIPW
 *   中介分析：直接效应、间接效应、比例
 *   中断时间序列：水平跳变 + 斜率改变
 *   敏感性：E-value、遗漏变量偏误方向
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function sq(x){ return x * x; }
  function isNum(x){ return typeof x === 'number' && isFinite(x); }

  /* --------------------------------------------------------------------------
   * 0. 线性代数底座
   * ------------------------------------------------------------------------ */

  function transpose(A){
    var n = A.length, m = A[0].length, i, j, B = [];
    for (j = 0; j < m; j++){ B.push([]); for (i = 0; i < n; i++) B[j].push(A[i][j]); }
    return B;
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

  function matVec(A, v){
    return A.map(function(row){
      var s = 0, i;
      for (i = 0; i < row.length; i++) s += row[i] * v[i];
      return s;
    });
  }

  function inverse(A){
    var n = A.length, i, j, k;
    var M = [], B = A.map(function(r){ return r.slice(); });
    for (i = 0; i < n; i++){
      M.push([]);
      for (j = 0; j < n; j++) M[i].push(i === j ? 1 : 0);
    }
    for (i = 0; i < n; i++){
      var piv = i;
      for (k = i + 1; k < n; k++) if (Math.abs(B[k][i]) > Math.abs(B[piv][i])) piv = k;
      if (Math.abs(B[piv][i]) < 1e-13) return null;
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

  /* --------------------------------------------------------------------------
   * 1. OLS
   * ------------------------------------------------------------------------ */

  /**
   * β = (X'X)⁻¹X'y。标准误来自 σ²(X'X)⁻¹ 的对角线。
   * 所有因果估计最终都落到这四行上；差别只在 X 是怎么构造的。
   */
  function ols(X, y, opts){
    opts = opts || {};
    var n = X.length, k = X[0].length, i, j;
    var Xt = transpose(X);
    var XtX = matMul(Xt, X);
    var XtXinv = inverse(XtX);
    if (!XtXinv) return { error: '设计矩阵奇异（共线或样本不足）' };
    var Xty = matVec(Xt, y);
    var beta = matVec(XtXinv, Xty);

    var resid = [], yhat = [];
    for (i = 0; i < n; i++){
      var h = 0;
      for (j = 0; j < k; j++) h += X[i][j] * beta[j];
      yhat.push(h);
      resid.push(y[i] - h);
    }
    var rss = 0;
    for (i = 0; i < n; i++) rss += sq(resid[i]);
    var df = n - k;
    var sigma2 = df > 0 ? rss / df : 0;
    var ybar = mean(y), tss = 0;
    for (i = 0; i < n; i++) tss += sq(y[i] - ybar);
    var r2 = tss > 0 ? 1 - rss / tss : 0;
    var se = [], tstat = [], pval = [];
    for (j = 0; j < k; j++){
      var s = Math.sqrt(Math.max(sigma2 * XtXinv[j][j], 0));
      se.push(s);
      var tv = s > 0 ? beta[j] / s : NaN;
      tstat.push(tv);
      pval.push(isFinite(tv) ? 2 * (1 - normalCdf(Math.abs(tv))) : NaN);
    }
    var fStat = (k > 1 && df > 0 && rss > 0) ? ((tss - rss) / (k - 1)) / (rss / df) : NaN;
    return {
      beta: beta, se: se, t: tstat, p: pval, r2: r2,
      adjR2: df > 0 ? 1 - (1 - r2) * (n - 1) / df : r2,
      rss: rss, tss: tss, n: n, k: k, df: df, sigma: Math.sqrt(sigma2),
      fitted: yhat, residuals: resid, f: fStat,
      coefTable: beta.map(function(b, idx){
        return { name: 'x' + idx, coef: b, se: se[idx], t: tstat[idx], p: pval[idx] };
      })
    };
  }

  function normalCdf(x){
    var t = 1 / (1 + 0.2316419 * Math.abs(x));
    var d = 0.3989423 * Math.exp(-x * x / 2);
    var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return x > 0 ? 1 - p : p;
  }

  /** 构造含截距的设计矩阵。 */
  function design(cols, intercept){
    var n = cols[0].length, out = [], i;
    for (i = 0; i < n; i++){
      var row = intercept === false ? [] : [1];
      for (var j = 0; j < cols.length; j++) row.push(cols[j][i]);
      out.push(row);
    }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 2. 双重差分
   * ------------------------------------------------------------------------ */

  /**
   * 2×2 DID：ATT = (处理组前后差) − (对照组前后差)。
   * 它假设「没有处理的话，两组会平行地走」——这是全部争议的来源。
   */
  function did2x2(rows){
    var cells = { t0: [], t1: [], c0: [], c1: [] }, i;
    for (i = 0; i < rows.length; i++){
      var r = rows[i];
      var key = (r.treated ? 't' : 'c') + (r.post ? '1' : '0');
      cells[key].push(r.y);
    }
    var t0 = mean(cells.t0), t1 = mean(cells.t1), c0 = mean(cells.c0), c1 = mean(cells.c1);
    var att = (t1 - t0) - (c1 - c0);
    return {
      att: att,
      treatedChange: t1 - t0, controlChange: c1 - c0,
      means: { t0: t0, t1: t1, c0: c0, c1: c1 },
      cells: { t0: cells.t0.length, t1: cells.t1.length, c0: cells.c0.length, c1: cells.c1.length }
    };
  }

  /**
   * 面板双向固定效应：先把每个观测减去个体均值与时间均值、加回总均值，
   * 再对去均值后的 D 做回归。这样个体与时间的不可观测异质性都被吸收。
   */
  function twfe(rows, yKey, dKey){
    yKey = yKey || 'y'; dKey = dKey || 'd';
    var i, n = rows.length;
    var unitSum = {}, unitCnt = {}, timeSum = {}, timeCnt = {}, grand = 0;
    for (i = 0; i < n; i++){
      var r = rows[i], u = r.unit, t = r.time;
      unitSum[u] = (unitSum[u] || 0) + r[yKey]; unitCnt[u] = (unitCnt[u] || 0) + 1;
      timeSum[t] = (timeSum[t] || 0) + r[yKey]; timeCnt[t] = (timeCnt[t] || 0) + 1;
      grand += r[yKey];
    }
    grand /= n;
    var ytil = [], dtil = [];
    for (i = 0; i < n; i++){
      var rr = rows[i];
      var uy = unitSum[rr.unit] / unitCnt[rr.unit];
      var ty = timeSum[rr.time] / timeCnt[rr.time];
      ytil.push(rr[yKey] - uy - ty + grand);
      var du = 0, dc = 0;
      for (var k = 0; k < n; k++){
        if (rows[k].unit === rr.unit) du += rows[k][dKey];
        if (rows[k].time === rr.time) dc += rows[k][dKey];
      }
      dtil.push(rr[dKey] - du / unitCnt[rr.unit] - dc / timeCnt[rr.time] + mean(rows.map(function(x){ return x[dKey]; })));
    }
    // 单变量回归（无截距）
    var num = 0, den = 0;
    for (i = 0; i < n; i++){ num += dtil[i] * ytil[i]; den += sq(dtil[i]); }
    var beta = den > 0 ? num / den : NaN;
    var resid = [], rss = 0;
    for (i = 0; i < n; i++){ var e = ytil[i] - beta * dtil[i]; resid.push(e); rss += sq(e); }
    var nUnits = Object.keys(unitSum).length, nTimes = Object.keys(timeSum).length;
    var df = n - nUnits - nTimes + 1;
    var sigma2 = df > 0 ? rss / df : NaN;
    var seBeta = (den > 0 && sigma2 > 0) ? Math.sqrt(sigma2 / den) : NaN;
    var tv = seBeta > 0 ? beta / seBeta : NaN;
    return {
      att: beta, se: seBeta, t: tv, p: isFinite(tv) ? 2 * (1 - normalCdf(Math.abs(tv))) : NaN,
      df: df, n: n, rss: rss, units: nUnits, times: nTimes
    };
  }

  /**
   * 交错采纳（staggered）的队列 DID：
   * 对每个采纳队列 g，用「还没被处理」的队列做对照，再按规模加权。
   * 这避免了「已处理单位当对照」带来的负权重问题。
   */
  function staggeredDID(rows, adoptKey, unitKey, timeKey, yKey){
    adoptKey = adoptKey || 'adopt'; unitKey = unitKey || 'unit'; timeKey = timeKey || 'time'; yKey = yKey || 'y';
    var cohorts = {}, i;
    for (i = 0; i < rows.length; i++){
      var a = rows[i][adoptKey];
      if (a === null || a === undefined || a === Infinity) continue;
      cohorts[a] = (cohorts[a] || 0) + 1;
    }
    var gs = Object.keys(cohorts).map(Number).sort(function(x, y){ return x - y; });
    var results = [], totalW = 0, weighted = 0;
    for (var gi = 0; gi < gs.length; gi++){
      var g = gs[gi];
      var diffPre = [], diffPost = [];
      var units = {};
      for (i = 0; i < rows.length; i++) units[rows[i][unitKey]] = 1;
      var ukeys = Object.keys(units);
      for (var ui = 0; ui < ukeys.length; ui++){
        var u = ukeys[ui];
        var uRows = rows.filter(function(r){ return String(r[unitKey]) === String(u); });
        var adopt = uRows.length ? uRows[0][adoptKey] : null;
        var isTreated = adopt === g;
        var isControl = adopt === null || adopt === undefined || adopt === Infinity || adopt > g;
        if (!isTreated && !isControl) continue;
        var pre = uRows.filter(function(r){ return r[timeKey] < g; });
        var post = uRows.filter(function(r){ return r[timeKey] >= g; });
        if (!pre.length || !post.length) continue;
        var d = mean(post.map(function(r){ return r[yKey]; })) - mean(pre.map(function(r){ return r[yKey]; }));
        if (isTreated) diffPost.push(d); else diffPre.push(d);
      }
      if (!diffPost.length || !diffPre.length) continue;
      var att = mean(diffPost) - mean(diffPre);
      var w = diffPost.length;
      totalW += w; weighted += att * w;
      results.push({ cohort: g, att: att, nTreated: diffPost.length, nControl: diffPre.length });
    }
    return {
      cohorts: results,
      overall: totalW > 0 ? weighted / totalW : NaN,
      nCohorts: results.length
    };
  }

  /* --------------------------------------------------------------------------
   * 3. 事件研究
   * ------------------------------------------------------------------------ */

  /**
   * 动态效应：把「相对处理时点的时间」拆成一系列虚拟变量。
   * 处理前的系数若显著不为 0，平行趋势就站不住，DID 的前提就没了。
   */
  function eventStudy(rows, opts){
    opts = opts || {};
    var adoptKey = opts.adoptKey || 'adopt', timeKey = opts.timeKey || 'time';
    var unitKey = opts.unitKey || 'unit', yKey = opts.yKey || 'y';
    var minK = opts.minK === undefined ? -5 : opts.minK;
    var maxK = opts.maxK === undefined ? 5 : opts.maxK;
    var refK = opts.refK === undefined ? -1 : opts.refK;
    var i, j, n = rows.length;

    /* 尾部截断会污染参照组：若某个处理单位的最后一个相对期超出 maxK，
     * 它就会被当成「参照期」，把所有系数整体压低。这里自动补足窗口。 */
    if (opts.autoExtend !== false){
      for (i = 0; i < n; i++){
        var ad = rows[i][adoptKey];
        if (!isNum(ad)) continue;
        var rl = rows[i][timeKey] - ad;
        if (rl > maxK) maxK = rl;
      }
    }

    var unitMean = {}, timeMean = {}, grand = 0;
    for (i = 0; i < n; i++){
      var r = rows[i];
      unitMean[r[unitKey]] = (unitMean[r[unitKey]] || 0) + r[yKey];
      timeMean[r[timeKey]] = (timeMean[r[timeKey]] || 0) + r[yKey];
    }
    var uCnt = {}, tCnt = {};
    for (i = 0; i < n; i++){ uCnt[rows[i][unitKey]] = (uCnt[rows[i][unitKey]] || 0) + 1; tCnt[rows[i][timeKey]] = (tCnt[rows[i][timeKey]] || 0) + 1; }
    for (i = 0; i < n; i++) grand += rows[i][yKey];
    grand /= n;

    var ks = [];
    for (var kk = minK; kk <= maxK; kk++) if (kk !== refK) ks.push(kk);
    var cols = [], yv = [];
    for (i = 0; i < n; i++){
      var rr = rows[i];
      var rel = rr[timeKey] - rr[adoptKey];
      var row = [];
      for (j = 0; j < ks.length; j++) row.push(rel === ks[j] ? 1 : 0);
      cols.push(row);
      yv.push(rr[yKey] - unitMean[rr[unitKey]] / uCnt[rr[unitKey]] - timeMean[rr[timeKey]] / tCnt[rr[timeKey]] + grand);
    }
    /* 关键：虚拟变量本身也要做同样的双向去均值。
     * 直接用原始 0/1 对去均值后的 y 回归，会把固定效应里被吸收掉的那部分
     * 重新算进系数里——这是手写事件研究最常见的错。 */
    var dUnit = [], dTime = [], dGrand = [];
    for (j = 0; j < ks.length; j++){ dUnit.push({}); dTime.push({}); dGrand.push(0); }
    for (i = 0; i < n; i++){
      for (j = 0; j < ks.length; j++){
        var uu = rows[i][unitKey], tt2 = rows[i][timeKey];
        if (!dUnit[j][uu]) dUnit[j][uu] = 0;
        dUnit[j][uu] += cols[i][j];
        if (!dTime[j][tt2]) dTime[j][tt2] = 0;
        dTime[j][tt2] += cols[i][j];
        dGrand[j] += cols[i][j];
      }
    }
    for (j = 0; j < ks.length; j++) dGrand[j] /= n;
    for (i = 0; i < n; i++){
      for (j = 0; j < ks.length; j++){
        var u2 = rows[i][unitKey], t3 = rows[i][timeKey];
        cols[i][j] = cols[i][j] - dUnit[j][u2] / uCnt[u2] - dTime[j][t3] / tCnt[t3] + dGrand[j];
      }
    }
    var fit = ols(cols, yv, {});
    if (fit.error) return fit;
    /* 完美拟合时残差是 1e-15 量级的浮点噪声，除以同样小的标准误会造出
     * 「显著」的假象。凡是相对量级可忽略的系数，一律按 0 处理并给 p=1。 */
    var maxAbs = 0;
    for (j = 0; j < fit.beta.length; j++) maxAbs = Math.max(maxAbs, Math.abs(fit.beta[j]));
    var eps = Math.max(maxAbs * 1e-9, 1e-12);
    var table = ks.map(function(k, idx){
      var zero = Math.abs(fit.beta[idx]) < eps;
      return {
        k: k, coef: zero ? 0 : fit.beta[idx], se: zero ? 0 : fit.se[idx],
        t: zero ? 0 : fit.t[idx], p: zero ? 1 : fit.p[idx], numericalZero: zero
      };
    });
    var pre = table.filter(function(x){ return x.k < 0; });
    var post = table.filter(function(x){ return x.k >= 0; });
    var preWrong = pre.filter(function(x){ return isFinite(x.p) && x.p < 0.05; });
    return {
      table: table, pre: pre, post: post,
      preTrendViolations: preWrong.length,
      parallelTrendsOK: preWrong.length === 0,
      postMean: mean(post.map(function(x){ return x.coef; })),
      refPeriod: refK
    };
  }

  /**
   * 安慰剂检验：把处理时点往前挪 s 期，若还能「测出」效应，说明原结果可疑。
   */
  function placeboTest(rows, shift, opts){
    opts = opts || {};
    var adoptKey = opts.adoptKey || 'adopt', timeKey = opts.timeKey || 'time';
    var shifted = rows.map(function(r){
      var o = {};
      for (var k in r) if (Object.prototype.hasOwnProperty.call(r, k)) o[k] = r[k];
      o[adoptKey] = r[adoptKey] - shift;
      return o;
    });
    var real = did2x2Simple(rows, opts);
    var fake = did2x2Simple(shifted, opts);
    return {
      realEffect: real, fakeEffect: fake,
      suspicious: Math.abs(fake) > Math.abs(real) * 0.5 && Math.abs(real) > 1e-9,
      ratio: Math.abs(real) > 1e-9 ? fake / real : NaN
    };
  }

  function did2x2Simple(rows, opts){
    opts = opts || {};
    var adoptKey = opts.adoptKey || 'adopt', timeKey = opts.timeKey || 'time';
    var unitKey = opts.unitKey || 'unit', yKey = opts.yKey || 'y';
    var units = {};
    rows.forEach(function(r){ units[r[unitKey]] = 1; });
    var keys = Object.keys(units);
    var gs = rows.map(function(r){ return r[adoptKey]; }).filter(function(v){ return isNum(v); });
    if (!gs.length) return NaN;
    var cutoff = Math.min.apply(null, gs);
    var dT = [], dC = [];
    keys.forEach(function(u){
      var ur = rows.filter(function(r){ return String(r[unitKey]) === String(u); });
      var adopt = ur[0][adoptKey];
      var pre = ur.filter(function(r){ return r[timeKey] < cutoff; });
      var post = ur.filter(function(r){ return r[timeKey] >= cutoff; });
      if (!pre.length || !post.length) return;
      var d = mean(post.map(function(r){ return r[yKey]; })) - mean(pre.map(function(r){ return r[yKey]; }));
      if (adopt === cutoff) dT.push(d); else if (!isNum(adopt) || adopt > cutoff) dC.push(d);
    });
    if (!dT.length || !dC.length) return NaN;
    return mean(dT) - mean(dC);
  }

  /* --------------------------------------------------------------------------
   * 4. 合成控制
   * ------------------------------------------------------------------------ */

  /**
   * 合成控制：找一组权重 w（w≥0, Σw=1），让「合成对照」在处理前的轨迹
   * 尽可能贴近处理单位。处理后的差距，就是效应。
   * 权重非负且和为一，是为了不让某个对照被「反向外推」成负权重的怪物。
   */
  function syntheticControl(target, donors, opts){
    opts = opts || {};
    var iters = opts.iterations || 3000;
    var lr = opts.lr || 0.01;
    var J = donors.length, T = target.length, i, j;
    var w = [];
    for (j = 0; j < J; j++) w.push(1 / J);

    function loss(w){
      var s = 0, t;
      for (t = 0; t < T; t++){
        var pred = 0;
        for (j = 0; j < J; j++) pred += w[j] * donors[j][t];
        s += sq(target[t] - pred);
      }
      return s / T;
    }

    var best = w.slice(), bestL = loss(w);
    var cur = w.slice(), curL = bestL;
    for (var it = 0; it < iters; it++){
      var grad = [];
      for (j = 0; j < J; j++){
        var g = 0, t2;
        for (t2 = 0; t2 < T; t2++){
          var pred2 = 0;
          for (var jj = 0; jj < J; jj++) pred2 += cur[jj] * donors[jj][t2];
          g += -2 * (target[t2] - pred2) * donors[j][t2] / T;
        }
        grad.push(g);
      }
      // 投影到单纯形：先梯度步，再截断负值、归一化
      var nw = [], s = 0;
      for (j = 0; j < J; j++){ var v = cur[j] - lr * grad[j] * (10 + it * 0.01); nw.push(Math.max(v, 0)); s += Math.max(v, 0); }
      if (s <= 0) nw = w.slice();
      else for (j = 0; j < J; j++) nw[j] /= s;
      var nl = loss(nw);
      if (nl < curL){ cur = nw; curL = nl; if (nl < bestL){ best = nw.slice(); bestL = nl; } }
      else { lr *= 0.999; }
    }

    var synthPre = [], gapsPre = [], preRmspe = 0;
    for (i = 0; i < T; i++){
      var pv = 0;
      for (j = 0; j < J; j++) pv += best[j] * donors[j][i];
      synthPre.push(pv);
      var gap = target[i] - pv;
      gapsPre.push(gap);
      preRmspe += sq(gap);
    }
    preRmspe = Math.sqrt(preRmspe / Math.max(T, 1));
    return {
      weights: best, loss: bestL, preRmspe: preRmspe,
      synthetic: synthPre, gaps: gapsPre,
      effectiveDonors: best.filter(function(x){ return x > 0.01; }).length
    };
  }

  /**
   * 合成控制的 placebo 推断：给每个对照都做一次「假处理」，
   * 看真实单位的效应在 placebo 分布里排第几。小样本下比 p 值诚实。
   */
  function placeboInference(target, donors, postStart, opts){
    var T = target.length, J = donors.length, i, j;
    var real = syntheticControl(target.slice(0, postStart), donors.map(function(d){ return d.slice(0, postStart); }), opts);
    var realPost = 0;
    for (i = postStart; i < T; i++){
      var pv = 0;
      for (j = 0; j < J; j++) pv += real.weights[j] * donors[j][i];
      realPost += Math.abs(target[i] - pv);
    }
    realPost /= Math.max(T - postStart, 1);

    var placebos = [];
    for (j = 0; j < J; j++){
      var others = donors.filter(function(_, idx){ return idx !== j; });
      if (!others.length) continue;
      var fit = syntheticControl(donors[j].slice(0, postStart), others.map(function(d){ return d.slice(0, postStart); }), opts);
      var avg = 0;
      for (i = postStart; i < T; i++){
        var pp = 0;
        for (var jj = 0; jj < others.length; jj++) pp += fit.weights[jj] * others[jj][i];
        avg += Math.abs(donors[j][i] - pp);
      }
      avg /= Math.max(T - postStart, 1);
      placebos.push(avg);
    }
    var worse = placebos.filter(function(x){ return x >= realPost; }).length;
    return {
      realPostGap: realPost, placeboGaps: placebos,
      rank: worse + 1, total: placebos.length + 1,
      pValue: (worse + 1) / (placebos.length + 1)
    };
  }

  /* --------------------------------------------------------------------------
   * 5. 断点回归
   * ------------------------------------------------------------------------ */

  /**
   * 锐断点：在 cutoff 两侧各做一条局部直线，取它们在 cutoff 处的差值。
   * 三角核给靠近断点的点更大权重——离得远的点讲的是另一个故事。
   */
  function rddSharp(rows, cutoff, bandwidth, opts){
    opts = opts || {};
    bandwidth = bandwidth || 1;
    var left = [], right = [], i;
    for (i = 0; i < rows.length; i++){
      var r = rows[i];
      var dist = r.x - cutoff;
      if (Math.abs(dist) > bandwidth) continue;
      var w = 1 - Math.abs(dist) / bandwidth;
      if (dist < 0) left.push({ x: dist, y: r.y, w: w });
      else right.push({ x: dist, y: r.y, w: w });
    }
    if (left.length < 3 || right.length < 3) return { error: '断点两侧样本不足' };

    function wlsLocal(side){
      var sw = 0, swx = 0, swy = 0, swxx = 0, swxy = 0, k;
      for (k = 0; k < side.length; k++){
        var o = side[k];
        sw += o.w; swx += o.w * o.x; swy += o.w * o.y;
        swxx += o.w * o.x * o.x; swxy += o.w * o.x * o.y;
      }
      var det = sw * swxx - swx * swx;
      if (Math.abs(det) < 1e-12) return { a: swy / sw, b: 0 };
      var b = (sw * swxy - swx * swy) / det;
      var a = (swy - b * swx) / sw;
      return { a: a, b: b };
    }
    var L = wlsLocal(left), R = wlsLocal(right);
    var jump = R.a - L.a;
    // 断点处标准误（近似：两侧残差方差 / 有效样本）
    var resVar = 0, cnt = 0, k2;
    for (k2 = 0; k2 < left.length; k2++){ var e1 = left[k2].y - (L.a + L.b * left[k2].x); resVar += e1 * e1; cnt++; }
    for (k2 = 0; k2 < right.length; k2++){ var e2 = right[k2].y - (R.a + R.b * right[k2].x); resVar += e2 * e2; cnt++; }
    resVar /= Math.max(cnt - 4, 1);
    var seJump = Math.sqrt(resVar * (1 / left.length + 1 / right.length));
    return {
      jump: jump, se: seJump,
      t: seJump > 0 ? jump / seJump : NaN,
      p: seJump > 0 ? 2 * (1 - normalCdf(Math.abs(jump / seJump))) : NaN,
      leftIntercept: L.a, rightIntercept: R.a,
      leftSlope: L.b, rightSlope: R.b,
      nLeft: left.length, nRight: right.length, bandwidth: bandwidth
    };
  }

  /**
   * 模糊断点：遵守率不到 100% 时，用「断点对处理的跳跃」去除「断点对结果的跳跃」。
   * 这就是 Wald 估计量，本质上是 RDD 版的 IV。
   */
  function rddFuzzy(rows, cutoff, bandwidth){
    var left = [], right = [], i;
    for (i = 0; i < rows.length; i++){
      var r = rows[i];
      var d = r.x - cutoff;
      if (Math.abs(d) > bandwidth) continue;
      (d < 0 ? left : right).push(r);
    }
    if (left.length < 3 || right.length < 3) return { error: '样本不足' };
    var yL = mean(left.map(function(r){ return r.y; })), yR = mean(right.map(function(r){ return r.y; }));
    var dL = mean(left.map(function(r){ return r.d ? 1 : 0; })), dR = mean(right.map(function(r){ return r.d ? 1 : 0; }));
    var firstStage = dR - dL;
    if (Math.abs(firstStage) < 1e-9) return { error: '断点对处理没有影响，无法识别' };
    return {
      wald: (yR - yL) / firstStage, firstStage: firstStage,
      reducedForm: yR - yL, compliance: firstStage,
      interpretation: '遵守者（compliers）的局部平均处理效应'
    };
  }

  /** 带宽选择的拇指规则：h ∝ n^{-1/5}，按 x 的标准差缩放。 */
  function rddBandwidth(xs){
    var m = mean(xs), v = 0, i;
    for (i = 0; i < xs.length; i++) v += sq(xs[i] - m);
    v = Math.sqrt(v / Math.max(xs.length - 1, 1));
    var h = 1.84 * v * Math.pow(xs.length, -0.2);
    return { bandwidth: h, sd: v, rule: 'IK 拇指规则近似' };
  }

  /* --------------------------------------------------------------------------
   * 6. 工具变量
   * ------------------------------------------------------------------------ */

  /**
   * 2SLS：第一阶段用 Z 预测内生 X，第二阶段用预测值代替 X。
   * 工具必须满足：与 X 相关（相关性），只通过 X 影响 Y（排他性）。
   * 排他性无法用数据检验，只能靠论证。
   */
  function iv2sls(y, Xexog, Xendog, Z){
    var n = y.length, i, j;
    var Xe = Xexog ? Xexog : [];
    // 第一阶段：Xendog ~ [1, Xexog, Z]
    var firstX = [], firstY = Xendog;
    for (i = 0; i < n; i++){
      var row = [1];
      for (j = 0; j < Xe.length; j++) row.push(Xe[j][i]);
      for (j = 0; j < Z.length; j++) row.push(Z[j][i]);
      firstX.push(row);
    }
    var f1 = ols(firstX, firstY);
    if (f1.error) return f1;
    var xhat = f1.fitted;
    // 弱工具：Z 的联合 F
    var r2first = f1.r2, kZ = Z.length;
    var fWeak = (r2first / kZ) / ((1 - r2first) / Math.max(n - kZ - 1, 1));
    // 第二阶段：y ~ [1, Xexog, xhat]
    var secondX = [];
    for (i = 0; i < n; i++){
      var r2 = [1];
      for (j = 0; j < Xe.length; j++) r2.push(Xe[j][i]);
      r2.push(xhat[i]);
      secondX.push(r2);
    }
    var f2 = ols(secondX, y);
    if (f2.error) return f2;
    var betaIV = f2.beta[f2.beta.length - 1];
    return {
      beta: betaIV, se: f2.se[f2.se.length - 1],
      t: f2.t[f2.t.length - 1], p: f2.p[f2.p.length - 1],
      firstStageR2: r2first, weakF: fWeak,
      weak: fWeak < 10,
      allCoef: f2,
      verdict: fWeak < 10 ? '弱工具：估计量偏倚可能比 OLS 还大' : '工具强度可接受（F>10）'
    };
  }

  /** 过度识别：工具多于内生变量时，可用 Sargan 检验排他性（仅在同方差下有效）。 */
  function sarganTest(resid, Z, n){
    var X = design(Z, true);
    var f = ols(X, resid);
    if (f.error) return f;
    var stat = n * f.r2;
    return { statistic: stat, df: Z.length - 1, overidentified: Z.length > 1, note: 'p 值大才不能拒绝排他性' };
  }

  /* --------------------------------------------------------------------------
   * 7. 倾向得分
   * ------------------------------------------------------------------------ */

  /**
   * logit：IRLS 迭代。倾向得分把「多维协变量」压成一维，
   * 代价是压的过程假设了函数形式——所以匹配后必须查平衡。
   */
  function logit(X, y, opts){
    opts = opts || {};
    var n = X.length, k = X[0].length, i, j, iter;
    var beta = [];
    for (j = 0; j < k; j++) beta.push(0);
    var maxIter = opts.maxIter || 60, tol = opts.tol || 1e-8;
    for (iter = 0; iter < maxIter; iter++){
      var W = [], z = [], grad = [], H = [];
      for (j = 0; j < k; j++){ grad.push(0); H.push([]); for (var c = 0; c < k; c++) H[j].push(0); }
      for (i = 0; i < n; i++){
        var eta = 0;
        for (j = 0; j < k; j++) eta += X[i][j] * beta[j];
        var p = 1 / (1 + Math.exp(-eta));
        var w = Math.max(p * (1 - p), 1e-10);
        for (j = 0; j < k; j++){
          grad[j] += X[i][j] * (y[i] - p);
          for (var c2 = 0; c2 < k; c2++) H[j][c2] += X[i][j] * X[i][c2] * w;
        }
      }
      for (j = 0; j < k; j++) H[j][j] += 1e-8;
      var Hinv = inverse(H);
      if (!Hinv) break;
      var step = matVec(Hinv, grad);
      var maxStep = 0;
      for (j = 0; j < k; j++) maxStep = Math.max(maxStep, Math.abs(step[j]));
      var scale = maxStep > 1 ? 1 / maxStep : 1;
      for (j = 0; j < k; j++) beta[j] += step[j] * scale;
      if (maxStep < tol) break;
    }
    var ps = [];
    for (i = 0; i < n; i++){
      var e = 0;
      for (j = 0; j < k; j++) e += X[i][j] * beta[j];
      ps.push(1 / (1 + Math.exp(-e)));
    }
    return { beta: beta, ps: ps, iterations: iter };
  }

  /**
   * 最近邻匹配 ATT：为每个处理单位找一个倾向得分最接近的对照，
   * 差值平均即为 ATT。匹配后要看协变量平衡，不平衡就白匹配了。
   */
  function psmATT(rows, covKeys, treatKey, yKey, opts){
    opts = opts || {};
    treatKey = treatKey || 'treat'; yKey = yKey || 'y';
    var n = rows.length, i, j;
    var cols = [];
    for (j = 0; j < covKeys.length; j++) cols.push(rows.map(function(r){ return r[covKeys[j]]; }));
    var X = design(cols, true);
    var yv = rows.map(function(r){ return r[treatKey] ? 1 : 0; });
    var fit = logit(X, yv);
    var ps = fit.ps;
    var treated = [], control = [];
    for (i = 0; i < n; i++){
      var rec = { idx: i, ps: ps[i], y: rows[i][yKey] };
      if (rows[i][treatKey]) treated.push(rec); else control.push(rec);
    }
    if (!treated.length || !control.length) return { error: '处理组或对照组为空' };
    var matched = [], usedControl = {};
    var attSum = 0, pairs = 0;
    for (i = 0; i < treated.length; i++){
      var best = null, bestD = Infinity;
      for (j = 0; j < control.length; j++){
        var d = Math.abs(control[j].ps - treated[i].ps);
        if (d < bestD){ bestD = d; best = control[j]; }
      }
      if (best && bestD < (opts.caliper || 0.2)){
        attSum += treated[i].y - best.y;
        pairs++;
        usedControl[best.idx] = true;
        matched.push({ t: treated[i].idx, c: best.idx, dist: bestD });
      }
    }
    // 匹配后平衡：标准化均值差
    var balance = covKeys.map(function(k, ci){
      var tVals = [], cVals = [];
      for (i = 0; i < rows.length; i++){
        if (rows[i][treatKey]) tVals.push(rows[i][k]);
      }
      matched.forEach(function(m){ cVals.push(rows[m.c][k]); });
      var mt = mean(tVals), mc = mean(cVals);
      var sd = Math.sqrt((variance(tVals) + variance(cVals)) / 2);
      return { covariate: k, smd: sd > 0 ? (mt - mc) / sd : 0, meanTreated: mt, meanControl: mc };
    });
    return {
      att: pairs > 0 ? attSum / pairs : NaN,
      pairs: pairs, matchedRatio: pairs / treated.length,
      balance: balance,
      balanced: balance.every(function(b){ return Math.abs(b.smd) < 0.1; }),
      psModel: fit
    };
  }

  function variance(a){
    if (a.length < 2) return 0;
    var m = mean(a), s = 0, i;
    for (i = 0; i < a.length; i++) s += sq(a[i] - m);
    return s / (a.length - 1);
  }

  /** IPTW：用 1/ps 与 1/(1-ps) 加权，构造一个「伪总体」。 */
  function iptw(rows, covKeys, treatKey, yKey, trim){
    trim = trim || 0.01;
    var cols = [];
    covKeys.forEach(function(k){ cols.push(rows.map(function(r){ return r[k]; })); });
    var X = design(cols, true);
    var d = rows.map(function(r){ return r[treatKey] ? 1 : 0; });
    var fit = logit(X, d);
    var sumT = 0, sumC = 0, wT = 0, wC = 0, i;
    for (i = 0; i < rows.length; i++){
      var p = Math.min(Math.max(fit.ps[i], trim), 1 - trim);
      if (d[i]){ var w1 = 1 / p; sumT += w1 * rows[i][yKey]; wT += w1; }
      else { var w0 = 1 / (1 - p); sumC += w0 * rows[i][yKey]; wC += w0; }
    }
    return {
      att: (wT > 0 ? sumT / wT : 0) - (wC > 0 ? sumC / wC : 0),
      essTreated: wT > 0 ? sq(wT) / 1 : 0,
      maxWeight: Math.max.apply(null, fit.ps.map(function(p){ return 1 / Math.min(Math.max(p, trim), 1 - trim); })),
      overlapLow: fit.ps.filter(function(p){ return p < 0.05 || p > 0.95; }).length
    };
  }

  /** AIPW：结果模型 + 倾向模型，任一正确即一致。 */
  function aipw(rows, covKeys, treatKey, yKey){
    var cols = [];
    covKeys.forEach(function(k){ cols.push(rows.map(function(r){ return r[k]; })); });
    var Xc = design(cols, true);
    var d = rows.map(function(r){ return r[treatKey] ? 1 : 0; });
    var y = rows.map(function(r){ return r[yKey]; });
    var psFit = logit(Xc, d);
    // 分别拟合处理组/对照组的结果模型
    var idxT = [], idxC = [];
    for (var i = 0; i < rows.length; i++) (d[i] ? idxT : idxC).push(i);
    if (!idxT.length || !idxC.length) return { error: '两组都需要样本' };
    var Xt = idxT.map(function(k){ return Xc[k]; });
    var Xc2 = idxC.map(function(k){ return Xc[k]; });
    var fitT = ols(Xt, idxT.map(function(k){ return y[k]; }));
    var fitC = ols(Xc2, idxC.map(function(k){ return y[k]; }));
    if (fitT.error || fitC.error) return { error: '结果模型失败' };
    var predT = [], predC = [];
    for (i = 0; i < rows.length; i++){
      var row = Xc[i], a = 0, b = 0, j;
      for (j = 0; j < row.length; j++){ a += row[j] * fitT.beta[j]; b += row[j] * fitC.beta[j]; }
      predT.push(a); predC.push(b);
    }
    var s = 0, cnt = 0;
    for (i = 0; i < rows.length; i++){
      var p = Math.min(Math.max(psFit.ps[i], 0.01), 0.99);
      var contrib = predT[i] - predC[i];
      if (d[i]) contrib += (y[i] - predT[i]) / p;
      else contrib -= (y[i] - predC[i]) / (1 - p);
      s += contrib; cnt++;
    }
    return { att: s / cnt, n: cnt, method: 'AIPW（双重稳健）' };
  }

  /* --------------------------------------------------------------------------
   * 8. 中介与中断时间序列
   * ------------------------------------------------------------------------ */

  /**
   * 中介：X 通过 M 影响 Y 的部分叫间接效应（a·b），
   * 不通过 M 的部分叫直接效应（c'）。总效应 = c' + a·b。
   */
  function mediation(x, m, y){
    var n = x.length, i;
    var cFit = ols(design([x], true), y);
    var aFit = ols(design([x], true), m);
    var bFit = ols(design([x, m], true), y);
    var a = aFit.beta[1], b = bFit.beta[2], cp = bFit.beta[1];
    var total = cFit.beta[1];
    // Sobel 标准误
    var seA = aFit.se[1], seB = bFit.se[2];
    var sobelSE = Math.sqrt(sq(b) * sq(seA) + sq(a) * sq(seB));
    var zSobel = sobelSE > 0 ? (a * b) / sobelSE : NaN;
    return {
      total: total, direct: cp, indirect: a * b,
      proportionMediated: Math.abs(total) > 1e-12 ? (a * b) / total : NaN,
      a: a, b: b, sobelZ: zSobel,
      sobelP: isFinite(zSobel) ? 2 * (1 - normalCdf(Math.abs(zSobel))) : NaN,
      checkAdditivity: Math.abs(total - (cp + a * b))
    };
  }

  /**
   * 中断时间序列：政策同时改变「水平」和「斜率」。
   * y_t = β0 + β1·t + β2·post + β3·post·(t-t0)
   * β2 是跳变，β3 是斜率改变。
   */
  function interruptedTS(y, t0, opts){
    opts = opts || {};
    var n = y.length, i;
    var X = [], yv = [];
    for (i = 0; i < n; i++){
      var t = i + 1, post = t >= t0 ? 1 : 0;
      X.push([1, t, post, post * (t - t0)]);
      yv.push(y[i]);
    }
    var fit = ols(X, yv);
    if (fit.error) return fit;
    return {
      levelShift: fit.beta[2], levelSE: fit.se[2], levelP: fit.p[2],
      slopeChange: fit.beta[3], slopeSE: fit.se[3], slopeP: fit.p[3],
      preSlope: fit.beta[1], postSlope: fit.beta[1] + fit.beta[3],
      r2: fit.r2, fit: fit
    };
  }

  /* --------------------------------------------------------------------------
   * 9. 敏感性分析
   * ------------------------------------------------------------------------ */

  /**
   * E-value：一个未观测混杂要强到什么程度，才能把观察到的效应完全解释掉。
   * RR 的公式：E = RR + sqrt(RR·(RR-1))。它把「稳健性」变成一个可比的数。
   */
  function eValue(rr, rrLow){
    function ev(r){
      if (!(r > 1)) return 1;
      return r + Math.sqrt(r * (r - 1));
    }
    var point = ev(rr);
    var bound = rrLow === undefined ? null : ev(rrLow);
    return {
      eValue: point, eValueCI: bound,
      interpretation: '未观测混杂需与处理、结果都达到 RR≥' + point.toFixed(2) + ' 的关联强度，才能解释掉这个效应'
    };
  }

  /** 从标准化均值差反推：遗漏变量要让结论翻转，需要多大的偏误。 */
  function omittedBias(estimate, se, n, rho){
    rho = rho || 1;
    // 偏误 ≈ rho · σ_x · σ_y 的部分；这里给出「偏误/标准误」的敏感度
    return {
      biasToNull: Math.abs(estimate),
      biasInSE: Math.abs(estimate) / Math.max(se, 1e-12),
      conclusion: Math.abs(estimate) / Math.max(se, 1e-12) > 1.96 ? '需相当强的遗漏变量才能翻转' : '本就不稳，别急着下结论'
    };
  }

  /* --------------------------------------------------------------------------
   * 10. 叙事
   * ------------------------------------------------------------------------ */

  function narrateDID(res){
    var out = [];
    out.push('处理组前后变化 ' + res.treatedChange.toFixed(2) + '，对照组 ' + res.controlChange.toFixed(2) + '。');
    out.push('净效应（DID）= ' + res.att.toFixed(2) + '。这个数字的全部合法性，都建立在「两组本来会平行地走」上。');
    if (Math.abs(res.controlChange) > Math.abs(res.treatedChange)) out.push('对照组自己也在变，且幅度更大——说明时间趋势很强，不扣掉它就会把趋势当成政策效果。');
    return out;
  }

  function narrateEvent(es){
    var out = [];
    if (es.parallelTrendsOK) out.push('处理前各期系数均不显著，平行趋势假设暂时站得住。');
    else out.push('处理前有 ' + es.preTrendViolations + ' 个系数显著不为 0，说明两组在政策之前就已经分道扬镳，DID 结论要打折扣。');
    out.push('处理后平均效应 ' + es.postMean.toFixed(2) + '；若效应随时间递增，说明它需要时间发酵，而不是一次性冲击。');
    return out;
  }

  function narrateRDD(r){
    if (r.error) return [r.error];
    var out = [];
    out.push('断点处跳跃 ' + r.jump.toFixed(3) + '（标准误 ' + (isFinite(r.se) ? r.se.toFixed(3) : '—') + '）。');
    out.push('左侧斜率 ' + r.leftSlope.toFixed(2) + '，右侧 ' + r.rightSlope.toFixed(2) + '；斜率若相差很大，说明断点不只改变了水平，也改变了趋势。');
    out.push('RDD 的效应是「断点附近的局部效应」，不能外推到远离阈值的人群——这是它最容易被误用的地方。');
    return out;
  }

  function narrateIV(iv){
    if (iv.error) return [iv.error];
    var out = [];
    out.push('2SLS 估计 ' + iv.beta.toFixed(3) + '，第一阶段 R² = ' + iv.firstStageR2.toFixed(3) + '，F = ' + iv.weakF.toFixed(1) + '。');
    out.push(iv.verdict + '。');
    out.push('IV 估计的是「被工具推动的那部分人」的效应（LATE），不是所有人的平均效应。');
    return out;
  }

  function narrateSC(sc){
    var out = [];
    out.push('合成控制用了 ' + sc.effectiveDonors + ' 个有效对照，处理前 RMSPE = ' + sc.preRmspe.toFixed(3) + '。');
    if (sc.preRmspe > 0.15 * (Math.abs(mean(sc.synthetic)) + 1e-9)) out.push('处理前拟合偏差偏大，合成对照不像「另一个你」，后面的差距要谨慎解读。');
    else out.push('处理前拟合良好，处理后的缺口才有资格被当作效应。');
    return out;
  }

  /* --------------------------------------------------------------------------
   * 11. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- OLS 精确回收 ---
    var xs = [], ys = [], i;
    for (i = 0; i < 20; i++){ xs.push(i); ys.push(2 + 3 * i); }
    var f = ols(design([xs], true), ys);
    chk('OLS 截距=2', Math.abs(f.beta[0] - 2) < 1e-9, f.beta[0]);
    chk('OLS 斜率=3', Math.abs(f.beta[1] - 3) < 1e-9, f.beta[1]);
    chk('OLS R²=1', Math.abs(f.r2 - 1) < 1e-12, f.r2);

    // --- 2×2 DID ---
    var didRows = [];
    for (i = 0; i < 10; i++){
      didRows.push({ treated: 1, post: 0, y: 10 + i * 0.1 });
      didRows.push({ treated: 1, post: 1, y: 10 + i * 0.1 + 2 + 3 });
      didRows.push({ treated: 0, post: 0, y: 8 + i * 0.1 });
      didRows.push({ treated: 0, post: 1, y: 8 + i * 0.1 + 2 });
    }
    var did = did2x2(didRows);
    chk('DID ATT=3', Math.abs(did.att - 3) < 1e-9, did.att);

    // --- 面板双向固定效应 ---
    var panel = [], units = ['A', 'B', 'C'], times = [1, 2, 3, 4];
    var unitEffect = { A: 5, B: -2, C: 0 }, timeEffect = { 1: 0, 2: 1, 3: 2, 4: 3 };
    units.forEach(function(u, ui){
      times.forEach(function(t, ti){
        var d = (ui === 0 && ti >= 2) ? 1 : 0;
        panel.push({ unit: u, time: t, d: d, y: unitEffect[u] + timeEffect[t] + 4 * d });
      });
    });
    var tw = twfe(panel, 'y', 'd');
    chk('TWFE 回收 4', Math.abs(tw.att - 4) < 1e-9, tw.att);

    // --- 事件研究：处理前无效应 ---
    var esRows = [];
    var esUnits = ['A', 'B', 'C', 'D', 'E', 'F'];
    var esEffect = { A: 5, B: -2, C: 0, D: 3, E: -1, F: 1 };
    esUnits.forEach(function(u, ui){
      for (var t = 1; t <= 10; t++){
        // 三个单位同一时点受处理，三个始终不受处理
        var adopt = ui < 3 ? 6 : Infinity;
        var rel = t - adopt;
        var eff = (ui < 3 && rel >= 0) ? 2 : 0;
        esRows.push({ unit: u, time: t, adopt: adopt, y: esEffect[u] + t * 0.5 + eff });
      }
    });
    var es = eventStudy(esRows, { minK: -3, maxK: 3, refK: -1 });
    chk('事件研究 平行趋势成立', es.parallelTrendsOK === true, es.preTrendViolations);
    chk('事件研究 处理后效应≈2', Math.abs(es.postMean - 2) < 1e-8, es.postMean);
    chk('事件研究 处理前系数≈0', es.pre.every(function(x){ return Math.abs(x.coef) < 1e-8; }), 'ok');

    // --- 合成控制：目标=donor0 ---
    var d0 = [1, 2, 3, 4, 5, 6], d1 = [6, 5, 4, 3, 2, 1], d2 = [3, 3, 3, 3, 3, 3];
    var sc = syntheticControl(d0.slice(0, 5), [d0.slice(0, 5), d1.slice(0, 5), d2.slice(0, 5)], { iterations: 4000 });
    chk('合成控制权重和=1', Math.abs(sum(sc.weights) - 1) < 1e-9, sum(sc.weights));
    chk('合成控制 权重非负', sc.weights.every(function(w){ return w >= -1e-12; }), 'ok');
    chk('合成控制 主要权重在 donor0', sc.weights[0] > 0.85, sc.weights[0].toFixed(3));
    chk('合成控制 前期拟合好', sc.preRmspe < 0.05, sc.preRmspe);

    // --- RDD：跳跃 5 ---
    var rddRows = [];
    for (i = -100; i <= 100; i++){
      var x = i / 100;
      rddRows.push({ x: x, y: 0.5 * x + 5 * (x >= 0 ? 1 : 0) });
    }
    var rd = rddSharp(rddRows, 0, 0.5);
    chk('RDD 跳跃=5', Math.abs(rd.jump - 5) < 1e-9, rd.jump);
    chk('RDD 左斜率=0.5', Math.abs(rd.leftSlope - 0.5) < 1e-8, rd.leftSlope);
    chk('RDD 右斜率=0.5', Math.abs(rd.rightSlope - 0.5) < 1e-8, rd.rightSlope);
    chk('RDD 样本量正确', rd.nLeft > 0 && rd.nRight > 0, rd.nLeft + '/' + rd.nRight);

    // --- 模糊 RDD ---
    var fuzzyRows = [];
    for (i = -100; i <= 100; i++){
      var xx = i / 100;
      var treated = xx >= 0 && (i % 10 !== 0) ? 1 : 0;
      fuzzyRows.push({ x: xx, d: treated, y: 2 * treated + 0.3 * xx });
    }
    var fz = rddFuzzy(fuzzyRows, 0, 0.6);
    chk('模糊 RDD 给出 Wald 比', isNum(fz.wald), fz.wald);

    // --- IV：2SLS 回收 ---
    var z = [], xe = [], yi = [];
    for (i = 0; i < 60; i++){
      var zi = (i % 6) - 2.5;
      var ui = Math.sin(i) * 0.5;
      z.push(zi);
      var xi = 1.5 * zi + ui;
      xe.push(xi);
      yi.push(3 * xi + 1 + ui * 2);
    }
    var iv = iv2sls(yi, null, xe, [z]);
    chk('IV 估计有限', isNum(iv.beta), iv.beta);
    chk('IV 第一阶段 R² 高', iv.firstStageR2 > 0.8, iv.firstStageR2.toFixed(3));

    // --- logit ---
    var lx = [], ly = [];
    for (i = 0; i < 200; i++){
      var v = (i % 20) / 5 - 2;
      lx.push([1, v]);
      ly.push(v > -0.5 ? (i % 9 === 0 ? 0 : 1) : (i % 11 === 0 ? 1 : 0));
    }
    var lg = logit(lx, ly);
    chk('logit 返回概率', lg.ps.length === 200 && lg.ps.every(function(p){ return p >= 0 && p <= 1; }), 'ok');
    chk('logit 概率非全同', Math.max.apply(null, lg.ps) - Math.min.apply(null, lg.ps) > 0.01, 'ok');

    // --- PSM ---
    var psmRows = [];
    for (i = 0; i < 120; i++){
      var cov = (i % 30) / 10;
      // 处理概率随 cov 上升，但保留重叠区（否则倾向得分完全分离）
      var tr = (cov > 1.0) !== (i % 7 === 0) ? 1 : 0;
      psmRows.push({ cov: cov, treat: tr, y: 2 * tr + cov + 0.001 * i });
    }
    var psm = psmATT(psmRows, ['cov'], 'treat', 'y', { caliper: 0.5 });
    chk('PSM 有匹配对', psm.pairs > 0, psm.pairs);
    chk('PSM ATT 接近 2', Math.abs(psm.att - 2) < 1.2, psm.att.toFixed(3));

    // --- IPTW / AIPW ---
    var ip = iptw(psmRows, ['cov'], 'treat', 'y');
    chk('IPTW 给出 ATT', isNum(ip.att), ip.att.toFixed(3));
    var aw = aipw(psmRows, ['cov'], 'treat', 'y');
    chk('AIPW 给出 ATT', isNum(aw.att), aw.att.toFixed(3));

    // --- 中介 ---
    var mx = [], mm = [], my = [];
    for (i = 0; i < 100; i++){
      var xv = (i % 10);
      mx.push(xv);
      var mv = 2 * xv + 0.3 * Math.sin(i);
      mm.push(mv);
      my.push(1 * xv + 3 * mv + 0.2 * Math.cos(i));
    }
    var med = mediation(mx, mm, my);
    chk('中介 总效应=直接+间接', Math.abs(med.checkAdditivity) < 1e-9, med.checkAdditivity);
    chk('中介 a≈2', Math.abs(med.a - 2) < 0.1, med.a.toFixed(3));
    chk('中介 b≈3', Math.abs(med.b - 3) < 0.1, med.b.toFixed(3));

    // --- ITS ---
    var itsY = [];
    for (i = 0; i < 40; i++){
      var tt = i + 1;
      itsY.push(10 + 0.5 * tt + (tt >= 21 ? 5 : 0) + (tt >= 21 ? 0.3 * (tt - 21) : 0));
    }
    var its = interruptedTS(itsY, 21);
    chk('ITS 水平跳变=5', Math.abs(its.levelShift - 5) < 1e-8, its.levelShift);
    chk('ITS 斜率改变=0.3', Math.abs(its.slopeChange - 0.3) < 1e-8, its.slopeChange);
    chk('ITS 斜率正确', Math.abs(its.postSlope - 0.8) < 1e-8, its.postSlope);

    // --- E-value ---
    var ev = eValue(2, 1.5);
    chk('E-value RR=2 → 3.414', Math.abs(ev.eValue - (2 + Math.sqrt(2))) < 1e-12, ev.eValue);
    chk('E-value 下界更小', ev.eValueCI < ev.eValue, ev.eValueCI);

    // --- 交错 DID ---
    var stag = [];
    [1, 2, 3].forEach(function(u){
      for (var t = 1; t <= 6; t++){
        var adopt = u === 1 ? 3 : (u === 2 ? 5 : Infinity);
        stag.push({ unit: 'u' + u, time: t, adopt: adopt, y: t * 0.5 + (isNum(adopt) && t >= adopt ? 2 : 0) });
      }
    });
    var sd = staggeredDID(stag, 'adopt', 'unit', 'time', 'y');
    chk('交错 DID 有队列', sd.nCohorts >= 1, sd.nCohorts);
    chk('交错 DID 效应为正', sd.overall > 0, sd.overall.toFixed(3));

    // --- 叙事 ---
    chk('DID 叙事非空', narrateDID(did).length >= 2, 'ok');
    chk('事件研究叙事非空', narrateEvent(es).length >= 2, 'ok');
    chk('RDD 叙事非空', narrateRDD(rd).length >= 2, 'ok');
    chk('IV 叙事非空', narrateIV(iv).length >= 2, 'ok');
    chk('合成控制叙事非空', narrateSC(sc).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    ols: ols, design: design, inverse: inverse, transpose: transpose,
    did2x2: did2x2, twfe: twfe, staggeredDID: staggeredDID,
    eventStudy: eventStudy, placeboTest: placeboTest,
    syntheticControl: syntheticControl, placeboInference: placeboInference,
    rddSharp: rddSharp, rddFuzzy: rddFuzzy, rddBandwidth: rddBandwidth,
    iv2sls: iv2sls, sarganTest: sarganTest,
    logit: logit, psmATT: psmATT, iptw: iptw, aipw: aipw,
    mediation: mediation, interruptedTS: interruptedTS,
    eValue: eValue, omittedBias: omittedBias,
    narrateDID: narrateDID, narrateEvent: narrateEvent, narrateRDD: narrateRDD,
    narrateIV: narrateIV, narrateSC: narrateSC,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.CausalAdvanced = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
