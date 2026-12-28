/* ===== scripts/deep/16-rl.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 16 层：强化学习与探索-利用  ReinforcementLearning
 * ----------------------------------------------------------------------------
 * 「要不要先小规模试水，还是直接押注最优选项？」——这是强化学习里最经典的
 * 探索-利用困境（exploration vs exploitation）：
 *   1. 多臂老虎机（Multi-Armed Bandit）
 *      - ε-greedy：以 ε 概率探索，否则选当前最优
 *      - UCB1：置信上界，乐观地对待不确定性高的选项
 *      - Thompson 采样：从后验抽样，贝叶斯式探索
 *   2. Q-learning：状态-动作价值学习（含探索）
 *   3. 探索价值量化：试水的期望信息收益
 *   4. 后悔值（Regret）：没选最优选项累计损失多少
 *
 * 用在决策上：每条路径是一台"老虎机"，试水就是探索，直接押注就是利用。
 * UCB/Thompson 告诉我们：**不确定性高的路径值得先试，即使它当前均值不是最高**。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function ReinforcementLearning(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }

  /* ---------- 1. 多臂老虎机共用一个环境 ---------- */
  function Bandit(means, rand){
    this.means = means.slice();
    this.rand = rand || (X ? X.mulberry32(42) : Math.random);
    this.k = means.length;
    this.counts = new Array(this.k).fill(0);
    this.values = new Array(this.k).fill(0);
    this.totalRegret = 0;
  }
  Bandit.prototype.pull = function(arm){
    // 收益 = 均值 + 噪声（确定性 RNG）
    var reward = this.means[arm] + (this.rand() - 0.5);
    this.counts[arm]++;
    // 增量更新均值：Q += (r - Q)/n
    this.values[arm] += (reward - this.values[arm]) / this.counts[arm];
    var best = Math.max.apply(null, this.means);
    this.totalRegret += best - reward;
    return reward;
  };

  /** ε-greedy 策略运行 */
  function runEpsilon(bandit, steps, eps){
    for (var t = 0; t < steps; t++){
      var arm;
      if (bandit.rand() < eps) arm = Math.floor(bandit.rand() * bandit.k);
      else arm = bandit.values.indexOf(Math.max.apply(null, bandit.values));
      bandit.pull(arm);
    }
    return bandit;
  }

  /** UCB1：选择 argmax[Q_i + c·sqrt(ln t / n_i)] */
  function runUCB(bandit, steps, c){
    c = c || 1.4;
    // 先每臂试一次
    for (var i = 0; i < bandit.k; i++) bandit.pull(i);
    for (var t = bandit.k; t < steps; t++){
      var total = t + 1, bestArm = 0, bestScore = -Infinity;
      for (var a = 0; a < bandit.k; a++){
        var bonus = c * Math.sqrt(Math.log(total) / bandit.counts[a]);
        var score = bandit.values[a] + bonus;
        if (score > bestScore){ bestScore = score; bestArm = a; }
      }
      bandit.pull(bestArm);
    }
    return bandit;
  }

  /** Thompson 采样：每臂从 Beta(1+成功, 1+失败) 抽样，选最大 */
  function runThompson(bandit, steps){
    var sampler = new X.Sampler(bandit.rand);
    for (var t = 0; t < steps; t++){
      var bestArm = 0, bestSample = -Infinity;
      for (var a = 0; a < bandit.k; a++){
        var successes = Math.max(0, bandit.values[a] * bandit.counts[a]);
        var alpha = 1 + successes, beta = 1 + bandit.counts[a] - successes;
        var s = sampler.beta(alpha, beta);
        if (s > bestSample){ bestSample = s; bestArm = a; }
      }
      bandit.pull(bestArm);
    }
    return bandit;
  }

  this.Bandit = Bandit;
  this.runEpsilon = runEpsilon;
  this.runUCB = runUCB;
  this.runThompson = runThompson;

  /* ---------- 2. Q-learning ---------- */

  /**
   * 表格型 Q-learning：在状态-动作空间里学习最优策略。
   * transitions[s][a] = [{ next, reward, prob }]
   */
  this.qLearning = function(opts){
    var nS = opts.numStates, nA = opts.numActions;
    var transitions = opts.transitions;
    var alpha = opts.alpha || 0.1, gamma = opts.gamma || 0.9;
    var eps = opts.epsilon || 0.2, episodes = opts.episodes || 500;
    var rand = opts.rand || (X ? X.mulberry32(123) : Math.random);
    var Q = [];
    for (var s = 0; s < nS; s++) Q.push(new Array(nA).fill(0));
    for (var ep = 0; ep < episodes; ep++){
      var state = 0;
      for (var step = 0; step < 50; step++){
        // ε-greedy 选动作
        var action;
        if (rand() < eps) action = Math.floor(rand() * nA);
        else action = Q[state].indexOf(Math.max.apply(null, Q[state]));
        var opts2 = transitions[state] && transitions[state][action];
        if (!opts2 || !opts2.length) break;
        // 按概率采样转移
        var r = rand(), acc = 0, chosen = opts2[opts2.length-1];
        for (var o = 0; o < opts2.length; o++){ acc += opts2[o].prob; if (r <= acc){ chosen = opts2[o]; break; } }
        var next = chosen.next, reward = chosen.reward;
        var bestNext = Math.max.apply(null, Q[next]);
        Q[state][action] += alpha * (reward + gamma * bestNext - Q[state][action]);
        state = next;
      }
    }
    // 提取策略
    var policy = Q.map(function(row){ return row.indexOf(Math.max.apply(null, row)); });
    return { Q: Q, policy: policy, episodes: episodes };
  };

  /* ---------- 3. 探索价值：试水值不值 ---------- */

  /**
   * 量化「试水」的期望价值：试水获得信息 → 更好的后续选择。
   * currentBest：当前已知最优选项的收益估计
   * uncertainArms：不确定选项的 [收益估计, 不确定性(标准差)]
   * trialCost：试水成本
   */
  this.explorationValue = function(currentBest, uncertainArms, trialCost){
    var gains = uncertainArms.map(function(arm){
      // 试水后，这个选项有概率被证实更优（正态近似）
      var value = arm[0], sd = arm[1];
      // P(真实值 > currentBest) 用正态 CDF
      var z = sd > 0 ? (value - currentBest) / sd : (value > currentBest ? 3 : -3);
      var pBetter = X ? X.Dist.normalCdf(z) : 0.5;
      // 期望上行 = pBetter × 平均超额收益
      var upside = pBetter * Math.max(0, value + sd*0.4 - currentBest);
      return { value: value, sd: sd, pBetter: pBetter, expectedUpside: upside };
    });
    var totalUpside = gains.reduce(function(s, g){ return s + g.expectedUpside; }, 0);
    return {
      perArm: gains,
      totalUpside: totalUpside,
      netValue: totalUpside - trialCost,
      worthExploring: totalUpside > trialCost,
      note: totalUpside > trialCost
        ? '试水的期望信息价值 ' + totalUpside.toFixed(2) + ' 高于成本 ' + trialCost + '，值得先小规模验证。'
        : '试水收益 ' + totalUpside.toFixed(2) + ' 低于成本 ' + trialCost + '，直接选当前最优更划算。'
    };
  };

  /* ---------- 4. 面向内核：探索 vs 利用建议 ---------- */

  this.analyzeExploreVsExploit = function(paths, analysis){
    var f = (analysis && analysis.factors) || {};
    // 用每条路径的后验概率×收益作为"收益估计"，不确定性来自可信区间宽度
    var arms = paths.map(function(p, i){
      var post = (analysis.__posteriors || [])[i] || (100/paths.length);
      var r = p.r || {};
      var value = post / 100 * 5 - ((r.fin||0)+(r.rev||0))/20; // 收益估计
      var uncertainty = 0.5 + (f.infoWeight || 0) * 0.5 + (r.rev||0) * 0.1;
      return { id: p.id, value: value, uncertainty: uncertainty };
    });
    var bestArm = arms.slice().sort(function(a, b){ return b.value - a.value; })[0];
    // UCB 重新排序（考虑不确定性）
    var total = paths.length * 2;
    var ucbRanked = arms.map(function(a){
      return { id: a.id, score: a.value + 1.4 * a.uncertainty * Math.sqrt(Math.log(total)/2) };
    }).sort(function(a, b){ return b.score - a.score; });

    var trialCost = (f.buffer || 0) < 0 ? 1.2 : 0.5;
    var ev = this.explorationValue(bestArm.value, arms.filter(function(a){ return a.id !== bestArm.id; }).map(function(a){ return [a.value, a.uncertainty]; }), trialCost);

    return {
      arms: arms,
      greedyChoice: bestArm.id,
      ucbChoice: ucbRanked[0].id,
      exploration: ev,
      recommendation: ev.worthExploring ? 'explore' : 'exploit',
      narrative: this._narrative(bestArm, ucbRanked[0], ev)
    };
  };

  this._narrative = function(greedy, ucb, ev){
    var parts = [];
    parts.push('若只看当前收益估计，最优是路径 ' + greedy.id + '。');
    if (ucb.id !== greedy.id) parts.push('但把「不确定性」也算进来后，UCB 策略更倾向先试路径 ' + ucb.id + '——它的上行空间被低估了。');
    parts.push(ev.note);
    return parts.join(' ');
  };

  /* ---------- 5. 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var RL = new ReinforcementLearning();

    var means = [0.2, 0.5, 0.8];
    var mk = function(){ return new RL.Bandit(means, X ? X.mulberry32(99) : Math.random); };

    // ε-greedy 应收敛到最优臂
    var eg = RL.runEpsilon(mk(), 2000, 0.1);
    var egBestCount = eg.counts[2];
    chk('ε-greedy 学到最优臂', egBestCount > eg.counts[0] && egBestCount > eg.counts[1], JSON.stringify(eg.counts));

    // UCB 应更集中到最优臂
    var ucb = RL.runUCB(mk(), 2000, 1.4);
    chk('UCB 偏好最优臂', ucb.counts[2] > ucb.counts[0], JSON.stringify(ucb.counts));

    // Thompson
    var th = RL.runThompson(mk(), 2000);
    chk('Thompson 有结果', sum(th.counts) === 2000, JSON.stringify(th.counts));

    // 后悔值为正
    chk('后悔值≥0', eg.totalRegret >= 0 && isFinite(eg.totalRegret));

    // Q-learning：简单两状态
    var trans = [
      [ [{next:1, reward:0, prob:1}], [{next:1, reward:5, prob:1}] ],
      [ [{next:1, reward:1, prob:1}], [{next:1, reward:1, prob:1}] ]
    ];
    var ql = RL.qLearning({ numStates:2, numActions:2, transitions:trans, episodes:300, epsilon:0.2, rand: X ? X.mulberry32(5) : Math.random });
    chk('Q-learning 学到最优动作', ql.policy[0] === 1, JSON.stringify(ql.policy));

    // 探索价值
    var ex = RL.explorationValue(3, [[2, 2], [4, 2]], 0.5);
    chk('探索价值有结果', isFinite(ex.netValue) && typeof ex.worthExploring === 'boolean', ex.netValue.toFixed(3));
    // 高不确定性且上行大的选项应值得探索
    var ex2 = RL.explorationValue(1, [[3, 3]], 0.1);
    chk('高不确定性值得探索', ex2.worthExploring, ex2.netValue.toFixed(3));

    // 内核应用
    var app = RL.analyzeExploreVsExploit([
      {id:'A', r:{fin:2,rev:2}}, {id:'B', r:{fin:4,rev:5}}
    ], { factors:{ infoWeight:1, buffer:-1 }, __posteriors:[40,60] });
    chk('探索利用有建议', !!app.recommendation && !!app.narrative, app.recommendation);
    chk('UCB选择存在', !!app.ucbChoice, app.ucbChoice);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = ReinforcementLearning; }
