/* ===== scripts/deep/42-case-reasoning.js ===== */
/* ============================================================================
 * 42 · 案例推理与类比迁移
 * ----------------------------------------------------------------------------
 * 人做判断时其实很少从零推理，而是「这件事像不像我以前遇到过的」。
 * 案例推理（Case-Based Reasoning）把这套直觉写成四个可检查的步骤：
 *   检索（Retrieve）→ 复用（Reuse）→ 修正（Revise）→ 保留（Retain）
 *
 * 本模块实现：
 *   案例的加权相似度（数值/序数/名义三类特征分别处理）
 *   k 近邻检索（含相似度排序与解释）
 *   结构类比映射（关系结构对齐，而非表面相似）
 *   案例复用：按相似案例的结果做加权外推
 *   案例修正：识别关键差异并调整
 *   失败案例的反事实学习
 *   案例库的诊断能力评估（覆盖率、区分度）
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  /* ------------------------------------------------------------------------
   * 一、特征相似度
   * ---------------------------------------------------------------------- */

  /** 数值特征：用相对差异，difference 需归一化到 [0,1] */
  function numericSim(a, b, range){
    if (range <= EPS) return a === b ? 1 : 0;
    return Math.max(0, 1 - Math.abs(a - b) / range);
  }

  /** 有序特征：等级差归一化 */
  function ordinalSim(a, b, levels){
    if (levels <= 1) return 1;
    return Math.max(0, 1 - Math.abs(a - b) / (levels - 1));
  }

  /** 名义特征：相同为 1，不同为 0 */
  function nominalSim(a, b){
    return String(a) === String(b) ? 1 : 0;
  }

  /** 集合特征：Jaccard */
  function setSim(a, b){
    if (!a || !b || (a.length === 0 && b.length === 0)) return 0;
    var setB = {};
    b.forEach(function(x){ setB[x] = true; });
    var inter = 0;
    a.forEach(function(x){ if (setB[x]) inter++; });
    var union = a.length + b.length - inter;
    return union > 0 ? inter / union : 0;
  }

  /**
   * 案例相似度：features 定义每个特征的比较方式与权重
   * features: [{ name, type: 'numeric'|'ordinal'|'nominal'|'set', weight, range?, levels? }]
   */
  function caseSimilarity(target, candidate, features){
    var totalW = 0, sum = 0, detail = [];
    features.forEach(function(f){
      var w = f.weight === undefined ? 1 : f.weight;
      var a = target[f.name], b = candidate[f.name];
      if (a === undefined || b === undefined) return;
      var s;
      if (f.type === 'numeric') s = numericSim(a, b, f.range || 1);
      else if (f.type === 'ordinal') s = ordinalSim(a, b, f.levels || 5);
      else if (f.type === 'set') s = setSim(a, b);
      else s = nominalSim(a, b);
      totalW += w;
      sum += w * s;
      detail.push({ feature: f.name, similarity: s, weight: w,
                    contribution: w * s / (totalW || 1) });
    });
    var sim = totalW > 0 ? sum / totalW : 0;
    // 找出最不相似的关键特征——它是「这条案例能不能套用」的关键疑问
    detail.sort(function(a, b){ return a.similarity - b.similarity; });
    return {
      similarity: sim,
      detail: detail,
      weakestFeature: detail[0] ? detail[0].feature : null,
      weakestSim: detail[0] ? detail[0].similarity : 0,
      verdict: sim > 0.8 ? '高度相似，可直接借用结论' :
               sim > 0.6 ? '中度相似，可参考但需修正' :
               sim > 0.4 ? '弱相似，只能提供方向' : '不相似，不宜套用'
    };
  }

  /* ------------------------------------------------------------------------
   * 二、k 近邻检索
   * ---------------------------------------------------------------------- */
  function retrieve(target, cases, features, k){
    var scored = cases.map(function(c){
      var s = caseSimilarity(target, c, features);
      return { case: c, similarity: s.similarity, detail: s.detail,
               weakestFeature: s.weakestFeature, verdict: s.verdict };
    });
    scored.sort(function(a, b){ return b.similarity - a.similarity; });
    var top = scored.slice(0, k || 3);
    // 检索置信度：最高相似度 + 前几名是否一致
    var topSim = top[0] ? top[0].similarity : 0;
    var spread = top.length > 1 ? top[0].similarity - top[top.length - 1].similarity : 0;
    return {
      results: top,
      topSimilarity: topSim,
      confidence: topSim * (0.6 + 0.4 * Math.min(1, spread * 2)),
      note: topSim < 0.5 ? '案例库里没有足够接近的先例，这次判断需要更多原创' : '找到了可参考的先例'
    };
  }

  /* ------------------------------------------------------------------------
   * 三、结构类比映射
   * 把「关系结构」而不是「表面元素」对齐。
   * 例如：公司裁员 ≈ 家庭缩减开支，虽然元素不同，但结构都是「减少投入以维持存续」。
   * ---------------------------------------------------------------------- */
  function structuralMapping(source, target){
    // source/target: { relations: [{ from, to, kind }], entities: [name] }
    var srcRels = source.relations || [];
    var tgtRels = target.relations || [];
    // 按关系类型分组
    var byKind = {};
    srcRels.forEach(function(r){ (byKind[r.kind] = byKind[r.kind] || []).push(r); });
    var matches = [], unmatched = [];
    srcRels.forEach(function(sr){
      var found = tgtRels.filter(function(tr){ return tr.kind === sr.kind; });
      if (found.length > 0){
        matches.push({ sourceRelation: sr.kind, targetRelation: found[0].kind,
                       structuralMatch: true });
      } else {
        unmatched.push(sr.kind);
      }
    });
    // 结构一致性：匹配上的关系类型比例
    var consistency = srcRels.length > 0 ? matches.length / srcRels.length : 0;
    return {
      matches: matches, unmatched: unmatched,
      structuralConsistency: consistency,
      // 若表面元素不同但结构一致，说明是「深层类比」
      isDeepAnalogy: consistency > 0.6,
      note: consistency > 0.6
        ? '表面看不像，但底层结构可以对上，这类类比往往更有启发'
        : '结构对不太上，硬套容易误导'
    };
  }

  /* ------------------------------------------------------------------------
   * 四、案例复用：从相似案例外推结果
   * ---------------------------------------------------------------------- */
  function reuse(retrieval, outcomeKey){
    var results = retrieval.results;
    if (results.length === 0) return { estimate: null, note: '没有可复用案例' };
    // 相似度加权的 k-NN 回归
    var numW = 0, denW = 0;
    results.forEach(function(r){
      var outcome = r.case.outcome !== undefined ? r.case.outcome :
                    (r.case[outcomeKey] !== undefined ? r.case[outcomeKey] : null);
      if (outcome === null || typeof outcome !== 'number') return;
      // 用相似度的幂来加强近邻权重
      var w = Math.pow(r.similarity, 2);
      numW += w * outcome;
      denW += w;
    });
    if (denW <= EPS) return { estimate: null, note: '相似案例没有可用的数值结果' };
    // 结果离散度：反映「同样的情境结果是否一致」
    var mean = numW / denW, variance = 0;
    results.forEach(function(r){
      var outcome = r.case.outcome !== undefined ? r.case.outcome : r.case[outcomeKey];
      if (typeof outcome === 'number') variance += Math.pow(r.similarity, 2) * Math.pow(outcome - mean, 2);
    });
    variance = denW > 0 ? variance / denW : 0;
    return {
      estimate: mean,
      sd: Math.sqrt(variance),
      basedOn: results.length,
      consistency: Math.sqrt(variance) / (Math.abs(mean) + EPS),
      note: Math.sqrt(variance) / (Math.abs(mean) + EPS) > 0.5
        ? '相似案例的结果差异很大，说明还有别的因素在起作用'
        : '相似案例结果较一致，可信度较高'
    };
  }

  /* ------------------------------------------------------------------------
   * 五、案例修正：识别关键差异
   * ---------------------------------------------------------------------- */
  function revise(candidate, target, features, estimate){
    var s = caseSimilarity(target, candidate, features);
    // 差异最大的特征 → 修正方向
    var diffs = s.detail.filter(function(d){ return d.similarity < 0.6; });
    var adjustments = diffs.map(function(d){
      return {
        feature: d.feature,
        similarity: d.similarity,
        direction: '这条先例在「' + d.feature + '」上与你不同',
        action: d.similarity < 0.3 ? '这条先例在这个维度几乎不适用，结论要大幅下调' :
                '需要按你的实际情况做局部调整'
      };
    });
    var confidence = s.similarity;
    diffs.forEach(function(d){ confidence *= (0.5 + 0.5 * d.similarity); });
    return {
      baseEstimate: estimate,
      adjustments: adjustments,
      adjustedConfidence: confidence,
      note: adjustments.length === 0 ? '没有需要修正的关键差异，可以直接复用' :
            '有 ' + adjustments.length + ' 个维度需要修正，别直接照搬'
    };
  }

  /* ------------------------------------------------------------------------
   * 六、失败案例的反事实学习
   * ---------------------------------------------------------------------- */
  function learnFromFailure(failureCase, features, successCases){
    if (!successCases || successCases.length === 0){
      return { lesson: '没有成功案例可对比，只能从失败中提取单点教训', differences: [] };
    }
    var diffs = [];
    features.forEach(function(f){
      var failVal = failureCase[f.name];
      if (failVal === undefined) return;
      var successVals = successCases.map(function(c){ return c[f.name]; }).filter(function(v){ return v !== undefined; });
      if (successVals.length === 0) return;
      var avg = successVals.reduce(function(a, b){ return a + b; }, 0) / successVals.length;
      var gap;
      if (f.type === 'numeric') gap = (failVal - avg) / (f.range || 1);
      else gap = failVal === successVals[0] ? 0 : 1;
      if (Math.abs(gap) > 0.2){
        diffs.push({
          feature: f.name,
          failedValue: failVal,
          successAverage: avg,
          deviation: gap,
          direction: gap > 0 ? '高于' : '低于'
        });
      }
    });
    diffs.sort(function(a, b){ return Math.abs(b.deviation) - Math.abs(a.deviation); });
    var top = diffs[0];
    return {
      differences: diffs,
      lesson: top
        ? '这次失败最关键的差别在「' + top.feature + '」：失败案例' + top.direction + '成功案例平均，差 ' +
          (Math.abs(top.deviation) * 100).toFixed(0) + '%'
        : '失败案例与成功案例在已知特征上没有明显差异，可能是运气或未记录的因素',
      actionableFeature: top ? top.feature : null
    };
  }

  /* ------------------------------------------------------------------------
   * 七、案例库质量评估
   * ---------------------------------------------------------------------- */
  function libraryQuality(cases, features){
    if (cases.length === 0) return { score: 0, note: '案例库为空' };
    // 覆盖率：每个数值特征是否有足够取值跨度
    var coverage = 1;
    features.forEach(function(f){
      if (f.type !== 'numeric') return;
      var vals = cases.map(function(c){ return c[f.name]; }).filter(function(v){ return typeof v === 'number'; });
      if (vals.length < 2){ coverage *= 0.5; return; }
      var range = Math.max.apply(null, vals) - Math.min.apply(null, vals);
      if (range < (f.range || 1) * 0.2) coverage *= 0.8;
    });
    // 区分度：案例之间的平均相似度（太高说明案例太像，区分不开）
    var sims = [];
    for (var i = 0; i < cases.length; i++){
      for (var j = i + 1; j < cases.length; j++){
        sims.push(caseSimilarity(cases[i], cases[j], features).similarity);
      }
    }
    var avgSim = sims.length > 0 ? sims.reduce(function(a, b){ return a + b; }, 0) / sims.length : 0;
    var distinctiveness = 1 - avgSim;
    var score = (coverage * 0.5 + distinctiveness * 0.5) * 100;
    return {
      coverage: coverage, distinctiveness: distinctiveness,
      averageSimilarity: avgSim, score: score,
      note: avgSim > 0.85 ? '案例彼此太像，很难提供多样参考' :
            avgSim < 0.3 ? '案例差异很大，需要更多中间样本' : '案例库结构合理'
    };
  }

  var API = {
    numericSim: numericSim, ordinalSim: ordinalSim, nominalSim: nominalSim, setSim: setSim,
    caseSimilarity: caseSimilarity, retrieve: retrieve, structuralMapping: structuralMapping,
    reuse: reuse, revise: revise, learnFromFailure: learnFromFailure, libraryQuality: libraryQuality,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // 基础相似度
      chk('数值相同=1', near(numericSim(5, 5, 10), 1, 1e-9));
      chk('数值差一半=0.5', near(numericSim(5, 10, 10), 0.5, 1e-9));
      chk('有序差一级', near(ordinalSim(1, 2, 5), 0.75, 1e-9));
      chk('名义相同=1', nominalSim('a', 'a') === 1);
      chk('名义不同=0', nominalSim('a', 'b') === 0);
      chk('集合 Jaccard', near(setSim(['a','b'], ['b','c']), 1/3, 1e-9));

      // 案例相似度
      var features = [
        { name: '存款月数', type: 'numeric', range: 24, weight: 1.5 },
        { name: '有客户', type: 'nominal', weight: 1.2 },
        { name: '年龄', type: 'numeric', range: 40, weight: 0.6 }
      ];
      var target = { 存款月数: 6, 有客户: '否', 年龄: 30 };
      var c1 = { 存款月数: 6, 有客户: '否', 年龄: 32, outcome: 0.3 };
      var c2 = { 存款月数: 18, 有客户: '是', 年龄: 28, outcome: 0.8 };
      var s1 = caseSimilarity(target, c1, features);
      var s2 = caseSimilarity(target, c2, features);
      chk('高相似案例', s1.similarity > 0.9, s1.similarity.toFixed(3));
      chk('低相似案例', s2.similarity < 0.6, s2.similarity.toFixed(3));
      chk('高相似判为可直接借用', s1.verdict.indexOf('直接') >= 0, s1.verdict);

      // 检索
      var cases = [c1, c2,
        { 存款月数: 5, 有客户: '否', 年龄: 29, outcome: 0.25 },
        { 存款月数: 20, 有客户: '是', 年龄: 35, outcome: 0.9 }
      ];
      var ret = retrieve(target, cases, features, 2);
      chk('检索返回2条', ret.results.length === 2);
      chk('最近的是 c1 类', ret.results[0].similarity > ret.results[1].similarity);
      chk('检索有置信度', ret.confidence > 0 && ret.confidence <= 1);

      // 复用
      var ru = reuse(ret, 'outcome');
      chk('复用有估计值', ru.estimate !== null);
      // c1(0.3) 和 c3(0.25) 相似度最高 → 估计应接近 0.27
      chk('复用估计接近0.3', ru.estimate < 0.4, ru.estimate.toFixed(3));
      chk('复用报告一致性', typeof ru.consistency === 'number');

      // 修正
      var rev = revise(c2, target, features, 0.8);
      chk('修正识别差异', rev.adjustments.length > 0, String(rev.adjustments.length));
      chk('修正降低置信度', rev.adjustedConfidence < 0.8, rev.adjustedConfidence.toFixed(3));
      // 高度相似的案例不需要修正
      var rev2 = revise(c1, target, features, 0.3);
      chk('高相似几乎不需修正', rev2.adjustments.length <= 1, String(rev2.adjustments.length));

      // 结构类比
      var sm = structuralMapping(
        { relations: [{ from: '裁员', to: '成本', kind: '减少投入' }, { from: '现金', to: '存活', kind: '维持存续' }] },
        { relations: [{ from: '缩减开支', to: '支出', kind: '减少投入' }, { from: '储备', to: '过冬', kind: '维持存续' }] }
      );
      chk('结构类比一致', sm.structuralConsistency === 1, sm.structuralConsistency.toFixed(2));
      chk('判为深层类比', sm.isDeepAnalogy);
      var sm2 = structuralMapping(
        { relations: [{ from: 'A', to: 'B', kind: '甲' }, { from: 'C', to: 'D', kind: '乙' }] },
        { relations: [{ from: 'X', to: 'Y', kind: '丙' }] }
      );
      chk('结构不一致识别', sm2.structuralConsistency < 0.6, sm2.structuralConsistency.toFixed(2));

      // 失败学习
      var learn = learnFromFailure(
        { 存款月数: 2, 有客户: '否', 年龄: 28 },
        features,
        [{ 存款月数: 12, 有客户: '是', 年龄: 30 }, { 存款月数: 15, 有客户: '是', 年龄: 32 }]
      );
      chk('失败学习找到关键差异', learn.differences.length > 0, String(learn.differences.length));
      // 名义特征「有客户」完全相反（偏差 1.0），强于存款的 48% 偏离，故为最关键差异
      chk('关键差异是客户', learn.actionableFeature === '有客户', String(learn.actionableFeature));
      chk('存款也被识别为差异', learn.differences.some(function(d){ return d.feature === '存款月数'; }),
          learn.differences.map(function(d){return d.feature}).join(','));
      chk('失败学习有结论', learn.lesson.length > 10);

      // 案例库质量
      var lq = libraryQuality(cases, features);
      chk('案例库有评分', lq.score >= 0 && lq.score <= 100, lq.score.toFixed(1));
      chk('案例库有覆盖率', lq.coverage > 0);
      // 完全相同的案例 → 区分度低
      var sameCases = [c1, c1, c1, c1];
      var lq2 = libraryQuality(sameCases, features);
      chk('重复案例区分度低', lq2.distinctiveness < 0.1, lq2.distinctiveness.toFixed(3));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.CaseReasoning = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
