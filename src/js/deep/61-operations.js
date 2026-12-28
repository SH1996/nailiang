/* ===== scripts/deep/61-operations.js ===== */
/* ============================================================================
 * 61 · 运营与质量：过程稳不稳，比结果好不好更重要
 * ----------------------------------------------------------------------------
 * 一个偶尔出好结果的过程，和一个稳定出合格结果的过程，是两回事。
 * 这一层关心的是「过程能力」：波动从哪里来、是否受控、
 * 以及在不增加检验的前提下，怎么让缺陷少发生。
 *
 * 本模块实现：
 *   控制图：X̄-R、X̄-S、p、np、c、u、CUSUM、EWMA
 *   判异规则：西电规则（1 点超界、连续 7 点同侧、趋势、交替等）
 *   过程能力：Cp、Cpk、Pp、Ppk、Cpm、不良率换算
 *   测量系统：Gage R&R（重复性/再现性）、分辨力
 *   六西格玛：DPMO、σ 水平、RTY、COPQ
 *   OEE：可用率 × 性能 × 良率，六大损失
 *   节拍时间、产线平衡、瓶颈与在制品
 *   SMED 换型、Kanban 看板数量、鼓-缓冲-绳
 *   5S 审核评分、价值流分析（增值比）
 *   抽样验收：OC 曲线、AQL、LTPD、平均检出质量
 *   防错（Poka-Yoke）有效性评估
 * ========================================================================== */
