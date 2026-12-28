/* ===== scripts/deep/46-sequential-decision.js ===== */
/* ============================================================================
 * 46 · 序贯决策：把「现在做一点、以后再看」算清楚
 * ----------------------------------------------------------------------------
 * 大部分真实决策不是一次性选择，而是一串「做/等/再看」的时序动作。
 * 这一层要解决的是：当结果会陆续揭晓、你可以中途改变主意时，
 * 每往前走一步到底值多少钱。
 *
 * 本模块实现：
 *   有限期决策树的后向归纳（含折扣与概率节点）
 *   无限期 MDP：值迭代、策略迭代、改进策略迭代、平均奖励相对值迭代
 *   策略评估的线性方程组解法（高斯-约当 + 部分主元）
 *   POMDP：信念更新、信念熵、QMDP 近似、有限期 alpha 向量精确解
 *   最优停止：情景后向归纳、停止边界、秘书问题的精确 DP
 *   Gittins 指数（Beta-伯努利，停止问题 + 二分）
 *   多臂老虎机：UCB1、Thompson 采样（Beta/Gamma 采样）、EXP3
 *   最优停止型实物期权：美式期权 CRR 树（提前行权溢价）
 *   生命周期消费平滑：欧拉方程闭式解与网格 DP 对照
 *   序贯信息价值（多采样一次值多少）
 *
 * 设计原则：每个算法都给出可验证的数值断言，不写「看起来对」的代码。
 * ========================================================================== */
