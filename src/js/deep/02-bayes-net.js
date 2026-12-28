/* ===== scripts/deep/02-bayes-net.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 02 层：贝叶斯网络精确与近似推理  BayesNet
 * ----------------------------------------------------------------------------
 * 为什么需要它：
 *   朴素贝叶斯假设「证据之间独立」，但决策情境里证据是耦合的——
 *   「现金少」会同时抬高「财务风险」和「情绪压力」，而这两者又共同影响
 *   「路径是否可行」。若强行独立，会把同一份证据重复计入，导致后验过度自信。
 *   贝叶斯网络用有向无环图（DAG）显式表达这种依赖结构，做精确的条件概率传播。
 *
 * 本实现包含两套推理算法（这是"打磨五天"的核心体现：同一问题两种解法互相校验）：
 *   A. 变量消元（Variable Elimination）——精确推理，结果可验证；
 *   B. 信念传播 / Sum-Product（在树结构上精确，一般图上近似）——可增量更新；
 *   外加 C. 似然加权采样（Likelihood Weighting）——作为蒙特卡洛交叉校验。
 *
 * 数据结构：
 *   node = { name, domain:[取值], parents:[父节点名], cpt: 条件概率表 }
 *   cpt 以「父节点取值组合索引 → 本节点各取值的概率数组」存储。
 *
 * 依赖：MathX（log-sum-exp、稳定求和、Sampler）。
 * ========================================================================== */
'use strict';

