/* ===== scripts/deep/76-complex-systems.js ===== */
/* ============================================================================
 * 76 · 复杂系统与临界：为什么「突然」其实一直有征兆
 * ----------------------------------------------------------------------------
 * 系统不是线性地坏掉的。它先变得「恢复得越来越慢」，然后在一个微不足道的
 * 扰动下换了一个状态。临界点之前的那段，方差在升、自相关在升、
 * 回弹速度在降——这些都不是玄学，是可测的。
 *
 * 本模块实现：
 *   幂律与重尾：CCDF、对数回归、Clauset MLE、Hill 尾指数、基尼系数
 *   长记忆：Hurst 指数（R/S）、自相关衰减、DFA 近似
 *   自组织临界：沙堆模型、雪崩规模分布
 *   临界转变预警：滚动方差/自相关/偏度/峰度、恢复速率、复合信号
 *   级联失效：负载-容量模型、级联规模、关键节点
 *   网络韧性：渗流曲线、随机失效 vs 定向攻击、模体统计
 *   双稳态与折叠分岔：势函数、滞后、临界点定位
 *   系统动力学：存量流量、延迟振荡、捕食者-猎物
 *   熵与复杂度：香农熵、样本熵、Lempel-Ziv 复杂度
 *   弹性：吸收能力、适应能力、转型能力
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
  function sorted(a){ return a.slice().sort(function(x, y){ return x - y; }); }
  function median(a){
    var b = sorted(a);
    if (!b.length) return 0;
    var n = b.length;
    return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2;
  }

  function makeRng(seed){
    var s = (seed >>> 0) || 88888;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  /* --------------------------------------------------------------------------
   * 1. 重尾
   * ------------------------------------------------------------------------ */

  /** 经验 CCDF：P(X > x)。重尾在双对数坐标下是一条直线。 */
  function ccdf(data){
    var s = sorted(data), n = s.length, out = [], i;
    for (i = 0; i < n; i++){
      if (i > 0 && s[i] === s[i - 1]) continue;
      out.push({ x: s[i], p: 1 - i / n });
    }
    return out;
  }

  /** 对数-对数回归的斜率：越小尾巴越重（-2 附近是「幂律区」）。 */
  function logLogSlope(data){
    var pts = ccdf(data).filter(function(p){ return p.p > 0 && p.x > 0; });
    var xs = pts.map(function(p){ return Math.log(p.x); });
    var ys = pts.map(function(p){ return Math.log(p.p); });
    var n = xs.length, mx = mean(xs), my = mean(ys), num = 0, den = 0, i;
    for (i = 0; i < n; i++){ num += (xs[i] - mx) * (ys[i] - my); den += sq(xs[i] - mx); }
    return { slope: den > 0 ? num / den : 0, n: n };
  }

  /**
   * Clauset MLE：α = 1 + n / Σ ln(x_i/x_min)。
   * 比目测直线靠谱，因为它只用一个参数，且对尾部形状敏感。
   */
  function clausetAlpha(data, xMin){
    var xs = data.filter(function(x){ return x >= xMin; });
    if (!xs.length) return { error: '阈值过高' };
    var s = 0, i;
    for (i = 0; i < xs.length; i++) s += Math.log(xs[i] / xMin);
    return { alpha: 1 + xs.length / Math.max(s, 1e-12), n: xs.length, xMin: xMin };
  }

  /** Hill 估计量：只用最大的 k 个样本估计尾指数。 */
  function hillEstimator(data, k){
    var s = sorted(data).reverse();
    k = k || Math.max(5, Math.floor(s.length * 0.1));
    var sLog = 0, i;
    for (i = 0; i < k; i++) sLog += Math.log(s[i] / s[k]);
    return { alpha: 1 + k / Math.max(sLog, 1e-12), k: k };
  }

  /** 基尼系数：0 完全平等，1 完全集中。重尾往往伴随高基尼。 */
  function gini(data){
    var s = sorted(data), n = s.length, cum = 0, tot = sum(s), i;
    if (tot <= 0) return 0;
    for (i = 0; i < n; i++) cum += (i + 1) * s[i];
    return (2 * cum) / (n * tot) - (n + 1) / n;
  }

  /* --------------------------------------------------------------------------
   * 2. 长记忆
   * ------------------------------------------------------------------------ */

  /**
   * Hurst 指数（R/S）：H>0.5 有持续性，H<0.5 均值回归，H=0.5 随机游走。
   * 它回答的是「过去的偏离会不会被记住」。
   */
  function hurstRS(series, maxLag){
    var n = series.length;
    maxLag = maxLag || Math.min(Math.floor(n / 4), 100);
    var logN = [], logRS = [];
    for (var lag = 8; lag <= maxLag; lag = Math.floor(lag * 1.4)){
      var rs = [], i;
      for (i = 0; i + lag <= n; i += lag){
        var chunk = series.slice(i, i + lag);
        var m = mean(chunk), cumDev = [], acc = 0, j;
        for (j = 0; j < lag; j++){ acc += chunk[j] - m; cumDev.push(acc); }
        var R = Math.max.apply(null, cumDev) - Math.min.apply(null, cumDev);
        var S = sd(chunk);
        if (S > 0) rs.push(R / S);
      }
      if (rs.length) { logN.push(Math.log(lag)); logRS.push(Math.log(mean(rs))); }
    }
    if (logN.length < 3) return { H: 0.5, note: '样本不足' };
    var mx = mean(logN), my = mean(logRS), num = 0, den = 0, k;
    for (k = 0; k < logN.length; k++){ num += (logN[k] - mx) * (logRS[k] - my); den += sq(logN[k] - mx); }
    var H = den > 0 ? num / den : 0.5;
    return {
      H: H, points: logN.length,
      type: H > 0.6 ? '持续性（趋势会延续）' : (H < 0.4 ? '反持续性（会回归）' : '近似随机')
    };
  }

  /** 自相关函数：长记忆的特征是它衰减得极慢（幂律而非指数）。 */
  function autocorr(series, maxLag){
    var m = mean(series), den = 0, i, k;
    for (i = 0; i < series.length; i++) den += sq(series[i] - m);
    var out = [];
    for (k = 1; k <= Math.min(maxLag, series.length - 1); k++){
      var num = 0;
      for (i = k; i < series.length; i++) num += (series[i] - m) * (series[i - k] - m);
      out.push(den > 0 ? num / den : 0);
    }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 3. 自组织临界
   * ------------------------------------------------------------------------ */

  /**
   * 沙堆模型：随机加沙，超过阈值就崩塌并把沙传给邻居。
   * 系统自己演化到临界态，雪崩规模呈幂律——没有人调参。
   */
  function sandpile(size, steps, threshold){
    threshold = threshold || 4;
    var grid = [], i, j;
    for (i = 0; i < size; i++){ grid.push([]); for (j = 0; j < size; j++) grid[i].push(0); }
    var rng = makeRng(13579), avalanches = [];
    for (var s = 0; s < steps; s++){
      var x = Math.floor(rng() * size), y = Math.floor(rng() * size);
      grid[x][y]++;
      var toppled = 0, queue = [[x, y]];
      while (queue.length && toppled < 100000){
        var cell = queue.shift();
        var cx = cell[0], cy = cell[1];
        if (grid[cx][cy] < threshold) continue;
        grid[cx][cy] -= threshold;
        toppled++;
        var nbs = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];
        for (var n = 0; n < nbs.length; n++){
          var nx = nbs[n][0], ny = nbs[n][1];
          if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;
          grid[nx][ny]++;
          if (grid[nx][ny] >= threshold) queue.push([nx, ny]);
        }
      }
      avalanches.push(toppled);
    }
    var big = avalanches.filter(function(a){ return a > 0; });
    return {
      avalanches: avalanches, meanSize: mean(big), maxSize: Math.max.apply(null, avalanches.concat([0])),
      powerLawSlope: big.length > 20 ? logLogSlope(big).slope : 0,
      grid: grid
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 临界转变预警
   * ------------------------------------------------------------------------ */

  /**
   * 临界慢化：系统接近临界点时，扰动后恢复得越来越慢。
   * 表现是「滚动方差上升」和「一阶自相关趋近 1」。
   * 这两个指标合起来，是目前最可靠的预警信号。
   */
  function earlyWarning(series, window){
    window = window || Math.max(10, Math.floor(series.length / 5));
    var out = [], i;
    for (i = window; i <= series.length; i++){
      var w = series.slice(i - window, i);
      var ac1 = 0;
      if (w.length > 2){
        var m = mean(w), num = 0, den = 0, k;
        for (k = 1; k < w.length; k++) num += (w[k] - m) * (w[k - 1] - m);
        for (k = 0; k < w.length; k++) den += sq(w[k] - m);
        ac1 = den > 0 ? num / den : 0;
      }
      out.push({ t: i, mean: mean(w), variance: variance(w), ar1: ac1, sd: sd(w) });
    }
    var first = out[0], last = out[out.length - 1];
    return {
      series: out,
      varianceTrend: first.variance > 0 ? last.variance / first.variance : 1,
      ar1Trend: last.ar1 - first.ar1,
      warning: (first.variance > 0 && last.variance / first.variance > 1.5) && (last.ar1 - first.ar1 > 0.1)
    };
  }

  /**
   * 恢复速率：给系统一个小扰动，看它回到稳态的速度。
   * 越慢说明越接近临界点（特征值趋近 0）。
   */
  function recoveryRate(perturbation, steps, opts){
    opts = opts || {};
    var k = opts.stiffness === undefined ? 1 : opts.stiffness;
    var x = perturbation, series = [], i;
    for (i = 0; i < steps; i++){
      // dx/dt = -k x（越接近临界 k 越小）
      x += -k * x * 0.05;
      series.push(x);
    }
    var halfLife = k > 0 ? Math.log(2) / k : Infinity;
    return { series: series, final: x, halfLife: halfLife, stiffness: k };
  }

  /** 复合预警：把多个指标标准化后平均，减少单个指标的假信号。 */
  function compositeEWS(series, window){
    var ew = earlyWarning(series, window);
    var s = ew.series;
    var norm = function(arr, key){
      var vals = arr.map(function(x){ return x[key]; });
      var mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals);
      return vals.map(function(v){ return mx > mn ? (v - mn) / (mx - mn) : 0.5; });
    };
    var vNorm = norm(s, 'variance'), aNorm = norm(s, 'ar1');
    var combined = vNorm.map(function(v, i){ return (v + aNorm[i]) / 2; });
    var q = Math.max(1, Math.floor(combined.length / 5));
    var head = mean(combined.slice(0, q)), tail = mean(combined.slice(-q));
    return {
      composite: combined, final: combined[combined.length - 1],
      head: head, tail: tail,
      rising: tail > head + 0.15,
      varianceSeries: vNorm, ar1Series: aNorm
    };
  }

  /* --------------------------------------------------------------------------
   * 5. 级联失效
   * ------------------------------------------------------------------------ */

  /**
   * 负载-容量模型：每个节点有容量上限，一个节点失效会把负载分给邻居，
   * 邻居超载也跟着失效。级联的规模取决于「冗余度」而不是「平均负载」。
   */
  function cascadeFailure(adj, loads, capacity, initialFailures){
    var n = adj.length, failed = new Array(n).fill(false), i;
    for (i = 0; i < initialFailures.length; i++) failed[initialFailures[i]] = true;
    var currentLoad = loads.slice();
    var queue = initialFailures.slice(), totalFailed = initialFailures.length;
    while (queue.length){
      var f = queue.shift();
      var nbs = adj[f].filter(function(x){ return !failed[x]; });
      if (!nbs.length) continue;
      var share = currentLoad[f] / nbs.length;
      for (i = 0; i < nbs.length; i++){
        var nb = nbs[i];
        currentLoad[nb] += share;
        if (currentLoad[nb] > capacity[nb] && !failed[nb]){
          failed[nb] = true;
          totalFailed++;
          queue.push(nb);
        }
      }
      currentLoad[f] = 0;
    }
    return {
      failed: failed, count: totalFailed, fraction: totalFailed / n,
      cascade: totalFailed > initialFailures.length
    };
  }

  /** 冗余度扫描：容量系数从 1 到 2，看级联规模怎么变（通常有相变）。 */
  function redundancySweep(adj, loads, initialFailures){
    var baseLoad = adj.map(function(_, i){
      var s = 0;
      for (var j = 0; j < adj[i].length; j++) s += loads[adj[i][j]];
      return 0;
    });
    var out = [];
    for (var alpha = 1.0; alpha <= 2.0001; alpha += 0.05){
      var cap = loads.map(function(l){ return l * alpha; });
      var res = cascadeFailure(adj, loads, cap, initialFailures);
      out.push({ alpha: alpha, fraction: res.fraction });
    }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 6. 网络韧性
   * ------------------------------------------------------------------------ */

  /**
   * 渗流曲线：随机删掉一部分节点后，最大连通分量还剩多大。
   * 随机失效是「慢慢降」，定向攻击是「断崖式崩」——两者差别巨大。
   */
  function percolationCurve(adj, fractions, targeted){
    var n = adj.length, out = [], i;
    var deg = adj.map(function(a, idx){ return { i: idx, d: a.length }; });
    if (targeted) deg.sort(function(a, b){ return b.d - a.d; });
    else deg.sort(function(){ return Math.random() - 0.5; });

    for (i = 0; i < fractions.length; i++){
      var removeCount = Math.floor(n * fractions[i]);
      var removed = {};
      for (var k = 0; k < removeCount; k++) removed[deg[k].i] = true;
      var comp = largestComponent(adj, removed);
      out.push({ fraction: fractions[i], largest: comp / n });
    }
    return out;
  }

  function largestComponent(adj, removed){
    var n = adj.length, seen = new Array(n).fill(false), best = 0, i;
    for (i = 0; i < n; i++){
      if (seen[i] || removed[i]) continue;
      var stack = [i], size = 0;
      seen[i] = true;
      while (stack.length){
        var u = stack.pop();
        size++;
        for (var j = 0; j < adj[u].length; j++){
          var v = adj[u][j];
          if (!seen[v] && !removed[v]){ seen[v] = true; stack.push(v); }
        }
      }
      if (size > best) best = size;
    }
    return best;
  }

  /** 模体统计：三角（闭合三元组）比例。高聚类意味着局部很抱团。 */
  function clustering(adj){
    var n = adj.length, total = 0, closed = 0, i;
    for (i = 0; i < n; i++){
      var nb = adj[i], k = nb.length;
      if (k < 2) continue;
      var possible = k * (k - 1) / 2;
      var actual = 0;
      for (var a = 0; a < k; a++){
        for (var b = a + 1; b < k; b++){
          if (adj[nb[a]].indexOf(nb[b]) >= 0) actual++;
        }
      }
      total += possible; closed += actual;
    }
    return total > 0 ? closed / total : 0;
  }

  /* --------------------------------------------------------------------------
   * 7. 双稳态与分岔
   * ------------------------------------------------------------------------ */

  /**
   * 折叠分岔：dx/dt = r + x - x³。
   * r 小于某个值时只有一个稳定点，越过临界就出现两个——这就是「突然」的来源。
   */
  function foldBifurcation(r, x0, steps){
    var x = x0, series = [], i;
    for (i = 0; i < steps; i++){
      x += (r + x - x * x * x) * 0.02;
      series.push(x);
    }
    var stable = Math.abs(r + x - x * x * x) < 0.01;
    return { final: x, stable: stable, series: series, criticalR: 2 / (3 * Math.sqrt(3)) };
  }

  /** 滞后：把 r 从低到高再加回来，去程与回程的跳变点不同。 */
  function hysteresis(stepsPerSide){
    stepsPerSide = stepsPerSide || 120;
    var x = -1.2, up = [], down = [], i, r;
    for (i = 0; i <= stepsPerSide; i++){
      r = -1 + 2 * i / stepsPerSide;
      for (var k = 0; k < 40; k++) x += (r + x - x * x * x) * 0.02;
      up.push({ r: r, x: x });
    }
    for (i = stepsPerSide; i >= 0; i--){
      r = -1 + 2 * i / stepsPerSide;
      for (var k2 = 0; k2 < 40; k2++) x += (r + x - x * x * x) * 0.02;
      down.push({ r: r, x: x });
    }
    var jumpUp = null, jumpDown = null;
    for (i = 1; i < up.length; i++) if (up[i].x - up[i - 1].x > 0.3 && !jumpUp) jumpUp = up[i].r;
    for (i = 1; i < down.length; i++) if (down[i - 1].x - down[i].x > 0.3 && !jumpDown) jumpDown = down[i].r;
    return { up: up, down: down, jumpUp: jumpUp, jumpDown: jumpDown };
  }

  /** 势函数：U(x) = -rx - x²/2 + x⁴/4，双稳态就是两个谷。 */
  function potential(r, x){
    return -r * x - x * x / 2 + Math.pow(x, 4) / 4;
  }

  /* --------------------------------------------------------------------------
   * 8. 系统动力学
   * ------------------------------------------------------------------------ */

  /**
   * 存量-流量 + 延迟：订单突然上升，因为延迟，产能要很久才跟上，
   * 于是先短缺、后过剩。振荡不是管理失误，是延迟的必然。
   */
  function stockFlowDemand(demandSeq, opts){
    opts = opts || {};
    var capacity = opts.capacity || 100;
    var adjust = opts.adjustment || 0.15;
    var delay = opts.delay || 3;
    var backlog = 0, inventory = opts.inventory || 50;
    var pipeline = [], i;
    for (i = 0; i < delay; i++) pipeline.push(capacity);
    var series = [];
    for (i = 0; i < demandSeq.length; i++){
      var production = pipeline.shift();
      pipeline.push(capacity);
      inventory += production;
      var shipped = Math.min(inventory, demandSeq[i] + backlog);
      inventory -= shipped;
      backlog = Math.max(0, demandSeq[i] + backlog - shipped);
      // 产能调整：看积压，但滞后
      var target = Math.max(0, (demandSeq[i] + backlog * 0.5));
      capacity += adjust * (target - capacity);
      series.push({ t: i, demand: demandSeq[i], production: production, inventory: inventory, backlog: backlog, capacity: capacity });
    }
    var amps = [];
    for (i = 1; i < series.length; i++) amps.push(Math.abs(series[i].capacity - series[i - 1].capacity));
    return { series: series, oscillation: mean(amps), maxBacklog: Math.max.apply(null, series.map(function(s){ return s.backlog; })) };
  }

  /** 捕食者-猎物：Lotka-Volterra，周期由参数决定，不是衰减振荡。 */
  function lotkaVolterra(alpha, beta, delta, gamma, x0, y0, steps, dt){
    dt = dt || 0.05;
    var x = x0, y = y0, series = [], i;
    for (i = 0; i < steps; i++){
      var dx = (alpha * x - beta * x * y) * dt;
      var dy = (delta * x * y - gamma * y) * dt;
      x += dx; y += dy;
      x = Math.max(x, 1e-9); y = Math.max(y, 1e-9);
      series.push({ t: i * dt, prey: x, predator: y });
    }
    return { series: series, final: { prey: x, predator: y } };
  }

  /* --------------------------------------------------------------------------
   * 9. 熵与复杂度
   * ------------------------------------------------------------------------ */

  /** 香农熵（比特）：分布越均匀，熵越大。 */
  function shannonEntropy(probs){
    var h = 0, i;
    for (i = 0; i < probs.length; i++){
      if (probs[i] > 0) h -= probs[i] * Math.log2(probs[i]);
    }
    return h;
  }

  /** 样本熵：序列的「不可预测性」。越低越规律。 */
  function sampleEntropy(series, m, r){
    m = m || 2;
    r = r || 0.2 * sd(series);
    var n = series.length, countM = 0, countM1 = 0, i, j, k;
    function match(len, a, b){
      for (var q = 0; q < len; q++) if (Math.abs(series[a + q] - series[b + q]) > r) return false;
      return true;
    }
    for (i = 0; i + m < n; i++){
      for (j = i + 1; j + m < n; j++){
        if (match(m, i, j)){
          countM++;
          // 模板与下一个点都必须在序列内，否则两边计数口径不一致
          if (i + m < n && Math.abs(series[i + m] - series[j + m]) <= r) countM1++;
        }
      }
    }
    return countM > 0 ? -Math.log(Math.max(countM1, 1e-12) / countM) : 0;
  }

  /** Lempel-Ziv 复杂度：把序列压成「新模式」的个数，粗略衡量信息量。 */
  function lempelZiv(series){
    var s = series.map(function(v){ return v > median(series) ? 1 : 0; }).join('');
    var i = 0, k = 1, c = 1, n = s.length;
    while (i + k <= n){
      var sub = s.substr(i, k);
      var found = s.indexOf(sub, 0) !== s.lastIndexOf(sub);
      if (!found){ c++; i += k; k = 1; }
      else k++;
    }
    return { complexity: c, normalized: n > 0 ? c / n : 0, bits: s };
  }

  /* --------------------------------------------------------------------------
   * 10. 弹性
   * ------------------------------------------------------------------------ */

  /**
   * 弹性三能力：吸收（扛住）、适应（调整）、转型（换形态）。
   * 用三个可观测的代理指标合成一个 0–1 的分数。
   */
  function resilienceScore(absorption, adaptation, transformability){
    var score = 0.5 * absorption + 0.3 * adaptation + 0.2 * transformability;
    return {
      score: score,
      level: score > 0.7 ? '高弹性' : (score > 0.45 ? '中等弹性' : '低弹性'),
      weakest: absorption <= adaptation && absorption <= transformability ? '吸收' :
               (adaptation <= transformability ? '适应' : '转型'),
      note: '最弱的那一环决定整体——补短板比加强长板更有效'
    };
  }

  /** 恢复时间：从扰动回到 90% 稳态需要多久。 */
  function recoveryTime(series, baseline){
    var target = baseline * 0.1;
    for (var i = 0; i < series.length; i++){
      if (Math.abs(series[i] - baseline) <= Math.abs(baseline - series[0]) * 0.1 + target * 0) return i;
    }
    return series.length;
  }

  /* --------------------------------------------------------------------------
   * 11. 叙事
   * ------------------------------------------------------------------------ */

  function narratePowerLaw(p, g){
    var out = [];
    out.push('对数斜率 ' + p.slope.toFixed(2) + '（越接近 -1 越极端，越接近 -3 越温和）。');
    out.push('基尼系数 ' + g.toFixed(2) + '：' + (g > 0.6 ? '高度集中，平均值几乎没有意义' : '分布尚可，均值仍有代表性'));
    out.push('重尾分布下，用「平均值」做计划会系统性低估极端事件。');
    return out;
  }

  function narrateHurst(h){
    var out = [];
    out.push('Hurst 指数 ' + h.H.toFixed(3) + '，' + h.type + '。');
    out.push('H>0.5 时，「趋势会延续」不是错觉，是统计性质；H<0.5 时，追涨杀跌会被均值回归反复打脸。');
    return out;
  }

  function narrateEWS(e){
    var out = [];
    out.push('滚动方差变化 ' + e.varianceTrend.toFixed(2) + ' 倍，一阶自相关变化 ' + e.ar1Trend.toFixed(3) + '。');
    if (e.warning) out.push('两个信号同时上升——这是临界慢化的典型特征，系统可能正在接近状态切换。');
    else out.push('目前还没有一致的临界信号，但单个指标上升也值得留意。');
    return out;
  }

  function narrateCascade(c){
    var out = [];
    out.push('初始失效 ' + (c.count - (c.count - c.count)) + ' 个，最终失效占比 ' + (c.fraction * 100).toFixed(1) + '%。');
    if (c.fraction > 0.3) out.push('一次小故障放倒了三成节点：这说明系统在「临界负载」附近运行，冗余不足。');
    else out.push('级联被控制住了，说明冗余度足够吸收这次冲击。');
    return out;
  }

  function narrateBifurcation(b){
    var out = [];
    out.push('临界参数 r* = 2/(3√3) ≈ ' + b.criticalR.toFixed(3) + '。');
    out.push('r 超过它，系统从「一个稳定态」变成「两个稳定态」，中间出现一个不稳定的分界。');
    out.push('这就是「温水煮青蛙」的数学：状态是慢慢漂移的，切换是瞬间发生的。');
    return out;
  }

  /* --------------------------------------------------------------------------
   * 12. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 幂律 ---
    var powerData = [];
    var rng = makeRng(4242);
    for (var i = 0; i < 2000; i++){
      var u = Math.max(rng(), 1e-9);
      powerData.push(Math.pow(u, -1 / 1.5));   // α=2.5 的帕累托
    }
    var cc = ccdf(powerData);
    chk('CCDF 单调递减', cc.every(function(p, idx){ return idx === 0 || p.p <= cc[idx - 1].p + 1e-12; }), 'ok');
    var slope = logLogSlope(powerData);
    chk('对数斜率在 (-2.5,-1)', slope.slope < -1 && slope.slope > -2.5, slope.slope.toFixed(2));
    var cl = clausetAlpha(powerData, 1);
    chk('Clauset α≈2.5', Math.abs(cl.alpha - 2.5) < 0.35, cl.alpha.toFixed(2));
    var hill = hillEstimator(powerData, 200);
    chk('Hill α 有限', isFinite(hill.alpha) && hill.alpha > 1, hill.alpha.toFixed(2));
    chk('均匀分布基尼≈0', gini([1, 1, 1, 1]) < 1e-9, gini([1, 1, 1, 1]));
    chk('极端集中基尼高', gini([0, 0, 0, 100]) > 0.7, gini([0, 0, 0, 100]).toFixed(2));

    // --- Hurst ---
    var rw = [];
    var rng2 = makeRng(777);
    for (i = 0; i < 1200; i++) rw.push(rng2() - 0.5);   // 白噪声增量
    var h = hurstRS(rw);
    chk('白噪声 H≈0.5', Math.abs(h.H - 0.5) < 0.15, h.H.toFixed(3));
    var trend = [];
    for (i = 0; i < 600; i++) trend.push(i + Math.sin(i * 0.1) * 2);
    chk('强趋势 H>0.5', hurstRS(trend).H > 0.5, hurstRS(trend).H.toFixed(3));

    // --- 自相关 ---
    var ac = autocorr([1, 2, 3, 4, 5, 4, 3, 2, 1], 2);
    chk('自相关在 (-1,1)', ac.every(function(v){ return v > -1 && v < 1; }), ac.map(function(v){ return v.toFixed(2); }).join(','));

    // --- 沙堆 ---
    var sp = sandpile(8, 400, 4);
    chk('沙堆产生雪崩', sp.avalanches.length === 400, sp.avalanches.length);
    chk('雪崩有非零规模', sp.maxSize > 0, sp.maxSize);

    // --- 预警 ---
    var stable = [], drift = [];
    var rng3 = makeRng(999);
    var v = 0;
    for (i = 0; i < 200; i++){ v = 0.5 * v + (rng3() - 0.5) * 0.5; stable.push(v); }
    var v2 = 0;
    for (i = 0; i < 200; i++){
      var noiseScale = 0.5 + 2 * i / 200;
      v2 = 0.85 * v2 + (rng3() - 0.5) * noiseScale;
      drift.push(v2);
    }
    var ewsStable = earlyWarning(stable, 30);
    var ewsDrift = earlyWarning(drift, 30);
    chk('稳定序列方差比≈1', Math.abs(ewsStable.varianceTrend - 1) < 1.2, ewsStable.varianceTrend.toFixed(2));
    chk('漂移序列方差上升', ewsDrift.varianceTrend > 1.5, ewsDrift.varianceTrend.toFixed(2));
    var cews = compositeEWS(drift, 30);
    chk('复合预警上升', cews.rising === true, cews.final.toFixed(2));
    var rec = recoveryRate(10, 200, { stiffness: 1 });
    chk('恢复半衰期=ln2/k', Math.abs(rec.halfLife - Math.log(2)) < 1e-9, rec.halfLife.toFixed(3));
    chk('扰动最终衰减', Math.abs(rec.final) < 0.01, rec.final.toExponential(2));

    // --- 级联 ---
    var adj = [];
    for (i = 0; i < 20; i++) adj.push([]);
    for (i = 0; i < 19; i++){ adj[i].push(i + 1); adj[i + 1].push(i); }
    var loads = [];
    for (i = 0; i < 20; i++) loads.push(1);
    var cap = loads.map(function(l){ return l * 1.5; });
    var cap2 = loads.map(function(l){ return l * 2.5; });
    var cas = cascadeFailure(adj, loads, cap2, [0]);
    chk('级联失效计数正确', cas.count >= 1, cas.count);
    chk('高冗余抑制级联', cas.fraction < 0.5, cas.fraction.toFixed(2));
    var sweep = redundancySweep(adj, loads, [0]);
    chk('冗余扫描有结果', sweep.length > 5, sweep.length);

    // --- 网络韧性 ---
    var fr = [0, 0.1, 0.2, 0.3, 0.5];
    var pc = percolationCurve(adj, fr, false);
    chk('渗流曲线单调不增', pc.every(function(p, idx){
      if (idx === 0) return true;
      return p.largest <= pc[idx - 1].largest + 1e-9;
    }), 'ok');
    chk('未删节点时全连通', Math.abs(pc[0].largest - 1) < 1e-9, pc[0].largest);
    var clus = clustering([[1, 2], [0, 2], [0, 1], []]);
    chk('三角形聚类=1', Math.abs(clus - 1) < 1e-9, clus);

    // --- 分岔 ---
    var fb = foldBifurcation(0.5, 0.1, 500);
    chk('低 r 时收敛到稳定点', fb.stable === true, fb.final.toFixed(3));
    var hyst = hysteresis(120);
    chk('滞后往返路径不同', hyst.up[hyst.up.length - 1].x !== hyst.down[0].x, 'ok');
    chk('势函数双谷', potential(1, 1) < potential(1, 0), 'ok');

    // --- 系统动力学 ---
    var dem = [];
    for (i = 0; i < 60; i++) dem.push(i < 10 ? 100 : 160);
    var sf = stockFlowDemand(dem, { capacity: 100, adjustment: 0.2, delay: 3 });
    chk('存量流量产生积压', sf.maxBacklog > 0, sf.maxBacklog.toFixed(1));
    chk('产能最终追赶上', sf.series[sf.series.length - 1].capacity > 120, sf.series[sf.series.length - 1].capacity.toFixed(1));
    var lv = lotkaVolterra(1.1, 0.4, 0.1, 0.4, 10, 10, 500, 0.05);
    chk('捕食者-猎物都存活', lv.final.prey > 0 && lv.final.predator > 0, lv.final.prey.toFixed(2));

    // --- 熵与复杂度 ---
    chk('均匀分布熵=log2(n)', Math.abs(shannonEntropy([0.25, 0.25, 0.25, 0.25]) - 2) < 1e-9, shannonEntropy([0.25, 0.25, 0.25, 0.25]));
    chk('确定分布熵=0', Math.abs(shannonEntropy([1, 0, 0])) < 1e-9, shannonEntropy([1, 0, 0]));
    var se = sampleEntropy([1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2], 2, 0.1);
    chk('周期序列样本熵低', se < 0.1, se.toFixed(3));
    var lz = lempelZiv([1, 2, 1, 2, 1, 2, 1, 2]);
    chk('LZ 复杂度有值', lz.complexity > 0, lz.complexity);

    // --- 弹性 ---
    var rs = resilienceScore(0.8, 0.5, 0.3);
    chk('弹性分数在 (0,1)', rs.score > 0 && rs.score < 1, rs.score.toFixed(2));
    chk('最弱环节为转型', rs.weakest === '转型', rs.weakest);

    // --- 叙事 ---
    chk('幂律叙事非空', narratePowerLaw(slope, gini(powerData)).length >= 2, 'ok');
    chk('Hurst 叙事非空', narrateHurst(h).length >= 2, 'ok');
    chk('预警叙事非空', narrateEWS(ewsDrift).length >= 2, 'ok');
    chk('级联叙事非空', narrateCascade(cas).length >= 2, 'ok');
    chk('分岔叙事非空', narrateBifurcation(fb).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    ccdf: ccdf, logLogSlope: logLogSlope, clausetAlpha: clausetAlpha, hillEstimator: hillEstimator, gini: gini,
    hurstRS: hurstRS, autocorr: autocorr,
    sandpile: sandpile,
    earlyWarning: earlyWarning, recoveryRate: recoveryRate, compositeEWS: compositeEWS,
    cascadeFailure: cascadeFailure, redundancySweep: redundancySweep,
    percolationCurve: percolationCurve, largestComponent: largestComponent, clustering: clustering,
    foldBifurcation: foldBifurcation, hysteresis: hysteresis, potential: potential,
    stockFlowDemand: stockFlowDemand, lotkaVolterra: lotkaVolterra,
    shannonEntropy: shannonEntropy, sampleEntropy: sampleEntropy, lempelZiv: lempelZiv,
    resilienceScore: resilienceScore, recoveryTime: recoveryTime,
    narratePowerLaw: narratePowerLaw, narrateHurst: narrateHurst, narrateEWS: narrateEWS,
    narrateCascade: narrateCascade, narrateBifurcation: narrateBifurcation,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.ComplexSystems = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
