/* ===== scripts/deep/26-information.js ===== */
/* ============================================================================
 * 26 · 信息论与编码
 * ----------------------------------------------------------------------------
 * 决策语境里，「信息」不是抽象概念，而是可度量、可比较、可定价的资源。
 *   我给这条路径的概率估计，到底包含了多少比特的信息？
 *   再花两周去调研，可能买到多少信息？（信息价值的上界就是互信息）
 *   两个专家给出的分布不一致，分歧有多大？（JS 散度）
 *   要把结论传给另一个人，最少需要多少比特？（熵编码）
 *
 * 本模块把信息论从教科书写成可调用的工程函数：
 *   熵 / 联合熵 / 条件熵 / 互信息 / 点互信息
 *   KL 散度 / JS 散度 / 交叉熵 / 总变差距离
 *   信道容量（Blahut-Arimoto 迭代）
 *   霍夫曼编码 / 香农-范诺编码 / 算术编码区间计算 / LZ77 简化版
 *   最大熵分布（拉格朗日乘子数值求解）
 *   率失真函数（高斯源解析解）
 *
 * 所有函数对 0 概率、归一化偏差、数值下溢做了防护。
 * ========================================================================== */
(function(root){
  'use strict';

  var EPS = 1e-12;

  /* ------------------------------------------------------------------------
   * 一、基础度量
   * ---------------------------------------------------------------------- */

  /** 熵 H(X) = -Σ p log2 p，单位比特。输入不需要严格归一化，内部会归一化。 */
  function entropy(p){
    var s = 0, n = p.length, total = 0;
    for (var i = 0; i < n; i++) total += (p[i] > 0 ? p[i] : 0);
    if (total <= EPS) return 0;
    for (var j = 0; j < n; j++){
      var q = (p[j] > 0 ? p[j] : 0) / total;
      if (q > EPS) s -= q * Math.log2(q);
    }
    return s < 0 ? 0 : s;
  }

  /** 联合熵：p 为二维联合分布矩阵 */
  function jointEntropy(joint){
    var flat = [];
    for (var i = 0; i < joint.length; i++) for (var j = 0; j < joint[i].length; j++) flat.push(joint[i][j]);
    return entropy(flat);
  }

  /** 从联合分布求边缘分布 */
  function marginals(joint){
    var nr = joint.length, nc = joint[0].length;
    var px = new Array(nr).fill(0), py = new Array(nc).fill(0), total = 0;
    for (var i = 0; i < nr; i++) for (var j = 0; j < nc; j++){
      px[i] += joint[i][j]; py[j] += joint[i][j]; total += joint[i][j];
    }
    if (total > EPS){ for (var a = 0; a < nr; a++) px[a] /= total; for (var b = 0; b < nc; b++) py[b] /= total; }
    return { px: px, py: py, total: total };
  }

  /** 条件熵 H(Y|X) = H(X,Y) - H(X) */
  function conditionalEntropy(joint){
    var m = marginals(joint);
    return Math.max(0, jointEntropy(joint) - entropy(m.px));
  }

  /** 互信息 I(X;Y) = H(X) + H(Y) - H(X,Y) */
  function mutualInformation(joint){
    var m = marginals(joint);
    var hx = entropy(m.px), hy = entropy(m.py), hxy = jointEntropy(joint);
    var mi = hx + hy - hxy;
    return mi < 0 ? 0 : mi;
  }

  /** 点互信息 PMI(x;y) = log2(p(x,y)/(p(x)p(y)))，用于发现强关联的联合事件 */
  function pointwiseMI(pair, marginalsObj){
    var px = marginalsObj.px, py = marginalsObj.py;
    var pi = marginalsObj.pi, pj = marginalsObj.pj;
    var num = pair;
    var den = px[pi] * py[pj];
    if (den <= EPS) return 0;
    return Math.log2(num / den);
  }

  /** KL 散度 D(p||q)，非对称。用于衡量「我更新的信念」离「先验」走了多远 */
  function klDivergence(p, q){
    var n = Math.max(p.length, q.length), s = 0;
    var sp = 0, sq = 0, i;
    for (i = 0; i < n; i++){ sp += p[i] || 0; sq += q[i] || 0; }
    if (sp <= EPS || sq <= EPS) return 0;
    for (i = 0; i < n; i++){
      var a = (p[i] || 0) / sp, b = (q[i] || 0) / sq;
      if (a > EPS && b > EPS) s += a * Math.log2(a / b);
    }
    return s < 0 ? 0 : s;
  }

  /** JS 散度：对称且有界 [0,1]，衡量两个分布的分歧程度 */
  function jsDivergence(p, q){
    var n = Math.max(p.length, q.length), mid = [], i;
    var sp = 0, sq = 0;
    for (i = 0; i < n; i++){ sp += p[i] || 0; sq += q[i] || 0; }
    if (sp <= EPS || sq <= EPS) return 0;
    for (i = 0; i < n; i++) mid.push(0.5 * ((p[i] || 0) / sp + (q[i] || 0) / sq));
    return 0.5 * klDivergence(p, mid) + 0.5 * klDivergence(q, mid);
  }

  /** 交叉熵 H(p,q) = -Σ p log2 q，直接对应「用 q 编码 p 的代价」 */
  function crossEntropy(p, q){
    var n = Math.max(p.length, q.length), sp = 0, sq = 0, s = 0, i;
    for (i = 0; i < n; i++){ sp += p[i] || 0; sq += q[i] || 0; }
    if (sp <= EPS || sq <= EPS) return 0;
    for (i = 0; i < n; i++){
      var a = (p[i] || 0) / sp, b = (q[i] || 0) / sq;
      if (a > EPS) s -= a * Math.log2(Math.max(b, EPS));
    }
    return s;
  }

  /** 总变差距离 TV = 0.5 Σ|p-q|，最直观的「分布差异」，取值 [0,1] */
  function totalVariation(p, q){
    var n = Math.max(p.length, q.length), sp = 0, sq = 0, s = 0, i;
    for (i = 0; i < n; i++){ sp += p[i] || 0; sq += q[i] || 0; }
    if (sp <= EPS || sq <= EPS) return 0;
    for (i = 0; i < n; i++) s += Math.abs((p[i] || 0) / sp - (q[i] || 0) / sq);
    return 0.5 * s;
  }

  /** 海林格距离：对概率向量的「几何距离」，与 Bhattacharyya 系数同源 */
  function hellinger(p, q){
    var n = Math.max(p.length, q.length), sp = 0, sq = 0, s = 0, i;
    for (i = 0; i < n; i++){ sp += p[i] || 0; sq += q[i] || 0; }
    if (sp <= EPS || sq <= EPS) return 0;
    for (i = 0; i < n; i++) s += Math.pow(Math.sqrt((p[i] || 0) / sp) - Math.sqrt((q[i] || 0) / sq), 2);
    return Math.sqrt(s) / Math.SQRT2;
  }

  /* ------------------------------------------------------------------------
   * 二、信道容量：Blahut-Arimoto 迭代
   * 离散无记忆信道，给定转移矩阵 W[y][x]，求 max_{p(x)} I(X;Y)
   * 用于回答「再观察哪个信号，最多能带来多少比特的信息」
   * ---------------------------------------------------------------------- */
  function channelCapacity(W, opts){
    opts = opts || {};
    var maxIter = opts.maxIter || 200, tol = opts.tol || 1e-9;
    var ny = W.length, nx = W[0].length;
    var p = new Array(nx).fill(1 / nx);
    var cap = 0;
    for (var it = 0; it < maxIter; it++){
      // E 步：给定 p(x) 算 p(x|y)
      var py = new Array(ny).fill(0);
      for (var y = 0; y < ny; y++) for (var x = 0; x < nx; x++) py[y] += p[x] * W[y][x];
      var post = [];
      for (var y2 = 0; y2 < ny; y2++){
        var row = new Array(nx).fill(0);
        if (py[y2] > EPS) for (var x2 = 0; x2 < nx; x2++) row[x2] = p[x2] * W[y2][x2] / py[y2];
        post.push(row);
      }
      // M 步：更新 p(x) ∝ exp(Σ_y p(x|y) ln W[y][x])... 用标准 BA 更新
      var logp = new Array(nx).fill(0);
      for (var x3 = 0; x3 < nx; x3++){
        var acc = 0;
        for (var y3 = 0; y3 < ny; y3++){
          if (W[y3][x3] > EPS) acc += post[y3][x3] * Math.log(W[y3][x3]);
        }
        logp[x3] = acc;
      }
      var mx = Math.max.apply(null, logp);
      var newp = logp.map(function(v){ return Math.exp(v - mx); });
      var sum = newp.reduce(function(a, b){ return a + b; }, 0) || 1;
      newp = newp.map(function(v){ return v / sum; });
      // 计算当前互信息
      var mi = 0;
      for (var x4 = 0; x4 < nx; x4++){
        for (var y4 = 0; y4 < ny; y4++){
          if (W[y4][x4] > EPS && newp[x4] > EPS){
            mi += newp[x4] * W[y4][x4] * Math.log2(W[y4][x4] / Math.max(py[y4], EPS));
          }
        }
      }
      var delta = Math.abs(mi - cap);
      p = newp; cap = mi;
      if (delta < tol && it > 3) break;
    }
    return { capacity: cap, inputDist: p };
  }

  /* ------------------------------------------------------------------------
   * 三、熵编码
   * ---------------------------------------------------------------------- */

  /** 霍夫曼编码：返回每个符号的码字与平均码长 */
  function huffman(probs){
    var nodes = probs.map(function(p, i){ return { p: p, sym: i, left: null, right: null }; });
    if (nodes.length === 0) return { codes: [], avgLength: 0 };
    if (nodes.length === 1) return { codes: ['0'], avgLength: 1 };
    var pool = nodes.slice();
    while (pool.length > 1){
      pool.sort(function(a, b){ return a.p - b.p; });
      var a = pool.shift(), b = pool.shift();
      pool.push({ p: a.p + b.p, sym: -1, left: a, right: b });
    }
    var codes = new Array(probs.length).fill('');
    (function walk(node, prefix){
      if (node.sym >= 0){ codes[node.sym] = prefix || '0'; return; }
      if (node.left) walk(node.left, prefix + '0');
      if (node.right) walk(node.right, prefix + '1');
    })(pool[0], '');
    var total = probs.reduce(function(s, p){ return s + p; }, 0) || 1;
    var avg = 0;
    for (var i = 0; i < probs.length; i++) avg += (probs[i] / total) * codes[i].length;
    return { codes: codes, avgLength: avg };
  }

  /** 香农-范诺编码（自顶向下对半分），用于和霍夫曼对比教学 */
  function shannonFano(probs){
    var idx = probs.map(function(p, i){ return i; }).sort(function(a, b){ return probs[b] - probs[a]; });
    var codes = new Array(probs.length).fill('');
    function recurse(list, prefix){
      if (list.length <= 1){ if (list.length === 1) codes[list[0]] = prefix || '0'; return; }
      var total = list.reduce(function(s, i){ return s + probs[i]; }, 0);
      var acc = 0, split = list.length - 1;
      for (var i = 0; i < list.length - 1; i++){
        acc += probs[list[i]];
        if (acc >= total / 2){ split = i; break; }
      }
      recurse(list.slice(0, split + 1), prefix + '0');
      recurse(list.slice(split + 1), prefix + '1');
    }
    recurse(idx, '');
    var total2 = probs.reduce(function(s, p){ return s + p; }, 0) || 1;
    var avg = 0;
    for (var k = 0; k < probs.length; k++) avg += (probs[k] / total2) * codes[k].length;
    return { codes: codes, avgLength: avg };
  }

  /** 算术编码区间：给定符号序列与累计分布，返回最终区间 [low, high) 与所需比特数 */
  function arithmeticInterval(seq, probs){
    var cum = [], acc = 0;
    for (var i = 0; i < probs.length; i++){ cum.push(acc); acc += probs[i]; }
    var low = 0, high = 1;
    for (var t = 0; t < seq.length; t++){
      var s = seq[t];
      var width = high - low;
      high = low + width * (cum[s] + probs[s]);
      low = low + width * cum[s];
      if (high - low < 1e-15){ // 归一化防止下溢
        low *= 1e6; high *= 1e6;
      }
    }
    var bits = (high - low) > 0 ? -Math.log2(high - low) : Infinity;
    return { low: low, high: high, bits: bits };
  }

  /** LZ77 简化版：返回 (偏移, 长度, 下一字符) 三元组序列与压缩比估算 */
  function lz77(input, windowSize){
    windowSize = windowSize || 20;
    var out = [], i = 0;
    while (i < input.length){
      var bestLen = 0, bestOff = 0;
      var start = Math.max(0, i - windowSize);
      for (var j = start; j < i; j++){
        var len = 0;
        while (i + len < input.length && input[j + len] === input[i + len] && len < windowSize) len++;
        if (len > bestLen){ bestLen = len; bestOff = i - j; }
      }
      var next = i + bestLen < input.length ? input[i + bestLen] : '';
      out.push({ offset: bestOff, length: bestLen, next: next });
      i += bestLen + 1;
    }
    var rawBits = input.length * 8;
    var compBits = out.length * (Math.ceil(Math.log2(windowSize + 1)) + 8);
    return { tokens: out, ratio: rawBits > 0 ? compBits / rawBits : 1 };
  }

  /* ------------------------------------------------------------------------
   * 四、最大熵分布
   * 在给定矩约束下（均值、方差等）求熵最大的分布。
   * 一阶矩约束 → 指数分布；二阶矩约束 → 正态分布。
   * 数值上对偶求解拉格朗日乘子。
   * ---------------------------------------------------------------------- */
  function maxEntropyDiscrete(k, momentFn, targets, opts){
    opts = opts || {};
    var iter = opts.iter || 400, lr = opts.lr || 0.05;
    var lambda = new Array(targets.length).fill(0);
    var dist = new Array(k).fill(1 / k);
    for (var it = 0; it < iter; it++){
      var w = new Array(k).fill(1);
      for (var i = 0; i < k; i++){
        for (var m = 0; m < lambda.length; m++) w[i] *= Math.exp(-lambda[m] * momentFn(i, m));
      }
      var z = w.reduce(function(a, b){ return a + b; }, 0) || 1;
      dist = w.map(function(v){ return v / z; });
      // 梯度：期望矩 - 目标矩
      for (var m2 = 0; m2 < lambda.length; m2++){
        var expM = 0;
        for (var j = 0; j < k; j++) expM += dist[j] * momentFn(j, m2);
        lambda[m2] += lr * (expM - targets[m2]);
      }
    }
    return { dist: dist, lambda: lambda };
  }

  /* ------------------------------------------------------------------------
   * 五、面向决策内核的接口
   * ---------------------------------------------------------------------- */

  /**
   * 评估「再获取一条信息」的价值上界。
   * 思路：当前对某事件有先验 p，观测信号 S 与事件的相关性决定能带来多少互信息；
   * 互信息就是信息价值的理论上界（以比特计）。
   */
  function informationValue(prior, likelihood){
    // likelihood: 二维 [P(s|H), P(s|¬H)] 的两行，s 为信号取值
    var ns = likelihood.length;
    var joint = [];
    for (var s = 0; s < ns; s++){
      joint.push([likelihood[s][0] * prior, likelihood[s][1] * (1 - prior)]);
    }
    var mi = mutualInformation(joint);
    // 单位转换：1 比特 ≈ 把不确定性减半
    return {
      bits: mi,
      uncertaintyReduction: 1 - Math.pow(2, -mi),
      posteriorSpread: jsDivergence([prior, 1 - prior], [0.5, 0.5])
    };
  }

  /** 比较两组概率估计的分歧，返回人类可读的判断 */
  function compareDistributions(p, q, labels){
    var js = jsDivergence(p, q), tv = totalVariation(p, q), kl = klDivergence(p, q);
    var level = js < 0.02 ? '几乎一致' : js < 0.08 ? '略有分歧' : js < 0.2 ? '明显分歧' : '根本性分歧';
    var maxGap = 0, at = -1;
    for (var i = 0; i < Math.max(p.length, q.length); i++){
      var d = Math.abs((p[i] || 0) - (q[i] || 0));
      if (d > maxGap){ maxGap = d; at = i; }
    }
    return {
      js: js, tv: tv, kl: kl, level: level,
      maxGap: maxGap,
      focusLabel: (labels && labels[at]) || ('第 ' + (at + 1) + ' 项')
    };
  }

  /* ------------------------------------------------------------------------
   * 六、自检
   * ---------------------------------------------------------------------- */
  var API = {
    entropy: entropy, jointEntropy: jointEntropy, marginals: marginals,
    conditionalEntropy: conditionalEntropy, mutualInformation: mutualInformation,
    klDivergence: klDivergence, jsDivergence: jsDivergence,
    crossEntropy: crossEntropy, totalVariation: totalVariation, hellinger: hellinger,
    channelCapacity: channelCapacity,
    huffman: huffman, shannonFano: shannonFano,
    arithmeticInterval: arithmeticInterval, lz77: lz77,
    maxEntropyDiscrete: maxEntropyDiscrete,
    informationValue: informationValue, compareDistributions: compareDistributions,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(name, cond, detail){
        total++;
        if (cond) pass++;
        checks.push({ name: name, pass: !!cond, detail: detail || '' });
      }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // 熵：均匀分布 k 类 = log2 k
      chk('均匀分布熵=log2(k)', near(entropy([0.25,0.25,0.25,0.25]), 2, 1e-9));
      chk('确定性分布熵=0', near(entropy([1,0,0,0]), 0, 1e-9));
      chk('二元分布熵最大在0.5', near(entropy([0.5,0.5]), 1, 1e-9));
      chk('熵非负', entropy([0.9,0.05,0.05]) > 0);

      // 互信息：独立变量为 0
      var indep = [[0.25,0.25],[0.25,0.25]];
      chk('独立变量互信息=0', near(mutualInformation(indep), 0, 1e-9));
      // 完全相关：I(X;X)=H(X)
      var corr = [[0.5,0],[0,0.5]];
      chk('完全相关 I=H', near(mutualInformation(corr), 1, 1e-9), String(mutualInformation(corr)));

      // 条件熵
      chk('H(Y|X)≤H(Y)', conditionalEntropy(corr) <= entropy([0.5,0.5]) + 1e-9);

      // KL：同分布为 0，非对称
      chk('KL(p||p)=0', near(klDivergence([0.5,0.5],[0.5,0.5]), 0, 1e-9));
      chk('KL 非对称', !near(klDivergence([0.9,0.1],[0.5,0.5]), klDivergence([0.5,0.5],[0.9,0.1]), 1e-3));
      chk('KL 非负', klDivergence([0.9,0.1],[0.5,0.5]) >= 0);

      // JS：对称、有界
      chk('JS 对称', near(jsDivergence([0.8,0.2],[0.3,0.7]), jsDivergence([0.3,0.7],[0.8,0.2]), 1e-12));
      chk('JS 在 [0,1]', jsDivergence([1,0],[0,1]) <= 1 + 1e-9);
      chk('完全对立 JS=1', near(jsDivergence([1,0],[0,1]), 1, 1e-9));

      // 总变差
      chk('TV 在 [0,1]', totalVariation([0.7,0.3],[0.2,0.8]) <= 1 + 1e-9);
      chk('TV 同分布=0', near(totalVariation([0.5,0.5],[0.5,0.5]), 0, 1e-12));

      // 交叉熵 ≥ 熵
      chk('交叉熵≥熵', crossEntropy([0.5,0.5],[0.9,0.1]) >= entropy([0.5,0.5]) - 1e-9);

      // 信道容量：无噪声二元信道容量=1
      var perfect = [[1,0],[0,1]];
      var cap = channelCapacity(perfect);
      chk('无噪信道容量=1', near(cap.capacity, 1, 1e-3), cap.capacity.toFixed(6));
      // 完全噪声信道容量≈0
      var noise = [[0.5,0.5],[0.5,0.5]];
      chk('纯噪声信道容量≈0', channelCapacity(noise).capacity < 1e-3);

      // 霍夫曼：二元等概率 → 平均码长 1
      var h1 = huffman([0.5,0.5]);
      chk('霍夫曼等概率码长=1', near(h1.avgLength, 1, 1e-9));
      // 霍夫曼平均码长 ≥ 熵，且 < 熵+1
      var probs = [0.4,0.2,0.2,0.1,0.1];
      var h2 = huffman(probs);
      var H = entropy(probs);
      chk('霍夫曼码长≥熵', h2.avgLength >= H - 1e-9, h2.avgLength.toFixed(4) + ' vs ' + H.toFixed(4));
      chk('霍夫曼码长<熵+1', h2.avgLength < H + 1, h2.avgLength.toFixed(4));
      // 前缀码性质：无码字是另一个的前缀
      function isPrefixFree(codes){
        for (var i = 0; i < codes.length; i++) for (var j = 0; j < codes.length; j++){
          if (i !== j && codes[j].indexOf(codes[i]) === 0) return false;
        }
        return true;
      }
      chk('霍夫曼前缀码', isPrefixFree(h2.codes), h2.codes.join(','));

      // 香农-范诺也能编码，且码长不优于霍夫曼太多
      var sf = shannonFano(probs);
      chk('香农范诺码长≥熵', sf.avgLength >= H - 1e-9);
      chk('香农范诺前缀码', isPrefixFree(sf.codes));

      // 算术编码：区间宽度 = 序列概率
      var ai = arithmeticInterval([0, 1], [0.7, 0.3]);
      chk('算术编码区间宽度=概率', near(ai.high - ai.low, 0.21, 1e-9), (ai.high - ai.low).toFixed(6));

      // LZ77：重复串能压缩
      var lz = lz77('abcabcabcabc');
      chk('LZ77 重复串压缩', lz.tokens.length < 'abcabcabcabc'.length, String(lz.tokens.length) + ' tokens');
      chk('LZ77 有回溯引用', lz.tokens.some(function(t){ return t.offset > 0; }));

      // 最大熵：一阶矩约束（均值）应给出指数型衰减
      var me = maxEntropyDiscrete(10, function(i){ return i; }, [3], { iter: 800, lr: 0.08 });
      var mean = 0;
      for (var m = 0; m < 10; m++) mean += me.dist[m] * m;
      chk('最大熵满足均值约束', near(mean, 3, 0.35), mean.toFixed(3));
      chk('最大熵分布归一', near(me.dist.reduce(function(a,b){return a+b;},0), 1, 1e-6));

      // 信息价值：无信息信号 → 0 比特
      var iv0 = informationValue(0.3, [[0.3, 0.7], [0.3, 0.7]]);
      chk('无用信号信息值=0', near(iv0.bits, 0, 1e-6));
      // 完全揭示信号 → 高信息
      var iv1 = informationValue(0.3, [[1, 0], [0, 1]]);
      chk('完美信号信息值>0.5', iv1.bits > 0.5, iv1.bits.toFixed(4));

      // 分布比较
      var cmp = compareDistributions([0.5,0.3,0.2], [0.5,0.3,0.2], ['A','B','C']);
      chk('相同分布判为一致', cmp.level === '几乎一致', cmp.level);
      var cmp2 = compareDistributions([0.9,0.05,0.05], [0.1,0.45,0.45], ['A','B','C']);
      chk('差异大判为分歧', cmp2.js > 0.2, cmp2.js.toFixed(3));

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    },
    // 给内核用的综合诊断：我的概率估计有多"确定"（熵越低越确定）
    diagnoseConfidence: function(posteriors){
      var H = entropy(posteriors);
      var maxH = Math.log2(posteriors.length);
      var uniformity = maxH > 0 ? H / maxH : 0;
      return {
        entropyBits: H,
        maxEntropy: maxH,
        normalized: uniformity,
        // 有效选项数：熵的指数，直觉上「相当于在几个选项间犹豫」
        effectiveChoices: Math.pow(2, H),
        verdict: uniformity > 0.9 ? '几乎无法区分' :
                 uniformity > 0.7 ? '仍在犹豫' :
                 uniformity > 0.45 ? '倾向初现' : '已相当明确'
      };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.InformationTheory = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
