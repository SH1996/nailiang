/* ===== scripts/deep/06-causal.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 06 层：结构因果模型与反事实推断  CausalEngine
 * ----------------------------------------------------------------------------
 * 为什么需要它：
 *   「因为证据不足，所以先验证；于是风险下降」——这是因果链，不是相关性。
 *   Pearl 的结构因果模型（SCM）用因果图 + 结构方程显式区分：
 *     - 观察 P(Y|X)：看到 X 时 Y 的概率（可能混杂）
 *     - 干预 P(Y|do(X))：主动让 X=x 时 Y 的概率（才是"这么做会怎样"）
 *   决策推演真正需要的是后者。本实现提供：
 *     1. 因果图（DAG）+ 后门准则识别混淆变量
 *     2. 后门调整公式：P(Y|do(X)) = Σ_z P(Y|X,z)P(z)
 *     3. 中介效应分解：总效应 = 直接效应 + 间接效应（经中介 M）
 *     4. 反事实查询：do-演算的三步骤（abduction-action-prediction）
 *     5. 因果效应量：风险差 RD、风险比 RR、必要性概率 PN
 *
 * 这是「冷静下棋」里「why it will happen」的严格版本。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function CausalEngine(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return X ? X.kahanSum(a) : a.reduce(function(x, y){ return x + y; }, 0); }

  /**
   * 因果图：节点 + 有向边。提供 d-分离相关工具（后门路径判定）。
   */
  function CausalGraph(nodes, edges){
    this.nodes = nodes.slice();
    this.edges = edges.map(function(e){ return { from: e[0], to: e[1] }; });
    this.adj = {};
    this.pa = {};
    var self = this;
    nodes.forEach(function(n){ self.adj[n] = []; self.pa[n] = []; });
    this.edges.forEach(function(e){
      self.adj[e.from].push(e.to);
      self.pa[e.to].push(e.from);
    });
  }

  /** 祖先节点集合（含自身） */
  CausalGraph.prototype.ancestors = function(node){
    var self = this, visited = {};
    function walk(n){
      if (visited[n]) return;
      visited[n] = 1;
      (self.pa[n] || []).forEach(walk);
    }
    walk(node);
    return Object.keys(visited);
  };

  /** 后代节点集合（含自身） */
  CausalGraph.prototype.descendants = function(node){
    var self = this, visited = {};
    function walk(n){
      if (visited[n]) return;
      visited[n] = 1;
      (self.adj[n] || []).forEach(walk);
    }
    walk(node);
    return Object.keys(visited);
  };

  /**
   * 后门准则：给定处理 X、结果 Y、协变量集合 Z，
   * 若 Z 阻塞了所有从 X 到 Y 的后门路径（起点指向 X 的路径），则 Z 满足后门准则。
   * 简化判定（针对本产品的因果图规模）：
   *   - Z 不含 X 的后代（避免打开对撞机/引入偏倚）
   *   - Z 覆盖所有既影响 X 又影响 Y 的混淆变量
   */
  CausalGraph.prototype.backdoorSatisfied = function(Xnode, Ynode, Z){
    var self = this;
    var descX = this.descendants(Xnode);
    // 条件1：Z 不能含 X 的后代
    for (var i = 0; i < Z.length; i++) if (descX.indexOf(Z[i]) >= 0) return false;
    // 条件2：找出所有混淆变量（同时是 X 和 Y 的祖先，且非 X/Y 本身）
    var ancX = this.ancestors(Xnode), ancY = this.ancestors(Ynode);
    var confounders = [];
    ancX.forEach(function(a){
      if (ancY.indexOf(a) >= 0 && a !== Xnode && a !== Ynode) confounders.push(a);
    });
    // 每个混淆变量都要被 Z 覆盖
    for (var k = 0; k < confounders.length; k++){
      if (Z.indexOf(confounders[k]) < 0) return false;
    }
    return { ok: true, confounders: confounders };
  };

  /** 自动寻找满足后门准则的最小调整集 */
  CausalGraph.prototype.findBackdoorSet = function(Xnode, Ynode){
    var ancX = this.ancestors(Xnode), ancY = this.ancestors(Ynode);
    var confounders = [];
    ancX.forEach(function(a){
      if (ancY.indexOf(a) >= 0 && a !== Xnode && a !== Ynode) confounders.push(a);
    });
    var descX = this.descendants(Xnode);
    var valid = confounders.filter(function(c){ return descX.indexOf(c) < 0; });
    return { set: valid, complete: valid.length === confounders.length };
  };

  this.Graph = CausalGraph;

  /* ---------- 后门调整：P(Y|do(X)) ---------- */

  /**
   * 用后门调整公式计算干预效应。
   * 输入是离散条件概率表（以字符串键存储）：
   *   pYgivenXZ[(x,z)] = { y0: p0, y1: p1 }
   *   pZ[z] = 概率
   * 返回 P(Y=y | do(X=x)) = Σ_z P(Y=y|X=x,Z=z)·P(Z=z)
   */
  this.backdoorAdjust = function(pYgivenXZ, pZ, x, yLabel){
    var total = 0;
    Object.keys(pZ).forEach(function(z){
      var key = x + '|' + z;
      var row = pYgivenXZ[key] || {};
      total += (row[yLabel] || 0) * pZ[z];
    });
    return total;
  };

  /* ---------- 中介效应分解 ---------- */

  /**
   * 中介分析：X → M → Y（X 也直接影响 Y）。
   *   总效应 TE = E[Y|do(X=1)] - E[Y|do(X=0)]
   *   自然直接效应 NDE = E[Y|do(X=1), M=M(0)] - E[Y|do(X=0)]
   *   自然间接效应 NIE = TE - NDE（经中介 M 的部分）
   * 参数都是简化线性系数（标准化后），适合本产品的定性+半定量分析。
   */
  this.mediation = function(coefs){
    // coefs: { a: X→M, b: M→Y(控制X), cPrime: X→Y(直接), m0: X=0时M均值 }
    var a = coefs.a || 0, b = coefs.b || 0, cPrime = coefs.cPrime || 0;
    var total = cPrime + a * b;   // 总效应 = 直接 + 间接
    var nde = cPrime;             // 自然直接效应（线性模型下 = cPrime）
    var nie = a * b;              // 自然间接效应
    var proportion = Math.abs(total) > 1e-9 ? nie / total : 0;
    return {
      totalEffect: total,
      directEffect: nde,
      indirectEffect: nie,
      mediatedProportion: clamp(proportion, -2, 2),
      narrative: Math.abs(proportion) >= 0.5
        ? '这条因果链主要通过中介变量起作用——改变中介，就能大幅改变结果。'
        : Math.abs(proportion) >= 0.2
        ? '中介效应存在但不是全部，直接作用仍占主导。'
        : '几乎没有中介效应，干预中介变量帮助有限，应直接作用于源头。'
    };
  };

  /* ---------- 反事实：三步 do-演算 ---------- */

  /**
   * 反事实查询「假如当时做了 X=x'，结果会怎样？」
   * 三步：
   *   1. Abduction：用观测事实更新背景变量（这里简化为用观测似然加权）
   *   2. Action：do(X=x') 替换结构方程
   *   3. Prediction：在新模型下重算 Y
   *
   * fact: { X: 观测值, Y: 观测结果, U: 背景因子强度(0..1) }
   * structural: { baseY: 基线, effectX: X 对 Y 效应, effectU: U 对 Y 效应 }
   */
  this.counterfactual = function(fact, structural, xPrime){
    var baseY = structural.baseY || 0;
    var effectX = structural.effectX || 0;
    var effectU = structural.effectU || 0;
    var U = fact.U === undefined ? 0.5 : fact.U;

    // 1. Abduction：由观测 Y 反推 U 的后验（线性反演 + 截断）
    var observedX = fact.X || 0;
    var predictedY = baseY + effectX * observedX + effectU * U;
    var residual = (fact.Y || 0) - predictedY;
    var uPost = clamp(U + (effectU !== 0 ? residual / effectU : 0) * 0.5, 0, 1);

    // 2. Action：do(X=x')，替换 X 的方程（X 不再由 U 决定）
    // 3. Prediction
    var cfY = baseY + effectX * xPrime + effectU * uPost;

    return {
      factualY: fact.Y || 0,
      counterfactualY: cfY,
      difference: cfY - (fact.Y || 0),
      uPosterior: uPost,
      narrative: Math.abs(cfY - (fact.Y || 0)) < 1e-6
        ? '即使换一个选择，结果也几乎不变——结果对这个决定不敏感。'
        : (cfY > (fact.Y || 0)
            ? '反事实推演显示：若当时选择另一条路，结果大概率会更好。但注意这是事后视角，含有后见之明偏差。'
            : '反事实推演显示：换选择也未必更好——当下的决定并非结果的唯一原因。')
    };
  };

  /* ---------- 因果效应量 ---------- */

  /** 风险差 RD、风险比 RR、必要性概率 PN（基于 2x2 表） */
  this.effectMeasures = function(a, b, c, d){
    // a=处理组事件数, b=处理组总数, c=对照组事件数, d=对照组总数
    var r1 = b > 0 ? a / b : 0, r0 = d > 0 ? c / d : 0;
    var rd = r1 - r0;
    var rr = r0 > 0 ? r1 / r0 : (r1 > 0 ? Infinity : 1);
    // 必要性概率 PN（Pearl）：P(Y=1 需要 X=1) 的简化估计
    var pn = r1 > 0 ? Math.max(0, 1 - r0 / r1) : 0;
    return { riskTreated: r1, riskControl: r0, riskDifference: rd, riskRatio: rr, necessityProbability: pn };
  };

  /* ---------- 面向内核：因果链生成 ---------- */

  /**
   * 把内核的路径 + 分析转成带效应量的因果链。
   * 链结构：证据(E) → 中介(M: 风险/信息) → 结果(Y: 路径成功)
   */
  this.buildChain = function(path, analysis){
    var f = (analysis && analysis.factors) || {};
    var r = path.r || {};
    var info = f.infoWeight || 0;
    var buffer = f.buffer || 0;
    // 结构系数：信息充分 → 降低风险 → 提升成功；缓冲不足 → 抬高风险
    var a = clamp(info * 0.6 - buffer * 0.2, -1, 1);       // E→M
    var b = clamp(0.8 - ((r.fin||0)+(r.rev||0))/10, -1, 1); // M→Y
    var cPrime = clamp(0.5 - ((r.tim||0)+(r.rel||0))/12, -1, 1); // 直接效应
    var med = this.mediation({ a: a, b: b, cPrime: cPrime });

    // 用可达图记录结构
    var g = new CausalGraph(['证据', '风险中介', '路径结果'], [
      ['证据', '风险中介'], ['风险中介', '路径结果'], ['证据', '路径结果']
    ]);
    var bd = g.findBackdoorSet('风险中介', '路径结果');

    return {
      pathId: path.id,
      graph: { nodes: g.nodes, edges: g.edges },
      effect: med,
      confounders: bd.set,
      chain: [
        { from: '证据', to: '风险中介', effect: a, sign: a >= 0 ? '+' : '−' },
        { from: '风险中介', to: '路径结果', effect: b, sign: b >= 0 ? '+' : '−' },
        { from: '证据', to: '路径结果', effect: cPrime, sign: cPrime >= 0 ? '+' : '−' }
      ],
      narrative: this._chainNarrative(path, med, a, b, cPrime)
    };
  };

  this._chainNarrative = function(path, med, a, b, cPrime){
    var parts = [];
    parts.push('因为' + (a >= 0 ? '信息更充分' : '信息仍有缺口') + '，风险敞口' + (a >= 0 ? '随之收窄' : '难以收窄') + '（效应 ' + a.toFixed(2) + '）；');
    parts.push('于是这条路径的落地条件' + (b >= 0 ? '变得更有利' : '受到压制') + '（效应 ' + b.toFixed(2) + '）。');
    parts.push(med.narrative);
    return parts.join('');
  };

  /* ---------- 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    function near(a, b, t){ return Math.abs(a - b) <= (t || 1e-4); }
    var ce = new CausalEngine();

    // 图工具
    var g = new CausalGraph(['X','M','Y','Z'], [['Z','X'],['Z','Y'],['X','M'],['M','Y'],['X','Y']]);
    chk('祖先集合', g.ancestors('Y').indexOf('Z') >= 0 && g.ancestors('Y').indexOf('X') >= 0);
    chk('后代集合', g.descendants('X').indexOf('Y') >= 0);
    var bd = g.findBackdoorSet('X', 'Y');
    chk('识别混淆变量 Z', bd.set.indexOf('Z') >= 0, JSON.stringify(bd.set));
    chk('后门准则满足', g.backdoorSatisfied('X', 'Y', ['Z']).ok === true);
    chk('后门准则拒绝无辜集', g.backdoorSatisfied('X', 'Y', ['M']) === false); // M 是 X 后代

    // 后门调整
    var pY = { '1|z0': { y:0.8 }, '1|z1': { y:0.4 }, '0|z0': { y:0.2 }, '0|z1': { y:0.1 } };
    var pZ = { z0:0.5, z1:0.5 };
    var pyDo = ce.backdoorAdjust(pY, pZ, '1', 'y');
    chk('后门调整 P(Y|do(X))', near(pyDo, 0.6, 1e-6), String(pyDo));

    // 中介效应
    var med = ce.mediation({ a:0.5, b:0.6, cPrime:0.2 });
    chk('总效应=直接+间接', near(med.totalEffect, 0.5, 1e-6), String(med.totalEffect));
    chk('间接效应 a·b', near(med.indirectEffect, 0.3, 1e-6));
    chk('中介占比', near(med.mediatedProportion, 0.6, 1e-6));

    // 反事实
    var cf = ce.counterfactual({ X:0, Y:2, U:0.5 }, { baseY:1, effectX:1, effectU:2 }, 1);
    chk('反事实可算', isFinite(cf.counterfactualY), String(cf.counterfactualY));
    chk('反事实叙事', !!cf.narrative);

    // 效应量
    var em = ce.effectMeasures(30, 100, 10, 100);
    chk('风险差 RD', near(em.riskDifference, 0.2, 1e-6));
    chk('风险比 RR', near(em.riskRatio, 3, 1e-6));

    // 链式
    var chain = ce.buildChain({ id:'A', r:{fin:3,emo:3,tim:2,opp:2,rev:4,rel:3} }, { factors:{ infoWeight:1, buffer:-1 } });
    chk('因果链三节点', chain.chain.length === 3);
    chk('因果链有叙事', !!chain.narrative);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = CausalEngine; }
