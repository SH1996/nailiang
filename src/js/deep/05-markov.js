/* ===== scripts/deep/05-markov.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 05 层：马尔可夫时序推演引擎  MarkovEngine
 * ----------------------------------------------------------------------------
 * 为什么需要它：
 *   原内核的「往后推几步」是模板文案。这里的马尔可夫模型把局面建模成状态，
 *   用状态转移矩阵做真正的多期演化计算：
 *     - 三期/五期后各状态的概率分布（矩阵幂）
 *     - 吸收态（成功/失败/僵局）的最终命中概率
 *     - 平均首达时间（还要几步才会分出结果）
 *     - 稳态分布（长期会停在哪种局面）
 *   这样「哪条路越走越窄」可以用数字说话：某路径进入「僵局」吸收态的概率更高。
 *
 * 数学核心：
 *   离散时间齐次马尔可夫链，π_{t+1} = π_t · P
 *   多步：π_t = π_0 · P^t（快速幂）
 *   吸收态：把 P 重排为 [Q R; 0 I]，基本矩阵 N=(I-Q)^{-1}，
 *           吸收概率 B=N·R，平均首达时间 t=N·1
 *
 * 依赖：MathX（LA 矩阵运算、kahanSum）。
 * ========================================================================== */
'use strict';

function MarkovEngine(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  var LA = X ? X.LA : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return X ? X.kahanSum(a) : a.reduce(function(x, y){ return x + y; }, 0); }

  /**
   * 构造一个决策局面马尔可夫链。
   * states: 状态名数组；absorbing: 吸收态索引数组；
   * transition: 转移矩阵 P（行随机矩阵，每行和为 1）。
   */
  function Chain(states, transition, absorbing){
    this.states = states.slice();
    this.P = transition.map(function(row){ return row.slice(); });
    this.absorbing = (absorbing || []).slice();
    this.n = states.length;
    this.validate();
  }

  Chain.prototype.validate = function(){
    var errs = [];
    for (var i = 0; i < this.n; i++){
      var s = sum(this.P[i]);
      if (Math.abs(s - 1) > 1e-6) errs.push('第 ' + i + ' 行概率和=' + s.toFixed(4) + '（应为1）');
      for (var j = 0; j < this.n; j++){
        if (this.P[i][j] < -1e-9 || this.P[i][j] > 1 + 1e-9) errs.push('P[' + i + '][' + j + ']=' + this.P[i][j] + ' 越界');
      }
    }
    // 吸收态必须是自环
    this.absorbing.forEach(function(a){
      if (Math.abs(this.P[a][a] - 1) > 1e-6) errs.push('吸收态 ' + a + ' 不是自环');
    }, this);
    this.valid = errs.length === 0;
    this.errors = errs;
    return this.valid;
  };

  /** 矩阵快速幂 P^k */
  Chain.prototype.matrixPower = function(P, k){
    var n = P.length, result = LA ? LA.identity(n) : identity(n);
    var base = P.map(function(r){ return r.slice(); });
    while (k > 0){
      if (k & 1) result = LA ? LA.matmul(result, base) : matmul(result, base);
      base = LA ? LA.matmul(base, base) : matmul(base, base);
      k >>= 1;
    }
    return result;
  };
  function identity(n){ var a = []; for (var i = 0; i < n; i++){ a[i] = []; for (var j = 0; j < n; j++) a[i][j] = i === j ? 1 : 0; } return a; }
  function matmul(A, B){
    var n = A.length, m = B[0].length, k = B.length, C = [];
    for (var i = 0; i < n; i++){ C[i] = []; for (var j = 0; j < m; j++){ var s = 0; for (var p = 0; p < k; p++) s += A[i][p]*B[p][j]; C[i][j] = s; } }
    return C;
  }

  /** 从初始分布 π0 出发，t 期后的状态分布 */
  Chain.prototype.evolve = function(pi0, t){
    var Pt = this.matrixPower(this.P, t);
    var dist = [];
    for (var j = 0; j < this.n; j++){
      var s = 0;
      for (var i = 0; i < this.n; i++) s += (pi0[i] || 0) * Pt[i][j];
      dist.push(s);
    }
    var total = sum(dist);
    return dist.map(function(d){ return total > 0 ? d / total : 0; });
  };

  /** 多期演化轨迹：返回 [π0, π1, ..., πt] */
  Chain.prototype.trajectory = function(pi0, steps){
    var traj = [pi0.slice()], cur = pi0.slice();
    for (var t = 1; t <= steps; t++){
      var next = [];
      for (var j = 0; j < this.n; j++){
        var s = 0;
        for (var i = 0; i < this.n; i++) s += cur[i] * this.P[i][j];
        next.push(s);
      }
      var tot = sum(next);
      cur = next.map(function(v){ return tot > 0 ? v / tot : 0; });
      traj.push(cur);
    }
    return traj;
  };

  /**
   * 吸收态分析：把转移矩阵重排为 [Q R; 0 I]，
   * 基本矩阵 N=(I-Q)^{-1}，吸收概率 B=N·R，平均步数 t=N·1。
   */
  Chain.prototype.absorption = function(){
    if (!this.absorbing.length) return null;
    var trans = [], abs = [];
    for (var i = 0; i < this.n; i++){ (this.absorbing.indexOf(i) >= 0 ? abs : trans).push(i); }
    var m = trans.length, k = abs.length;
    if (!m) return { alreadyAbsorbed: true };
    // Q: transient→transient
    var Q = [];
    for (var a = 0; a < m; a++){ Q[a] = []; for (var b = 0; b < m; b++) Q[a][b] = this.P[trans[a]][trans[b]]; }
    // R: transient→absorbing
    var R = [];
    for (var c = 0; c < m; c++){ R[c] = []; for (var d = 0; d < k; d++) R[c][d] = this.P[trans[c]][abs[d]]; }
    // N = (I - Q)^{-1}
    var IminusQ = [];
    for (var p = 0; p < m; p++){ IminusQ[p] = []; for (var q = 0; q < m; q++) IminusQ[p][q] = (p === q ? 1 : 0) - Q[p][q]; }
    var N;
    try { N = LA ? LA.inverse(IminusQ) : invert(IminusQ); }
    catch (e){ return { error: '基本矩阵不可逆：' + e.message }; }
    // B = N·R
    var B = LA ? LA.matmul(N, R) : matmul(N, R);
    // t = N·1
    var tSteps = N.map(function(row){ return sum(row); });
    return {
      transientStates: trans.map(function(i){ return this.states[i]; }, this),
      absorbingStates: abs.map(function(i){ return this.states[i]; }, this),
      absorptionProb: B,   // B[i][j] = 从 transient i 出发最终被 abs j 吸收的概率
      expectedSteps: tSteps,
      fundamental: N
    };
  };
  function invert(A){
    var n = A.length, M = A.map(function(r, i){
      var row = r.slice().concat(new Array(n).fill(0)); row[n + i] = 1; return row;
    });
    // 完整 Gauss-Jordan：每步都对整行（0..2n-1）归一与回代，
    // 这样即使发生主元行交换也不会残留未清理的列。
    for (var col = 0; col < n; col++){
      var piv = col;
      for (var r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      var tmp = M[piv]; M[piv] = M[col]; M[col] = tmp;
      var pv = M[col][col];
      if (Math.abs(pv) < 1e-12) throw new Error('奇异');
      for (var j = 0; j < 2*n; j++) M[col][j] /= pv;
      for (var i2 = 0; i2 < n; i2++){
        if (i2 === col) continue;
        var f = M[i2][col];
        if (Math.abs(f) < 1e-15) continue;
        for (var k = 0; k < 2*n; k++) M[i2][k] -= f * M[col][k];
      }
    }
    return M.map(function(r){ return r.slice(n); });
  }

  /** 稳态分布：解 πP=π 且 Σπ=1，用幂迭代（对遍历链收敛） */
  Chain.prototype.stationary = function(){
    var pi = new Array(this.n).fill(1 / this.n);
    for (var it = 0; it < 2000; it++){
      var next = [];
      for (var j = 0; j < this.n; j++){
        var s = 0;
        for (var i = 0; i < this.n; i++) s += pi[i] * this.P[i][j];
        next.push(s);
      }
      var diff = 0;
      for (var k = 0; k < this.n; k++) diff += Math.abs(next[k] - pi[k]);
      pi = next;
      if (diff < 1e-12) break;
    }
    return pi;
  };

  /** 从状态 i 出发首次到达状态 j 的期望步数（用首达时间线性方程组） */
  Chain.prototype.hittingTime = function(target){
    // 解 h_i = 1 + Σ_{k≠target} P[i][k]·h_k，h_target=0
    var unknown = [];
    for (var i = 0; i < this.n; i++) if (i !== target) unknown.push(i);
    var m = unknown.length;
    var A = [], b = [];
    for (var a = 0; a < m; a++){
      A[a] = [];
      for (var c = 0; c < m; c++) A[a][c] = (unknown[a] === unknown[c] ? 1 : 0) - this.P[unknown[a]][unknown[c]];
      b[a] = 1;
    }
    var h;
    try { h = LA ? LA.solve(A, b) : solveLinear(A, b); }
    catch (e){ return null; }
    var result = {};
    result[this.states[target]] = 0;
    unknown.forEach(function(s, idx){ result[this.states[s]] = h[idx]; }, this);
    return result;
  };
  function solveLinear(A, b){
    var n = A.length, M = A.map(function(r, i){ return r.slice().concat([b[i]]); });
    for (var c = 0; c < n; c++){
      var piv = c;
      for (var r = c+1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      var tmp = M[piv]; M[piv] = M[c]; M[c] = tmp;
      var pv = M[c][c];
      for (var j = c; j <= n; j++) M[c][j] /= pv;
      for (var i2 = 0; i2 < n; i2++){
        if (i2 === c) continue;
        var f = M[i2][c];
        for (var k = c; k <= n; k++) M[i2][k] -= f*M[c][k];
      }
    }
    return M.map(function(r){ return r[n]; });
  }

  /* ---------- 面向内核：定义决策局面状态空间 ---------- */

  this.DecisionChain = function(path, analysis, prob){
    // 五个局面状态：起手 / 推进顺利 / 遇阻调整 / 僵局 / 收束（吸收态）
    var states = ['起手', '推进顺利', '遇阻调整', '僵局', '收束'];
    var r = path.r || {}, ab = (analysis && analysis.factors) || {};
    var risk = ((r.fin||0)+(r.emo||0)+(r.tim||0)+(r.opp||0)+(r.rev||0)+(r.rel||0))/30; // 0..1
    var buff = (ab.buffer || 0) > 0 ? 0.9 : (ab.buffer || 0) < 0 ? 0.4 : 0.65;
    var info = (ab.infoWeight || 0) > 0.5 ? 1.15 : 1;
    // 转移概率：风险高→更容易遇阻/僵局；缓冲足→更容易推进
    var pStuck = clamp(0.06 + risk * 0.22, 0.05, 0.32);
    var pProgress = clamp((0.42 - risk * 0.12) * buff * info, 0.15, 0.6);
    var pAdjust = clamp(0.20 + risk * 0.06, 0.12, 0.35);
    var pClose = clamp(0.10 + (prob && prob.length ? 0 : 0), 0.05, 0.2);
    // 归一化每行
    function norm4(a){ var s = sum(a); return a.map(function(v){ return v / s; }); }
    var P = [
      norm4([0, pProgress, pAdjust, pStuck, pClose]),                    // 起手
      norm4([0, 0.55, 0.20, 0.10, 0.15]),                                // 推进顺利
      norm4([0, 0.30, 0.32, 0.24, 0.14]),                                // 遇阻调整
      norm4([0, 0.15, 0.30, 0.40, 0.15]),                                // 僵局
      [0, 0, 0, 0, 1]                                                     // 收束（吸收）
    ];
    return new Chain(states, P, [4]);
  };

  /* ---------- 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    function near(a, b, t){ return Math.abs(a - b) <= (t || 1e-4); }

    // 经典两状态链
    var P = [[0.9, 0.1], [0.2, 0.8]];
    var c = new Chain(['A', 'B'], P, []);
    chk('转移矩阵合法', c.valid, c.errors.join(';'));
    var d1 = c.evolve([1, 0], 1);
    chk('一步演化', near(d1[0], 0.9) && near(d1[1], 0.1), JSON.stringify(d1));
    var d2 = c.evolve([1, 0], 2);
    chk('两步演化', near(d2[0], 0.83) && near(d2[1], 0.17), JSON.stringify(d2));
    var traj = c.trajectory([1, 0], 5);
    chk('轨迹长度', traj.length === 6);
    var st = c.stationary();
    chk('稳态分布', near(st[0], 2/3, 0.01) && near(st[1], 1/3, 0.01), JSON.stringify(st));
    var hit = c.hittingTime(0);
    chk('首达时间 B→A=5', near(hit['B'], 5, 0.01), String(hit['B']));

    // 吸收链
    var P2 = [
      [0.5, 0.3, 0.2],
      [0.2, 0.5, 0.3],
      [0,   0,   1]
    ];
    var c2 = new Chain(['进行', '调整', '成功'], P2, [2]);
    chk('吸收链合法', c2.valid, c2.errors.join(';'));
    var ab = c2.absorption();
    // 从每个 transient 态出发，被所有吸收态吸收的概率之和应 = 1（必然最终被某吸收态吸收）
    chk('吸收概率行和=1', ab.absorptionProb.every(function(row){ return near(sum(row), 1, 0.01); }), JSON.stringify(ab.absorptionProb));
    chk('吸收概率∈[0,1]', ab.absorptionProb.every(function(row){ return row.every(function(p){ return p >= -1e-6 && p <= 1+1e-6; }); }));
    chk('期望步数为正', ab.expectedSteps.every(function(t){ return t > 0; }));

    // 决策链
    var dc = new this.DecisionChain({ id:'A', r:{fin:4,emo:4,tim:3,opp:2,rev:5,rel:3} }, { factors:{ buffer:-1, infoWeight:0.8 } }, []);
    chk('决策链合法', dc.valid, dc.errors.join(';'));
    var evol = dc.evolve([1,0,0,0,0], 5);
    chk('决策链五期演化', evol.length === 5 && near(sum(evol), 1, 0.01), JSON.stringify(evol.map(function(v){return v.toFixed(3)})));

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = MarkovEngine; }
