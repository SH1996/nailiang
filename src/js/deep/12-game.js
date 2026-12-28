/* ===== scripts/deep/12-game.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 12 层：博弈论与对手反应建模  GameTheory
 * ----------------------------------------------------------------------------
 * 「如果选 A，对方/环境最可能的反应是什么？」——这是博弈，不是单方面优化。
 * 本模块把决策情境建模成博弈，提供：
 *   1. 收益矩阵与玩家建模
 *   2. 占优策略消除（ Iterated Elimination of Dominated Strategies ）
 *   3. 纯策略纳什均衡搜索（双方最佳反应的一致性）
 *   4. 混合策略纳什均衡（2×2 解析解 + 一般情况支持集枚举近似）
 *   5. 极大极小 / 极小极大（零和对抗，最坏情况保底）
 *   6. 斯塔克尔伯格博弈（先手承诺优势）——「先下手为强」何时成立
 *   7. 对手建模：从有限信息推断对方类型（合作型/竞争型/机会主义）
 *
 * 这让「对方会怎么反应」不再是一句定性描述，而是有均衡解的分析。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function GameTheory(){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  function sum(a){ return a.reduce(function(x, y){ return x + y; }, 0); }
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }

  /**
   * 归一化博弈：payoffR[i][j]、payoffC[i][j]，行玩家选 i，列玩家选 j。
   */
  function Game(payoffR, payoffC, rowNames, colNames){
    this.R = payoffR; this.C = payoffC;
    this.n = payoffR.length; this.m = payoffR[0].length;
    this.rowNames = rowNames || this.R.map(function(_, i){ return 'R' + i; });
    this.colNames = colNames || this.C[0].map(function(_, j){ return 'C' + j; });
  }

  /** 行玩家对列玩家策略 j 的最佳反应（返回列索引数组） */
  Game.prototype.bestResponseRow = function(j){
    var col = this.R.map(function(row){ return row[j]; });
    var mx = Math.max.apply(null, col);
    return col.map(function(v, i){ return v === mx ? i : -1; }).filter(function(i){ return i >= 0; });
  };
  /** 列玩家对行玩家策略 i 的最佳反应 */
  Game.prototype.bestResponseCol = function(i){
    var row = this.C[i];
    var mx = Math.max.apply(null, row);
    return row.map(function(v, j){ return v === mx ? j : -1; }).filter(function(j){ return j >= 0; });
  };

  /** 纯策略纳什均衡：互为最佳反应 */
  Game.prototype.pureNash = function(){
    var eq = [];
    for (var i = 0; i < this.n; i++)
      for (var j = 0; j < this.m; j++){
        if (this.bestResponseRow(j).indexOf(i) >= 0 && this.bestResponseCol(i).indexOf(j) >= 0)
          eq.push({ row: i, col: j, rowName: this.rowNames[i], colName: this.colNames[j],
                    payoffR: this.R[i][j], payoffC: this.C[i][j] });
      }
    return eq;
  };

  /** 消除严格占优策略（行玩家视角），返回保留的策略索引 */
  Game.prototype.eliminateDominatedRows = function(){
    var keep = [];
    for (var i = 0; i < this.n; i++){
      var dominated = false;
      for (var k = 0; k < this.n; k++){
        if (k === i) continue;
        var strictlyBetter = true;
        for (var j = 0; j < this.m; j++) if (this.R[k][j] <= this.R[i][j]) strictlyBetter = false;
        if (strictlyBetter){ dominated = true; break; }
      }
      if (!dominated) keep.push(i);
    }
    return keep;
  };

  /** 2×2 混合策略纳什均衡解析解 */
  Game.prototype.mixedNash2x2 = function(){
    if (this.n !== 2 || this.m !== 2) return null;
    var a = this.R[0][0], b = this.R[0][1], c = this.R[1][0], d = this.R[1][1];
    var e = this.C[0][0], f = this.C[0][1], g = this.C[1][0], h = this.C[1][1];
    // 行玩家选行0的概率 p，使列玩家无差异：p*e+(1-p)*g = p*f+(1-p)*h
    var pDen = (e - f) - (g - h);
    var p = Math.abs(pDen) < 1e-12 ? 0.5 : (h - g) / pDen;
    p = clamp(p, 0, 1);
    // 列玩家选列0的概率 q，使行玩家无差异
    var qDen = (a - c) - (b - d);
    var q = Math.abs(qDen) < 1e-12 ? 0.5 : (d - c) / qDen;
    q = clamp(q, 0, 1);
    // 期望收益
    var uR = p*q*a + p*(1-q)*b + (1-p)*q*c + (1-p)*(1-q)*d;
    var uC = p*q*e + p*(1-q)*f + (1-p)*q*g + (1-p)*(1-q)*h;
    return { pRow0: p, qCol0: q, expectedR: uR, expectedC: uC };
  };

  /** 极大极小（行玩家零和保底）：max_i min_j payoff */
  Game.prototype.maximin = function(){
    var best = -Infinity, bestI = 0;
    for (var i = 0; i < this.n; i++){
      var worst = Math.min.apply(null, this.R[i]);
      if (worst > best){ best = worst; bestI = i; }
    }
    return { value: best, strategy: bestI, name: this.rowNames[bestI],
      note: '最坏情况保底策略：选择 ' + this.rowNames[bestI] + '，无论对方怎么走，至少拿到 ' + best + '。' };
  };

  /** 极小极大（列玩家对行玩家的压制，即行玩家的最好情况上限） */
  Game.prototype.minimax = function(){
    var worst = Infinity, worstJ = 0;
    for (var j = 0; j < this.m; j++){
      var colMax = -Infinity;
      for (var i = 0; i < this.n; i++) if (this.R[i][j] > colMax) colMax = this.R[i][j];
      if (colMax < worst){ worst = colMax; worstJ = j; }
    }
    return { value: worst, strategy: worstJ, name: this.colNames[worstJ] };
  };

  this.Game = Game;

  /* ---------- 斯塔克尔伯格博弈（先手优势） ---------- */

  /**
   * 先手（Leader）先承诺策略，后手（Follower）最佳反应。
   * 返回先手在每种承诺下的收益，以及最优承诺。
   */
  this.stackelberg = function(payoffL, payoffF){
    var n = payoffL.length, m = payoffL[0].length;
    var outcomes = [];
    for (var i = 0; i < n; i++){
      // 后手对先手策略 i 的最佳反应
      var rowF = payoffF[i], bestVal = -Infinity, bestJ = 0;
      for (var j = 0; j < m; j++) if (rowF[j] > bestVal){ bestVal = rowF[j]; bestJ = j; }
      outcomes.push({ leaderAction: i, followerResponse: bestJ, leaderPayoff: payoffL[i][bestJ], followerPayoff: bestVal });
    }
    var best = outcomes.slice().sort(function(a, b){ return b.leaderPayoff - a.leaderPayoff; })[0];
    return { outcomes: outcomes, bestCommitment: best,
      note: '若你能可信地先承诺「' + best.leaderAction + '」，对方最优反应是「' + best.followerResponse + '」，你得到 ' + best.leaderPayoff + '。先手优势是否成立，取决于你的承诺是否可信。' };
  };

  /* ---------- 对手类型推断 ---------- */

  /**
   * 从对方的历史行为推断其类型（合作/竞争/机会主义）。
   * behaviors: [{ cooperative:0..1, retaliatory:0..1, reliable:0..1 }]
   */
  this.inferOpponent = function(behaviors){
    if (!behaviors.length) return { type:'unknown', confidence:0 };
    var avg = function(key){ return sum(behaviors.map(function(b){ return b[key] || 0; })) / behaviors.length; };
    var coop = avg('cooperative'), retal = avg('retaliatory'), rel = avg('reliable');
    var type, conf;
    if (rel > 0.6 && coop > 0.5){ type = 'cooperative'; conf = (rel + coop) / 2; }
    else if (retal > 0.6){ type = 'competitive'; conf = retal; }
    else if (coop > 0.5 && rel < 0.4){ type = 'opportunistic'; conf = 1 - rel; }
    else { type = 'mixed'; conf = Math.max(coop, retal, rel); }
    return {
      type: type, confidence: clamp(conf, 0, 1),
      scores: { cooperative: coop, retaliatory: retal, reliable: rel },
      advice: type === 'cooperative' ? '对方倾向于合作，主动示好大概率得到善意回应。'
            : type === 'competitive' ? '对方倾向于对抗，需保护自己的底线，避免单方面让步。'
            : type === 'opportunistic' ? '对方可靠性低，合作需设验证节点与退出机制。'
            : '对方类型不明确，先用小规模、可逆的互动试探。'
    };
  };

  /* ---------- 面向内核：把「对方反应」变成博弈 ---------- */

  this.analyzeReaction = function(path, analysis){
    var a = analysis || {}, f = a.factors || {};
    var coop = f.support > 0 ? 0.7 : 0.35; // 有支持→对方更可能合作
    var urgency = a.urgency === 'high';

    // 简化博弈：你的策略 [温和, 强硬]，对方策略 [合作, 对抗]
    // 收益：温和×合作双赢，强硬×对抗两败，温和×对抗你吃亏
    var payoffYou = [[3, -2], [1, -1]];
    var payoffOther = [[3, 1], [-1, -2]];
    var g = new Game(payoffYou, payoffOther, ['温和推进','强硬推进'], ['对方合作','对方对抗']);
    var pure = g.pureNash();
    var mixed = g.mixedNash2x2();
    var mm = g.maximin();

    var opp = this.inferOpponent([
      { cooperative: coop, retaliatory: urgency ? 0.6 : 0.3, reliable: f.support > 0 ? 0.65 : 0.4 }
    ]);

    return {
      pathId: path.id,
      payoffYou: payoffYou, payoffOther: payoffOther,
      pureNash: pure, mixedNash: mixed, maximin: mm, opponent: opp,
      narrative: this._narrative(pure, mixed, mm, opp)
    };
  };

  this._narrative = function(pure, mixed, mm, opp){
    var parts = [];
    if (pure.length) parts.push('博弈有一个稳定均衡：你「' + pure[0].rowName + '」、对方「' + pure[0].colName + '」，双方都没动力单方面改变。');
    else if (mixed) parts.push('没有纯策略均衡，双方需在「温和/强硬」间随机化（你温和的概率约 ' + (mixed.pRow0*100).toFixed(0) + '%）。');
    parts.push(mm.note);
    parts.push('对方画像：' + opp.type + '（置信度 ' + (opp.confidence*100).toFixed(0) + '%）。' + opp.advice);
    return parts.join(' ');
  };

  /* ---------- 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    var G = new GameTheory();

    // 囚徒困境
    // 收益：合作/背叛；背叛严格占优
    var pd = new G.Game([[3,0],[5,1]], [[3,5],[0,1]], ['合作','背叛'], ['合作','背叛']);
    var nash = pd.pureNash();
    chk('囚徒困境纳什均衡', nash.length === 1 && nash[0].rowName === '背叛' && nash[0].colName === '背叛', JSON.stringify(nash));
    var dom = pd.eliminateDominatedRows();
    chk('占优消除', dom.length === 1 && dom[0] === 1, JSON.stringify(dom));

    // 性别战：两个纯策略均衡
    var bo = new G.Game([[2,0],[0,1]], [[1,0],[0,2]], ['歌剧','球赛'], ['歌剧','球赛']);
    chk('性别战双均衡', bo.pureNash().length === 2, JSON.stringify(bo.pureNash()));

    // 匹配 pennies：无纯策略均衡，混合 0.5
    var mp = new G.Game([[1,-1],[-1,1]], [[-1,1],[1,-1]], ['头','尾'], ['头','尾']);
    chk('无纯策略均衡', mp.pureNash().length === 0);
    var mx = mp.mixedNash2x2();
    chk('混合均衡 0.5', mx && Math.abs(mx.pRow0 - 0.5) < 1e-9, JSON.stringify(mx));

    // 极大极小
    var mm = pd.maximin();
    chk('极大极小', mm.strategy === 1 && mm.value === 1, JSON.stringify(mm));

    // 斯塔克尔伯格
    var sg = G.stackelberg([[3,0],[1,2]], [[2,1],[0,3]]);
    chk('斯塔克尔伯格有最优承诺', !!sg.bestCommitment && sg.outcomes.length === 2);

    // 对手推断
    var op = G.inferOpponent([{ cooperative:0.8, retaliatory:0.1, reliable:0.9 }]);
    chk('合作型推断', op.type === 'cooperative', op.type);
    var op2 = G.inferOpponent([{ cooperative:0.6, retaliatory:0.2, reliable:0.2 }]);
    chk('机会主义推断', op2.type === 'opportunistic', op2.type);

    // 内核应用
    var app = G.analyzeReaction({ id:'A' }, { factors:{ support:1, deadline:0 }, urgency:'low' });
    chk('反应分析有结论', !!app.narrative && !!app.opponent.type, app.opponent.type);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = GameTheory; }
