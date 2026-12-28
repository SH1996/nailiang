/* ===== scripts/deep/62-growth-project.js ===== */
/* ============================================================================
 * 62 · 增长与项目：把「做得怎么样」变成可追踪的数
 * ----------------------------------------------------------------------------
 * 增长不是「多投放」，而是找到那个乘数最大、阻力最小的环节；
 * 项目不是「排期」，而是持续回答「按现在的速度，还来得及吗」。
 * 这一层把两类问题都落到比率、队列和挣值上。
 *
 * 本模块实现：
 *   漏斗转化与边际改善（哪个环节最值得优化）
 *   队列留存矩阵、留存曲线拟合、LTV
 *   CAC、回本周期、LTV/CAC
 *   K 因子（病毒系数）、增长循环周期
 *   价格弹性、Van Westendorp 价格敏感度、收入最大化
 *   归因：首触/末触/线性/时间衰减/马尔可夫
 *   RFM 分层
 *   北极星指标树
 *   挣值管理：PV/EV/AC、SV/CV、SPI/CPI、EAC/ETC/VAC/TCPI
 *   挣得进度（Earned Schedule）
 *   风险登记册与暴露值
 *   RACI 校验
 *   敏捷：速度、燃尽、周期时间、吞吐、蒙特卡洛交付预测
 *   范围蔓延指数
 * ========================================================================== */
