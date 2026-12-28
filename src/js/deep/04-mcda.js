/* ===== scripts/deep/04-mcda.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 04 层：多准则决策分析 MCDA
 * ----------------------------------------------------------------------------
 * 为什么需要它：
 *   现有内核里六维风险（财务/情绪/时间/机会/可逆/关系）的权重是启发式给的。
 *   MCDA 让权重有据可依：
 *     - AHP（层次分析法）：通过两两比较构造判断矩阵，用特征根法求权重，
 *       并用一致性比率 CR<0.1 检验——若用户判断自相矛盾，会明确提示。
 *     - 熵权法：从各路径在各维度上的离散程度客观定权（数据驱动，无需主观判断）。
 *     - TOPSIS：逼近理想解排序——距离「最好可能」最近、离「最坏可能」最远者胜出。
 *     - 组合赋权：主观 AHP 与客观熵权按系数融合，兼顾用户偏好与数据事实。
 *
 * 这是决策科学里被验证几十年的成熟方法，用在「哪条路更值得走」上非常贴切。
 * 依赖：MathX（LA 特征根、kahanSum）。
 * ========================================================================== */
'use strict';

function MCDA(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  var LA = X ? X.LA : null;

  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return X ? X.kahanSum(a) : a.reduce(function(x, y){ return x + y; }, 0); }

  /* ---------- 1. AHP 层次分析法 ---------- */

  // 随机一致性指标 RI（Saaty 给出的 1-10 阶标准值）
  var RI = [0, 0, 0.58, 0.90, 1.12, 1.24, 1.32, 1.41, 1.45, 1.49, 1.51];

  /**
   * 特征根法求判断矩阵权重（幂迭代求主特征值 λmax 与主特征向量）。
   * matrix[i][j] 表示准则 i 相对 j 的重要性（1=同等，3=略重要，5=明显，7=强烈，9=极端；倒数表示反向）。
   */
  this.ahpWeights = function(matrix){
    var n = matrix.length;
    // 校验互反性 a_ij * a_ji ≈ 1
    var reciprocalOK = true;
    for (var i = 0; i < n; i++) for (var j = 0; j < n; j++){
      if (j === i) continue;
      if (Math.abs(matrix[i][j] * matrix[j][i] - 1) > 0.01) reciprocalOK = false;
    }
    // 幂迭代求主特征向量
    var v = new Array(n).fill(1 / n);
    var lambda = 0, iter = 0;
    for (; iter < 500; iter++){
      var w = new Array(n).fill(0);
      for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) w[a] += matrix[a][b] * v[b];
      var norm = Math.sqrt(sum(w.map(function(x){ return x * x; }))) || 1;
      var vn = w.map(function(x){ return x / norm; });
      // λmax ≈ (Aw)_i / w_i 的平均
      var Aw = new Array(n).fill(0);
      for (var p = 0; p < n; p++) for (var q = 0; q < n; q++) Aw[p] += matrix[p][q] * vn[q];
      var newLambda = sum(Aw.map(function(x, idx){ return x / (vn[idx] || 1e-12); })) / n;
      if (Math.abs(newLambda - lambda) < 1e-10 && iter > 5){ lambda = newLambda; v = vn; break; }
      lambda = newLambda; v = vn;
    }
    // 归一化权重
    var wsum = sum(v);
    var weights = v.map(function(x){ return x / wsum; });
    // 一致性检验
    var CI = (lambda - n) / (n - 1 || 1);
    var ri = RI[n] || 1.5;
    var CR = ri > 0 ? CI / ri : 0;
    return {
      weights: weights, lambdaMax: lambda, CI: CI, CR: CR,
      consistent: CR < 0.1, reciprocalOK: reciprocalOK, iterations: iter,
      verdict: CR < 0.1 ? '判断矩阵一致性通过，权重可信。'
             : '判断存在明显自相矛盾（CR=' + CR.toFixed(3) + '≥0.1），建议重新审视两两比较。'
    };
  };

  /** 由一维重要性评分（0-10）自动生成互反判断矩阵，保证 a_ij*a_ji=1。 */
  this.matrixFromScores = function(scores){
    var n = scores.length, M = [];
    for (var i = 0; i < n; i++){
      M[i] = [];
      for (var j = 0; j < n; j++){
        if (i === j) M[i][j] = 1;
        else {
          var diff = scores[i] - scores[j];
          // 把分数差映射到 1/9..9 的 Saaty 标度
          var val = diff >= 0 ? Math.min(9, 1 + diff * 0.8) : 1 / Math.min(9, 1 - diff * 0.8);
          M[i][j] = Math.round(val * 100) / 100;
        }
      }
    }
    return M;
  };

  /* ---------- 2. 熵权法（客观赋权） ---------- */

  /**
   * 熵权法：某维度在各方案间的差异越大（熵越小），说明它越能区分方案，权重越高。
   * matrix[i][j] = 方案 i 在准则 j 上的取值（越大越好，需先标准化）。
   */
  this.entropyWeights = function(matrix){
    var m = matrix.length, n = matrix[0].length;
    // 标准化（这里假设已归一化到 [0,1]；未归一化时先做极差标准化）
    var col = [];
    for (var j = 0; j < n; j++){
      var vals = matrix.map(function(row){ return row[j]; });
      var minV = Math.min.apply(null, vals), maxV = Math.max.apply(null, vals);
      col.push(vals.map(function(v){ return maxV > minV ? (v - minV) / (maxV - minV) : 0.5; }));
    }
    var weights = [], entropies = [];
    for (var k = 0; k < n; k++){
      var p = col[k].map(function(v){ return v + 1e-12; });
      var ps = sum(p);
      var e = 0;
      p.forEach(function(v){
        var pi = v / ps;
        if (pi > 0) e -= pi * Math.log(pi);
      });
      e /= Math.log(m || 2); // 归一到 [0,1]
      entropies.push(e);
      weights.push(1 - e); // 差异度
    }
    var ws = sum(weights);
    weights = weights.map(function(w){ return ws > 0 ? w / ws : 1 / n; });
    return { weights: weights, entropies: entropies, method: 'entropy' };
  };

  /* ---------- 3. TOPSIS 逼近理想解排序 ---------- */

  /**
   * TOPSIS：标准化 → 加权 → 找正理想解 A+ 与负理想解 A- → 算欧式距离 → 贴近度 C。
   * benefit[j]=true 表示该准则越大越好（如机会），false 表示越小越好（如风险）。
   */
  this.topsis = function(matrix, weights, benefit){
    var m = matrix.length, n = matrix[0].length;
    benefit = benefit || new Array(n).fill(true);
    weights = weights || new Array(n).fill(1 / n);
    // 向量标准化
    var norm = [];
    for (var j = 0; j < n; j++){
      var ss = 0;
      for (var i = 0; i < m; i++) ss += matrix[i][j] * matrix[i][j];
      norm.push(Math.sqrt(ss) || 1);
    }
    var V = matrix.map(function(row){
      return row.map(function(v, j){ return v / norm[j] * weights[j]; });
    });
    // 正/负理想解
    var Aplus = [], Aminus = [];
    for (var k = 0; k < n; k++){
      var col = V.map(function(row){ return row[k]; });
      if (benefit[k]){ Aplus.push(Math.max.apply(null, col)); Aminus.push(Math.min.apply(null, col)); }
      else { Aplus.push(Math.min.apply(null, col)); Aminus.push(Math.max.apply(null, col)); }
    }
    // 距离与贴近度
    var result = V.map(function(row){
      var dPlus = 0, dMinus = 0;
      for (var t = 0; t < n; t++){
        var dp = row[t] - Aplus[t], dm = row[t] - Aminus[t];
        dPlus += dp * dp; dMinus += dm * dm;
      }
      dPlus = Math.sqrt(dPlus); dMinus = Math.sqrt(dMinus);
      return { dPlus: dPlus, dMinus: dMinus, closeness: dPlus + dMinus > 0 ? dMinus / (dPlus + dMinus) : 0 };
    });
    // 排名
    var order = result.map(function(r, i){ return { i: i, c: r.closeness }; })
                      .sort(function(a, b){ return b.c - a.c; });
    order.forEach(function(o, rank){ result[o.i].rank = rank + 1; });
    return { scores: result, ranking: order.map(function(o){ return o.i; }), Aplus: Aplus, Aminus: Aminus, method: 'topsis' };
  };

  /* ---------- 4. 组合赋权 ---------- */

  /** 主观权重（AHP）与客观权重（熵权）融合：w = α·w_ahp + (1-α)·w_entropy。 */
  this.combineWeights = function(wSubjective, wObjective, alpha){
    alpha = alpha === undefined ? 0.6 : alpha;
    return wSubjective.map(function(w, i){ return alpha * w + (1 - alpha) * wObjective[i]; });
  };

  /* ---------- 5. 面向内核的六维路径排序 ---------- */

  var DIMS = ['fin', 'emo', 'tim', 'opp', 'rev', 'rel'];

  /**
   * 用 MCDA 给决策路径排序。
   * 准则即六维风险；对用户而言「风险越低越好」→ benefit=false；
   * 但「机会 opp」是越大越好 → benefit=true。
   *
   * 权重来源：
   *   - 主观：由用户分析出的 weights（关注维度）转评分 → AHP 矩阵 → 特征根权重；
   *   - 客观：各路径风险矩阵 → 熵权；
   *   - 组合：α=0.65 偏重用户主观偏好。
   */
  this.rankPaths = function(paths, analysis){
    var self = this;
    if (!paths || paths.length < 2) return null;
    var w = (analysis && analysis.weights) || {};
    var scores = DIMS.map(function(d){ return clamp((w[d] || 1) * 10, 1, 100); });
    var matrix = self.matrixFromScores(scores);
    var ahp = self.ahpWeights(matrix);

    // 构造成本矩阵：风险越低越好 → 取 (6 - risk) 使「越大越好」统一
    var costMatrix = paths.map(function(p){
      var r = p.r || {};
      return DIMS.map(function(d){ return 6 - clamp(r[d] || 0, 0, 5); });
    });
    var entropy = self.entropyWeights(costMatrix);
    var combined = self.combineWeights(ahp.weights, entropy.weights, 0.65);
    // 六维都统一成「越大越好」，benefit 全 true
    var topsis = self.topsis(costMatrix, combined, DIMS.map(function(){ return true; }));

    var ranked = paths.map(function(p, i){
      return {
        id: p.id,
        closeness: topsis.scores[i].closeness,
        rank: topsis.scores[i].rank,
        dPlus: topsis.scores[i].dPlus,
        dMinus: topsis.scores[i].dMinus
      };
    }).sort(function(a, b){ return a.rank - b.rank; });

    return {
      ranking: ranked,
      weights: {
        dimensions: DIMS,
        ahp: ahp.weights,
        entropy: entropy.weights,
        combined: combined
      },
      consistency: { CR: ahp.CR, consistent: ahp.consistent, verdict: ahp.verdict, reciprocalOK: ahp.reciprocalOK },
      method: 'AHP+Entropy+TOPSIS',
      narrative: self._explain(ranked, ahp, entropy)
    };
  };

  this._explain = function(ranked, ahp, entropy){
    var top = ranked[0], second = ranked[1];
    var gap = second ? (top.closeness - second.closeness) : 0;
    var parts = [];
    parts.push('用层次分析法（AHP）+ 熵权 + TOPSIS 综合排序后，路径 ' + top.id + ' 最接近理想解（贴近度 ' + top.closeness.toFixed(3) + '）。');
    if (gap < 0.05) parts.push('但它与第二名 ' + second.id + ' 的差距很小（' + gap.toFixed(3) + '），说明这两条路在当前信息下几乎难分高下——此时应优先看可逆性而非概率。');
    if (!ahp.consistent) parts.push('注意：你的偏好判断存在内在矛盾，排序结果仅供粗参考。');
    // 找出客观权重最高的维度
    var maxEntropyIdx = 0;
    entropy.weights.forEach(function(w, i){ if (w > entropy.weights[maxEntropyIdx]) maxEntropyIdx = i; });
    parts.push('从数据本身看，「' + ['财务','情绪','时间','机会','可逆','关系'][maxEntropyIdx] + '」维度最能区分这几条路径，是影响排序的关键。');
    return parts.join('');
  };

  /* ---------- 6. 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    function near(a, b, t){ return Math.abs(a - b) <= (t || 1e-4); }
    var m = new MCDA();

    // AHP：完全一致矩阵应通过 CR
    var consist = [[1,3,5],[1/3,1,3],[1/5,1/3,1]];
    var ahp = m.ahpWeights(consist);
    chk('AHP 权重和=1', near(sum(ahp.weights), 1, 1e-6), sum(ahp.weights).toFixed(6));
    chk('AHP λmax≈n', near(ahp.lambdaMax, 3, 0.1), ahp.lambdaMax.toFixed(4));
    chk('AHP 一致性通过', ahp.consistent, 'CR=' + ahp.CR.toFixed(4));
    chk('AHP 互反性', ahp.reciprocalOK);
    // 重要性递增 → 权重递增
    chk('AHP 权重单调', ahp.weights[0] > ahp.weights[1] && ahp.weights[1] > ahp.weights[2]);

    // 不一致矩阵应被识别
    var incons = [[1,9,1/9],[1/9,1,9],[9,1/9,1]];
    var ahpBad = m.ahpWeights(incons);
    chk('AHP 识别矛盾', !ahpBad.consistent, 'CR=' + ahpBad.CR.toFixed(3));

    // 熵权
    var ew = m.entropyWeights([[1,1],[2,3],[3,5]]);
    chk('熵权和=1', near(sum(ew.weights), 1, 1e-6));
    chk('熵权区分度', ew.weights[1] >= ew.weights[0] - 1e-9);

    // TOPSIS：明显最优方案应排第一
    var tm = [[1,1],[5,5],[3,3]];
    var tw = [0.5, 0.5];
    var topsis = m.topsis(tm, tw, [true, true]);
    chk('TOPSIS 最优排序', topsis.ranking[0] === 1, JSON.stringify(topsis.ranking));
    chk('TOPSIS 贴近度∈[0,1]', topsis.scores.every(function(s){ return s.closeness >= 0 && s.closeness <= 1; }));

    // 组合权重
    var cw = m.combineWeights([0.2,0.8], [0.6,0.4], 0.5);
    chk('组合权重', near(cw[0], 0.4) && near(cw[1], 0.6), JSON.stringify(cw));

    // 路径排序
    var paths = [
      { id:'A', r:{fin:4,emo:4,tim:2,opp:2,rev:5,rel:3} },
      { id:'B', r:{fin:1,emo:2,tim:1,opp:4,rev:1,rel:2} },
      { id:'C', r:{fin:2,emo:3,tim:3,opp:3,rev:2,rel:4} }
    ];
    var ranked = m.rankPaths(paths, { weights: { fin:1.5, emo:1.2, tim:1, opp:1.1, rev:1.8, rel:1 } });
    chk('路径排序有结果', !!ranked && ranked.ranking.length === 3);
    chk('排序含贴近度', ranked.ranking.every(function(r){ return r.closeness >= 0 && r.closeness <= 1; }));
    chk('一致性字段', typeof ranked.consistency.CR === 'number');
    chk('排序有叙事', !!ranked.narrative);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = MCDA; }
