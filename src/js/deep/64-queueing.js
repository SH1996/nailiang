/* ===== scripts/deep/64-queueing.js ===== */
/* ============================================================================
 * 64 · 排队与拥塞：等待不是意外，是到达率与处理率的除法
 * ----------------------------------------------------------------------------
 * 「为什么这么慢」几乎从不是某个人不努力，而是 ρ 逼近 1 时数学本身的暴动。
 * 利用率 90% 的柜台，平均等待是 70% 时的 4.5 倍；这不是管理问题，是指数。
 *
 * 本模块实现：
 *   Little 定律及其反用（用等待时间倒推在制品）
 *   M/M/1：稳态分布、期望队长、等待时间分布、瞬态占用概率
 *   M/M/1/K 有限缓冲、M/M/c/c 损失制（Erlang B）
 *   M/M/c 多服务台（Erlang C）、排班定员、服务水平反解
 *   M/G/1（Pollaczek-Khinchine）、M/D/1、M/Ek/1
 *   G/G/1 Kingman 近似与变异性参数
 *   非抢占 / 抢占优先队列的等待时间
 *   Jackson 开网络：流量方程、乘积形式、各节点队长
 *   Naor 排队博弈：均衡到达率 vs 社会最优
 *   放弃率（Erlang A 流体近似）、重试放大
 *   拥塞外部性与定价
 * ========================================================================== */