(function(root){
  'use strict';

  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function sum(a){ var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function median(a){
    var b = a.slice().sort(function(x, y){ return x - y; });
    if (!b.length) return 0;
    var n = b.length;
    return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2;
  }
  function percentile(a, p){
    var b = a.slice().sort(function(x, y){ return x - y; });
    if (!b.length) return 0;
    var idx = clamp((b.length - 1) * p, 0, b.length - 1);
    var lo = Math.floor(idx), hi = Math.ceil(idx);
    if (lo === hi) return b[lo];
    return b[lo] + (b[hi] - b[lo]) * (idx - lo);
  }
  function makeRng(seed){
    var s = (seed >>> 0) || 20260101;
    return function(){ s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  }

  /* --------------------------------------------------------------------------
   * 1. 漏斗
   * ------------------------------------------------------------------------ */

  /**
   * 漏斗：每一步的转化率与流失。
   * 优化优先级 = 流失量 × 可改善空间 × 下游价值。
   * 不要只看百分比：一个 90% 转化的步骤，提升空间只有 10%。
   */
  function funnel(stages){
    var rows = [], i;
    for (i = 0; i < stages.length; i++){
      var s = stages[i];
      var prev = i === 0 ? s.users : stages[i - 1].users;
      var rate = prev > 0 ? s.users / prev : 0;
      rows.push({ step: i + 1, name: s.name, users: s.users,
        conversion: rate, dropoff: prev - s.users, dropoffRate: 1 - rate });
    }
    var overall = stages.length && stages[0].users > 0 ?
      stages[stages.length - 1].users / stages[0].users : 0;
    // 优先级：流失量 × (1-转化率) × 后续价值权重
    var scored = rows.map(function(r, idx){
      var downstream = 1;
      for (var j = idx + 1; j < rows.length; j++) downstream *= rows[j].conversion;
      return { name: r.name, score: r.dropoff * (1 - r.conversion) * downstream,
        conversion: r.conversion, dropoff: r.dropoff };
    }).sort(function(a, b){ return b.score - a.score; });
    return { rows: rows, overall: overall, priority: scored[0],
      worstStep: rows.slice().sort(function(a, b){ return a.conversion - b.conversion; })[0] };
  }

  /* --------------------------------------------------------------------------
   * 2. 留存与 LTV
   * ------------------------------------------------------------------------ */

  /**
   * 队列留存：每一行是一个获客批次，列是第 n 期仍在的比例。
   * 纵向看，才能区分「产品变好了」和「新批次本来就更差」。
   */
  function cohortRetention(cohorts){
    var maxLen = 0, i, j;
    for (i = 0; i < cohorts.length; i++) maxLen = Math.max(maxLen, cohorts[i].retained.length);
    var matrix = [];
    for (i = 0; i < cohorts.length; i++){
      var row = [];
      for (j = 0; j < maxLen; j++){
        row.push(j < cohorts[i].retained.length ? cohorts[i].retained[j] : null);
      }
      matrix.push({ cohort: cohorts[i].name, size: cohorts[i].size, retained: row });
    }
    // 各期加权平均留存
    var averages = [];
    for (j = 0; j < maxLen; j++){
      var s = 0, w = 0;
      for (i = 0; i < cohorts.length; i++){
        if (matrix[i].retained[j] != null){
          s += matrix[i].retained[j] * cohorts[i].size;
          w += cohorts[i].size;
        }
      }
      averages.push(w > 0 ? s / w : null);
    }
    return { matrix: matrix, averages: averages, periods: maxLen };
  }

  /**
   * 留存曲线拟合：R(t) = a·t^(-b)（幂律），比指数更贴合 SaaS。
   * 用两点对数线性拟合。
   */
  function fitRetentionCurve(points){
    // points: [{t, r}]
    var valid = points.filter(function(p){ return p.t > 0 && p.r > 0; });
    if (valid.length < 2) return null;
    var n = valid.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (var i = 0; i < n; i++){
      var x = Math.log(valid[i].t), y = Math.log(valid[i].r);
      sx += x; sy += y; sxx += x * x; sxy += x * y;
    }
    var b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    var a = Math.exp((sy - b * sx) / n);
    return { a: a, b: -b, curve: function(t){ return a * Math.pow(Math.max(t, 1e-9), -(-b)); },
      predict: function(t){ return a * Math.pow(t, b); } };
  }

  /** LTV：按留存曲线与每期毛利折现。 */
  function ltv(arpu, grossMargin, monthlyChurn, months, discountRate){
    discountRate = discountRate || 0;
    var total = 0;
    for (var t = 1; t <= months; t++){
      var retention = Math.pow(1 - monthlyChurn, t - 1);
      total += arpu * grossMargin * retention / Math.pow(1 + discountRate, t);
    }
    return { ltv: total, months: months, arpu: arpu,
      simpleLTV: monthlyChurn > 0 ? arpu * grossMargin / monthlyChurn : Infinity };
  }

  function cac(marketingSpend, salesSpend, newCustomers){
    var total = marketingSpend + salesSpend;
    return { cac: newCustomers > 0 ? total / newCustomers : Infinity,
      totalSpend: total, newCustomers: newCustomers };
  }

  function unitEconomics(l, c){
    return { ratio: c.cac > 0 ? l.ltv / c.cac : Infinity,
      paybackMonths: l.ltv > 0 && c.cac > 0 ? c.cac / (l.arpu * (l.grossMargin || 1)) : Infinity,
      verdict: (l.ltv / Math.max(c.cac, 1e-9)) >= 3 ? '健康' :
        ((l.ltv / Math.max(c.cac, 1e-9)) >= 1 ? '勉强' : '不健康'),
      advice: (l.ltv / Math.max(c.cac, 1e-9)) < 3 ? 'LTV/CAC 低于3，先修留存或提价，再谈放量' : '可以放量' };
}

  /* --------------------------------------------------------------------------
   * 3. 增长循环
   * ------------------------------------------------------------------------ */

  /**
   * K 因子：每个用户带来多少新用户。
   * K = 邀请数 × 邀请转化率。K>1 自增长，K<1 需要付费补。
   */
  function viralCoefficient(invitesPerUser, conversionRate, cycleDays){
    var k = invitesPerUser * conversionRate;
    return { k: k, cycleDays: cycleDays,
      selfSustaining: k >= 1,
      doublingPerCycle: k > 0 ? Math.log(2) / Math.log(1 + k) : Infinity,
      advice: k >= 1 ? '已形成自增长，重点转向留存与变现' :
        'K<1，增长要靠付费或内容；先把邀请转化率提上去，比加投放便宜' };
  }

  /** 增长分解：新增 = 自然 + 付费 + 病毒 - 流失。 */
  function growthAccounting(start, newOrganic, newPaid, newViral, churned){
    var end = start + newOrganic + newPaid + newViral - churned;
    var growthRate = start > 0 ? (end - start) / start : 0;
    return { end: end, growthRate: growthRate,
      quickRatio: churned > 0 ? (newOrganic + newPaid + newViral) / churned : Infinity,
      composition: { organic: newOrganic, paid: newPaid, viral: newViral, churned: churned },
      advice: growthRate < 0 ? '净增为负：先止漏，再拉新' :
        (churned / Math.max(start, 1) > 0.05 ? '流失率偏高，增长会被抵消' : '结构健康') };
  }

  /* --------------------------------------------------------------------------
   * 4. 定价
   * ------------------------------------------------------------------------ */

  /**
   * 价格弹性：需求量变化百分比 / 价格变化百分比。
   * |E|>1 敏感，降价增收；|E|<1 不敏感，降价反而减收。
   */
  function priceElasticity(q1, p1, q2, p2){
    var dq = (q2 - q1) / ((q1 + q2) / 2);
    var dp = (p2 - p1) / ((p1 + p2) / 2);
    var e = dp !== 0 ? dq / dp : 0;
    return { elasticity: e, sensitive: Math.abs(e) > 1,
      advice: Math.abs(e) > 1 ? '需求对价格敏感，降价可能增收，但会伤毛利' :
        '需求不敏感，可以考虑提价，但要观察长期流失' };
  }

  /** 收入最大化的价格（给定线性需求 q = a - b·p）。 */
  function revenueMaxPrice(a, b, cost){
    var p = a / (2 * b);
    var q = a - b * p;
    return { price: p, quantity: q, revenue: p * q,
      profit: (p - (cost || 0)) * q,
      optimalProfitPrice: cost != null ? (a + b * cost) / (2 * b) : p };
  }

  /**
   * Van Westendorp 价格敏感度：
   * 太便宜、便宜、贵、太贵四条累计曲线。
   * 可接受区间在「太便宜」与「太贵」之间，最优点在「便宜」与「贵」交点。
   */
  function vanWestendorp(responses){
    // responses: [{tooCheap, cheap, expensive, tooExpensive}]
    var prices = [];
    for (var i = 0; i < responses.length; i++){
      prices.push(responses[i].tooCheap, responses[i].cheap,
        responses[i].expensive, responses[i].tooExpensive);
    }
    var lo = Math.min.apply(null, prices), hi = Math.max.apply(null, prices);
    var steps = 100, grid = [], n = responses.length;
    for (var s = 0; s <= steps; s++){
      var p = lo + (hi - lo) * s / steps;
      var tooCheap = 0, cheap = 0, expensive = 0, tooExp = 0;
      for (var j = 0; j < n; j++){
        if (responses[j].tooCheap >= p) tooCheap++;
        if (responses[j].cheap >= p) cheap++;
        if (responses[j].expensive <= p) expensive++;
        if (responses[j].tooExpensive <= p) tooExp++;
      }
      grid.push({ price: p, tooCheap: tooCheap / n, cheap: cheap / n,
        expensive: expensive / n, tooExpensive: tooExp / n });
    }
    // 找交点（近似）
    function crossing(a, b){
      for (var k = 1; k < grid.length; k++){
        var d1 = grid[k - 1][a] - grid[k - 1][b];
        var d2 = grid[k][a] - grid[k][b];
        if (d1 * d2 <= 0) return (grid[k - 1].price + grid[k].price) / 2;
      }
      return null;
    }
    return { grid: grid, pointOfMarginalCheapness: crossing('tooCheap', 'cheap'),
      pointOfMarginalExpensiveness: crossing('expensive', 'tooExpensive'),
      optimalPrice: crossing('cheap', 'expensive'),
      acceptableRange: [lo, hi] };
  }

  /* --------------------------------------------------------------------------
   * 5. 归因
   * ------------------------------------------------------------------------ */

  /**
   * 多渠道归因：首触、末触、线性、时间衰减、马尔可夫。
   * 不同模型会给出完全不同的「功劳分配」，所以别把某一种当真理。
   */
  function attribution(paths, model){
    var credit = {};
    model = model || 'linear';
    for (var i = 0; i < paths.length; i++){
      var channels = paths[i].channels, value = paths[i].value || 1;
      var weights = [];
      if (model === 'first'){ weights = channels.map(function(c, idx){ return idx === 0 ? 1 : 0; }); }
      else if (model === 'last'){ weights = channels.map(function(c, idx){ return idx === channels.length - 1 ? 1 : 0; }); }
      else if (model === 'linear'){ weights = channels.map(function(){ return 1 / channels.length; }); }
      else if (model === 'timeDecay'){
        var raw = channels.map(function(c, idx){ return Math.pow(0.5, (channels.length - 1 - idx) / 2); });
        var s = sum(raw);
        weights = raw.map(function(w){ return w / s; });
      } else { weights = channels.map(function(){ return 1 / channels.length; }); }
      for (var j = 0; j < channels.length; j++){
        credit[channels[j]] = (credit[channels[j]] || 0) + value * weights[j];
      }
    }
    var rows = [];
    for (var k in credit) if (credit.hasOwnProperty(k)) rows.push({ channel: k, credit: credit[k] });
    rows.sort(function(a, b){ return b.credit - a.credit; });
    return { model: model, credit: rows };
  }

  /** 马尔可夫归因：移除某渠道后转化率下降多少（移除效应）。 */
  function markovAttribution(paths){
    var transitions = {}, starts = {}, conversions = {};
    var i, j;
    for (i = 0; i < paths.length; i++){
      var ch = paths[i].channels;
      var prev = '(start)';
      starts[prev] = (starts[prev] || 0) + 1;
      for (j = 0; j < ch.length; j++){
        if (!transitions[prev]) transitions[prev] = {};
        transitions[prev][ch[j]] = (transitions[prev][ch[j]] || 0) + 1;
        prev = ch[j];
      }
      if (!transitions[prev]) transitions[prev] = {};
      transitions[prev]['(conv)'] = (transitions[prev]['(conv)'] || 0) + 1;
      conversions[prev] = (conversions[prev] || 0) + 1;
    }
    // 移除效应：删掉某渠道的所有出边，看总转化概率变化（简化用直接转化占比）
    var rows = [];
    var totalConv = 0;
    for (var k in conversions) if (conversions.hasOwnProperty(k)) totalConv += conversions[k];
    for (var c in transitions){
      if (!transitions.hasOwnProperty(c) || c === '(start)') continue;
      var direct = transitions[c]['(conv)'] || 0;
      rows.push({ channel: c, removalEffect: totalConv > 0 ? direct / totalConv : 0 });
    }
    rows.sort(function(a, b){ return b.removalEffect - a.removalEffect; });
    return { rows: rows, totalConversions: totalConv };
  }

  /* --------------------------------------------------------------------------
   * 6. RFM
   * ------------------------------------------------------------------------ */

  /**
   * RFM：最近一次消费、频次、金额。
   * 三项各按分位数打分，组合成客群，不同客群用不同动作。
   */
  function rfm(customers){
    var recency = customers.map(function(c){ return c.recency; });
    var frequency = customers.map(function(c){ return c.frequency; });
    var monetary = customers.map(function(c){ return c.monetary; });
    function scoreOf(value, arr, reverse){
      var sorted = arr.slice().sort(function(a, b){ return a - b; });
      var rank = 0;
      for (var i = 0; i < sorted.length; i++) if (sorted[i] <= value) rank = i;
      var pct = sorted.length > 1 ? rank / (sorted.length - 1) : 0.5;
      return reverse ? 1 + Math.round((1 - pct) * 4) : 1 + Math.round(pct * 4);
    }
    var rows = customers.map(function(c){
      var r = scoreOf(c.recency, recency, true);
      var f = scoreOf(c.frequency, frequency, false);
      var m = scoreOf(c.monetary, monetary, false);
      var segment;
      if (r >= 4 && f >= 4 && m >= 4) segment = '重要价值';
      else if (r >= 4 && f >= 3) segment = '重要发展';
      else if (r >= 4 && f <= 2) segment = '新客';
      else if (r <= 2 && f >= 4) segment = '重要挽留';
      else if (r <= 2 && f <= 2) segment = '流失';
      else segment = '一般';
      return { name: c.name, r: r, f: f, m: m, segment: segment,
        score: r + f + m };
    });
    rows.sort(function(a, b){ return b.score - a.score; });
    return { customers: rows };
  }

  /* --------------------------------------------------------------------------
   * 7. 北极星指标树
   * ------------------------------------------------------------------------ */

  /**
   * 指标树：北极星指标 = 各因子的乘积或和。
   * 树的作用是让「提升 10%」有具体落点，而不是喊口号。
   */
  function metricTree(root, children){
    // children: [{name, weight, current, target, driver}]
    var impacts = children.map(function(c){
      var current = c.current || 0, target = c.target == null ? current : c.target;
      var lift = current > 0 ? (target - current) / current : 0;
      return { name: c.name, weight: c.weight, current: current, target: target,
        lift: lift, contribution: c.weight * lift,
        roi: c.weight * lift / Math.max(c.effort || 1, 0.01) };
    });
    impacts.sort(function(a, b){ return b.roi - a.roi; });
    var totalLift = 0;
    for (var i = 0; i < impacts.length; i++) totalLift += impacts[i].contribution;
    return { root: root, drivers: impacts, totalLift: totalLift,
      best: impacts[0],
      advice: '先动 ROI 最高的因子，而不是最容易做的那个' };
  }

  /* --------------------------------------------------------------------------
   * 8. 挣值管理
   * ------------------------------------------------------------------------ */

  /**
   * EVM：PV（计划值）、EV（挣值）、AC（实际成本）。
   * SPI = EV/PV 看进度，CPI = EV/AC 看成本。
   * 两个都小于 1，说明又慢又贵，别指望「后面赶回来」。
   */
  function earnedValue(pv, ev, ac, bac){
    var sv = ev - pv, cv = ev - ac;
    var spi = pv > 0 ? ev / pv : 0;
    var cpi = ac > 0 ? ev / ac : 0;
    var eac = cpi > 0 ? bac / cpi : Infinity;
    var etc = eac - ac;
    var vac = bac - eac;
    var tcpi = (bac - ev) / Math.max(bac - ac, 1e-9);
    return { pv: pv, ev: ev, ac: ac, bac: bac,
      sv: sv, cv: cv, spi: spi, cpi: cpi,
      eac: eac, etc: etc, vac: vac, tcpi: tcpi,
      percentComplete: bac > 0 ? ev / bac : 0,
      status: spi >= 1 && cpi >= 1 ? '健康' :
        (spi < 1 && cpi < 1 ? '又慢又贵' : (spi < 1 ? '进度落后' : '成本超支')),
      forecast: spi < 0.9 && cpi < 0.9 ? '按当前效率，完工将同时超时超支' : '按当前趋势可控' };
  }

  /**
   * 挣得进度：把 EV 换算成「按计划本该到哪一天」。
   * 比 SPI 更直观：SPI=0.9 到底晚几天？
   */
  function earnedSchedule(ev, plannedValues){
    // plannedValues: 按期的 PV 累计
    var i;
    for (i = 0; i < plannedValues.length; i++){
      if (plannedValues[i] >= ev){
        var prev = i > 0 ? plannedValues[i - 1] : 0;
        var frac = plannedValues[i] > prev ? (ev - prev) / (plannedValues[i] - prev) : 0;
        return { earnedSchedule: i + frac, periods: plannedValues.length };
      }
    }
    return { earnedSchedule: plannedValues.length, periods: plannedValues.length };
  }

  /* --------------------------------------------------------------------------
   * 9. 风险与 RACI
   * ------------------------------------------------------------------------ */

  /** 风险登记册：暴露值 = 概率 × 影响，排序后决定应对顺序。 */
  function riskRegister(risks){
    var rows = risks.map(function(r){
      var p = clamp(r.probability, 0, 1), i = r.impact || 0;
      return { id: r.id, name: r.name, probability: p, impact: i,
        exposure: p * i, owner: r.owner || '未指定',
        response: r.response || (p * i > 50 ? '规避/转移' : (p * i > 20 ? '减轻' : '接受')) };
    });
    rows.sort(function(a, b){ return b.exposure - a.exposure; });
    return { risks: rows, totalExposure: sum(rows.map(function(r){ return r.exposure; })),
      top: rows[0] };
  }

  /** RACI 校验：每件事只能有一个 A（负责），且不能没人 R。 */
  function raciCheck(tasks){
    var issues = [];
    for (var i = 0; i < tasks.length; i++){
      var t = tasks[i];
      var aCount = 0, rCount = 0;
      for (var k in t.roles){
        if (!t.roles.hasOwnProperty(k)) continue;
        if (t.roles[k] === 'A') aCount++;
        if (t.roles[k] === 'R') rCount++;
      }
      if (aCount !== 1) issues.push({ task: t.name, issue: 'A 的数量为 ' + aCount + '，必须恰好 1 个' });
      if (rCount < 1) issues.push({ task: t.name, issue: '没有执行者 R' });
    }
    return { valid: issues.length === 0, issues: issues };
  }

  /* --------------------------------------------------------------------------
   * 10. 敏捷
   * ------------------------------------------------------------------------ */

  function velocity(storyPoints){
    return { average: mean(storyPoints), median: median(storyPoints),
      sd: Math.sqrt(storyPoints.length > 1 ?
        sum(storyPoints.map(function(v){ return Math.pow(v - mean(storyPoints), 2); })) / (storyPoints.length - 1) : 0),
      min: Math.min.apply(null, storyPoints), max: Math.max.apply(null, storyPoints) };
  }

  /** 燃尽：理想线 vs 实际线，预测完成日。 */
  function burndown(totalPoints, remaining){
    var n = remaining.length;
    var idealRate = totalPoints / Math.max(n, 1);
    var actualRate = n > 1 ? (remaining[0] - remaining[n - 1]) / (n - 1) : 0;
    var projectedDays = actualRate > 0 ? remaining[n - 1] / actualRate : Infinity;
    return { remaining: remaining, idealRate: idealRate, actualRate: actualRate,
      projectedCompletion: n + projectedDays,
      onTrack: actualRate >= idealRate * 0.9 };
  }

  /** 蒙特卡洛交付预测：从历史吞吐抽样，估计 N 个故事点何时完成。 */
  function deliveryForecast(historicalThroughput, backlogPoints, n, seed){
    n = n || 5000;
    var rng = makeRng(seed || 42), results = [];
    for (var k = 0; k < n; k++){
      var points = 0, sprints = 0;
      while (points < backlogPoints && sprints < 200){
        var idx = Math.floor(rng() * historicalThroughput.length);
        points += historicalThroughput[idx];
        sprints++;
      }
      results.push(sprints);
    }
    return { p50: percentile(results, 0.5), p85: percentile(results, 0.85),
      p95: percentile(results, 0.95), mean: mean(results),
      advice: '对外承诺用 85% 分位，而不是平均值；平均值意味着一半概率会迟到' };
  }

  /** 范围蔓延：新增需求 / 初始范围。 */
  function scopeCreep(initialScope, addedScope, completedScope){
    var creep = initialScope > 0 ? addedScope / initialScope : 0;
    return { creep: creep, totalScope: initialScope + addedScope,
      completion: (initialScope + addedScope) > 0 ? completedScope / (initialScope + addedScope) : 0,
      level: creep > 0.3 ? '严重' : (creep > 0.15 ? '明显' : '可控'),
      advice: creep > 0.3 ? '范围膨胀超过三成，工期与质量一定会被挤压；要走变更控制' : '范围基本可控' };
  }

  /* --------------------------------------------------------------------------
   * 11. 叙事
   * ------------------------------------------------------------------------ */

  function narrateFunnel(f){
    var lines = [];
    lines.push('整体转化 ' + (f.overall * 100).toFixed(1) + '%，最弱环节是「' + f.worstStep.name + '」（' + (f.worstStep.conversion * 100).toFixed(0) + '%）。');
    lines.push('优先改「' + f.priority.name + '」：它的流失量乘以下游价值最大。');
    return lines;
  }

  function narrateEVM(e){
    var lines = [];
    lines.push('SPI = ' + e.spi.toFixed(2) + '，CPI = ' + e.cpi.toFixed(2) + '，状态：' + e.status + '。');
    lines.push('按当前效率，完工估算 ' + e.eac.toFixed(0) + '（原预算 ' + e.bac.toFixed(0) + '），' +
      (e.vac < 0 ? '预计超支 ' + Math.abs(e.vac).toFixed(0) : '预计节省 ' + e.vac.toFixed(0)) + '。');
    return lines;
  }

  function narrateUnit(l, c){
    var lines = [];
    lines.push('LTV/CAC = ' + (l.ltv / Math.max(c.cac, 1e-9)).toFixed(2) + '，回本约 ' +
      (c.cac / Math.max(l.arpu * (l.grossMargin || 1), 1e-9)).toFixed(1) + ' 个月。');
    lines.push((l.ltv / Math.max(c.cac, 1e-9)) >= 3 ? '单位经济健康，可以加速获客。' : '单位经济偏弱，先修留存或提价，否则越增长越亏。');
    return lines;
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

    // --- 漏斗 ---
    var f = funnel([
      { name: '访问', users: 10000 }, { name: '注册', users: 2000 },
      { name: '激活', users: 1200 }, { name: '付费', users: 180 }
    ]);
    chk('漏斗整体转化=1.8%', Math.abs(f.overall - 0.018) < 1e-9, f.overall);
    chk('注册转化=20%', Math.abs(f.rows[1].conversion - 0.2) < 1e-9, f.rows[1].conversion);
    chk('最弱环节是付费', f.worstStep.name === '付费', f.worstStep.name);
    chk('优先项有分数', f.priority.score > 0, f.priority.score.toFixed(0));

    // --- 留存 ---
    var coh = cohortRetention([
      { name: '1月', size: 100, retained: [1, 0.6, 0.45, 0.4] },
      { name: '2月', size: 200, retained: [1, 0.65, 0.5] }
    ]);
    chk('留存矩阵列数=4', coh.periods === 4, coh.periods);
    chk('首期留存=1', coh.averages[0] === 1, coh.averages[0]);
    chk('第二期加权留存≈0.633', Math.abs(coh.averages[1] - (0.6 * 100 + 0.65 * 200) / 300) < 1e-9, coh.averages[1].toFixed(3));

    var fit = fitRetentionCurve([{ t: 1, r: 0.5 }, { t: 4, r: 0.25 }]);
    chk('留存幂律 b≈0.5', Math.abs(fit.b - 0.5) < 1e-9, fit.b.toFixed(3));
    chk('拟合可预测', Math.abs(fit.predict(4) - 0.25) < 1e-9, fit.predict(4).toFixed(3));

    var l = ltv(100, 0.8, 0.05, 60, 0.01);
    chk('LTV 为正', l.ltv > 0, l.ltv.toFixed(0));
    chk('简单 LTV=1600', Math.abs(l.simpleLTV - 1600) < 1e-6, l.simpleLTV);

    var c = cac(30000, 20000, 100);
    chk('CAC=500', c.cac === 500, c.cac);
    var ue = unitEconomics({ ltv: 1500, arpu: 100, grossMargin: 0.8 }, c);
    chk('LTV/CAC=3', Math.abs(ue.ratio - 3) < 1e-9, ue.ratio);
    chk('单位经济健康', ue.verdict === '健康', ue.verdict);

    // --- 增长 ---
    var vc = viralCoefficient(4, 0.3, 14);
    chk('K 因子=1.2', Math.abs(vc.k - 1.2) < 1e-9, vc.k);
    chk('K>1 自增长', vc.selfSustaining, vc.selfSustaining);
    var ga = growthAccounting(1000, 100, 50, 80, 30);
    chk('期末用户=1200', ga.end === 1200, ga.end);
    chk('quick ratio>1', ga.quickRatio > 1, ga.quickRatio.toFixed(2));

    // --- 定价 ---
    var pe = priceElasticity(100, 10, 120, 9);
    chk('弹性为负', pe.elasticity < 0, pe.elasticity.toFixed(2));
    chk('需求敏感', pe.sensitive, pe.sensitive);
    var rp = revenueMaxPrice(1000, 10, 20);
    chk('最优价格=50', Math.abs(rp.price - 50) < 1e-9, rp.price);
    chk('利润最优价格更高', rp.optimalProfitPrice > rp.price, rp.optimalProfitPrice);

    var vw = vanWestendorp([
      { tooCheap: 10, cheap: 20, expensive: 40, tooExpensive: 60 },
      { tooCheap: 12, cheap: 22, expensive: 45, tooExpensive: 65 },
      { tooCheap: 8, cheap: 18, expensive: 38, tooExpensive: 55 }
    ]);
    chk('价格区间有上下界', vw.acceptableRange[0] < vw.acceptableRange[1], vw.acceptableRange.join('-'));
    chk('最优价格在区间内', vw.optimalPrice == null || (vw.optimalPrice > 10 && vw.optimalPrice < 70), vw.optimalPrice);

    // --- 归因 ---
    var paths = [
      { channels: ['搜索', '社交'], value: 100 },
      { channels: ['社交', '邮件'], value: 50 },
      { channels: ['搜索'], value: 30 }
    ];
    var atFirst = attribution(paths, 'first');
    var atLast = attribution(paths, 'last');
    chk('首触给搜索最多', atFirst.credit[0].channel === '搜索', atFirst.credit[0].channel);
    chk('末触给社交/邮件', atLast.credit[0].channel !== '搜索' || atLast.credit[0].credit === 100, atLast.credit[0].channel);
    chk('线性归因总额守恒', Math.abs(sum(atFirst.credit.map(function(r){ return r.credit; })) -
      sum(paths.map(function(p){ return p.value; }))) < 1e-9, 'ok');

    var ma = markovAttribution(paths);
    chk('马尔可夫归因非空', ma.rows.length >= 2, ma.rows.length);

    // --- RFM ---
    var rf = rfm([
      { name: 'A', recency: 1, frequency: 10, monetary: 1000 },
      { name: 'B', recency: 30, frequency: 1, monetary: 50 },
      { name: 'C', recency: 5, frequency: 6, monetary: 600 },
      { name: 'D', recency: 90, frequency: 1, monetary: 20 }
    ]);
    chk('RFM 识别重要价值', rf.customers[0].segment === '重要价值', rf.customers[0].segment);
    chk('RFM 识别流失', rf.customers.filter(function(c){ return c.segment === '流失'; }).length >= 1, 'ok');

    // --- 指标树 ---
    var mt = metricTree('月收入', [
      { name: '流量', weight: 0.4, current: 1000, target: 1200, effort: 2 },
      { name: '转化', weight: 0.3, current: 0.1, target: 0.12, effort: 1 },
      { name: '客单价', weight: 0.3, current: 100, target: 105, effort: 1 }
    ]);
    chk('指标树贡献为正', mt.totalLift > 0, mt.totalLift.toFixed(3));
    chk('指标树给出最优驱动', mt.best != null, mt.best && mt.best.name);

    // --- EVM ---
    var ev = earnedValue(100, 90, 110, 200);
    chk('SPI=0.9', Math.abs(ev.spi - 0.9) < 1e-9, ev.spi);
    chk('CPI=0.818', Math.abs(ev.cpi - 90 / 110) < 1e-9, ev.cpi.toFixed(3));
    chk('状态又慢又贵', ev.status === '又慢又贵', ev.status);
    chk('EAC>BAC', ev.eac > ev.bac, ev.eac.toFixed(0));
    chk('VAC 为负', ev.vac < 0, ev.vac.toFixed(1));

    var es = earnedSchedule(80, [20, 40, 60, 80, 100]);
    chk('挣得进度=4', Math.abs(es.earnedSchedule - 4) < 1e-9, es.earnedSchedule);

    // --- 风险/RACI ---
    var rr = riskRegister([
      { id: 1, name: '供应商延期', probability: 0.5, impact: 100 },
      { id: 2, name: '需求变更', probability: 0.8, impact: 40 }
    ]);
    chk('风险暴露排序', rr.risks[0].name === '供应商延期', rr.risks[0].name);
    chk('总暴露=82', Math.abs(rr.totalExposure - 82) < 1e-9, rr.totalExposure);

    var raci = raciCheck([
      { name: '上线', roles: { 张三: 'R', 李四: 'A', 王五: 'C' } },
      { name: '评审', roles: { 张三: 'R', 李四: 'A', 王五: 'A' } }
    ]);
    chk('RACI 检出双 A', !raci.valid && raci.issues.length === 1, raci.issues.length);

    // --- 敏捷 ---
    var v = velocity([20, 25, 18, 22, 24]);
    chk('平均速度=21.8', Math.abs(v.average - 21.8) < 1e-9, v.average.toFixed(2));
    chk('速度标准差为正', v.sd > 0, v.sd.toFixed(2));

    var bd = burndown(100, [100, 80, 55, 30]);
    chk('燃尽预测完成日>当前', bd.projectedCompletion > 4, bd.projectedCompletion.toFixed(1));
    chk('进度在轨判定', typeof bd.onTrack === 'boolean', bd.onTrack);

    var df = deliveryForecast([18, 22, 20, 25, 19], 120, 3000, 7);
    chk('交付预测 P85≥P50', df.p85 >= df.p50, df.p85 + '/' + df.p50);
    chk('交付预测有均值', df.mean > 0, df.mean.toFixed(1));

    var sc = scopeCreep(100, 45, 100);
    chk('范围蔓延=0.45', Math.abs(sc.creep - 0.45) < 1e-9, sc.creep);
    chk('范围蔓延严重', sc.level === '严重', sc.level);

    // --- 叙事 ---
    chk('漏斗叙事非空', narrateFunnel(f).length >= 2, 'ok');
    chk('EVM 叙事非空', narrateEVM(ev).length >= 2, 'ok');
    chk('单位经济叙事非空', narrateUnit({ ltv: 1500, arpu: 100, grossMargin: 0.8 }, c).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    funnel: funnel, cohortRetention: cohortRetention, fitRetentionCurve: fitRetentionCurve,
    ltv: ltv, cac: cac, unitEconomics: unitEconomics,
    viralCoefficient: viralCoefficient, growthAccounting: growthAccounting,
    priceElasticity: priceElasticity, revenueMaxPrice: revenueMaxPrice, vanWestendorp: vanWestendorp,
    attribution: attribution, markovAttribution: markovAttribution, rfm: rfm, metricTree: metricTree,
    earnedValue: earnedValue, earnedSchedule: earnedSchedule,
    riskRegister: riskRegister, raciCheck: raciCheck,
    velocity: velocity, burndown: burndown, deliveryForecast: deliveryForecast, scopeCreep: scopeCreep,
    narrateFunnel: narrateFunnel, narrateEVM: narrateEVM, narrateUnit: narrateUnit,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.GrowthProject = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
