/* ===== scripts/deep/77-org-attention.js ===== */
/* ============================================================================
 * 77 · 组织、注意力与流程：忙不等于有产出
 * ----------------------------------------------------------------------------
 * 知识工作者的产能不取决于「坐在椅子上的小时数」，而取决于
 * 「有没有一段不被打断的连续时间」。碎片化把 8 小时切成 16 个 30 分钟，
 * 看起来一样长，实际产出可能只剩三分之一。
 *
 * 本模块实现：
 *   流程效率、增值时间比、Little 定律下的在制品与周期时间
 *   WIP 上限仿真（限制在制，反而更快完成）
 *   批量大小：等待成本与处理成本的权衡
 *   会议成本、会议价值密度、该不该开
 *   注意力预算：按价值密度分配时间（背包）
 *   上下文切换与恢复延迟、日历碎片化指数、最长连续块
 *   深度工作排程、缓冲设置
 *   WSJF / RICE / 艾森豪威尔：三种优先级打分
 *   委派的比较优势、管理幅度与沟通通道、协调开销
 *   产能规划：可用工时 vs 需求工时
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function sq(x){ return x * x; }
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }

  /* --------------------------------------------------------------------------
   * 1. 流程效率
   * ------------------------------------------------------------------------ */

  /**
   * 流程效率 = 增值时间 / 总周期时间。
   * 大多数知识流程的这个数字在 5%–25% 之间——也就是说，
   * 一件活了 10 天，真正被处理的时间可能不到 1 天。
   */
  function flowEfficiency(touchTime, leadTime){
    if (leadTime <= 0) return { efficiency: 0, waitTime: 0 };
    return {
      efficiency: touchTime / leadTime,
      waitTime: leadTime - touchTime,
      ratio: touchTime > 0 ? leadTime / touchTime : Infinity,
      verdict: touchTime / leadTime > 0.4 ? '流程顺畅' : (touchTime / leadTime >= 0.2 ? '等待偏多' : '大部分时间在排队')
    };
  }

  /** Little 定律：周期时间 = 在制品 / 吞吐量。想更快，要么减 WIP，要么提吞吐。 */
  function littleLaw(wip, throughput){
    if (throughput <= 0) return { cycleTime: Infinity };
    return {
      cycleTime: wip / throughput, wip: wip, throughput: throughput,
      note: '在吞吐不变时，WIP 减半，周期时间就减半——这是唯一不需要「更努力」的加速方式'
    };
  }

  /**
   * WIP 上限仿真：限制同时进行的任务数，虽然「开始得晚」，
   * 但「完成得早」——因为排队被消灭了。
   */
  function wipLimitSim(tasks, wipLimit, opts){
    opts = opts || {};
    var teamSize = opts.teamSize || 1;
    var time = 0, completed = [], inProgress = [], queue = tasks.slice();
    var guard = 0;
    while ((queue.length || inProgress.length) && guard++ < 100000){
      while (inProgress.length < wipLimit && queue.length){
        var t = queue.shift();
        inProgress.push({ id: t.id, remaining: t.effort / teamSize, started: time });
      }
      if (!inProgress.length) break;
      /* 团队产能被所有在制任务平分：WIP 越高，每个任务推进得越慢。
       * 这正是「同时开六件事，六件都做不完」的数学形式。 */
      var active = inProgress.length;
      var rate = teamSize / active;
      var step = Math.min.apply(null, inProgress.map(function(x){ return x.remaining / rate; }));
      for (var i = 0; i < inProgress.length; i++) inProgress[i].remaining -= step * rate;
      time += step;
      var done = inProgress.filter(function(x){ return x.remaining <= 1e-9; });
      for (i = 0; i < done.length; i++){
        completed.push({ id: done[i].id, finished: time, cycle: time - done[i].started });
      }
      inProgress = inProgress.filter(function(x){ return x.remaining > 1e-9; });
    }
    return {
      completed: completed, makespan: time,
      avgCycle: mean(completed.map(function(c){ return c.cycle; })),
      throughput: completed.length / Math.max(time, 1e-9)
    };
  }

  /* --------------------------------------------------------------------------
   * 2. 批量大小
   * ------------------------------------------------------------------------ */

  /**
   * 批量越大，处理效率越高（摊薄准备成本），但等待越久（要等凑齐）。
   * 最优批量 = sqrt(2 × 等待成本 × 到达率 / 单位持有成本)。
   */
  function batchSize(arrivalRate, setupCost, holdingCost){
    var q = Math.sqrt(2 * arrivalRate * setupCost / Math.max(holdingCost, 1e-9));
    return {
      optimalBatch: q,
      waitTime: q / (2 * Math.max(arrivalRate, 1e-9)),
      setupPerItem: setupCost / q,
      note: '小批量 = 短等待 + 高频反馈；大批量 = 低准备成本 + 长反馈延迟'
    };
  }

  /* --------------------------------------------------------------------------
   * 3. 会议
   * ------------------------------------------------------------------------ */

  /**
   * 会议成本 = 人数 × 时薪 × 时长 + 切换成本。
   * 切换成本常被忽略：一个 30 分钟的会可能毁掉前后各 20 分钟的专注。
   */
  function meetingCost(attendees, hourlyRate, durationHours, opts){
    opts = opts || {};
    var switchPenalty = opts.switchPenalty === undefined ? 0.5 : opts.switchPenalty;
    var direct = attendees * hourlyRate * durationHours;
    var switching = attendees * hourlyRate * switchPenalty * 2 * (durationHours < 1 ? 0.5 : 1);
    return {
      direct: direct, switching: switching, total: direct + switching,
      perMinute: (direct + switching) / (durationHours * 60),
      note: '把成本念出来，很多会会自己消失'
    };
  }

  /** 会议价值密度：决策价值 / 成本。低于某个阈值就该改成文档。 */
  function meetingValue(decisionValue, cost, threshold){
    threshold = threshold || 1;
    var density = cost > 0 ? decisionValue / cost : Infinity;
    return {
      density: density,
      worthIt: density >= threshold,
      verdict: density >= 3 ? '值得开，且应该开好' : (density >= 1 ? '勉强，考虑压缩时长或人数' : '改成异步文档更划算')
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 注意力预算
   * ------------------------------------------------------------------------ */

  /**
   * 把有限的「高质量小时」分配给价值密度最高的任务。
   * 这是背包问题：时间就是容量，价值密度就是单位重量的价值。
   */
  function attentionBudget(hours, tasks){
    var sorted = tasks.slice().sort(function(a, b){ return (b.value / b.hours) - (a.value / a.hours); });
    var remaining = hours, chosen = [], totalValue = 0;
    for (var i = 0; i < sorted.length; i++){
      var t = sorted[i];
      if (t.hours <= remaining + 1e-9){
        chosen.push({ name: t.name, hours: t.hours, value: t.value });
        remaining -= t.hours;
        totalValue += t.value;
      } else if (remaining > 0 && t.partial !== false){
        // 允许部分投入：按比例拿价值
        var frac = remaining / t.hours;
        chosen.push({ name: t.name, hours: remaining, value: t.value * frac, partial: true });
        totalValue += t.value * frac;
        remaining = 0;
      }
    }
    return {
      allocation: chosen, totalValue: totalValue, leftover: remaining,
      efficiency: hours > 0 ? totalValue / hours : 0
    };
  }

  /**
   * 上下文切换成本：切换越频繁，有效产能越低。
   * 每次切换的恢复时间约 10–25 分钟，且随任务复杂度上升。
   */
  function contextSwitch(switchesPerDay, minutesPerSwitch, workHours){
    workHours = workHours || 8;
    var lost = switchesPerDay * minutesPerSwitch / 60;
    var effective = Math.max(workHours - lost, 0);
    return {
      lostHours: lost, effectiveHours: effective,
      efficiency: workHours > 0 ? effective / workHours : 0,
      note: '一天切 10 次、每次 15 分钟，就没了 2.5 小时——相当于每周少一天'
    };
  }

  /** 日历碎片化指数：连续块越碎，指数越高。 */
  function calendarFragmentation(blocks){
    // blocks: 每段可用分钟数
    if (!blocks.length) return { index: 1, longest: 0 };
    var total = sum(blocks), longest = Math.max.apply(null, blocks), n = blocks.length;
    // 指数 = 1 - (最长块 × 块数) / 总时长 的归一化
    var ideal = total / n;
    var index = 1 - ideal / Math.max(longest, 1e-9);
    return {
      index: clamp(index, 0, 1), longest: longest, count: n, total: total,
      deepWorkPossible: longest >= 90,
      verdict: longest >= 120 ? '有足够的深度工作窗口' : (longest >= 60 ? '只够浅层工作' : '几乎全是碎片')
    };
  }

  /** 深度工作排程：把任务放进最长的连续块，并留出缓冲。 */
  function deepWorkPlan(blocks, tasks, bufferRate){
    bufferRate = bufferRate === undefined ? 0.2 : bufferRate;
    var sortedBlocks = blocks.slice().sort(function(a, b){ return b - a; });
    var sortedTasks = tasks.slice().sort(function(a, b){ return b.priority - a.priority; });
    var plan = [], bi = 0;
    for (var i = 0; i < sortedTasks.length && bi < sortedBlocks.length; i++){
      var need = sortedTasks[i].hours * 60 * (1 + bufferRate);
      if (sortedBlocks[bi] >= need){
        plan.push({ task: sortedTasks[i].name, block: sortedBlocks[bi], used: need, leftover: sortedBlocks[bi] - need });
        bi++;
      } else {
        plan.push({ task: sortedTasks[i].name, unscheduled: true, reason: '没有足够长的连续块' });
      }
    }
    return { plan: plan, scheduled: plan.filter(function(p){ return !p.unscheduled; }).length, total: sortedTasks.length };
  }

  /** 中断成本：被打断后重新进入状态需要时间，且任务越难恢复越久。 */
  function interruptionCost(interruptions, resumeMinutes, depth){
    depth = depth || 1;
    var lost = interruptions * resumeMinutes * depth / 60;
    return {
      lostHours: lost,
      perInterruption: resumeMinutes * depth,
      note: '深度任务被打断一次，代价不是「几分钟」，而是「重新加载整个思维上下文」'
    };
  }

  /* --------------------------------------------------------------------------
   * 5. 优先级
   * ------------------------------------------------------------------------ */

  /**
   * WSJF：延迟成本 / 工作规模。它奖励「小且急」，
   * 惩罚「大而慢」——这正是敏捷里最有效的排序法。
   */
  function wsjf(items){
    var scored = items.map(function(it){
      var cod = (it.businessValue || 0) + (it.timeCriticality || 0) + (it.riskReduction || 0);
      return {
        name: it.name, costOfDelay: cod, jobSize: it.jobSize || 1,
        score: cod / Math.max(it.jobSize || 1, 1e-9)
      };
    });
    scored.sort(function(a, b){ return b.score - a.score; });
    return { ranking: scored, top: scored[0] };
  }

  /** RICE：reach × impact × confidence / effort。 */
  function rice(items){
    var scored = items.map(function(it){
      var score = (it.reach * it.impact * (it.confidence || 1)) / Math.max(it.effort, 1e-9);
      return { name: it.name, score: score };
    });
    scored.sort(function(a, b){ return b.score - a.score; });
    return { ranking: scored, top: scored[0] };
  }

  /** 艾森豪威尔矩阵：重要 × 紧急，四象限给出不同处置。 */
  function eisenhower(items){
    var quad = { do: [], schedule: [], delegate: [], delete: [] };
    for (var i = 0; i < items.length; i++){
      var it = items[i];
      if (it.important && it.urgent) quad.do.push(it.name);
      else if (it.important && !it.urgent) quad.schedule.push(it.name);
      else if (!it.important && it.urgent) quad.delegate.push(it.name);
      else quad.delete.push(it.name);
    }
    return {
      quadrants: quad,
      advice: '紧急且重要立刻做；重要不紧急要排期（否则迟早变紧急）；紧急不重要尽量委派；都不重要的删掉'
    };
  }

  /* --------------------------------------------------------------------------
   * 6. 组织
   * ------------------------------------------------------------------------ */

  /**
   * 委派的比较优势：如果你做这件事的机会成本高于对方，
   * 即使你做得更快，也应该委派——这是李嘉图的逻辑，不是「谁更闲」。
   */
  function delegation(yourRate, otherRate, yourOpportunity, taskHours){
    var yourCost = taskHours * yourOpportunity;
    var otherCost = (taskHours * (yourRate / Math.max(otherRate, 1e-9))) * (yourOpportunity * 0.4);
    return {
      yourOpportunityCost: yourCost, delegatedCost: otherCost,
      shouldDelegate: yourCost > otherCost,
      note: '即使你 3 小时能做完、对方要 6 小时，只要你那 3 小时能创造更高价值，就该给出'
    };
  }

  /** 管理幅度：n 个人的沟通通道数 = n(n-1)/2。 */
  function spanOfControl(n){
    var channels = n * (n - 1) / 2;
    return {
      people: n, channels: channels,
      note: '从 6 人加到 12 人，通道从 15 条变成 66 条——管理复杂度是平方级的'
    };
  }

  /** 协调开销：人越多，花在「对齐」上的比例越高（Brooks 定律的量化版）。 */
  function coordinationOverhead(n, overheadPerPair){
    overheadPerPair = overheadPerPair || 0.02;
    var pairs = n * (n - 1) / 2;
    var overhead = Math.min(pairs * overheadPerPair, 0.7);
    return {
      people: n, pairs: pairs, overhead: overhead,
      effectiveCapacity: n * (1 - overhead),
      note: '加人不是线性增产：协调成本会先吃掉新增产能，再吃掉原有产能'
    };
  }

  /* --------------------------------------------------------------------------
   * 7. 产能规划
   * ------------------------------------------------------------------------ */

  /**
   * 可用产能不等于名义工时：要扣掉会议、休假、行政、以及「真正专注的比例」。
   */
  function capacityPlanning(headcount, hoursPerWeek, opts){
    opts = opts || {};
    var meetingRate = opts.meetingRate === undefined ? 0.25 : opts.meetingRate;
    var adminRate = opts.adminRate === undefined ? 0.15 : opts.adminRate;
    var pto = opts.ptoWeeks === undefined ? 4 : opts.ptoWeeks;
    var weeks = 52 - pto;
    var gross = headcount * hoursPerWeek * weeks;
    var focused = gross * (1 - meetingRate - adminRate);
    return {
      grossHours: gross, focusHours: focused,
      focusRate: 1 - meetingRate - adminRate,
      perPersonWeek: hoursPerWeek * (1 - meetingRate - adminRate),
      note: '规划时用 focusHours，不要用 grossHours——后者是幻觉'
    };
  }

  /** 需求 vs 产能：缺口用加班补，还是砍范围，还是加人（有滞后）。 */
  function demandCapacityGap(demandHours, capacityHours, opts){
    opts = opts || {};
    var gap = demandHours - capacityHours;
    var hiringLeadWeeks = opts.hiringLeadWeeks || 8;
    return {
      gap: gap, utilization: capacityHours > 0 ? demandHours / capacityHours : Infinity,
      options: gap <= 0
        ? [{ action: '有余量', detail: '可以投入改进或预研' }]
        : [
            { action: '砍范围', detail: '需要砍掉约 ' + gap.toFixed(0) + ' 小时的工作' },
            { action: '加班', detail: '相当于每人每周多 ' + (gap / Math.max(capacityHours / 40, 1)).toFixed(1) + ' 小时' },
            { action: '加人', detail: '至少提前 ' + hiringLeadWeeks + ' 周启动，且短期会因协调成本更低效' }
          ]
    };
  }

  /* --------------------------------------------------------------------------
   * 8. 叙事
   * ------------------------------------------------------------------------ */

  function narrateFlow(f, l){
    var out = [];
    out.push('流程效率 ' + (f.efficiency * 100).toFixed(1) + '%，也就是 ' + f.waitTime.toFixed(1) + ' 个单位的时间在排队。');
    out.push('周期时间 ' + l.cycleTime.toFixed(2) + ' = 在制 ' + l.wip + ' / 吞吐 ' + l.throughput.toFixed(2) + '。');
    out.push('要更快，最有效的动作不是「催」，是「少开新活」。');
    return out;
  }

  function narrateMeeting(m){
    var out = [];
    out.push('这场会直接成本 ' + m.direct.toFixed(0) + '，算上切换 ' + m.total.toFixed(0) + '。');
    out.push('每分钟约 ' + m.perMinute.toFixed(1) + '——如果议题不值这个价，就该换成文档。');
    return out;
  }

  function narrateAttention(a){
    var out = [];
    out.push('这段注意力产出 ' + a.totalValue.toFixed(1) + '，效率 ' + a.efficiency.toFixed(2) + ' 价值/小时。');
    out.push('排序比努力更重要：同样的 8 小时，按价值密度分配能差出 2–3 倍。');
    return out;
  }

  function narrateFragmentation(c){
    var out = [];
    out.push('日历碎片化指数 ' + c.index.toFixed(2) + '，最长连续块 ' + c.longest + ' 分钟。');
    out.push(c.verdict + '。');
    if (!c.deepWorkPossible) out.push('没有 90 分钟的连续块，就别指望做出需要沉浸的工作——先把日历改造成块状。');
    return out;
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

    // --- 流程效率 ---
    var fe = flowEfficiency(1, 10);
    chk('流程效率=10%', Math.abs(fe.efficiency - 0.1) < 1e-12, fe.efficiency);
    chk('等待时间=9', fe.waitTime === 9, fe.waitTime);
    chk('效率低时判定为排队', fe.verdict.indexOf('排队') >= 0, fe.verdict);

    // --- Little ---
    var ll = littleLaw(20, 4);
    chk('Little 周期=5', Math.abs(ll.cycleTime - 5) < 1e-12, ll.cycleTime);
    chk('WIP 减半周期减半', Math.abs(littleLaw(10, 4).cycleTime - 2.5) < 1e-12, littleLaw(10, 4).cycleTime);

    // --- WIP 仿真 ---
    var tasks = [];
    for (var i = 0; i < 6; i++) tasks.push({ id: i, effort: 4 });
    var sim1 = wipLimitSim(tasks, 1, { teamSize: 1 });
    var sim6 = wipLimitSim(tasks, 6, { teamSize: 1 });
    chk('WIP=1 全部完成', sim1.completed.length === 6, sim1.completed.length);
    chk('WIP=1 平均周期更短', sim1.avgCycle < sim6.avgCycle, sim1.avgCycle.toFixed(1) + ' vs ' + sim6.avgCycle.toFixed(1));
    chk('总工期相同', Math.abs(sim1.makespan - sim6.makespan) < 1e-9, sim1.makespan + '/' + sim6.makespan);

    // --- 批量 ---
    var b = batchSize(10, 100, 2);
    chk('批量=√(2×10×100/2)', Math.abs(b.optimalBatch - Math.sqrt(1000)) < 1e-9, b.optimalBatch);
    chk('批量越大等待越久', b.waitTime > 0, b.waitTime);

    // --- 会议 ---
    var mc = meetingCost(8, 500, 1);
    chk('会议直接成本=4000', mc.direct === 4000, mc.direct);
    chk('含切换成本更高', mc.total > mc.direct, mc.total);
    var mv = meetingValue(1000, mc.total, 1);
    chk('会议价值密度可算', isFinite(mv.density), mv.density.toFixed(2));
    chk('低价值会议被判不值得', mv.worthIt === false, mv.verdict);

    // --- 注意力 ---
    var ab = attentionBudget(10, [
      { name: 'A', hours: 6, value: 60 },
      { name: 'B', hours: 4, value: 60 },
      { name: 'C', hours: 5, value: 20 }
    ]);
    chk('注意力分配总时长=10', Math.abs(sum(ab.allocation.map(function(x){ return x.hours; })) - 10) < 1e-9, 'ok');
    chk('高密度任务优先', ab.allocation[0].name === 'A' || ab.allocation[0].name === 'B', ab.allocation[0].name);
    chk('总价值>100', ab.totalValue > 100, ab.totalValue.toFixed(0));

    // --- 上下文切换 ---
    var cs = contextSwitch(10, 15, 8);
    chk('切换损失=2.5h', Math.abs(cs.lostHours - 2.5) < 1e-9, cs.lostHours);
    chk('有效工时=5.5h', Math.abs(cs.effectiveHours - 5.5) < 1e-9, cs.effectiveHours);

    // --- 碎片化 ---
    var cf = calendarFragmentation([120, 30, 30, 30, 30]);
    chk('碎片化指数在 (0,1)', cf.index > 0 && cf.index < 1, cf.index.toFixed(2));
    chk('最长块=120', cf.longest === 120, cf.longest);
    chk('有深度窗口', cf.deepWorkPossible === true, 'ok');
    var cf2 = calendarFragmentation([30, 30, 30]);
    chk('全碎片无深度窗口', cf2.deepWorkPossible === false, 'ok');

    // --- 深度工作 ---
    var dw = deepWorkPlan([180, 90], [{ name: '写方案', hours: 2, priority: 2 }, { name: '回邮件', hours: 0.5, priority: 1 }], 0.2);
    chk('深度工作有排程', dw.scheduled >= 1, dw.scheduled);

    // --- 中断 ---
    var ic = interruptionCost(5, 20, 1.5);
    chk('中断损失>0', ic.lostHours > 0, ic.lostHours.toFixed(2));

    // --- WSJF ---
    var w = wsjf([
      { name: '大项目', businessValue: 10, timeCriticality: 5, riskReduction: 5, jobSize: 20 },
      { name: '小修复', businessValue: 5, timeCriticality: 5, riskReduction: 2, jobSize: 2 }
    ]);
    chk('WSJF 小任务优先', w.top.name === '小修复', w.top.name);
    chk('WSJF 分数=CoD/规模', Math.abs(w.ranking[0].score - 6) < 1e-9, w.ranking[0].score);

    // --- RICE ---
    var ri = rice([
      { name: 'A', reach: 100, impact: 2, confidence: 0.8, effort: 4 },
      { name: 'B', reach: 200, impact: 1, confidence: 1, effort: 8 }
    ]);
    chk('RICE 排序', ri.ranking.length === 2, 'ok');
    chk('RICE A=40', Math.abs(ri.ranking[0].score - 40) < 1e-9, ri.ranking[0].score);

    // --- 艾森豪威尔 ---
    var ei = eisenhower([
      { name: '救火', important: true, urgent: true },
      { name: '学习', important: true, urgent: false },
      { name: '会议', important: false, urgent: true }
    ]);
    chk('四象限分类正确', ei.quadrants.do.length === 1 && ei.quadrants.schedule.length === 1, 'ok');

    // --- 委派 ---
    var dg = delegation(100, 150, 1000, 3);
    chk('委派判断为布尔', typeof dg.shouldDelegate === 'boolean', dg.shouldDelegate);

    // --- 管理幅度 ---
    chk('6 人 15 条通道', spanOfControl(6).channels === 15, spanOfControl(6).channels);
    chk('12 人 66 条通道', spanOfControl(12).channels === 66, spanOfControl(12).channels);

    // --- 协调开销 ---
    var co = coordinationOverhead(10, 0.02);
    chk('协调开销随人数上升', co.overhead > coordinationOverhead(5, 0.02).overhead, co.overhead.toFixed(2));
    chk('有效产能<人数', co.effectiveCapacity < 10, co.effectiveCapacity.toFixed(2));

    // --- 产能 ---
    var cp = capacityPlanning(10, 40, { meetingRate: 0.25, adminRate: 0.15, ptoWeeks: 4 });
    chk('专注比例=60%', Math.abs(cp.focusRate - 0.6) < 1e-12, cp.focusRate);
    chk('专注工时<总工时', cp.focusHours < cp.grossHours, cp.focusHours.toFixed(0));
    var gap = demandCapacityGap(1000, 800);
    chk('缺口=200', gap.gap === 200, gap.gap);
    chk('给出三种应对', gap.options.length === 3, gap.options.length);

    // --- 叙事 ---
    chk('流程叙事非空', narrateFlow(fe, ll).length >= 2, 'ok');
    chk('会议叙事非空', narrateMeeting(mc).length >= 2, 'ok');
    chk('注意力叙事非空', narrateAttention(ab).length >= 2, 'ok');
    chk('碎片化叙事非空', narrateFragmentation(cf).length >= 2, 'ok');

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    flowEfficiency: flowEfficiency, littleLaw: littleLaw, wipLimitSim: wipLimitSim,
    batchSize: batchSize,
    meetingCost: meetingCost, meetingValue: meetingValue,
    attentionBudget: attentionBudget, contextSwitch: contextSwitch,
    calendarFragmentation: calendarFragmentation, deepWorkPlan: deepWorkPlan, interruptionCost: interruptionCost,
    wsjf: wsjf, rice: rice, eisenhower: eisenhower,
    delegation: delegation, spanOfControl: spanOfControl, coordinationOverhead: coordinationOverhead,
    capacityPlanning: capacityPlanning, demandCapacityGap: demandCapacityGap,
    narrateFlow: narrateFlow, narrateMeeting: narrateMeeting, narrateAttention: narrateAttention, narrateFragmentation: narrateFragmentation,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.OrgAttention = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
