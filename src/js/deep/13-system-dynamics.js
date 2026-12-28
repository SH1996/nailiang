/* ===== scripts/deep/13-system-dynamics.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 13 层：系统动力学与反馈回路  SystemDynamics
 * ----------------------------------------------------------------------------
 * 为什么决策局面会「越走越窄」？因为现实不是线性因果，而是反馈系统：
 *   - 增强回路（reinforcing）：现金少→焦虑→判断差→决策失误→现金更少（恶性循环）
 *   - 调节回路（balancing）：信息增加→判断改善→风险下降→信息进一步增加（良性循环）
 *   - 存量-流量结构：资源（存量）随流入流出积累，存在延迟与惯性。
 *
 * 本模块实现系统动力学的计算核心：
 *   1. 存量-流量模型的数值积分（Euler / RK4）
 *   2. 反馈回路识别与极性分析
 *   3. 延迟效应（delay）：为什么「现在做的改变，几个月后才显现」
 *   4. 杠杆点分析（Leverage Points）：哪里小小改动能带来最大变化
 *   5. 情景模拟：不同策略下的系统演化曲线
 *
 * 这是「哪条路越走越窄、为什么」的系统级解释。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function SystemDynamics(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }

  /* ---------- 1. 数值积分器 ---------- */

  /** 欧拉法：y_{n+1} = y_n + f(y,t)·dt */
  this.euler = function(f, y0, t0, t1, dt){
    var steps = Math.max(1, Math.round((t1 - t0) / dt)); // 整数步，避免浮点累积多跑
    var ys = [y0], ts = [t0], y = y0;
    for (var k = 0; k < steps; k++){
      var t = t0 + k * dt;
      y = y + f(y, t) * dt;
      ys.push(y); ts.push(t + dt);
    }
    return { ts: ts, ys: ys, method: 'euler' };
  };

  /** 四阶龙格-库塔（RK4）：精度远高于欧拉，稳定性更好 */
  this.rk4 = function(f, y0, t0, t1, dt){
    var steps = Math.max(1, Math.round((t1 - t0) / dt));
    var ys = [y0], ts = [t0], y = y0;
    for (var k = 0; k < steps; k++){
      var t = t0 + k * dt;
      var k1 = f(y, t);
      var k2 = f(y + 0.5*dt*k1, t + 0.5*dt);
      var k3 = f(y + 0.5*dt*k2, t + 0.5*dt);
      var k4 = f(y + dt*k3, t + dt);
      y = y + (dt/6) * (k1 + 2*k2 + 2*k3 + k4);
      ys.push(y); ts.push(t + dt);
    }
    return { ts: ts, ys: ys, method: 'rk4' };
  };

  /** 多维 RK4（状态向量） */
  this.rk4Vector = function(f, y0, t0, t1, dt){
    var steps = Math.max(1, Math.round((t1 - t0) / dt));
    var ys = [y0.slice()], ts = [t0], y = y0.slice();
    for (var k = 0; k < steps; k++){
      var t = t0 + k * dt;
      var k1 = f(y, t);
      var y2 = y.map(function(v, i){ return v + 0.5*dt*k1[i]; });
      var k2 = f(y2, t + 0.5*dt);
      var y3 = y.map(function(v, i){ return v + 0.5*dt*k2[i]; });
      var k3 = f(y3, t + 0.5*dt);
      var y4 = y.map(function(v, i){ return v + dt*k3[i]; });
      var k4 = f(y4, t + dt);
      y = y.map(function(v, i){ return v + (dt/6)*(k1[i] + 2*k2[i] + 2*k3[i] + k4[i]); });
      ys.push(y.slice()); ts.push(t + dt);
    }
    return { ts: ts, ys: ys, method: 'rk4-vector' };
  };

  /* ---------- 2. 存量-流量模型 ---------- */

  /**
   * 单存量模型：dS/dt = inflow - outflow
   * inflow/outflow 可依赖存量本身（形成反馈）。
   */
  this.stockFlow = function(params){
    var S0 = params.initial || 0;
    var inflow = params.inflow || function(){ return 0; };
    var outflow = params.outflow || function(){ return 0; };
    var f = function(S, t){ return inflow(S, t) - outflow(S, t); };
    return this.rk4(f, S0, 0, params.horizon || 30, params.dt || 0.5);
  };

  /* ---------- 3. 反馈回路 ---------- */

  /**
   * 反馈回路表示：链 [A→B→C→...→A]，每条边有极性 (+/-)。
   * 回路极性 = 所有边极性之积：正 → 增强回路；负 → 调节回路。
   */
  this.loopPolarity = function(edges){
    var prod = 1;
    edges.forEach(function(e){ prod *= (e.sign || 1); });
    return {
      type: prod > 0 ? 'reinforcing' : 'balancing',
      sign: prod,
      name: prod > 0 ? '增强回路（自我强化）' : '调节回路（自我稳定）',
      note: prod > 0 ? '这个回路会放大自身：初始的微小变化会持续扩大。'
                     : '这个回路会抑制自身：系统会趋向某个稳定状态。'
    };
  };

  /** 分析决策中的典型反馈回路 */
  this.analyzeLoops = function(analysis){
    var f = (analysis && analysis.factors) || {};
    var loops = [];
    // 现金压力恶性回路：现金↓→焦虑↑→判断↓→失误↑→现金↓
    if ((f.buffer || 0) < 0){
      loops.push({
        name: '现金压力恶性循环',
        edges: [{from:'现金缓冲',to:'焦虑',sign:-1},{from:'焦虑',to:'判断质量',sign:-1},
                {from:'判断质量',to:'决策质量',sign:1},{from:'决策质量',to:'现金缓冲',sign:1}],
        danger: true
      });
    }
    // 信息良性回路：信息↑→判断↑→风险↓→容错空间↑→信息↑
    if ((f.infoWeight || 0) > 0){
      loops.push({
        name: '信息澄清良性循环',
        edges: [{from:'信息充分度',to:'判断质量',sign:1},{from:'判断质量',to:'风险敞口',sign:-1},
                {from:'风险敞口',to:'容错空间',sign:-1},{from:'容错空间',to:'信息充分度',sign:1}],
        danger: false
      });
    }
    loops.forEach(function(l){ l.polarity = this.loopPolarity(l.edges); }, this);
    return loops;
  };

  /* ---------- 4. 延迟效应 ---------- */

  /** 一阶延迟（指数平滑）：输出的响应滞后于输入 */
  this.firstOrderDelay = function(inputSeries, delayTime, dt){
    var alpha = dt / (delayTime + dt);
    var out = [], y = inputSeries[0];
    inputSeries.forEach(function(x){
      y = y + alpha * (x - y);
      out.push(y);
    });
    return out;
  };

  /** 纯时间延迟（平移） */
  this.pureDelay = function(series, steps){
    var out = new Array(steps).fill(series[0]);
    return out.concat(series.slice(0, series.length - steps));
  };

  /* ---------- 5. 杠杆点分析 ---------- */

  /**
   * 杠杆点：对系统某个变量施加小扰动，测量对目标变量的长期影响。
   * 返回按杠杆大小排序的变量列表。
   */
  this.leveragePoints = function(simulateFn, baseParams, variables, targetIdx){
    var results = [];
    var base = simulateFn(baseParams);
    function extract(sim){
      var last = sim.ys[sim.ys.length - 1];
      if (typeof last === 'number') return last; // 标量 RK4
      return last[targetIdx !== undefined ? targetIdx : 0];
    }
    var baseTarget = extract(base);
    variables.forEach(function(v){
      var p = Object.assign({}, baseParams);
      p[v.name] = p[v.name] + (v.delta || 0.1);
      var sim = simulateFn(p);
      var newTarget = extract(sim);
      var impact = Math.abs(newTarget - baseTarget);
      results.push({ name: v.name, impact: impact, change: newTarget - baseTarget });
    });
    results.sort(function(a, b){ return b.impact - a.impact; });
    return results;
  };

  /* ---------- 6. 面向内核：局面演化模拟 ---------- */

  this.simulateSituation = function(path, analysis){
    var f = (analysis && analysis.factors) || {};
    var self = this;
    // 状态向量：[资源存量, 清晰度, 压力]
    var init = [
      (f.buffer || 0) >= 0 ? 0.7 : 0.35,
      (f.infoWeight || 0) > 0 ? 0.6 : 0.3,
      (analysis && analysis.emotion && analysis.emotion.tone === 'negative') ? 0.7 : 0.3
    ];
    var r = path.r || {};
    var risk = ((r.fin||0)+(r.emo||0)+(r.tim||0)+(r.opp||0)+(r.rev||0)+(r.rel||0))/30;

    var sim = this.rk4Vector(function(S, t){
      var resource = S[0], clarity = S[1], stress = S[2];
      // 资源：正流入（能力）减去压力消耗
      var dResource = 0.05 * (1 - resource) - 0.08 * stress * risk;
      // 清晰度：信息积累提升，压力削弱
      var dClarity = 0.06 * (1 - clarity) - 0.04 * stress;
      // 压力：风险与资源不足推高，清晰度缓解
      var dStress = 0.05 * risk * (1 - resource) - 0.03 * clarity;
      return [dResource, dClarity, clamp(dStress, -0.2, 0.2)];
    }, init, 0, 90, 1);

    var loops = this.analyzeLoops(analysis);
    var final = sim.ys[sim.ys.length - 1];
    var narrowing = final[0] < init[0] && final[2] > init[2];
    return {
      trajectory: sim,
      loops: loops,
      finalState: { resource: final[0], clarity: final[1], stress: final[2] },
      narrowing: narrowing,
      narrative: this._narrative(init, final, loops, narrowing)
    };
  };

  this._narrative = function(init, final, loops, narrowing){
    var parts = [];
    if (narrowing) parts.push('系统动力学模拟显示：这条路径的资源存量在下降、压力在上升——局面确实会「越走越窄」，这是增强回路在起作用。');
    else parts.push('模拟显示资源与压力趋于平衡，局面有自我稳定倾向，属于调节回路主导。');
    var danger = loops.filter(function(l){ return l.danger; });
    if (danger.length) parts.push('需要警惕「' + danger[0].name + '」：' + danger[0].polarity.note);
    var good = loops.filter(function(l){ return !l.danger; });
    if (good.length) parts.push('可以利用「' + good[0].name + '」：' + good[0].polarity.note);
    return parts.join(' ');
  };

  /* ---------- 7. 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var sd = new SystemDynamics();

    // 欧拉 vs RK4：指数衰减 dy/dt=-y，RK4 应更准
    var f = function(y){ return -y; };
    var eu = sd.euler(f, 1, 0, 1, 0.1);
    var rk = sd.rk4(f, 1, 0, 1, 0.1);
    var exact = Math.exp(-1);
    chk('欧拉近似', Math.abs(eu.ys[eu.ys.length-1] - exact) < 0.03);
    chk('RK4 更精确', Math.abs(rk.ys[rk.ys.length-1] - exact) < Math.abs(eu.ys[eu.ys.length-1] - exact), 'rk4err='+Math.abs(rk.ys[rk.ys.length-1]-exact).toExponential(2));

    // 多维 RK4
    var vec = sd.rk4Vector(function(S){ return [-S[0], 2*S[1]]; }, [1, 0.5], 0, 1, 0.1);
    var vf = vec.ys[vec.ys.length-1];
    chk('多维 RK4', Math.abs(vf[0] - Math.exp(-1)) < 0.01 && Math.abs(vf[1] - 0.5*Math.exp(2)) < 0.05, JSON.stringify(vf.map(function(v){return v.toFixed(3)})));

    // 存量流量
    var sf = sd.stockFlow({ initial:0, inflow:function(){ return 1; }, outflow:function(S){ return 0.1*S; }, horizon:20, dt:0.5 });
    chk('存量流量收敛', sf.ys[sf.ys.length-1] > 0 && sf.ys[sf.ys.length-1] < 20, String(sf.ys[sf.ys.length-1]));

    // 反馈极性
    chk('增强回路', sd.loopPolarity([{sign:1},{sign:1}]).type === 'reinforcing');
    chk('调节回路', sd.loopPolarity([{sign:1},{sign:-1}]).type === 'balancing');
    var loops = sd.analyzeLoops({ factors:{ buffer:-1, infoWeight:1 } });
    chk('识别恶性回路', loops.some(function(l){ return l.danger; }));
    chk('识别良性回路', loops.some(function(l){ return !l.danger; }));

    // 延迟
    var series = new Array(20).fill(0).concat(new Array(20).fill(1));
    var delayed = sd.firstOrderDelay(series, 5, 1);
    chk('一阶延迟滞后', delayed[25] < 1 && delayed[25] > 0, String(delayed[25]));
    var pd = sd.pureDelay(series, 3);
    chk('纯延迟平移', pd.length === series.length);

    // 杠杆点
    var lv = sd.leveragePoints(function(p){ return sd.rk4(function(y){ return (p.rate||1)*y; }, 1, 0, 2, 0.5); }, { rate:1 }, [{name:'rate',delta:0.5}]);
    chk('杠杆点有结果', lv.length === 1 && lv[0].impact > 0, JSON.stringify(lv));

    // 局面模拟
    var sim = sd.simulateSituation({ id:'A', r:{fin:5,emo:4,tim:3,opp:2,rev:5,rel:3} }, { factors:{ buffer:-1, infoWeight:0.2 }, emotion:{ tone:'negative', intensity:0.7 } });
    chk('局面模拟有轨迹', sim.trajectory.ys.length > 1);
    chk('局面模拟有叙事', !!sim.narrative);
    chk('局面模拟有回路', sim.loops.length >= 1);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = SystemDynamics; }