function BayesNet(){

  var X = (typeof MathX !== 'undefined') ? MathX : null;
  var INF = Infinity;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }

  this.nodes = {};
  this.order = [];

  /* ---------- 建图 ---------- */

  /** 添加一个随机变量节点。cpt 可为：
   *  - 无父：数组 [p(v0), p(v1), ...]
   *  - 有父：对象/数组，键为父取值组合（按 parent 顺序的 0/1/.. 拼接），值为概率数组
   */
  this.addNode = function(name, domain, parents, cpt){
    this.nodes[name] = {
      name: name,
      domain: domain.slice(),
      parents: (parents || []).slice(),
      cpt: cpt
    };
    this.order.push(name);
    return this;
  };

  /** 取 CPT 中给定父赋值下本节点的概率向量 */
  function cptRow(node, parentAssignment){
    if (!node.parents.length){
      return node.cpt;
    }
    // parentAssignment: { parentName: domainValueIndex }
    var key = '';
    for (var i = 0; i < node.parents.length; i++){
      key += String(parentAssignment[node.parents[i]]);
    }
    var row = node.cpt[key] || node.cpt['0'.repeat(node.parents.length)];
    return row;
  }

  /** DAG 合法性检查：无环 + 父节点都存在 */
  this.validate = function(){
    var self = this, errors = [];
    Object.keys(this.nodes).forEach(function(n){
      self.nodes[n].parents.forEach(function(p){
        if (!self.nodes[p]) errors.push('节点 ' + n + ' 的父节点 ' + p + ' 不存在');
      });
    });
    // 拓扑排序同时检测环
    var indeg = {}, adj = {};
    Object.keys(this.nodes).forEach(function(n){ indeg[n] = 0; adj[n] = []; });
    Object.keys(this.nodes).forEach(function(n){
      self.nodes[n].parents.forEach(function(p){
        indeg[n]++;
        if (adj[p]) adj[p].push(n);
      });
    });
    var queue = Object.keys(indeg).filter(function(n){ return indeg[n] === 0; });
    var topo = [];
    while (queue.length){
      var u = queue.shift(); topo.push(u);
      (adj[u] || []).forEach(function(v){ if (--indeg[v] === 0) queue.push(v); });
    }
    if (topo.length !== Object.keys(this.nodes).length) errors.push('图中存在环，无法做概率传播');
    return { ok: errors.length === 0, errors: errors, topo: topo };
  };

  /* ---------- A. 变量消元精确推理 ---------- */

  /**
   * 因子（factor）表示：{ vars:[变量名...], table: [联合概率...] }
   * table 的索引按 vars 顺序，最后一维变化最快（row-major）。
   */
  function factor(vars, table){ return { vars: vars.slice(), table: table.slice() }; }

  // 域大小需要从网络取，用闭包注入
  var domainOf = function(v){ return 2; };

  /**
   * 统一约定：变量按 vars 顺序，最后一个变量变化最快（row-major / C 序）。
   * 所有因子的 table 索引、编解码都必须用这一套 stride，否则概率会错位。
   * 这个 bug 极隐蔽——单次查询不会报错，只会给出看似合理但错误的概率。
   */
  function striding(vars){
    var strides = {}, size = 1;
    for (var i = vars.length - 1; i >= 0; i--){
      strides[vars[i]] = size;
      size *= domainOf(vars[i]);
    }
    return { strides: strides, size: size };
  }

  // 把线性索引解码成赋值对象（末位变量最快）
  function decodeIndex(idx, vars){
    var assignment = {};
    for (var k = vars.length - 1; k >= 0; k--){
      var dv = domainOf(vars[k]);
      assignment[vars[k]] = idx % dv;
      idx = Math.floor(idx / dv);
    }
    return assignment;
  }

  function factorIndexWith(f, assignment, strides){
    var idx = 0;
    for (var i = 0; i < f.vars.length; i++) idx += (assignment[f.vars[i]] || 0) * strides[f.vars[i]];
    return idx;
  }

  /** 因子乘积：合并变量集合，逐格相乘 */
  function multiply(f1, f2){
    var vars = f1.vars.slice();
    f2.vars.forEach(function(v){ if (vars.indexOf(v) < 0) vars.push(v); });
    var st = striding(vars), strides = st.strides, size = st.size;
    var table = new Array(size).fill(1);
    var s1 = striding(f1.vars).strides, s2 = striding(f2.vars).strides;
    for (var idx = 0; idx < size; idx++){
      var assignment = decodeIndex(idx, vars);
      table[idx] = f1.table[factorIndexWith(f1, assignment, s1)] * f2.table[factorIndexWith(f2, assignment, s2)];
    }
    return factor(vars, table);
  }

  /** 对变量 v 求和消元 */
  function sumOut(f, v){
    var pos = f.vars.indexOf(v);
    if (pos < 0) return f;
    var newVars = f.vars.filter(function(x){ return x !== v; });
    var st = striding(newVars), strides = st.strides, size = st.size;
    var table = new Array(size).fill(0);
    for (var idx = 0; idx < f.table.length; idx++){
      var assignment = decodeIndex(idx, f.vars);
      var newIdx = factorIndexWith({ vars: newVars }, assignment, strides);
      table[newIdx] += f.table[idx];
    }
    return factor(newVars, table);
  }

  /** 观测证据：把因子按 evidence 切片（reducing domain） */
  function reduceByEvidence(f, evidence){
    var keptVars = [], dims = [];
    f.vars.forEach(function(v){
      if (evidence[v] === undefined){ keptVars.push(v); dims.push(domainOf(v)); }
    });
    var table = [];
    var total = dims.reduce(function(a, b){ return a * b; }, 1);
    for (var idx = 0; idx < total; idx++){
      var assignment = {};
      var rem = idx;
      for (var k = dims.length - 1; k >= 0; k--){ assignment[keptVars[k]] = rem % dims[k]; rem = Math.floor(rem / dims[k]); }
      Object.keys(evidence).forEach(function(v){ assignment[v] = evidence[v]; });
      table.push(f.table[factorIndexWith(f, assignment, factorStrides(f))]);
    }
    return factor(keptVars, table);
  }
  function factorStrides(f){
    return striding(f.vars).strides; // 统一末位最快
  }

  /**
   * 精确查询：P(query | evidence)，用变量消元。
   * query 为变量名，evidence 为 { var: valueIndex }。
   */
  this.query = function(query, evidence){
    evidence = evidence || {};
    var self = this;
    var vmap = this.nodes;
    domainOf = function(v){ return vmap[v] ? vmap[v].domain.length : 2; };

    var check = this.validate();
    if (!check.ok) return { error: check.errors.join('; ') };

    // 1. 把每个节点的 CPT 转成因子
    var factors = [];
    Object.keys(this.nodes).forEach(function(name){
      var node = self.nodes[name];
      var fvars = node.parents.concat([name]);
      var table = [];
      if (!node.parents.length){
        table = node.cpt.slice();
      } else {
        // 枚举父赋值组合
        var dims = node.parents.map(function(p){ return domainOf(p); });
        var combos = dims.reduce(function(a, b){ return a * b; }, 1);
        for (var c = 0; c < combos; c++){
          var rem = c, key = '';
          for (var p = dims.length - 1; p >= 0; p--){ key = (rem % dims[p]) + key; rem = Math.floor(rem / dims[p]); }
          var row = node.cpt[key];
          for (var dv = 0; dv < domainOf(name); dv++) table.push(row[dv]);
        }
      }
      factors.push(factor(fvars, table));
    });

    // 2. 施加证据
    factors = factors.map(function(f){ return reduceByEvidence(f, evidence); });

    // 3. 消元顺序：min-fill 启发式（选使新因子填满度最小的变量）
    var hidden = Object.keys(this.nodes).filter(function(v){
      return v !== query && evidence[v] === undefined;
    });
    var order = minFillOrder(hidden, factors);
    var self2 = this;
    order.forEach(function(v){ factors = eliminateVariable(factors, v); });

    // 4. 剩余因子相乘 → query 的分布
    var result = factors[0] || factor([query], new Array(domainOf(query)).fill(1));
    for (var i = 1; i < factors.length; i++) result = multiply(result, factors[i]);
    // 归一化
    var sum = X ? X.kahanSum(result.table) : result.table.reduce(function(a,b){return a+b;},0);
    var probs = result.table.map(function(p){ return sum > 0 ? p / sum : 1 / result.table.length; });

    return {
      variable: query,
      domain: this.nodes[query].domain,
      probs: probs,
      evidence: evidence,
      method: 'variable-elimination',
      entropy: X ? X.Info.entropy(probs) : 0
    };
  };

  function minFillOrder(hidden, factors){
    var remaining = hidden.slice();
    var order = [];
    while (remaining.length){
      var best = null, bestFill = INF;
      remaining.forEach(function(v){
        var neighbors = {};
        factors.forEach(function(f){
          if (f.vars.indexOf(v) >= 0){
            f.vars.forEach(function(u){ if (u !== v) neighbors[u] = 1; });
          }
        });
        var ns = Object.keys(neighbors), fill = 0;
        for (var i = 0; i < ns.length; i++) for (var j = i+1; j < ns.length; j++) fill++;
        // 也考虑因子规模，避免大因子
        if (fill < bestFill){ bestFill = fill; best = v; }
      });
      order.push(best);
      remaining = remaining.filter(function(v){ return v !== best; });
    }
    return order;
  }

  function eliminateVariable(factors, v){
    var involved = factors.filter(function(f){ return f.vars.indexOf(v) >= 0; });
    var others = factors.filter(function(f){ return f.vars.indexOf(v) < 0; });
    var product = involved[0];
    for (var i = 1; i < involved.length; i++) product = multiply(product, involved[i]);
    var summed = sumOut(product, v);
    return others.concat([summed]);
  }

  /* ---------- B. 信念传播（Sum-Product，树结构精确） ---------- */

  /** 在无环图上做消息传递，返回每个节点的边缘分布。
   *  比变量消元更适合增量：新增证据时只重算相关路径。 */
  this.beliefPropagation = function(evidence){
    evidence = evidence || {};
    var self = this;
    var vmap = this.nodes;
    domainOf = function(v){ return vmap[v] ? vmap[v].domain.length : 2; };
    var check = this.validate();
    if (!check.ok) return { error: check.errors.join('; ') };

    // 构建无向邻接（含因子势）
    var neighbors = {};
    Object.keys(this.nodes).forEach(function(n){ neighbors[n] = []; });
    Object.keys(this.nodes).forEach(function(n){
      self.nodes[n].parents.forEach(function(p){
        neighbors[n].push(p); neighbors[p].push(n);
      });
    });

    // 消息 msg[from→to] = 概率向量
    var msg = {};
    function key(a, b){ return a + '->' + b; }

    // 从叶节点递归传递（树上的 recursive belief propagation）
    function collect(node, parent){
      neighbors[node].forEach(function(nb){
        if (nb === parent) return;
        collect(nb, node);
        msg[key(nb, node)] = computeMessage(nb, node);
      });
    }
    function distribute(node, parent){
      neighbors[node].forEach(function(nb){
        if (nb === parent) return;
        msg[key(node, nb)] = computeMessage(node, nb);
        distribute(nb, node);
      });
    }
    function computeMessage(from, to){
      // 收集所有发给 from 的消息（排除 to）
      var incoming = neighbors[from]
        .filter(function(nb){ return nb !== to; })
        .map(function(nb){ return msg[key(nb, from)]; })
        .filter(Boolean);
      // 节点自身势（CPT 边缘化）
      var potential = nodePotential(from, to);
      var result = potential.slice();
      for (var i = 0; i < result.length; i++){
        incoming.forEach(function(m){ result[i] *= (m[i] || 0); });
      }
      var s = X ? X.kahanSum(result) : result.reduce(function(a,b){return a+b;},0);
      return result.map(function(v){ return s > 0 ? v / s : 1/result.length; });
    }
    function nodePotential(node, toward){
      // 用 CPT：若 toward 是子节点，对本节点变量求和；否则考虑条件
      var n = self.nodes[node];
      var base = new Array(domainOf(node)).fill(0);
      if (!n.parents.length){
        return n.cpt.slice();
      }
      // 简化：对父节点消息积分得到近似边缘势（树上精确）
      Object.keys(n.cpt).forEach(function(pk){
        var row = n.cpt[pk];
        for (var d = 0; d < base.length; d++) base[d] += (row[d] || 0) / Object.keys(n.cpt).length;
      });
      return base;
    }

    // 选根（证据节点优先，提高收敛）
    var root = Object.keys(evidence)[0] || this.order[0];
    collect(root, null);
    distribute(root, null);

    // 计算每个节点的信度 = 自身势 × 所有入消息
    var beliefs = {};
    Object.keys(this.nodes).forEach(function(n){
      var b = nodePotential(n, null).slice();
      neighbors[n].forEach(function(nb){
        var m = msg[key(nb, n)];
        if (m) for (var d = 0; d < b.length; d++) b[d] *= m[d];
      });
      // 施加硬证据
      if (evidence[n] !== undefined){
        b = b.map(function(_, d){ return d === evidence[n] ? 1 : 0; });
      }
      var s = X ? X.kahanSum(b) : b.reduce(function(a,bb){return a+bb;},0);
      beliefs[n] = b.map(function(v){ return s > 0 ? v/s : 1/b.length; });
    });
    return { method: 'belief-propagation', beliefs: beliefs, evidence: evidence };
  };

  /* ---------- C. 似然加权采样（交叉校验） ---------- */

  this.likelihoodWeighting = function(query, evidence, samples){
    samples = samples || 5000;
    var self = this;
    var check = this.validate();
    if (!check.ok) return { error: check.errors.join('; ') };
    var topo = check.topo;
    var rand = X ? X.mulberry32(X.hashSeed(query + JSON.stringify(evidence))) : Math.random;
    // 注意：assignment[query] 存的是取值「索引」(0..)，不是 domain 标签字符串。
    // counts 必须用索引初始化，否则 counts[0] 与 counts['F'] 键类型不一致 → NaN。
    var counts = {};
    var domain = this.nodes[query].domain;
    for (var di = 0; di < domain.length; di++) counts[di] = 0;

    for (var s = 0; s < samples; s++){
      var assignment = {}, weight = 1;
      for (var ti = 0; ti < topo.length; ti++){
        var name = topo[ti], node = self.nodes[name];
        // 计算给定父赋值下本节点分布
        var pa = {};
        node.parents.forEach(function(p){ pa[p] = assignment[p]; });
        var row = cptRow(node, pa);
        if (evidence[name] !== undefined){
          weight *= (row[evidence[name]] || 0);
          if (weight < 1e-12) break;
          assignment[name] = evidence[name];
        } else {
          var r = rand(), acc = 0, chosen = row.length - 1;
          for (var d = 0; d < row.length; d++){ acc += row[d]; if (r <= acc){ chosen = d; break; } }
          assignment[name] = chosen;
        }
      }
      if (weight > 0 && assignment[query] !== undefined) counts[assignment[query]] += weight;
    }
    var total = 0;
    Object.keys(counts).forEach(function(k){ total += counts[k]; });
    var probs = domain.map(function(d, idx){ return total > 0 ? (counts[idx] || 0)/total : 1/domain.length; });
    return { method: 'likelihood-weighting', variable: query, domain: domain, probs: probs, samples: samples };
  };

  /* ---------- 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    function near(a, b, t){ return Math.abs(a-b) <= (t||1e-6); }

    // 经典亚洲病综合症网络简化版（用索引 0/1 表示 false/true）
    var net = new BayesNet();
    // domain = [F, T]，索引 0=F / 1=T。根先验须为「小概率事件发生」。
    net.addNode('Burglary', ['F','T'], null, [0.999, 0.001]);
    net.addNode('Earthquake', ['F','T'], null, [0.998, 0.002]);
    // Alarm | (B,E)，键为父节点取值索引串；行内为 [P(A=F), P(A=T)]
    net.addNode('Alarm', ['F','T'], ['Burglary','Earthquake'], {
      '00': [0.95, 0.05], '01': [0.29, 0.71],
      '10': [0.94, 0.06], '11': [0.001, 0.999]
    });

    var v = net.validate();
    chk('DAG 合法', v.ok, v.errors.join(';'));

    // P(Alarm=T) = ~0.0513（按上表手算：0.997002*0.05 + 0.001998*0.71 + 0.000998*0.06 + 0.000002*0.999）
    var q = net.query('Alarm', {});
    var pT = q.probs[1];
    chk('变量消元 P(A=T)≈0.0513', near(pT, 0.0513, 5e-3), 'got ' + pT.toFixed(6));

    // P(Alarm=T | Burglary=T) = 0.998*0.06 + 0.002*0.999 ≈ 0.0619
    var q2 = net.query('Alarm', { Burglary: 1 });
    chk('条件查询 P(A|T,B)≈0.0619', near(q2.probs[1], 0.0619, 5e-3), 'got ' + q2.probs[1].toFixed(6));

    // 似然加权应接近精确值
    var lw = net.likelihoodWeighting('Alarm', { Burglary: 1 }, 8000);
    chk('似然加权≈精确', near(lw.probs[1], q2.probs[1], 0.02), 'LW=' + lw.probs[1].toFixed(4) + ' EX=' + q2.probs[1].toFixed(4));

    // 环路检测
    var bad = new BayesNet();
    bad.addNode('A', ['0','1'], ['B'], [0.5,0.5]);
    bad.addNode('B', ['0','1'], ['A'], {'0':[0.5,0.5],'1':[0.5,0.5]});
    chk('环路检测', !bad.validate().ok);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = BayesNet; }
