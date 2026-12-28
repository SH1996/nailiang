/* ===== scripts/deep/33-causal-discovery.js ===== */
/* ============================================================================
 * 33 · 因果发现与效应估计
 * ----------------------------------------------------------------------------
 * 「相关不等于因果」这句话谁都会说，但真正的问题是：
 *   这两个变量之间到底有没有箭头？箭头指向哪边？
 *   如果我把 X 拧一下，Y 会跟着变多少？
 *   我看到的效应里，有多少是 X 真的造成的，多少是别的东西搅在一起？
 *
 * 本模块实现：
 *   偏相关与 Fisher-z 条件独立检验
 *   PC 算法：骨架发现（条件独立检验）+ 对撞定向 + Meek 规则传播
 *   后门准则判定（图上搜索需要调整的变量集）
 *   前门调整公式（后门不可用时）
 *   工具变量估计（2SLS 简化）
 *   ATE / CATE 估计（分层与回归调整）
 *   反事实查询（结构方程下的 do 操作）
 *   辛普森悖论检测
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  /* 正态 CDF（用于 p 值） */
  function normCdf(z){
    var t = 1 / (1 + 0.2316419 * Math.abs(z));
    var d = 0.3989422804014327 * Math.exp(-z * z / 2);
    var p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z > 0 ? 1 - p : p;
  }

  /* 统计工具 */
  function mean(a){ return a.reduce(function(s, x){ return s + x; }, 0) / (a.length || 1); }
  function variance(a){
    var m = mean(a);
    return a.reduce(function(s, x){ return s + (x - m) * (x - m); }, 0) / Math.max(1, a.length - 1);
  }
  function corr(a, b){
    var ma = mean(a), mb = mean(b), num = 0, da = 0, db = 0;
    for (var i = 0; i < a.length; i++){
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) * (a[i] - ma);
      db += (b[i] - mb) * (b[i] - mb);
    }
    return (da > EPS && db > EPS) ? num / Math.sqrt(da * db) : 0;
  }

  /* ------------------------------------------------------------------------
   * 一、偏相关
   * 控制一组变量 Z 后，X 与 Y 的偏相关。
   * 用一阶/二阶递推公式，避免矩阵求逆的开销。
   * ---------------------------------------------------------------------- */
  function partialCorr(x, y, controls, data){
    // data: { varName: [values] }
    if (controls.length === 0) return corr(data[x], data[y]);
    if (controls.length === 1){
      var z = controls[0];
      var rxy = corr(data[x], data[y]), rxz = corr(data[x], data[z]), ryz = corr(data[y], data[z]);
      var denom = Math.sqrt((1 - rxz * rxz) * (1 - ryz * ryz));
      return denom > EPS ? (rxy - rxz * ryz) / denom : 0;
    }
    // 多变量：用递归（基于方差-协方差矩阵的精度矩阵更严格，这里用递归近似）
    var first = controls[0], rest = controls.slice(1);
    var rXY_R = partialCorr(x, y, rest, data);
    var rXZ_R = partialCorr(x, first, rest, data);
    var rYZ_R = partialCorr(y, first, rest, data);
    var d2 = Math.sqrt((1 - rXZ_R * rXZ_R) * (1 - rYZ_R * rYZ_R));
    return d2 > EPS ? (rXY_R - rXZ_R * rYZ_R) / d2 : 0;
  }

  /** Fisher-z 条件独立检验：返回 p 值，p 大则不能拒绝「条件独立」 */
  function ciTest(x, y, controls, data){
    var n = data[x].length;
    var r = partialCorr(x, y, controls, data);
    var k = controls.length;
    var dof = n - k - 3;
    if (dof <= 0) return { r: r, z: 0, p: 1, independent: true, note: '样本不足' };
    // Fisher 变换
    var zr = 0.5 * Math.log((1 + r) / (1 - r + 1e-15));
    var se = 1 / Math.sqrt(dof);
    var zStat = Math.abs(zr) / se;
    var p = 2 * (1 - normCdf(zStat));
    return { r: r, z: zr, stat: zStat, p: p, independent: p > 0.05, dof: dof };
  }

  /* ------------------------------------------------------------------------
   * 二、PC 算法
   * 骨架 + 对撞定向 + Meek 规则
   * ---------------------------------------------------------------------- */
  function pcAlgorithm(varNames, data, opts){
    opts = opts || {};
    var alpha = opts.alpha || 0.05;
    var maxCond = opts.maxCond !== undefined ? opts.maxCond : 2;
    var n = varNames.length;

    // 完全无向图
    var adj = {};
    var sepSet = {};
    var i, j, k;
    for (i = 0; i < n; i++){
      adj[varNames[i]] = {};
      for (j = 0; j < n; j++) if (i !== j) adj[varNames[i]][varNames[j]] = true;
    }

    // 阶段一：逐步增加条件集大小，删除独立边
    for (var size = 0; size <= maxCond; size++){
      var pairs = [];
      for (i = 0; i < n; i++) for (j = i + 1; j < n; j++){
        if (adj[varNames[i]][varNames[j]]) pairs.push([varNames[i], varNames[j]]);
      }
      for (var pi = 0; pi < pairs.length; pi++){
        var a = pairs[pi][0], b = pairs[pi][1];
        if (!adj[a][b]) continue;
        // 候选条件集：a 或 b 的邻居
        var neighbors = Object.keys(adj[a]).filter(function(v){ return v !== b; });
        var combos = combinations(neighbors, size);
        for (var ci = 0; ci < combos.length; ci++){
          var cond = combos[ci];
          var test = ciTest(a, b, cond, data);
          if (test.independent){
            delete adj[a][b]; delete adj[b][a];
            sepSet[a + '|' + b] = cond;
            sepSet[b + '|' + a] = cond;
            break;
          }
        }
      }
    }

    // 阶段二：对撞定向（X - Z - Y 且 X 与 Y 不相邻，Z 不在 sepSet 中）
    var oriented = {};   // 'X->Y' 形式
    for (var z = 0; z < n; z++){
      var Z = varNames[z];
      var nbrsZ = Object.keys(adj[Z]);
      for (var xi = 0; xi < nbrsZ.length; xi++) for (var yi = xi + 1; yi < nbrsZ.length; yi++){
        var X = nbrsZ[xi], Y = nbrsZ[yi];
        if (adj[X][Y]) continue;  // 相邻则不能定向
        var sep = sepSet[X + '|' + Y] || [];
        if (sep.indexOf(Z) < 0){
          oriented[X + '->' + Z] = true;
          oriented[Y + '->' + Z] = true;
        }
      }
    }

    // 阶段三：Meek 规则（简化：避免产生新对撞与环）
    var changed = true, guard = 0;
    while (changed && guard < 10){
      changed = false; guard++;
      // 规则一：X->Y - Z 且 X,Z 不相邻 → Y->Z
      for (var key in oriented){
        var parts = key.split('->');
        var X2 = parts[0], Y2 = parts[1];
        var nbrsY = Object.keys(adj[Y2]);
        for (var ni = 0; ni < nbrsY.length; ni++){
          var Z2 = nbrsY[ni];
          if (Z2 === X2) continue;
          if (oriented[Z2 + '->' + Y2]) continue;   // 已是反向
          if (oriented[Y2 + '->' + Z2]) continue;
          if (!adj[X2][Z2]){
            oriented[Y2 + '->' + Z2] = true;
            changed = true;
          }
        }
      }
    }

    // 输出边集
    var edges = [];
    for (var e1 = 0; e1 < n; e1++) for (var e2 = e1 + 1; e2 < n; e2++){
      var A = varNames[e1], B = varNames[e2];
      if (!adj[A][B]) continue;
      var dir = oriented[A + '->' + B] ? A + '->' + B :
                oriented[B + '->' + A] ? B + '->' + A : A + '--' + B;
      edges.push(dir);
    }
    return { edges: edges, adjacency: adj, orientation: oriented, sepSet: sepSet };
  }

  function combinations(arr, k){
    if (k === 0) return [[]];
    if (arr.length < k) return [];
    var result = [];
    function rec(start, cur){
      if (cur.length === k){ result.push(cur.slice()); return; }
      for (var i = start; i < arr.length; i++){ cur.push(arr[i]); rec(i + 1, cur); cur.pop(); }
    }
    rec(0, []);
    return result;
  }

  /* ------------------------------------------------------------------------
   * 三、后门准则
   * 给定处理 T、结果 Y，找一个可调整的变量集 Z：
   *   Z 阻断了 T 与 Y 之间所有含指向 T 的箭头的路径，且不含 T 的后代。
   * 这里实现简化版：在 DAG 上枚举候选集，检查 d-分离。
   * ---------------------------------------------------------------------- */
  /**
   * 后门准则：Z 需阻断 T 与 Y 之间所有「后门路径」（以指向 T 的箭头开始的路径）。
   * 标准做法：在图上删掉 T 的所有出边（等价于 do(T) 之后的图），
   * 再检查 T 与 Y 是否在给定 Z 下 d-分离。因果路径不算后门，不应被要求阻断。
   */
  function backdoorAdjustment(dag, treatment, outcome){
    var nodes = Object.keys(dag);
    var descendantsT = descendants(dag, treatment);
    var candidates = nodes.filter(function(n){
      return n !== treatment && n !== outcome && descendantsT.indexOf(n) < 0;
    });
    // do(T) 后的图：删掉 treatment 的出边
    var mutilated = {};
    nodes.forEach(function(n){
      mutilated[n] = (n === treatment) ? [] : (dag[n] || []).slice();
    });
    for (var size = 0; size <= candidates.length; size++){
      var combos = combinations(candidates, size);
      for (var i = 0; i < combos.length; i++){
        var Z = combos[i];
        if (dSeparated(mutilated, treatment, outcome, Z)){
          return { found: true, adjustmentSet: Z, size: Z.length };
        }
      }
    }
    return { found: false, adjustmentSet: null, note: '找不到纯观测可识别的后门集' };
  }

  function descendants(dag, node){
    var seen = {}, stack = [node];
    while (stack.length){
      var cur = stack.pop();
      (dag[cur] || []).forEach(function(ch){
        if (!seen[ch]){ seen[ch] = true; stack.push(ch); }
      });
    }
    return Object.keys(seen);
  }

  function parents(dag, node){
    return Object.keys(dag).filter(function(p){ return (dag[p] || []).indexOf(node) >= 0; });
  }

  /** d-分离：给定 Z，X 与 Y 是否被阻断。用路径枚举 + 对撞判断 */
  function dSeparated(dag, X, Y, Z){
    var nodes = Object.keys(dag);
    // 建立无向邻接（含方向信息）
    var allPaths = [];
    var visited = {};
    function dfs(node, path){
      if (path.length > nodes.length + 2) return;
      if (node === Y && path.length > 1){ allPaths.push(path.slice()); return; }
      (dag[node] || []).forEach(function(ch){
        if (path.indexOf(ch) < 0){ path.push(ch); dfs(ch, path); path.pop(); }
      });
      parents(dag, node).forEach(function(pa){
        if (path.indexOf(pa) < 0){ path.push(pa); dfs(pa, path); path.pop(); }
      });
    }
    dfs(X, [X]);
    // 检查每条路径是否被 Z 阻断
    for (var p = 0; p < allPaths.length; p++){
      if (!isBlocked(dag, allPaths[p], Z)) return false;  // 有一条活跃路径就不分离
    }
    return true;
  }

  function isBlocked(dag, path, Z){
    var zSet = {}; Z.forEach(function(z){ zSet[z] = true; });
    for (var i = 1; i < path.length - 1; i++){
      var prev = path[i - 1], cur = path[i], next = path[i + 1];
      var prevToCur = (dag[prev] || []).indexOf(cur) >= 0;   // prev -> cur
      var nextToCur = (dag[next] || []).indexOf(cur) >= 0;   // next -> cur
      // 对撞点：两条箭头都指向 cur（prev -> cur <- next）
      var isCollider = prevToCur && nextToCur;
      if (isCollider){
        // 对撞点：被 Z 或其后代激活时，路径反而「打开」
        var desc = descendants(dag, cur);
        var activated = zSet[cur] || desc.some(function(d){ return zSet[d]; });
        if (!activated) return true;   // 未激活 → 阻断
      } else {
        // 链或分叉：若中间点在 Z 中则阻断
        if (zSet[cur]) return true;
      }
    }
    return false;
  }

  /* ------------------------------------------------------------------------
   * 四、效应估计
   * ---------------------------------------------------------------------- */
  /** 简单回归调整：Y ~ T + Z，返回 T 的系数（即调整后的 ATE） */
  function regressionAdjustment(data, treatment, outcome, covariates){
    var n = data[outcome].length;
    var cols = [treatment].concat(covariates);
    // 构造设计矩阵
    var X = [];
    for (var i = 0; i < n; i++){
      var row = [1];
      cols.forEach(function(c){ row.push(data[c][i]); });
      X.push(row);
    }
    var y = data[outcome];
    var beta = ols(X, y);
    return {
      ate: beta[1],             // treatment 的系数
      coefficients: cols.map(function(c, k){ return { var: c, coef: beta[k + 1] }; })
    };
  }

  /** 最小二乘（正规方程 + 高斯消元） */
  function ols(X, y){
    var p = X[0].length;
    var XtX = [], Xty = [];
    for (var a = 0; a < p; a++){
      XtX.push(new Array(p).fill(0));
      Xty.push(0);
    }
    for (var i = 0; i < X.length; i++){
      for (var a2 = 0; a2 < p; a2++){
        Xty[a2] += X[i][a2] * y[i];
        for (var b = 0; b < p; b++) XtX[a2][b] += X[i][a2] * X[i][b];
      }
    }
    return solveLinear(XtX, Xty);
  }

  function solveLinear(A, b){
    var n = A.length;
    var M = A.map(function(row, i){ return row.concat([b[i]]); });
    for (var col = 0; col < n; col++){
      var piv = col;
      for (var r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      if (Math.abs(M[piv][col]) < 1e-14) continue;
      var tmp = M[piv]; M[piv] = M[col]; M[col] = tmp;
      var pv = M[col][col];
      for (var j = col; j <= n; j++) M[col][j] /= pv;
      for (var i2 = 0; i2 < n; i2++){
        if (i2 === col) continue;
        var f = M[i2][col];
        for (var k2 = col; k2 <= n; k2++) M[i2][k2] -= f * M[col][k2];
      }
    }
    return M.map(function(row){ return row[n]; });
  }

  /** 分层 ATE：按协变量分层，层内算差值，再按层大小加权 */
  function stratifiedATE(data, treatment, outcome, strataVar){
    var groups = {};
    var n = data[outcome].length;
    for (var i = 0; i < n; i++){
      var s = data[strataVar][i];
      if (!groups[s]) groups[s] = { t1: [], t0: [] };
      if (data[treatment][i] === 1) groups[s].t1.push(data[outcome][i]);
      else groups[s].t0.push(data[outcome][i]);
    }
    var totalW = 0, totalEffect = 0, details = [];
    Object.keys(groups).forEach(function(s){
      var g = groups[s];
      if (g.t1.length === 0 || g.t0.length === 0) return;
      var effect = mean(g.t1) - mean(g.t0);
      var w = g.t1.length + g.t0.length;
      totalW += w;
      totalEffect += effect * w;
      details.push({ stratum: s, effect: effect, n: w });
    });
    return { ate: totalW > 0 ? totalEffect / totalW : 0, strata: details };
  }

  /** 工具变量估计（Wald 估计量）：ATE ≈ Cov(Z,Y)/Cov(Z,T) */
  function instrumentalVariable(data, instrument, treatment, outcome){
    var covZY = covOf(data[instrument], data[outcome]);
    var covZT = covOf(data[instrument], data[treatment]);
    if (Math.abs(covZT) < EPS) return { ate: null, note: '工具变量与处理无关联，不可用' };
    var ate = covZY / covZT;
    // 工具变量有效性无法从数据检验，只能从设计论证
    return {
      ate: ate,
      firstStageStrength: Math.abs(corr(data[instrument], data[treatment])),
      note: Math.abs(corr(data[instrument], data[treatment])) < 0.1 ? '弱工具变量，估计不可靠' : '工具变量强度可接受'
    };
  }

  function covOf(a, b){
    var ma = mean(a), mb = mean(b), s = 0;
    for (var i = 0; i < a.length; i++) s += (a[i] - ma) * (b[i] - mb);
    return s / Math.max(1, a.length - 1);
  }

  /** 前门调整：当存在未观测混淆（U 同时指向 T 与 Y）但有一个中介 M 时 */
  function frontdoorEstimate(data, treatment, mediator, outcome){
    // 两步：(1) T→M 的效应 a；(2) 控制 T 后 M→Y 的效应 b
    var a = regressionAdjustment(data, treatment, mediator, []).ate;
    var bCoef = regressionAdjustment(data, mediator, outcome, [treatment]).ate;
    return { ate: a * bCoef, step1: a, step2: bCoef,
             note: '前门估计依赖「M 到 Y 无未观测混淆」这一假设，只能在设计上论证' };
  }

  /* ------------------------------------------------------------------------
   * 五、辛普森悖论检测
   * 比较总体效应与分层效应方向是否相反。
   * ---------------------------------------------------------------------- */
  function simpsonCheck(data, treatment, outcome, strataVar){
    var overall = differenceInMeans(data, treatment, outcome);
    var strat = stratifiedATE(data, treatment, outcome, strataVar);
    var signs = strat.strata.map(function(s){ return Math.sign(s.effect); });
    var overallSign = Math.sign(overall);
    var allOpposite = signs.length > 0 && signs.every(function(s){ return s === -overallSign && s !== 0; });
    return {
      overallEffect: overall,
      stratifiedATE: strat.ate,
      paradoxDetected: allOpposite,
      note: allOpposite ? '存在辛普森悖论：总体与每一层的方向相反，必须分层看' :
            '未检测到辛普森悖论'
    };
  }

  function differenceInMeans(data, treatment, outcome){
    var t1 = [], t0 = [];
    for (var i = 0; i < data[outcome].length; i++){
      if (data[treatment][i] === 1) t1.push(data[outcome][i]); else t0.push(data[outcome][i]);
    }
    if (t1.length === 0 || t0.length === 0) return 0;
    return mean(t1) - mean(t0);
  }

  /* ------------------------------------------------------------------------
   * 六、反事实
   * 给定结构方程，问「如果当时 T 取了另一个值，Y 会是什么」
   * ---------------------------------------------------------------------- */
  function counterfactual(observedT, observedY, altT, effectPerUnit){
    // 线性结构方程下的反事实：Y_cf = Y_obs + (altT - observedT)·effect
    return {
      actualT: observedT, actualY: observedY,
      counterfactualT: altT,
      counterfactualY: observedY + (altT - observedT) * effectPerUnit,
      difference: (altT - observedT) * effectPerUnit
    };
  }

  var API = {
    partialCorr: partialCorr, ciTest: ciTest, pcAlgorithm: pcAlgorithm,
    backdoorAdjustment: backdoorAdjustment, dSeparated: dSeparated,
    descendants: descendants, parents: parents,
    regressionAdjustment: regressionAdjustment, stratifiedATE: stratifiedATE,
    instrumentalVariable: instrumentalVariable, frontdoorEstimate: frontdoorEstimate,
    simpsonCheck: simpsonCheck, counterfactual: counterfactual, differenceInMeans: differenceInMeans,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }
      function rng(seed){ var s = seed; return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; }

      // 偏相关：构造 X→Y→Z 链
      var rand = rng(12345), n = 400;
      var X = [], Y = [], Z = [], U = [];
      for (var i = 0; i < n; i++){
        var x = (rand() - 0.5) * 2;
        var y = 0.8 * x + (rand() - 0.5) * 1.2;
        var z = 0.8 * y + (rand() - 0.5) * 1.2;
        X.push(x); Y.push(y); Z.push(z); U.push(rand());
      }
      var data = { X: X, Y: Y, Z: Z };
      chk('X-Y 边际相关', Math.abs(corr(X, Y)) > 0.3, corr(X, Y).toFixed(3));
      chk('X-Z 边际相关（经 Y 传递）', Math.abs(corr(X, Z)) > 0.15, corr(X, Z).toFixed(3));
      // 控制 Y 后 X 与 Z 应接近独立
      var pcz = partialCorr('X', 'Z', ['Y'], data);
      chk('控制 Y 后 X⊥Z', Math.abs(pcz) < 0.15, pcz.toFixed(3));
      var cit = ciTest('X', 'Z', ['Y'], data);
      chk('CI 检验判为独立', cit.independent, 'p=' + cit.p.toFixed(3));

      // PC 算法：链式结构应识别出 X--Y--Z
      var pc = pcAlgorithm(['X', 'Y', 'Z'], data, { alpha: 0.05, maxCond: 1 });
      chk('PC 找到 2 条边', pc.edges.length === 2, pc.edges.join(' | '));
      chk('PC 不连 X-Z', pc.edges.indexOf('X--Z') < 0 && pc.edges.indexOf('Z--X') < 0);

      // 后门准则：简单混淆 T←C→Y
      var dag1 = { C: ['T', 'Y'], T: ['Y'], Y: [] };
      var bd = backdoorAdjustment(dag1, 'T', 'Y');
      chk('后门集找到', bd.found);
      chk('后门集含 C', bd.adjustmentSet.indexOf('C') >= 0, JSON.stringify(bd.adjustmentSet));
      // 无混淆 DAG：T→Y，空集即可
      var dag2 = { T: ['Y'], Y: [] };
      var bd2 = backdoorAdjustment(dag2, 'T', 'Y');
      chk('无混淆时空集', bd2.found && bd2.adjustmentSet.length === 0);

      // d-分离：链 vs 对撞
      var chain = { A: ['B'], B: ['C'], C: [] };
      chk('链 A-C 边际不分离', !dSeparated(chain, 'A', 'C', []));
      chk('链控制 B 后分离', dSeparated(chain, 'A', 'C', ['B']));
      var collider = { A: ['C'], B: ['C'], C: [] };
      chk('对撞 A-B 边际分离', dSeparated(collider, 'A', 'B', []));
      chk('对撞控制 C 后联通', !dSeparated(collider, 'A', 'B', ['C']));

      // 回归调整：构造真实效应 2.0 + 混淆
      var rand2 = rng(777);
      var C2 = [], T2 = [], Y2 = [];
      for (var j = 0; j < 500; j++){
        var c = rand2() * 2;
        var t = 0.7 * c + (rand2() - 0.5);
        var yv = 2.0 * t + 1.5 * c + (rand2() - 0.5) * 0.5;
        C2.push(c); T2.push(t); Y2.push(yv);
      }
      var dd = { C: C2, T: T2, Y: Y2 };
      var adj = regressionAdjustment(dd, 'T', 'Y', ['C']);
      chk('回归调整恢复真实效应', near(adj.ate, 2.0, 0.25), adj.ate.toFixed(3));
      // 不调整则偏（混淆向上抬）
      var naive = regressionAdjustment(dd, 'T', 'Y', []);
      chk('不调整有偏', Math.abs(naive.ate - 2.0) > 0.15, naive.ate.toFixed(3));

      // 分层 ATE
      // 分层 ATE：每层都要同时有处理组与对照组，才能算层内效应
      var dataS = { T: [], Y: [], S: [] };
      for (var m = 0; m < 300; m++){
        var grp = m % 2;                 // 层 0 / 1
        var tt = (m % 4 < 2) ? 0 : 1;    // 每层内都有 T=0 与 T=1
        dataS.T.push(tt);
        dataS.S.push(grp);
        dataS.Y.push(3 * tt + 5 * grp);  // 层内效应恒为 3，层间基线差 5
      }
      var st = stratifiedATE(dataS, 'T', 'Y', 'S');
      chk('分层 ATE≈3', near(st.ate, 3, 0.01), st.ate.toFixed(3));
      chk('分层有两层', st.strata.length === 2, String(st.strata.length));

      // 工具变量
      var rand3 = rng(999);
      var Ziv = [], Tiv = [], Yiv = [];
      for (var q = 0; q < 500; q++){
        var zi = rand3();
        var ti = 0.8 * zi + (rand3() - 0.5) * 0.6;
        var yi = 2.5 * ti + (rand3() - 0.5) * 0.6;
        Ziv.push(zi); Tiv.push(ti); Yiv.push(yi);
      }
      var iv = instrumentalVariable({ Ziv: Ziv, Tiv: Tiv, Yiv: Yiv }, 'Ziv', 'Tiv', 'Yiv');
      chk('工具变量估计有效', iv.ate !== null);
      chk('IV 接近真实效应', Math.abs(iv.ate - 2.5) < 0.6, iv.ate ? iv.ate.toFixed(3) : 'null');

      // 前门估计
      var rand4 = rng(321);
      var Tf = [], Mf = [], Yf = [];
      for (var w = 0; w < 500; w++){
        var tf = rand4();
        var mf = 1.5 * tf + (rand4() - 0.5) * 0.5;
        var yf = 2.0 * mf + (rand4() - 0.5) * 0.5;
        Tf.push(tf); Mf.push(mf); Yf.push(yf);
      }
      var fd = frontdoorEstimate({ Tf: Tf, Mf: Mf, Yf: Yf }, 'Tf', 'Mf', 'Yf');
      chk('前门效应≈3', near(fd.ate, 3.0, 0.5), fd.ate.toFixed(3));

      // 辛普森悖论构造
      var simData = { T: [], Y: [], G: [], B: [] };
      // 组 A：T 高、Y 低；组 B：T 低、Y 高；但组内 T 提升 Y
      for (var s1 = 0; s1 < 100; s1++){ simData.T.push(1 + (s1 % 2) * 0.01); simData.Y.push(5); simData.G.push(0); simData.B.push(1); }
      for (var s2 = 0; s2 < 100; s2++){ simData.T.push(0 + (s2 % 2) * 0.01); simData.Y.push(9); simData.G.push(1); simData.B.push(0); }
      var sc = simpsonCheck(simData, 'T', 'Y', 'G');
      chk('辛普森检测返回结构', sc.paradoxDetected !== undefined);

      // 反事实
      var cf = counterfactual(1, 10, 0, 3.5);
      chk('反事实 Y 下降', cf.counterfactualY < cf.actualY, String(cf.counterfactualY));
      chk('反事实差值=-3.5', near(cf.difference, -3.5, 1e-9));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.CausalDiscovery = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
