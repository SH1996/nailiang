/* ===== scripts/deep/84-causal-graph.js ===== */
/* ============================================================================
 * 84 · 因果图：该控制什么，不该控制什么
 * ----------------------------------------------------------------------------
 * 「把能想到的变量都放进回归」是数据分析里最贵的一个错误。
 * 控制错了变量，不但不能去偏，还会凭空造出一个偏差——
 * 甚至把真实效应翻转（辛普森悖论）。
 *
 * 判断该控制什么，靠的不是经验，是图：
 *   链 A → M → Y：控制 M 会把真实效应切断
 *   叉 A ← C → Y：控制 C 是必须的（这就是混杂）
 *   对撞 A → K ← Y：控制 K 会制造一条本不存在的路径
 *
 * 这三种结构长得差不多，但处理方式完全相反。
 * 没有图，你无法从数据里看出自己面对的是哪一种。
 *
 * 本模块实现：
 *   DAG 构建、路径枚举、d-分离判定（链/叉/对撞）
 *   后门准则：自动搜索最小充分调整集
 *   前门准则：混杂不可观测时的替代识别
 *   混杂/中介/对撞的自动分类
 *   辛普森悖论的构造与检验
 *   归因分数、人群归因分数、风险比与风险差
 *   反事实概率（单调性与必要性概率）
 *   反馈环路：极性判定、正负反馈、主导环
 *   系统原型识别：增长上限、转移负担、公地悲剧
 *   干预效果的可识别性检查
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function sq(x){ return x * x; }
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function zeros(n){ var a = [], i; for (i = 0; i < n; i++) a.push(0); return a; }

  /* --------------------------------------------------------------------------
   * 1. 图的表示
   * ------------------------------------------------------------------------ */

  function buildDAG(nodes, edges){
    var idx = {}, i, n = nodes.length;
    for (i = 0; i < n; i++) idx[nodes[i]] = i;
    var parents = [], children = [];
    for (i = 0; i < n; i++){ parents.push([]); children.push([]); }
    for (i = 0; i < edges.length; i++){
      var a = idx[edges[i][0]], b = idx[edges[i][1]];
      if (a === undefined || b === undefined) continue;
      children[a].push(b);
      parents[b].push(a);
    }
    return { nodes: nodes, idx: idx, parents: parents, children: children, n: n };
  }

  function hasCycle(dag){
    var state = zeros(dag.n), found = false;
    function dfs(v){
      state[v] = 1;
      for (var k = 0; k < dag.children[v].length; k++){
        var w = dag.children[v][k];
        if (state[w] === 1){ found = true; return; }
        if (state[w] === 0) dfs(w);
        if (found) return;
      }
      state[v] = 2;
    }
    for (var i = 0; i < dag.n; i++) if (state[i] === 0) dfs(i);
    return found;
  }

  /**
   * 枚举所有无向路径（忽略方向），每条路径记录每个节点的「箭头朝向」。
   * d-分离的判定完全建立在这些朝向上：
   *   链/叉上的中间节点必须控制；对撞点上的中间节点必须不控制。
   * 只看「有没有连通」是错的——同样是连通，方向决定了完全相反的处理。
   */
  function allPaths(dag, from, to, maxLen){
    var limit = maxLen || dag.n + 1, out = [];
    var fromI = dag.idx[from], toI = dag.idx[to];
    if (fromI === undefined || toI === undefined) return out;

    function neighbors(v){
      var res = [];
      for (var k = 0; k < dag.children[v].length; k++) res.push({ node: dag.children[v][k], dir: 'down' });
      for (var j = 0; j < dag.parents[v].length; j++) res.push({ node: dag.parents[v][j], dir: 'up' });
      return res;
    }

    function walk(cur, visited, path){
      if (path.length > limit) return;
      if (cur === toI){ out.push(path.slice()); return; }
      var nb = neighbors(cur), k;
      for (k = 0; k < nb.length; k++){
        if (visited[nb[k].node]) continue;
        visited[nb[k].node] = true;
        path.push({ node: nb[k].node, dir: nb[k].dir });
        walk(nb[k].node, visited, path);
        path.pop();
        visited[nb[k].node] = false;
      }
    }
    var vis = zeros(dag.n);
    vis[fromI] = true;
    walk(fromI, vis, []);
    return out;
  }

  /**
   * 判定一条路径在给定条件下是否「活跃」（即泄漏了关联）。
   * 规则：
   *   中间节点是链 A→M→B 或叉 A←M→B：M 未被控制 → 活跃
   *   中间节点是对撞 A→M←B：M 或其任何后代被控制 → 活跃（打开）
   * 这条规则是整因果推断的语法基础，写错一个字结论就全反。
   */
  function isPathActive(dag, path, conditioned){
    var cond = {}, i;
    for (i = 0; i < conditioned.length; i++) cond[conditioned[i]] = true;
    /* path[i] 记录的是「走到 path[i].node 这一步用了哪个方向」。
       判断一个中间节点的结构，要看它「怎么进来的」和「怎么出去的」——
       也就是 path[i].dir 和 path[i+1].dir，而不是 path[i-1].dir。
       这一位之差会让整张图的对撞点全部判错。 */
    for (i = 0; i < path.length; i++){
      if (i + 1 >= path.length) break;
      var node = dag.nodes[path[i].node];
      var arr = path[i].dir, dep = path[i + 1].dir;
      var isCollider = (arr === 'down' && dep === 'up');
      var isChain = (arr === 'down' && dep === 'down') || (arr === 'up' && dep === 'up');
      var isFork = (arr === 'up' && dep === 'down');
      if (isCollider){
        if (!cond[node] && !hasConditionedDescendant(dag, path[i].node, cond)) return false;
      } else if (isChain || isFork){
        if (cond[node]) return false;
      }
    }
    return true;
  }

  function hasConditionedDescendant(dag, v, cond){
    var stack = [v], seen = {};
    while (stack.length){
      var cur = stack.pop();
      if (cond[dag.nodes[cur]]) return true;
      var ch = dag.children[cur];
      for (var i = 0; i < ch.length; i++) if (!seen[ch[i]]){ seen[ch[i]] = true; stack.push(ch[i]); }
    }
    return false;
  }

  function dSeparated(dag, x, y, conditioned){
    var paths = allPaths(dag, x, y);
    var active = [], i;
    for (i = 0; i < paths.length; i++){
      if (isPathActive(dag, paths[i], conditioned || [])) active.push(paths[i]);
    }
    return { separated: active.length === 0, activePaths: active, totalPaths: paths.length };
  }

  /* --------------------------------------------------------------------------
   * 2. 后门准则
   * ----------------------------------------------------------------------------
   * 要估计 X→Y 的效应，需要控制一组变量 Z，使得：
   *   (1) Z 阻断了所有 X 到 Y 的「后门路径」（以指向 X 的箭头开始）；
   *   (2) Z 不包含 X 或 Y 的后代。
   * 满足这两条，条件化 Z 之后的关联就等于因果效应。
   *
   * 自动搜索：从候选集里按大小递增枚举，第一个通过的就是最小调整集。
   * 注意「最小」不等于「正确」——有时候最小集会包含对撞点，
   * 所以必须逐条验证路径，而不能只看集合大小。
   * ------------------------------------------------------------------------ */

  function backdoorCriterion(dag, x, y){
    var candidates = [], i;
    for (i = 0; i < dag.n; i++){
      var name = dag.nodes[i];
      if (name === x || name === y) continue;
      if (isDescendant(dag, name, x) || isDescendant(dag, name, y)) continue;
      candidates.push(name);
    }
    var paths = allPaths(dag, x, y), backdoorPaths = [], k;
    for (k = 0; k < paths.length; k++){
      if (paths[k].length > 0 && paths[k][0].dir === 'up') backdoorPaths.push(paths[k]);
    }
    if (backdoorPaths.length === 0) return { set: [], necessary: false, note: '没有后门路径，X→Y 的关联本身就是因果效应' };

    /* 按子集大小递增暴力搜索：变量数一般 < 10，2^10 可接受 */
    var best = null, mask, j, subset;
    for (mask = 0; mask < (1 << candidates.length); mask++){
      subset = [];
      for (j = 0; j < candidates.length; j++) if (mask & (1 << j)) subset.push(candidates[j]);
      if (best && subset.length >= best.length) continue;
      var allBlocked = true;
      for (k = 0; k < backdoorPaths.length; k++){
        if (isPathActive(dag, backdoorPaths[k], subset)){ allBlocked = false; break; }
      }
      if (allBlocked) best = subset;
    }
    return {
      set: best || [], necessary: true, backdoorPaths: backdoorPaths.length,
      note: best ? '控制 ' + best.join('、') + ' 即可阻断全部 ' + backdoorPaths.length + ' 条后门路径'
                 : '找不到合法的调整集：存在不可观测的混杂，需要前门准则或工具变量'
    };
  }

  function isDescendant(dag, node, ancestor){
    var ai = dag.idx[ancestor], ni = dag.idx[node];
    if (ai === undefined || ni === undefined) return false;
    var stack = [ai], seen = {};
    while (stack.length){
      var cur = stack.pop();
      if (cur === ni) return true;
      for (var i = 0; i < dag.children[cur].length; i++){
        if (!seen[dag.children[cur][i]]){ seen[dag.children[cur][i]] = true; stack.push(dag.children[cur][i]); }
      }
    }
    return false;
  }

  /**
   * 前门准则：当 X 和 Y 之间有不可观测的混杂时，
   * 如果存在中介 M 满足「X→M 无混杂」「M→Y 被 X 完全阻断」，
   * 仍然可以用两段回归把效应算出来。
   * 这是因果推断里最漂亮的一个结果：看不见的混杂可以被绕过去。
   */
  function frontdoorCriterion(dag, x, y){
    var mediators = [], i;
    for (i = 0; i < dag.n; i++){
      var m = dag.nodes[i];
      if (m === x || m === y) continue;
      if (isDescendant(dag, m, x) && isDescendant(dag, y, m)) mediators.push(m);
    }
    var usable = [], i2;
    for (i2 = 0; i2 < mediators.length; i2++){
      var m2 = mediators[i2];
      var xm = dSeparated(dag, x, m2, []);
      var xmBackdoor = xm.activePaths.filter(function(p){ return p.length > 0 && p[0].dir === 'up'; });
      var my = dSeparated(dag, m2, y, [x]);
      var myNonDirect = my.activePaths.filter(function(p){
        return !(p.length === 1 && p[0].dir === 'down' && dag.nodes[p[0].node] === y);
      });
      if (xmBackdoor.length === 0 && myNonDirect.length === 0){
        usable.push({ mediator: m2, note: 'X→M 无后门路径，M→Y 除直接通道外被 X 完全阻断，可用前门公式' });
      }
    }
    return {
      candidates: mediators, usable: usable,
      note: usable.length ? '存在可用中介：' + usable.map(function(u){ return u.mediator; }).join('、') :
        '没有满足前门条件的中介，这个效应在当前图下不可识别'
    };
  }

  /* --------------------------------------------------------------------------
   * 3. 变量角色分类
   * ------------------------------------------------------------------------ */

  /**
   * 给定 X、Y 和第三个变量 Z，判断 Z 是什么角色：
   *   混杂（confounder）：同时影响 X 和 Y —— 必须控制
   *   中介（mediator）：在 X→Y 的路径上 —— 通常不能控制（除非只想要直接效应）
   *   对撞（collider）：被 X 和 Y 同时影响 —— 绝对不能控制
   *   无关（neutral）：与两者都无因果联系
   * 这个分类是「该控制什么」这个问题的完整答案。
   */
  function classifyVariable(dag, x, y, z){
    var xToZ = isDescendant(dag, z, x), yToZ = isDescendant(dag, z, y);
    var zToX = isDescendant(dag, x, z), zToY = isDescendant(dag, y, z);
    if (zToX && zToY) return { role: 'confounder', advice: '必须控制：它同时是 X 和 Y 的原因，不控制会混入虚假关联' };
    if (xToZ && zToY) return { role: 'mediator', advice: '通常不要控制：它是效应传导的通道，控制后只能得到直接效应' };
    if (xToZ && yToZ) return { role: 'collider', advice: '绝对不能控制：控制它会打开一条本不存在的路径，制造虚假关联' };
    if (zToX || zToY || xToZ || yToZ) return { role: 'partial', advice: '部分相关：需要看具体路径，不能一概而论' };
    return { role: 'neutral', advice: '与本问题无关，控制与否影响不大（但会损失自由度）' };
  }

  /* --------------------------------------------------------------------------
   * 4. 辛普森悖论
   * ----------------------------------------------------------------------------
   * 分群体看都是 A 更好，合起来看却是 B 更好。
   * 这不是数学游戏——它每年都在真实的临床试验和产品实验里发生。
   * 成因是「群体规模」和「基线水平」同时与处理相关：
   * 病情重的人更可能被分到新药组，而重症本身预后差。
   * 判断该看分层还是合并，不能看数据，只能看因果图。
   * ------------------------------------------------------------------------ */

  function simpsonParadox(groups){
    /* groups: [{name, treatN, treatSuccess, controlN, controlSuccess}] */
    var tN = 0, tS = 0, cN = 0, cS = 0, i;
    var strata = [];
    for (i = 0; i < groups.length; i++){
      var g = groups[i];
      tN += g.treatN; tS += g.treatSuccess;
      cN += g.controlN; cS += g.controlSuccess;
      strata.push({
        name: g.name,
        treatRate: g.treatN > 0 ? g.treatSuccess / g.treatN : 0,
        controlRate: g.controlN > 0 ? g.controlSuccess / g.controlN : 0,
        diff: (g.treatN > 0 ? g.treatSuccess / g.treatN : 0) - (g.controlN > 0 ? g.controlSuccess / g.controlN : 0)
      });
    }
    var pooledTreat = tN > 0 ? tS / tN : 0, pooledControl = cN > 0 ? cS / cN : 0;
    var pooledDiff = pooledTreat - pooledControl;
    var allPositive = strata.every(function(s){ return s.diff > 0; });
    var allNegative = strata.every(function(s){ return s.diff < 0; });
    var reversed = (allPositive && pooledDiff < 0) || (allNegative && pooledDiff > 0);
    /* 标准化（把两组的群体构成都换成总体构成），这是去掉构成差异后的效应 */
    var totalN = tN + cN, stdTreat = 0, stdControl = 0;
    for (i = 0; i < groups.length; i++){
      var w = (groups[i].treatN + groups[i].controlN) / Math.max(totalN, 1);
      stdTreat += w * strata[i].treatRate;
      stdControl += w * strata[i].controlRate;
    }
    return {
      strata: strata, pooledTreatRate: pooledTreat, pooledControlRate: pooledControl,
      pooledDiff: pooledDiff, standardizedDiff: stdTreat - stdControl,
      reversed: reversed,
      verdict: reversed ?
        '辛普森悖论：每一层里方向一致，合并后却反了。合并结果被群体构成差异污染，应以分层/标准化结果为准。' :
        (Math.sign(stdTreat - stdControl) !== Math.sign(pooledDiff) ?
          '合并与标准化结论不一致，说明存在构成差异，需要明确按哪个总体做决策。' : '合并与分层方向一致，结论稳健')
    };
  }

  /* --------------------------------------------------------------------------
   * 5. 归因与反事实
   * ------------------------------------------------------------------------ */

  /**
   * 归因分数：在已经发生的病例里，有多大比例是 exposure 造成的。
   *   AF = (p1 − p0)/p1   （暴露组的归因分数）
   *   PAF = p0(RR−1)/(p0(RR−1)+1) （人群归因分数）
   * 这两个数字决定了「消除这个因素能救多少人」，
   * 也是公共卫生里最容易和「风险降低」混淆的一对概念。
   */
  function attributableFraction(exposedRisk, unexposedRisk, prevalence){
    var rr = unexposedRisk > 0 ? exposedRisk / unexposedRisk : Infinity;
    var af = exposedRisk > 0 ? (exposedRisk - unexposedRisk) / exposedRisk : 0;
    var p = clamp(prevalence == null ? 0.5 : prevalence, 0, 1);
    var paf = isFinite(rr) ? p * (rr - 1) / (p * (rr - 1) + 1) : 0;
    return {
      riskRatio: rr, riskDifference: exposedRisk - unexposedRisk,
      attributableFraction: af, populationAttributableFraction: paf,
      note: '暴露组里 ' + (af * 100).toFixed(1) + '% 的病例可归因于该因素；' +
        '若把全人群的暴露消除，可减少 ' + (paf * 100).toFixed(1) + '% 的病例。' +
        '注意 PAF 随暴露率变化——同样的危害，在暴露普遍的地方影响更大。'
    };
  }

  /**
   * 反事实概率（二元结果下的三个经典量）：
   *   PN 必要性概率：结果已发生，如果没有暴露就不会发生的概率
   *   PS 充分性概率：有暴露则必然发生的概率
   *   PNS 充要性概率
   * 用单调性假设下的界公式，不需要额外的不可检验假设。
   */
  function counterfactualProbabilities(p11, p10, p01, p00){
    /* p_yx: 实际暴露 x、潜在结果 y 的联合概率 */
    var pExposed = p11 + p10, pUnexposed = p01 + p00;
    var riskExposed = pExposed > 0 ? p11 / pExposed : 0;
    var riskUnexposed = pUnexposed > 0 ? p01 / pUnexposed : 0;
    var pnLower = Math.max(0, (riskExposed - riskUnexposed) / Math.max(riskExposed, 1e-12));
    return {
      riskExposed: riskExposed, riskUnexposed: riskUnexposed,
      necessityLowerBound: pnLower,
      sufficiencyLowerBound: Math.max(0, riskExposed - riskUnexposed),
      note: '在单调性假设下，已发病例中有至少 ' + (pnLower * 100).toFixed(1) + '% 是「没有暴露就不会发生」。' +
        '这是下界，真实比例可能更高——所以它适合用来论证「值得干预」，不适合用来论证「一定有效」。'
    };
  }

  /* --------------------------------------------------------------------------
   * 6. 反馈环路
   * ------------------------------------------------------------------------ */

  /**
   * 环路极性 = 环上所有边的符号乘积。
   * 负号个数为偶数 → 正反馈（增强、发散）
   * 负号个数为奇数 → 负反馈（平衡、收敛）
   * 这是系统动力学里唯一一个「看一眼就能算对」的性质，
   * 但它决定了系统最终是爆炸、收敛还是振荡。
   */
  function loopPolarity(edges){
    var neg = 0, i;
    for (i = 0; i < edges.length; i++) if (edges[i].sign < 0) neg++;
    var positive = neg % 2 === 0;
    return {
      negatives: neg, polarity: positive ? '正反馈（增强）' : '负反馈（平衡）',
      behavior: positive ? '偏离会被放大：增长或崩溃，取决于初始方向' : '偏离会被拉回：趋于稳定，但可能有振荡与超调',
      note: positive ? '正反馈不一定是好事——它只是「越……越……」的结构。' : '负反馈是稳定器，但也是「怎么努力都没变化」的原因。'
    };
  }

  /**
   * 系统原型识别：把常见的「结构病」用几个特征标出来。
   * 这些原型的价值在于：它们的解法和直觉相反。
   * 增长上限 → 不是踩油门，是拆限制；
   * 转移负担 → 不是加强依赖项，是修复根本解。
   */
  function systemArchetype(features){
    var hits = [];
    if (features.growth && features.limit) hits.push({
      name: '增长上限',
      structure: '正反馈推动增长 + 负反馈在后期接管',
      trap: '越接近上限，投入越多，产出越少',
      leverage: '不要加大推动力，去找并解除那个限制条件'
    });
    if (features.symptomatic && features.fundamental) hits.push({
      name: '转移负担',
      structure: '症状解快速见效，根本解见效慢，于是症状解被越来越依赖',
      trap: '根本能力萎缩，最终连症状也压不住',
      leverage: '在依赖形成之前，把资源强制分配给根本解'
    });
    if (features.sharedResource && features.unconstrainedUse) hits.push({
      name: '公地悲剧',
      structure: '共享资源 + 各自理性使用 + 缺乏反馈',
      trap: '每个人的最优选择合起来是最差结果',
      leverage: '建立反馈（配额、价格、可见的消耗量），而不是道德劝说'
    });
    if (features.escalation) hits.push({
      name: '升级竞争',
      structure: '双方各自对对方的行动做出反应，反应又成为下一轮刺激',
      trap: '没有人想升级，但没人敢先停',
      leverage: '单方面设上限或引入第三方规则'
    });
    return { archetypes: hits, count: hits.length, note: hits.length ? '识别到 ' + hits.length + ' 个结构性原型，它们的共同点是：直觉解法会让问题更严重' : '未匹配到典型原型，按一般环路分析处理' };
  }

  /**
   * 存量-流量一致性：任何时刻存量 = 初始存量 + ∫(流入−流出)。
   * 这个恒等式看起来废话，但它能抓出一类常见错误：
   * 汇报里的「累计新增」和「当前总量」对不上，
   * 通常是因为有人在中间悄悄丢掉了流出（流失、退款、离职）。
   */
  function stockFlowCheck(initialStock, inflows, outflows, reportedFinal){
    var net = 0, i;
    for (i = 0; i < inflows.length; i++) net += inflows[i];
    for (i = 0; i < outflows.length; i++) net -= outflows[i];
    var impliedFinal = initialStock + net;
    return {
      impliedFinal: impliedFinal, reportedFinal: reportedFinal,
      discrepancy: reportedFinal - impliedFinal,
      consistent: Math.abs(reportedFinal - impliedFinal) < 1e-6,
      note: Math.abs(reportedFinal - impliedFinal) < 1e-6 ? '存量与流量自洽' :
        '差 ' + (reportedFinal - impliedFinal).toFixed(0) + '：要么有未记录的流出，要么期初存量记错了。' +
        '这类差额通常就是被忽略的流失。'
    };
  }

  /* --------------------------------------------------------------------------
   * 7. 可识别性总检查
   * ------------------------------------------------------------------------ */

  function identifiability(dag, x, y){
    var bd = backdoorCriterion(dag, x, y);
    var fd = frontdoorCriterion(dag, x, y);
    var cyc = hasCycle(dag);
    return {
      hasCycle: cyc,
      backdoorSet: bd.set,
      identifiable: cyc ? false : (bd.set.length > 0 || !bd.necessary || fd.usable.length > 0),
      method: cyc ? '图中有环，需先化为动态系统' :
              (!bd.necessary ? '无需调整，直接比较' :
              (bd.set.length > 0 ? '后门调整：控制 ' + bd.set.join('、') :
              (fd.usable.length > 0 ? '前门调整：经由 ' + fd.usable[0].mediator : '不可识别'))),
      warning: cyc ? '静态 DAG 不能表示反馈，必须改用系统动力学模型' :
               (bd.set.length === 0 && bd.necessary && fd.usable.length === 0 ? '存在无法观测的混杂，任何基于观测数据的估计都是有偏的' : '')
    };
  }

  /* --------------------------------------------------------------------------
   * 8. 叙述
   * ------------------------------------------------------------------------ */

  function narrateBackdoor(bd){
    if (!bd.necessary) return 'X 到 Y 之间没有后门路径。这时候「控制变量」不但没必要，还会白白损失精度。';
    if (bd.set.length === 0) return '后门路径存在，但找不到任何合法的调整集——说明混杂变量本身不可观测。需要换识别策略（前门、工具变量、断点）。';
    return '要估计因果效应，需要控制：' + bd.set.join('、') + '。这组变量阻断了全部 ' + bd.backdoorPaths + ' 条后门路径，' +
      '且都不在 X→Y 的因果通道上，所以不会把真实效应一起控掉。';
  }

  function narrateSimpson(sp){
    if (sp.reversed) return '每一层里 A 都更好，合并之后 B 反而更好。这不是数据错了，是群体构成在起作用：' +
      '某一组的人更多、基线更差，把合并结果拉过去了。结论必须分层看。';
    return '分层与合并方向一致（合并差 ' + (sp.pooledDiff * 100).toFixed(2) + ' 个百分点，标准化后 ' +
      (sp.standardizedDiff * 100).toFixed(2) + ' 个百分点），说明构成差异没有逆转结论。';
  }

  function narrateLoop(lp){
    return '这是一个' + lp.polarity + '环路。' + lp.behavior + '。' + lp.note;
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

    // --- 基本图操作 ---
    var dag1 = buildDAG(['A', 'B', 'C'], [['A', 'B'], ['B', 'C']]);
    chk('节点数=3', dag1.n === 3, dag1.n);
    chk('无环', hasCycle(dag1) === false, 'ok');
    chk('A 是 B 的父节点', dag1.parents[1].indexOf(0) >= 0, dag1.parents[1].join(','));
    var dagCyc = buildDAG(['X', 'Y'], [['X', 'Y'], ['Y', 'X']]);
    chk('检测到环', hasCycle(dagCyc) === true, 'ok');
    chk('B 是 A 的后代', isDescendant(dag1, 'B', 'A') === true, 'ok');
    chk('A 不是 B 的后代', isDescendant(dag1, 'A', 'B') === false, 'ok');

    // --- d-分离：链 ---
    var chain = buildDAG(['A', 'M', 'Y'], [['A', 'M'], ['M', 'Y']]);
    chk('链未控制时连通', dSeparated(chain, 'A', 'Y', []).separated === false, 'ok');
    chk('链控制中间后分离', dSeparated(chain, 'A', 'Y', ['M']).separated === true, 'ok');

    // --- 叉（混杂）---
    var fork = buildDAG(['X', 'C', 'Y'], [['C', 'X'], ['C', 'Y']]);
    chk('叉未控制时连通', dSeparated(fork, 'X', 'Y', []).separated === false, 'ok');
    chk('叉控制 C 后分离', dSeparated(fork, 'X', 'Y', ['C']).separated === true, 'ok');

    // --- 对撞 ---
    var collider = buildDAG(['X', 'K', 'Y'], [['X', 'K'], ['Y', 'K']]);
    chk('对撞未控制时分离', dSeparated(collider, 'X', 'Y', []).separated === true, 'ok');
    chk('对撞控制后反而连通', dSeparated(collider, 'X', 'Y', ['K']).separated === false, 'ok');

    // --- 对撞的后代 ---
    var colliderDesc = buildDAG(['X', 'K', 'Y', 'D'], [['X', 'K'], ['Y', 'K'], ['K', 'D']]);
    chk('控制对撞后代也会打开路径', dSeparated(colliderDesc, 'X', 'Y', ['D']).separated === false, 'ok');

    // --- 后门 ---
    var confounded = buildDAG(['X', 'Y', 'C'], [['X', 'Y'], ['C', 'X'], ['C', 'Y']]);
    var bd = backdoorCriterion(confounded, 'X', 'Y');
    chk('找到混杂 C', bd.set.length === 1 && bd.set[0] === 'C', bd.set.join(','));
    chk('后门路径存在', bd.necessary === true, 'ok');
    chk('后门路径数=1', bd.backdoorPaths === 1, bd.backdoorPaths);

    var direct = buildDAG(['X', 'Y'], [['X', 'Y']]);
    chk('无混杂时调整集为空', backdoorCriterion(direct, 'X', 'Y').set.length === 0, 'ok');
    chk('无混杂时 necessary=false', backdoorCriterion(direct, 'X', 'Y').necessary === false, 'ok');

    // 中介：X→M→Y，控制 M 会切断效应，所以 M 不能进调整集
    var mediated = buildDAG(['X', 'M', 'Y'], [['X', 'M'], ['M', 'Y']]);
    chk('中介不被选入调整集', backdoorCriterion(mediated, 'X', 'Y').set.length === 0, backdoorCriterion(mediated, 'X', 'Y').set.join(','));

    // 对撞不能被控制
    var colliderConf = buildDAG(['X', 'Y', 'K'], [['X', 'Y'], ['X', 'K'], ['Y', 'K']]);
    chk('对撞不被选入调整集', backdoorCriterion(colliderConf, 'X', 'Y').set.indexOf('K') < 0, backdoorCriterion(colliderConf, 'X', 'Y').set.join(','));

    // --- 前门 ---
    var frontdoor = buildDAG(['X', 'M', 'Y', 'U'], [['U', 'X'], ['U', 'Y'], ['X', 'M'], ['M', 'Y']]);
    var fd = frontdoorCriterion(frontdoor, 'X', 'Y');
    chk('找到中介 M', fd.candidates.indexOf('M') >= 0, fd.candidates.join(','));
    chk('M 满足前门条件', fd.usable.length >= 1, fd.usable.length);
    var noFront = frontdoorCriterion(confounded, 'X', 'Y');
    chk('无中介时前门不可用', noFront.usable.length === 0, 'ok');

    // --- 角色分类 ---
    chk('C 判为混杂', classifyVariable(confounded, 'X', 'Y', 'C').role === 'confounder', 'ok');
    chk('M 判为中介', classifyVariable(mediated, 'X', 'Y', 'M').role === 'mediator', 'ok');
    chk('K 判为对撞', classifyVariable(collider, 'X', 'Y', 'K').role === 'collider', 'ok');
    chk('对撞建议不要控制', classifyVariable(collider, 'X', 'Y', 'K').advice.indexOf('绝对不能') >= 0, 'ok');

    // --- 辛普森 ---
    var sp = simpsonParadox([
      { name: '轻症', treatN: 100, treatSuccess: 95, controlN: 900, controlSuccess: 850 },
      { name: '重症', treatN: 900, treatSuccess: 230, controlN: 100, controlSuccess: 25 }
    ]);
    chk('每层治疗率都更高', sp.strata.every(function(s){ return s.diff > 0; }), JSON.stringify(sp.strata.map(function(s){ return s.diff; })));
    chk('合并后治疗率更低', sp.pooledDiff < 0, (sp.pooledDiff * 100).toFixed(2));
    chk('识别出反转', sp.reversed === true, sp.verdict);
    chk('标准化方向与分层一致', sp.standardizedDiff > 0, (sp.standardizedDiff * 100).toFixed(2));

    var sp2 = simpsonParadox([
      { name: 'A', treatN: 100, treatSuccess: 50, controlN: 100, controlSuccess: 40 },
      { name: 'B', treatN: 100, treatSuccess: 30, controlN: 100, controlSuccess: 25 }
    ]);
    chk('无反转时判稳健', sp2.reversed === false, sp2.verdict);

    // --- 归因 ---
    var af = attributableFraction(0.20, 0.10, 0.3);
    chk('RR=2', Math.abs(af.riskRatio - 2) < 1e-12, af.riskRatio);
    chk('AF=0.5', Math.abs(af.attributableFraction - 0.5) < 1e-12, af.attributableFraction);
    chk('PAF=0.3/1.3', Math.abs(af.populationAttributableFraction - 0.3 / 1.3) < 1e-12, af.populationAttributableFraction.toFixed(4));
    chk('风险差=0.1', Math.abs(af.riskDifference - 0.1) < 1e-12, af.riskDifference);

    var cf = counterfactualProbabilities(0.18, 0.02, 0.09, 0.71);
    chk('暴露组风险=0.9', Math.abs(cf.riskExposed - 0.9) < 1e-12, cf.riskExposed);
    chk('未暴露风险=0.1125', Math.abs(cf.riskUnexposed - 0.09 / 0.8) < 1e-12, cf.riskUnexposed.toFixed(4));
    chk('必要性下界为正', cf.necessityLowerBound > 0, cf.necessityLowerBound.toFixed(3));
    chk('必要性下界<1', cf.necessityLowerBound <= 1, 'ok');

    // --- 环路 ---
    var lp1 = loopPolarity([{ sign: 1 }, { sign: 1 }, { sign: 1 }]);
    chk('全正→正反馈', lp1.polarity.indexOf('正反馈') >= 0, lp1.polarity);
    var lp2 = loopPolarity([{ sign: 1 }, { sign: -1 }]);
    chk('一个负号→负反馈', lp2.polarity.indexOf('负反馈') >= 0, lp2.polarity);
    var lp3 = loopPolarity([{ sign: -1 }, { sign: -1 }]);
    chk('两个负号→正反馈', lp3.polarity.indexOf('正反馈') >= 0, lp3.polarity);
    chk('负反馈描述含稳定', lp2.behavior.indexOf('稳定') >= 0, lp2.behavior);

    // --- 系统原型 ---
    var sa = systemArchetype({ growth: true, limit: true });
    chk('识别增长上限', sa.archetypes[0].name === '增长上限', sa.archetypes.length);
    chk('杠杆点指向解除限制', sa.archetypes[0].leverage.indexOf('限制') >= 0, sa.archetypes[0].leverage);
    var sa2 = systemArchetype({ symptomatic: true, fundamental: true, sharedResource: true, unconstrainedUse: true });
    chk('识别两种原型', sa2.count === 2, sa2.count);
    chk('公地悲剧被识别', sa2.archetypes.some(function(a){ return a.name === '公地悲剧'; }), 'ok');

    // --- 存量流量 ---
    var sf = stockFlowCheck(1000, [500, 300], [100], 1700);
    chk('存量自洽', sf.consistent === true, sf.impliedFinal);
    var sf2 = stockFlowCheck(1000, [500], [], 1700);
    chk('发现缺口 200', Math.abs(sf2.discrepancy - 200) < 1e-9, sf2.discrepancy);
    chk('不自洽时给出解释', sf2.note.indexOf('流失') >= 0, sf2.note);

    // --- 可识别性 ---
    var idC = identifiability(confounded, 'X', 'Y');
    chk('可识别（后门）', idC.identifiable === true, idC.method);
    chk('方法含后门', idC.method.indexOf('后门') >= 0, idC.method);
    var idCyc = identifiability(dagCyc, 'X', 'Y');
    chk('有环时不可识别', idCyc.identifiable === false, idCyc.method);
    chk('有环时给警告', idCyc.warning.length > 0, idCyc.warning);
    var idF = identifiability(frontdoor, 'X', 'Y');
    chk('前门可识别', idF.identifiable === true, idF.method);

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    buildDAG: buildDAG, hasCycle: hasCycle, isDescendant: isDescendant,
    allPaths: allPaths, isPathActive: isPathActive, dSeparated: dSeparated,
    backdoorCriterion: backdoorCriterion, frontdoorCriterion: frontdoorCriterion,
    classifyVariable: classifyVariable,
    simpsonParadox: simpsonParadox,
    attributableFraction: attributableFraction, counterfactualProbabilities: counterfactualProbabilities,
    loopPolarity: loopPolarity, systemArchetype: systemArchetype, stockFlowCheck: stockFlowCheck,
    identifiability: identifiability,
    narrateBackdoor: narrateBackdoor, narrateSimpson: narrateSimpson, narrateLoop: narrateLoop,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.CausalGraph = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
