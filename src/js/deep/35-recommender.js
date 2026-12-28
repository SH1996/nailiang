/* ===== scripts/deep/35-recommender.js ===== */
/* ============================================================================
 * 35 · 推荐、匹配与偏好学习
 * ----------------------------------------------------------------------------
 * 「这几个选项里，哪个更适合我」本质是一个排序学习问题。
 * 当没有足够的历史时，要靠内容相似；当有了历史，要靠协同过滤。
 *
 * 本模块实现：
 *   矩阵分解（SGD 隐语义模型，带正则）
 *   NMF 非负矩阵分解（乘性更新）
 *   基于用户的协同过滤（皮尔逊相似 + 加权预测）
 *   基于物品的协同过滤（余弦相似）
 *   基于内容的冷启动匹配（特征向量余弦）
 *   混合策略（加权融合 + 置信度衰减）
 *   排序指标：Precision@K / Recall@K / NDCG@K / MAP
 *   MMR 多样化重排
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  function makeRng(seed){
    var s = seed || 20240101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  /* ------------------------------------------------------------------------
   * 一、SGD 矩阵分解
   * R ≈ P Qᵀ，只对已有评分做梯度更新。
   * ratings: [{ user, item, value }]
   * ---------------------------------------------------------------------- */
  function matrixFactorization(ratings, nUsers, nItems, opts){
    opts = opts || {};
    var k = opts.factors || 8, lr = opts.lr || 0.01, reg = opts.reg || 0.02, epochs = opts.epochs || 60;
    var rng = makeRng(opts.seed || 7);
    var P = [], Q = [];
    for (var u = 0; u < nUsers; u++){
      P.push([]);
      for (var f = 0; f < k; f++) P[u].push((rng() - 0.5) * 0.1);
    }
    for (var i = 0; i < nItems; i++){
      Q.push([]);
      for (var f2 = 0; f2 < k; f2++) Q[i].push((rng() - 0.5) * 0.1);
    }
    var loss = 0;
    for (var ep = 0; ep < epochs; ep++){
      loss = 0;
      for (var r = 0; r < ratings.length; r++){
        var rec = ratings[r];
        var pred = 0;
        for (var f3 = 0; f3 < k; f3++) pred += P[rec.user][f3] * Q[rec.item][f3];
        var err = rec.value - pred;
        loss += err * err;
        for (var f4 = 0; f4 < k; f4++){
          var pu = P[rec.user][f4], qi = Q[rec.item][f4];
          P[rec.user][f4] += lr * (err * qi - reg * pu);
          Q[rec.item][f4] += lr * (err * pu - reg * qi);
        }
      }
      if (ep % 10 === 0) lr *= 0.9;
    }
    return {
      P: P, Q: Q, loss: loss,
      predict: function(user, item){
        var s = 0;
        for (var f = 0; f < k; f++) s += P[user][f] * Q[item][f];
        return s;
      },
      recommend: function(user, exclude, topN){
        var scores = [];
        for (var it = 0; it < nItems; it++){
          if (exclude && exclude.indexOf(it) >= 0) continue;
          var sc = 0;
          for (var f5 = 0; f5 < k; f5++) sc += P[user][f5] * Q[it][f5];
          scores.push({ item: it, score: sc });
        }
        scores.sort(function(a, b){ return b.score - a.score; });
        return scores.slice(0, topN || 5);
      }
    };
  }

  /* ------------------------------------------------------------------------
   * 二、NMF（非负矩阵分解，乘性更新）
   * ---------------------------------------------------------------------- */
  function nmf(V, k, opts){
    opts = opts || {};
    var iters = opts.iters || 200;
    var m = V.length, n = V[0].length;
    var rng = makeRng(opts.seed || 11);
    var W = [], H = [];
    for (var i = 0; i < m; i++){ W.push([]); for (var j = 0; j < k; j++) W[i].push(rng() + 0.1); }
    for (var a = 0; a < k; a++){ H.push([]); for (var b = 0; b < n; b++) H[a].push(rng() + 0.1); }
    function mm(A, B){ // A: m×k, B: k×n
      var C = [];
      for (var i2 = 0; i2 < A.length; i2++){
        C.push([]);
        for (var j2 = 0; j2 < B[0].length; j2++){
          var s = 0;
          for (var q = 0; q < B.length; q++) s += A[i2][q] * B[q][j2];
          C[i2].push(s);
        }
      }
      return C;
    }
    function mmT(A, B){ // A: m×k, B: n×k → A Bᵀ: m×n
      var C = [];
      for (var i3 = 0; i3 < A.length; i3++){
        C.push([]);
        for (var j3 = 0; j3 < B.length; j3++){
          var s = 0;
          for (var q2 = 0; q2 < A[i3].length; q2++) s += A[i3][q2] * B[j3][q2];
          C[i3].push(s);
        }
      }
      return C;
    }
    for (var it = 0; it < iters; it++){
      // H ← H · (Wᵀ V) / (Wᵀ W H)
      var WtV = mmT(W, V);   // 注意：W 是 m×k，V 是 m×n → 需要 Wᵀ V = k×n
      // 手工转置相乘
      var WtV2 = [];
      for (var q3 = 0; q3 < k; q3++){
        WtV2.push([]);
        for (var j4 = 0; j4 < n; j4++){
          var s2 = 0;
          for (var i4 = 0; i4 < m; i4++) s2 += W[i4][q3] * V[i4][j4];
          WtV2[q3].push(s2);
        }
      }
      var WtW = [];
      for (var q4 = 0; q4 < k; q4++){
        WtW.push([]);
        for (var r4 = 0; r4 < k; r4++){
          var s3 = 0;
          for (var i5 = 0; i5 < m; i5++) s3 += W[i5][q4] * W[i5][r4];
          WtW[q4].push(s3);
        }
      }
      var WtWH = mm(WtW, H);
      for (var a2 = 0; a2 < k; a2++) for (var b2 = 0; b2 < n; b2++){
        H[a2][b2] *= WtV2[a2][b2] / (WtWH[a2][b2] + 1e-9);
      }
      // W ← W · (V Hᵀ) / (W H Hᵀ)
      var VHt = [];
      for (var i6 = 0; i6 < m; i6++){
        VHt.push([]);
        for (var q5 = 0; q5 < k; q5++){
          var s4 = 0;
          for (var j5 = 0; j5 < n; j5++) s4 += V[i6][j5] * H[q5][j5];
          VHt[i6].push(s4);
        }
      }
      var HHt = [];
      for (var q6 = 0; q6 < k; q6++){
        HHt.push([]);
        for (var r6 = 0; r6 < k; r6++){
          var s5 = 0;
          for (var j6 = 0; j6 < n; j6++) s5 += H[q6][j6] * H[r6][j6];
          HHt[q6].push(s5);
        }
      }
      var WHHt = mm(W, HHt);
      for (var i7 = 0; i7 < m; i7++) for (var q7 = 0; q7 < k; q7++){
        W[i7][q7] *= VHt[i7][q7] / (WHHt[i7][q7] + 1e-9);
      }
    }
    var recon = mm(W, H);
    var err = 0;
    for (var i8 = 0; i8 < m; i8++) for (var j8 = 0; j8 < n; j8++){
      err += (V[i8][j8] - recon[i8][j8]) * (V[i8][j8] - recon[i8][j8]);
    }
    return { W: W, H: H, reconstruction: recon, error: Math.sqrt(err / (m * n)), nonNegative: W.every(function(row){ return row.every(function(v){ return v >= 0; }); }) };
  }

  /* ------------------------------------------------------------------------
   * 三、协同过滤
   * ---------------------------------------------------------------------- */
  function pearson(a, b){
    // a, b 为评分对象 { item: score }，只取共同项
    var keys = Object.keys(a).filter(function(k){ return b[k] !== undefined; });
    if (keys.length < 2) return 0;
    var ma = 0, mb = 0;
    keys.forEach(function(k){ ma += a[k]; mb += b[k]; });
    ma /= keys.length; mb /= keys.length;
    var num = 0, da = 0, db = 0;
    keys.forEach(function(k){
      num += (a[k] - ma) * (b[k] - mb);
      da += (a[k] - ma) * (a[k] - ma);
      db += (b[k] - mb) * (b[k] - mb);
    });
    return (da > EPS && db > EPS) ? num / Math.sqrt(da * db) : 0;
  }

  /** 基于用户的协同过滤 */
  function userBasedCF(userRatings, targetUser, topN, neighborsK){
    var target = userRatings[targetUser];
    var sims = [];
    for (var u = 0; u < userRatings.length; u++){
      if (u === targetUser) continue;
      var s = pearson(target, userRatings[u]);
      if (Math.abs(s) > 0.01) sims.push({ user: u, sim: s });
    }
    sims.sort(function(a, b){ return Math.abs(b.sim) - Math.abs(a.sim); });
    sims = sims.slice(0, neighborsK || 5);

    // 汇总所有候选物品
    var items = {};
    sims.forEach(function(nb){
      Object.keys(userRatings[nb.user]).forEach(function(item){
        if (target[item] !== undefined) return;
        if (!items[item]) items[item] = { sum: 0, weight: 0 };
        items[item].sum += nb.sim * userRatings[nb.user][item];
        items[item].weight += Math.abs(nb.sim);
      });
    });
    var preds = Object.keys(items).map(function(item){
      return { item: item, score: items[item].weight > EPS ? items[item].sum / items[item].weight : 0 };
    }).sort(function(a, b){ return b.score - a.score; });
    return preds.slice(0, topN || 5);
  }

  /** 基于物品的协同过滤：物品相似度矩阵 + 加权求和 */
  function itemBasedCF(userRatings, targetUser, topN){
    // 构造物品-用户矩阵
    var items = {};
    userRatings.forEach(function(ratings, u){
      Object.keys(ratings).forEach(function(item){
        if (!items[item]) items[item] = {};
        items[item][u] = ratings[item];
      });
    });
    var target = userRatings[targetUser];
    var scores = {};
    Object.keys(target).forEach(function(srcItem){
      Object.keys(items).forEach(function(dstItem){
        if (dstItem === srcItem || target[dstItem] !== undefined) return;
        // 余弦相似
        var a = items[srcItem], b = items[dstItem];
        var common = Object.keys(a).filter(function(u){ return b[u] !== undefined; });
        if (common.length === 0) return;
        var dot = 0, na = 0, nb = 0;
        common.forEach(function(u){ dot += a[u] * b[u]; });
        Object.keys(a).forEach(function(u){ na += a[u] * a[u]; });
        Object.keys(b).forEach(function(u){ nb += b[u] * b[u]; });
        var sim = (na > EPS && nb > EPS) ? dot / Math.sqrt(na * nb) : 0;
        if (!scores[dstItem]) scores[dstItem] = { sum: 0, w: 0 };
        scores[dstItem].sum += sim * target[srcItem];
        scores[dstItem].w += Math.abs(sim);
      });
    });
    return Object.keys(scores).map(function(it){
      return { item: it, score: scores[it].w > EPS ? scores[it].sum / scores[it].w : 0 };
    }).sort(function(a, b){ return b.score - a.score; }).slice(0, topN || 5);
  }

  /* ------------------------------------------------------------------------
   * 四、基于内容的冷启动
   * ---------------------------------------------------------------------- */
  function contentBasedMatch(userProfile, itemFeatures, topN){
    // userProfile: { feature: weight }, itemFeatures: [{ id, features: {..} }]
    var scored = itemFeatures.map(function(it){
      var dot = 0, nu = 0, ni = 0;
      Object.keys(userProfile).forEach(function(f){
        nu += userProfile[f] * userProfile[f];
        if (it.features[f] !== undefined) dot += userProfile[f] * it.features[f];
      });
      Object.keys(it.features).forEach(function(f){ ni += it.features[f] * it.features[f]; });
      var sim = (nu > EPS && ni > EPS) ? dot / (Math.sqrt(nu) * Math.sqrt(ni)) : 0;
      return { id: it.id, score: sim };
    });
    scored.sort(function(a, b){ return b.score - a.score; });
    return scored.slice(0, topN || 5);
  }

  /* ------------------------------------------------------------------------
   * 五、排序指标
   * ---------------------------------------------------------------------- */
  function precisionAtK(recommended, relevant, k){
    var top = recommended.slice(0, k);
    var hits = top.filter(function(x){ return relevant.indexOf(x) >= 0; }).length;
    return top.length > 0 ? hits / top.length : 0;
  }

  function recallAtK(recommended, relevant, k){
    var top = recommended.slice(0, k);
    var hits = top.filter(function(x){ return relevant.indexOf(x) >= 0; }).length;
    return relevant.length > 0 ? hits / relevant.length : 0;
  }

  function ndcgAtK(recommended, relevant, k){
    var dcg = 0;
    for (var i = 0; i < Math.min(k, recommended.length); i++){
      if (relevant.indexOf(recommended[i]) >= 0) dcg += 1 / Math.log2(i + 2);
    }
    var ideal = 0;
    for (var j = 0; j < Math.min(k, relevant.length); j++) ideal += 1 / Math.log2(j + 2);
    return ideal > 0 ? dcg / ideal : 0;
  }

  function averagePrecision(recommended, relevant){
    var hits = 0, sum = 0;
    for (var i = 0; i < recommended.length; i++){
      if (relevant.indexOf(recommended[i]) >= 0){
        hits++;
        sum += hits / (i + 1);
      }
    }
    return hits > 0 ? sum / hits : 0;
  }

  /* ------------------------------------------------------------------------
   * 六、MMR 多样化重排
   * ---------------------------------------------------------------------- */
  function mmrRerank(candidates, similarityFn, lambda, topN){
    lambda = lambda === undefined ? 0.7 : lambda;
    var selected = [], pool = candidates.slice();
    while (selected.length < (topN || candidates.length) && pool.length){
      var best = null, bestScore = -Infinity;
      for (var i = 0; i < pool.length; i++){
        var maxSim = 0;
        selected.forEach(function(s){ maxSim = Math.max(maxSim, similarityFn(pool[i], s)); });
        var score = lambda * pool[i].score - (1 - lambda) * maxSim;
        if (score > bestScore){ bestScore = score; best = pool[i]; }
      }
      if (!best) break;
      selected.push(best);
      pool = pool.filter(function(p){ return p !== best; });
    }
    return selected;
  }

  /** 混合推荐：融合协同过滤与内容，按各自置信度加权 */
  function hybridRecommend(cfResults, cbResults, cfWeight){
    cfWeight = cfWeight === undefined ? 0.6 : cfWeight;
    var merged = {};
    (cfResults || []).forEach(function(r){
      var key = r.item !== undefined ? r.item : r.id;
      merged[key] = (merged[key] || 0) + cfWeight * r.score;
    });
    (cbResults || []).forEach(function(r){
      var key = r.item !== undefined ? r.item : r.id;
      merged[key] = (merged[key] || 0) + (1 - cfWeight) * r.score;
    });
    return Object.keys(merged).map(function(k){ return { item: k, score: merged[k] }; })
                 .sort(function(a, b){ return b.score - a.score; });
  }

  var API = {
    matrixFactorization: matrixFactorization, nmf: nmf, pearson: pearson,
    userBasedCF: userBasedCF, itemBasedCF: itemBasedCF, contentBasedMatch: contentBasedMatch,
    precisionAtK: precisionAtK, recallAtK: recallAtK, ndcgAtK: ndcgAtK, averagePrecision: averagePrecision,
    mmrRerank: mmrRerank, hybridRecommend: hybridRecommend,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // 矩阵分解：低秩可恢复
      var ratings = [];
      // 生成两个潜在维度：u 的用户偏向与 i 的物品偏向
      var userBias = [1, 0.8, 0.2, 1.1], itemBias = [1, 0.9, 0.1];
      for (var u = 0; u < 4; u++) for (var i = 0; i < 3; i++){
        ratings.push({ user: u, item: i, value: userBias[u] * itemBias[i] * 3 });
      }
      var mf = matrixFactorization(ratings, 4, 3, { factors: 2, epochs: 300, lr: 0.02 });
      chk('MF 损失下降', mf.loss < 1.0, mf.loss.toFixed(4));
      // 用户0对三个物品的排序应与 itemBias 一致
      var rec = mf.recommend(0, [], 3);
      chk('MF 排序正确', rec[0].item === 0, rec.map(function(r){return r.item}).join(','));
      chk('MF 预测接近真实', near(mf.predict(0, 0), 3, 1.0), mf.predict(0,0).toFixed(2));

      // NMF：非负
      var V = [[1, 2, 0], [2, 4, 1], [0, 1, 3]];
      var nm = nmf(V, 2, { iters: 300 });
      chk('NMF 非负', nm.nonNegative);
      chk('NMF 重构误差小', nm.error < 1.5, nm.error.toFixed(3));
      chk('NMF 维数正确', nm.W.length === 3 && nm.W[0].length === 2);

      // 皮尔逊
      chk('皮尔逊同向=1', near(pearson({a:1,b:2,c:3}, {a:1,b:2,c:3}), 1, 1e-9));
      chk('皮尔逊反向=-1', near(pearson({a:1,b:2,c:3}, {a:3,b:2,c:1}), -1, 1e-9));

      // 用户协同过滤（目标用户评分需有变化，否则皮尔逊方差为 0）
      var ur = [
        { 0: 5, 1: 3, 2: 1 },
        { 0: 4, 1: 3, 2: 1 },
        { 0: 1, 1: 2, 2: 5 },
        { 1: 5, 2: 3 }
      ];
      var cf = userBasedCF(ur, 3, 3, 2);
      chk('用户CF 有推荐', cf.length > 0);
      // 用户3 与用户0/1 同向 → 应推荐他们都喜欢的物品 0
      chk('用户CF 推荐物品0', cf[0] && (cf[0].item === '0' || cf[0].item === 0), JSON.stringify(cf));

      // 物品协同过滤
      var icf = itemBasedCF(ur, 3, 3);
      chk('物品CF 有推荐', icf.length > 0);

      // 内容匹配
      var profile = { tech: 1, money: 0.8, risk: -0.5 };
      var items = [
        { id: 'A', features: { tech: 1, money: 0.5, risk: -0.3 } },
        { id: 'B', features: { art: 1, risk: 0 } },
        { id: 'C', features: { tech: 0.9, money: 0.9, risk: -0.6 } }
      ];
      var cm = contentBasedMatch(profile, items, 2);
      chk('内容匹配首位=C', cm[0].id === 'C', cm[0].id + ' score=' + cm[0].score.toFixed(3));
      chk('内容匹配排除艺术', cm.map(function(x){return x.id}).indexOf('B') < 0 || cm[1].id !== 'B');

      // 排序指标
      chk('Precision@2=0.5', near(precisionAtK([1,3,5,7], [1,5], 2), 0.5, 1e-9));
      chk('Recall@2=0.5', near(recallAtK([1,3,5,7], [1,5], 2), 0.5, 1e-9));
      chk('NDCG 完美=1', near(ndcgAtK([1,2,3], [1,2,3], 3), 1, 1e-9));
      chk('NDCG 首位命中>末位', ndcgAtK([9,1], [1], 2) < ndcgAtK([1,9], [1], 2));
      chk('AP 首位命中=1', near(averagePrecision([1,2], [1]), 1, 1e-9));

      // MMR 多样化
      var cands = [
        { id: 1, score: 0.9, vec: { a: 1 } },
        { id: 2, score: 0.85, vec: { a: 0.98 } },   // 与 1 几乎重复
        { id: 3, score: 0.6, vec: { b: 1 } }
      ];
      var reranked = mmrRerank(cands, function(x, y){
        var keys = Object.keys(x.vec).filter(function(k){ return y.vec[k] !== undefined; });
        return keys.length ? 1 : 0;
      }, 0.5, 2);
      chk('MMR 避免重复', reranked[0].id === 1 && reranked[1].id === 3, reranked.map(function(r){return r.id}).join(','));

      // 混合
      var hy = hybridRecommend([{ item: 'a', score: 0.8 }], [{ item: 'b', score: 0.9 }], 0.5);
      chk('混合有结果', hy.length === 2);
      chk('混合排序合理', hy[0].score >= hy[1].score);

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Recommender = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