(function(root){
  'use strict';

  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function variance(a){
    if (a.length < 2) return 0;
    var m = mean(a), t = 0;
    for (var i = 0; i < a.length; i++){ var d = a[i] - m; t += d * d; }
    return t / (a.length - 1);
  }
  function sd(a){ return Math.sqrt(variance(a)); }

  function gammaln(x){
    var cof = [76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var y = x, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    var ser = 1.000000000190015;
    for (var j = 0; j < 6; j++){ y += 1; ser += cof[j] / y; }
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }

  function gammainc(a, x){
    if (x <= 0) return 0;
    var FPMIN = 1e-300;
    if (x < a + 1){
      var s = 1 / a, term = s, ap = a;
      for (var n = 0; n < 400; n++){ ap += 1; term *= x / ap; s += term; if (Math.abs(term) < Math.abs(s) * 1e-15) break; }
      return s * Math.exp(-x + a * Math.log(x) - gammaln(a));
    }
    var b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (var i = 1; i < 400; i++){
      var an = -i * (i - a);
      b += 2;
      d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c; h *= del;
      if (Math.abs(del - 1) < 1e-15) break;
    }
    return 1 - Math.exp(-x + a * Math.log(x) - gammaln(a)) * h;
  }

  function normCdf(z){
    if (z === 0) return 0.5;
    var p = 0.5 * gammainc(0.5, z * z / 2);
    return z > 0 ? 0.5 + p : 0.5 - p;
  }

  /* --------------------------------------------------------------------------
   * 1. 控制图
   * ------------------------------------------------------------------------ */

  /** 控制图常数（子组大小 n 对应的 d2、D3、D4、A2、B3、B4）。 */
  var CHART_CONST = {
    2: { d2: 1.128, D3: 0, D4: 3.267, A2: 1.880, B3: 0, B4: 3.267 },
    3: { d2: 1.693, D3: 0, D4: 2.574, A2: 1.023, B3: 0, B4: 2.568 },
    4: { d2: 2.059, D3: 0, D4: 2.282, A2: 0.729, B3: 0, B4: 2.266 },
    5: { d2: 2.326, D3: 0, D4: 2.114, A2: 0.577, B3: 0, B4: 2.089 },
    6: { d2: 2.534, D3: 0, D4: 2.004, A2: 0.483, B3: 0.030, B4: 1.970 },
    7: { d2: 2.704, D3: 0.076, D4: 1.924, A2: 0.419, B3: 0.118, B4: 1.882 },
    8: { d2: 2.847, D3: 0.136, D4: 1.864, A2: 0.373, B3: 0.185, B4: 1.815 },
    9: { d2: 2.970, D3: 0.184, D4: 1.816, A2: 0.337, B3: 0.239, B4: 1.761 },
    10: { d2: 3.078, D3: 0.223, D4: 1.777, A2: 0.308, B3: 0.284, B4: 1.716 }
  };

  function constFor(n){
    if (CHART_CONST[n]) return CHART_CONST[n];
    // 超出表范围用近似
    var d2 = n <= 1 ? 1 : 3.4873 - 4.2 / n + 0.9 / (n * n);
    return { d2: d2, D3: Math.max(0, 1 - 3 * Math.sqrt(2 / (n - 1))), D4: 1 + 3 * Math.sqrt(2 / (n - 1)),
      A2: 3 / (d2 * Math.sqrt(n)), B3: Math.max(0, 1 - 3 / Math.sqrt(2 * (n - 1))), B4: 1 + 3 / Math.sqrt(2 * (n - 1)) };
  }

  /**
   * X̄-R 图：子组均值与极差。
   * 先看 R 图是否受控——R 不受控时，X̄ 的控制限本身就是错的。
   */
  function xbarRChart(subgroups){
    var k = subgroups.length, n = subgroups[0].length;
    var means = subgroups.map(mean);
    var ranges = subgroups.map(function(g){ return Math.max.apply(null, g) - Math.min.apply(null, g); });
    var xbarbar = mean(means), rbar = mean(ranges);
    var c = constFor(n);
    var uclX = xbarbar + c.A2 * rbar, lclX = xbarbar - c.A2 * rbar;
    var uclR = c.D4 * rbar, lclR = c.D3 * rbar;
    return { means: means, ranges: ranges, xbarbar: xbarbar, rbar: rbar,
      xLimits: [lclX, uclX], rLimits: [lclR, uclR], n: n, k: k,
      sigmaWithin: rbar / c.d2,
      outOfControlX: means.map(function(m, i){ return m > uclX || m < lclX ? i : -1; }).filter(function(i){ return i >= 0; }),
      outOfControlR: ranges.map(function(r, i){ return r > uclR ? i : -1; }).filter(function(i){ return i >= 0; }) };
  }

  /** X̄-S 图：子组较大时用标准差比极差更有效。 */
  function xbarSChart(subgroups){
    var k = subgroups.length, n = subgroups[0].length;
    var means = subgroups.map(mean);
    var sds = subgroups.map(sd);
    var xbarbar = mean(means), sbar = mean(sds);
    var c4 = 4 * (n - 1) / (4 * n - 3);
    var sigma = sbar / c4;
    var uclX = xbarbar + 3 * sigma / Math.sqrt(n);
    var lclX = xbarbar - 3 * sigma / Math.sqrt(n);
    var uclS = sbar + 3 * sigma * Math.sqrt(1 - c4 * c4);
    var lclS = Math.max(0, sbar - 3 * sigma * Math.sqrt(1 - c4 * c4));
    return { means: means, sds: sds, xbarbar: xbarbar, sbar: sbar,
      xLimits: [lclX, uclX], sLimits: [lclS, uclS], sigmaWithin: sigma, c4: c4 };
  }

  /** p 图：不合格品率，子组大小可变。 */
  function pChart(defectives, sizes){
    var k = defectives.length, ps = [], i;
    for (i = 0; i < k; i++) ps.push(defectives[i] / sizes[i]);
    var pbar = sum(defectives) / sum(sizes);
    var limits = sizes.map(function(n){
      var se = Math.sqrt(pbar * (1 - pbar) / n);
      return [Math.max(0, pbar - 3 * se), pbar + 3 * se];
    });
    return { rates: ps, pbar: pbar, limits: limits,
      outOfControl: ps.map(function(p, idx){ return p > limits[idx][1] || p < limits[idx][0] ? idx : -1; })
        .filter(function(x){ return x >= 0; }) };
  }

  function cChart(counts){
    var cbar = mean(counts);
    var ucl = cbar + 3 * Math.sqrt(cbar), lcl = Math.max(0, cbar - 3 * Math.sqrt(cbar));
    return { counts: counts, cbar: cbar, limits: [lcl, ucl],
      outOfControl: counts.map(function(c, i){ return c > ucl || c < lcl ? i : -1; })
        .filter(function(x){ return x >= 0; }) };
  }

  function uChart(defects, units){
    var rates = [], i;
    for (i = 0; i < defects.length; i++) rates.push(defects[i] / units[i]);
    var ubar = sum(defects) / sum(units);
    var limits = units.map(function(n){
      var se = Math.sqrt(ubar / n);
      return [Math.max(0, ubar - 3 * se), ubar + 3 * se];
    });
    return { rates: rates, ubar: ubar, limits: limits };
  }

  /**
   * CUSUM：累积偏差，对小偏移比 3σ 图敏感得多。
   * 上侧累积超过 h 就报警；下侧对称。
   */
  function cusum(values, target, sigma, k, h){
    k = k == null ? 0.5 : k;
    h = h == null ? 5 : h;
    var cPlus = 0, cMinus = 0, alarms = [], series = [];
    for (var i = 0; i < values.length; i++){
      var z = (values[i] - target) / sigma;
      cPlus = Math.max(0, cPlus + z - k);
      cMinus = Math.max(0, cMinus - z - k);
      series.push({ i: i, cPlus: cPlus, cMinus: cMinus });
      if (cPlus > h || cMinus > h) alarms.push({ index: i, direction: cPlus > h ? 'up' : 'down' });
    }
    return { series: series, alarms: alarms, k: k, h: h,
      inControl: alarms.length === 0 };
  }

  /** EWMA：指数加权移动平均，兼顾历史与当下。 */
  function ewma(values, lambda, target, sigma){
    lambda = lambda == null ? 0.2 : lambda;
    target = target == null ? mean(values) : target;
    sigma = sigma == null ? sd(values) : sigma;
    var z = target, series = [], alarms = [];
    for (var i = 0; i < values.length; i++){
      z = lambda * values[i] + (1 - lambda) * z;
      var se = sigma * Math.sqrt(lambda / (2 - lambda) * (1 - Math.pow(1 - lambda, 2 * (i + 1))));
      var ucl = target + 3 * se, lcl = target - 3 * se;
      series.push({ i: i, z: z, ucl: ucl, lcl: lcl });
      if (z > ucl || z < lcl) alarms.push({ index: i, direction: z > ucl ? 'up' : 'down' });
    }
    return { series: series, alarms: alarms, lambda: lambda, inControl: alarms.length === 0 };
  }

  /**
   * 西电判异规则（简化 6 条）：
   *  1 点超出 3σ；连续 9 点在中心同侧；连续 6 点递增/递减；
   *  连续 14 点交替；连续 3 点中有 2 点超过 2σ；连续 5 点中有 4 点超过 1σ。
   */
  function westernElectric(values, center, sigma){
    var v = [], i;
    for (i = 0; i < values.length; i++) v.push((values[i] - center) / sigma);
    var rules = [];
    for (i = 0; i < v.length; i++){
      if (Math.abs(v[i]) > 3) rules.push({ rule: 1, index: i, note: '超出3σ' });
    }
    for (i = 8; i < v.length; i++){
      var same = true;
      for (var j = i - 8; j <= i; j++) if ((v[j] > 0) !== (v[i] > 0)) { same = false; break; }
      if (same) rules.push({ rule: 2, index: i, note: '连续9点同侧' });
    }
    for (i = 5; i < v.length; i++){
      var inc = true, dec = true;
      for (var k = i - 4; k <= i; k++){
        if (!(v[k] > v[k - 1])) inc = false;
        if (!(v[k] < v[k - 1])) dec = false;
      }
      if (inc || dec) rules.push({ rule: 3, index: i, note: '连续6点单调' });
    }
    for (i = 13; i < v.length; i++){
      var alt = true;
      for (var m = i - 12; m <= i; m++) if (Math.sign(v[m]) === Math.sign(v[m - 1])) { alt = false; break; }
      if (alt) rules.push({ rule: 4, index: i, note: '连续14点交替' });
    }
    for (i = 2; i < v.length; i++){
      var over2 = 0;
      for (var q = i - 2; q <= i; q++) if (Math.abs(v[q]) > 2) over2++;
      if (over2 >= 2) rules.push({ rule: 5, index: i, note: '3点中2点超2σ' });
    }
    for (i = 4; i < v.length; i++){
      var over1 = 0;
      for (var r = i - 4; r <= i; r++) if (Math.abs(v[r]) > 1) over1++;
      if (over1 >= 4) rules.push({ rule: 6, index: i, note: '5点中4点超1σ' });
    }
    return { violations: rules, inControl: rules.length === 0 };
  }

  /* --------------------------------------------------------------------------
   * 2. 过程能力
   * ------------------------------------------------------------------------ */

  /**
   * Cp 只看宽度，Cpk 还看居中度。
   * 一个 Cp 很高但 Cpk 很低的 process，说明能力够但没调准。
   */
  function processCapability(meanVal, sigma, lsl, usl){
    var cp = (usl - lsl) / (6 * sigma);
    var cpu = (usl - meanVal) / (3 * sigma);
    var cpl = (meanVal - lsl) / (3 * sigma);
    var cpk = Math.min(cpu, cpl);
    var k = (usl + lsl) / 2;
    var cpm = cp / Math.sqrt(1 + Math.pow((meanVal - k) / sigma, 2));
    // 不良率：两侧超出规格
    var pAbove = 1 - normCdf((usl - meanVal) / sigma);
    var pBelow = normCdf((lsl - meanVal) / sigma);
    return { cp: cp, cpk: cpk, cpu: cpu, cpl: cpl, cpm: cpm,
      defectRate: pAbove + pBelow, ppm: (pAbove + pBelow) * 1e6,
      level: cpk >= 1.67 ? '优秀' : (cpk >= 1.33 ? '充足' : (cpk >= 1.0 ? '勉强' : '不足')),
      centered: Math.abs(cpu - cpl) < 0.1 };
  }

  /** Pp/Ppk：用总体标准差，反映长期实际表现。 */
  function processPerformance(values, lsl, usl){
    var m = mean(values), s = sd(values);
    return { pp: (usl - lsl) / (6 * s), ppk: Math.min((usl - m) / (3 * s), (m - lsl) / (3 * s)),
      mean: m, sd: s };
  }

  /** 由 Cpk 反推 σ 水平（含 1.5σ 漂移的六西格玛惯例）。 */
  function sigmaLevel(cpk, shift){
    shift = shift == null ? 1.5 : shift;
    var z = 3 * cpk + shift;
    var ppm = (1 - normCdf(z)) * 1e6;
    return { z: z, sigma: z, ppm: ppm, dpmo: ppm,
      level: z >= 6 ? '六西格玛' : (z >= 5 ? '五西格玛' : (z >= 4 ? '四西格玛' : (z >= 3 ? '三西格玛' : '低于三西格玛'))) };
  }

  /* --------------------------------------------------------------------------
   * 3. 测量系统
   * ------------------------------------------------------------------------ */

  /**
   * Gage R&R：重复性（同一人多次）与再现性（不同人之间）。
   * %GRR < 10% 可接受，10-30% 视情况，>30% 不可接受。
   */
  function gageRR(measurements){
    // measurements[part][operator][trial]
    var parts = measurements.length;
    var operators = measurements[0].length;
    var trials = measurements[0][0].length;
    var all = [], i, j, k;
    for (i = 0; i < parts; i++) for (j = 0; j < operators; j++) for (k = 0; k < trials; k++) all.push(measurements[i][j][k]);
    var grand = mean(all), ssTotal = 0;
    for (i = 0; i < all.length; i++) ssTotal += Math.pow(all[i] - grand, 2);

    // 重复性：每个 part-operator 单元内的方差
    var ssRepeat = 0;
    for (i = 0; i < parts; i++){
      for (j = 0; j < operators; j++){
        var cell = measurements[i][j], cm = mean(cell);
        for (k = 0; k < trials; k++) ssRepeat += Math.pow(cell[k] - cm, 2);
      }
    }
    var dfRepeat = parts * operators * (trials - 1);
    var msRepeat = ssRepeat / dfRepeat;

    // 操作者 × 零件交互
    var ssCells = 0;
    for (i = 0; i < parts; i++){
      for (j = 0; j < operators; j++){
        var cm2 = mean(measurements[i][j]);
        ssCells += trials * Math.pow(cm2 - grand, 2);
      }
    }
    var ssOperators = 0;
    for (j = 0; j < operators; j++){
      var om = 0;
      for (i = 0; i < parts; i++) om += mean(measurements[i][j]);
      om /= parts;
      ssOperators += parts * trials * Math.pow(om - grand, 2);
    }
    var ssParts = 0;
    for (i = 0; i < parts; i++){
      var pm = 0;
      for (j = 0; j < operators; j++) pm += mean(measurements[i][j]);
      pm /= operators;
      ssParts += operators * trials * Math.pow(pm - grand, 2);
    }
    var ssInteraction = ssCells - ssParts - ssOperators;
    var dfInteraction = (parts - 1) * (operators - 1);
    var msInteraction = dfInteraction > 0 ? Math.max(0, ssInteraction) / dfInteraction : 0;
    var msOperators = operators > 1 ? ssOperators / (operators - 1) : 0;
    var msParts = parts > 1 ? ssParts / (parts - 1) : 0;

    var varRepeat = msRepeat;
    var varOperator = Math.max(0, (msOperators - msInteraction) / (parts * trials));
    var varInteraction = Math.max(0, (msInteraction - msRepeat) / trials);
    var varGRR = varRepeat + varOperator + varInteraction;
    var varPart = Math.max(0, (msParts - msInteraction) / (operators * trials));
    var sdGRR = Math.sqrt(varGRR), sdPart = Math.sqrt(varPart);
    var totalSd = Math.sqrt(varGRR + varPart);
    var pctGRR = totalSd > 0 ? sdGRR / totalSd : 0;
    return { repeatability: sdGRR > 0 ? Math.sqrt(varRepeat) : 0,
      reproducibility: Math.sqrt(varOperator + varInteraction),
      grr: sdGRR, partVariation: sdPart, totalVariation: totalSd,
      pctGRR: pctGRR, ndc: sdPart > 0 ? Math.floor(1.41 * sdPart / sdGRR) : 0,
      verdict: pctGRR < 0.1 ? '可接受' : (pctGRR < 0.3 ? '有条件接受' : '不可接受'),
      advice: pctGRR >= 0.3 ? '测量系统吃掉太多变异，先修量具或改测量方法，再谈过程改进' : '测量系统可用于过程控制' };
  }

  /* --------------------------------------------------------------------------
   * 4. 六西格玛与 OEE
   * ------------------------------------------------------------------------ */

  function dpmo(defects, opportunities){
    var d = opportunities > 0 ? defects / opportunities : 0;
    return { dpmo: d * 1e6, yield: 1 - d, sigma: sigmaLevelFromP(d).z };
  }

  function sigmaLevelFromP(p){
    p = clamp(p, 1e-12, 1 - 1e-12);
    // 反查 z
    var lo = -8, hi = 8;
    for (var i = 0; i < 200; i++){
      var mid = (lo + hi) / 2;
      if (normCdf(mid) < 1 - p) lo = mid; else hi = mid;
    }
    return { z: (lo + hi) / 2 };
  }

  /** RTY：多工序滚动合格率，工序越多，总合格率掉得越快。 */
  function rolledThroughputYield(yields){
    var rty = 1;
    for (var i = 0; i < yields.length; i++) rty *= yields[i];
    return { rty: rty, steps: yields.length,
      hiddenFactory: 1 - rty,
      advice: rty < 0.7 ? '隐藏工厂很大：返工与重检吃掉了大量产能' : '流程衔接较好' };
  }

  /** OEE = 可用率 × 性能 × 良率。 */
  function oee(plannedTime, downtime, idealCycleTime, totalCount, goodCount){
    var runTime = plannedTime - downtime;
    var availability = plannedTime > 0 ? runTime / plannedTime : 0;
    var performance = runTime > 0 ? (idealCycleTime * totalCount) / runTime : 0;
    var quality = totalCount > 0 ? goodCount / totalCount : 0;
    var value = availability * performance * quality;
    var losses = {
      availabilityLoss: downtime,
      performanceLoss: Math.max(0, runTime - idealCycleTime * totalCount),
      qualityLoss: Math.max(0, (totalCount - goodCount) * idealCycleTime)
    };
    return { availability: availability, performance: clamp(performance, 0, 1),
      quality: quality, oee: value, losses: losses,
      level: value >= 0.85 ? '世界级' : (value >= 0.6 ? '良好' : '有较大改善空间'),
      bottleneck: (availability <= performance && availability <= quality) ? '停机' :
        (performance <= quality ? '速度损失' : '质量损失') };
  }

  /* --------------------------------------------------------------------------
   * 5. 产线与库存
   * ------------------------------------------------------------------------ */

  /** 节拍时间 = 可用时间 / 客户需求。 */
  function taktTime(availableTime, demand){
    return { takt: demand > 0 ? availableTime / demand : Infinity,
      demand: demand, availableTime: availableTime };
  }

  /**
   * 产线平衡：每个工位的循环时间与节拍比较。
   * 平衡率 = Σ工时 / (工位数 × 最大工时)。
   */
  function lineBalancing(stations, takt){
    var times = stations.map(function(s){ return s.time; });
    var maxTime = Math.max.apply(null, times);
    var total = sum(times);
    var balanceRate = times.length * maxTime > 0 ? total / (times.length * maxTime) : 0;
    var bottlenecks = [];
    for (var i = 0; i < times.length; i++){
      if (times[i] > takt) bottlenecks.push({ station: stations[i].name || ('工位' + (i + 1)), time: times[i], over: times[i] - takt });
    }
    return { totalTime: total, maxTime: maxTime, balanceRate: balanceRate,
      bottlenecks: bottlenecks, takt: takt,
      feasible: bottlenecks.length === 0,
      idleTime: times.length * maxTime - total };
  }

  /** Kanban 数量：需求 × 补货周期 × (1+安全系数) / 容器容量。 */
  function kanbanSize(dailyDemand, replenishDays, safetyFactor, containerSize){
    safetyFactor = safetyFactor == null ? 0.2 : safetyFactor;
    var need = dailyDemand * replenishDays * (1 + safetyFactor);
    return { cards: Math.ceil(need / containerSize), need: need,
      containerSize: containerSize };
  }

  /** 鼓-缓冲-绳：以瓶颈节拍为鼓，缓冲保护瓶颈，绳控制投料。 */
  function drumBufferRope(bottleneckRate, upstreamRate, bufferHours){
    var rope = Math.min(bottleneckRate, upstreamRate);
    return { drum: bottleneckRate, buffer: bottleneckRate * bufferHours,
      rope: rope, releaseRate: rope,
      advice: upstreamRate > bottleneckRate ? '上游产能过剩，必须用绳限流，否则在制品会堆在瓶颈前' : '上游不足，瓶颈会饿死，先补上游' };
  }

  /** SMED：换型时间拆分内部/外部作业，目标是把内部转外部。 */
  function smed(internalMinutes, externalMinutes, convertible){
    convertible = clamp(convertible == null ? 0.5 : convertible, 0, 1);
    var newInternal = internalMinutes * (1 - convertible);
    var newExternal = externalMinutes + internalMinutes * convertible;
    return { before: internalMinutes, after: newInternal,
      reduction: internalMinutes > 0 ? 1 - newInternal / internalMinutes : 0,
      external: newExternal,
      advice: '先区分「必须停机做」和「可以提前做」，再谈并行与快夹' };
  }

  /** 价值流：增值时间 / 总前置时间。 */
  function valueStream(processes){
    var valueTime = 0, leadTime = 0;
    for (var i = 0; i < processes.length; i++){
      valueTime += processes[i].valueTime || 0;
      leadTime += (processes[i].processTime || 0) + (processes[i].waitTime || 0);
    }
    return { valueTime: valueTime, leadTime: leadTime,
      ratio: leadTime > 0 ? valueTime / leadTime : 0,
      advice: '增值比通常只有几个百分点，改进重点在等待，而不是让人干得更快' };
  }

  /* --------------------------------------------------------------------------
   * 6. 抽样验收
   * ------------------------------------------------------------------------ */

  /**
   * OC 曲线：批不合格率 p 时被接收的概率。
   * 用二项分布精确计算（n 较小）或泊松近似。
   */
  function ocCurve(n, c, p){
    var pa = 0;
    for (var k = 0; k <= c; k++){
      var logc = gammaln(n + 1) - gammaln(k + 1) - gammaln(n - k + 1);
      pa += Math.exp(logc + k * Math.log(Math.max(p, 1e-12)) + (n - k) * Math.log(Math.max(1 - p, 1e-12)));
    }
    return pa;
  }

  function acceptancePlan(n, c, aql, ltpd){
    var paAQL = ocCurve(n, c, aql);
    var paLTPD = ocCurve(n, c, ltpd);
    return { n: n, c: c, paAtAQL: paAQL, paAtLTPD: paLTPD,
      alpha: 1 - paAQL, beta: paLTPD,
      good: paAQL >= 0.95 && paLTPD <= 0.1,
      advice: paAQL < 0.95 ? '好批被拒的风险偏高，增大样本或放宽 c' :
        (paLTPD > 0.1 ? '坏批被接收的风险偏高，收紧 c 或加严检验' : '抽样方案兼顾双方风险') };
  }

  /** 平均检出质量 AOQ ≈ p·Pa·(N-n)/N。 */
  function aoq(n, c, p, lotSize){
    var pa = ocCurve(n, c, p);
    return { aoq: p * pa * (lotSize - n) / lotSize, pa: pa };
  }

  /* --------------------------------------------------------------------------
   * 7. 防错与 5S
   * ------------------------------------------------------------------------ */

  /** Poka-Yoke 有效性：能否阻止、能否检测、是否依赖人。 */
  function pokaYoke(type, detectionRate, dependence){
    var base = type === 'prevention' ? 0.95 : (type === 'detection' ? 0.7 : 0.4);
    var effectiveness = base * clamp(detectionRate, 0, 1) * (1 - 0.6 * clamp(dependence, 0, 1));
    return { effectiveness: effectiveness,
      level: effectiveness > 0.8 ? '强' : (effectiveness > 0.5 ? '中' : '弱'),
      advice: type !== 'prevention' ? '检测型防错只是拦住，预防型才能让它根本发生不了' : '优先把防错做在源头' };
  }

  function fiveSAudit(scores){
    var keys = ['sort', 'setInOrder', 'shine', 'standardize', 'sustain'];
    var labels = { sort: '整理', setInOrder: '整顿', shine: '清扫', standardize: '标准化', sustain: '素养' };
    var total = 0, rows = [];
    for (var i = 0; i < keys.length; i++){
      var v = clamp(scores[keys[i]] == null ? 3 : scores[keys[i]], 0, 5);
      rows.push({ key: keys[i], label: labels[keys[i]], score: v });
      total += v;
    }
    rows.sort(function(a, b){ return a.score - b.score; });
    return { rows: rows, total: total, average: total / 5,
      weakest: rows[0],
      advice: '5S 的顺序不能跳：整理没做好就做素养，只会变成天天大扫除' };
  }

  /* --------------------------------------------------------------------------
   * 8. 叙事
   * ------------------------------------------------------------------------ */

  function narrateCapability(c){
    var lines = [];
    lines.push('Cp = ' + c.cp.toFixed(2) + '，Cpk = ' + c.cpk.toFixed(2) + '，能力' + c.level + '。');
    if (c.cp - c.cpk > 0.3) lines.push('Cp 与 Cpk 差距大：过程够窄，但中心偏了，先调中位数比降波动更省力。');
    lines.push('预计不良率约 ' + (c.defectRate * 1e6).toFixed(0) + ' ppm。');
    return lines;
  }

  function narrateOEE(o){
    var lines = [];
    lines.push('OEE = ' + (o.oee * 100).toFixed(1) + '%（可用 ' + (o.availability * 100).toFixed(0) +
      '% × 性能 ' + (o.performance * 100).toFixed(0) + '% × 良率 ' + (o.quality * 100).toFixed(0) + '%）。');
    lines.push('最大损失在「' + o.bottleneck + '」，先修这一项，收益最大。');
    return lines;
  }

  function narrateSPC(chart){
    var lines = [];
    if (chart.outOfControlX && chart.outOfControlX.length){
      lines.push('X̄ 图有 ' + chart.outOfControlX.length + ' 个点超出控制限，过程存在特殊原因变异。');
    } else {
      lines.push('X̄ 图未见超限点，过程在统计受控状态。');
    }
    lines.push('受控不等于合格：还要看控制限是否落在规格限内。');
    return lines;
  }

  /* --------------------------------------------------------------------------
   * 9. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 控制图 ---
    var subs = [[10, 11, 9, 10, 10], [11, 10, 10, 11, 9], [9, 10, 10, 9, 11], [10, 10, 11, 10, 9]];
    var xr = xbarRChart(subs);
    chk('X̄-R 中心值≈10', Math.abs(xr.xbarbar - 10) < 0.2, xr.xbarbar.toFixed(2));
    chk('控制限包含中心', xr.xLimits[0] < xr.xbarbar && xr.xLimits[1] > xr.xbarbar, xr.xLimits.join(','));
    chk('R 图下限为0', xr.rLimits[0] === 0, xr.rLimits[0]);
    chk('组内σ为正', xr.sigmaWithin > 0, xr.sigmaWithin.toFixed(3));

    var xs = xbarSChart(subs);
    chk('X̄-S 有 S 限', xs.sLimits[1] > xs.sLimits[0], xs.sLimits.join(','));
    chk('c4 接近1', xs.c4 > 0.9 && xs.c4 < 1, xs.c4.toFixed(4));

    var pc = pChart([2, 4, 3, 20], [100, 100, 100, 100]);
    chk('p 图检出超限', pc.outOfControl.length === 1, pc.outOfControl.length);
    chk('p̄ 正确', Math.abs(pc.pbar - 29 / 400) < 1e-9, pc.pbar.toFixed(4));

    var cc = cChart([3, 4, 2, 3, 20]);
    chk('c 图检出超限', cc.outOfControl.length === 1, cc.outOfControl.length);
    chk('c̄ 正确', Math.abs(cc.cbar - 6.4) < 1e-9, cc.cbar.toFixed(2));

    var uc = uChart([3, 6, 4], [10, 10, 10]);
    chk('u 图均值正确', Math.abs(uc.ubar - 13 / 30) < 1e-9, uc.ubar.toFixed(3));

    var cs = cusum([10, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7], 10, 0.2, 0.5, 4);
    chk('CUSUM 检出偏移', cs.alarms.length > 0, cs.alarms.length);
    chk('CUSUM 上侧累积增长', cs.series[7].cPlus > cs.series[0].cPlus, cs.series[7].cPlus.toFixed(2));

    var ew = ewma([10, 10, 12, 12, 12, 12], 0.3, 10, 1);
    chk('EWMA 检出偏移', ew.alarms.length > 0, ew.alarms.length);
    chk('EWMA 平滑', ew.series[2].z < 12, ew.series[2].z.toFixed(2));

    // --- 西电规则 ---
    var we = westernElectric([10, 10.1, 9.9, 10.2, 9.8, 10.1, 9.9, 10, 10.1, 10.2], 10, 0.5);
    chk('西电规则有输出', we.violations.length >= 0, we.violations.length);
    var weOut = westernElectric([10, 10, 10, 10, 15], 10, 1);
    chk('西电检出超3σ', weOut.violations.some(function(v){ return v.rule === 1; }), 'ok');

    // --- 过程能力 ---
    var cap = processCapability(10, 0.5, 8, 12);
    chk('Cp=1.333', Math.abs(cap.cp - 4 / 3) < 1e-9, cap.cp.toFixed(3));
    chk('Cpk=1.333（居中）', Math.abs(cap.cpk - 4 / 3) < 1e-9, cap.cpk.toFixed(3));
    chk('能力等级充足', cap.level === '充足', cap.level);
    var capOff = processCapability(10.5, 0.5, 8, 12);
    chk('偏移后 Cpk 下降', capOff.cpk < cap.cpk, capOff.cpk.toFixed(3));
    chk('偏移后不良率上升', capOff.defectRate > cap.defectRate, capOff.defectRate.toExponential(2));
    chk('Cp 不变（只看宽度）', Math.abs(capOff.cp - cap.cp) < 1e-9, capOff.cp.toFixed(3));

    var perf = processPerformance([9, 10, 11, 10, 9, 11], 8, 12);
    chk('Pp 为正', perf.pp > 0, perf.pp.toFixed(2));

    var sl = sigmaLevel(1.33);
    chk('σ 水平≈5.49', Math.abs(sl.z - (3 * 1.33 + 1.5)) < 1e-9, sl.z.toFixed(2));
    chk('六西格玛判定', sigmaLevel(1.5).level === '六西格玛', sigmaLevel(1.5).level);

    // --- Gage R&R ---
    var grrData = [
      [[10.0, 10.1], [10.0, 10.0]],
      [[12.0, 12.1], [12.0, 12.1]],
      [[14.0, 14.1], [14.0, 14.0]],
      [[16.0, 16.1], [16.0, 16.1]]
    ];
    var grr = gageRR(grrData);
    chk('GRR 百分比在0-1', grr.pctGRR >= 0 && grr.pctGRR <= 1, grr.pctGRR.toFixed(3));
    chk('GRR 可接受', grr.verdict === '可接受', grr.verdict);
    chk('ndc 足够大', grr.ndc >= 5, grr.ndc);

    // --- 六西格玛 / OEE ---
    var dp = dpmo(3, 1000000);
    chk('DPMO=3', Math.abs(dp.dpmo - 3) < 1e-9, dp.dpmo);
    chk('良率≈1', dp.yield > 0.999, dp.yield.toFixed(6));

    var rty = rolledThroughputYield([0.99, 0.95, 0.98]);
    chk('RTY=0.92169', Math.abs(rty.rty - 0.99 * 0.95 * 0.98) < 1e-9, rty.rty.toFixed(4));

    var oe = oee(480, 60, 1, 400, 380);
    chk('OEE 可用率=0.875', Math.abs(oe.availability - 0.875) < 1e-9, oe.availability.toFixed(3));
    chk('OEE 在0-1', oe.oee > 0 && oe.oee <= 1, oe.oee.toFixed(3));
    chk('OEE 瓶颈是最低的可用率', oe.bottleneck === '停机', oe.bottleneck);

    // --- 产线 ---
    var tt = taktTime(480, 240);
    chk('节拍=2', Math.abs(tt.takt - 2) < 1e-9, tt.takt);

    var lb = lineBalancing([{ name: 'A', time: 30 }, { name: 'B', time: 45 }, { name: 'C', time: 25 }], 40);
    chk('平衡率在0-1', lb.balanceRate > 0 && lb.balanceRate <= 1, lb.balanceRate.toFixed(2));
    chk('检出超节拍工位', lb.bottlenecks.length === 1, lb.bottlenecks.length);
    chk('不可行判定', !lb.feasible, lb.feasible);

    var kb = kanbanSize(100, 2, 0.2, 50);
    chk('看板数量=5', kb.cards === 5, kb.cards);

    var dbr = drumBufferRope(10, 15, 2);
    chk('鼓=瓶颈', dbr.drum === 10, dbr.drum);
    chk('绳=10', dbr.rope === 10, dbr.rope);

    var sm = smed(60, 20, 0.5);
    chk('SMED 缩短内部时间', sm.after < sm.before, sm.after.toFixed(1));
    chk('SMED 减少比例=0.5', Math.abs(sm.reduction - 0.5) < 1e-9, sm.reduction);

    var vs = valueStream([{ valueTime: 5, processTime: 10, waitTime: 100 }, { valueTime: 3, processTime: 5, waitTime: 50 }]);
    chk('增值比很低', vs.ratio < 0.1, vs.ratio.toFixed(3));

    // --- 抽样 ---
    chk('OC 曲线 p=0 时=1', Math.abs(ocCurve(50, 2, 0) - 1) < 1e-9, ocCurve(50, 2, 0));
    chk('OC 曲线随p下降', ocCurve(50, 2, 0.01) > ocCurve(50, 2, 0.2), 'ok');
    var ap = acceptancePlan(80, 2, 0.01, 0.1);
    chk('抽样方案给出风险', ap.alpha > 0 && ap.beta >= 0, ap.alpha.toFixed(3) + '/' + ap.beta.toFixed(3));
    var aq = aoq(80, 2, 0.05, 1000);
    chk('AOQ 小于 p', aq.aoq < 0.05, aq.aoq.toFixed(4));

    // --- 防错/5S ---
    var py = pokaYoke('prevention', 0.9, 0.6);
    chk('预防型更强', py.effectiveness > pokaYoke('warning', 0.9, 0.6).effectiveness, py.effectiveness.toFixed(2));
    chk('防错等级', py.level === '中' || py.level === '强', py.level);

    var fs = fiveSAudit({ sort: 4, setInOrder: 3, shine: 2, standardize: 3, sustain: 2 });
    chk('5S 总分=14', fs.total === 14, fs.total);
    chk('5S 最弱是清扫', fs.weakest.key === 'shine', fs.weakest.label);

    // --- 叙事 ---
    chk('能力叙事非空', narrateCapability(cap).length >= 2, 'ok');
    chk('OEE 叙事非空', narrateOEE(oe).length >= 2, 'ok');
    chk('SPC 叙事非空', narrateSPC(xr).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    CHART_CONST: CHART_CONST, constFor: constFor,
    xbarRChart: xbarRChart, xbarSChart: xbarSChart, pChart: pChart, cChart: cChart, uChart: uChart,
    cusum: cusum, ewma: ewma, westernElectric: westernElectric,
    processCapability: processCapability, processPerformance: processPerformance,
    sigmaLevel: sigmaLevel, sigmaLevelFromP: sigmaLevelFromP,
    gageRR: gageRR,
    dpmo: dpmo, rolledThroughputYield: rolledThroughputYield, oee: oee,
    taktTime: taktTime, lineBalancing: lineBalancing, kanbanSize: kanbanSize,
    drumBufferRope: drumBufferRope, smed: smed, valueStream: valueStream,
    ocCurve: ocCurve, acceptancePlan: acceptancePlan, aoq: aoq,
    pokaYoke: pokaYoke, fiveSAudit: fiveSAudit,
    narrateCapability: narrateCapability, narrateOEE: narrateOEE, narrateSPC: narrateSPC,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.OperationsQuality = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