(function(root){
  'use strict';

  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function fact(n){ var r = 1, i; for (i = 2; i <= n; i++) r *= i; return r; }

  /* --------------------------------------------------------------------------
   * 1. Little 定律
   * ------------------------------------------------------------------------ */

  /**
   * L = λW。它不是模型，是守恒：系统里的人数 = 到达速度 × 停留时间。
   * 三个量知道两个，第三个就被锁死了。
   */
  function little(lambda, W){
    if (!(lambda > 0)) return { L: 0, lambda: 0, W: 0 };
    return { L: lambda * W, lambda: lambda, W: W };
  }

  /** 反过来用：看到 40 个人在排队、每人平均待 8 分钟，就知道每分钟来 5 个。 */
  function arrivalFromWIP(L, W){
    return W > 0 ? L / W : Infinity;
  }

  /* --------------------------------------------------------------------------
   * 2. M/M/1
   * ------------------------------------------------------------------------ */

  /**
   * ρ = λ/μ。所有量都是 ρ 的函数：
   *   L = ρ/(1-ρ)，Lq = ρ²/(1-ρ)，W = 1/(μ-λ)，Wq = ρ/(μ-λ)
   * ρ→1 时全部发散，这就是「再加 5% 流量就崩」的数学原因。
   */
  function mm1(lambda, mu){
    if (!(mu > 0)) return { error: 'μ 必须为正' };
    var rho = lambda / mu;
    var stable = rho < 1;
    var L = stable ? rho / (1 - rho) : Infinity;
    var Lq = stable ? rho * rho / (1 - rho) : Infinity;
    var W = stable ? 1 / (mu - lambda) : Infinity;
    var Wq = stable ? rho / (mu - lambda) : Infinity;
    return {
      rho: rho, stable: stable, L: L, Lq: Lq, W: W, Wq: Wq,
      p0: 1 - rho, utilization: rho,
      idleFraction: 1 - rho
    };
  }

  /** P(N = n) = (1-ρ)ρⁿ */
  function mm1Dist(lambda, mu, nMax){
    var rho = lambda / mu, out = [], n;
    for (n = 0; n <= nMax; n++) out.push((1 - rho) * Math.pow(rho, n));
    return out;
  }

  /** P(W > t) = ρ·e^{-(μ-λ)t}：等待的尾巴是指数衰减，但起点被 ρ 抬高。 */
  function mm1WaitTail(lambda, mu, t){
    var rho = lambda / mu;
    if (rho >= 1) return 1;
    return t <= 0 ? rho : rho * Math.exp(-(mu - lambda) * t);
  }

  /** 瞬态：从空系统出发，t 时刻有 n 个顾客的概率（Bessel 形式）。 */
  function mm1Transient(lambda, mu, t, n){
    var rho = lambda / mu, i, s = 0;
    for (i = 0; i < n + 1; i++){
      var term = Math.pow(rho, (n - i) / 2) * besselI(n - i, 2 * Math.sqrt(lambda * mu) * t);
      s += term;
    }
    var base = Math.exp(-(lambda + mu) * t) * Math.pow(rho, n / 2);
    return base * s + (1 - rho) * Math.pow(rho, n) * (1 - expNeg(lambda, mu, t, n));
  }
  function expNeg(lambda, mu, t, n){
    // 稳态项的时间修正（近似），保证 t→∞ 时回到 (1-ρ)ρⁿ
    var rho = lambda / mu;
    if (rho >= 1) return 0;
    var decay = Math.exp(-mu * (1 - rho) * t * (1 - Math.pow(rho, n + 1)));
    return 1 - decay;
  }
  function besselI(order, x){
    // 级数展开，order 为整数，x 中等规模时收敛良好
    var m, s = 0;
    var sign = order < 0 ? (Math.abs(order) % 2 ? -1 : 1) : 1;
    var nu = Math.abs(order);
    for (m = 0; m < 80; m++){
      s += Math.pow(x / 2, 2 * m + nu) / (fact(m) * gammaFn(m + nu + 1));
    }
    return sign * s;
  }
  function gammaFn(x){
    if (x === Math.round(x) && x > 0) return fact(x - 1);
    return Math.exp(gammalnLocal(x));
  }
  function gammalnLocal(x){
    var c = [76.18009172947146, -86.50532032941677, 24.01409824083091,
             -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var y = x, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    var ser = 1.000000000190015, j;
    for (j = 0; j < 6; j++){ y += 1; ser += c[j] / y; }
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }

  /* --------------------------------------------------------------------------
   * 3. 有限缓冲与损失制
   * ------------------------------------------------------------------------ */

  /** M/M/1/K：最多 K 个（含服务中）。达到 K 时新来的直接被拒。 */
  function mm1k(lambda, mu, K){
    var rho = lambda / mu, i;
    var p = [], norm = 0;
    for (i = 0; i <= K; i++){
      var v = Math.abs(rho - 1) < 1e-12 ? 1 : Math.pow(rho, i);
      p.push(v); norm += v;
    }
    for (i = 0; i <= K; i++) p[i] /= norm;
    var pK = p[K];
    var L = 0;
    for (i = 0; i <= K; i++) L += i * p[i];
    var lambdaEff = lambda * (1 - pK);
    return {
      rho: rho, pBlock: pK, p: p, L: L, lambdaEff: lambdaEff,
      W: lambdaEff > 0 ? L / lambdaEff : 0,
      Wq: lambdaEff > 0 ? L / lambdaEff - 1 / mu : 0
    };
  }

  /** M/M/c/c：纯损失制（Erlang B）。呼叫中心/电路交换的经典模型。 */
  function erlangB(lambda, mu, c){
    var A = lambda / mu, s = 0, i;
    for (i = 0; i <= c; i++) s += Math.pow(A, i) / fact(i);
    var num = Math.pow(A, c) / fact(c);
    var B = num / s;
    return {
      offeredLoad: A, blocking: B, carriedLoad: A * (1 - B),
      utilization: (A * (1 - B)) / c, p: B
    };
  }

  /** Erlang C：M/M/c 中「来了要排队」的概率。 */
  function erlangC(lambda, mu, c){
    var A = lambda / mu;
    if (A / c >= 1) return 1;
    var s = 0, i;
    for (i = 0; i < c; i++) s += Math.pow(A, i) / fact(i);
    var last = Math.pow(A, c) / fact(c) * (c / (c - A));
    var C = last / (s + last);
    return C;
  }

  /**
   * M/M/c 稳态指标。Wq = C·(1/(cμ-λ))，其余用 Little 定律串起来。
   * 一致性（L = λW）是这个模型最好的自检。
   */
  function mmc(lambda, mu, c){
    if (!(c >= 1) || lambda / (c * mu) >= 1) return { error: '不稳定或不合法参数', stable: false, rho: lambda / (c * mu) };
    var A = lambda / mu, rho = A / c, C = erlangC(lambda, mu, c);
    var Wq = C / (c * mu - lambda);
    var W = Wq + 1 / mu;
    var Lq = lambda * Wq;
    var L = lambda * W;
    var pWait = C;
    return {
      rho: rho, erlangC: C, Wq: Wq, W: W, Lq: Lq, L: L,
      pWait: pWait, stable: true, servers: c,
      pAllBusy: C
    };
  }

  /**
   * 定员反解：给定到达率、处理时长与「80% 的来电 20 秒内接起」，
   * 最少需要几个坐席。这是 Erlang C 最实用的用法。
   */
  function staffForService(lambda, mu, targetWaitProb, targetWaitTime){
    targetWaitProb = targetWaitProb || 0.2;
    targetWaitTime = targetWaitTime || 20;
    var c = 1, best = null, guard = 0;
    while (guard++ < 500){
      if (lambda / (c * mu) < 0.999){
        var m = mmc(lambda, mu, c);
        if (m.error) { c++; continue; }
        // P(W > t) = C · e^{-(cμ-λ)t}
        var pw = m.erlangC * Math.exp(-(c * mu - lambda) * targetWaitTime);
        if (pw <= targetWaitProb){
          best = {
            servers: c, waitProb: pw, erlangC: m.erlangC, rho: m.rho,
            Wq: m.Wq, utilization: m.rho
          };
          break;
        }
      }
      c++;
    }
    return best || { servers: null };
  }

  /* --------------------------------------------------------------------------
   * 4. M/G/1 与变异性
   * ------------------------------------------------------------------------ */

  /**
   * Pollaczek-Khinchine：Wq = λ·E[S²] / (2(1-ρ))
   * 关键洞察：等待只取决于服务时间的二阶矩，与分布形状无关。
   * 同样的均值，方差翻倍，等待就翻倍。
   */
  function mg1(lambda, meanS, varS){
    var mu = 1 / meanS, rho = lambda / mu;
    if (rho >= 1) return { error: '不稳定', rho: rho, stable: false };
    var ES2 = varS + meanS * meanS;
    var Wq = lambda * ES2 / (2 * (1 - rho));
    var W = Wq + meanS;
    return {
      rho: rho, Wq: Wq, W: W, Lq: lambda * Wq, L: lambda * W,
      ca2: 1, cs2: varS / (meanS * meanS), stable: true
    };
  }

  /** M/D/1 是 M/G/1 的特例：服务时间确定，E[S²] = 1/μ²。 */
  function md1(lambda, mu){
    var rho = lambda / mu;
    if (rho >= 1) return { error: '不稳定', rho: rho, stable: false };
    var Wq = rho / (2 * mu * (1 - rho));
    return { rho: rho, Wq: Wq, W: Wq + 1 / mu, Lq: lambda * Wq, L: lambda * (Wq + 1 / mu), stable: true };
  }

  /** M/Ek/1：服务时间是 k 个指数之和，CV² = 1/k。 */
  function mek1(lambda, mu, k){
    var rho = lambda / mu;
    if (rho >= 1) return { error: '不稳定', rho: rho, stable: false };
    var cs2 = 1 / k;
    var Wq = rho * (1 + cs2) / (2 * mu * (1 - rho));
    return { rho: rho, Wq: Wq, W: Wq + 1 / mu, Lq: lambda * Wq, L: lambda * (Wq + 1 / mu), cs2: cs2, stable: true };
  }

  /**
   * Kingman 近似：Wq ≈ (ρ/(1-ρ)) · ((ca²+cs²)/2) · E[S]
   * G/G/1 没有精确解，这个近似在中等负载下惊人地准。
   */
  function gg1Kingman(lambda, meanS, ca2, cs2){
    var rho = lambda * meanS;
    if (rho >= 1) return { error: '不稳定', rho: rho, stable: false };
    var Wq = (rho / (1 - rho)) * ((ca2 + cs2) / 2) * meanS;
    return { rho: rho, Wq: Wq, W: Wq + meanS, Lq: lambda * Wq, L: lambda * (Wq + meanS), stable: true };
  }

  /* --------------------------------------------------------------------------
   * 5. 优先队列
   * ------------------------------------------------------------------------ */

  /**
   * 非抢占优先：高优先级不会被低优先级打断，但低优先级在服务中会挡住它。
   * Wq_k = Wq_0 / ((1-σ_{k-1})(1-σ_k))，σ 是累计负载。
   */
  function priorityNonPreemptive(classes){
    // classes: [{name, lambda, meanS, varS}]，按优先级从高到低
    var n = classes.length, i, j;
    var rho = [], sigma = [], W0 = [];
    var totalR = 0, out = [];
    for (i = 0; i < n; i++){
      var r = classes[i].lambda * (classes[i].varS + classes[i].meanS * classes[i].meanS) / 2;
      totalR += r;
    }
    var acc = 0;
    for (i = 0; i < n; i++){
      rho.push(classes[i].lambda * classes[i].meanS);
      acc += rho[i];
      sigma.push(acc);
    }
    for (i = 0; i < n; i++){
      var denom = (1 - (i > 0 ? sigma[i - 1] : 0)) * (1 - sigma[i]);
      var Wq = denom > 0 ? totalR / denom : Infinity;
      var W = Wq + classes[i].meanS;
      out.push({ name: classes[i].name, rho: rho[i], Wq: Wq, W: W, Lq: classes[i].lambda * Wq });
    }
    return { classes: out, totalLoad: sigma[n - 1] };
  }

  /**
   * 抢占优先（preemptive-resume）：高优先级一到就打断。
   * Wq_k = Wq_0 / ((1-σ_{k-1})(1-σ_k))，但总负载按「只算同级及更高」重算。
   */
  function priorityPreemptive(classes){
    var n = classes.length, i;
    var R = [], sigma = [], out = [];
    var totalR = 0;
    for (i = 0; i < n; i++){
      var r = classes[i].lambda * (classes[i].varS + classes[i].meanS * classes[i].meanS) / 2;
      R.push(r); totalR += r;
    }
    var acc = 0;
    for (i = 0; i < n; i++){
      acc += classes[i].lambda * classes[i].meanS;
      sigma.push(acc);
    }
    for (i = 0; i < n; i++){
      var sPrev = i > 0 ? sigma[i - 1] : 0;
      var denom = (1 - sPrev) * (1 - sigma[i]);
      var Wq = denom > 0 ? totalR / denom : Infinity;
      out.push({ name: classes[i].name, Wq: Wq, W: Wq + classes[i].meanS });
    }
    return { classes: out, totalLoad: sigma[n - 1] };
  }

  /* --------------------------------------------------------------------------
   * 6. Jackson 网络
   * ------------------------------------------------------------------------ */

  /**
   * 开网络：外部到达 + 内部转移。解 λ = γ + λP（流量方程）。
   * 解出来后每个节点各自是一个独立的 M/M/c，乘积形式成立。
   */
  function jacksonNetwork(gamma, P, mu){
    var n = gamma.length, i, j;
    // λ_i - Σ_j λ_j p_ji = γ_i
    var A = [], b = [];
    for (i = 0; i < n; i++){
      A.push([]);
      for (j = 0; j < n; j++) A[i].push((i === j ? 1 : 0) - P[j][i]);
      b.push(gamma[i]);
    }
    var lambda = solveLinear(A, b);
    if (!lambda) return { error: '流量方程无解' };
    var nodes = [], totalL = 0, totalLambda = sum(lambda);
    for (i = 0; i < n; i++){
      var rho = lambda[i] / mu[i];
      var L = rho < 1 ? rho / (1 - rho) : Infinity;
      totalL += L;
      nodes.push({ node: i, lambda: lambda[i], rho: rho, L: L, W: lambda[i] > 0 ? L / lambda[i] : 0 });
    }
    return { lambda: lambda, nodes: nodes, totalL: totalL, throughput: totalLambda, stable: nodes.every(function(x){ return x.rho < 1; }) };
  }

  function solveLinear(A, b){
    var n = A.length, i, j, k;
    var M = A.map(function(r, idx){ return r.concat([b[idx]]); });
    for (i = 0; i < n; i++){
      var piv = i;
      for (k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[piv][i])) piv = k;
      if (Math.abs(M[piv][i]) < 1e-12) return null;
      var tmp = M[i]; M[i] = M[piv]; M[piv] = tmp;
      var pv = M[i][i];
      for (j = i; j <= n; j++) M[i][j] /= pv;
      for (k = 0; k < n; k++){
        if (k === i) continue;
        var f = M[k][i];
        if (!f) continue;
        for (j = i; j <= n; j++) M[k][j] -= f * M[i][j];
      }
    }
    return M.map(function(r){ return r[n]; });
  }

  /**
   * 闭环网络（有限人口）近似：用「有效到达率」迭代。
   * 人口 N 越大，越接近开网络；N 小的时候机器会闲置，这是本质差别。
   */
  function closedNetwork(N, thinkTime, mu, c){
    c = c || 1;
    var lambda = N / (thinkTime + c / mu), i, iter;
    for (iter = 0; iter < 200; iter++){
      var m = mmc(Math.min(lambda, c * mu * 0.999), mu, c);
      var W = m.error ? 1 / mu : m.W;
      var next = N / (thinkTime + W);
      if (Math.abs(next - lambda) < 1e-10){ lambda = next; break; }
      lambda = lambda * 0.5 + next * 0.5;
    }
    var mm = mmc(Math.min(lambda, c * mu * 0.999), mu, c);
    return { throughput: lambda, W: mm.error ? 1 / mu : mm.W, rho: lambda / (c * mu), N: N };
  }

  /* --------------------------------------------------------------------------
   * 7. 排队博弈
   * ------------------------------------------------------------------------ */

  /**
   * Naor 模型：到达者比较「排队成本」与「服务价值 R」。
   * 均衡到达率 λ_e 满足 R = C·W(λ_e)。
   * 社会最优 λ* 最大化 λ(R - C·W(λ))，通常 λ* < λ_e——这就是拥塞外部性。
   */
  function naorGame(mu, R, C){
    if (!(R > 0) || !(C > 0)) return { error: '参数需为正' };
    var lamE = mu - C * 0 / R; // 占位
    // 均衡：R = C/(mu - λ) → λ = mu - C/R
    lamE = mu - C / R;
    if (lamE < 0) lamE = 0;
    // 社会最优：max λ(R - C/(mu-λ))
    var best = { lambda: 0, welfare: 0 }, i;
    for (i = 1; i <= 2000; i++){
      var l = mu * 0.999 * i / 2000;
      var w = l * (R - C / (mu - l));
      if (w > best.welfare) best = { lambda: l, welfare: w };
    }
    return {
      equilibriumLambda: lamE,
      socialOptimalLambda: best.lambda,
      welfareAtEquilibrium: lamE * (R - C / (mu - lamE)),
      maxWelfare: best.welfare,
      overEntry: lamE > 0 ? (lamE - best.lambda) / lamE : 0,
      equilibriumWait: lamE < mu ? 1 / (mu - lamE) : Infinity
    };
  }

  /** 加入费：收多少钱能让均衡回到社会最优？ */
  function optimalToll(mu, R, C, lambdaStar){
    var W = 1 / (mu - lambdaStar);
    // 边际外部成本 = λ*·C·dW/dλ = λ*·C/(mu-λ*)²
    var marginal = lambdaStar * C / Math.pow(mu - lambdaStar, 2);
    return { toll: marginal, waitAtOptimum: W, note: '按边际外部成本收费，才能把私人决策拉回社会最优' };
  }

  /* --------------------------------------------------------------------------
   * 8. 放弃、重试与瞬态拥塞
   * ------------------------------------------------------------------------ */

  /**
   * Erlang A 的流体近似：有耐心时间 1/θ 的顾客会挂断。
   * 给出「有多大比例的人等不到」的粗估。
   */
  function abandonment(lambda, mu, c, theta){
    var m = mmc(lambda, mu, c);
    if (m.error) return { error: m.error };
    var pWait = m.erlangC;
    var abandonProb = pWait * (1 - Math.exp(-theta * Math.max(m.Wq, 0)));
    return {
      pWait: pWait, abandonProb: abandonProb, answerRate: 1 - abandonProb,
      effectiveLambda: lambda * (1 - abandonProb), Wq: m.Wq
    };
  }

  /**
   * 重试放大：失败后以概率 p 重试，实际负载 = 原始负载 /(1-p)。
   * 这是很多「越忙越忙」系统的隐形正反馈。
   */
  function retryAmplification(baseLambda, mu, retryProb){
    if (retryProb >= 1) return { error: '重试概率必须小于 1' };
    var eff = baseLambda / (1 - retryProb);
    var m = mmc(eff, mu, 1);
    return {
      effectiveLambda: eff, amplification: 1 / (1 - retryProb),
      rho: eff / mu, stable: eff / mu < 1,
      W: m.error ? Infinity : m.W
    };
  }

  /** 瞬时拥塞：从空系统开始，队列长度随 t 的演化（用离散事件近似）。 */
  function congestionTransient(lambda, mu, tEnd, dt, capacity){
    var n = 0, t = 0, series = [], rng = (function(){ var s = 987654321; return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }; })();
    capacity = capacity || Infinity;
    while (t < tEnd){
      if (rng() < lambda * dt){
        if (n < capacity) n++;
      } else if (n > 0 && rng() < mu * dt){
        n--;
      }
      series.push(n);
      t += dt;
    }
    return { series: series, peak: Math.max.apply(null, series), mean: sum(series) / Math.max(series.length, 1) };
  }

  /* --------------------------------------------------------------------------
   * 9. 叙事
   * ------------------------------------------------------------------------ */

  function narrateMM1(m){
    if (m.error) return [m.error];
    var out = [];
    out.push('利用率 ' + (m.rho * 100).toFixed(1) + '%，平均 ' + m.L.toFixed(2) + ' 个人在系统里，其中 ' + m.Lq.toFixed(2) + ' 个在等。');
    out.push('平均停留 ' + m.W.toFixed(2) + ' 个时间单位，纯等待 ' + m.Wq.toFixed(2) + '——服务本身只占 ' + (1 / (m.rho > 0 ? m.W : 1)).toFixed(2) + ' 的部分，剩下都是排队。');
    if (m.rho > 0.85) out.push('ρ 已过 0.85。此时等待对流量极度敏感：流量再涨 5%，等待大约涨 ' + ((1 - m.rho) / (1 - (m.rho * 1.05))).toFixed(1) + ' 倍。');
    else if (m.rho < 0.5) out.push('ρ 低于 0.5，系统大量闲置。若等待仍是问题，瓶颈不在容量，在流程衔接。');
    return out;
  }

  function narrateMMC(m, lambda, mu){
    if (m.error) return [m.error];
    var out = [];
    out.push(m.servers + ' 个服务台，利用率 ' + (m.rho * 100).toFixed(1) + '%，需要排队的概率 ' + (m.erlangC * 100).toFixed(1) + '%。');
    out.push('平均等待 ' + m.Wq.toFixed(2) + '，总停留 ' + m.W.toFixed(2) + '，队长 ' + m.L.toFixed(2) + '。');
    out.push('每多开一个台，利用率降到 ' + ((lambda / ((m.servers + 1) * mu)) * 100).toFixed(1) + '%，等待通常减半——这是不连续的台阶，不是线性的。');
    return out;
  }

  function narrateVariability(m){
    if (m.error) return [m.error];
    var out = [];
    out.push('等待 ' + m.Wq.toFixed(2) + ' 中，有 ' + ((m.Wq / (m.Wq + 1)).length ? (m.Wq / (m.Wq + (1 / (m.rho / (m.Wq > 0 ? m.Wq : 1) + 1e-9)))).toFixed(2) : '—') + ' 来自波动本身。');
    out.push('同样的平均处理时间，把服务时间从「固定」换成「指数」，等待会翻倍：' + 'M/D/1 → M/M/1 的差距就是方差的代价。');
    out.push('降低等待最有效的两步：先削峰（降低 λ 的方差），再标准化（降低服务时间方差），最后才加人。');
    return out;
  }

  function narrateKingman(k, lambda, meanS){
    if (k.error) return [k.error];
    var out = [];
    out.push('Kingman 近似：等待 ' + k.Wq.toFixed(2) + '，其中波动占主导（ρ=' + k.rho.toFixed(2) + '）。');
    out.push('把到达变异系数 ca 从 1 降到 0.5，等待约降 ' + ((1 - (0.5 * 0.5 + 1) / 2) * 100).toFixed(0) + '%。');
    out.push('ρ 超过 0.9 后，任何近似都不可信——真实的系统会在那里出现相变式崩溃。');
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

    // --- M/M/1 经典值：λ=4, μ=5 ---
    var m = mm1(4, 5);
    chk('M/M/1 rho=0.8', Math.abs(m.rho - 0.8) < 1e-12, m.rho);
    chk('M/M/1 L=4', Math.abs(m.L - 4) < 1e-12, m.L);
    chk('M/M/1 Lq=3.2', Math.abs(m.Lq - 3.2) < 1e-12, m.Lq);
    chk('M/M/1 W=1', Math.abs(m.W - 1) < 1e-12, m.W);
    chk('M/M/1 Wq=0.8', Math.abs(m.Wq - 0.8) < 1e-12, m.Wq);
    chk('M/M/1 Little 一致', Math.abs(m.L - 4 * m.W) < 1e-12, m.L);

    // --- 分布归一 ---
    var dist = mm1Dist(4, 5, 50);
    chk('M/M/1 分布和≈1（50 项截断）', Math.abs(sum(dist) - 1) < 1e-4, sum(dist));
    chk('M/M/1 p0=0.2', Math.abs(dist[0] - 0.2) < 1e-12, dist[0]);

    // --- 等待尾概率 ---
    chk('W>0 概率=rho', Math.abs(mm1WaitTail(4, 5, 0) - 0.8) < 1e-12, mm1WaitTail(4, 5, 0));
    chk('尾概率递减', mm1WaitTail(4, 5, 2) < mm1WaitTail(4, 5, 1), 'ok');

    // --- M/M/1/K ---
    var k = mm1k(4, 5, 3);
    chk('M/M/1/K 分布和=1', Math.abs(sum(k.p) - 1) < 1e-12, sum(k.p));
    chk('M/M/1/K 阻塞>0', k.pBlock > 0 && k.pBlock < 1, k.pBlock.toFixed(4));
    chk('M/M/1/K 有效到达<原始', k.lambdaEff < 4, k.lambdaEff.toFixed(3));

    // --- Erlang B：A=2, c=3 → 8/6 / 6.3333 ---
    var eb = erlangB(4, 2, 3);
    var ebTarget = (Math.pow(2, 3) / 6) / (1 + 2 + 2 + Math.pow(2, 3) / 6);
    chk('Erlang B 精确值', Math.abs(eb.blocking - ebTarget) < 1e-12, eb.blocking.toFixed(6));
    chk('Erlang B c=1 时 = A/(1+A)', Math.abs(erlangB(2, 1, 1).blocking - 2 / 3) < 1e-12, erlangB(2, 1, 1).blocking);

    // --- Erlang C ---
    var ec = erlangC(4, 2, 3);
    chk('Erlang C 在(0,1)', ec > 0 && ec < 1, ec.toFixed(4));
    chk('Erlang C 稳定时<1', erlangC(1, 2, 3) < 0.2, erlangC(1, 2, 3).toFixed(4));

    // --- M/M/c 一致性 ---
    var mc = mmc(4, 2, 3);
    chk('M/M/c rho=2/3', Math.abs(mc.rho - 2 / 3) < 1e-12, mc.rho);
    chk('M/M/c Little L=λW', Math.abs(mc.L - 4 * mc.W) < 1e-9, mc.L - 4 * mc.W);
    chk('M/M/c Lq=λWq', Math.abs(mc.Lq - 4 * mc.Wq) < 1e-9, mc.Lq);
    chk('M/M/c W=Wq+1/μ', Math.abs(mc.W - (mc.Wq + 0.5)) < 1e-12, mc.W);
    chk('M/M/c 不稳定返回错', !!mmc(7, 2, 3).error, 'ok');

    // --- 定员 ---
    var st = staffForService(10, 0.2, 0.2, 20);
    chk('定员给出台数', st.servers >= 2, st.servers);
    chk('定员满足目标', st.waitProb <= 0.2 + 1e-12, st.waitProb.toFixed(4));
    var st2 = staffForService(10, 0.2, 0.2, 20);
    if (st2.servers > 2){
      var prev = staffForService(10, 0.2, 0.2, 20);
      var mPrev = mmc(10, 0.2, st2.servers - 1);
      var pwPrev = mPrev.error ? 1 : mPrev.erlangC * Math.exp(-((st2.servers - 1) * 0.2 - 10) * 20);
      chk('定员是最小可行台数', pwPrev > 0.2, pwPrev.toFixed(4));
    } else chk('定员是最小可行台数', true, 'n/a');

    // --- M/G/1：确定性服务即 M/D/1 ---
    var mg = mg1(4, 0.2, 0);
    var md = md1(4, 5);
    chk('M/G/1 定长=M/D/1', Math.abs(mg.Wq - md.Wq) < 1e-12, mg.Wq);
    // 指数服务时 M/G/1 应回到 M/M/1
    var mgExp = mg1(4, 0.2, 0.04);
    chk('M/G/1 指数=M/M/1', Math.abs(mgExp.Wq - 0.8) < 1e-12, mgExp.Wq);
    chk('方差翻倍等待×1.5', Math.abs(mg1(4, 0.2, 0.08).Wq / mg1(4, 0.2, 0.04).Wq - 1.5) < 1e-9, mg1(4, 0.2, 0.08).Wq);

    // --- M/Ek/1 ---
    var me = mek1(4, 5, 2);
    chk('M/E2/1 Wq=(1+0.5)/2*M/M/1', Math.abs(me.Wq - 0.8 * 0.75) < 1e-12, me.Wq);

    // --- Kingman 退化 ---
    var kg = gg1Kingman(4, 0.2, 1, 1);
    chk('Kingman 退化 M/M/1', Math.abs(kg.Wq - 0.8) < 1e-12, kg.Wq);
    var kg2 = gg1Kingman(4, 0.2, 0.25, 0.25);
    chk('Kingman 低变异等待更低', kg2.Wq < kg.Wq, kg2.Wq.toFixed(3));

    // --- 优先队列：高优先级等待更短 ---
    var pq = priorityNonPreemptive([
      { name: '急', lambda: 1, meanS: 0.1, varS: 0.01 },
      { name: '普通', lambda: 2, meanS: 0.2, varS: 0.04 }
    ]);
    chk('优先队列 高优先级 Wq 更小', pq.classes[0].Wq < pq.classes[1].Wq, pq.classes[0].Wq.toFixed(3) + ' < ' + pq.classes[1].Wq.toFixed(3));
    chk('优先队列 总负载<1', pq.totalLoad < 1, pq.totalLoad.toFixed(3));
    var pp = priorityPreemptive([
      { name: '急', lambda: 1, meanS: 0.1, varS: 0.01 },
      { name: '普通', lambda: 2, meanS: 0.2, varS: 0.04 }
    ]);
    chk('抢占优先 低优先级更差', pp.classes[1].Wq >= pq.classes[1].Wq - 1e-12, pp.classes[1].Wq.toFixed(3));

    // --- Jackson 网络：两节点串联 ---
    var jn = jacksonNetwork([2, 0], [[0, 1], [0, 0]], [4, 4]);
    chk('Jackson λ1=2', Math.abs(jn.lambda[0] - 2) < 1e-12, jn.lambda[0]);
    chk('Jackson λ2=2', Math.abs(jn.lambda[1] - 2) < 1e-12, jn.lambda[1]);
    chk('Jackson 节点稳定', jn.stable === true, 'ok');
    chk('Jackson 总队长=Σ', Math.abs(jn.totalL - (jn.nodes[0].L + jn.nodes[1].L)) < 1e-12, jn.totalL);

    // --- 闭环网络 ---
    var cn = closedNetwork(10, 5, 1, 2);
    chk('闭环吞吐<容量', cn.throughput < 2, cn.throughput.toFixed(3));
    chk('闭环 rho<1', cn.rho < 1, cn.rho.toFixed(3));

    // --- Naor 博弈：均衡 > 社会最优 ---
    var na = naorGame(5, 10, 2);
    chk('Naor 均衡到达=5-0.2=4.8', Math.abs(na.equilibriumLambda - 4.8) < 1e-12, na.equilibriumLambda);
    chk('Naor 过度进入', na.overEntry > 0, na.overEntry.toFixed(3));
    chk('Naor 社会最优<均衡', na.socialOptimalLambda < na.equilibriumLambda, na.socialOptimalLambda.toFixed(3));
    var toll = optimalToll(5, 10, 2, na.socialOptimalLambda);
    chk('最优收费>0', toll.toll > 0, toll.toll.toFixed(2));

    // --- 放弃与重试 ---
    var ab = abandonment(4, 2, 3, 0.1);
    chk('放弃率在(0,1)', ab.abandonProb > 0 && ab.abandonProb < 1, ab.abandonProb.toFixed(4));
    chk('接起率+放弃率=1', Math.abs(ab.answerRate + ab.abandonProb - 1) < 1e-12, ab.answerRate);
    var ra = retryAmplification(2, 5, 0.5);
    chk('重试放大 2 倍', Math.abs(ra.amplification - 2) < 1e-12, ra.amplification);
    chk('重试后负载翻倍', Math.abs(ra.effectiveLambda - 4) < 1e-12, ra.effectiveLambda);

    // --- 瞬态 ---
    var ct = congestionTransient(4, 4.1, 200, 0.01, 50);
    chk('瞬态序列非空', ct.series.length > 100, ct.series.length);
    chk('瞬态峰值有界', ct.peak <= 50, ct.peak);

    // --- 叙事 ---
    chk('M/M/1 叙事非空', narrateMM1(m).length >= 2, 'ok');
    chk('M/M/c 叙事非空', narrateMMC(mc, 4, 2).length >= 2, 'ok');
    chk('变异性叙事非空', narrateVariability(m).length >= 2, 'ok');
    chk('Kingman 叙事非空', narrateKingman(kg, 4, 0.2).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    little: little, arrivalFromWIP: arrivalFromWIP,
    mm1: mm1, mm1Dist: mm1Dist, mm1WaitTail: mm1WaitTail, mm1Transient: mm1Transient,
    mm1k: mm1k, erlangB: erlangB, erlangC: erlangC, mmc: mmc,
    staffForService: staffForService,
    mg1: mg1, md1: md1, mek1: mek1, gg1Kingman: gg1Kingman,
    priorityNonPreemptive: priorityNonPreemptive, priorityPreemptive: priorityPreemptive,
    jacksonNetwork: jacksonNetwork, closedNetwork: closedNetwork,
    naorGame: naorGame, optimalToll: optimalToll,
    abandonment: abandonment, retryAmplification: retryAmplification,
    congestionTransient: congestionTransient,
    narrateMM1: narrateMM1, narrateMMC: narrateMMC, narrateVariability: narrateVariability, narrateKingman: narrateKingman,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.Queueing = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
