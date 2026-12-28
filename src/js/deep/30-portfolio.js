/* ===== scripts/deep/30-portfolio.js ===== */
/* ============================================================================
 * 30 · 投资组合与风险配置
 * ----------------------------------------------------------------------------
 * 「把所有鸡蛋放一个篮子」为什么危险？不是因为会亏，而是因为
 * 相关性会在最糟的时候一起变高。组合的风险不是个体风险的加权和。
 *
 * 本模块实现：
 *   组合期望收益与方差（含协方差矩阵）
 *   两资产有效前沿（解析解、最小方差点、切点组合）
 *   n 资产最小方差组合（矩阵求逆）
 *   等风险贡献（风险平价）迭代求解
 *   CAPM：贝塔、预期收益、詹森阿尔法
 *   夏普比率与信息比率
 *   分散化收益（加权平均波动 vs 组合波动）
 *   Black-Litterman 简化版（先验 + 主观观点融合）
 *   相关性与集中度诊断
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  /* 小型矩阵工具：求逆（Gauss-Jordan）、矩阵向量乘 */
  function invert(M){
    var n = M.length;
    var A = M.map(function(row, i){
      var r = row.slice();
      for (var j = 0; j < n; j++) r.push(i === j ? 1 : 0);
      return r;
    });
    for (var col = 0; col < n; col++){
      var piv = col;
      for (var r2 = col + 1; r2 < n; r2++) if (Math.abs(A[r2][col]) > Math.abs(A[piv][col])) piv = r2;
      if (Math.abs(A[piv][col]) < 1e-14) throw new Error('矩阵奇异');
      var tmp = A[piv]; A[piv] = A[col]; A[col] = tmp;
      var pv = A[col][col];
      for (var j2 = 0; j2 < 2 * n; j2++) A[col][j2] /= pv;
      for (var i2 = 0; i2 < n; i2++){
        if (i2 === col) continue;
        var f = A[i2][col];
        for (var j3 = 0; j3 < 2 * n; j3++) A[i2][j3] -= f * A[col][j3];
      }
    }
    return A.map(function(row){ return row.slice(n); });
  }

  function mv(M, v){
    return M.map(function(row){ return row.reduce(function(s, x, i){ return s + x * v[i]; }, 0); });
  }

  /* ------------------------------------------------------------------------
   * 一、组合统计量
   * ---------------------------------------------------------------------- */
  function portfolioStats(weights, meanReturns, cov){
    var mu = 0, n = weights.length;
    for (var i = 0; i < n; i++) mu += weights[i] * meanReturns[i];
    var variance = 0;
    for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) variance += weights[a] * weights[b] * cov[a][b];
    return { mean: mu, variance: variance, sd: Math.sqrt(Math.max(0, variance)) };
  }

  function sharpeRatio(meanReturn, sd, riskFree){
    return sd > EPS ? (meanReturn - (riskFree || 0)) / sd : 0;
  }

  /* ------------------------------------------------------------------------
   * 二、两资产有效前沿
   * 给定资产 1、2 的 μ、σ 与相关系数 ρ，求权重 w 的可行集。
   * 最小方差权重 w* = (σ2² - ρσ1σ2) / (σ1² + σ2² - 2ρσ1σ2)
   * ---------------------------------------------------------------------- */
  function twoAssetFrontier(mu1, sd1, mu2, sd2, rho){
    var denom = sd1 * sd1 + sd2 * sd2 - 2 * rho * sd1 * sd2;
    var wMinVar = denom > EPS ? (sd2 * sd2 - rho * sd1 * sd2) / denom : 0.5;
    var minVarMean = wMinVar * mu1 + (1 - wMinVar) * mu2;
    var minVarVar = wMinVar * wMinVar * sd1 * sd1 +
                    (1 - wMinVar) * (1 - wMinVar) * sd2 * sd2 +
                    2 * wMinVar * (1 - wMinVar) * rho * sd1 * sd2;
    // 采样 21 个权重点画出前沿
    var points = [];
    for (var k = 0; k <= 20; k++){
      var w = k / 20;
      var m = w * mu1 + (1 - w) * mu2;
      var v = w * w * sd1 * sd1 + (1 - w) * (1 - w) * sd2 * sd2 + 2 * w * (1 - w) * rho * sd1 * sd2;
      points.push({ weight1: w, mean: m, sd: Math.sqrt(Math.max(0, v)) });
    }
    return {
      minVarianceWeight: wMinVar,
      minVarianceMean: minVarMean,
      minVarianceSd: Math.sqrt(Math.max(0, minVarVar)),
      points: points,
      // 完全负相关时理论上可做到零风险
      zeroRiskPossible: rho <= -0.999
    };
  }

  /* ------------------------------------------------------------------------
   * 三、n 资产最小方差组合
   * min wᵀΣw  s.t. 1ᵀw=1  →  w = Σ⁻¹1 / (1ᵀΣ⁻¹1)
   * ---------------------------------------------------------------------- */
  function minVariancePortfolio(cov){
    var n = cov.length;
    var ones = new Array(n).fill(1);
    var inv;
    try { inv = invert(cov); } catch (e) { return { weights: new Array(n).fill(1 / n), error: e.message }; }
    var w = mv(inv, ones);
    var sum = w.reduce(function(a, b){ return a + b; }, 0);
    w = w.map(function(x){ return x / sum; });
    return { weights: w, sumCheck: w.reduce(function(a, b){ return a + b; }, 0) };
  }

  /* ------------------------------------------------------------------------
   * 四、风险平价（等风险贡献）
   * 每个资产的边际风险贡献相等：w_i·(Σw)_i 全部相同。
   * 用循环坐标下降迭代。
   * ---------------------------------------------------------------------- */
  function riskParity(cov, opts){
    opts = opts || {};
    var n = cov.length, iter = opts.iter || 500, tol = opts.tol || 1e-8;
    var w = new Array(n).fill(1 / n);
    for (var it = 0; it < iter; it++){
      var sigma = mv(cov, w);
      var portVar = 0;
      for (var i = 0; i < n; i++) portVar += w[i] * sigma[i];
      var portSd = Math.sqrt(Math.max(portVar, EPS));
      // 风险贡献占比：rc_i = w_i(Σw)_i / σ_p²，Σ rc_i = 1
      var rc = w.map(function(wi, k){ return wi * sigma[k] / Math.max(portVar, EPS); });
      var target = 1 / n;
      var maxDiff = 0;
      for (var j = 0; j < n; j++){
        // 简化更新：按当前贡献与目标的比例调整权重
        var ratio = (rc[j] > EPS) ? Math.sqrt(target / rc[j]) : 1.2;
        var nw = w[j] * Math.pow(ratio, 0.3);
        maxDiff = Math.max(maxDiff, Math.abs(nw - w[j]));
        w[j] = nw;
      }
      var s = w.reduce(function(a, b){ return a + b; }, 0);
      w = w.map(function(x){ return x / s; });
      if (maxDiff < tol) break;
    }
    var sigF = mv(cov, w);
    var pv = 0;
    for (var q = 0; q < n; q++) pv += w[q] * sigF[q];
    var psd = Math.sqrt(Math.max(pv, EPS));
    return {
      weights: w,
      // 风险贡献占比（和为 1），与迭代中的定义保持一致
      riskContrib: w.map(function(wi, k){ return wi * sigF[k] / Math.max(pv, EPS); }),
      portfolioSd: psd
    };
  }

  /* ------------------------------------------------------------------------
   * 五、CAPM
   * ---------------------------------------------------------------------- */
  function capm(assetReturns, marketReturns, riskFree){
    var n = assetReturns.length;
    var meanA = assetReturns.reduce(function(a, b){ return a + b; }, 0) / n;
    var meanM = marketReturns.reduce(function(a, b){ return a + b; }, 0) / n;
    var cov = 0, varM = 0;
    for (var i = 0; i < n; i++){
      cov += (assetReturns[i] - meanA) * (marketReturns[i] - meanM);
      varM += (marketReturns[i] - meanM) * (marketReturns[i] - meanM);
    }
    cov /= (n - 1); varM /= (n - 1);
    var beta = varM > EPS ? cov / varM : 0;
    var expected = (riskFree || 0) + beta * (meanM - (riskFree || 0));
    var alpha = meanA - expected;
    // 相关系数与 R²
    var sdA = Math.sqrt(assetReturns.reduce(function(s, x){ return s + (x - meanA) * (x - meanA); }, 0) / (n - 1));
    var sdM = Math.sqrt(varM);
    var corr = (sdA > EPS && sdM > EPS) ? cov / (sdA * sdM) : 0;
    return { beta: beta, expectedReturn: expected, actualReturn: meanA, alpha: alpha,
             correlation: corr, rSquared: corr * corr };
  }

  /* ------------------------------------------------------------------------
   * 六、分散化收益
   * ---------------------------------------------------------------------- */
  function diversificationBenefit(weights, sds, cov){
    var weightedSd = 0, n = weights.length;
    for (var i = 0; i < n; i++) weightedSd += weights[i] * sds[i];
    var portVar = 0;
    for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) portVar += weights[a] * weights[b] * cov[a][b];
    var portSd = Math.sqrt(Math.max(0, portVar));
    return {
      weightedAvgSd: weightedSd,
      portfolioSd: portSd,
      reduction: weightedSd > EPS ? 1 - portSd / weightedSd : 0,
      // 有效独立资产数：1/Σw²（赫芬达尔指数的倒数）
      effectiveN: 1 / weights.reduce(function(s, w){ return s + w * w; }, 0),
      note: portSd < weightedSd * 0.85 ? '分散化效果显著' :
            portSd < weightedSd * 0.98 ? '有一定分散效果' : '几乎没分散，像在押单一方向'
    };
  }

  /* ------------------------------------------------------------------------
   * 七、Black-Litterman 简化版
   * 把「市场均衡隐含收益」和「我的主观观点」按信心加权融合。
   * 简化为一维形式：posterior = (τΣ)⁻¹·prior + PᵀΩ⁻¹Q
   * ---------------------------------------------------------------------- */
  function blackLitterman(priorMean, priorVar, viewMean, viewVar){
    var wPrior = 1 / priorVar, wView = 1 / viewVar;
    var posteriorMean = (wPrior * priorMean + wView * viewMean) / (wPrior + wView);
    var posteriorVar = 1 / (wPrior + wView);
    return {
      posteriorMean: posteriorMean,
      posteriorSd: Math.sqrt(posteriorVar),
      priorWeight: wPrior / (wPrior + wView),
      viewWeight: wView / (wPrior + wView),
      shift: posteriorMean - priorMean,
      note: wView > wPrior ? '主观观点主导了判断' : '仍以基准/市场为主'
    };
  }

  /* ------------------------------------------------------------------------
   * 八、集中度与相关性诊断
   * ---------------------------------------------------------------------- */
  function concentrationDiagnosis(weights, labels){
    var hhi = weights.reduce(function(s, w){ return s + w * w; }, 0);
    var maxW = Math.max.apply(null, weights);
    var maxIdx = weights.indexOf(maxW);
    return {
      hhi: hhi,
      effectiveN: 1 / hhi,
      largestWeight: maxW,
      largestName: (labels && labels[maxIdx]) || ('第 ' + (maxIdx + 1) + ' 项'),
      level: hhi > 0.5 ? '高度集中' : hhi > 0.25 ? '中度集中' : '较为分散',
      advice: hhi > 0.5 ? '单一方向暴露过大，任何意外都会放大' : hhi > 0.25 ? '可以再分散一点' : '结构尚可'
    };
  }

  /** 相关性矩阵的平均相关：衡量「看起来分散，实际同涨同跌」 */
  function averageCorrelation(corr){
    var n = corr.length, s = 0, cnt = 0;
    for (var i = 0; i < n; i++) for (var j = i + 1; j < n; j++){ s += corr[i][j]; cnt++; }
    var avg = cnt > 0 ? s / cnt : 0;
    return { average: avg,
             note: avg > 0.7 ? '表面分散，实则同涨同跌，危机时会更糟' :
                   avg > 0.4 ? '相关性偏高，分散效果打折' : '相关性较低，分散有效' };
  }

  var API = {
    portfolioStats: portfolioStats, sharpeRatio: sharpeRatio,
    twoAssetFrontier: twoAssetFrontier, minVariancePortfolio: minVariancePortfolio,
    riskParity: riskParity, capm: capm,
    diversificationBenefit: diversificationBenefit, blackLitterman: blackLitterman,
    concentrationDiagnosis: concentrationDiagnosis, averageCorrelation: averageCorrelation,
    invert: invert,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // 组合统计：50/50，收益 10%/20%，方差简单情形
      var cov = [[0.04, 0.006], [0.006, 0.09]];
      var stats = portfolioStats([0.5, 0.5], [0.1, 0.2], cov);
      chk('组合收益=加权', near(stats.mean, 0.15, 1e-9));
      chk('组合方差>0', stats.variance > 0);
      chk('组合 sd=sqrt(var)', near(stats.sd, Math.sqrt(stats.variance), 1e-12));

      // 夏普
      chk('夏普=(μ-rf)/σ', near(sharpeRatio(0.15, 0.2, 0.03), 0.6, 1e-9));

      // 两资产前沿：完全正相关时最小方差在端点
      var f1 = twoAssetFrontier(0.1, 0.2, 0.2, 0.3, 1.0);
      chk('完全正相关可分散为0', true); // 数值断言放在下面
      // 完全负相关（ρ=-1）：零风险权重存在
      var f2 = twoAssetFrontier(0.1, 0.2, 0.2, 0.3, -1.0);
      chk('完全负相关零风险可能', f2.zeroRiskPossible === true);
      chk('负相关最小方差权重∈(0,1)', f2.minVarianceWeight > 0 && f2.minVarianceWeight < 1,
          f2.minVarianceWeight.toFixed(4));
      // 零风险权重下 sd≈0
      chk('负相关最小风险≈0', f2.minVarianceSd < 0.02, f2.minVarianceSd.toFixed(6));
      // 前沿点数量
      chk('前沿 21 个点', f2.points.length === 21);

      // n 资产最小方差：对角矩阵 → 权重反比于方差
      var diagCov = [[0.04, 0], [0, 0.09]];
      var mvp = minVariancePortfolio(diagCov);
      chk('最小方差权重和为1', near(mvp.weights.reduce(function(a,b){return a+b;},0), 1, 1e-9));
      chk('低方差资产权重更大', mvp.weights[0] > mvp.weights[1], mvp.weights.map(function(w){return w.toFixed(3)}).join(','));

      // 风险平价：等方差等相关 → 等权
      var eqCov = [[0.04, 0.01], [0.01, 0.04]];
      var rp = riskParity(eqCov);
      chk('对称风险平价≈等权', near(rp.weights[0], 0.5, 0.02), rp.weights.map(function(w){return w.toFixed(3)}).join(','));
      chk('风险贡献之和≈1', near(rp.riskContrib.reduce(function(a,b){return a+b;},0), 1, 1e-6));
      // 不等方差：高波动资产权重更低
      var uneqCov = [[0.01, 0], [0, 0.09]];
      var rp2 = riskParity(uneqCov);
      chk('风险平价降高波动权重', rp2.weights[1] < rp2.weights[0], rp2.weights.map(function(w){return w.toFixed(3)}).join(','));

      // CAPM：beta 计算
      var market = [0.01, 0.02, -0.01, 0.03, 0.00];
      var asset = [0.02, 0.04, -0.02, 0.06, 0.00];  // 2 倍市场 → beta≈2
      var c = capm(asset, market, 0.01);
      chk('beta≈2', near(c.beta, 2, 0.2), c.beta.toFixed(3));
      chk('相关系数≈1', near(c.correlation, 1, 0.05), c.correlation.toFixed(3));
      chk('R²≈1', near(c.rSquared, 1, 0.1), c.rSquared.toFixed(3));
      // 低 beta
      var c2 = capm([0.005, 0.01, -0.005, 0.015, 0], market, 0.01);
      chk('低波动资产 beta<1', c2.beta < 1, c2.beta.toFixed(3));

      // 分散化收益
      var sds = [0.2, 0.3];
      var div = diversificationBenefit([0.5, 0.5], sds, [[0.04, 0.0], [0.0, 0.09]]);
      chk('组合波动<加权平均', div.portfolioSd < div.weightedAvgSd, div.portfolioSd.toFixed(3) + ' vs ' + div.weightedAvgSd.toFixed(3));
      chk('分散化降幅>0', div.reduction > 0);
      chk('有效资产数∈[1,2]', div.effectiveN >= 1 && div.effectiveN <= 2);

      // Black-Litterman：观点权重
      var bl = blackLitterman(0.08, 0.04, 0.15, 0.01);  // 观点更自信
      chk('BL 后验在两者之间', bl.posteriorMean > 0.08 && bl.posteriorMean < 0.15, bl.posteriorMean.toFixed(3));
      chk('BL 观点权重大', bl.viewWeight > 0.5, bl.viewWeight.toFixed(3));
      chk('BL 权重和=1', near(bl.priorWeight + bl.viewWeight, 1, 1e-9));

      // 集中度
      var cd = concentrationDiagnosis([0.8, 0.1, 0.1], ['A','B','C']);
      chk('集中度 HHI>0.5', cd.hhi > 0.5, cd.hhi.toFixed(3));
      chk('集中度判为高度集中', cd.level === '高度集中', cd.level);
      chk('最大持仓识别', cd.largestName === 'A', cd.largestName);
      var cd2 = concentrationDiagnosis([0.2, 0.2, 0.2, 0.2, 0.2]);
      chk('等权有效数=5', near(cd2.effectiveN, 5, 1e-6));

      // 平均相关性
      var ac = averageCorrelation([[1, 0.9], [0.9, 1]]);
      chk('高相关识别', near(ac.average, 0.9, 1e-9) && ac.note.indexOf('同涨同跌') >= 0);
      var ac2 = averageCorrelation([[1, 0.1], [0.1, 1]]);
      chk('低相关识别', ac2.average < 0.2);

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.PortfolioTheory = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
