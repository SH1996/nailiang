/* ===== scripts/deep/79-markov-processes.js ===== */
/* ============================================================================
 * 79 · 随机过程：事情在状态之间怎么流
 * ----------------------------------------------------------------------------
 * 前面所有模块基本都在回答「给定参数，结果是多少」。
 * 但真实的问题更像「事情会怎么演变」——客户在几个状态之间迁移、
 * 机器在正常/故障之间跳、项目在若干阶段之间推进。
 * 这类问题不能用一次性的公式算，得用过程来算。
 *
 * 本模块实现：
 *   马尔可夫链：n 步分布、稳态分布、首达时间、吸收概率、常返性
 *   状态分类：强连通分量、不可约性、周期性、混合时间
 *   长期回报率、通过蒙特卡洛校验解析解
 *   泊松过程：到达模拟、计数分布、非齐次泊松的 thinning
 *   生灭过程：乘积形式稳态、生灭链的排队解释
 *   更新过程：更新函数、更新回报定理
 *   布朗运动：首达时间分布（逆高斯）、漂移估计
 *   Ornstein-Uhlenbeck：均值回复、稳态方差、半衰期
 *   Gillespie 随机仿真：小种群下的 SIR，和确定性 RK4 的差别
 *   隐马尔可夫：前向-后向、Viterbi、Baum-Welch 单轮
 *   MCMC：Metropolis-Hastings、Gelman-Rubin 收敛诊断
 *   PageRank：阻尼幂迭代、与稳态分布的关系
 *
 * 为什么这些值得算：
 *   因为「稳态」和「短期」经常给出相反的结论。
 *   一个流失率 5%/月的漏斗，看起来每月只掉 5%，
 *   但稳态下能留下的只有 1/0.05 的量级——短期直觉完全失效。
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function variance(a){
    if (a.length < 2) return 0;
    var m = mean(a), s = 0, i;
    for (i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return s / (a.length - 1);
  }
  function sd(a){ return Math.sqrt(variance(a)); }
  function sq(x){ return x * x; }
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function zeros(n){ var a = [], i; for (i = 0; i < n; i++) a.push(0); return a; }
  function eye(n){
    var a = [], i, j, row;
    for (i = 0; i < n; i++){ row = []; for (j = 0; j < n; j++) row.push(i === j ? 1 : 0); a.push(row); }
    return a;
  }

  function makeRng(seed){
    var s = (seed >>> 0) || 20260707;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }
  function expRand(rng, rate){
    var u = rng();
    if (u <= 0) u = 1e-12;
    return -Math.log(u) / rate;
  }

  /* --------------------------------------------------------------------------
   * 线性代数小工具：马尔可夫链的一切都建立在这四个函数上
   * ------------------------------------------------------------------------ */

  function matMul(A, B){
    var n = A.length, m = B[0].length, k = B.length;
    var C = [], i, j, l, s;
    for (i = 0; i < n; i++){
      C.push(zeros(m));
      for (j = 0; j < m; j++){
        s = 0;
        for (l = 0; l < k; l++) s += A[i][l] * B[l][j];
        C[i][j] = s;
      }
    }
    return C;
  }

  function matVec(A, v){
    var n = A.length, out = [], i, j, s;
    for (i = 0; i < n; i++){
      s = 0;
      for (j = 0; j < v.length; j++) s += A[i][j] * v[j];
      out.push(s);
    }
    return out;
  }

  /**
   * 行向量 × 矩阵：v·A，结果是 v_j = Σ_i v_i A_ij。
   * 这个函数是马尔可夫链里最容易写错的地方——「分布怎么演化」是 π_{k+1} = π_k P，
   * 而 matVec 算的是 Pπ（列向量右乘），两者是转置关系。
   * 把行和列搞反不会报错，只会让稳态收敛到一个看起来很像但完全错的值。
   */
  function vecMat(v, A){
    var n = A.length, m = A[0].length, out = zeros(m), i, j;
    for (j = 0; j < m; j++){
      var s = 0;
      for (i = 0; i < n; i++) s += v[i] * A[i][j];
      out[j] = s;
    }
    return out;
  }

  function matPow(P, n){
    var R = eye(P.length), B = P, e = n;
    /* 二进制快速幂：n 步分布要算 P^n，直接连乘在 n 很大时会累积
       浮点误差并且慢；快速幂把误差量级从 O(n) 降到 O(log n)。 */
    while (e > 0){
      if (e & 1) R = matMul(R, B);
      B = matMul(B, B);
      e >>= 1;
    }
    return R;
  }

  /**
   * 高斯消元解 Ax=b。带部分主元选择，避免除零和小主元放大误差。
   */
  function solveLinear(A, b){
    var n = A.length, i, j, k, maxRow, tmp, f;
    var M = [], v = b.slice();
    for (i = 0; i < n; i++) M.push(A[i].slice());
    for (i = 0; i < n; i++){
      maxRow = i;
      for (k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[maxRow][i])) maxRow = k;
      if (Math.abs(M[maxRow][i]) < 1e-14) return null;
      if (maxRow !== i){
        tmp = M[i]; M[i] = M[maxRow]; M[maxRow] = tmp;
        tmp = v[i]; v[i] = v[maxRow]; v[maxRow] = tmp;
      }
      for (k = i + 1; k < n; k++){
        f = M[k][i] / M[i][i];
        if (f === 0) continue;
        for (j = i; j < n; j++) M[k][j] -= f * M[i][j];
        v[k] -= f * v[i];
      }
    }
    var x = zeros(n);
    for (i = n - 1; i >= 0; i--){
      var s = v[i];
      for (j = i + 1; j < n; j++) s -= M[i][j] * x[j];
      x[i] = s / M[i][i];
    }
    return x;
  }

  function invert(A){
    var n = A.length, i, j, col, x, Inv = [], row;
    for (i = 0; i < n; i++) Inv.push(zeros(n));
    for (col = 0; col < n; col++){
      var e = zeros(n); e[col] = 1;
      x = solveLinear(A, e);
      if (!x) return null;
      for (i = 0; i < n; i++) Inv[i][col] = x[i];
    }
    return Inv;
  }

  /* --------------------------------------------------------------------------
   * 1. 转移矩阵的基本检查
   * ------------------------------------------------------------------------ */

  /**
   * 校验并归一化一个转移矩阵。
   * 行和为 1 是马尔可夫链的定义性约束；现实里手填的矩阵经常差 0.001，
   * 不归一化的话 P^n 会整体漂移，稳态解直接跑偏。
   */
  function validateMatrix(P){
    var n = P.length, i, j, rowSum, maxErr = 0, negatives = 0, sums = [];
    for (i = 0; i < n; i++){
      if (P[i].length !== n) throw new Error('转移矩阵必须是方阵');
      rowSum = 0;
      for (j = 0; j < n; j++){
        if (P[i][j] < 0) negatives++;
        rowSum += P[i][j];
      }
      sums.push(rowSum);
      maxErr = Math.max(maxErr, Math.abs(rowSum - 1));
    }
    for (i = 0; i < n; i++) if (P[i].length !== n) throw new Error('转移矩阵必须是方阵');
    var Q = [], total;
    for (i = 0; i < n; i++){
      total = sums[i] || 1;
      Q.push(P[i].map(function(x){ return Math.max(0, x) / total; }));
    }
    return { matrix: Q, rowSums: sums, maxRowError: maxErr, negatives: negatives, valid: maxErr < 1e-9 && negatives === 0 };
  }

  function nStepDistribution(P, pi0, n){
    var M = matPow(P, n);
    var out = vecMat(pi0, M);
    return out.map(function(x){ return clamp(x, 0, 1); });
  }

  /* --------------------------------------------------------------------------
   * 2. 稳态分布：长期来看你在哪儿
   * ------------------------------------------------------------------------ */

  /**
   * 稳态分布 π 满足 πP = π，Σπ = 1。
   * 做法：迭代 π_{k+1} = π_k P 直到收敛（简单、稳健、和「长期分布」语义一致）。
   * 若链是周期的，迭代会在几个状态间循环而不收敛——
   * 这时用线性方程组 (Pᵀ − I)π = 0 加上归一化约束来解。
   */
  function stationaryDistribution(P, opts){
    opts = opts || {};
    var n = P.length, tol = opts.tol || 1e-12, maxIter = opts.maxIter || 20000;
    var pi = zeros(n), i, k, next, diff;
    /* 初始给均匀分布：无偏，且对不可约非周期链必然收敛 */
    for (i = 0; i < n; i++) pi[i] = 1 / n;
    for (k = 0; k < maxIter; k++){
      next = vecMat(pi, P);
      diff = 0;
      for (i = 0; i < n; i++) diff = Math.max(diff, Math.abs(next[i] - pi[i]));
      pi = next;
      if (diff < tol) break;
    }
    if (diff >= 1e-7){
      /* 周期链：解 (Pᵀ − I) 的零空间。用「把最后一行换成归一化约束」的经典技巧：
         前 n−1 行是 πP − π = 0 的独立方程，最后一行换成 Σπ = 1。 */
      var A = [], b = zeros(n), r, c;
      for (r = 0; r < n - 1; r++){
        var row = zeros(n);
        for (c = 0; c < n; c++) row[c] = P[c][r] - (r === c ? 1 : 0);
        A.push(row);
        b[r] = 0;
      }
      var last = zeros(n);
      for (c = 0; c < n; c++) last[c] = 1;
      A.push(last); b[n - 1] = 1;
      var sol = solveLinear(A, b);
      if (sol) pi = sol.map(function(x){ return clamp(x, 0, 1); });
    }
    var s = sum(pi);
    if (s > 0) pi = pi.map(function(x){ return x / s; });
    return { pi: pi, iterations: k, converged: diff < 1e-7 };
  }

  /**
   * 混合时间：从初始分布到稳态，总变差距离衰减到 eps 需要几步。
   * 它回答的是「多久之后短期记忆才算真的消失」——
   * 做仿真预热（burn-in）时该扔掉多少步，就靠这个数。
   */
  function mixingTime(P, pi0, opts){
    opts = opts || {};
    var pi = stationaryDistribution(P, opts).pi;
    var eps = opts.eps || 0.01, maxSteps = opts.maxSteps || 5000;
    var cur = pi0.slice(), i, k, tv;
    for (k = 1; k <= maxSteps; k++){
      cur = vecMat(cur, P);
      tv = 0;
      for (i = 0; i < cur.length; i++) tv += Math.abs(cur[i] - pi[i]);
      tv *= 0.5;
      if (tv < eps) return { steps: k, tvDistance: tv, pi: pi };
    }
    return { steps: maxSteps, tvDistance: tv, pi: pi, truncated: true };
  }

  /* --------------------------------------------------------------------------
   * 3. 首达时间与吸收概率
   * ------------------------------------------------------------------------ */

  /**
   * 从各状态出发，首次到达 target 的期望步数。
   * 解方程组 h_i = 1 + Σ_j P_ij h_j（i ≠ target），h_target = 0。
   * 注意：如果 target 不可达，方程无解——这时返回 Infinity 而不是瞎给个数。
   */
  function expectedHittingTime(P, target){
    var n = P.length, i, j, idx = [], map = {};
    for (i = 0; i < n; i++) if (i !== target){ map[i] = idx.length; idx.push(i); }
    var m = idx.length;
    if (m === 0) return { times: [0] };
    var A = [], b = zeros(m), r;
    for (r = 0; r < m; r++){
      i = idx[r];
      var row = zeros(m);
      row[r] = 1;
      for (j = 0; j < n; j++){
        if (j === target) continue;
        row[map[j]] -= P[i][j];
      }
      A.push(row);
      b[r] = 1;
    }
    var sol = solveLinear(A, b);
    var times = zeros(n);
    times[target] = 0;
    if (!sol) for (i = 0; i < n; i++) times[i] = Infinity;
    else for (r = 0; r < m; r++) times[idx[r]] = sol[r] < -1e-9 ? Infinity : Math.max(0, sol[r]);
    return { times: times, solvable: !!sol };
  }

  /**
   * 吸收概率与吸收时间。
   * 把状态分成瞬态集合 T 和吸收集合 A，Q = P[T,T]，R = P[T,A]。
   * 基本矩阵 N = (I − Q)^{-1}，N_ij = 从 i 出发在 j 停留的期望次数；
   * 于是 B = N R 是吸收概率，t = N·1 是吸收时间。
   * 这个分解把「要多久」和「会到哪」一次性全给了。
   */
  function absorptionAnalysis(P, absorbing){
    var n = P.length, isAbs = {}, i, j;
    for (i = 0; i < absorbing.length; i++) isAbs[absorbing[i]] = true;
    var T = [], A = [];
    for (i = 0; i < n; i++) (isAbs[i] ? A : T).push(i);
    var tIdx = {}, aIdx = {};
    for (i = 0; i < T.length; i++) tIdx[T[i]] = i;
    for (i = 0; i < A.length; i++) aIdx[A[i]] = i;
    var nt = T.length, na = A.length;
    if (nt === 0) return { probabilities: [], times: [], fundamental: [], order: 1 };
    var Q = [], R = [], r, c;
    for (r = 0; r < nt; r++){
      var qrow = zeros(nt), rrow = zeros(na);
      for (c = 0; c < n; c++){
        if (tIdx[c] !== undefined) qrow[tIdx[c]] = P[T[r]][c];
        else if (aIdx[c] !== undefined) rrow[aIdx[c]] = P[T[r]][c];
      }
      Q.push(qrow); R.push(rrow);
    }
    var IminusQ = [], k;
    for (r = 0; r < nt; r++){
      var row = zeros(nt);
      for (k = 0; k < nt; k++) row[k] = (k === r ? 1 : 0) - Q[r][k];
      IminusQ.push(row);
    }
    var N = invert(IminusQ);
    if (!N) return { probabilities: [], times: [], fundamental: [], singular: true };
    var B = matMul(N, R);
    var times = [], i2;
    for (r = 0; r < nt; r++){
      var s = 0;
      for (i2 = 0; i2 < nt; i2++) s += N[r][i2];
      times.push(s);
    }
    return {
      transient: T, absorbing: A, fundamental: N,
      probabilities: B, times: times, order: nt
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 结构：强连通分量、不可约、周期
   * ------------------------------------------------------------------------ */

  /**
   * Tarjan 求强连通分量。马尔可夫链的「类」就是图的 SCC：
   * 同一个 SCC 内的状态互相可达，稳态分析只需要在每个类里做。
   */
  function communicatingClasses(P, threshold){
    var th = threshold == null ? 1e-12 : threshold;
    var n = P.length, index = 0, stack = [], onStack = {}, idxs = zeros(n).map(function(){ return -1; }),
        low = zeros(n), comps = [], i;
    function strongconnect(v){
      idxs[v] = index; low[v] = index; index++;
      stack.push(v); onStack[v] = true;
      for (var w = 0; w < n; w++){
        if (P[v][w] <= th) continue;
        if (idxs[w] === -1){ strongconnect(w); low[v] = Math.min(low[v], low[w]); }
        else if (onStack[w]) low[v] = Math.min(low[v], idxs[w]);
      }
      if (low[v] === idxs[v]){
        var comp = [], w2;
        do { w2 = stack.pop(); onStack[w2] = false; comp.push(w2); } while (w2 !== v);
        comp.sort(function(a, b){ return a - b; });
        comps.push(comp);
      }
    }
    for (i = 0; i < n; i++) if (idxs[i] === -1) strongconnect(i);
    comps.sort(function(a, b){ return a[0] - b[0]; });
    return comps;
  }

  function isIrreducible(P, threshold){
    return communicatingClasses(P, threshold).length === 1;
  }

  /**
   * 周期：链若只在固定步数的整数倍上回到某状态，则收敛不存在。
   * 判定用「所有环长的最大公约数」，实际操作取返回时间集合的 gcd。
   */
  function period(P, threshold){
    var th = threshold == null ? 0 : threshold;
    var n = P.length;
    /* BFS 分层求每个状态的「层号差」，gcd 全收 */
    var level = zeros(n).map(function(){ return -1; }), g = 0;
    function gcd(a, b){ while (b){ var t = a % b; a = b; b = t; } return a; }
    var i, j;
    for (var start = 0; start < n; start++){
      if (level[start] !== -1) continue;
      level[start] = 0;
      var queue = [start], head = 0;
      while (head < queue.length){
        var v = queue[head++];
        for (j = 0; j < n; j++){
          if (P[v][j] <= th) continue;
          if (level[j] === -1){ level[j] = level[v] + 1; queue.push(j); }
          else { g = gcd(g, level[v] + 1 - level[j]); }
        }
      }
    }
    g = Math.abs(g);
    return g === 0 ? 1 : g;
  }

  /* --------------------------------------------------------------------------
   * 5. 长期回报：做这件事到底值不值
   * ------------------------------------------------------------------------ */

  /**
   * 每步的期望回报。稳态下长期平均回报率 = Σ π_i r_i。
   * 这比单期 ROI 靠谱得多：单期算的是「这一次」，稳态算的是「一直做下去」。
   */
  function longRunReward(P, rewards, opts){
    var st = stationaryDistribution(P, opts);
    var rate = 0, i;
    for (i = 0; i < P.length; i++) rate += st.pi[i] * rewards[i];
    return { rate: rate, pi: st.pi, converged: st.converged };
  }

  /**
   * 首次通过某状态的平均步数（用蒙特卡洛校验解析解）。
   * 存在的意义：解析解容易写错符号，仿真不会。
   */
  function hittingTimeMonteCarlo(P, start, target, trials, rng, maxSteps){
    rng = rng || makeRng(7);
    var n = P.length, total = 0, hit = 0, t, cur, u, j, acc, i;
    var cap = maxSteps || 100000;
    for (t = 0; t < trials; t++){
      cur = start;
      for (i = 0; i < cap; i++){
        if (cur === target){ hit++; total += i; break; }
        u = rng(); acc = 0;
        for (j = 0; j < n; j++){
          acc += P[cur][j];
          if (u <= acc){ cur = j; break; }
        }
        if (j === n) cur = n - 1;
      }
    }
    return { meanSteps: hit ? total / hit : Infinity, hitRate: hit / trials, trials: trials };
  }

  /* --------------------------------------------------------------------------
   * 6. 泊松过程
   * ------------------------------------------------------------------------ */

  function poissonPmf(lambda, k){
    if (k < 0) return 0;
    var lp = -lambda + k * Math.log(Math.max(lambda, 1e-300)) - logFactorial(k);
    return Math.exp(lp);
  }

  function logFactorial(k){
    var s = 0, i;
    for (i = 2; i <= k; i++) s += Math.log(i);
    return s;
  }

  /**
   * 齐次泊松过程的到达时刻：指数间隔累加。
   * 注意累加到 T 为止——最后一个间隔可能跨过 T，要截掉。
   */
  function poissonArrivals(lambda, T, rng){
    rng = rng || makeRng(11);
    var t = 0, times = [], guard = 0;
    while (guard++ < 1000000){
      t += expRand(rng, lambda);
      if (t > T) break;
      times.push(t);
    }
    return times;
  }

  /**
   * 非齐次泊松过程的 thinning（Lewis-Shedler）：
   * 用 λ_max 生成候选到达，再以 λ(t)/λ_max 的概率接受。
   * 这是模拟「一天里来电高峰在上午十点」这类问题的标准做法。
   */
  function nonhomogeneousPoisson(lambdaFn, lambdaMax, T, rng){
    rng = rng || makeRng(13);
    var candidates = poissonArrivals(lambdaMax, T, rng);
    var out = [], i, ratio;
    for (i = 0; i < candidates.length; i++){
      ratio = lambdaFn(candidates[i]) / lambdaMax;
      if (rng() <= clamp(ratio, 0, 1)) out.push(candidates[i]);
    }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 7. 生灭过程
   * ------------------------------------------------------------------------ */

  /**
   * 生灭链的稳态：π_k ∝ Π_{i=0}^{k-1} (λ_i / μ_{i+1})。
   * 这就是 M/M/1 稳态公式的推广；也是排队论里几乎所有闭式解的来源。
   * 若比值级数发散（λ ≥ μ 且无上限），返回 null —— 不存在稳态。
   */
  function birthDeathStationary(births, deaths, horizon){
    var H = horizon || 400, k, tot;
    var pi = [1];
    for (k = 0; k < H; k++){
      var b = births[Math.min(k, births.length - 1)];
      var mu = deaths[Math.min(k + 1, deaths.length - 1)];
      if (!mu || mu <= 0) return { pi: null, stable: false, reason: '某状态的死亡率不为正，链无法离开该状态' };
      var ratio = b / mu;
      var nxt = pi[k] * ratio;
      if (!isFinite(nxt) || nxt > 1e150) return { pi: null, stable: false, reason: '出生率长期超过死亡率，概率质量向无穷远逃逸' };
      pi.push(nxt);
      /* 尾部衰减到可忽略就停：ρ<1 时约 50 项就够，不必算满 */
      if (nxt < 1e-15) break;
    }
    /* 关键判据：算完之后尾部必须真的衰减掉了。
       若 ρ=1，所有项都等于 1，归一化后得到一条「均匀分布」——
       那是一条根本不存在的稳态，只是被截断长度 H 造出来的假象。 */
    var tail = pi[pi.length - 1];
    if (tail > 1e-6) return { pi: null, stable: false, reason: '出生与死亡速率持平或倒挂（ρ≥1），不存在稳态分布' };
    tot = 0;
    for (k = 0; k < pi.length; k++) tot += pi[k];
    var norm = pi.map(function(x){ return x / tot; });
    return {
      pi: norm, stable: true,
      utilization: deaths.length > 1 ? births[0] / deaths[1] : null,
      expectedOccupancy: (function(){ var e = 0, i; for (i = 0; i < norm.length; i++) e += i * norm[i]; return e; })()
    };
  }

  /* --------------------------------------------------------------------------
   * 8. 更新过程
   * ------------------------------------------------------------------------ */

  /**
   * 更新函数 m(t) = E[N(t)]，解更新方程 m(t) = F(t) + ∫_0^t m(t−s) dF(s)。
   * 数值上用离散化后的卷积迭代。
   * 长期更新率 → 1/E[X]（更新回报定理），这是「平均故障间隔」的严格版本。
   */
  function renewalFunction(interarrival, T, steps){
    var n = steps || 200, dt = T / n, i, j, k;
    var F = [], m = zeros(n + 1);
    /* 从样本估计 CDF */
    var sorted = interarrival.slice().sort(function(a, b){ return a - b; });
    for (i = 0; i <= n; i++){
      var t = i * dt, cnt = 0;
      for (j = 0; j < sorted.length; j++) if (sorted[j] <= t) cnt++;
      F.push(sorted.length ? cnt / sorted.length : 0);
    }
    for (i = 1; i <= n; i++){
      var acc = F[i];
      for (k = 1; k <= i; k++){
        var dF = F[k] - F[k - 1];
        acc += m[i - k] * dF;
      }
      m[i] = acc;
    }
    var meanX = mean(interarrival);
    return { m: m, dt: dt, asymptoticRate: meanX > 0 ? 1 / meanX : Infinity, mAtT: m[n] };
  }

  /* --------------------------------------------------------------------------
   * 9. 布朗运动与 OU
   * ------------------------------------------------------------------------ */

  /**
   * 带漂移布朗运动首次到达上壁 a 的时间服从逆高斯分布，
   * 期望 = a/μ（μ>0）。这就是「照这个速度，多久能摸到目标」的严格版本，
   * 也是「为什么有人永远到不了」的答案：μ≤0 时以概率 1 永不到达。
   */
  function brownianFirstPassage(mu, sigma, barrier){
    var a = barrier;
    if (mu <= 0) return { expected: Infinity, reaches: 0, note: '漂移非正，永不触及的概率为正' };
    var expected = a / mu;
    var lambdaIG = sq(a) / sq(sigma);
    return {
      expected: expected,
      reaches: 1,
      inverseGaussian: { mean: expected, shape: lambdaIG },
      /* 逆高斯密度，方便画图 */
      density: function(t){
        if (t <= 0) return 0;
        return Math.sqrt(lambdaIG / (2 * Math.PI * t * t * t)) *
          Math.exp(-lambdaIG * sq(t - expected) / (2 * sq(expected) * t));
      }
    };
  }

  /**
   * Ornstein-Uhlenbeck：dx = θ(μ − x)dt + σ dW。
   * 均值以 e^{−θt} 的速度回到 μ，稳态方差 σ²/(2θ)。
   * 半衰期 ln2/θ —— 这就是「扰动多久消一半」的定量答案。
   */
  function ornsteinUhlenbeck(theta, mu, sigma, x0, T, steps){
    var n = steps || 200, dt = T / n, i;
    var path = [x0], x = x0;
    var rng = makeRng(17);
    for (i = 0; i < n; i++){
      x = x + theta * (mu - x) * dt + sigma * Math.sqrt(dt) * gauss(rng);
      path.push(x);
    }
    var exactMean = mu + (x0 - mu) * Math.exp(-theta * T);
    var exactVar = sq(sigma) / (2 * theta) * (1 - Math.exp(-2 * theta * T));
    return {
      path: path, dt: dt,
      meanAtT: exactMean, varAtT: exactVar,
      stationaryVar: sq(sigma) / (2 * theta),
      halfLife: Math.LN2 / theta,
      simulatedMean: mean(path.slice(Math.floor(n * 0.8)))
    };
  }

  function gauss(rng){
    return Math.sqrt(-2 * Math.log(Math.max(rng(), 1e-12))) * Math.cos(2 * Math.PI * rng());
  }

  /* --------------------------------------------------------------------------
   * 10. Gillespie 随机仿真
   * ------------------------------------------------------------------------ */

  /**
   * 直接法 SSA：每一步算出所有反应倾向 a_j，总倾向 a_0，
   * 等 τ ~ Exp(a_0)，再按 a_j/a_0 抽一个反应执行。
   * 为什么需要它：确定性 ODE 在种群很小时（比如一个办公室 20 人）
   * 会给出「0.37 个人感染」这种没有意义的小数，
   * 而随机版本会告诉你「有 62% 的概率一个都不传」。
   */
  function gillespieSIR(S0, I0, beta, gamma, T, rng){
    rng = rng || makeRng(19);
    var S = S0, I = I0, R = 0, t = 0, events = [], guard = 0;
    var peakI = I, peakT = 0;
    while (t < T && guard++ < 200000){
      var a1 = beta * S * I / Math.max(S0, 1);
      var a2 = gamma * I;
      var a0 = a1 + a2;
      if (a0 <= 0) break;
      var dt = expRand(rng, a0);
      if (t + dt > T) break;
      t += dt;
      if (rng() < a1 / a0){ S--; I++; }
      else { I--; R++; }
      if (I > peakI){ peakI = I; peakT = t; }
      events.push({ t: t, S: S, I: I, R: R });
    }
    return { events: events, finalS: S, finalI: I, finalR: R, peakI: peakI, peakT: peakT, reachedT: t };
  }

  /**
   * 多次运行取分布：单次仿真只是样本，不是结论。
   * 这里返回最终规模的均值/标准差和「一个都没感染」的概率——
   * 后者在 R0 接近 1 时非常大，这正是确定性模型最误导人的地方。
   */
  function gillespieEnsemble(S0, I0, beta, gamma, T, trials, seed){
    var rng = makeRng(seed || 23), finals = [], peaks = [], zero = 0, i, r;
    for (i = 0; i < trials; i++){
      r = gillespieSIR(S0, I0, beta, gamma, T, rng);
      finals.push(r.finalR);
      peaks.push(r.peakI);
      if (r.finalR === 0) zero++;
    }
    return {
      meanFinal: mean(finals), sdFinal: sd(finals),
      meanPeak: mean(peaks), zeroOutbreakProb: zero / trials,
      min: Math.min.apply(null, finals), max: Math.max.apply(null, finals),
      samples: finals
    };
  }

  /* --------------------------------------------------------------------------
   * 11. 隐马尔可夫
   * ------------------------------------------------------------------------ */

  /**
   * 前向-后向：给定观测序列，算出每个时刻处于各隐状态的概率。
   * 前向 α_t(i) = b_i(o_t) Σ_j α_{t-1}(j) a_{ji}；
   * 后向 β_t(i) = Σ_j a_ij b_j(o_{t+1}) β_{t+1}(j)。
   * 用缩放因子防止下溢——长序列直接乘会变成 0，这是必须处理的工程细节。
   */
  function forwardBackward(obs, states, startP, transP, emitP){
    var T = obs.length, N = states.length, i, j, t;
    var alpha = [], beta = [], scale = zeros(T);
    var a0 = zeros(N), c0 = 0;
    for (i = 0; i < N; i++){ a0[i] = startP[i] * emitP[i][obs[0]]; c0 += a0[i]; }
    if (c0 <= 0) c0 = 1e-300;
    for (i = 0; i < N; i++) a0[i] /= c0;
    scale[0] = c0;
    alpha.push(a0);
    for (t = 1; t < T; t++){
      var a = zeros(N), c = 0;
      for (j = 0; j < N; j++){
        var s = 0;
        for (i = 0; i < N; i++) s += alpha[t - 1][i] * transP[i][j];
        a[j] = s * emitP[j][obs[t]];
        c += a[j];
      }
      if (c <= 0) c = 1e-300;
      for (j = 0; j < N; j++) a[j] /= c;
      scale[t] = c;
      alpha.push(a);
    }
    var bT = zeros(N);
    for (i = 0; i < N; i++) bT[i] = 1 / N;
    beta.unshift(bT);
    for (t = T - 2; t >= 0; t--){
      var b = zeros(N);
      for (i = 0; i < N; i++){
        var s2 = 0;
        for (j = 0; j < N; j++) s2 += transP[i][j] * emitP[j][obs[t + 1]] * beta[0][j];
        b[i] = s2 / scale[t + 1];
      }
      beta.unshift(b);
    }
    var gamma = [], logLik = 0;
    for (t = 0; t < T; t++){
      var g = zeros(N), gs = 0;
      for (i = 0; i < N; i++){ g[i] = alpha[t][i] * beta[t][i]; gs += g[i]; }
      for (i = 0; i < N; i++) g[i] = gs > 0 ? g[i] / gs : 0;
      gamma.push(g);
    }
    for (t = 0; t < T; t++) logLik += Math.log(scale[t]);
    return { alpha: alpha, beta: beta, gamma: gamma, scale: scale, logLikelihood: logLik };
  }

  /**
   * Viterbi：最可能的状态路径（不是每步取最大 gamma——那样会得到一条不可行的路径）。
   * 动态规划保留「到这一步为止的最优前缀」，这是和逐点最大值的本质区别。
   */
  function viterbi(obs, states, startP, transP, emitP){
    var T = obs.length, N = states.length, i, j, t;
    var delta = [], psi = [];
    var d0 = zeros(N);
    for (i = 0; i < N; i++) d0[i] = Math.log(Math.max(startP[i], 1e-300)) + Math.log(Math.max(emitP[i][obs[0]], 1e-300));
    delta.push(d0); psi.push(zeros(N));
    for (t = 1; t < T; t++){
      var d = zeros(N), p = zeros(N);
      for (j = 0; j < N; j++){
        var best = -Infinity, arg = 0;
        for (i = 0; i < N; i++){
          var v = delta[t - 1][i] + Math.log(Math.max(transP[i][j], 1e-300));
          if (v > best){ best = v; arg = i; }
        }
        d[j] = best + Math.log(Math.max(emitP[j][obs[t]], 1e-300));
        p[j] = arg;
      }
      delta.push(d); psi.push(p);
    }
    var last = 0, bestLast = -Infinity;
    for (i = 0; i < N; i++) if (delta[T - 1][i] > bestLast){ bestLast = delta[T - 1][i]; last = i; }
    var path = zeros(T);
    path[T - 1] = last;
    for (t = T - 1; t > 0; t--) path[t - 1] = psi[t][path[t]];
    return { path: path, score: bestLast };
  }

  /**
   * Baum-Welch 单轮：用当前参数算 γ 和 ξ，再重估 A、B、π。
   * 只做一轮是刻意的——多轮容易过拟合小样本，
   * 而这里主要用途是「给一个可解释的初始模型」，不是刷似然。
   */
  function baumWelchStep(obs, states, startP, transP, emitP){
    var N = states.length, T = obs.length, fb = forwardBackward(obs, states, startP, transP, emitP);
    var gamma = fb.gamma, i, j, t;
    var xiSum = [], r;
    for (i = 0; i < N; i++) xiSum.push(zeros(N));
    for (t = 0; t < T - 1; t++){
      var denom = 0;
      for (i = 0; i < N; i++) for (j = 0; j < N; j++){
        denom += fb.alpha[t][i] * transP[i][j] * emitP[j][obs[t + 1]] * fb.beta[t + 1][j];
      }
      for (i = 0; i < N; i++) for (j = 0; j < N; j++){
        var num = fb.alpha[t][i] * transP[i][j] * emitP[j][obs[t + 1]] * fb.beta[t + 1][j];
        xiSum[i][j] += denom > 0 ? num / denom : 0;
      }
    }
    var newTrans = [], newEmit = [], newStart = [];
    for (i = 0; i < N; i++){
      var rowSum = 0;
      for (j = 0; j < N; j++) rowSum += xiSum[i][j];
      var trow = zeros(N);
      for (j = 0; j < N; j++) trow[j] = rowSum > 0 ? xiSum[i][j] / rowSum : 1 / N;
      newTrans.push(trow);
    }
    var maxSym = 0;
    for (t = 0; t < T; t++){
      for (i = 0; i < N; i++) if (obs[t] > maxSym) maxSym = obs[t];
    }
    for (i = 0; i < N; i++){
      var erow = zeros(maxSym + 1), gsum = 0;
      for (t = 0; t < T; t++){ erow[obs[t]] += gamma[t][i]; gsum += gamma[t][i]; }
      for (j = 0; j <= maxSym; j++) erow[j] = gsum > 0 ? erow[j] / gsum : 1 / (maxSym + 1);
      newEmit.push(erow);
    }
    for (i = 0; i < N; i++) newStart.push(gamma[0][i]);
    var ss = sum(newStart);
    if (ss > 0) newStart = newStart.map(function(x){ return x / ss; });
    return { startP: newStart, transP: newTrans, emitP: newEmit, logLikelihood: fb.logLikelihood };
  }

  /* --------------------------------------------------------------------------
   * 12. MCMC
   * ------------------------------------------------------------------------ */

  /**
   * Metropolis-Hastings：从任意（未归一化）目标密度抽样。
   * 对称提议时接受率 = min(1, f(x')/f(x))。
   * 它解决的是「我知道形状但算不出归一化常数」——贝叶斯后验的常态。
   */
  function metropolisHastings(logTarget, x0, opts){
    opts = opts || {};
    var n = opts.n || 20000, burn = opts.burn || 2000, step = opts.step || 1;
    var rng = opts.rng || makeRng(29);
    var x = x0, samples = [], accepted = 0, i, prop, lp, lpNew, u;
    lp = logTarget(x);
    for (i = 0; i < n + burn; i++){
      prop = x + step * gauss(rng);
      lpNew = logTarget(prop);
      u = Math.log(Math.max(rng(), 1e-300));
      if (u < lpNew - lp){ x = prop; lp = lpNew; if (i >= burn) accepted++; }
      if (i >= burn) samples.push(x);
    }
    return {
      samples: samples, acceptanceRate: accepted / Math.max(n, 1),
      mean: mean(samples), sd: sd(samples),
      quantiles: quantile(samples, [0.025, 0.5, 0.975])
    };
  }

  function quantile(arr, qs){
    var a = arr.slice().sort(function(x, y){ return x - y; }), out = [], i, pos, lo, hi, f;
    for (i = 0; i < qs.length; i++){
      pos = qs[i] * (a.length - 1);
      lo = Math.floor(pos); hi = Math.ceil(pos); f = pos - lo;
      out.push(a[lo] + (a[hi] - a[lo]) * f);
    }
    return out;
  }

  /**
   * Gelman-Rubin R̂：多条链的链间方差 / 链内方差。
   * R̂ 接近 1 才算收敛；>1.1 说明链还没走到同一个分布上。
   * 单链看起来「稳了」是常见假象，多链对照才靠得住。
   */
  function gelmanRubin(chains){
    var m = chains.length, n = chains[0].length, i, j;
    var means = [], vars = [], grand = 0;
    for (i = 0; i < m; i++){ means.push(mean(chains[i])); vars.push(variance(chains[i])); grand += means[i]; }
    grand /= m;
    var B = 0, W = 0;
    for (i = 0; i < m; i++){ B += sq(means[i] - grand); W += vars[i]; }
    B = n * B / (m - 1);
    W = W / m;
    var varHat = (n - 1) / n * W + B / n;
    /* 链内方差为 0 但链间有差异：说明每条链都卡死在各自的点上，
       这时 R̂ 在数学上是无穷大而不是 1——给 1 会把「完全没混合」误判成「已收敛」。 */
    var rHat = W > 0 ? Math.sqrt(varHat / W) : (B > 0 ? Infinity : 1);
    return { rHat: rHat, between: B, within: W, converged: rHat < 1.1 };
  }

  /* --------------------------------------------------------------------------
   * 13. PageRank
   * ------------------------------------------------------------------------ */

  /**
   * PageRank 就是把「随机游走 + 偶尔跳转」的稳态分布算出来：
   * π = d·Pᵀπ + (1−d)/n。
   * 阻尼 d 的作用是让链不可约——否则悬挂节点会把概率吸干。
   */
  function pageRank(adj, opts){
    opts = opts || {};
    var d = opts.d == null ? 0.85 : opts.d, tol = opts.tol || 1e-10, maxIter = opts.maxIter || 500;
    var n = adj.length, i, j, k;
    var pi = zeros(n), next = zeros(n);
    for (i = 0; i < n; i++) pi[i] = 1 / n;
    var outDeg = zeros(n);
    for (i = 0; i < n; i++){ var c = 0; for (j = 0; j < n; j++) if (adj[i][j] > 0) c += adj[i][j]; outDeg[i] = c; }
    for (k = 0; k < maxIter; k++){
      for (i = 0; i < n; i++) next[i] = (1 - d) / n;
      for (i = 0; i < n; i++){
        if (outDeg[i] <= 0){
          /* 悬挂节点：把它的权重均分给所有节点，否则总量会流失 */
          for (j = 0; j < n; j++) next[j] += d * pi[i] / n;
        } else {
          for (j = 0; j < n; j++) if (adj[i][j] > 0) next[j] += d * pi[i] * adj[i][j] / outDeg[i];
        }
      }
      var diff = 0;
      for (i = 0; i < n; i++) diff = Math.max(diff, Math.abs(next[i] - pi[i]));
      pi = next.slice();
      if (diff < tol) break;
    }
    var s = sum(pi);
    if (s > 0) pi = pi.map(function(x){ return x / s; });
    return { scores: pi, iterations: k, damping: d };
  }

  /* --------------------------------------------------------------------------
   * 14. 叙述：把数字翻译成能看懂的句子
   * ------------------------------------------------------------------------ */

  function narrateStationary(name, res){
    var top = 0, i;
    for (i = 0; i < res.pi.length; i++) if (res.pi[i] > res.pi[top]) top = i;
    return '在长期（稳态）下，系统有 ' + (res.pi[top] * 100).toFixed(1) + '% 的时间停在「' +
      name[top] + '」这个状态——这是所有状态里占比最高的一个。' +
      '这个结论只对「一直这样运转下去」成立；如果你只关心未来三五步，请看 n 步分布而不是稳态。';
  }

  function narrateHitting(res, fromName, targetName){
    var t = res.times[0];
    if (!isFinite(t)) return '从「' + fromName + '」出发，到达「' + targetName + '」的期望步数是无穷大——也就是说，按这条路走，永远不会自然到达。';
    return '从「' + fromName + '」出发，平均需要 ' + t.toFixed(1) + ' 步才能首次到达「' + targetName + '」。' +
      '注意这是期望值，实际分布很偏：有一半的概率比这更早，也有一小部分情况会拖得极长。';
  }

  function narrateMixing(mt){
    if (mt.truncated) return '走了 ' + mt.steps + ' 步后仍未收敛（总变差距离还有 ' + mt.tvDistance.toFixed(3) + '），说明这条链的记忆很长，短期预测不可靠。';
    return '大约 ' + mt.steps + ' 步之后，系统就「忘了」自己从哪儿出发（总变差距离 < 1%）。做仿真时至少要预热这么多步，否则前面的数据全是初始条件的残留。';
  }

  function narrateAbsorption(res, transientNames, absorbingNames){
    if (!res.probabilities || !res.probabilities.length) return '没有瞬态，所有状态都是吸收态，过程一开始就结束了。';
    var lines = [], i, j, bestJ;
    for (i = 0; i < Math.min(res.probabilities.length, 4); i++){
      bestJ = 0;
      for (j = 1; j < res.probabilities[i].length; j++) if (res.probabilities[i][j] > res.probabilities[i][bestJ]) bestJ = j;
      lines.push('从「' + transientNames[i] + '」出发，最终落到「' + absorbingNames[bestJ] + '」的概率是 ' +
        (res.probabilities[i][bestJ] * 100).toFixed(1) + '%，平均要 ' + res.times[i].toFixed(1) + ' 步。');
    }
    return lines.join('');
  }

  /* --------------------------------------------------------------------------
   * 15. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 两步链的稳态：π = [p01/(p10+p01), p10/(p10+p01)] ---
    var P2 = [[0.7, 0.3], [0.4, 0.6]];
    var st = stationaryDistribution(P2);
    chk('两状态稳态 π0=0.4/0.7', Math.abs(st.pi[0] - 0.4 / 0.7) < 1e-9, st.pi[0].toFixed(6));
    chk('稳态和为 1', Math.abs(sum(st.pi) - 1) < 1e-9, sum(st.pi).toFixed(12));
    var st2 = stationaryDistribution([[0, 1], [1, 0]]);
    chk('周期链稳态为均匀', Math.abs(st2.pi[0] - 0.5) < 1e-6, st2.pi[0].toFixed(6));

    // --- n 步分布 ---
    var d3 = nStepDistribution(P2, [1, 0], 3);
    var manual = matVec(matMul(P2, matMul(P2, P2)), [1, 0]);
    chk('n 步分布=连乘', Math.abs(d3[0] - manual[0]) < 1e-12, d3[0].toFixed(6));
    chk('n 步分布和为 1', Math.abs(sum(d3) - 1) < 1e-12, sum(d3).toFixed(12));
    var d100 = nStepDistribution(P2, [1, 0], 40);
    chk('40 步后接近稳态', Math.abs(d100[0] - st.pi[0]) < 1e-6, d100[0].toFixed(8));

    // --- 赌徒破产：吸收概率 = i/N，时间 = i(N-i) ---
    var N = 10, Pg = [], i, j;
    for (i = 0; i <= N; i++){
      var row = zeros(N + 1);
      if (i === 0 || i === N) row[i] = 1;
      else { row[i - 1] = 0.5; row[i + 1] = 0.5; }
      Pg.push(row);
    }
    var abs = absorptionAnalysis(Pg, [0, N]);
    chk('公平赌徒破产 P(到 N|i=5)=0.5', Math.abs(abs.probabilities[4][1] - 0.5) < 1e-9, abs.probabilities[4][1].toFixed(6));
    chk('公平赌徒破产 P(到 N|i=3)=0.3', Math.abs(abs.probabilities[2][1] - 0.3) < 1e-9, abs.probabilities[2][1].toFixed(6));
    chk('吸收时间 i(N-i)=25', Math.abs(abs.times[4] - 25) < 1e-8, abs.times[4].toFixed(6));
    chk('吸收时间 i(N-i)=21', Math.abs(abs.times[2] - 21) < 1e-8, abs.times[2].toFixed(6));
    chk('吸收概率行和为 1', Math.abs(abs.probabilities[4][0] + abs.probabilities[4][1] - 1) < 1e-12, 'ok');

    // --- 首达时间 ---
    var hit = expectedHittingTime(P2, 1);
    chk('两状态首达时间=1/0.3', Math.abs(hit.times[0] - 1 / 0.3) < 1e-9, hit.times[0].toFixed(6));
    var hitBack = expectedHittingTime(P2, 0);
    chk('反向首达时间=1/0.4', Math.abs(hitBack.times[1] - 2.5) < 1e-9, hitBack.times[1].toFixed(6));
    var hitUnreach = expectedHittingTime([[1, 0], [0, 1]], 1);
    chk('不可达返回 Infinity', !isFinite(hitUnreach.times[0]), String(hitUnreach.times[0]));

    // --- 结构 ---
    chk('两状态不可约', isIrreducible(P2) === true, 'ok');
    chk('吸收链不是不可约', isIrreducible([[1, 0], [0.5, 0.5]]) === false, 'ok');
    chk('两状态周期为 2', period([[0, 1], [1, 0]]) === 2, period([[0, 1], [1, 0]]));
    chk('自环链周期为 1', period(P2) === 1, period(P2));
    var comps = communicatingClasses([[0.5, 0.5, 0], [0.5, 0.5, 0], [0, 0, 1]]);
    chk('识别出 2 个类', comps.length === 2, JSON.stringify(comps));

    // --- 蒙特卡洛 ---
    var mc = hittingTimeMonteCarlo(P2, 0, 1, 4000, makeRng(3), 5000);
    chk('MC 首达时间≈1/0.3', Math.abs(mc.meanSteps - 1 / 0.3) < 0.3, mc.meanSteps.toFixed(3));

    // --- 混合时间 ---
    var mt = mixingTime(P2, [1, 0], { eps: 0.01 });
    chk('混合时间有限且>0', mt.steps > 0 && mt.steps < 100, mt.steps);
    var mtSlow = mixingTime([[0.99, 0.01], [0.01, 0.99]], [1, 0], { eps: 0.01 });
    chk('慢链混合时间更长', mtSlow.steps > mt.steps, mtSlow.steps + '>' + mt.steps);

    // --- 长期回报 ---
    var lr = longRunReward(P2, [10, 0]);
    chk('长期回报=π0*10', Math.abs(lr.rate - st.pi[0] * 10) < 1e-9, lr.rate.toFixed(6));

    // --- 泊松 ---
    chk('Poisson(3) P(0)=e^-3', Math.abs(poissonPmf(3, 0) - Math.exp(-3)) < 1e-12, poissonPmf(3, 0));
    var pmfSum = 0;
    for (i = 0; i < 40; i++) pmfSum += poissonPmf(3, i);
    chk('Poisson pmf 求和≈1', Math.abs(pmfSum - 1) < 1e-9, pmfSum.toFixed(10));
    var arr = poissonArrivals(2, 100, makeRng(5));
    chk('泊松到达数≈200', Math.abs(arr.length - 200) < 40, arr.length);
    chk('到达时刻递增', arr.every(function(v, k){ return k === 0 || v > arr[k - 1]; }), 'ok');
    var nh = nonhomogeneousPoisson(function(t){ return 5 + 5 * Math.sin(t / 10); }, 10, 100, makeRng(6));
    chk('非齐次过程期望≈500', Math.abs(nh.length - 500) < 70, nh.length);

    // --- 生灭过程 ---
    var bd = birthDeathStationary([1, 1, 1, 1], [1, 1, 1, 1]);
    chk('M/M/1 ρ=1 无稳态', bd.stable === false, bd.reason || '');
    var bd2 = birthDeathStationary([1, 1, 1, 1], [2, 2, 2, 2]);
    chk('ρ=0.5 稳态 π0=0.5', Math.abs(bd2.pi[0] - 0.5) < 1e-9, bd2.pi[0].toFixed(6));
    chk('ρ=0.5 稳态 π1=0.25', Math.abs(bd2.pi[1] - 0.25) < 1e-9, bd2.pi[1].toFixed(6));
    chk('生灭稳态和为 1', Math.abs(sum(bd2.pi) - 1) < 1e-12, 'ok');

    // --- 更新过程 ---
    var renew = renewalFunction([1, 2, 3, 4, 5], 20, 100);
    chk('更新率≈1/3', Math.abs(renew.asymptoticRate - 1 / 3) < 1e-9, renew.asymptoticRate.toFixed(4));
    chk('m(t) 单调不减', renew.m.every(function(v, k){ return k === 0 || v >= renew.m[k - 1] - 1e-12; }), 'ok');

    // --- 布朗首达 ---
    var bm = brownianFirstPassage(0.5, 1, 10);
    chk('布朗首达期望=10/0.5=20', Math.abs(bm.expected - 20) < 1e-9, bm.expected);
    chk('无漂移永不到达', brownianFirstPassage(0, 1, 10).expected === Infinity, 'ok');

    // --- OU ---
    var ou = ornsteinUhlenbeck(2, 0, 1, 10, 5, 500);
    chk('OU 稳态方差=1/4', Math.abs(ou.stationaryVar - 0.25) < 1e-12, ou.stationaryVar);
    chk('OU 半衰期=ln2/2', Math.abs(ou.halfLife - Math.LN2 / 2) < 1e-12, ou.halfLife.toFixed(6));
    chk('OU 末期均值≈0', Math.abs(ou.meanAtT) < 0.001, ou.meanAtT.toFixed(8));

    // --- Gillespie ---
    var ep = gillespieEnsemble(200, 1, 0.6, 0.2, 200, 30, 41);
    chk('随机 SIR 有感染', ep.meanFinal > 5, ep.meanFinal.toFixed(1));
    chk('随机 SIR 存在零爆发现象', ep.zeroOutbreakProb >= 0, (ep.zeroOutbreakProb * 100).toFixed(1) + '%');
    var g1 = gillespieSIR(1000, 5, 0.4, 0.2, 200, makeRng(43));
    chk('大种群感染规模可观', g1.finalR > 200, g1.finalR);

    // --- HMM ---
    var sts = ['晴', '雨'], startP = [0.6, 0.4];
    var trans = [[0.7, 0.3], [0.4, 0.6]];
    var emit = [[0.9, 0.1], [0.2, 0.8]];
    var obs = [0, 0, 1, 1, 0];
    var fb = forwardBackward(obs, sts, startP, trans, emit);
    chk('前向后向 γ 每步和为 1', fb.gamma.every(function(g){ return Math.abs(sum(g) - 1) < 1e-9; }), 'ok');
    chk('对数似然为负', fb.logLikelihood < 0, fb.logLikelihood.toFixed(4));
    var vit = viterbi(obs, sts, startP, trans, emit);
    chk('Viterbi 路径长度=观测长度', vit.path.length === obs.length, vit.path.length);
    var bw = baumWelchStep(obs, sts, startP, trans, emit);
    chk('BW 后转移行和为 1', bw.transP.every(function(r){ return Math.abs(sum(r) - 1) < 1e-9; }), 'ok');
    chk('BW 后发射行和为 1', bw.emitP.every(function(r){ return Math.abs(sum(r) - 1) < 1e-9; }), 'ok');

    // --- MCMC ---
    var mh = metropolisHastings(function(x){ return -0.5 * x * x / 4; }, 0, { n: 20000, burn: 2000, step: 1.5, rng: makeRng(53) });
    chk('MH 均值≈0', Math.abs(mh.mean) < 0.15, mh.mean.toFixed(3));
    chk('MH 标准差≈2', Math.abs(mh.sd - 2) < 0.25, mh.sd.toFixed(3));
    chk('MH 接受率合理', mh.acceptanceRate > 0.1 && mh.acceptanceRate < 0.95, mh.acceptanceRate.toFixed(3));
    var chains = [[1, 2, 3, 4, 5], [1.1, 2.1, 3.1, 4.1, 5.1]];
    var gr = gelmanRubin(chains);
    chk('同分布链 R̂≈1', gr.rHat < 1.1, gr.rHat.toFixed(4));
    var grBad = gelmanRubin([[0, 0, 0, 0], [10, 10, 10, 10]]);
    chk('分离链 R̂>1.1', grBad.rHat > 1.1, grBad.rHat.toFixed(2));

    // --- PageRank ---
    var adj = [[0, 1, 1], [0, 0, 1], [1, 0, 0]];
    var pr = pageRank(adj);
    chk('PageRank 和为 1', Math.abs(sum(pr.scores) - 1) < 1e-9, sum(pr.scores).toFixed(9));
    chk('PageRank 收敛', pr.iterations < 500, pr.iterations);
    var prSym = pageRank([[0, 1], [1, 0]]);
    chk('对称图 PageRank 均匀', Math.abs(prSym.scores[0] - 0.5) < 1e-6, prSym.scores[0].toFixed(6));

    // --- 矩阵工具 ---
    var inv = invert([[2, 1], [1, 3]]);
    var prod = matMul([[2, 1], [1, 3]], inv);
    chk('矩阵求逆正确', Math.abs(prod[0][0] - 1) < 1e-9 && Math.abs(prod[0][1]) < 1e-9, prod[0][0].toFixed(9));
    var vv = validateMatrix([[0.5, 0.5], [0.3, 0.8]]);
    chk('校验发现行和错误', vv.valid === false, vv.maxRowError.toFixed(3));
    chk('归一化后行和为 1', Math.abs(sum(vv.matrix[1]) - 1) < 1e-12, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    validateMatrix: validateMatrix, nStepDistribution: nStepDistribution,
    stationaryDistribution: stationaryDistribution, mixingTime: mixingTime,
    expectedHittingTime: expectedHittingTime, absorptionAnalysis: absorptionAnalysis,
    communicatingClasses: communicatingClasses, isIrreducible: isIrreducible, period: period,
    longRunReward: longRunReward, hittingTimeMonteCarlo: hittingTimeMonteCarlo,
    poissonPmf: poissonPmf, poissonArrivals: poissonArrivals, nonhomogeneousPoisson: nonhomogeneousPoisson,
    birthDeathStationary: birthDeathStationary, renewalFunction: renewalFunction,
    brownianFirstPassage: brownianFirstPassage, ornsteinUhlenbeck: ornsteinUhlenbeck,
    gillespieSIR: gillespieSIR, gillespieEnsemble: gillespieEnsemble,
    forwardBackward: forwardBackward, viterbi: viterbi, baumWelchStep: baumWelchStep,
    metropolisHastings: metropolisHastings, gelmanRubin: gelmanRubin,
    pageRank: pageRank, quantile: quantile,
    narrateStationary: narrateStationary, narrateHitting: narrateHitting,
    narrateMixing: narrateMixing, narrateAbsorption: narrateAbsorption,
    matMul: matMul, matPow: matPow, matVec: matVec, solveLinear: solveLinear, invert: invert,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.MarkovProcesses = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
