/* ===== scripts/deep/60-hypothesis-tests.js ===== */
/* ============================================================================
 * 60 · 假设检验与效应量
 * ----------------------------------------------------------------------------
 * 「显著」只回答「这像不像巧合」，不回答「这事重不重要」。
 * 只报 p 值的研究是在偷懒：样本足够大时，任何微小差异都会显著。
 * 这一层坚持同时给出三样东西：效应量、区间、以及「这在实际里算不算大」。
 *
 * 本模块实现：
 *   参数检验：单样本/双样本/配对 t、z 检验、比例检验
 *   方差分析：单因素 ANOVA、重复测量 ANOVA
 *   卡方：拟合优度、独立性、Fisher 精确检验
 *   非参数：符号检验、Wilcoxon 符号秩、Mann-Whitney U、
 *          Kruskal-Wallis、Friedman、游程检验
 *   多重比较：Bonferroni、Holm、Benjamini-Hochberg、Storey q
 *   效应量：Cohen's d、Hedges g、η²、ω²、Cramér's V、OR、RD、NNT
 *   功效与样本量：t、比例、ANOVA
 *   等价性检验（TOST）
 *   贝叶斯 A/B（Beta-二项）
 *   元分析：固定效应、随机效应、Q、I²
 *   一致性：Cohen's kappa、ICC(1,1)
 *   回归推断：斜率 t 检验、R²、斜率置信区间
 * ========================================================================== */