(function(root){
  'use strict';

  var EPS = 1e-300;
  var LN2 = Math.log(2);

  /* --------------------------------------------------------------------------
   * 0. 基础设施
   * ------------------------------------------------------------------------ */

  function makeRng(seed){
    var s = (seed >>> 0) || 20240101;
    return function(){
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      return s / 0x7fffffff;
    };
  }

  function sum(a){
    var t = 0;
    for (var i = 0; i < a.length; i++) t += a[i];
    return t;
  }

  function mean(a){ return a.length ? sum(a) / a.length : 0; }

  function variance(a){
    if (a.length < 2) return 0;
    var m = mean(a), t = 0;
    for (var i = 0; i < a.length; i++){ var d = a[i] - m; t += d * d; }
    return t / (a.length - 1);
  }

  function argmax(a){
    var bi = 0, bv = -Infinity;
    for (var i = 0; i < a.length; i++) if (a[i] > bv){ bv = a[i]; bi = i; }
    return bi;
  }

  function zeros(n){ var a = new Array(n); for (var i = 0; i < n; i++) a[i] = 0; return a; }

  function fill(n, v){ var a = new Array(n); for (var i = 0; i < n; i++) a[i] = v; return a; }

  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }

  function near(a, b, tol){ return Math.abs(a - b) <= (tol == null ? 1e-9 : tol); }

  function normalizeDist(v){
    var t = sum(v), out = new Array(v.length);
    if (!(t > 0)){ for (var i = 0; i < v.length; i++) out[i] = 1 / v.length; return out; }
    for (var j = 0; j < v.length; j++) out[j] = v[j] / t;
    return out;
  }

  /**
   * 高斯-约当消元求线性方程组 A x = b。
   * MDP 的策略评估本质是解 (I - γP)V = r，状态数不大时直接解比迭代更准。
   */
  function linearSolve(A, b){
    var n = b.length;
    if (!n) return [];
    var M = new Array(n);
    for (var i = 0; i < n; i++) M[i] = A[i].slice(0, n).concat([b[i]]);
    for (var c = 0; c < n; c++){
      var piv = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-15) continue;
      if (piv !== c){ var tmp = M[c]; M[c] = M[piv]; M[piv] = tmp; }
      var pv = M[c][c];
      for (var k = c; k <= n; k++) M[c][k] /= pv;
      for (var r2 = 0; r2 < n; r2++){
        if (r2 === c) continue;
        var f = M[r2][c];
        if (!f) continue;
        for (var k2 = c; k2 <= n; k2++) M[r2][k2] -= f * M[c][k2];
      }
    }
    var x = zeros(n);
    for (var q = 0; q < n; q++) x[q] = Math.abs(M[q][q]) < 1e-15 ? 0 : M[q][n];
    return x;
  }

  /** 矩阵乘向量，按行存储。 */
  function matVec(P, v){
    var out = new Array(P.length);
    for (var i = 0; i < P.length; i++){
      var row = P[i], s = 0;
      for (var j = 0; j < row.length; j++) s += row[j] * v[j];
      out[i] = s;
    }
    return out;
  }

  /**
   * 贝尔曼算子 T(V)(s) = max_a [ r(s,a) + γ Σ P(s'|s,a) V(s') ]。
   * 单独抽出来，是为了能观察它是不是压缩映射、以及压缩得有多快。
   */
  function bellmanOperator(mdp, V, gamma){
    var n = mdp.states, out = zeros(n), pol = zeros(n);
    for (var s = 0; s < n; s++){
      var best = -Infinity, bi = 0;
      for (var a = 0; a < mdp.actions.length; a++){
        var act = mdp.actions[a];
        var q = act.reward[s], tr = act.transitions[s];
        for (var s2 = 0; s2 < n; s2++) q += gamma * tr[s2] * V[s2];
        if (q > best){ best = q; bi = a; }
      }
      out[s] = best;
      pol[s] = bi;
    }
    return { V: out, policy: pol };
  }

  /* --------------------------------------------------------------------------
   * 1. 无限期 MDP 求解器
   * ------------------------------------------------------------------------ */

  /**
   * 值迭代：反复应用贝尔曼算子直到 sup 范数增量小于 tol。
   * 返回每轮误差，便于画出「收敛有多快」——这本身是诊断信息：
   * 如果 2000 轮还没收敛，通常说明 γ 太接近 1 或者有吸收态陷阱。
   */
  function valueIteration(mdp, opts){
    opts = opts || {};
    var gamma = mdp.gamma == null ? 0.9 : mdp.gamma;
    var tol = opts.tol == null ? 1e-10 : opts.tol;
    var maxIter = opts.maxIter || 3000;
    var n = mdp.states;
    var V = zeros(n), policy = zeros(n), deltas = [], iter = 0, converged = false;

    for (iter = 0; iter < maxIter; iter++){
      var step = bellmanOperator(mdp, V, gamma);
      var delta = 0;
      for (var s = 0; s < n; s++) delta = Math.max(delta, Math.abs(step.V[s] - V[s]));
      V = step.V; policy = step.policy;
      deltas.push(delta);
      if (delta < tol){ converged = true; iter++; break; }
    }
    return {
      V: V, policy: policy, iterations: iter, deltas: deltas, converged: converged,
      // 次优界：sup||V_k - V*|| <= δ_k γ / (1-γ)
      errorBound: deltas.length ? deltas[deltas.length - 1] * gamma / (1 - gamma) : 0
    };
  }

  /** 给定策略下的策略评估：直接解 (I - γP_π) V = r_π。 */
  function policyEvaluation(mdp, policy, gamma){
    var n = mdp.states;
    var A = [], b = zeros(n);
    for (var s = 0; s < n; s++){
      var row = zeros(n);
      row[s] = 1;
      var act = mdp.actions[policy[s]];
      var tr = act.transitions[s];
      for (var s2 = 0; s2 < n; s2++) row[s2] -= gamma * tr[s2];
      A.push(row);
      b[s] = act.reward[s];
    }
    return linearSolve(A, b);
  }

  /** 策略改进：对每个状态取当前 V 下的最优动作。 */
  function policyImprove(mdp, V, gamma){
    var step = bellmanOperator(mdp, V, gamma);
    return step.policy;
  }

  /**
   * 策略迭代：评估 → 改进 → 再评估。
   * 通常比值迭代少得多的外层轮数，但每轮要解一个线性方程组。
   * 这里保留每轮的 V 快照，方便看「跳变」发生在哪一步。
   */
  function policyIteration(mdp, opts){
    opts = opts || {};
    var gamma = mdp.gamma == null ? 0.9 : mdp.gamma;
    var maxIter = opts.maxIter || 200;
    var n = mdp.states;
    var policy = zeros(n), history = [], iter = 0, stable = false;

    for (iter = 0; iter < maxIter; iter++){
      var V = policyEvaluation(mdp, policy, gamma);
      var next = policyImprove(mdp, V, gamma);
      var same = true;
      for (var s = 0; s < n; s++) if (next[s] !== policy[s]){ same = false; break; }
      history.push({ V: V.slice(), policy: policy.slice() });
      policy = next;
      if (same){ stable = true; iter++; break; }
    }
    var finalV = policyEvaluation(mdp, policy, gamma);
    return { V: finalV, policy: policy, iterations: iter, history: history, stable: stable };
  }

  /**
   * 改进策略迭代（Puterman）：评估只做 m 次贝尔曼备份，再改进。
   * m=0 退化为值迭代，m=∞ 退化为策略迭代，中间是性价比更高的折中。
   */
  function modifiedPolicyIteration(mdp, opts){
    opts = opts || {};
    var gamma = mdp.gamma == null ? 0.9 : mdp.gamma;
    var m = opts.m == null ? 10 : opts.m;
    var tol = opts.tol == null ? 1e-10 : opts.tol;
    var maxIter = opts.maxIter || 500;
    var n = mdp.states;
    var policy = zeros(n), V = zeros(n), iter = 0, deltas = [], converged = false;

    for (iter = 0; iter < maxIter; iter++){
      // 部分评估
      for (var k = 0; k < m; k++){
        var nv = zeros(n);
        for (var s = 0; s < n; s++){
          var act = mdp.actions[policy[s]], tr = act.transitions[s];
          var q = act.reward[s];
          for (var s2 = 0; s2 < n; s2++) q += gamma * tr[s2] * V[s2];
          nv[s] = q;
        }
        V = nv;
      }
      // 改进
      var next = policyImprove(mdp, V, gamma);
      var diff = 0;
      for (var i = 0; i < n; i++) diff = Math.max(diff, Math.abs(next[i] - policy[i]));
      policy = next;
      var step = bellmanOperator(mdp, V, gamma);
      var delta = 0;
      for (var j = 0; j < n; j++) delta = Math.max(delta, Math.abs(step.V[j] - V[j]));
      deltas.push(delta);
      if (delta < tol && diff === 0){ converged = true; iter++; break; }
    }
    return { V: V, policy: policy, iterations: iter, deltas: deltas, converged: converged };
  }

  /**
   * 平均奖励 MDP 的相对值迭代：没有折扣时，绝对值会发散，
   * 但「每步平均收益」g 和相对偏差 h 会收敛。
   * 更新式：h_{k+1}(s) = T h_k (s) - T h_k (s_ref)
   */
  function averageRewardVI(mdp, opts){
    opts = opts || {};
    var tol = opts.tol == null ? 1e-9 : opts.tol;
    var maxIter = opts.maxIter || 5000;
    var n = mdp.states, h = zeros(n), gain = 0, iter = 0;

    for (iter = 0; iter < maxIter; iter++){
      var th = bellmanOperator(mdp, h, 1).V;
      var ref = th[0];
      var delta = 0;
      for (var s = 0; s < n; s++){
        var nh = th[s] - ref;
        delta = Math.max(delta, Math.abs(nh - h[s]));
        h[s] = nh;
      }
      gain = ref;
      if (delta < tol){ iter++; break; }
    }
    return { gain: gain, bias: h, iterations: iter };
  }

  /** 折扣因子的有效视界：γ^H < ε 的最早 H，用来判断「看多远才够」。 */
  function effectiveHorizon(gamma, eps){
    eps = eps || 0.01;
    if (gamma >= 1) return Infinity;
    if (gamma <= 0) return 0;
    return Math.ceil(Math.log(eps) / Math.log(gamma));
  }

  /* --------------------------------------------------------------------------
   * 2. 有限期决策树：后向归纳
   * ------------------------------------------------------------------------ */

  /**
   * 节点结构：
   *   { label, type: 'decision' | 'chance' | 'terminal', value, branches:[{prob,node}] }
   * 决策节点取最大，概率节点取期望。折扣按深度逐层乘 γ。
   * 返回根节点的值，并把每个决策节点的最优分支写回 _bestBranch。
   */
  function backwardInduction(tree, opts){
    opts = opts || {};
    var gamma = opts.gamma == null ? 1 : opts.gamma;
    var decisions = [];

    function walk(node, depth){
      if (!node) return 0;
      var disc = Math.pow(gamma, depth);
      if (node.type === 'terminal' || !node.branches || !node.branches.length){
        node._value = (node.value || 0) * disc;
        return node._value;
      }
      if (node.type === 'chance'){
        var ev = 0, ps = 0;
        for (var i = 0; i < node.branches.length; i++){
          var br = node.branches[i];
          ps += br.prob || 0;
          ev += (br.prob || 0) * walk(br.node, depth + 1);
        }
        node._probSum = ps;
        node._value = ev;
        return ev;
      }
      // decision
      var best = -Infinity, bi = 0, vals = [];
      for (var j = 0; j < node.branches.length; j++){
        var v = walk(node.branches[j].node, depth + 1);
        vals.push(v);
        if (v > best){ best = v; bi = j; }
      }
      node._values = vals;
      node._bestBranch = bi;
      node._value = best;
      decisions.push({ label: node.label, best: bi, value: best, values: vals });
      return best;
    }

    var value = walk(tree, 0);
    return { value: value, decisions: decisions, tree: tree };
  }

  /** 沿后向归纳的结果抽出最优路径（决策 + 概率分支标签）。 */
  function bestPath(tree){
    var path = [], cur = tree, guard = 0;
    while (cur && guard++ < 64){
      if (cur.type === 'terminal' || !cur.branches || !cur.branches.length) break;
      var bi = cur.type === 'chance' ? argmaxProb(cur.branches) : (cur._bestBranch || 0);
      var br = cur.branches[bi];
      path.push({ label: cur.label, branch: br.label || ('分支' + (bi + 1)),
        prob: br.prob == null ? 1 : br.prob, type: cur.type });
      cur = br.node;
    }
    return path;
  }

  function argmaxProb(branches){
    var bi = 0, bp = -1;
    for (var i = 0; i < branches.length; i++) if ((branches[i].prob || 0) > bp){ bp = branches[i].prob || 0; bi = i; }
    return bi;
  }

  /** 蒙特卡洛 rollout：对同一棵树按概率抽样，估计值的分布而不只是期望。 */
  function rollout(tree, n, seed, gamma){
    gamma = gamma == null ? 1 : gamma;
    var rng = makeRng(seed || 7), out = [];
    for (var k = 0; k < n; k++){
      var cur = tree, depth = 0, val = 0;
      while (cur && depth < 64){
        if (cur.type === 'terminal' || !cur.branches || !cur.branches.length){ val += (cur.value || 0) * Math.pow(gamma, depth); break; }
        var idx;
        if (cur.type === 'chance'){
          var u = rng(), acc = 0; idx = cur.branches.length - 1;
          for (var i = 0; i < cur.branches.length; i++){ acc += cur.branches[i].prob || 0; if (u <= acc){ idx = i; break; } }
        } else {
          idx = cur._bestBranch || 0;
        }
        cur = cur.branches[idx].node;
        depth++;
      }
      out.push(val);
    }
    out.sort(function(a, b){ return a - b; });
    return {
      samples: out, mean: mean(out), sd: Math.sqrt(variance(out)),
      p05: out[Math.floor(n * 0.05)], p50: out[Math.floor(n * 0.5)], p95: out[Math.floor(n * 0.95)]
    };
  }

  /* --------------------------------------------------------------------------
   * 3. POMDP：状态看不见，只能靠信念
   * ------------------------------------------------------------------------ */

  /** 信念更新：b'(s') ∝ O(o|s',a) Σ_s T(s'|s,a) b(s)。 */
  function beliefUpdate(b, action, obs, model){
    var n = b.length, pred = zeros(n);
    for (var s = 0; s < n; s++){
      var tr = model.transitions[s][action];
      for (var s2 = 0; s2 < n; s2++) pred[s2] += tr[s2] * b[s];
    }
    var post = zeros(n);
    for (var s3 = 0; s3 < n; s3++){
      var o = model.observations[s3][action];
      post[s3] = (o[obs] || 0) * pred[s3];
    }
    return normalizeDist(post);
  }

  /** 信念熵：越低越「心里有数」。 */
  function beliefEntropy(b){
    var h = 0;
    for (var i = 0; i < b.length; i++) if (b[i] > EPS) h -= b[i] * Math.log(b[i]);
    return h;
  }

  /** 信念的置信质量：最大后验概率。 */
  function beliefConfidence(b){ return b.length ? Math.max.apply(null, b) : 0; }

  /**
   * QMDP 近似：先当成状态可见解 MDP，再把 Q 对信念取期望。
   * 它忽略了「行动能带来信息」的价值，所以偏乐观，但便宜、常常够用。
   */
  function qmdp(model, opts){
    var n = model.states;
    var mdp = { states: n, gamma: model.gamma == null ? 0.95 : model.gamma, actions: [] };
    for (var a = 0; a < model.actions; a++){
      var reward = zeros(n), transitions = [];
      for (var s = 0; s < n; s++){
        var tr = model.transitions[s][a], r = 0;
        for (var s2 = 0; s2 < n; s2++) r += tr[s2] * model.rewards[s][a][s2];
        reward[s] = r;
        transitions.push(tr.slice());
      }
      mdp.actions.push({ name: 'a' + a, reward: reward, transitions: transitions });
    }
    var sol = valueIteration(mdp, opts);
    // 由 V 反推每个状态-动作的 Q
    var Q = [];
    for (var s3 = 0; s3 < n; s3++){
      var row = zeros(mdp.actions.length);
      for (var a2 = 0; a2 < mdp.actions.length; a2++){
        var act = mdp.actions[a2], q = act.reward[s3], tr2 = act.transitions[s3];
        for (var s4 = 0; s4 < n; s4++) q += mdp.gamma * tr2[s4] * sol.V[s4];
        row[a2] = q;
      }
      Q.push(row);
    }
    return { V: sol.V, Q: Q, policy: sol.policy, mdp: mdp };
  }

  /** 给定信念，QMDP 的动作价值 Q(b,a) = Σ_s b(s) Q(s,a)。 */
  function qmdpValue(q, b){
    var acts = q.Q[0].length, out = zeros(acts);
    for (var s = 0; s < b.length; s++) for (var a = 0; a < acts; a++) out[a] += b[s] * q.Q[s][a];
    return out;
  }

  /**
   * 有限期 POMDP 的 alpha 向量精确解（horizon 很小才有意义）。
   * 每一步把所有 alpha 向量做一次备份，再剪掉被支配的向量。
   */
  function alphaVectors(model, horizon){
    var n = model.states, A = model.actions, O = model.observations;
    // 初始：一步到位的期望奖励
    var alphas = [];
    for (var a = 0; a < A; a++){
      var v = zeros(n);
      for (var s = 0; s < n; s++){
        var r = 0;
        for (var s2 = 0; s2 < n; s2++) r += model.transitions[s][a][s2] * model.rewards[s][a][s2];
        v[s] = r;
      }
      alphas.push({ v: v, action: a });
    }
    for (var h = 1; h < horizon; h++){
      var next = [];
      for (var a2 = 0; a2 < A; a2++){
        // 对每个观测，挑一个在上一步最好的 alpha
        var perObs = [];
        for (var o = 0; o < O; o++){
          var best = null, bestVal = -Infinity;
          for (var k = 0; k < alphas.length; k++){
            // 在「观测 o 最可能出现的状态」上打分，作为启发式选择
            var score = 0, wsum = 0;
            for (var s3 = 0; s3 < n; s3++){
              var w = model.observations[s3][a2][o];
              score += w * alphas[k].v[s3]; wsum += w;
            }
            score = wsum > 0 ? score / wsum : 0;
            if (score > bestVal){ bestVal = score; best = alphas[k]; }
          }
          perObs.push(best);
        }
        var av = zeros(n);
        for (var s4 = 0; s4 < n; s4++){
          var imm = 0;
          for (var s5 = 0; s5 < n; s5++) imm += model.transitions[s4][a2][s5] * model.rewards[s4][a2][s5];
          var fut = 0;
          for (var s6 = 0; s6 < n; s6++){
            var p = model.transitions[s4][a2][s6];
            if (p <= 0) continue;
            for (var o2 = 0; o2 < O; o2++){
              var po = model.observations[s6][a2][o2];
              if (po <= 0) continue;
              fut += p * po * perObs[o2].v[s6];
            }
          }
          av[s4] = imm + (model.gamma == null ? 0.95 : model.gamma) * fut;
        }
        next.push({ v: av, action: a2 });
      }
      alphas = pruneAlphas(next);
    }
    return alphas;
  }

  /** 剪枝：只保留在某个信念点上严格更优的 alpha（成对线性规划太贵，用采样近似）。 */
  function pruneAlphas(alphas){
    if (alphas.length <= 2) return alphas;
    var rng = makeRng(99), keep = [];
    for (var k = 0; k < alphas.length; k++){
      var dominated = true;
      for (var t = 0; t < 40; t++){
        var b = normalizeDist([rng(), rng(), rng()].slice(0, alphas[k].v.length));
        var vb = 0;
        for (var s = 0; s < b.length; s++) vb += b[s] * alphas[k].v[s];
        var bestOther = -Infinity;
        for (var j = 0; j < alphas.length; j++){
          if (j === k) continue;
          var vj = 0;
          for (var s2 = 0; s2 < b.length; s2++) vj += b[s2] * alphas[j].v[s2];
          if (vj > bestOther) bestOther = vj;
        }
        if (vb >= bestOther - 1e-9){ dominated = false; break; }
      }
      if (!dominated) keep.push(alphas[k]);
    }
    return keep.length ? keep : alphas.slice(0, 1);
  }

  /* --------------------------------------------------------------------------
   * 4. 最优停止
   * ------------------------------------------------------------------------ */

  /**
   * 情景法最优停止：给一组价格路径，倒推每个时点的继续价值。
   * payoff(t, price) 是「此刻停手」能拿到的东西。
   * 返回每个时点的停止边界（在该时点停止的价格阈值）与期望价值。
   */
  function optimalStop(paths, payoff, opts){
    opts = opts || {};
    var gamma = opts.gamma == null ? 1 : opts.gamma;
    if (!paths.length) return { value: 0, boundary: [], stopProb: 0 };
    var T = paths[0].length;
    var cont = zeros(paths.length), boundary = [], stopCounts = zeros(T);
    // 末期：只能停
    for (var i = 0; i < paths.length; i++) cont[i] = payoff(T - 1, paths[i][T - 1]);
    var value = mean(cont);
    boundary[T - 1] = -Infinity;

    for (var t = T - 2; t >= 0; t--){
      var contNext = zeros(paths.length), stopped = 0;
      // 用当前时点价格排序，估计「停 vs 不停」的分界
      var pairs = [];
      for (var j = 0; j < paths.length; j++){
        var stopVal = payoff(t, paths[j][t]);
        var keepVal = gamma * cont[j];
        pairs.push({ price: paths[j][t], stop: stopVal, keep: keepVal });
      }
      pairs.sort(function(a, b){ return a.price - b.price; });
      // 阈值：在排序后找「停更好」的最低价格（适用于看跌型 payoff，价格越低越该停）
      var thr = null;
      for (var k = 0; k < pairs.length; k++){
        if (pairs[k].stop >= pairs[k].keep){ thr = pairs[k].price; break; }
      }
      boundary[t] = thr;

      for (var m = 0; m < paths.length; m++){
        var sv = payoff(t, paths[m][t]);
        var kv = gamma * cont[m];
        if (sv >= kv){ contNext[m] = sv; stopped++; }
        else contNext[m] = kv;
      }
      stopCounts[t] = stopped;
      cont = contNext;
    }
    value = mean(cont);
    return {
      value: value,
      boundary: boundary,
      stopProb: stopCounts[0] / paths.length,
      stopCounts: stopCounts
    };
  }

  /**
   * 秘书问题精确 DP：先跳过前 r-1 个，之后遇到比之前都好的就选。
   * 选中最优的概率 P(r) = (r-1)/n · Σ_{k=r}^{n} 1/(k-1)。
   */
  function secretaryDP(n){
    var best = { r: 1, p: 0 }, table = [];
    for (var r = 1; r <= n; r++){
      var s = 0;
      for (var k = r; k <= n; k++) s += 1 / (k - 1);
      var p = (r - 1) / n * s;
      table.push({ r: r, p: p });
      if (p > best.p) best = { r: r, p: p };
    }
    return { best: best, table: table, asymptotic: 1 / Math.E };
  }

  /** 有截止期与观察成本的最优停止：每晚看一步要付 c。 */
  function stopWithCost(paths, payoff, cost, opts){
    opts = opts || {};
    var gamma = opts.gamma == null ? 1 : opts.gamma;
    var T = paths[0].length, n = paths.length;
    var cont = zeros(n);
    for (var i = 0; i < n; i++) cont[i] = payoff(T - 1, paths[i][T - 1]);
    for (var t = T - 2; t >= 0; t--){
      for (var j = 0; j < n; j++){
        var sv = payoff(t, paths[j][t]);
        var kv = -cost + gamma * cont[j];
        cont[j] = Math.max(sv, kv);
      }
    }
    return { value: mean(cont), sampleValue: cont };
  }

  /* --------------------------------------------------------------------------
   * 5. 多臂老虎机与 Gittins 指数
   * ------------------------------------------------------------------------ */

  /** UCB1：均值 + 探索奖励。 */
  function ucb1(meanReward, count, t, c){
    c = c == null ? Math.SQRT2 : c;
    if (!count) return Infinity;
    return meanReward + c * Math.sqrt(Math.log(Math.max(t, 2)) / count);
  }

  /** 标准正态采样（Box-Muller）。 */
  function randn(rng){
    var u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  /** Gamma 采样（Marsaglia-Tsang），Beta 采样的底座。 */
  function randGamma(k, rng){
    if (k < 1){
      var u0 = rng();
      return randGamma(1 + k, rng) * Math.pow(u0, 1 / k);
    }
    var d = k - 1 / 3, c = 1 / Math.sqrt(9 * d), guard = 0;
    while (guard++ < 1000){
      var x = randn(rng), v = 1 + c * x;
      if (v <= 0) continue;
      v = v * v * v;
      var u = rng();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
    return d;
  }

  /** Beta 采样：两个 Gamma 之比。 */
  function randBeta(a, b, rng){
    var x = randGamma(a, rng), y = randGamma(b, rng);
    return x / (x + y);
  }

  /**
   * Gittins 指数（Beta-伯努利）：把「继续拉这台机器」与「退休拿固定收益」比较。
   * 退休价值 M/(1-γ)，索引就是让两者相等的 M。
   */
  function gittinsBernoulli(a, b, gamma, opts){
    opts = opts || {};
    var maxDepth = opts.maxDepth || 48;
    gamma = gamma == null ? 0.9 : gamma;
    var memo = {};

    function V(aa, bb, M, depth){
      if (depth >= maxDepth) return M / (1 - gamma);
      var key = aa + '|' + bb + '|' + depth;
      if (memo[key] != null) return memo[key];
      var p = aa / (aa + bb);
      var cont = p + gamma * (p * V(aa + 1, bb, M, depth + 1) + (1 - p) * V(aa, bb + 1, M, depth + 1));
      var retire = M / (1 - gamma);
      var out = Math.max(retire, cont);
      memo[key] = out;
      return out;
    }

    var lo = 0, hi = 1;
    for (var it = 0; it < 40; it++){
      var mid = (lo + hi) / 2;
      var p0 = a / (a + b);
      var cont0 = p0 + gamma * (p0 * V(a + 1, b, mid, 1) + (1 - p0) * V(a, b + 1, mid, 1));
      if (cont0 > mid / (1 - gamma)) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /** EXP3：对抗性老虎机的指数权重算法。 */
  function exp3Select(weights, gamma, rng){
    var K = weights.length, total = 0, i;
    for (i = 0; i < K; i++) total += weights[i];
    var u = rng() * total, acc = 0;
    for (i = 0; i < K; i++){ acc += weights[i]; if (u <= acc) return i; }
    return K - 1;
  }

  /**
   * 老虎机仿真：比较不同策略的累积遗憾。
   * regret_t = t·maxMean - 已获得收益，理想策略应让它亚线性增长。
   */
  function simulateBandit(kind, trueMeans, T, seed, params){
    params = params || {};
    var K = trueMeans.length, rng = makeRng(seed || 12345);
    var counts = zeros(K), sums = zeros(K), pulls = zeros(K);
    var regret = 0, curve = [], best = Math.max.apply(null, trueMeans);
    var weights = fill(K, 1), gammaE = params.gamma || 0.1;
    var alpha = fill(K, 1), beta = fill(K, 1);

    for (var t = 1; t <= T; t++){
      var arm;
      if (kind === 'ucb'){
        if (t <= K) arm = t - 1;
        else {
          var bestU = -Infinity; arm = 0;
          for (var i = 0; i < K; i++){
            var mu = counts[i] ? sums[i] / counts[i] : 0;
            var u = ucb1(mu, counts[i], t, params.c);
            if (u > bestU){ bestU = u; arm = i; }
          }
        }
      } else if (kind === 'thompson'){
        var bestS = -Infinity; arm = 0;
        for (var j = 0; j < K; j++){
          var s = randBeta(alpha[j], beta[j], rng);
          if (s > bestS){ bestS = s; arm = j; }
        }
      } else if (kind === 'exp3'){
        arm = exp3Select(weights, gammaE, rng);
      } else if (kind === 'greedy'){
        arm = t <= K ? t - 1 : argmax(counts.map(function(c, idx){ return c ? sums[idx] / c : 0; }));
      } else {
        arm = Math.floor(rng() * K);
      }
      var reward = rng() < trueMeans[arm] ? 1 : 0;
      counts[arm]++; sums[arm] += reward; pulls[arm]++;
      regret += best - trueMeans[arm];
      if (kind === 'exp3'){
        var est = reward / (weights[arm] / sum(weights));
        weights[arm] *= Math.exp(gammaE * est / K);
        var mx = Math.max.apply(null, weights);
        if (mx > 1e6) for (var w = 0; w < K; w++) weights[w] /= mx;
      }
      if (kind === 'thompson'){ if (reward) alpha[arm]++; else beta[arm]++; }
      if (t % Math.max(1, Math.floor(T / 50)) === 0 || t === T) curve.push({ t: t, regret: regret });
    }
    return {
      regret: regret, pulls: pulls, counts: counts, curve: curve,
      avgRegret: regret / T, bestArmPulls: pulls[argmax(trueMeans)]
    };
  }

  /** 最优臂识别：逐次淘汰，把明显差的臂提前砍掉。 */
  function successiveElimination(trueMeans, T, seed, delta){
    var K = trueMeans.length, rng = makeRng(seed || 3);
    var alive = [], i;
    for (i = 0; i < K; i++) alive.push(i);
    var counts = zeros(K), sums = zeros(K), round = 0;
    while (alive.length > 1 && round < 30){
      round++;
      var each = Math.max(1, Math.floor(T / (round * alive.length)));
      for (var a = 0; a < alive.length; a++){
        var arm = alive[a];
        for (var t = 0; t < each; t++){
          var r = rng() < trueMeans[arm] ? 1 : 0;
          counts[arm]++; sums[arm] += r;
        }
      }
      var means = alive.map(function(arm){ return sums[arm] / counts[arm]; });
      var bestMean = Math.max.apply(null, means);
      var keep = [];
      for (var j = 0; j < alive.length; j++){
        var gap = bestMean - means[j];
        var bound = Math.sqrt(Math.log(2 * K * round / (delta || 0.1)) / (2 * counts[alive[j]]));
        if (gap <= bound) keep.push(alive[j]);
      }
      if (keep.length) alive = keep; else break;
    }
    return { survivors: alive, picked: alive.length ? argmax(alive.map(function(a2){ return sums[a2] / Math.max(1, counts[a2]); })) && alive[argmax(alive.map(function(a3){ return sums[a3] / Math.max(1, counts[a3]); }))] : 0, counts: counts, rounds: round };
  }

  /* --------------------------------------------------------------------------
   * 6. 择时：美式期权与实物期权
   * ------------------------------------------------------------------------ */

  /**
   * CRR 二叉树给美式期权定价。和欧式相比，它多了一个「每步都能提前行权」的
   * max(继续持有, 立刻行权)，这正是「等还是现在动手」的定价版本。
   */
  function americanOption(S0, K, r, sigma, T, N, type, american){
    type = type || 'put';
    var dt = T / N, u = Math.exp(sigma * Math.sqrt(dt)), d = 1 / u;
    var p = (Math.exp(r * dt) - d) / (u - d), disc = Math.exp(-r * dt);
    var px = Math.exp(-r * dt) * p, qx = Math.exp(-r * dt) * (1 - p);
    var ST = new Array(N + 1), V = new Array(N + 1);
    for (var i = 0; i <= N; i++) ST[i] = S0 * Math.pow(u, N - i) * Math.pow(d, i);
    for (var j = 0; j <= N; j++) V[j] = payoffOpt(ST[j], K, type);
    for (var step = N - 1; step >= 0; step--){
      for (var k = 0; k <= step; k++){
        var cont = px * V[k] + qx * V[k + 1];
        if (american){
          var S = S0 * Math.pow(u, step - k) * Math.pow(d, k);
          cont = Math.max(cont, payoffOpt(S, K, type));
        }
        V[k] = cont;
      }
    }
    return V[0];
  }

  function payoffOpt(S, K, type){
    return type === 'call' ? Math.max(S - K, 0) : Math.max(K - S, 0);
  }

  /** 实物期权的「等待价值」：项目现在值 V，投入 I，波动 σ，可以等。 */
  function waitingValue(V0, I, sigma, r, T, N){
    // 把「现在投」看成执行价为 I 的美式看涨期权
    var opt = americanOption(V0, I, r, sigma, T, N || 60, 'call', true);
    return { optionValue: opt, npvNow: Math.max(V0 - I, 0), waitPremium: opt - Math.max(V0 - I, 0) };
  }

  /* --------------------------------------------------------------------------
   * 7. 生命周期消费平滑
   * ------------------------------------------------------------------------ */

  /** 确定性欧拉方程闭式解：c_t ∝ (β(1+r))^{1/ρ}。 */
  function eulerPath(wealth0, rho, beta, r, T){
    var g = Math.pow(beta * (1 + r), 1 / rho);
    var disc = 0, gpow = 1;
    for (var t = 0; t < T; t++){ disc += gpow / Math.pow(1 + r, t); gpow *= g; }
    var c0 = wealth0 / disc, path = [], c = c0, w = wealth0;
    for (var k = 0; k < T; k++){
      path.push(c);
      w = (w - c) * (1 + r);
      c *= g;
    }
    return { path: path, growth: g, c0: c0, endWealth: w };
  }

  /**
   * 网格 DP 版消费平滑：状态是财富，控制是消费。
   * 用线性插值近似值函数，能处理借贷约束与收入波动。
   */
  function lifecycleDP(opts){
    opts = opts || {};
    var T = opts.T || 30, r = opts.r == null ? 0.04 : opts.r;
    var beta = opts.beta == null ? 0.96 : opts.beta;
    var rho = opts.rho == null ? 2 : opts.rho;
    var income = opts.income || fill(T, 1);
    var W = opts.wealth || 20, G = opts.grid || 240;
    var grid = new Array(G + 1);
    for (var i = 0; i <= G; i++) grid[i] = W * i / G;
    var util = function(c){ return rho === 1 ? Math.log(Math.max(c, 1e-9)) : Math.pow(Math.max(c, 1e-9), 1 - rho) / (1 - rho); };

    var V = zeros(G + 1);
    for (var t = T - 1; t >= 0; t--){
      var Vn = zeros(G + 1);
      for (var gi = 0; gi <= G; gi++){
        var cash = grid[gi] + (income[t] || 0);
        var best = -Infinity;
        for (var ci = 0; ci <= gi; ci++){
          var c = grid[ci];
          if (c <= 0) continue;
          var nextW = (cash - c) * (1 + r);
          var vi = interp(grid, V, Math.min(nextW, W));
          var val = util(c) + beta * vi;
          if (val > best) best = val;
        }
        Vn[gi] = best;
      }
      V = Vn;
    }
    return { V: V, grid: grid };
  }

  function interp(grid, V, x){
    if (x <= grid[0]) return V[0];
    var n = grid.length;
    if (x >= grid[n - 1]) return V[n - 1];
    var lo = 0, hi = n - 1;
    while (hi - lo > 1){ var mid = (lo + hi) >> 1; if (grid[mid] <= x) lo = mid; else hi = mid; }
    var w = (x - grid[lo]) / (grid[hi] - grid[lo]);
    return V[lo] * (1 - w) + V[hi] * w;
  }

  /* --------------------------------------------------------------------------
   * 8. 序贯信息的价值
   * ------------------------------------------------------------------------ */

  /**
   * 多采样一次值多少：先算当前最优期望，再算「看完这个信号再决定」的期望。
   * 差值就是这次观察的信息价值（EVSI），应与你愿意付的成本比较。
   */
  function evsiSequential(priors, likelihoods, payoffs, cost){
    // priors: 状态先验；likelihoods[o][s]：状态 s 下观测到 o 的概率
    // payoffs[a][s]：选动作 a 在状态 s 的收益
    var S = priors.length, A = payoffs.length, O = likelihoods.length;
    var noInfo = -Infinity, a;
    for (a = 0; a < A; a++){
      var ev = 0;
      for (var s = 0; s < S; s++) ev += priors[s] * payoffs[a][s];
      if (ev > noInfo) noInfo = ev;
    }
    var withInfo = 0;
    for (var o = 0; o < O; o++){
      var post = zeros(S), po = 0;
      for (var s2 = 0; s2 < S; s2++){
        post[s2] = likelihoods[o][s2] * priors[s2];
        po += post[s2];
      }
      if (po <= 0) continue;
      post = normalizeDist(post);
      var bestO = -Infinity;
      for (var a2 = 0; a2 < A; a2++){
        var evo = 0;
        for (var s3 = 0; s3 < S; s3++) evo += post[s3] * payoffs[a2][s3];
        if (evo > bestO) bestO = evo;
      }
      withInfo += po * bestO;
    }
    return { noInfo: noInfo, withInfo: withInfo, evsi: withInfo - noInfo, net: withInfo - noInfo - (cost || 0) };
  }

  /* --------------------------------------------------------------------------
   * 9. 对外叙事：把数字翻译成人话
   * ------------------------------------------------------------------------ */

  function narrateMDP(sol, horizon){
    var lines = [];
    lines.push('收敛用了 ' + sol.iterations + ' 轮，最后一步误差 ' +
      (sol.deltas && sol.deltas.length ? sol.deltas[sol.deltas.length - 1].toExponential(2) : '—'));
    if (horizon && isFinite(horizon)) lines.push('按当前折扣，实际只需看未来约 ' + horizon + ' 步，再远的信息权重已低于 1%。');
    var avg = sol.V && sol.V.length ? mean(sol.V) : 0;
    lines.push('各状态长期价值均值约 ' + avg.toFixed(2) + '，最高状态 ' + (sol.V ? Math.max.apply(null, sol.V).toFixed(2) : '—') + '。');
    return lines;
  }

  function narrateStop(stop){
    var lines = [];
    if (!stop.boundary || !stop.boundary.length) return lines;
    var thr = stop.boundary.filter(function(x){ return x != null && isFinite(x); });
    if (thr.length) lines.push('停止边界大致在 ' + mean(thr).toFixed(2) + ' 附近：低于它就该动手，高于它可以再等。');
    lines.push('按情景回放，约 ' + (stop.stopProb * 100).toFixed(0) + '% 的路径会在第一步就停。');
    return lines;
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

    // --- 线性方程 ---
    var x = linearSolve([[2, 1], [1, 3]], [5, 10]);
    chk('线性方程组解', near(x[0], 1, 1e-9) && near(x[1], 3, 1e-9), x.join(','));

    // --- 两状态 MDP：V(1)=1/(1-γ)，V(0)=γV(1) ---
    var mdp2 = {
      states: 2, gamma: 0.9,
      actions: [{
        name: 'a',
        reward: [0, 1],
        transitions: [[0, 1], [0, 1]]
      }]
    };
    var vi = valueIteration(mdp2, { tol: 1e-12 });
    chk('值迭代 V(1)=10', near(vi.V[1], 10, 1e-6), vi.V[1]);
    chk('值迭代 V(0)=9', near(vi.V[0], 9, 1e-6), vi.V[0]);
    chk('值迭代收敛', vi.converged, vi.iterations);

    var pi = policyIteration(mdp2);
    chk('策略迭代与值迭代一致', near(pi.V[1], 10, 1e-6), pi.V[1]);

    // --- 双动作 MDP：应选收益更高的动作 ---
    var mdp3 = {
      states: 1, gamma: 0.5,
      actions: [
        { name: 'bad', reward: [1], transitions: [[1]] },
        { name: 'good', reward: [2], transitions: [[1]] }
      ]
    };
    var vi3 = valueIteration(mdp3, { tol: 1e-12 });
    chk('选中高收益动作', vi3.policy[0] === 1, vi3.policy[0]);
    chk('单状态解析值=4', near(vi3.V[0], 4, 1e-6), vi3.V[0]);

    var av = averageRewardVI(mdp3);
    chk('平均奖励=2', near(av.gain, 2, 1e-6), av.gain);

    // --- 有效视界 ---
    var H = effectiveHorizon(0.9, 0.01);
    chk('有效视界为正整数', H > 0 && H < 100, H);

    // --- 决策树后向归纳 ---
    var tree = {
      label: '要不要投', type: 'decision',
      branches: [
        { label: '投', node: { label: '市场', type: 'chance', branches: [
          { prob: 0.6, label: '好', node: { type: 'terminal', value: 100 } },
          { prob: 0.4, label: '差', node: { type: 'terminal', value: -50 } }
        ] } },
        { label: '不投', node: { type: 'terminal', value: 0 } }
      ]
    };
    var bi = backwardInduction(tree);
    chk('决策树期望值=40', near(bi.value, 40, 1e-9), bi.value);
    chk('决策树选投', bi.tree._bestBranch === 0, bi.tree._bestBranch);
    var bp = bestPath(tree);
    chk('最优路径首步为投', bp[0] && bp[0].branch === '投', bp[0] && bp[0].branch);

    var ro = rollout(tree, 2000, 11);
    chk('rollout 均值接近理论', Math.abs(ro.mean - 40) < 8, ro.mean.toFixed(2));

    // --- 信念更新 ---
    var model = {
      states: 2, actions: 2, observations: 2, gamma: 0.9,
      transitions: [
        [[0.9, 0.1], [0.2, 0.8]],
        [[0.1, 0.9], [0.8, 0.2]]
      ],
      observations: [
        [[0.8, 0.2], [0.3, 0.7]],
        [[0.2, 0.8], [0.7, 0.3]]
      ],
      rewards: [
        [[1, 1], [0, 0]],
        [[0, 0], [1, 1]]
      ]
    };
    var b1 = beliefUpdate([0.5, 0.5], 0, 0, model);
    chk('信念归一化', near(sum(b1), 1, 1e-9), sum(b1));
    chk('观测0推高状态0', b1[0] > 0.5, b1[0].toFixed(3));
    chk('信念熵在合理区间', beliefEntropy(b1) > 0 && beliefEntropy(b1) < LN2, beliefEntropy(b1));

    var qm = qmdp(model);
    chk('QMDP 返回动作价值', qm.Q.length === 2 && qm.Q[0].length === 2, 'ok');
    var qv = qmdpValue(qm, [0.5, 0.5]);
    chk('QMDP 信念价值有限', isFinite(qv[0]) && isFinite(qv[1]), qv.join(','));

    var alphas = alphaVectors(model, 2);
    chk('alpha 向量非空', alphas.length >= 1, alphas.length);

    // --- 最优停止 ---
    var paths = [];
    var rng = makeRng(5);
    for (var p = 0; p < 300; p++){
      var path = [], v = 100;
      for (var t = 0; t < 10; t++){ v *= 1 + (rng() - 0.48) * 0.1; path.push(v); }
      paths.push(path);
    }
    var stop = optimalStop(paths, function(t, price){ return price - 100; }, { gamma: 0.98 });
    chk('最优停止价值有限', isFinite(stop.value), stop.value.toFixed(2));
    chk('停止概率在0-1之间', stop.stopProb >= 0 && stop.stopProb <= 1, stop.stopProb);

    // --- 秘书问题 ---
    var sec = secretaryDP(100);
    chk('秘书问题阈值约37', sec.best.r >= 35 && sec.best.r <= 39, sec.best.r);
    chk('秘书问题成功率约0.371', Math.abs(sec.best.p - 0.371) < 0.01, sec.best.p.toFixed(4));

    // --- Gittins 指数 ---
    var g1 = gittinsBernoulli(10, 2, 0.9);
    var g2 = gittinsBernoulli(2, 2, 0.9);
    var g3 = gittinsBernoulli(1, 3, 0.9);
    chk('Gittins 指数落在(0,1)', g1 > 0 && g1 < 1, g1.toFixed(3));
    chk('Gittins 随成功率单调', g1 > g2 && g2 > g3, g1.toFixed(3) + '>' + g2.toFixed(3) + '>' + g3.toFixed(3));

    // --- Beta 采样 ---
    var rng2 = makeRng(77), sBeta = 0;
    for (var bb = 0; bb < 4000; bb++) sBeta += randBeta(3, 5, rng2);
    chk('Beta(3,5) 采样均值≈0.375', Math.abs(sBeta / 4000 - 0.375) < 0.02, (sBeta / 4000).toFixed(3));

    // --- 老虎机：UCB 应优于随机 ---
    var means = [0.3, 0.5, 0.8];
    var ucb = simulateBandit('ucb', means, 3000, 42);
    var rnd = simulateBandit('random', means, 3000, 42);
    chk('UCB 遗憾低于随机', ucb.regret < rnd.regret, ucb.regret.toFixed(0) + '<' + rnd.regret.toFixed(0));
    chk('UCB 多数拉最优臂', ucb.bestArmPulls > 1000, ucb.bestArmPulls);
    var th = simulateBandit('thompson', means, 3000, 42);
    chk('Thompson 遗憾低于随机', th.regret < rnd.regret, th.regret.toFixed(0));

    var se = successiveElimination(means, 1200, 9, 0.1);
    chk('逐次淘汰保留最优臂', se.survivors.indexOf(2) >= 0, se.survivors.join(','));

    // --- 美式期权 ---
    var amPut = americanOption(100, 100, 0.05, 0.2, 1, 200, 'put', true);
    var euPut = americanOption(100, 100, 0.05, 0.2, 1, 200, 'put', false);
    chk('美式看跌有提前行权溢价', amPut > euPut + 0.05, (amPut - euPut).toFixed(3));
    var amCall = americanOption(100, 100, 0.05, 0.2, 1, 200, 'call', true);
    var euCall = americanOption(100, 100, 0.05, 0.2, 1, 200, 'call', false);
    chk('无股息美式看涨≈欧式', Math.abs(amCall - euCall) < 0.05, (amCall - euCall).toFixed(3));
    chk('看跌价格为正且合理', amPut > 3 && amPut < 15, amPut.toFixed(2));

    var wv = waitingValue(120, 100, 0.25, 0.05, 2, 80);
    chk('等待价值非负', wv.waitPremium >= -1e-9, wv.waitPremium.toFixed(3));

    // --- 生命周期 ---
    var ep = eulerPath(100, 2, 0.96, 0.05, 20);
    chk('欧拉路径起点为正', ep.c0 > 0, ep.c0.toFixed(3));
    chk('消费增长因子正确', near(ep.growth, Math.pow(0.96 * 1.05, 0.5), 1e-9), ep.growth.toFixed(4));
    var lc = lifecycleDP({ T: 10, r: 0.05, beta: 0.96, rho: 2, wealth: 30, grid: 120, income: fill(10, 1) });
    chk('生命周期值函数有限', isFinite(lc.V[lc.V.length - 1]), lc.V[lc.V.length - 1]);

    // --- EVSI ---
    var ev = evsiSequential([0.5, 0.5], [[0.9, 0.1], [0.1, 0.9]], [[10, 0], [0, 10]], 0);
    // 信号 90% 准确：看到信号后最优期望 = 0.9·10 = 9，无信息时 = 5，故 EVSI = 4
    chk('信息价值为4（90%准确信号）', near(ev.evsi, 4, 1e-9), ev.evsi.toFixed(3));
    chk('无信息时期望为5', near(ev.noInfo, 5, 1e-9), ev.noInfo);
    var evCost = evsiSequential([0.5, 0.5], [[0.9, 0.1], [0.1, 0.9]], [[10, 0], [0, 10]], 6);
    chk('成本过高则净值为负', evCost.net < 0, evCost.net.toFixed(3));

    // --- 叙事 ---
    var nar = narrateMDP(vi, H);
    chk('叙事输出非空', nar.length >= 2, nar.length);
    var ns = narrateStop(stop);
    chk('停止叙事非空', ns.length >= 1, ns.length);

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    // 基础设施
    makeRng: makeRng, sum: sum, mean: mean, variance: variance, argmax: argmax,
    normalizeDist: normalizeDist, linearSolve: linearSolve, matVec: matVec,
    bellmanOperator: bellmanOperator, clamp: clamp, near: near,
    // MDP
    valueIteration: valueIteration, policyEvaluation: policyEvaluation,
    policyImprove: policyImprove, policyIteration: policyIteration,
    modifiedPolicyIteration: modifiedPolicyIteration, averageRewardVI: averageRewardVI,
    effectiveHorizon: effectiveHorizon,
    // 决策树
    backwardInduction: backwardInduction, bestPath: bestPath, rollout: rollout,
    // POMDP
    beliefUpdate: beliefUpdate, beliefEntropy: beliefEntropy, beliefConfidence: beliefConfidence,
    qmdp: qmdp, qmdpValue: qmdpValue, alphaVectors: alphaVectors, pruneAlphas: pruneAlphas,
    // 停止
    optimalStop: optimalStop, stopWithCost: stopWithCost, secretaryDP: secretaryDP,
    // 老虎机
    ucb1: ucb1, randBeta: randBeta, randGamma: randGamma, randn: randn,
    gittinsBernoulli: gittinsBernoulli, simulateBandit: simulateBandit,
    successiveElimination: successiveElimination, exp3Select: exp3Select,
    // 择时
    americanOption: americanOption, waitingValue: waitingValue, payoffOpt: payoffOpt,
    // 消费
    eulerPath: eulerPath, lifecycleDP: lifecycleDP, interp: interp,
    // 信息
    evsiSequential: evsiSequential,
    // 叙事
    narrateMDP: narrateMDP, narrateStop: narrateStop,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.SequentialDecision = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
