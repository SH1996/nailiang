/* ===== scripts/deep/19-grey.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 19 层：灰色系统预测  GreySystem
 * ----------------------------------------------------------------------------
 * 决策情境常常「信息贫乏、样本很少」——这正是灰色系统理论解决的问题。
 * 灰色预测用小样本（4~10 个数据点）就能建模，适合没有大数据的个人决策。
 *
 *   1. GM(1,1) 模型：一阶单变量微分方程，累加生成（AGO）弱化随机性
 *   2. 灰色关联分析：因素间关联度排序（哪些因素真正影响结果）
 *   3. 灰色聚类：基于白化权函数的分类
 *   4. 级比检验：判断数据是否适合灰色建模
 *   5. 残差检验与后验差检验：模型精度评估
 *
 * 用在决策上：用过去几个月的信号（情绪、投入、反馈）预测趋势，
 * 在只有少量观察值时也能给出「大概率往哪走」的量化判断。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function GreySystem(){
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }
  function mean(a){ return sum(a) / (a.length || 1); }

  /* ---------- 1. 级比检验 ---------- */
  /** 级比 σ(k)=x(k-1)/x(k)，若都落在 (e^{-2/(n+1)}, e^{2/(n+1)}) 内则适合 GM(1,1) */
  this.ratioCheck = function(x){
    var n = x.length, lo = Math.exp(-2/(n+1)), hi = Math.exp(2/(n+1));
    var ratios = [];
    for (var k = 1; k < n; k++) ratios.push(x[k-1] / (x[k] || 1e-9));
    var ok = ratios.every(function(r){ return r > lo && r < hi; });
    return { ratios: ratios, range: [lo, hi], ok: ok,
      note: ok ? '数据级比通过检验，适合灰色建模。' : '数据波动较大，灰色预测精度可能受限。' };
  };

  /* ---------- 2. GM(1,1) 模型 ---------- */
  /**
   * GM(1,1)：对原始数据 x^(0) 做一次累加 x^(1)，建立 dx^(1)/dt + a·x^(1) = b，
   * 用最小二乘估计 a（发展系数）、b（灰色作用量），再累减还原预测。
   */
  this.gm11 = function(x0, predictSteps){
    predictSteps = predictSteps || 3;
    var n = x0.length;
    // 1-AGO 累加生成
    var x1 = [], acc = 0;
    x0.forEach(function(v){ acc += v; x1.push(acc); });
    // 紧邻均值 z^(1)
    var z = [];
    for (var k = 1; k < n; k++) z.push(0.5 * (x1[k] + x1[k-1]));
    // 构造矩阵 B, Y：z = [-z, 1] · [a, b]^T
    var B = z.map(function(zz){ return [-zz, 1]; });
    var Y = x0.slice(1);
    // 最小二乘 [a,b] = (B^T B)^{-1} B^T Y
    var a, b;
    try {
      var BTB = [[0,0],[0,0]], BTY = [0,0];
      for (var i = 0; i < B.length; i++){
        BTB[0][0] += B[i][0]*B[i][0]; BTB[0][1] += B[i][0]*B[i][1];
        BTB[1][0] += B[i][1]*B[i][0]; BTB[1][1] += B[i][1]*B[i][1];
        BTY[0] += B[i][0]*Y[i]; BTY[1] += B[i][1]*Y[i];
      }
      var det = BTB[0][0]*BTB[1][1] - BTB[0][1]*BTB[1][0];
      a = (BTY[0]*BTB[1][1] - BTY[1]*BTB[0][1]) / det;
      b = (BTB[0][0]*BTY[1] - BTB[1][0]*BTY[0]) / det;
    } catch (e){ a = 0; b = mean(x0); }

    // 时间响应：x^(1)(k+1) = (x^(0)(1) - b/a)·e^{-a k} + b/a
    var predicted1 = [];
    for (var k2 = 0; k2 < n + predictSteps; k2++){
      var val = Math.abs(a) < 1e-9
        ? x1[0] + b * k2
        : (x0[0] - b/a) * Math.exp(-a * k2) + b/a;
      predicted1.push(val);
    }
    // 累减还原 x^(0)(k) = x^(1)(k) - x^(1)(k-1)
    var fitted = [], forecast = [];
    for (var k3 = 0; k3 < predicted1.length; k3++){
      var v0 = k3 === 0 ? predicted1[0] : predicted1[k3] - predicted1[k3-1];
      if (k3 < n) fitted.push(v0); else forecast.push(v0);
    }
    // 精度检验
    var residuals = fitted.map(function(f, i){ return x0[i] - f; });
    var avgResidual = mean(residuals);
    var resStd = Math.sqrt(mean(residuals.map(function(r){ return Math.pow(r - avgResidual, 2); })));
    var dataStd = Math.sqrt(mean(x0.map(function(v){ return Math.pow(v - mean(x0), 2); })));
    var c = dataStd > 0 ? resStd / dataStd : 0; // 后验差比
    var p = residuals.filter(function(r){ return Math.abs(r - avgResidual) < 0.6745 * dataStd; }).length / n;
    var grade = c < 0.35 && p > 0.95 ? '好' : c < 0.5 && p > 0.8 ? '合格' : c < 0.65 && p > 0.7 ? '勉强' : '不合格';

    return {
      a: a, b: b, fitted: fitted, forecast: forecast,
      developmentCoefficient: a,
      accuracy: { c: c, p: p, grade: grade },
      note: 'GM(1,1) 发展系数 a=' + a.toFixed(4) + '：' +
        (a < -0.3 ? '增长较快' : a < 0 ? '缓慢增长' : a < 0.3 ? '缓慢衰减' : '快速衰减') +
        '。模型精度：' + grade + '。'
    };
  };

  /* ---------- 3. 灰色关联分析 ---------- */
  /**
   * 计算参考序列与比较序列的灰色关联度。
   * 关联度越高，说明该因素变化与结果越同步。
   */
  this.relationDegree = function(reference, comparisons){
    var self = this;
    function normalize(seq){
      var first = seq[0] || 1;
      return seq.map(function(v){ return v / (first || 1e-9); });
    }
    var ref0 = normalize(reference);
    return comparisons.map(function(comp, idx){
      var c0 = normalize(comp.seq);
      var n = Math.min(ref0.length, c0.length);
      var xi = [];
      for (var k = 0; k < n; k++) xi.push(0.5 * (ref0[k] + c0[k]) / (Math.abs(ref0[k] - c0[k]) + 0.5 * (ref0[k] + c0[k]) + 1e-12));
      return { name: comp.name || ('因素' + idx), degree: mean(xi) };
    }).sort(function(a, b){ return b.degree - a.degree; });
  };

  /* ---------- 4. 白化权函数与灰色聚类 ---------- */
  /** 梯形白化权函数 */
  this.whitenweight = function(x, a, b, c, d){
    if (x < a || x > d) return 0;
    if (x >= b && x <= c) return 1;
    if (x < b) return (x - a) / (b - a || 1e-9);
    return (d - x) / (d - c || 1e-9);
  };

  /** 灰色聚类：按多个指标把对象归入灰类 */
  this.greyCluster = function(items, classes){
    // classes = [{ name, ranges: [[a,b,c,d] per indicator] }]
    return items.map(function(item){
      var memberships = {};
      classes.forEach(function(cls){
        var w = 1;
        item.values.forEach(function(v, i){ w *= clamp(cls.ranges[i] ? cls.whitenweight(v, cls.ranges[i][0], cls.ranges[i][1], cls.ranges[i][2], cls.ranges[i][3]) : 0, 0, 1); });
        memberships[cls.name] = w;
      });
      var best = Object.keys(memberships).sort(function(a, b){ return memberships[b] - memberships[a]; })[0];
      return { name: item.name, memberships: memberships, cluster: best };
    });
  };

  /* ---------- 面向内核：小样本趋势预测 ---------- */
  this.forecastSituation = function(signalSeries){
    var check = this.ratioCheck(signalSeries);
    var gm = this.gm11(signalSeries, 3);
    var last = signalSeries[signalSeries.length - 1];
    var next = gm.forecast[0];
    var trend = next > last ? '上升' : next < last ? '下降' : '平稳';
    return {
      ratioCheck: check, model: gm,
      nextValue: next, trend: trend,
      narrative: '基于 ' + signalSeries.length + ' 个观察值的灰色预测：下一期信号预计' + trend +
        '（' + last.toFixed(1) + ' → ' + next.toFixed(1) + '）。' + check.note + ' ' + gm.note
    };
  };

  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var G = new GreySystem();

    // 级比检验：平稳增长序列应通过
    var seq = [10, 11, 12, 13, 14];
    chk('级比检验通过', G.ratioCheck(seq).ok, JSON.stringify(G.ratioCheck(seq).ratios.map(function(r){return r.toFixed(3)})));

    // GM(1,1)：对严格指数序列应拟合良好
    var expSeq = [2.7, 7.4, 20.1, 54.6];
    var gm = G.gm11(expSeq, 2);
    chk('GM(1,1) 有预测', gm.forecast.length === 2 && gm.forecast.every(function(v){ return isFinite(v); }), JSON.stringify(gm.forecast.map(function(v){return v.toFixed(1)})));
    chk('GM(1,1) 发展系数负(增长)', gm.a < 0, gm.a.toFixed(4));
    chk('GM(1,1) 精度字段', !!gm.accuracy.grade, gm.accuracy.grade);

    // 灰色关联
    var rel = G.relationDegree([1,2,3,4], [
      { name:'同步', seq:[1,2,3,4] },
      { name:'反向', seq:[4,3,2,1] }
    ]);
    chk('灰色关联排序', rel[0].name === '同步', JSON.stringify(rel));
    chk('关联度∈[0,1]', rel.every(function(r){ return r.degree >= 0 && r.degree <= 1; }));

    // 白化权
    chk('白化权平台=1', G.whitenweight(5, 0, 3, 7, 10) === 1);
    chk('白化权边界=0', G.whitenweight(0, 0, 3, 7, 10) === 0);

    // 灰色聚类
    var cls = [
      { name:'高', ranges:[[0,0,3,5]], whitenweight:G.whitenweight },
      { name:'低', ranges:[[5,7,10,10]], whitenweight:G.whitenweight }
    ];
    var clusters = G.greyCluster([{ name:'x', values:[1] }, { name:'y', values:[9] }], cls);
    chk('灰色聚类', clusters[0].cluster === '高' && clusters[1].cluster === '低', JSON.stringify(clusters.map(function(c){return c.cluster})));

    // 趋势预测
    var fc = G.forecastSituation([3, 3.5, 4.2, 5.0, 6.1]);
    chk('趋势预测', !!fc.trend && !!fc.narrative, fc.trend);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = GreySystem; }
