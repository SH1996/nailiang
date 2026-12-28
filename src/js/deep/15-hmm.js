/* ===== scripts/deep/15-hmm.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 15 层：隐马尔可夫模型  HiddenMarkovModel
 * ----------------------------------------------------------------------------
 * 现实里我们看不到「真实局面」，只能看到信号（对方的回应、现金流水、情绪起伏）。
 * HMM 正是为这种「隐藏状态 + 可观测信号」设计的：
 *   1. Viterbi 算法：给定观测序列，推断最可能的隐藏状态序列（局面到底怎样）
 *   2. 前向-后向算法：计算观测概率与状态后验（每一时刻处于各状态的概率）
 *   3. Baum-Welch（EM）：从观测数据学习转移/发射概率
 *   4. 滤波与预测：在线更新对当前局面的判断
 *
 * 用在决策上：把「推进顺利/遇阻/僵局」当隐藏状态，把「对方回复快/慢」「情绪
 * 起伏」当观测信号，用 HMM 从零散信号里还原真实局面。
 * 依赖：MathX（log-sum-exp 防下溢）。
 * ========================================================================== */
'use strict';

function HiddenMarkovModel(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }
  function logSumExp(xs){ return X ? X.logSumExp(xs) : (function(){ var m=Math.max.apply(null,xs); return m+Math.log(sum(xs.map(function(x){return Math.exp(x-m);}))); })(); }

  /**
   * HMM 参数：
   *   A[i][j] = P(隐藏 j | 隐藏 i)
   *   B[i][k] = P(观测 k | 隐藏 i)
   *   pi[i]   = 初始状态概率
   */
  function HMM(A, B, pi){
    this.A = A; this.B = B; this.pi = pi;
    this.N = A.length; this.M = B[0].length;
  }

  /** Viterbi：返回最可能的隐藏状态序列（走 log 域防下溢） */
  HMM.prototype.viterbi = function(obs){
    var T = obs.length, N = this.N;
    var delta = [], psi = [];
    var init = new Array(N);
    for (var i = 0; i < N; i++) init[i] = Math.log(this.pi[i] || 1e-300) + Math.log(this.B[i][obs[0]] || 1e-300);
    delta.push(init); psi.push(new Array(N).fill(0));
    for (var t = 1; t < T; t++){
      var d = new Array(N), ps = new Array(N);
      for (var j = 0; j < N; j++){
        var best = -Infinity, arg = 0;
        for (var i2 = 0; i2 < N; i2++){
          var v = delta[t-1][i2] + Math.log(this.A[i2][j] || 1e-300);
          if (v > best){ best = v; arg = i2; }
        }
        d[j] = best + Math.log(this.B[j][obs[t]] || 1e-300);
        ps[j] = arg;
      }
      delta.push(d); psi.push(ps);
    }
    // 回溯
    var path = new Array(T), last = 0;
    for (var k = 1; k < N; k++) if (delta[T-1][k] > delta[T-1][last]) last = k;
    path[T-1] = last;
    for (var tt = T-1; tt > 0; tt--) path[tt-1] = psi[tt][path[tt]];
    var logP = Math.max.apply(null, delta[T-1]);
    return { path: path, logProbability: logP, probability: Math.exp(logP) };
  };

  /** 前向算法：alpha[t][i] = P(o_0..o_t, q_t=i) */
  HMM.prototype.forward = function(obs){
    var T = obs.length, N = this.N, alpha = [];
    var a0 = new Array(N);
    for (var i = 0; i < N; i++) a0[i] = Math.log(this.pi[i]||1e-300) + Math.log(this.B[i][obs[0]]||1e-300);
    alpha.push(a0);
    for (var t = 1; t < T; t++){
      var at = new Array(N);
      for (var j = 0; j < N; j++){
        var terms = [];
        for (var i2 = 0; i2 < N; i2++) terms.push(alpha[t-1][i2] + Math.log(this.A[i2][j]||1e-300));
        at[j] = logSumExp(terms) + Math.log(this.B[j][obs[t]]||1e-300);
      }
      alpha.push(at);
    }
    return alpha;
  };

  /** 后向算法：beta[t][i] = P(o_{t+1}..o_{T-1} | q_t=i) */
  HMM.prototype.backward = function(obs){
    var T = obs.length, N = this.N, beta = [];
    for (var t = 0; t < T; t++) beta.push(new Array(N).fill(0));
    for (var i = 0; i < N; i++) beta[T-1][i] = 0; // log(1)
    for (var t2 = T-2; t2 >= 0; t2--){
      for (var i2 = 0; i2 < N; i2++){
        var terms = [];
        for (var j = 0; j < N; j++) terms.push(Math.log(this.A[i2][j]||1e-300) + Math.log(this.B[j][obs[t2+1]]||1e-300) + beta[t2+1][j]);
        beta[t2][i2] = logSumExp(terms);
      }
    }
    return beta;
  };

  /** 状态后验：gamma[t][i] = P(q_t=i | 全部观测) */
  HMM.prototype.posterior = function(obs){
    var alpha = this.forward(obs), beta = this.backward(obs);
    var T = obs.length, N = this.N, gamma = [];
    var logP = logSumExp(alpha[T-1]);
    for (var t = 0; t < T; t++){
      var row = new Array(N);
      for (var i = 0; i < N; i++) row[i] = Math.exp(alpha[t][i] + beta[t][i] - logP);
      // 归一化
      var s = sum(row);
      gamma.push(row.map(function(v){ return v / s; }));
    }
    return { gamma: gamma, logProbability: logP };
  };

  /** 在线滤波：每来一个新观测，更新当前状态分布（贝叶斯递推） */
  HMM.prototype.filter = function(belief, obs){
    // 预测
    var pred = new Array(this.N).fill(0);
    for (var j = 0; j < this.N; j++)
      for (var i = 0; i < this.N; i++) pred[j] += belief[i] * this.A[i][j];
    // 更新
    var post = new Array(this.N);
    for (var k = 0; k < this.N; k++) post[k] = pred[k] * this.B[k][obs];
    var s = sum(post) || 1;
    return post.map(function(v){ return v / s; });
  };

  this.HMM = HMM;

  /**
   * Baum-Welch：从观测序列学习 HMM 参数（无监督 EM）。
   * 返回学习后的 A/B/pi 与收敛信息。
   */
  this.baumWelch = function(obsSeq, N, M, iterations){
    iterations = iterations || 100;
    var rand = X ? X.mulberry32(X.hashSeed('bw' + obsSeq.join(''))) : Math.random;
    // 随机初始化
    var A = [], B = [], pi = new Array(N).fill(1/N);
    for (var i = 0; i < N; i++){
      var ra = new Array(N).fill(0.1); ra[i] += 1; var sa = sum(ra); A.push(ra.map(function(v){ return v/sa; }));
      var rb = new Array(M).fill(0.1); rb[i % M] += 1; var sb = sum(rb); B.push(rb.map(function(v){ return v/sb; }));
    }
    var model = new HMM(A, B, pi);
    var prevLL = -Infinity;
    for (var it = 0; it < iterations; it++){
      var Anew = [], Bnew = [], pinew = new Array(N).fill(0), totalLL = 0;
      for (var i2 = 0; i2 < N; i2++){ Anew.push(new Array(N).fill(0)); Bnew.push(new Array(M).fill(0)); }
      obsSeq.forEach(function(obs){
        var alpha = model.forward(obs), beta = model.backward(obs);
        var T = obs.length;
        var logP = logSumExp(alpha[T-1]); totalLL += logP;
        // gamma
        var gamma = [];
        for (var t = 0; t < T; t++){
          var row = [];
          for (var i3 = 0; i3 < N; i3++) row.push(Math.exp(alpha[t][i3] + beta[t][i3] - logP));
          var gs = sum(row); gamma.push(row.map(function(v){ return v/gs; }));
          for (var k = 0; k < N; k++) pinew[k] += gamma[0][k] / obsSeq.length;
        }
        // xi（转移后验）
        for (var t2 = 0; t2 < T-1; t2++){
          var denom = 0;
          var xi = [];
          for (var a = 0; a < N; a++){
            xi[a] = [];
            for (var b = 0; b < N; b++){
              var v = Math.exp(alpha[t2][a] + Math.log(model.A[a][b]) + Math.log(model.B[b][obs[t2+1]]) + beta[t2+1][b] - logP);
              xi[a][b] = v; denom += v;
            }
          }
          for (var a2 = 0; a2 < N; a2++) for (var b2 = 0; b2 < N; b2++){
            Anew[a2][b2] += denom > 0 ? xi[a2][b2]/denom : 0;
          }
        }
        // B 更新
        for (var t3 = 0; t3 < T; t3++)
          for (var k2 = 0; k2 < N; k2++) Bnew[k2][obs[t3]] += gamma[t3][k2];
      });
      // 归一化 + 平滑
      for (var i4 = 0; i4 < N; i4++){
        var sa2 = sum(Anew[i4]) || 1; Anew[i4] = Anew[i4].map(function(v){ return (v+0.01)/(sa2+0.01*N); });
        var sb2 = sum(Bnew[i4]) || 1; Bnew[i4] = Bnew[i4].map(function(v){ return (v+0.01)/(sb2+0.01*M); });
      }
      var spi = sum(pinew) || 1; pinew = pinew.map(function(v){ return (v+0.01)/(spi+0.01*N); });
      model = new HMM(Anew, Bnew, pinew);
      if (Math.abs(totalLL - prevLL) < 1e-6) break;
      prevLL = totalLL;
    }
    return { A: model.A, B: model.B, pi: model.pi, logLikelihood: prevLL, iterations: it };
  };

  /* ---------- 面向内核：从信号还原局面 ---------- */

  this.inferSituation = function(signals, analysis){
    // 隐藏状态：[推进顺利, 遇阻, 僵局]，观测：[正面信号, 中性, 负面信号]
    var A = [[0.7, 0.2, 0.1], [0.25, 0.5, 0.25], [0.1, 0.3, 0.6]];
    var B = [[0.6, 0.3, 0.1], [0.2, 0.5, 0.3], [0.05, 0.25, 0.7]];
    var pi = [0.5, 0.3, 0.2];
    var model = new HMM(A, B, pi);
    var obs = signals.map(function(s){ return s > 0 ? 0 : s < 0 ? 2 : 1; });
    var vit = model.viterbi(obs);
    var post = model.posterior(obs);
    var labels = ['推进顺利','遇阻','僵局'];
    var lastBelief = post.gamma[post.gamma.length-1];
    var stateIdx = lastBelief.indexOf(Math.max.apply(null, lastBelief));
    return {
      observedSignals: obs,
      inferredPath: vit.path.map(function(i){ return labels[i]; }),
      currentState: labels[stateIdx],
      stateProbabilities: { '推进顺利':lastBelief[0], '遇阻':lastBelief[1], '僵局':lastBelief[2] },
      narrative: '根据你提供的 ' + obs.length + ' 个信号，HMM 推断当前最可能处于「' + labels[stateIdx] +
        '」（概率 ' + (lastBelief[stateIdx]*100).toFixed(0) + '%）。' +
        (labels[stateIdx] === '僵局' ? ' 僵局概率偏高，建议考虑退出线而非继续投入。' : ' 局面尚有调整空间。')
    };
  };

  /* ---------- 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var hmm = new HiddenMarkovModel();

    // 经典 HMM：天气(晴/雨) → 观测(湿/干)
    var A = [[0.7, 0.3], [0.4, 0.6]];
    var B = [[0.1, 0.9], [0.8, 0.2]]; // 晴→干多，雨→湿多
    var pi = [0.6, 0.4];
    var model = new hmm.HMM(A, B, pi);

    // Viterbi：观测 [湿, 湿] 应推断为雨雨
    var vit = model.viterbi([0, 0]);
    chk('Viterbi 路径', JSON.stringify(vit.path) === '[1,1]', JSON.stringify(vit.path));
    chk('Viterbi 概率有效', vit.probability > 0 && vit.probability <= 1, String(vit.probability));

    // 前向概率归一
    var alpha = model.forward([0, 1]);
    var lastAlphaSum = Math.exp(alpha[1][0]) + Math.exp(alpha[1][1]);
    chk('前向概率', lastAlphaSum > 0 && lastAlphaSum <= 1.01, String(lastAlphaSum));

    // 后验归一行和=1
    var post = model.posterior([0, 1, 0]);
    chk('后验行和=1', post.gamma.every(function(row){ return Math.abs(row[0]+row[1]-1) < 1e-6; }));

    // 滤波
    var bel = model.filter([0.6, 0.4], 0); // 观测湿
    chk('滤波后验', bel[1] > 0.4, JSON.stringify(bel.map(function(v){return v.toFixed(3)}))); // 雨概率上升

    // Baum-Welch：学习后似然提升
    var bw = hmm.baumWelch([[0,1,0],[0,0,1],[1,0,0]], 2, 2, 50);
    chk('Baum-Welch 有结果', bw.A.length === 2 && bw.B.length === 2 && isFinite(bw.logLikelihood), 'LL='+bw.logLikelihood.toFixed(3));
    chk('BW 概率归一', Math.abs(bw.A[0][0]+bw.A[0][1]-1) < 1e-6);

    // 局面推断
    var inf = hmm.inferSituation([1, 1, -1, -1, -1], {});
    chk('局面推断', !!inf.currentState && inf.inferredPath.length === 5, inf.currentState);
    chk('局面概率和=1', Math.abs(inf.stateProbabilities['推进顺利']+inf.stateProbabilities['遇阻']+inf.stateProbabilities['僵局']-1) < 1e-6);
    chk('局面叙事', !!inf.narrative);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = HiddenMarkovModel; }
