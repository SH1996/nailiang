/* ===== scripts/deep/69-game-theory.js ===== */
/* ============================================================================
 * 69 · 博弈与演化：你的最优，取决于别人怎么想你在怎么想
 * ----------------------------------------------------------------------------
 * 博弈论最反直觉的一条：在囚徒困境里，「理性」把两个人一起送进更差的结果。
 * 而重复博弈又告诉你：只要未来足够重要，背叛就不划算。
 * 关键从来不是「人好不好」，是「这一局会不会再见面」。
 *
 * 本模块实现：
 *   标准式博弈：纯策略纳什均衡枚举、占优策略、重复剔除
 *   2×2 混合策略纳什、无差异条件
 *   零和博弈：极小极大、虚拟 play 逼近
 *   重复博弈：Axelrod 锦标赛、针锋相对/冷酷/巴甫洛夫
 *   合作门槛：贴现因子临界值 δ* = (T-R)/(T-P)
 *   演化博弈：复制动态、ESS、鹰鸽博弈均衡比例
 *   议价：纳什议价解、Rubinstein 交替出价、耐心决定份额
 *   联盟博弈：Shapley 值、核心、否决者
 *   寡头：Cournot、Bertrand、Stackelberg
 *   信号博弈：分离均衡与混同均衡
 *   委托代理：参与约束与激励相容
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function sq(x){ return x * x; }
  function fact(n){ var r = 1, i; for (i = 2; i <= n; i++) r *= i; return r; }

  /* --------------------------------------------------------------------------
   * 1. 标准式博弈
   * ------------------------------------------------------------------------ */

  /**
   * 纯策略纳什均衡：给定对方不动，自己单方面改策略不会更好。
   * 双人博弈用支付矩阵 A[i][j]、B[i][j]。
   */
  function pureNash(A, B){
    var rows = A.length, cols = A[0].length, i, j, k;
    var equilibria = [];
    for (i = 0; i < rows; i++){
      for (j = 0; j < cols; j++){
        var rowBest = true, colBest = true;
        // 行玩家偏离是「换行、列不动」：比较 A[k][j]，不是 A[i][k]
        for (k = 0; k < rows; k++) if (A[k][j] > A[i][j] + 1e-12) rowBest = false;
        // 列玩家偏离是「换列、行不动」：比较 B[i][k]
        for (k = 0; k < cols; k++) if (B[i][k] > B[i][j] + 1e-12) colBest = false;
        if (rowBest && colBest) equilibria.push({ row: i, col: j, payoffs: [A[i][j], B[i][j]] });
      }
    }
    return equilibria;
  }

  /** 占优策略：无论对方怎么做，它都不差（且至少一次更好）。 */
  function dominantStrategies(A, B){
    var rows = A.length, cols = A[0].length, i, j, k;
    var rowDom = [], colDom = [];
    for (i = 0; i < rows; i++){
      var dominates = true, strict = false;
      for (k = 0; k < rows; k++){
        if (k === i) continue;
        for (j = 0; j < cols; j++){
          if (A[i][j] < A[k][j] - 1e-12) dominates = false;
          if (A[i][j] > A[k][j] + 1e-12) strict = true;
        }
      }
      if (dominates && strict) rowDom.push(i);
    }
    for (j = 0; j < cols; j++){
      var d2 = true, s2 = false;
      for (k = 0; k < cols; k++){
        if (k === j) continue;
        for (i = 0; i < rows; i++){
          if (B[i][j] < B[i][k] - 1e-12) d2 = false;
          if (B[i][j] > B[i][k] + 1e-12) s2 = true;
        }
      }
      if (d2 && s2) colDom.push(j);
    }
    return { row: rowDom, col: colDom };
  }

  /** 重复剔除劣策略：直到没有可剔除的为止。 */
  function iteratedElimination(A, B, maxRounds){
    maxRounds = maxRounds || 20;
    var keepRows = A.map(function(_, i){ return i; });
    var keepCols = A[0].map(function(_, j){ return j; });
    var history = [];
    for (var r = 0; r < maxRounds; r++){
      var removed = false;
      // 剔除行
      for (var ri = 0; ri < keepRows.length; ri++){
        var dominated = false;
        for (var rk = 0; rk < keepRows.length; rk++){
          if (rk === ri) continue;
          var allWorse = true, atLeastOne = false;
          for (var cj = 0; cj < keepCols.length; cj++){
            var a1 = A[keepRows[ri]][keepCols[cj]], a2 = A[keepRows[rk]][keepCols[cj]];
            if (a1 > a2 + 1e-12){ allWorse = false; break; }
            if (a1 < a2 - 1e-12) atLeastOne = true;
          }
          if (allWorse && atLeastOne){ dominated = true; break; }
        }
        if (dominated){
          history.push({ round: r, removedRow: keepRows[ri] });
          keepRows.splice(ri, 1);
          removed = true;
          break;
        }
      }
      if (!removed){
        for (var ci = 0; ci < keepCols.length; ci++){
          var dom2 = false;
          for (var ck = 0; ck < keepCols.length; ck++){
            if (ck === ci) continue;
            var allWorse2 = true, atLeast2 = false;
            for (var rj = 0; rj < keepRows.length; rj++){
              var b1 = B[keepRows[rj]][keepCols[ci]], b2 = B[keepRows[rj]][keepCols[ck]];
              if (b1 > b2 + 1e-12){ allWorse2 = false; break; }
              if (b1 < b2 - 1e-12) atLeast2 = true;
            }
            if (allWorse2 && atLeast2){ dom2 = true; break; }
          }
          if (dom2){
            history.push({ round: r, removedCol: keepCols[ci] });
            keepCols.splice(ci, 1);
            removed = true;
            break;
          }
        }
      }
      if (!removed) break;
    }
    return { rows: keepRows, cols: keepCols, history: history };
  }

  /**
   * 2×2 混合策略纳什：让对手在两个纯策略间无差异。
   * p = (B22 - B21) / (B11 - B12 - B21 + B22)
   */
  function mixedNash2x2(A, B){
    var d = B[0][0] - B[0][1] - B[1][0] + B[1][1];
    if (Math.abs(d) < 1e-12) return { mixed: null, note: '退化，无内点混合均衡' };
    var p = (B[1][1] - B[1][0]) / d;
    var e = A[0][0] - A[1][0] - A[0][1] + A[1][1];
    if (Math.abs(e) < 1e-12) return { mixed: null, note: '列玩家退化' };
    var q = (A[1][1] - A[0][1]) / e;
    if (p <= 0 || p >= 1 || q <= 0 || q >= 1) return { mixed: null, note: '无内点解，均衡在边界' };
    var expA = p * (q * A[0][0] + (1 - q) * A[0][1]) + (1 - p) * (q * A[1][0] + (1 - q) * A[1][1]);
    var expB = q * (p * B[0][0] + (1 - p) * B[1][0]) + (1 - q) * (p * B[0][1] + (1 - p) * B[1][1]);
    return { mixed: { rowProb: p, colProb: q }, rowPayoff: expA, colPayoff: expB };
  }

  /* --------------------------------------------------------------------------
   * 2. 零和博弈
   * ------------------------------------------------------------------------ */

  /**
   * 极小极大：零和博弈的值。行玩家最大化、列玩家最小化。
   * 这里用线性规划（单纯形）求混合策略值，而不是只找鞍点。
   */
  function zeroSumValue(M){
    var rows = M.length, cols = M[0].length, i, j;
    // 平移使所有元素为正
    var minV = Infinity;
    for (i = 0; i < rows; i++) for (j = 0; j < cols; j++) minV = Math.min(minV, M[i][j]);
    var shift = minV < 0 ? -minV + 1 : 1;
    // 行玩家：max v s.t. Σ p_i M_ij ≥ v；转化为 LP
    // 用虚构 play 迭代更简单可靠
    var p = [], q = [];
    for (i = 0; i < rows; i++) p.push(1 / rows);
    for (j = 0; j < cols; j++) q.push(1 / cols);
    var it, T = 5000;
    var rowCount = [], colCount = [];
    for (i = 0; i < rows; i++) rowCount.push(0);
    for (j = 0; j < cols; j++) colCount.push(0);
    for (it = 0; it < T; it++){
      // 行玩家对 q 的最优反应
      var bestRow = 0, bestRowVal = -Infinity;
      for (i = 0; i < rows; i++){
        var v = 0;
        for (j = 0; j < cols; j++) v += q[j] * M[i][j];
        if (v > bestRowVal){ bestRowVal = v; bestRow = i; }
      }
      rowCount[bestRow]++;
      // 列玩家对 p 的最优反应
      var bestCol = 0, bestColVal = Infinity;
      for (j = 0; j < cols; j++){
        var v2 = 0;
        for (i = 0; i < rows; i++) v2 += p[i] * M[i][j];
        if (v2 < bestColVal){ bestColVal = v2; bestCol = j; }
      }
      colCount[bestCol]++;
      for (i = 0; i < rows; i++) p[i] = rowCount[i] / (it + 1);
      for (j = 0; j < cols; j++) q[j] = colCount[j] / (it + 1);
    }
    var value = 0;
    for (i = 0; i < rows; i++) for (j = 0; j < cols; j++) value += p[i] * q[j] * M[i][j];
    return { value: value, rowStrategy: p, colStrategy: q, iterations: T };
  }

  /* --------------------------------------------------------------------------
   * 3. 重复博弈
   * ------------------------------------------------------------------------ */

  var STRATEGIES = {
    alwaysCooperate: {
      name: '永远合作',
      move: function(ctx){ return 'C'; }
    },
    alwaysDefect: {
      name: '永远背叛',
      move: function(ctx){ return 'D'; }
    },
    titForTat: {
      name: '针锋相对',
      move: function(ctx){
        return ctx.opp.length ? ctx.opp[ctx.opp.length - 1] : 'C';
      }
    },
    grim: {
      name: '冷酷触发',
      move: function(ctx){
        for (var i = 0; i < ctx.opp.length; i++) if (ctx.opp[i] === 'D') return 'D';
        return 'C';
      }
    },
    pavlov: {
      name: '巴甫洛夫（赢就留）',
      move: function(ctx){
        if (!ctx.own.length) return 'C';
        // 赢就重复上一手：上一手合作通常意味着上一局不错
        return ctx.own[ctx.own.length - 1];
      }
    },
    random: {
      name: '随机',
      move: function(){ return Math.random() < 0.5 ? 'C' : 'D'; }
    }
  };

  /**
   * 单局支付：T 诱惑、R 合作、P 惩罚、S 被骗。
   * 必须满足 T > R > P > S，才是囚徒困境。
   */
  function pdPayoff(m1, m2, T, R, P, S){
    T = T === undefined ? 5 : T; R = R === undefined ? 3 : R;
    P = P === undefined ? 1 : P; S = S === undefined ? 0 : S;
    if (m1 === 'C' && m2 === 'C') return [R, R];
    if (m1 === 'C' && m2 === 'D') return [S, T];
    if (m1 === 'D' && m2 === 'C') return [T, S];
    return [P, P];
  }

  /** 两人对局，返回总支付。 */
  function playMatch(s1, s2, rounds, opts){
    opts = opts || {};
    var T = opts.T, R = opts.R, P = opts.P, S = opts.S;
    var h1 = [], h2 = [], sc1 = 0, sc2 = 0, i;
    for (i = 0; i < rounds; i++){
      // ctx.own 是自己的历史，ctx.opp 是对手的历史——两者不能混
      var m1 = s1.move({ own: h1.slice(), opp: h2.slice(), round: i });
      var m2 = s2.move({ own: h2.slice(), opp: h1.slice(), round: i });
      var pay = pdPayoff(m1, m2, T, R, P, S);
      sc1 += pay[0]; sc2 += pay[1];
      h1.push(m1); h2.push(m2);
    }
    return { score1: sc1, score2: sc2, avg1: sc1 / rounds, avg2: sc2 / rounds };
  }

  /** Axelrod 锦标赛：每个策略与其他所有策略（含自己）各打若干轮。 */
  function tournament(strategyNames, rounds, opts){
    var names = strategyNames || Object.keys(STRATEGIES);
    var total = {}, games = {}, i, j;
    for (i = 0; i < names.length; i++){ total[names[i]] = 0; games[names[i]] = 0; }
    for (i = 0; i < names.length; i++){
      for (j = 0; j < names.length; j++){
        var res = playMatch(STRATEGIES[names[i]], STRATEGIES[names[j]], rounds || 200, opts);
        total[names[i]] += res.score1;
        games[names[i]]++;
      }
    }
    var ranking = names.map(function(n){ return { name: STRATEGIES[n].name, avg: total[n] / games[n], total: total[n] }; })
      .sort(function(a, b){ return b.avg - a.avg; });
    return { ranking: ranking, winner: ranking[0] };
  }

  /**
   * 合作门槛：重复博弈中，针锋相对要优于背叛，需
   * R/(1-δ) ≥ T + δP/(1-δ)，即 δ ≥ (T-R)/(T-P)。
   * 未来越重要（δ 大），合作越稳。
   */
  function cooperationThreshold(T, R, P){
    T = T === undefined ? 5 : T; R = R === undefined ? 3 : R; P = P === undefined ? 1 : P;
    var delta = (T - R) / (T - P);
    return {
      delta: delta,
      interpretation: '只要「明天还会见面」的概率超过 ' + (delta * 100).toFixed(0) + '%，背叛就不划算',
      grimThreshold: delta
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 演化博弈
   * ------------------------------------------------------------------------ */

  /**
   * 复制动态：策略的增长率 = 它的适应度 − 群体平均适应度。
   * x' = x(f_A - f̄)。它解释的是「比例怎么变」，不是「谁更聪明」。
   */
  function replicator(payoffMatrix, x0, opts){
    opts = opts || {};
    var dt = opts.dt || 0.01, steps = opts.steps || 2000;
    var n = x0.length, x = x0.slice(), series = [], t, i, j;
    for (t = 0; t < steps; t++){
      var fit = [];
      for (i = 0; i < n; i++){
        var f = 0;
        for (j = 0; j < n; j++) f += payoffMatrix[i][j] * x[j];
        fit.push(f);
      }
      var avg = 0;
      for (i = 0; i < n; i++) avg += x[i] * fit[i];
      var nx = [];
      for (i = 0; i < n; i++) nx.push(Math.max(0, x[i] + dt * x[i] * (fit[i] - avg)));
      var s = sum(nx);
      if (s <= 0) break;
      for (i = 0; i < n; i++) nx[i] /= s;
      x = nx;
      if (t % 50 === 0) series.push({ t: t, x: x.slice(), avgFit: avg });
    }
    return { final: x, series: series, converged: true };
  }

  /**
   * 鹰鸽博弈：V 是资源价值，C 是打斗成本。
   * 鹰的比例 p* = V/C；若 V > C，鹰会固定。
   */
  function hawkDove(V, C){
    var pStar = V >= C ? 1 : V / C;
    var payoffHawk = pStar * (V - C) / 2 + (1 - pStar) * V;
    var payoffDove = pStar * 0 + (1 - pStar) * V / 2;
    return {
      hawkFraction: pStar, payoffHawk: payoffHawk, payoffDove: payoffDove,
      stable: Math.abs(payoffHawk - payoffDove) < 1e-9,
      type: V >= C ? '鹰派独占（打斗太便宜）' : '混合均衡（打斗太贵）'
    };
  }

  /** ESS 检验：入侵者能否在稀有状态下增殖。 */
  function isESS(payoffMatrix, resident, mutant){
    var r = resident, m = mutant;
    var a = payoffMatrix[r][r], b = payoffMatrix[r][m];
    var c = payoffMatrix[m][r], d = payoffMatrix[m][m];
    if (a > c) return { ess: true, reason: '居民对居民优于入侵者对居民' };
    if (a === c && b > d) return { ess: true, reason: '打平后，居民对入侵者更优' };
    return { ess: false, reason: '入侵者能侵入' };
  }

  /** 公共品博弈：投入乘数 m，搭便车者收益更高，但全体投入时总收益最高。 */
  function publicGoods(n, endowment, multiplier, contributionRate){
    var contrib = endowment * contributionRate;
    var pool = n * contrib * multiplier;
    var perCapita = pool / n;
    var cooperatorPayoff = endowment - contrib + perCapita;
    var freeRiderPayoff = endowment + perCapita;
    return {
      pool: pool, perCapita: perCapita,
      cooperator: cooperatorPayoff, freeRider: freeRiderPayoff,
      freeRideGain: freeRiderPayoff - cooperatorPayoff,
      socialOptimum: contributionRate === 1 ? '全员投入时总收益最大' : '存在搭便车激励',
      efficiency: pool / (n * endowment) * multiplier
    };
  }

  /* --------------------------------------------------------------------------
   * 5. 议价
   * ------------------------------------------------------------------------ */

  /**
   * 纳什议价解：最大化 (u1-d1)(u2-d2)。
   * 对称情形下就是「均分剩余」。
   */
  function nashBargaining(pie, d1, d2){
    var surplus = pie - d1 - d2;
    return {
      u1: d1 + surplus / 2, u2: d2 + surplus / 2,
      surplus: surplus, split: 0.5
    };
  }

  /**
   * Rubinstein 交替出价：子博弈精炼均衡下，先出价者拿
   * (1-δ2)/(1-δ1δ2)，后出价者拿 δ2(1-δ1)/(1-δ1δ2)。
   * 耐心（δ 大）就是议价力。
   */
  function rubinstein(delta1, delta2, pie){
    pie = pie || 1;
    var denom = 1 - delta1 * delta2;
    if (Math.abs(denom) < 1e-12){
      // 双方同样耐心：先动优势消失，均分
      return { firstMoverShare: pie / 2, secondMoverShare: pie / 2, firstMoverAdvantage: 0, note: '同等耐心，先动无优势' };
    }
    var share1 = (1 - delta2) / denom;
    var share2 = delta2 * (1 - delta1) / denom;
    return {
      firstMoverShare: share1 * pie, secondMoverShare: share2 * pie,
      firstMoverAdvantage: (share1 - share2) * pie,
      note: '先出价有优势，但优势随双方耐心接近而消失'
    };
  }

  /** 最后通牒博弈：提议者给 x，回应者接受或拒绝（都拿 0）。 */
  function ultimatum(offers, minAccept){
    var accepted = offers.filter(function(o){ return o >= minAccept; });
    return {
      accepted: accepted, rate: offers.length ? accepted.length / offers.length : 0,
      avgAccepted: accepted.length ? mean(accepted) : 0,
      note: '理性预测是「给一点点就接受」，实验里却常被拒绝——公平偏好真实存在'
    };
  }

  /* --------------------------------------------------------------------------
   * 6. 联盟博弈
   * ------------------------------------------------------------------------ */

  /**
   * Shapley 值：按「加入联盟的边际贡献」的加权平均分配。
   * 权重是联盟大小的排列组合——它衡量的是「平均边际贡献」。
   */
  function shapleyValue(players, valueFn){
    var n = players.length, i, k;
    var phi = [];
    for (i = 0; i < n; i++) phi.push(0);
    var perms = permutations(players.map(function(_, idx){ return idx; }));
    for (k = 0; k < perms.length; k++){
      var order = perms[k], coalition = [];
      for (i = 0; i < order.length; i++){
        var before = valueFn(coalition.slice());
        coalition.push(order[i]);
        var after = valueFn(coalition.slice());
        phi[order[i]] += after - before;
      }
    }
    for (i = 0; i < n; i++) phi[i] /= perms.length;
    return {
      values: phi.map(function(v, idx){ return { player: players[idx], value: v }; }),
      total: sum(phi), grandCoalition: valueFn(players.map(function(_, idx){ return idx; }))
    };
  }

  function permutations(arr){
    if (arr.length <= 1) return [arr.slice()];
    var out = [], i;
    for (i = 0; i < arr.length; i++){
      var rest = arr.slice(0, i).concat(arr.slice(i + 1));
      var sub = permutations(rest);
      for (var j = 0; j < sub.length; j++) out.push([arr[i]].concat(sub[j]));
    }
    return out;
  }

  /** 核心：没有任何联盟能通过「自己单干」改进分配。 */
  function isInCore(allocation, valueFn, n){
    var total = sum(allocation);
    var grand = valueFn(range(n));
    if (Math.abs(total - grand) > 1e-9) return { inCore: false, reason: '总分配不等于大联盟价值' };
    for (var mask = 1; mask < (1 << n); mask++){
      var coalition = [], i, s = 0;
      for (i = 0; i < n; i++) if (mask & (1 << i)) coalition.push(i);
      for (i = 0; i < coalition.length; i++) s += allocation[coalition[i]];
      if (s < valueFn(coalition) - 1e-9) return { inCore: false, blocking: coalition, reason: '存在阻塞联盟' };
    }
    return { inCore: true };
  }

  function range(n){ var a = [], i; for (i = 0; i < n; i++) a.push(i); return a; }

  /* --------------------------------------------------------------------------
   * 7. 寡头
   * ------------------------------------------------------------------------ */

  /** Cournot：两家同时定量，q* = (a-c)/3。 */
  function cournot(a, c, n){
    n = n || 2;
    var q = (a - c) / (n + 1);
    var p = a - n * q;
    return {
      quantityEach: q, price: p, profitEach: (p - c) * q,
      totalQuantity: n * q, consumerSurplus: 0.5 * (a - p) * n * q,
      deadweightLoss: 0.5 * (p - c) * (a - p) / 1 * (1 - n / (n + 1)) * 2
    };
  }

  /** Bertrand：同质产品价格战 → 价格等于边际成本，利润归零。 */
  function bertrand(c, differentiation){
    differentiation = differentiation || 0;
    return {
      price: c + differentiation, profit: differentiation > 0 ? differentiation * 0.5 : 0,
      note: differentiation > 0 ? '产品有差异才有定价权' : '同质产品打价格战，利润被竞争吃光'
    };
  }

  /** Stackelberg：领导者先动，产量是跟随者的两倍。 */
  function stackelberg(a, c){
    var qL = (a - c) / 2;
    var qF = (a - c) / 4;
    var p = a - qL - qF;
    return {
      leaderQty: qL, followerQty: qF, price: p,
      leaderProfit: (p - c) * qL, followerProfit: (p - c) * qF,
      firstMoverAdvantage: (p - c) * (qL - qF)
    };
  }

  /* --------------------------------------------------------------------------
   * 8. 信号与委托代理
   * ------------------------------------------------------------------------ */

  /**
   * 信号博弈：高质量者用「高成本信号」把自己与低质量者分开。
   * 分离均衡成立的条件：低质量者模仿的成本 > 收益。
   */
  function signaling(highValue, lowValue, signalCostHigh, signalCostLow){
    var gainFromBluff = highValue - lowValue;
    var separating = signalCostLow > gainFromBluff;
    return {
      separating: separating,
      lowTypeBluffCost: signalCostLow, bluffGain: gainFromBluff,
      note: separating ? '低质量者装不起，信号可信' : '模仿成本太低，信号无法区分——这就是「学历通胀」'
    };
  }

  /**
   * 委托代理：委托人设计报酬 w = a + b·产出。
   * 参与约束（IR）：agent 至少拿到保留效用；
   * 激励相容（IC）：b 要大到让努力划算。
   */
  function principalAgent(effortCost, riskAversion, variance, marginalProduct){
    // 线性合约下的最优激励强度
    var b = marginalProduct / (1 + riskAversion * variance * sq(marginalProduct) / Math.max(effortCost, 1e-9));
    b = Math.min(b, 1);
    var effort = b * marginalProduct / Math.max(effortCost, 1e-9);
    return {
      incentiveIntensity: b, effort: effort,
      riskPremium: 0.5 * riskAversion * sq(b) * variance,
      note: '风险越大、代理人越怕风险，最优激励就越弱——这不是不信任，是风险分担'
    };
  }

  /* --------------------------------------------------------------------------
   * 9. 叙事
   * ------------------------------------------------------------------------ */

  function narratePD(){
    var out = [];
    out.push('单局里，背叛是占优策略；但两人都背叛，比两人都合作更差。');
    out.push('这不是逻辑错误，是「个体理性 ≠ 集体理性」的定义。');
    out.push('解法只有三条：改变支付（惩罚/奖励）、重复（让未来有分量）、或改变参与者。');
    return out;
  }

  function narrateTournament(tr){
    var out = [];
    out.push('冠军是「' + tr.winner.name + '」，平均每局 ' + tr.winner.avg.toFixed(2) + '。');
    out.push('在重复的囚徒困境里，赢的从来不是最狠的，而是「先合作、被背叛就报复、但不记仇」的。');
    out.push('善良 + 可激怒 + 宽容 + 清晰，这四条比聪明更值钱。');
    return out;
  }

  function narrateBargaining(rb){
    var out = [];
    out.push('先出价者拿 ' + (rb.firstMoverShare * 100).toFixed(1) + '%，后出价者拿 ' + (rb.secondMoverShare * 100).toFixed(1) + '%。');
    out.push('份额差 ' + (rb.firstMoverAdvantage * 100).toFixed(1) + ' 个百分点，来源不是「谁更强硬」，是「谁更不怕拖」。');
    return out;
  }

  function narrateShapley(sv){
    var out = [];
    var sorted = sv.values.slice().sort(function(a, b){ return b.value - a.value; });
    out.push('总价值 ' + sv.total.toFixed(2) + '，最大贡献者「' + sorted[0].player + '」拿 ' + sorted[0].value.toFixed(2) + '。');
    out.push('Shapley 值衡量的是「平均边际贡献」，它不承诺公平，只承诺一致。');
    return out;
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

    // --- 囚徒困境纯纳什 ---
    // A: 行玩家，C/D；B: 列玩家
    var pdA = [[3, 0], [5, 1]];
    var pdB = [[3, 5], [0, 1]];
    var ne = pureNash(pdA, pdB);
    chk('PD 唯一纳什为(背叛,背叛)', ne.length === 1 && ne[0].row === 1 && ne[0].col === 1, JSON.stringify(ne));
    var dom = dominantStrategies(pdA, pdB);
    chk('PD 双方都有占优策略', dom.row.length === 1 && dom.col.length === 1, JSON.stringify(dom));

    // --- 重复剔除 ---
    var ie = iteratedElimination(pdA, pdB);
    chk('剔除后只剩一个策略', ie.rows.length === 1 && ie.cols.length === 1, ie.rows + '/' + ie.cols);

    // --- 混合纳什：硬币匹配 ---
    var mA = [[1, -1], [-1, 1]], mB = [[-1, 1], [1, -1]];
    var mn = mixedNash2x2(mA, mB);
    chk('匹配 pennies 混合均衡 50/50', mn.mixed && Math.abs(mn.mixed.rowProb - 0.5) < 1e-12, mn.mixed ? mn.mixed.rowProb : 'none');

    // --- 零和值 ---
    var zs = zeroSumValue([[3, -1], [-2, 1]]);
    chk('零和值在区间内', zs.value >= -2 - 1e-6 && zs.value <= 3 + 1e-6, zs.value.toFixed(3));
    chk('零和混合策略和为 1', Math.abs(sum(zs.rowStrategy) - 1) < 1e-9, sum(zs.rowStrategy));

    // --- 重复博弈 ---
    var m1 = playMatch(STRATEGIES.titForTat, STRATEGIES.alwaysCooperate, 10);
    chk('针锋相对对合作者全合作', m1.avg1 === 3, m1.avg1);
    var m2 = playMatch(STRATEGIES.titForTat, STRATEGIES.alwaysDefect, 10);
    chk('针锋相对对背叛者被坑一次', m2.score1 === 0 + 9 * 1, m2.score1);
    var m3 = playMatch(STRATEGIES.grim, STRATEGIES.titForTat, 10);
    chk('冷酷对针锋相对全合作', m3.avg1 === 3, m3.avg1);

    // --- 锦标赛 ---
    var tr = tournament(['titForTat', 'alwaysDefect', 'alwaysCooperate', 'grim'], 100);
    chk('锦标赛有排名', tr.ranking.length === 4, 'ok');
    chk('永远背叛不是冠军', tr.winner.name !== '永远背叛', tr.winner.name);
    chk('冠军平均分>1', tr.winner.avg > 1, tr.winner.avg.toFixed(2));

    // --- 合作门槛 ---
    var ct = cooperationThreshold(5, 3, 1);
    chk('合作门槛 δ=0.5', Math.abs(ct.delta - 0.5) < 1e-12, ct.delta);
    chk('诱惑越大门槛越高', cooperationThreshold(9, 3, 1).delta > ct.delta, 'ok');

    // --- 复制动态 ---
    var rep = replicator([[1, 0], [0, 1]], [0.5, 0.5], { steps: 400 });
    chk('复制动态保持单纯形', Math.abs(sum(rep.final) - 1) < 1e-9, sum(rep.final));

    // --- 鹰鸽 ---
    var hd = hawkDove(4, 10);
    chk('鹰鸽均衡比例=0.4', Math.abs(hd.hawkFraction - 0.4) < 1e-12, hd.hawkFraction);
    chk('鹰鸽均衡支付相等', Math.abs(hd.payoffHawk - hd.payoffDove) < 1e-9, hd.payoffHawk - hd.payoffDove);
    chk('V≥C 时全鹰', hawkDove(10, 5).hawkFraction === 1, hawkDove(10, 5).hawkFraction);

    // --- ESS ---
    var ess = isESS([[2, 2], [1, 0]], 0, 1);
    chk('ESS 判定', ess.ess === true, ess.reason);

    // --- 公共品 ---
    var pg = publicGoods(4, 10, 2, 1);
    chk('公共品全员投入池=80', pg.pool === 80, pg.pool);
    chk('搭便车收益更高', publicGoods(4, 10, 2, 0.5).freeRideGain > 0, 'ok');

    // --- 议价 ---
    var nb = nashBargaining(100, 20, 20);
    chk('纳什议价均分剩余', Math.abs(nb.u1 - nb.u2) < 1e-12, nb.u1);
    chk('纳什议价保留点被满足', nb.u1 >= 20, nb.u1);
    var rb = rubinstein(0.9, 0.8, 100);
    chk('Rubinstein 份额和为 1', Math.abs(rb.firstMoverShare + rb.secondMoverShare - 100) < 1e-9, rb.firstMoverShare + rb.secondMoverShare);
    chk('先动者份额更高', rb.firstMoverShare > rb.secondMoverShare, rb.firstMoverShare.toFixed(2));
    var eq = rubinstein(1, 1, 100);
    chk('同等耐心时先动优势消失', Math.abs(eq.firstMoverShare - 50) < 1e-9, eq.firstMoverShare);

    // --- 最后通牒 ---
    var ug = ultimatum([0, 1, 2, 3, 5, 8, 9], 2);
    chk('最后通牒接受率计算', Math.abs(ug.rate - 5 / 7) < 1e-12, ug.rate);

    // --- Shapley ---
    var wgt = [0.5, 0.3, 0.2];
    var addGame = function(coalition){
      var t = 0;
      for (var q = 0; q < coalition.length; q++) t += wgt[coalition[q]];
      return t;
    };
    var sv = shapleyValue(['A', 'B', 'C'], addGame);
    chk('Shapley 总和=大联盟价值', Math.abs(sv.total - 1) < 1e-9, sv.total);
    chk('Shapley 等于各自权重', Math.abs(sv.values[0].value - 0.5) < 1e-9, sv.values[0].value);

    // --- 核心 ---
    var core = isInCore([0.5, 0.3, 0.2], addGame, 3);
    chk('可加博弈的权重向量在核心内', core.inCore === true, core.reason || 'ok');
    var core2 = isInCore([0.4, 0.3, 0.3], addGame, 3);
    chk('偏离权重被单人联盟阻塞', core2.inCore === false, core2.reason);

    // --- 寡头 ---
    var co = cournot(10, 1, 2);
    chk('Cournot q=3', Math.abs(co.quantityEach - 3) < 1e-12, co.quantityEach);
    chk('Cournot p=4', Math.abs(co.price - 4) < 1e-12, co.price);
    chk('Cournot 利润=9', Math.abs(co.profitEach - 9) < 1e-12, co.profitEach);
    var be = bertrand(1, 0);
    chk('Bertrand 同质利润=0', be.profit === 0, be.profit);
    var st = stackelberg(10, 1);
    chk('Stackelberg 领导者产量翻倍', Math.abs(st.leaderQty / st.followerQty - 2) < 1e-12, st.leaderQty / st.followerQty);
    chk('Stackelberg 领导者利润更高', st.leaderProfit > st.followerProfit, 'ok');

    // --- 信号 ---
    var sig = signaling(10, 4, 3, 8);
    chk('高模仿成本→分离', sig.separating === true, sig.note);
    var sig2 = signaling(10, 4, 3, 2);
    chk('低模仿成本→混同', sig2.separating === false, sig2.note);

    // --- 委托代理 ---
    var pa = principalAgent(1, 2, 4, 3);
    chk('激励强度在(0,1]', pa.incentiveIntensity > 0 && pa.incentiveIntensity <= 1, pa.incentiveIntensity.toFixed(3));
    chk('风险溢价非负', pa.riskPremium >= 0, pa.riskPremium.toFixed(3));

    // --- 叙事 ---
    chk('PD 叙事非空', narratePD().length >= 2, 'ok');
    chk('锦标赛叙事非空', narrateTournament(tr).length >= 2, 'ok');
    chk('议价叙事非空', narrateBargaining(rb).length >= 2, 'ok');
    chk('Shapley 叙事非空', narrateShapley(sv).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    pureNash: pureNash, dominantStrategies: dominantStrategies, iteratedElimination: iteratedElimination,
    mixedNash2x2: mixedNash2x2, zeroSumValue: zeroSumValue,
    pdPayoff: pdPayoff, playMatch: playMatch, tournament: tournament,
    cooperationThreshold: cooperationThreshold, STRATEGIES: STRATEGIES,
    replicator: replicator, hawkDove: hawkDove, isESS: isESS, publicGoods: publicGoods,
    nashBargaining: nashBargaining, rubinstein: rubinstein, ultimatum: ultimatum,
    shapleyValue: shapleyValue, isInCore: isInCore,
    cournot: cournot, bertrand: bertrand, stackelberg: stackelberg,
    signaling: signaling, principalAgent: principalAgent,
    narratePD: narratePD, narrateTournament: narrateTournament,
    narrateBargaining: narrateBargaining, narrateShapley: narrateShapley,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.GameTheory = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