(function(root){
  'use strict';

  var EPS = 1e-14;

  /* --------------------------------------------------------------------------
   * 0. 分布（自带，避免跨模块依赖）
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

  function betacf(a, b, x){
    var MAXIT = 300, FPMIN = 1e-300;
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
      if (Math.abs(del - 1) < 3e-14) break;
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
    if (x <= 0) return 0;
    var FPMIN = 1e-300;
    if (x < a + 1){
      var sum = 1 / a, term = sum, ap = a;
      for (var n = 0; n < 500; n++){
        ap += 1; term *= x / ap; sum += term;
        if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
      }
      return sum * Math.exp(-x + a * Math.log(x) - gammaln(a));
    }
    var b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (var i = 1; i < 500; i++){
      var an = -i * (i - a);
      b += 2;
      d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c; h *= del;
      if (Math.abs(del - 1) < 1e-15) break;
    }
    return 1 - Math.exp(-x + a * Math.log(x) - gammaln(a)) * h;
  }

  function normCdf(z){
    if (z === 0) return 0.5;
    var p = 0.5 * gammainc(0.5, z * z / 2);
    return z > 0 ? 0.5 + p : 0.5 - p;
  }

  function normInv(p){
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    var lo = -10, hi = 10;
    for (var i = 0; i < 200; i++){
      var mid = (lo + hi) / 2;
      if (normCdf(mid) < p) lo = mid; else hi = mid;
      if (hi - lo < 1e-12) break;
    }
    return (lo + hi) / 2;
  }

  function tCdf(t, df){
    var x = df / (df + t * t);
    var p = 0.5 * betai(df / 2, 0.5, x);
    return t > 0 ? 1 - p : p;
  }

  function tQuantile(p, df){
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    var lo = -200, hi = 200;
    for (var i = 0; i < 200; i++){
      var mid = (lo + hi) / 2;
      if (tCdf(mid, df) < p) lo = mid; else hi = mid;
      if (hi - lo < 1e-11) break;
    }
    return (lo + hi) / 2;
  }

  function fCdf(F, d1, d2){
    if (F <= 0) return 0;
    return betai(d1 / 2, d2 / 2, d1 * F / (d1 * F + d2));
  }

  function chi2Cdf(x, df){ return gammainc(df / 2, x / 2); }

  function mean(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return a.length ? t / a.length : 0; }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }

  function variance(a){
    if (a.length < 2) return 0;
    var m = mean(a), t = 0;
    for (var i = 0; i < a.length; i++){ var d = a[i] - m; t += d * d; }
    return t / (a.length - 1);
  }
  function sd(a){ return Math.sqrt(variance(a)); }

  function median(a){
    var b = a.slice().sort(function(x, y){ return x - y; });
    if (!b.length) return 0;
    var n = b.length;
    return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2;
  }

  function rank(a){
    var idx = a.map(function(v, i){ return { v: v, i: i }; });
    idx.sort(function(p, q){ return p.v - q.v; });
    var r = new Array(a.length), i = 0;
    while (i < idx.length){
      var j = i;
      while (j + 1 < idx.length && idx[j + 1].v === idx[i].v) j++;
      var avg = (i + j) / 2 + 1;
      for (var k = i; k <= j; k++) r[idx[k].i] = avg;
      i = j + 1;
    }
    return r;
  }

  /* --------------------------------------------------------------------------
   * 1. 参数检验
   * ------------------------------------------------------------------------ */

  function zTest(sampleMean, mu0, sigma, n, alpha){
    alpha = alpha || 0.05;
    var se = sigma / Math.sqrt(n);
    var z = (sampleMean - mu0) / se;
    var p = 2 * (1 - normCdf(Math.abs(z)));
    return { z: z, p: p, se: se, significant: p < alpha,
      ci: [sampleMean - normInv(1 - alpha / 2) * se, sampleMean + normInv(1 - alpha / 2) * se] };
  }

  function oneSampleT(sample, mu0, alpha){
    alpha = alpha || 0.05;
    var n = sample.length, m = mean(sample), s = sd(sample);
    var se = s / Math.sqrt(n);
    var t = (m - mu0) / se;
    var df = n - 1, p = 2 * (1 - tCdf(Math.abs(t), df));
    var crit = tQuantile(1 - alpha / 2, df);
    return { t: t, df: df, p: p, mean: m, sd: s, se: se, significant: p < alpha,
      ci: [m - crit * se, m + crit * se],
      cohensD: s > 0 ? (m - mu0) / s : 0 };
  }

  /**
   * 双样本 t：默认 Welch（不假设方差齐），可切换 pooled。
   * 方差不齐时 pooled 会高估显著性，所以默认用 Welch 更稳。
   */
  function twoSampleT(a, b, opts){
    opts = opts || {};
    var alpha = opts.alpha || 0.05;
    var pooled = !!opts.pooled;
    var na = a.length, nb = b.length;
    var ma = mean(a), mb = mean(b);
    var va = variance(a), vb = variance(b);
    var diff = ma - mb;
    var se, df;
    if (pooled){
      var sp2 = ((na - 1) * va + (nb - 1) * vb) / (na + nb - 2);
      se = Math.sqrt(sp2 * (1 / na + 1 / nb));
      df = na + nb - 2;
    } else {
      se = Math.sqrt(va / na + vb / nb);
      df = Math.pow(va / na + vb / nb, 2) /
        (Math.pow(va / na, 2) / (na - 1) + Math.pow(vb / nb, 2) / (nb - 1));
    }
    var t = diff / se;
    var p = 2 * (1 - tCdf(Math.abs(t), df));
    var crit = tQuantile(1 - alpha / 2, df);
    var sdPooled = Math.sqrt(((na - 1) * va + (nb - 1) * vb) / (na + nb - 2));
    return { t: t, df: df, p: p, diff: diff, se: se, significant: p < alpha,
      ci: [diff - crit * se, diff + crit * se],
      cohensD: sdPooled > 0 ? diff / sdPooled : 0,
      hedgesG: sdPooled > 0 ? diff / sdPooled * (1 - 3 / (4 * (na + nb) - 9)) : 0 };
  }

  function pairedT(a, b, alpha){
    alpha = alpha || 0.05;
    var n = Math.min(a.length, b.length), d = [];
    for (var i = 0; i < n; i++) d.push(a[i] - b[i]);
    var m = mean(d), s = sd(d), se = s / Math.sqrt(n);
    var t = m / se, df = n - 1;
    var p = 2 * (1 - tCdf(Math.abs(t), df));
    var crit = tQuantile(1 - alpha / 2, df);
    return { t: t, df: df, p: p, meanDiff: m, sdDiff: s, se: se, n: n,
      significant: p < alpha, ci: [m - crit * se, m + crit * se],
      cohensD: s > 0 ? m / s : 0 };
  }

  /** 两比例检验：合并比例算标准误。 */
  function twoProportion(x1, n1, x2, n2, alpha){
    alpha = alpha || 0.05;
    var p1 = x1 / n1, p2 = x2 / n2;
    var pp = (x1 + x2) / (n1 + n2);
    var se = Math.sqrt(pp * (1 - pp) * (1 / n1 + 1 / n2));
    var z = (p1 - p2) / se;
    var p = 2 * (1 - normCdf(Math.abs(z)));
    var seDiff = Math.sqrt(p1 * (1 - p1) / n1 + p2 * (1 - p2) / n2);
    return { z: z, p: p, p1: p1, p2: p2, diff: p1 - p2, significant: p < alpha,
      ci: [p1 - p2 - normInv(1 - alpha / 2) * seDiff, p1 - p2 + normInv(1 - alpha / 2) * seDiff],
      oddsRatio: (p1 / (1 - p1)) / (p2 / (1 - p2)),
      riskDifference: p1 - p2,
      nnt: Math.abs(p1 - p2) > 0 ? 1 / Math.abs(p1 - p2) : Infinity };
  }

  /* --------------------------------------------------------------------------
   * 2. 方差分析
   * ------------------------------------------------------------------------ */

  function anovaOneWay(groups){
    var k = groups.length, N = 0, grand = 0, i, j;
    for (i = 0; i < k; i++){ N += groups[i].length; grand += sum(groups[i]); }
    grand /= N;
    var ssb = 0, ssw = 0;
    for (i = 0; i < k; i++){
      var m = mean(groups[i]);
      ssb += groups[i].length * Math.pow(m - grand, 2);
      for (j = 0; j < groups[i].length; j++) ssw += Math.pow(groups[i][j] - m, 2);
    }
    var dfb = k - 1, dfw = N - k;
    var msb = ssb / dfb, msw = ssw / dfw;
    var F = msb / msw;
    var p = 1 - fCdf(F, dfb, dfw);
    var eta2 = ssb / (ssb + ssw);
    return { F: F, df1: dfb, df2: dfw, p: p, ssb: ssb, ssw: ssw, msb: msb, msw: msw,
      etaSquared: eta2, omegaSquared: (ssb - dfb * msw) / (ssb + ssw + msw),
      significant: p < 0.05, groups: k, N: N };
  }

  /** 重复测量 ANOVA：同一批对象在多条件下。 */
  function anovaRepeated(rows){
    // rows[i] 是第 i 个受试者在各条件下的值
    var n = rows.length, k = rows[0].length, i, j;
    var grand = 0;
    for (i = 0; i < n; i++) for (j = 0; j < k; j++) grand += rows[i][j];
    grand /= (n * k);
    var ssTotal = 0, ssSubject = 0, ssCondition = 0;
    for (i = 0; i < n; i++){
      var sm = mean(rows[i]);
      ssSubject += k * Math.pow(sm - grand, 2);
      for (j = 0; j < k; j++) ssTotal += Math.pow(rows[i][j] - grand, 2);
    }
    for (j = 0; j < k; j++){
      var cm = 0;
      for (i = 0; i < n; i++) cm += rows[i][j];
      cm /= n;
      ssCondition += n * Math.pow(cm - grand, 2);
    }
    var ssError = ssTotal - ssSubject - ssCondition;
    var dfC = k - 1, dfE = (n - 1) * (k - 1);
    var F = (ssCondition / dfC) / (ssError / dfE);
    var p = 1 - fCdf(F, dfC, dfE);
    return { F: F, df1: dfC, df2: dfE, p: p, ssCondition: ssCondition, ssError: ssError,
      etaSquared: ssCondition / (ssCondition + ssError),
      significant: p < 0.05 };
  }

  /* --------------------------------------------------------------------------
   * 3. 卡方与精确检验
   * ------------------------------------------------------------------------ */

  function chi2Goodness(observed, expected){
    var chi2 = 0, k = observed.length;
    for (var i = 0; i < k; i++){
      var e = expected[i];
      if (e > 0) chi2 += Math.pow(observed[i] - e, 2) / e;
    }
    var df = k - 1;
    var p = 1 - chi2Cdf(chi2, df);
    return { chi2: chi2, df: df, p: p, significant: p < 0.05 };
  }

  function chi2Independence(table){
    var r = table.length, c = table[0].length, i, j;
    var rowSums = [], colSums = [], total = 0;
    for (i = 0; i < r; i++){
      rowSums.push(sum(table[i]));
      total += rowSums[i];
    }
    for (j = 0; j < c; j++){
      var cs = 0;
      for (i = 0; i < r; i++) cs += table[i][j];
      colSums.push(cs);
    }
    var chi2 = 0, minExpected = Infinity;
    for (i = 0; i < r; i++){
      for (j = 0; j < c; j++){
        var e = rowSums[i] * colSums[j] / total;
        minExpected = Math.min(minExpected, e);
        if (e > 0) chi2 += Math.pow(table[i][j] - e, 2) / e;
      }
    }
    var df = (r - 1) * (c - 1);
    var p = 1 - chi2Cdf(chi2, df);
    // Cramér's V
    var v = Math.sqrt(chi2 / (total * Math.min(r - 1, c - 1)));
    return { chi2: chi2, df: df, p: p, cramersV: v, total: total,
      minExpected: minExpected, significant: p < 0.05,
      warning: minExpected < 5 ? '有期望频数小于5，卡方近似可能不准，考虑 Fisher 精确检验' : null };
  }

  /** Fisher 精确检验（2×2），用超几何分布直接算。 */
  function fisherExact(a, b, c, d){
    var n = a + b + c + d;
    function lchoose(nn, kk){ return gammaln(nn + 1) - gammaln(kk + 1) - gammaln(nn - kk + 1); }
    function hyper(x){
      // P(X=x) = C(r1,x)C(r2,c1-x)/C(n,c1)
      return Math.exp(lchoose(a + b, x) + lchoose(c + d, a + c - x) - lchoose(n, a + c));
    }
    var r1 = a + b, c1 = a + c;
    var lo = Math.max(0, c1 - (c + d)), hi = Math.min(r1, c1);
    var pObs = hyper(a), p = 0;
    for (var x = lo; x <= hi; x++){
      var px = hyper(x);
      if (px <= pObs + 1e-12) p += px;
    }
    return { p: Math.min(1, p), oddsRatio: (b * c) !== 0 ? (a * d) / (b * c) : Infinity,
      significant: p < 0.05 };
  }

  /* --------------------------------------------------------------------------
   * 4. 非参数
   * ------------------------------------------------------------------------ */

  function signTest(before, after){
    var wins = 0, losses = 0, n = Math.min(before.length, after.length);
    for (var i = 0; i < n; i++){
      if (after[i] > before[i]) wins++;
      else if (after[i] < before[i]) losses++;
    }
    var m = wins + losses;
    // 二项双侧
    var p = 0;
    for (var k = 0; k <= m; k++){
      var pmf = Math.exp(gammaln(m + 1) - gammaln(k + 1) - gammaln(m - k + 1) - m * Math.log(2));
      if (k <= Math.min(wins, losses)) p += pmf;
    }
    p = Math.min(1, 2 * p);
    return { wins: wins, losses: losses, p: p, significant: p < 0.05 };
  }

  /**
   * Wilcoxon 符号秩：配对差异的秩和。
   * 比符号检验用了更多信息（差异大小），但仍不要求正态。
   */
  function wilcoxonSignedRank(a, b){
    var n = Math.min(a.length, b.length), diffs = [], i;
    for (i = 0; i < n; i++) diffs.push(a[i] - b[i]);
    var nonzero = diffs.filter(function(d){ return Math.abs(d) > 1e-12; });
    var abs = nonzero.map(function(d){ return Math.abs(d); });
    var r = rank(abs);
    var wPlus = 0, wMinus = 0;
    for (i = 0; i < nonzero.length; i++){
      if (nonzero[i] > 0) wPlus += r[i]; else wMinus += r[i];
    }
    var W = Math.min(wPlus, wMinus);
    var m = nonzero.length;
    var mu = m * (m + 1) / 4;
    var sigma = Math.sqrt(m * (m + 1) * (2 * m + 1) / 24);
    var z = sigma > 0 ? (W - mu) / sigma : 0;
    var p = 2 * (1 - normCdf(Math.abs(z)));
    return { W: W, z: z, p: Math.min(1, p), n: m, significant: p < 0.05 };
  }

  /** Mann-Whitney U：两组独立样本的秩和检验，带正态近似与连续性修正。 */
  function mannWhitney(a, b){
    var pooled = a.concat(b), r = rank(pooled);
    var n1 = a.length, n2 = b.length;
    var r1 = 0, i;
    for (i = 0; i < n1; i++) r1 += r[i];
    var u1 = r1 - n1 * (n1 + 1) / 2;
    var u2 = n1 * n2 - u1;
    var U = Math.min(u1, u2);
    var mu = n1 * n2 / 2;
    var sigma = Math.sqrt(n1 * n2 * (n1 + n2 + 1) / 12);
    var z = sigma > 0 ? (U - mu + 0.5) / sigma : 0;
    var p = 2 * (1 - normCdf(Math.abs(z)));
    // 秩双列相关效应量
    var rEffect = (n1 + n2) > 0 ? 1 - 2 * U / (n1 * n2) : 0;
    return { U: U, u1: u1, u2: u2, z: z, p: Math.min(1, p), n1: n1, n2: n2,
      effectR: -rEffect, significant: p < 0.05 };
  }

  function kruskalWallis(groups){
    var all = [], i, j, k = groups.length;
    for (i = 0; i < k; i++) for (j = 0; j < groups[i].length; j++) all.push(groups[i][j]);
    var r = rank(all), N = all.length, offset = 0;
    var H = 0, ties = 0;
    for (i = 0; i < k; i++){
      var rs = 0;
      for (j = 0; j < groups[i].length; j++) rs += r[offset + j];
      H += rs * rs / groups[i].length;
      offset += groups[i].length;
    }
    H = 12 / (N * (N + 1)) * H - 3 * (N + 1);
    var df = k - 1;
    var p = 1 - chi2Cdf(H, df);
    return { H: H, df: df, p: p, significant: p < 0.05,
      epsilonSquared: (N > 1) ? (H - k + 1) / (N - k) : 0 };
  }

  function friedman(rows){
    var n = rows.length, k = rows[0].length, i, j;
    var rankSums = new Array(k).fill(0);
    for (i = 0; i < n; i++){
      var r = rank(rows[i]);
      for (j = 0; j < k; j++) rankSums[j] += r[j];
    }
    var chi2 = 12 / (n * k * (k + 1)) * sum(rankSums.map(function(s){ return s * s; })) - 3 * n * (k + 1);
    var df = k - 1;
    var p = 1 - chi2Cdf(chi2, df);
    return { chi2: chi2, df: df, p: p, significant: p < 0.05,
      rankSums: rankSums };
  }

  /** 游程检验：判断序列是否随机（比如连续成功是否成串）。 */
  function runsTest(seq){
    var n1 = 0, n2 = 0, runs = 1, i;
    for (i = 0; i < seq.length; i++) if (seq[i]) n1++; else n2++;
    for (i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) runs++;
    var n = n1 + n2;
    var mu = 2 * n1 * n2 / n + 1;
    var sigma = Math.sqrt(2 * n1 * n2 * (2 * n1 * n2 - n) / (n * n * (n - 1)));
    var z = sigma > 0 ? (runs - mu) / sigma : 0;
    var p = 2 * (1 - normCdf(Math.abs(z)));
    return { runs: runs, expected: mu, z: z, p: Math.min(1, p),
      random: p > 0.05 };
  }

  /* --------------------------------------------------------------------------
   * 5. 多重比较
   * ------------------------------------------------------------------------ */

  function bonferroni(pvalues, alpha){
    alpha = alpha || 0.05;
    var m = pvalues.length, adj = pvalues.map(function(p){ return Math.min(1, p * m); });
    return { adjusted: adj, alpha: alpha,
      rejected: adj.map(function(p){ return p < alpha; }),
      method: 'Bonferroni' };
  }

  function holm(pvalues, alpha){
    alpha = alpha || 0.05;
    var m = pvalues.length;
    var idx = pvalues.map(function(p, i){ return { p: p, i: i }; })
      .sort(function(a, b){ return a.p - b.p; });
    var adj = new Array(m), rejected = new Array(m).fill(false), running = 0;
    for (var k = 0; k < m; k++){
      running = Math.max(running, Math.min(1, idx[k].p * (m - k)));
      adj[idx[k].i] = running;
      rejected[idx[k].i] = idx[k].p < alpha / (m - k);
    }
    return { adjusted: adj, rejected: rejected, alpha: alpha, method: 'Holm' };
  }

  /**
   * Benjamini-Hochberg：控制错误发现率（FDR），不是控制族错误率。
   * 探索性分析里比 Bonferroni 更合理，因为它允许少量假阳性换取更多发现。
   */
  function benjaminiHochberg(pvalues, q){
    q = q || 0.05;
    var m = pvalues.length;
    var idx = pvalues.map(function(p, i){ return { p: p, i: i }; })
      .sort(function(a, b){ return b.p - a.p; });
    var adj = new Array(m), rejected = new Array(m).fill(false);
    var prev = 1;
    for (var k = 0; k < m; k++){
      var rankFromTop = k + 1;
      var val = Math.min(prev, idx[k].p * m / (m - rankFromTop + 1));
      adj[idx[k].i] = val;
      prev = val;
    }
    for (var j = 0; j < m; j++) rejected[j] = adj[j] <= q;
    return { adjusted: adj, rejected: rejected, q: q, method: 'BH' };
  }

  function storeyQ(pvalues, lambda){
    lambda = lambda || 0.5;
    var m = pvalues.length, above = 0;
    for (var i = 0; i < m; i++) if (pvalues[i] > lambda) above++;
    var pi0 = above > 0 ? Math.min(1, above / (m * (1 - lambda))) : 1;
    var idx = pvalues.map(function(p, i){ return { p: p, i: i }; })
      .sort(function(a, b){ return a.p - b.p; });
    var q = new Array(m);
    for (var k = 0; k < m; k++) q[idx[k].i] = Math.min(1, pi0 * m * idx[k].p / (k + 1));
    // 单调化
    for (var j = m - 1; j >= 0; j--){
      var ii = idx[j].i;
      if (j < m - 1) q[ii] = Math.min(q[ii], q[idx[j + 1].i]);
    }
    return { qvalues: q, pi0: pi0, method: 'Storey' };
  }

  /* --------------------------------------------------------------------------
   * 6. 效应量
   * ------------------------------------------------------------------------ */

  function cohensD(a, b){
    var na = a.length, nb = b.length;
    var sp = Math.sqrt(((na - 1) * variance(a) + (nb - 1) * variance(b)) / (na + nb - 2));
    var d = sp > 0 ? (mean(a) - mean(b)) / sp : 0;
    return { d: d, magnitude: Math.abs(d) < 0.2 ? '很小' : (Math.abs(d) < 0.5 ? '小' :
      (Math.abs(d) < 0.8 ? '中' : '大')) };
  }

  function etaSquaredFromF(F, df1, df2){
    return F * df1 / (F * df1 + df2);
  }

  function cramersV(chi2, n, r, c){
    return Math.sqrt(chi2 / (n * Math.min(r - 1, c - 1)));
  }

  function oddsRatio(a, b, c, d){
    var or = (b * c) !== 0 ? (a * d) / (b * c) : Infinity;
    var seLog = Math.sqrt(1 / Math.max(a, 0.5) + 1 / Math.max(b, 0.5) + 1 / Math.max(c, 0.5) + 1 / Math.max(d, 0.5));
    return { or: or, logOR: Math.log(or), seLogOR: seLog,
      ci: [Math.exp(Math.log(or) - 1.96 * seLog), Math.exp(Math.log(or) + 1.96 * seLog)] };
  }

  function nnt(controlRate, treatmentRate){
    var ard = Math.abs(controlRate - treatmentRate);
    return { ard: ard, nnt: ard > 0 ? 1 / ard : Infinity,
      nnh: treatmentRate > controlRate ? 1 / ard : null };
  }

  /* --------------------------------------------------------------------------
   * 7. 功效与样本量
   * ------------------------------------------------------------------------ */

  function powerTwoSampleT(d, n, alpha){
    alpha = alpha || 0.05;
    var ncp = d * Math.sqrt(n / 2);
    var zA = normInv(1 - alpha / 2);
    return 1 - normCdf(zA - ncp) + normCdf(-zA - ncp);
  }

  function sampleSizeTwoSampleT(d, alpha, power){
    alpha = alpha || 0.05; power = power || 0.8;
    if (d <= 0) return Infinity;
    var zA = normInv(1 - alpha / 2), zB = normInv(power);
    return Math.ceil(2 * Math.pow(zA + zB, 2) / (d * d));
  }

  function sampleSizeAnova(f, k, alpha, power){
    alpha = alpha || 0.05; power = power || 0.8;
    if (f <= 0) return Infinity;
    var zA = normInv(1 - alpha / 2), zB = normInv(power);
    var n = Math.pow(zA + zB, 2) / (f * f) * k;
    return Math.ceil(n);
  }

  /** 等价性检验 TOST：两次单侧检验都显著，才能说「没有实质差异」。 */
  function tost(a, b, margin, alpha){
    alpha = alpha || 0.05;
    var res = twoSampleT(a, b, { alpha: alpha });
    var diff = res.diff, se = res.se, df = res.df;
    // H0: diff <= -margin  vs  H1: diff > -margin
    var t1 = (diff + margin) / se;
    var p1 = 1 - tCdf(t1, df);
    // H0: diff >= margin  vs  H1: diff < margin
    var t2 = (diff - margin) / se;
    var p2 = tCdf(t2, df);
    var p = Math.max(p1, p2);
    return { p: p, equivalent: p < alpha, diff: diff, margin: margin,
      t1: t1, t2: t2 };
  }

  /* --------------------------------------------------------------------------
   * 8. 贝叶斯 A/B
   * ------------------------------------------------------------------------ */

  /**
   * Beta-二项：先验 Beta(1,1)，看 B 优于 A 的后验概率。
   * 与 p 值不同，它直接回答「B 更好的概率是多少」。
   */
  function bayesAB(convA, nA, convB, nB, prior){
    var a0 = prior ? prior[0] : 1, b0 = prior ? prior[1] : 1;
    var alphaA = a0 + convA, betaA = b0 + nA - convA;
    var alphaB = a0 + convB, betaB = b0 + nB - convB;
    // 蒙特卡洛估计 P(B>A)
    var rng = (function(s){ return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; })(2024);
    var wins = 0, N = 20000;
    for (var i = 0; i < N; i++){
      var x = randBetaLocal(rng, alphaA, betaA);
      var y = randBetaLocal(rng, alphaB, betaB);
      if (y > x) wins++;
    }
    return { probBBetter: wins / N,
      expectedA: alphaA / (alphaA + betaA), expectedB: alphaB / (alphaB + betaB),
      lift: (alphaB / (alphaB + betaB)) / (alphaA / (alphaA + betaA)) - 1,
      credibleA: [BetaQuantile(0.025, alphaA, betaA), BetaQuantile(0.975, alphaA, betaA)],
      credibleB: [BetaQuantile(0.025, alphaB, betaB), BetaQuantile(0.975, alphaB, betaB)] };
  }

  function randBetaLocal(rng, a, b){
    function rg(k){
      if (k < 1){ var u = rng(); return rg(1 + k) * Math.pow(u, 1 / k); }
      var d = k - 1 / 3, c = 1 / Math.sqrt(9 * d), guard = 0;
      while (guard++ < 1000){
        var u1 = 0, u2 = 0;
        while (u1 === 0) u1 = rng();
        while (u2 === 0) u2 = rng();
        var x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        var v = 1 + c * x;
        if (v <= 0) continue;
        v = v * v * v;
        var u = rng();
        if (u < 1 - 0.0331 * x * x * x * x) return d * v;
        if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
      }
      return k;
    }
    var x = rg(a), y = rg(b);
    return x / (x + y);
  }

  function BetaQuantile(p, a, b){
    var lo = 0, hi = 1;
    for (var i = 0; i < 150; i++){
      var mid = (lo + hi) / 2;
      if (betai(a, b, mid) < p) lo = mid; else hi = mid;
      if (hi - lo < 1e-10) break;
    }
    return (lo + hi) / 2;
  }

  /* --------------------------------------------------------------------------
   * 9. 元分析
   * ------------------------------------------------------------------------ */

  /**
   * 固定效应 + 随机效应（DerSimonian-Laird）。
   * Q 检验异质性，I² 表示「总变异里有多少来自研究间差异」。
   * I² 高的时候，合并成一个数是有问题的，应该看亚组或直接叙述。
   */
  function metaAnalysis(effects, ses){
    var k = effects.length, i;
    var w = [], sw = 0, swy = 0;
    for (i = 0; i < k; i++){
      w.push(1 / (ses[i] * ses[i]));
      sw += w[i];
      swy += w[i] * effects[i];
    }
    var fixed = swy / sw;
    var Q = 0;
    for (i = 0; i < k; i++) Q += w[i] * Math.pow(effects[i] - fixed, 2);
    var df = k - 1;
    var C = sw - (function(){ var s2 = 0; for (var j = 0; j < k; j++) s2 += w[j] * w[j]; return s2; })() / sw;
    var tau2 = Math.max(0, (Q - df) / (C || 1));
    var wr = [], swr = 0, swry = 0;
    for (i = 0; i < k; i++){
      wr.push(1 / (ses[i] * ses[i] + tau2));
      swr += wr[i];
      swry += wr[i] * effects[i];
    }
    var random = swry / swr;
    var seRandom = Math.sqrt(1 / swr);
    var I2 = Q > 0 ? Math.max(0, (Q - df) / Q) : 0;
    var pQ = 1 - chi2Cdf(Q, df);
    return { fixed: fixed, seFixed: Math.sqrt(1 / sw), random: random,
      seRandom: seRandom, ciRandom: [random - 1.96 * seRandom, random + 1.96 * seRandom],
      Q: Q, dfQ: df, pQ: pQ, tau2: tau2, I2: I2,
      heterogeneity: I2 > 0.75 ? '高' : (I2 > 0.5 ? '中' : '低'),
      advice: I2 > 0.75 ? '异质性很高，合并平均值意义有限，应解释差异来源' : '可以报告合并效应' };
  }

  /* --------------------------------------------------------------------------
   * 10. 一致性与回归
   * ------------------------------------------------------------------------ */

  /** Cohen's kappa：扣除随机一致后的一致性。 */
  function cohensKappa(table){
    var n = 0, i, j, r = table.length, c = table[0].length;
    for (i = 0; i < r; i++) for (j = 0; j < c; j++) n += table[i][j];
    var agree = 0;
    for (i = 0; i < Math.min(r, c); i++) agree += table[i][i];
    var po = agree / n;
    var pe = 0;
    for (i = 0; i < r; i++){
      var rowSum = sum(table[i]);
      var colSum = 0;
      for (j = 0; j < c; j++) colSum += table[j][i];
      pe += (rowSum / n) * (colSum / n);
    }
    var kappa = pe < 1 ? (po - pe) / (1 - pe) : 0;
    return { kappa: kappa, po: po, pe: pe,
      level: kappa > 0.8 ? '几乎完全一致' : (kappa > 0.6 ? '高度一致' :
        (kappa > 0.4 ? '中等一致' : '一致性不足')) };
  }

  /** ICC(1,1)：单向随机效应，衡量同一评分者/测量的一致性。 */
  function icc11(rows){
    var n = rows.length, k = rows[0].length, i, j;
    var grand = 0;
    for (i = 0; i < n; i++) for (j = 0; j < k; j++) grand += rows[i][j];
    grand /= (n * k);
    var msb = 0, msw = 0;
    for (i = 0; i < n; i++){
      var rm = mean(rows[i]);
      msb += k * Math.pow(rm - grand, 2);
      for (j = 0; j < k; j++) msw += Math.pow(rows[i][j] - rm, 2);
    }
    msb /= (n - 1);
    msw /= (n * (k - 1));
    var icc = (msb - msw) / (msb + (k - 1) * msw);
    return { icc: Math.max(-1, Math.min(1, icc)), msb: msb, msw: msw };
  }

  /** 简单线性回归推断：斜率、标准误、t、R²、斜率 CI。 */
  function regressionInference(x, y){
    var n = Math.min(x.length, y.length);
    var mx = mean(x.slice(0, n)), my = mean(y.slice(0, n));
    var sxx = 0, sxy = 0, syy = 0, i;
    for (i = 0; i < n; i++){
      var dx = x[i] - mx, dy = y[i] - my;
      sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
    }
    var slope = sxy / sxx, intercept = my - slope * mx;
    var sse = 0;
    for (i = 0; i < n; i++){
      var pred = intercept + slope * x[i];
      sse += Math.pow(y[i] - pred, 2);
    }
    var df = n - 2, mse = sse / df;
    var seSlope = Math.sqrt(mse / sxx);
    var t = slope / seSlope;
    var p = 2 * (1 - tCdf(Math.abs(t), df));
    var crit = tQuantile(0.975, df);
    var r2 = syy > 0 ? 1 - sse / syy : 0;
    return { slope: slope, intercept: intercept, seSlope: seSlope, t: t, df: df, p: p,
      r2: r2, ci: [slope - crit * seSlope, slope + crit * seSlope], n: n,
      significant: p < 0.05 };
  }

  /* --------------------------------------------------------------------------
   * 11. 叙事
   * ------------------------------------------------------------------------ */

  function narrateTest(res, name){
    var lines = [];
    lines.push(name + '：p = ' + (res.p == null ? '—' : res.p.toFixed(4)) + '，' +
      (res.significant ? '达到显著水平' : '未达到显著水平') + '。');
    if (res.cohensD != null){
      var ad = Math.abs(res.cohensD);
      var mag = ad < 0.2 ? '很小' : (ad < 0.5 ? '小' : (ad < 0.8 ? '中等' : '大'));
      lines.push('效应量 d = ' + res.cohensD.toFixed(2) + '，属于' + mag + '。');
    }
    lines.push('显著性只说明「不太像巧合」，是否值得行动还要看效应量和代价。');
    return lines;
  }

  function narrateMeta(m){
    var lines = [];
    lines.push('合并效应 ' + m.random.toFixed(2) + '（95% CI ' + m.ciRandom[0].toFixed(2) + ' ~ ' + m.ciRandom[1].toFixed(2) + '）。');
    lines.push('异质性 I² = ' + (m.I2 * 100).toFixed(0) + '%，' + m.heterogeneity + '。' + m.advice);
    return lines;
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

    // --- 分布 ---
    chk('normCdf(0)=0.5', Math.abs(normCdf(0) - 0.5) < 1e-12, normCdf(0));
    chk('normCdf(1.96)≈0.975', Math.abs(normCdf(1.96) - 0.975) < 5e-4, normCdf(1.96).toFixed(5));
    chk('tCdf(2.228,10)≈0.975', Math.abs(tCdf(2.228, 10) - 0.975) < 0.001, tCdf(2.228, 10).toFixed(4));

    // --- 参数检验 ---
    var zt = zTest(102, 100, 10, 25);
    chk('z 检验 z=1', Math.abs(zt.z - 1) < 1e-9, zt.z);
    chk('z 检验 p≈0.317', Math.abs(zt.p - 0.3173) < 0.001, zt.p.toFixed(4));

    var ost = oneSampleT([12, 14, 13, 15, 16, 13, 14, 15], 12);
    chk('单样本 t 为正', ost.t > 0, ost.t.toFixed(2));
    chk('单样本 t 显著', ost.significant, ost.p.toFixed(4));
    chk('单样本 CI 不含12', ost.ci[0] > 12, ost.ci[0].toFixed(2));

    var g1 = [5.1, 4.9, 5.3, 5.0, 5.2], g2 = [4.1, 4.3, 3.9, 4.2, 4.0];
    var tst = twoSampleT(g1, g2);
    chk('双样本 t 显著', tst.significant, tst.p.toExponential(2));
    chk('双样本效应量大', Math.abs(tst.cohensD) > 1, tst.cohensD.toFixed(2));
    var tstP = twoSampleT(g1, g2, { pooled: true });
    chk('pooled 与 Welch 接近', Math.abs(tstP.t - tst.t) < 1, tstP.t.toFixed(2));

    var pt = pairedT([10, 12, 11, 13, 14], [9, 11, 10, 12, 13]);
    chk('配对 t 均值差=1', Math.abs(pt.meanDiff - 1) < 1e-9, pt.meanDiff);
    chk('配对 t 显著', pt.significant, pt.p.toExponential(2));

    var pp = twoProportion(60, 100, 40, 100);
    chk('比例差=0.2', Math.abs(pp.diff - 0.2) < 1e-9, pp.diff);
    chk('比例检验显著', pp.significant, pp.p.toFixed(4));
    chk('OR>1', pp.oddsRatio > 1, pp.oddsRatio.toFixed(2));

    // --- ANOVA ---
    var av = anovaOneWay([[5, 6, 4], [8, 9, 7], [6, 5, 7]]);
    chk('ANOVA F 为正', av.F > 0, av.F.toFixed(2));
    chk('ANOVA 自由度正确', av.df1 === 2 && av.df2 === 6, av.df1 + '/' + av.df2);
    chk('ANOVA η² 在0-1', av.etaSquared > 0 && av.etaSquared < 1, av.etaSquared.toFixed(2));
    var ar = anovaRepeated([[10, 12, 13], [8, 10, 12], [9, 11, 14], [7, 9, 10]]);
    chk('重复测量 F 很大', ar.F > 10, ar.F.toFixed(1));
    chk('重复测量显著', ar.significant, ar.p.toExponential(2));

    // --- 卡方 ---
    var cg = chi2Goodness([18, 22, 20, 40], [25, 25, 25, 25]);
    chk('拟合优度 χ² 正确', Math.abs(cg.chi2 - 12.32) < 0.1, cg.chi2.toFixed(2));
    chk('拟合优度显著', cg.significant, cg.p.toFixed(4));

    var ci = chi2Independence([[30, 10], [10, 30]]);
    chk('独立性 χ²=20', Math.abs(ci.chi2 - 20) < 0.01, ci.chi2.toFixed(2));
    chk('Cramér V 在0-1', ci.cramersV > 0 && ci.cramersV <= 1, ci.cramersV.toFixed(2));

    var fe = fisherExact(8, 2, 1, 9);
    chk('Fisher p 在0-1', fe.p > 0 && fe.p < 1, fe.p.toFixed(4));
    chk('Fisher 显著', fe.significant, fe.p.toFixed(4));

    // --- 非参数 ---
    var st = signTest([1, 2, 3, 4, 5, 6, 7, 8], [2, 3, 4, 5, 6, 7, 8, 9]);
    chk('符号检验全胜', st.wins === 8, st.wins);
    chk('符号检验显著', st.significant, st.p.toFixed(4));

    var wx = wilcoxonSignedRank([10, 12, 14, 16, 18, 20], [9, 11, 12, 15, 16, 17]);
    chk('Wilcoxon W 在范围内', wx.W >= 0, wx.W);
    chk('Wilcoxon 显著', wx.significant, wx.p.toFixed(4));

    var mw = mannWhitney([1, 2, 3, 4, 5], [10, 11, 12, 13, 14]);
    chk('Mann-Whitney U=0', mw.U === 0, mw.U);
    chk('Mann-Whitney 显著', mw.significant, mw.p.toFixed(4));

    var kw = kruskalWallis([[1, 2, 3], [4, 5, 6], [7, 8, 9]]);
    chk('Kruskal H 为正', kw.H > 0, kw.H.toFixed(2));
    chk('Kruskal 显著', kw.significant, kw.p.toFixed(4));

    var fr = friedman([[1, 5, 9], [2, 6, 10], [1, 5, 8], [2, 4, 9]]);
    chk('Friedman χ² 为正', fr.chi2 > 0, fr.chi2.toFixed(2));
    chk('Friedman 显著', fr.significant, fr.p.toFixed(4));

    var rt = runsTest([1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
    chk('游程数=10', rt.runs === 10, rt.runs);
    chk('交替序列不随机', !rt.random, rt.p.toExponential(2));

    // --- 多重比较 ---
    var ps = [0.001, 0.008, 0.039, 0.041, 0.09, 0.2];
    var bon = bonferroni(ps, 0.05);
    chk('Bonferroni 调整后值变大', bon.adjusted[2] > ps[2], bon.adjusted[2].toFixed(3));
    var hm = holm(ps, 0.05);
    chk('Holm 拒绝前两个', hm.rejected[0] && hm.rejected[1], hm.rejected.join(','));
    var bh = benjaminiHochberg(ps, 0.1);
    chk('BH 调整值单调', bh.adjusted[0] <= bh.adjusted[1], bh.adjusted[0].toFixed(4));
    chk('BH 至少拒绝一个', bh.rejected.some(Boolean), bh.rejected.join(','));
    var sq = storeyQ(ps, 0.5);
    chk('Storey π0 在0-1', sq.pi0 > 0 && sq.pi0 <= 1, sq.pi0.toFixed(2));

    // --- 效应量 ---
    var cd = cohensD([10, 11, 12], [8, 9, 10]);
    chk('Cohen d 为正', cd.d > 0, cd.d.toFixed(2));
    chk('效应量分级', cd.magnitude === '大', cd.magnitude);
    chk('η² 公式', Math.abs(etaSquaredFromF(4, 1, 20) - 4 / 24) < 1e-9, etaSquaredFromF(4, 1, 20).toFixed(3));
    var or = oddsRatio(20, 10, 10, 20);
    chk('OR=4', Math.abs(or.or - 4) < 1e-9, or.or);
    chk('OR 置信区间包含4', or.ci[0] < 4 && or.ci[1] > 4, or.ci.map(function(v){ return v.toFixed(2); }).join('~'));
    var nn = nnt(0.2, 0.1);
    chk('NNT=10', Math.abs(nn.nnt - 10) < 1e-9, nn.nnt);

    // --- 功效 ---
    var nNeed = sampleSizeTwoSampleT(0.5, 0.05, 0.8);
    chk('样本量约64', nNeed > 55 && nNeed < 75, nNeed);
    chk('功效随n上升', powerTwoSampleT(0.5, 100) > powerTwoSampleT(0.5, 20), 'ok');
    chk('ANOVA 样本量合理', sampleSizeAnova(0.4, 3, 0.05, 0.8) > 0, sampleSizeAnova(0.4, 3));

    // --- TOST ---
    var to = tost([10, 10.1, 9.9, 10.2, 9.8], [10.05, 9.95, 10.1, 9.9, 10.0], 1.0);
    chk('TOST 等价', to.equivalent, to.p.toFixed(4));

    // --- 贝叶斯 ---
    var ab = bayesAB(60, 1000, 75, 1000);
    chk('P(B>A) 在0-1', ab.probBBetter > 0 && ab.probBBetter < 1, ab.probBBetter.toFixed(3));
    chk('B 期望更高', ab.expectedB > ab.expectedA, ab.expectedB.toFixed(3));
    chk('提升为正', ab.lift > 0, ab.lift.toFixed(3));

    // --- 元分析 ---
    var ma = metaAnalysis([0.2, 0.4, 0.3, 0.5], [0.1, 0.12, 0.09, 0.15]);
    chk('元分析合并效应在范围内', ma.random > 0.2 && ma.random < 0.5, ma.random.toFixed(3));
    chk('I² 在0-1', ma.I2 >= 0 && ma.I2 <= 1, ma.I2.toFixed(2));
    chk('tau² 非负', ma.tau2 >= 0, ma.tau2.toFixed(4));

    // --- 一致性 ---
    var kp = cohensKappa([[40, 10], [5, 45]]);
    chk('kappa 在0-1', kp.kappa > 0 && kp.kappa < 1, kp.kappa.toFixed(3));
    chk('kappa 一致性高', kp.level === '高度一致' || kp.level === '几乎完全一致', kp.level);
    var ic = icc11([[1, 1.1], [2, 2.1], [3, 3.1], [4, 4.1]]);
    chk('ICC 接近1', ic.icc > 0.8, ic.icc.toFixed(3));

    // --- 回归 ---
    var reg = regressionInference([1, 2, 3, 4, 5], [2.1, 4.0, 6.2, 7.9, 10.1]);
    chk('回归斜率≈2', Math.abs(reg.slope - 2) < 0.1, reg.slope.toFixed(3));
    chk('回归 R² 很高', reg.r2 > 0.98, reg.r2.toFixed(3));
    chk('回归显著', reg.significant, reg.p.toExponential(2));

    // --- 叙事 ---
    chk('检验叙事非空', narrateTest(tst, '双样本 t').length >= 2, 'ok');
    chk('元分析叙事非空', narrateMeta(ma).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    gammaln: gammaln, betai: betai, gammainc: gammainc, normCdf: normCdf, normInv: normInv,
    tCdf: tCdf, tQuantile: tQuantile, fCdf: fCdf, chi2Cdf: chi2Cdf,
    mean: mean, variance: variance, sd: sd, median: median, rank: rank,
    zTest: zTest, oneSampleT: oneSampleT, twoSampleT: twoSampleT, pairedT: pairedT,
    twoProportion: twoProportion,
    anovaOneWay: anovaOneWay, anovaRepeated: anovaRepeated,
    chi2Goodness: chi2Goodness, chi2Independence: chi2Independence, fisherExact: fisherExact,
    signTest: signTest, wilcoxonSignedRank: wilcoxonSignedRank, mannWhitney: mannWhitney,
    kruskalWallis: kruskalWallis, friedman: friedman, runsTest: runsTest,
    bonferroni: bonferroni, holm: holm, benjaminiHochberg: benjaminiHochberg, storeyQ: storeyQ,
    cohensD: cohensD, etaSquaredFromF: etaSquaredFromF, cramersV: cramersV, oddsRatio: oddsRatio, nnt: nnt,
    powerTwoSampleT: powerTwoSampleT, sampleSizeTwoSampleT: sampleSizeTwoSampleT,
    sampleSizeAnova: sampleSizeAnova, tost: tost,
    bayesAB: bayesAB, BetaQuantile: BetaQuantile,
    metaAnalysis: metaAnalysis, cohensKappa: cohensKappa, icc11: icc11,
    regressionInference: regressionInference,
    narrateTest: narrateTest, narrateMeta: narrateMeta,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.HypothesisTests = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
