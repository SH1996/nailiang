/* ===== scripts/deep/71-temporal-nets.js ===== */
/* ============================================================================
 * 71 · 时间约束：把「先做这个，再做那个」变成可以计算的区间
 * ----------------------------------------------------------------------------
 * 计划出问题，多半不是「没想到」，而是「约束之间互相打架」——
 * A 要在 B 之后，B 要在 C 之前，C 又必须和 A 同时开始。
 * 这类矛盾不需要灵感，只需要把时间当成区间、把关系当成边，然后算一遍。
 *
 * 本模块实现：
 *   简单时间网络 STN：差分约束、Bellman-Ford 一致性、最早/最晚时间、松弛
 *   时间约束满足问题 TCSP：析取约束的一致性
 *   Allen 区间代数 13 种关系、组合表（用弱序枚举精确生成）、路径一致性
 *   实时调度：RM 利用率上界、EDF 可行性、响应时间分析、优先级天花板
 *   时间 Petri 网：使能与触发
 *   工作日历：营业日加减、跨时区会议窗口、节假日顺延
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }

  /* --------------------------------------------------------------------------
   * 1. STN：简单时间网络
   * ------------------------------------------------------------------------ */

  /**
   * 约束 x_j - x_i ≤ w 表示一条 i→j 的边。
   * 「A 在 B 之后至少 3」写成 x_A - x_B ≥ 3，即 x_B - x_A ≤ -3。
   * 一致性 = 图中没有负环。这是整个调度可行性的代数形式。
   */
  function stn(nodes, constraints){
    var idx = {}, i, j;
    for (i = 0; i < nodes.length; i++) idx[nodes[i]] = i;
    var n = nodes.length;
    if (!n) return { consistent: true, earliest: {}, latest: {}, slack: {}, criticalPath: [] };

    /* 建两张图：
     *   上界图 i→j (w=ub)：x_j ≤ x_i + w，最短路给出「最晚」；
     *   下界图 i→j (w=-lb)：x_j ≥ x_i + lb，最短路取负给出「最早」。
     * 参考点固定为第一个节点（时间原点），不再用超级源点——否则所有最晚值都会被压成 0。 */
    var ubEdges = [], lbEdges = [];
    for (j = 0; j < constraints.length; j++){
      var c = constraints[j];
      if (idx[c.from] === undefined || idx[c.to] === undefined) continue;
      if (c.ub !== undefined && c.ub !== null) ubEdges.push({ from: idx[c.from], to: idx[c.to], w: c.ub });
      if (c.lb !== undefined && c.lb !== null) lbEdges.push({ from: idx[c.from], to: idx[c.to], w: -c.lb });
    }

    function bellman(edges){
      var d = [];
      for (i = 0; i < n; i++) d.push(Infinity);
      d[0] = 0;
      var it, k, changed = true;
      for (it = 0; it < n && changed; it++){
        changed = false;
        for (k = 0; k < edges.length; k++){
          var e = edges[k];
          if (d[e.from] === Infinity) continue;
          if (d[e.from] + e.w < d[e.to] - 1e-12){ d[e.to] = d[e.from] + e.w; changed = true; }
        }
      }
      if (changed){
        for (k = 0; k < edges.length; k++){
          var e2 = edges[k];
          if (d[e2.from] === Infinity) continue;
          if (d[e2.from] + e2.w < d[e2.to] - 1e-12) return { ok: false, d: d };
        }
      }
      return { ok: true, d: d };
    }

    var ub = bellman(ubEdges), lb = bellman(lbEdges);
    var consistent = ub.ok && lb.ok;

    var earliest = {}, latest = {}, slack = {};
    for (i = 0; i < n; i++){
      var e0 = lb.d[i] === Infinity ? -Infinity : -lb.d[i];
      var l0 = ub.d[i] === Infinity ? Infinity : ub.d[i];
      earliest[nodes[i]] = e0;
      latest[nodes[i]] = l0;
      slack[nodes[i]] = (isFinite(e0) && isFinite(l0)) ? l0 - e0 : Infinity;
    }

    var criticalPath = consistent ? nodes.filter(function(nd){
      return isFinite(slack[nd]) && Math.abs(slack[nd]) < 1e-9;
    }) : [];

    return {
      consistent: consistent, earliest: earliest, latest: latest, slack: slack,
      criticalPath: criticalPath,
      makespan: consistent ? Math.max.apply(null, nodes.map(function(nd){ return isFinite(earliest[nd]) ? earliest[nd] : 0; })) : Infinity,
      negativeCycle: consistent ? null : '存在负环：下界与上界无法同时满足'
    };
  }

  /** 两个时刻之间允许的间隔：由约束直接推出 [lb, ub]。 */
  function separation(constraints, a, b){
    var lb = -Infinity, ub = Infinity, i;
    for (i = 0; i < constraints.length; i++){
      var c = constraints[i];
      if (c.from === a && c.to === b){
        if (c.ub !== undefined) ub = Math.min(ub, c.ub);
        if (c.lb !== undefined) lb = Math.max(lb, c.lb);
      }
      if (c.from === b && c.to === a){
        if (c.ub !== undefined) lb = Math.max(lb, -c.ub);
        if (c.lb !== undefined) ub = Math.min(ub, -c.lb);
      }
    }
    return { lb: lb, ub: ub, feasible: lb <= ub + 1e-12 };
  }

  /**
   * TCSP：约束可以是「若干个区间之一」。
   * 这里用回溯：逐个析取分支，检查 STN 是否一致，找到第一个可行解。
   */
  function tcsp(nodes, disjunctions, maxNodes){
    maxNodes = maxNodes || 20000;
    var best = null, visited = 0;
    function rec(i, chosen){
      if (visited++ > maxNodes) return false;
      if (i >= disjunctions.length){
        var res = stn(nodes, chosen);
        if (res.consistent){ best = { constraints: chosen.slice(), stn: res }; return true; }
        return false;
      }
      var options = disjunctions[i].options || [disjunctions[i]];
      for (var k = 0; k < options.length; k++){
        chosen.push(options[k]);
        if (rec(i + 1, chosen)) return true;
        chosen.pop();
      }
      return false;
    }
    var ok = rec(0, []);
    return { feasible: ok, solution: best, visited: visited };
  }

  /* --------------------------------------------------------------------------
   * 2. Allen 区间代数
   * ------------------------------------------------------------------------ */

  var ALLEN = ['before', 'meets', 'overlaps', 'finishedBy', 'contains', 'starts',
               'equals', 'startedBy', 'during', 'finishes', 'overlappedBy', 'metBy', 'after'];

  var ALLEN_ZH = {
    before: '在前', meets: '紧邻前', overlaps: '部分重叠', finishedBy: '被包含且同尾',
    contains: '包含', starts: '同头在前', equals: '相同', startedBy: '同头被包含',
    during: '在中间', finishes: '同尾在后', overlappedBy: '被部分重叠', metBy: '紧邻后', after: '在后'
  };

  function allenMask(list){
    var m = 0;
    for (var i = 0; i < list.length; i++){
      var k = ALLEN.indexOf(list[i]);
      if (k >= 0) m |= (1 << k);
    }
    return m;
  }

  function maskToList(m){
    var out = [];
    for (var i = 0; i < ALLEN.length; i++) if (m & (1 << i)) out.push(ALLEN[i]);
    return out;
  }

  function converseMask(m){
    var out = 0;
    for (var i = 0; i < ALLEN.length; i++){
      if (!(m & (1 << i))) continue;
      var name = ALLEN[i];
      var inv = {
        before: 'after', after: 'before', meets: 'metBy', metBy: 'meets',
        overlaps: 'overlappedBy', overlappedBy: 'overlaps',
        during: 'contains', contains: 'during',
        starts: 'startedBy', startedBy: 'starts',
        finishes: 'finishedBy', finishedBy: 'finishes',
        equals: 'equals'
      }[name];
      out |= (1 << ALLEN.indexOf(inv));
    }
    return out;
  }

  /**
   * 用 6 个端点的弱序（allow ties）枚举所有情形，从而精确得到组合表。
   * 手工抄表极易出错；让机器在 4683 种序里数一遍，反而更可靠。
   */
  var WEAK_ORDERS = (function(){
    /* 6 个端点的全部弱序（允许并列）。共 4683 种。
     * 直接枚举 6^6 种等级赋值再去重，比手推组合表可靠得多。 */
    var elements = ['As', 'Ae', 'Bs', 'Be', 'Cs', 'Ce'];
    var seen = {}, results = [];
    var total = Math.pow(elements.length, elements.length);
    for (var code = 0; code < total; code++){
      var raw = [], c = code, i;
      for (i = 0; i < elements.length; i++){ raw.push(c % 6); c = Math.floor(c / 6); }
      // 归一化：最小等级为 0，且等级必须连续
      var mn = Math.min.apply(null, raw), use = {}, ok = true;
      for (i = 0; i < raw.length; i++){ raw[i] -= mn; use[raw[i]] = 1; }
      var mx = Math.max.apply(null, raw);
      for (i = 0; i <= mx; i++) if (!use[i]) { ok = false; break; }
      if (!ok) continue;
      var key = raw.join(',');
      if (seen[key]) continue;
      seen[key] = 1;
      var pos = {};
      for (i = 0; i < elements.length; i++) pos[elements[i]] = raw[i];
      results.push(pos);
    }
    return results;
  })();

  function relationFromPos(pos, x1, x2, y1, y2){
    // 返回 (X interval) 对 (Y interval) 的 Allen 关系名
    var xs = pos[x1], xe = pos[x2], ys = pos[y1], ye = pos[y2];
    if (xe < ys) return 'before';
    if (xe === ys) return 'meets';
    if (xs === ys && xe === ye) return 'equals';
    if (xs === ys && xe < ye) return 'starts';
    if (xs === ys && xe > ye) return 'startedBy';
    if (xs > ys && xe === ye) return 'finishes';
    if (xs < ys && xe === ye) return 'finishedBy';
    if (xs > ys && xe < ye) return 'during';
    if (xs < ys && xe > ye) return 'contains';
    if (xs < ys && xe > ys && xe < ye) return 'overlaps';
    if (xs > ys && xs < ye && xe > ye) return 'overlappedBy';
    if (xs === ye) return 'metBy';
    if (xs > ye) return 'after';
    return null;
  }

  function allenRelation(intervalA, intervalB){
    var pos = { As: intervalA[0], Ae: intervalA[1], Bs: intervalB[0], Be: intervalB[1], Cs: 0, Ce: 0 };
    return relationFromPos(pos, 'As', 'Ae', 'Bs', 'Be');
  }

  /** 组合：A r1 B 且 B r2 C ⇒ A r3 C 的可能集合。 */
  function allenCompose(m1, m2){
    var out = 0, i;
    var r1set = maskToList(m1), r2set = maskToList(m2);
    for (i = 0; i < WEAK_ORDERS.length; i++){
      var pos = WEAK_ORDERS[i];
      // 区间必须非退化：起点严格早于终点
      if (pos.As >= pos.Ae || pos.Bs >= pos.Be || pos.Cs >= pos.Ce) continue;
      var ab = relationFromPos(pos, 'As', 'Ae', 'Bs', 'Be');
      if (r1set.indexOf(ab) < 0) continue;
      var bc = relationFromPos(pos, 'Bs', 'Be', 'Cs', 'Ce');
      if (r2set.indexOf(bc) < 0) continue;
      var ac = relationFromPos(pos, 'As', 'Ae', 'Cs', 'Ce');
      if (ac) out |= (1 << ALLEN.indexOf(ac));
    }
    return out;
  }

  /**
   * 路径一致性：对每个三元组做 R_ik ← R_ik ∩ (R_ij ∘ R_jk)。
   * 若某个约束变空，说明整组关系不可满足。
   */
  function pathConsistency(network){
    // network: { nodes: [...], rel: { 'A|B': mask } }
    var nodes = network.nodes, n = nodes.length;
    var R = {}, i, j, k, iter;
    for (i = 0; i < n; i++){
      for (j = 0; j < n; j++){
        var key = nodes[i] + '|' + nodes[j];
        if (i === j) R[key] = allenMask(['equals']);
        else R[key] = network.rel[key] !== undefined ? network.rel[key] : ((1 << 13) - 1);
      }
    }
    var changed = true, rounds = 0, contradiction = null;
    while (changed && rounds < 30){
      changed = false; rounds++;
      for (i = 0; i < n; i++){
        for (j = 0; j < n; j++){
          if (i === j) continue;
          for (k = 0; k < n; k++){
            if (k === i || k === j) continue;
            var kj = nodes[k] + '|' + nodes[j];
            var ik = nodes[i] + '|' + nodes[k];
            var ij = nodes[i] + '|' + nodes[j];
            var comp = allenCompose(R[ik], R[kj]);
            var newMask = R[ij] & comp;
            if (newMask !== R[ij]){
              R[ij] = newMask;
              R[nodes[j] + '|' + nodes[i]] = converseMask(newMask);
              changed = true;
              if (newMask === 0 && !contradiction) contradiction = { i: nodes[i], j: nodes[j] };
            }
          }
        }
      }
    }
    return { relations: R, consistent: !contradiction, contradiction: contradiction, rounds: rounds };
  }

  /* --------------------------------------------------------------------------
   * 3. 实时调度
   * ------------------------------------------------------------------------ */

  /**
   * RM（速率单调）：周期越短优先级越高。
   * 利用率上界 n(2^{1/n}-1)：n=1 是 1，n→∞ 收敛到 ln2≈0.693。
   * 超过上界不一定不可调度，但低于上界一定可调度。
   */
  function rmBound(n){
    return n * (Math.pow(2, 1 / n) - 1);
  }

  function rmSchedulable(tasks){
    var U = 0, i;
    for (i = 0; i < tasks.length; i++) U += tasks[i].c / tasks[i].t;
    var bound = rmBound(tasks.length);
    return {
      utilization: U, bound: bound,
      sufficient: U <= bound + 1e-12,
      necessary: U <= 1 + 1e-12,
      verdict: U <= bound ? 'RM 保证可调度' : (U <= 1 ? '上界不保证，需精确分析' : '一定不可调度')
    };
  }

  /**
   * 响应时间分析：R = C + Σ ceil(R/T_j)·C_j。
   * 迭代到不动点；若 R 超过自己的周期，就不可调度。
   * 它比利用率检验精确，因为它考虑了实际的相位关系。
   */
  function responseTime(tasks, idx){
    var task = tasks[idx], R = task.c, i, iter = 0;
    while (iter++ < 100){
      var interference = 0;
      for (i = 0; i < tasks.length; i++){
        if (i === idx) continue;
        if (tasks[i].priority >= task.priority) continue; // 只算更高优先级
        interference += Math.ceil(R / tasks[i].t) * tasks[i].c;
      }
      var newR = task.c + interference;
      if (Math.abs(newR - R) < 1e-9) break;
      if (newR > task.t * 10) return { r: Infinity, schedulable: false, iterations: iter };
      R = newR;
    }
    return { r: R, schedulable: R <= task.t + 1e-9, slack: task.t - R, iterations: iter };
  }

  function edfSchedulable(tasks){
    var U = 0, i;
    for (i = 0; i < tasks.length; i++) U += tasks[i].c / tasks[i].t;
    return {
      utilization: U, feasible: U <= 1 + 1e-12,
      verdict: U <= 1 ? 'EDF 可调度（利用率判据是充要的）' : 'EDF 也不可调度'
    };
  }

  /**
   * 截止期不是周期时，用需求界函数：
   * dbf(t) = Σ max(0, (floor((t-D)/T)+1)·C)，要求 dbf(t) ≤ t。
   */
  function demandBound(tasks, horizon){
    var points = [], i, t;
    for (i = 0; i < tasks.length; i++){
      for (t = tasks[i].d; t <= horizon; t += tasks[i].t) points.push(t);
    }
    points.sort(function(a, b){ return a - b; });
    var worst = { t: 0, slack: Infinity }, violations = [];
    for (var pi = 0; pi < points.length; pi++){
      var tt = points[pi], demand = 0;
      for (i = 0; i < tasks.length; i++){
        var jobs = Math.floor((tt - tasks[i].d) / tasks[i].t) + 1;
        if (jobs > 0) demand += jobs * tasks[i].c;
      }
      var slack = tt - demand;
      if (slack < worst.slack) worst = { t: tt, demand: demand, slack: slack };
      if (slack < -1e-9) violations.push({ t: tt, demand: demand, slack: slack });
    }
    return { feasible: violations.length === 0, worst: worst, violations: violations };
  }

  /** 优先级天花板：共享资源的任务继承最高优先级，防止优先级反转。 */
  function priorityCeiling(tasks, resources){
    // resources: { name: [taskIndices] }
    var ceilings = {};
    for (var r in resources){
      if (!Object.prototype.hasOwnProperty.call(resources, r)) continue;
      var maxP = -Infinity;
      for (var i = 0; i < resources[r].length; i++){
        maxP = Math.max(maxP, tasks[resources[r][i]].priority);
      }
      ceilings[r] = maxP;
    }
    return { ceilings: ceilings, note: '持有资源时把优先级临时抬到天花板，阻塞时间被限制在一次临界区内' };
  }

  /* --------------------------------------------------------------------------
   * 4. 时间 Petri 网
   * ------------------------------------------------------------------------ */

  /**
   * 时间 Petri 网：每个变迁有一个 [最早, 最晚] 触发区间。
   * 它用来验证「这段流程最快多久、最慢多久」，而不是只看平均。
   */
  function timePetriNet(spec, opts){
    opts = opts || {};
    var steps = opts.steps || 50;
    var marking = {};
    for (var p in spec.places) if (Object.prototype.hasOwnProperty.call(spec.places, p)) marking[p] = spec.places[p];
    var clock = {};
    var log = [], t = 0, s;
    for (var tr in spec.transitions){
      if (Object.prototype.hasOwnProperty.call(spec.transitions, tr)) clock[tr] = 0;
    }
    for (s = 0; s < steps; s++){
      var fired = null;
      for (var name in spec.transitions){
        if (!Object.prototype.hasOwnProperty.call(spec.transitions, name)) continue;
        var tr2 = spec.transitions[name];
        var enabled = tr2.in.every(function(pl){ return (marking[pl] || 0) > 0; });
        if (enabled && clock[name] >= tr2.earliest){
          fired = name;
          break;
        }
      }
      if (!fired){
        t++;
        for (var k in clock){
          if (Object.prototype.hasOwnProperty.call(clock, k)) clock[k]++;
        }
        continue;
      }
      var ft = spec.transitions[fired];
      ft.in.forEach(function(pl){ marking[pl]--; });
      ft.out.forEach(function(pl){ marking[pl] = (marking[pl] || 0) + 1; });
      clock[fired] = 0;
      log.push({ step: s, transition: fired, time: t });
      t++;
      for (var k2 in clock){
        if (Object.prototype.hasOwnProperty.call(clock, k2)) clock[k2]++;
      }
    }
    return { log: log, marking: marking, time: t, firedCount: log.length };
  }

  /* --------------------------------------------------------------------------
   * 5. 工作日历
   * ------------------------------------------------------------------------ */

  function toDate(d){
    if (d instanceof Date) return new Date(d.getTime());
    if (typeof d === 'string') return new Date(d + 'T00:00:00Z');
    return new Date(d);
  }
  function ymd(d){
    return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
  }
  function isWeekend(d){
    var w = d.getUTCDay();
    return w === 0 || w === 6;
  }
  function isBusinessDay(d, holidays){
    if (isWeekend(d)) return false;
    var k = ymd(d);
    return !(holidays || []).some(function(h){ return ymd(toDate(h)) === k; });
  }

  /** 营业日加法：跳过周末与节假日。 */
  function addBusinessDays(start, days, holidays){
    var d = toDate(start), step = days >= 0 ? 1 : -1, remaining = Math.abs(days), guard = 0;
    while (remaining > 0 && guard++ < 10000){
      d.setUTCDate(d.getUTCDate() + step);
      if (isBusinessDay(d, holidays)) remaining--;
    }
    return d;
  }

  /** 两个日期之间的营业日数（不含起始、含结束）。 */
  function businessDaysBetween(a, b, holidays){
    var d = toDate(a), end = toDate(b), count = 0, guard = 0;
    var step = end >= d ? 1 : -1;
    while (ymd(d) !== ymd(end) && guard++ < 10000){
      d.setUTCDate(d.getUTCDate() + step);
      if (isBusinessDay(d, holidays)) count += step;
    }
    return count;
  }

  /** 跨时区找一个「双方都在工作时间」的会议窗口。 */
  function meetingWindow(offsetA, offsetB, startHour, endHour, preferredHour){
    preferredHour = preferredHour || 10;
    var best = null, h;
    for (h = 0; h < 24; h++){
      var localA = (h + offsetA + 24) % 24;
      var localB = (h + offsetB + 24) % 24;
      if (localA >= startHour && localA <= endHour && localB >= startHour && localB <= endHour){
        var score = Math.abs(localA - preferredHour) + Math.abs(localB - preferredHour);
        if (!best || score < best.score) best = { utcHour: h, hourA: localA, hourB: localB, score: score };
      }
    }
    return best || { none: true, note: '没有双方都在工作时间的窗口——只能有人让步' };
  }

  /* --------------------------------------------------------------------------
   * 6. 叙事
   * ------------------------------------------------------------------------ */

  function narrateSTN(res){
    var out = [];
    if (!res.consistent) return ['约束互相矛盾：存在负环，说明「A 之后 B、B 之后 C、C 之后 A」这类冲突。'];
    out.push('最早可完成时间 ' + Math.max.apply(null, Object.keys(res.earliest).map(function(k){ return res.earliest[k]; })).toFixed(1) + '。');
    out.push('关键节点（松弛为 0）：' + res.criticalPath.join('、') + '——它们一拖，整个计划就拖。');
    var tight = Object.keys(res.slack).filter(function(k){ return res.slack[k] > 0 && res.slack[k] < 1; });
    if (tight.length) out.push('接近关键的节点：' + tight.join('、') + '，缓冲只剩不到 1 个单位。');
    return out;
  }

  function narrateAllen(mask, label){
    var list = maskToList(mask);
    return ['「' + label + '」的所有可能关系：' + list.map(function(r){ return ALLEN_ZH[r] || r; }).join('、') + '。',
            '关系越少，说明约束越紧；只剩一个时，时间结构就完全确定了。'];
  }

  function narrateRM(r){
    var out = [];
    out.push('总利用率 ' + (r.utilization * 100).toFixed(1) + '%，RM 上界 ' + (r.bound * 100).toFixed(1) + '%。');
    out.push(r.verdict + '。');
    out.push('接近 100% 时，任何一次抖动都会导致错过截止期——留 20% 余量不是浪费，是保险。');
    return out;
  }

  function narrateRTA(r){
    if (!isFinite(r.r)) return ['响应时间发散：这套任务集在当前优先级下不可调度。'];
    return ['最坏响应时间 ' + r.r.toFixed(2) + '，截止期余量 ' + r.slack.toFixed(2) + '。',
            r.schedulable ? '可调度，但余量只够一次中断抖动。' : '不可调度：需要在设计上减少关键区或拆分任务。'];
  }

  /* --------------------------------------------------------------------------
   * 7. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- STN 一致 ---
    var stn1 = stn(['A', 'B', 'C'], [
      { from: 'A', to: 'B', lb: 2, ub: 5 },
      { from: 'B', to: 'C', lb: 3, ub: 4 }
    ]);
    chk('STN 一致', stn1.consistent === true, 'ok');
    chk('STN A 最早=0', Math.abs(stn1.earliest.A) < 1e-9, stn1.earliest.A);
    chk('STN C 最早=5', Math.abs(stn1.earliest.C - 5) < 1e-9, stn1.earliest.C);
    chk('STN C 最晚=9', Math.abs(stn1.latest.C - 9) < 1e-9, stn1.latest.C);
    chk('STN 关键节点含 A', stn1.criticalPath.indexOf('A') >= 0, stn1.criticalPath.join(','));

    // --- STN 不一致 ---
    var stn2 = stn(['A', 'B'], [
      { from: 'A', to: 'B', lb: 5, ub: 10 },
      { from: 'B', to: 'A', lb: 5, ub: 10 }
    ]);
    chk('STN 负环被检出', stn2.consistent === false, 'ok');

    // --- separation ---
    var sep = separation([{ from: 'A', to: 'B', lb: 2, ub: 5 }], 'A', 'B');
    chk('间隔 lb=2', sep.lb === 2, sep.lb);
    chk('间隔 ub=5', sep.ub === 5, sep.ub);

    // --- TCSP ---
    var tc = tcsp(['A', 'B'], [
      { options: [{ from: 'A', to: 'B', lb: 1, ub: 2 }, { from: 'A', to: 'B', lb: 8, ub: 9 }] }
    ]);
    chk('TCSP 可满足', tc.feasible === true, tc.visited);

    // --- Allen 关系判定 ---
    chk('Allen before', allenRelation([0, 1], [2, 3]) === 'before', allenRelation([0, 1], [2, 3]));
    chk('Allen meets', allenRelation([0, 1], [1, 2]) === 'meets', allenRelation([0, 1], [1, 2]));
    chk('Allen equals', allenRelation([0, 1], [0, 1]) === 'equals', allenRelation([0, 1], [0, 1]));
    chk('Allen during', allenRelation([1, 2], [0, 3]) === 'during', allenRelation([1, 2], [0, 3]));
    chk('Allen overlaps', allenRelation([0, 2], [1, 3]) === 'overlaps', allenRelation([0, 2], [1, 3]));

    // --- Allen 组合 ---
    var beforeM = allenMask(['before']), meetsM = allenMask(['meets']), eqM = allenMask(['equals']);
    var compBB = allenCompose(beforeM, beforeM);
    chk('before∘before=before', maskToList(compBB).join(',') === 'before', maskToList(compBB).join(','));
    var compMM = allenCompose(meetsM, meetsM);
    chk('meets∘meets=before', maskToList(compMM).join(',') === 'before', maskToList(compMM).join(','));
    var compEq = allenCompose(eqM, beforeM);
    chk('equals∘before=before', maskToList(compEq).join(',') === 'before', maskToList(compEq).join(','));
    var compMB = allenCompose(meetsM, beforeM);
    chk('meets∘before=before', maskToList(compMB).join(',') === 'before', maskToList(compMB).join(','));
    chk('converse(before)=after', maskToList(converseMask(beforeM)).join(',') === 'after', maskToList(converseMask(beforeM)).join(','));

    // --- 路径一致性 ---
    var pc = pathConsistency({
      nodes: ['A', 'B', 'C'],
      rel: {
        'A|B': allenMask(['before']),
        'B|C': allenMask(['before']),
        'A|C': (1 << 13) - 1
      }
    });
    chk('路径一致性收紧 A|C', maskToList(pc.relations['A|C']).join(',') === 'before', maskToList(pc.relations['A|C']).join(','));
    chk('路径一致性未矛盾', pc.consistent === true, 'ok');
    var pcBad = pathConsistency({
      nodes: ['A', 'B', 'C'],
      rel: { 'A|B': allenMask(['before']), 'B|C': allenMask(['before']), 'A|C': allenMask(['after']) }
    });
    chk('矛盾网络被检出', pcBad.consistent === false, 'ok');

    // --- RM ---
    chk('RM 上界 n=1 为 1', Math.abs(rmBound(1) - 1) < 1e-12, rmBound(1));
    chk('RM 上界 n=3≈0.7798', Math.abs(rmBound(3) - 0.779763) < 1e-5, rmBound(3));
    chk('RM 上界随 n 下降', rmBound(10) < rmBound(3), rmBound(10).toFixed(3));
    var rm = rmSchedulable([
      { c: 1, t: 10, priority: 1 }, { c: 2, t: 20, priority: 2 }, { c: 3, t: 40, priority: 3 }
    ]);
    chk('RM 利用率=0.275', Math.abs(rm.utilization - 0.275) < 1e-12, rm.utilization);
    chk('RM 保证可调度', rm.sufficient === true, rm.verdict);

    // --- RTA ---
    var rta = responseTime([
      { c: 1, t: 10, priority: 1 },
      { c: 2, t: 20, priority: 2 },
      { c: 3, t: 40, priority: 3 }
    ], 2);
    chk('RTA 有限', isFinite(rta.r), rta.r.toFixed(2));
    chk('RTA 可调度', rta.schedulable === true, rta.slack.toFixed(2));
    chk('RTA 大于自身执行时间', rta.r >= 3, rta.r.toFixed(2));

    // --- EDF ---
    var edf = edfSchedulable([{ c: 3, t: 10 }, { c: 4, t: 20 }]);
    chk('EDF U=0.5 可行', edf.feasible === true, edf.utilization.toFixed(2));
    var edf2 = edfSchedulable([{ c: 8, t: 10 }, { c: 4, t: 10 }]);
    chk('EDF U>1 不可行', edf2.feasible === false, edf2.utilization.toFixed(2));

    // --- 需求界 ---
    var dbf = demandBound([{ c: 2, t: 10, d: 10 }, { c: 3, t: 20, d: 20 }], 200);
    chk('需求界可行', dbf.feasible === true, dbf.worst.slack.toFixed(2));

    // --- 优先级天花板 ---
    var pc2 = priorityCeiling(
      [{ priority: 1 }, { priority: 2 }, { priority: 3 }],
      { R1: [0, 2], R2: [1] }
    );
    chk('天花板取最高优先级', pc2.ceilings.R1 === 3, pc2.ceilings.R1);

    // --- 时间 Petri 网 ---
    var tpn = timePetriNet({
      places: { p1: 1, p2: 0, p3: 0 },
      transitions: {
        t1: { in: ['p1'], out: ['p2'], earliest: 1, latest: 2 },
        t2: { in: ['p2'], out: ['p3'], earliest: 2, latest: 3 }
      }
    }, { steps: 20 });
    chk('Petri 网触发两次', tpn.firedCount === 2, tpn.firedCount);
    chk('Petri 终态在 p3', tpn.marking.p3 === 1, tpn.marking.p3);

    // --- 工作日历 ---
    var hol = ['2026-01-01'];
    chk('周一到下周一=5 营业日', businessDaysBetween('2026-01-05', '2026-01-12') === 5, businessDaysBetween('2026-01-05', '2026-01-12'));
    var add = addBusinessDays('2026-01-05', 5);
    chk('加 5 营业日到周一', ymd(add) === 20260112, ymd(add));
    var addHol = addBusinessDays('2026-01-01', 1, hol);
    chk('跳过元旦', ymd(addHol) === 20260102, ymd(addHol));
    var mw = meetingWindow(8, -5, 9, 18, 10);
    chk('跨时区窗口存在或有说明', mw.none || (mw.hourA >= 9 && mw.hourB >= 9), mw.utcHour);

    // --- 叙事 ---
    chk('STN 叙事非空', narrateSTN(stn1).length >= 2, 'ok');
    chk('Allen 叙事非空', narrateAllen(compMB, 'A 到 C').length >= 2, 'ok');
    chk('RM 叙事非空', narrateRM(rm).length >= 2, 'ok');
    chk('RTA 叙事非空', narrateRTA(rta).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    stn: stn, separation: separation, tcsp: tcsp,
    ALLEN: ALLEN, ALLEN_ZH: ALLEN_ZH, allenMask: allenMask, maskToList: maskToList,
    converseMask: converseMask, allenRelation: allenRelation, allenCompose: allenCompose,
    pathConsistency: pathConsistency,
    rmBound: rmBound, rmSchedulable: rmSchedulable, responseTime: responseTime,
    edfSchedulable: edfSchedulable, demandBound: demandBound, priorityCeiling: priorityCeiling,
    timePetriNet: timePetriNet,
    addBusinessDays: addBusinessDays, businessDaysBetween: businessDaysBetween, meetingWindow: meetingWindow,
    narrateSTN: narrateSTN, narrateAllen: narrateAllen, narrateRM: narrateRM, narrateRTA: narrateRTA,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.TemporalNets = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
