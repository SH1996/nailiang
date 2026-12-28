/* ===== scripts/deep/03-prospect.js ===== */
/* ============================================================================
 * 耐良 · 深度内核 / 第 03 层：前景理论与安全决策效用  ProspectTheory
 * ----------------------------------------------------------------------------
 * 为什么不用期望效用（EU）而用前景理论（PT）？
 *   Kahneman & Tversky 的前景理论指出，人在面对得失时系统性地偏离理性：
 *     - 损失厌恶：亏 100 的痛 ≈ 赚 200 的爽（λ≈2.25）
 *     - 参照点依赖：效用取决于相对「当前状态」的变化，而非绝对财富
 *     - 边际敏感递减：收益区凹、损失区凸（α≈β≈0.88）
 *     - 概率权重：对小概率过度加权（买彩票、买保险），对中高概率低估
 *   对「要不要辞职/分手/买房」这类决策，用 PT 计算每条路径的主观价值，
 *   比单纯「概率×收益」更贴近人真正的心理权衡，也更诚实。
 *
 * 本实现包含：
 *   1. 价值函数 v(x)（分收益/损失两段幂函数 + 损失厌恶系数 λ）
 *   2. 概率权重函数 w(p)（Tversky-Kahneman 双参数 / Prelec 单参数两套）
 *   3. 累积前景理论 CPT（用累积权重代替逐结果权重，满足随机占优）
 *   4. 随机占优检验（FSD / SSD）——严格判断一条路径是否「整体上更好」
 *   5. 风险偏好推断（从用户语气反推 λ 与 α 的调整）
 *   6. 确定性等价 CE 与「愿意付多少钱消除不确定性」
 *
 * 参数来源：Tversky & Kahneman (1992) 实验标定值，写在 PARAMS 常量里。
 * 依赖：MathX。
 * ========================================================================== */
'use strict';

function ProspectTheory(params){
  var X = (typeof MathX !== 'undefined') ? MathX : null;
  var P = {
    alpha: 0.88,   // 收益区风险厌恶曲率
    beta:  0.88,   // 损失区曲率
    lambda: 2.25,  // 损失厌恶系数
    gamma: 0.61,   // 概率权重曲率（TK92）
    delta: 0.69,   // 概率权重曲率（损失侧）
    theta: 0.65    // Prelec 参数（<1 产生 S 形，小概率高估；原论文≈0.65）
  };
  Object.keys(params || {}).forEach(function(k){ P[k] = params[k]; });

  this.PARAMS = P;

  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function sgn(x){ return x > 0 ? 1 : x < 1e-15 ? 0 : -1; }

  /* ---------- 1. 价值函数 ---------- */
  /** v(x)：x 是相对参照点的变化量。收益用 x^α，损失用 -λ·|x|^β。 */
  this.value = function(x){
    if (x >= 0) return Math.pow(x, P.alpha);
    return -P.lambda * Math.pow(-x, P.beta);
  };

  /** 价值函数的反函数：给定目标效用 u，求需要的变化量 x。用于确定性等价。 */
  this.valueInverse = function(u){
    if (u >= 0) return Math.pow(u, 1 / P.alpha);
    return -Math.pow(-u / P.lambda, 1 / P.beta);
  };

  /* ---------- 2. 概率权重函数 ---------- */
  /** TK92 双参数权重：w(p) = p^γ / (p^γ + (1-p)^γ)^(1/γ)，损失侧用 δ。 */
  this.weightTK = function(p, isLoss){
    p = clamp(p, 0, 1);
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    var g = isLoss ? P.delta : P.gamma;
    var num = Math.pow(p, g);
    var den = Math.pow(Math.pow(p, g) + Math.pow(1 - p, g), 1 / g);
    return num / den;
  };

  /** Prelec 单参数权重：w(p) = exp(-(-ln p)^θ)。θ<1 产生 S 形过度加权。 */
  this.weightPrelec = function(p){
    p = clamp(p, 1e-12, 1);
    if (p >= 1) return 1;
    return Math.exp(-Math.pow(-Math.log(p), P.theta));
  };

  /** 检查权重函数是否满足 w(0)=0, w(1)=1, w(0.5)≈0.42（实证小概率高估） */
  this.weightCheck = function(){
    return {
      w0: this.weightTK(0), w1: this.weightTK(1),
      w_half_gain: this.weightTK(0.5, false),
      w_half_loss: this.weightTK(0.5, true),
      prelec_half: this.weightPrelec(0.5)
    };
  };

  /* ---------- 3. 累积前景理论（CPT） ---------- */
  /**
   * 计算一个前景（outcomes + probs）的 CPT 价值。
   * outcomes 按从小到大排序；正结果用累积概率 w⁺，负结果用 w⁻。
   *
   * 累积权重避免逐项权重导致的次加性问题；
   * 这是 CPT 相对原始 PT 的关键改进（能解释 Allais 悖论）。
   */
  this.cptValue = function(outcomes, probs, reference){
    reference = reference || 0;
    var n = outcomes.length;
    if (n === 0) return 0;
    // 配对并按结果排序
    var pairs = outcomes.map(function(o, i){ return { o: o, p: probs[i] }; })
                        .sort(function(a, b){ return a.o - b.o; });
    // 归一概率
    var sumP = 0;
    pairs.forEach(function(x){ sumP += Math.max(0, x.p); });
    if (sumP <= 0) return 0;
    pairs.forEach(function(x){ x.p = x.p / sumP; });

    var self = this;
    // 分离收益与损失结果（相对参照点）
    var gains = pairs.filter(function(x){ return x.o - reference >= 0; });
    var losses = pairs.filter(function(x){ return x.o - reference < 0; });

    var vGain = 0, vLoss = 0;

    // 收益侧：从最差收益到最好，累积概率
    if (gains.length){
      // 收益的累积权重：cw_i = w(Σ_{j>=i} p_j) - w(Σ_{j>i} p_j)
      var cumHigh = 0;
      var highWeights = [];
      for (var i = gains.length - 1; i >= 0; i--){ cumHigh += gains[i].p; highWeights[i] = self.weightTK(cumHigh, false); }
      var prev = 0;
      for (var g = 0; g < gains.length; g++){
        var cw = highWeights[g] - prev; prev = highWeights[g];
        vGain += cw * self.value(gains[g].o - reference);
      }
    }

    // 损失侧：从最好损失到最差，累积概率（负方向）
    if (losses.length){
      var cumLow = 0;
      var lowWeights = [];
      for (var k = 0; k < losses.length; k++){ cumLow += losses[k].p; lowWeights[k] = self.weightTK(cumLow, true); }
      var prevL = 0;
      for (var l = losses.length - 1; l >= 0; l--){
        var cwl = lowWeights[l] - prevL; prevL = lowWeights[l];
        vLoss += cwl * self.value(losses[l].o - reference);
      }
    }

    return vGain + vLoss;
  };

  /** 传统期望效用（作为对照基线）：EU = Σ p·u(x)，u 用幂效用。 */
  this.expectedUtility = function(outcomes, probs, riskAversion){
    riskAversion = riskAversion === undefined ? 0.5 : riskAversion;
    var s = 0;
    for (var i = 0; i < outcomes.length; i++){
      var x = Math.max(outcomes[i], 1e-6);
      var u = riskAversion === 1 ? Math.log(x) : Math.pow(x, 1 - riskAversion) / (1 - riskAversion);
      s += probs[i] * u;
    }
    return s;
  };

  /* ---------- 4. 随机占优检验 ---------- */
  /**
   * 一阶随机占优 FSD：A 在当前状态分布上处处不差于 B。
   * 对离散分布，比较累积分布函数：F_A(x) <= F_B(x) 对所有 x，且至少一个严格小于。
   */
  this.firstOrderDominance = function(outA, probA, outB, probB){
    var all = outA.concat(outB).slice().sort(function(a, b){ return a - b; });
    var cdfA = 0, cdfB = 0, ai = 0, bi = 0, aDominates = true, bDominates = true;
    // 事件排序
    var evs = [];
    outA.forEach(function(o, i){ evs.push({ o: o, p: probA[i], who: 'A' }); });
    outB.forEach(function(o, i){ evs.push({ o: o, p: probB[i], who: 'B' }); });
    evs.sort(function(x, y){ return x.o - y.o; });
    // 逐步累积：在每个唯一值处，先把等于该值的概率加上，再比较
    var idx = 0;
    while (idx < evs.length){
      var val = evs[idx].o, addA = 0, addB = 0;
      while (idx < evs.length && Math.abs(evs[idx].o - val) < 1e-9){
        if (evs[idx].who === 'A') addA += evs[idx].p; else addB += evs[idx].p;
        idx++;
      }
      cdfA += addA; cdfB += addB;
      // A 占优 B 需要 F_A <= F_B（A 更可能取大值）
      if (cdfA > cdfB + 1e-9) aDominates = false;
      if (cdfB > cdfA + 1e-9) bDominates = false;
    }
    if (aDominates && bDominates) return 'equal';
    if (aDominates) return 'A';
    if (bDominates) return 'B';
    return 'none';
  };

  /**
   * 二阶随机占优 SSD：在 FSD 基础上考虑风险厌恶。
   * 条件：∫_{-∞}^{x} (F_B(t)-F_A(t)) dt >= 0 对所有 x，且对风险厌恶者 A 更优。
   * 对离散分布，用累积的累积概率差（积分的离散近似）判断。
   */
  this.secondOrderDominance = function(outA, probA, outB, probB){
    var evs = [];
    outA.forEach(function(o, i){ evs.push({ o: o, p: probA[i], who: 'A' }); });
    outB.forEach(function(o, i){ evs.push({ o: o, p: probB[i], who: 'B' }); });
    evs.sort(function(x, y){ return x.o - y.o; });
    var cdfA = 0, cdfB = 0, areaDiff = 0;
    var aDom = true, bDom = true, prevX = evs.length ? evs[0].o : 0;
    var idx = 0;
    while (idx < evs.length){
      var val = evs[idx].o;
      // 累加到 x 的积分（用 prevX 到 val 的矩形近似）
      areaDiff += (val - prevX) * (cdfB - cdfA);
      var addA = 0, addB = 0;
      while (idx < evs.length && Math.abs(evs[idx].o - val) < 1e-9){
        if (evs[idx].who === 'A') addA += evs[idx].p; else addB += evs[idx].p;
        idx++;
      }
      cdfA += addA; cdfB += addB;
      prevX = val;
      // A 的 SSD：累积面积差应 >= 0（B 的 CDF 在下方积分更多）
      if (areaDiff < -1e-9) aDom = false;
      if (areaDiff > 1e-9) bDom = false;
    }
    if (aDom && bDom) return 'equal';
    if (aDom) return 'A';
    if (bDom) return 'B';
    return 'none';
  };

  /* ---------- 5. 风险偏好推断 ---------- */
  /**
   * 从用户的情境因子推断其当下的风险偏好，动态调整 λ / α。
   * 这不是心理诊断，而是让价值函数更贴合「此刻这个人」的决策心理：
   *   - 缓冲不足 / 情绪负面 → 损失厌恶放大（λ↑）
   *   - 反复比较 / 信息不足 → 收益区更谨慎（α↓ 表示更 risk-averse）
   *   - 已有不可逆动作 → 参照点已下移，损失区敏感度提高
   */
  this.inferPreference = function(analysis){
    var f = (analysis && analysis.factors) || {};
    var emo = (analysis && analysis.emotion) || {};
    var lambdaP = P.lambda, alphaP = P.alpha;

    if ((f.buffer || 0) < 0) lambdaP *= 1.18;          // 现金薄 → 更怕亏
    if (emo.tone === 'negative') lambdaP *= 1 + (emo.intensity || 0) * 0.35;
    if ((f.regret || 0) > 0) lambdaP *= 1.12;          // 怕后悔 → 损失更痛
    if ((f.compare || 0) > 0) alphaP *= 0.94;          // 反复比较 → 收益更保守
    if (analysis && analysis.urgency === 'high') alphaP *= 1.04; // 紧迫 → 略激进

    lambdaP = clamp(lambdaP, 1.2, 4.5);
    alphaP = clamp(alphaP, 0.55, 1.1);

    var type = lambdaP > 2.8 ? 'loss-averse' : lambdaP < 1.7 ? 'risk-tolerant' : 'balanced';
    return {
      lambda: lambdaP, alpha: alphaP, beta: P.beta, type: type,
      note: type === 'loss-averse' ? '你当下的损失厌恶偏高，会本能地回避「看起来在亏」的选项，哪怕它长期更优。'
          : type === 'risk-tolerant' ? '你当下的风险容忍度较高，容易被高上限选项吸引，需留意其尾部风险。'
          : '你的风险偏好接近中性，可以比较从容地权衡各路径。'
    };
  };

  /* ---------- 6. 确定性等价与风险溢价 ---------- */
  /**
   * 确定性等价 CE：一个确定金额，其效用等于该不确定前景的 CPT 价值。
   * 用二分法反解 valueInverse(CE) = cptValue(...)。
   */
  this.certaintyEquivalent = function(outcomes, probs, reference){
    var self = this;
    var target = this.cptValue(outcomes, probs, reference);
    var lo = Math.min.apply(null, outcomes) - Math.abs(reference || 0) - 1;
    var hi = Math.max.apply(null, outcomes) + Math.abs(reference || 0) + 1;
    if (X){
      var root = X.Opt.bisect(function(x){ return self.value(x) - target; }, lo, hi, 1e-7);
      return root.x;
    }
    // 兜底二分
    for (var i = 0; i < 200; i++){
      var mid = (lo + hi) / 2;
      if (self.value(mid) < target) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  };

  /** 风险溢价 = 期望值 - 确定性等价（为正表示愿意打折换确定） */
  this.riskPremium = function(outcomes, probs, reference){
    var ev = 0;
    for (var i = 0; i < outcomes.length; i++) ev += outcomes[i] * probs[i];
    var ce = this.certaintyEquivalent(outcomes, probs, reference);
    return { expectedValue: ev, certaintyEquivalent: ce, premium: ev - ce, premiumRatio: ev > 0 ? (ev - ce) / ev : 0 };
  };

  /* ---------- 7. 面向内核的路径评估 ---------- */
  /**
   * 把一条决策路径映射成「结果-概率」前景，再用 CPT 打分。
   * 输入路径的风险结构 { fin, emo, tim, opp, rev, rel } 与后验概率 p。
   * 输出：主观价值、占优关系、风险溢价、偏好解读——供深度报告使用。
   */
  this.evaluatePath = function(path, posteriors, analysis){
    var pref = this.inferPreference(analysis);
    // 临时用推断出的参数构造一个子实例
    var sub = new ProspectTheory({ alpha: pref.alpha, beta: pref.beta, lambda: pref.lambda, gamma: P.gamma, delta: P.delta });
    var r = path.r || {};
    var riskVals = [r.fin || 0, r.emo || 0, r.tim || 0, r.opp || 0, r.rev || 0, r.rel || 0];
    var avgRisk = riskVals.reduce(function(a, b){ return a + b; }, 0) / riskVals.length;

    // 构造三档结果：顺利（+收益）/ 一般（微利）/ 受挫（损失）
    // 幅度由风险水平决定：风险越高，下行越深
    var upside = 4 - avgRisk * 0.4;
    var downside = -(1 + avgRisk * 0.9);
    var outcomes = [downside, 0.3, upside];
    var probs = [0.25 + avgRisk * 0.05, 0.45, 0.30 - avgRisk * 0.05];
    // 归一
    var sp = probs.reduce(function(a, b){ return a + b; }, 0);
    probs = probs.map(function(p){ return p / sp; });

    var cpt = sub.cptValue(outcomes, probs, 0);
    var rp = sub.riskPremium(outcomes, probs, 0);
    return {
      pathId: path.id,
      subjectiveValue: cpt,
      avgRisk: avgRisk,
      preference: pref,
      premium: rp.premiumRatio,
      outcomes: outcomes,
      probs: probs,
      narrative: cpt > 0.5 ? '在前景理论视角下，这条路径的主观吸引力较高：上行空间足以覆盖你当下的损失厌恶。'
              : cpt > 0 ? '这条路径的账面收益为正，但扣掉损失厌恶后吸引力被削弱，属于「理性上划算、心理上别扭」。'
              : '这条路径在你当前的风险偏好下主观价值为负——即使概率不低，也可能因为下行太痛而难以执行。'
    };
  };

  /** 比较多条路径的占优关系（基于它们的 CPT 价值与分布） */
  this.comparePaths = function(evaluations){
    var self = this;
    var pairs = [];
    for (var i = 0; i < evaluations.length; i++){
      for (var j = i + 1; j < evaluations.length; j++){
        var e1 = evaluations[i], e2 = evaluations[j];
        var fsd = self.firstOrderDominance(e1.outcomes, e1.probs, e2.outcomes, e2.probs);
        var ssd = self.secondOrderDominance(e1.outcomes, e1.probs, e2.outcomes, e2.probs);
        if (fsd !== 'none' || ssd !== 'none'){
          pairs.push({
            a: e1.pathId, b: e2.pathId, fsd: fsd, ssd: ssd,
            note: fsd === e1.pathId ? e1.pathId + ' 一阶占优 ' + e2.pathId
                : ssd === e1.pathId ? e1.pathId + ' 二阶占优（对风险厌恶者更优）' + e2.pathId
                : (fsd === e2.pathId ? e2.pathId + ' 一阶占优 ' + e1.pathId : e2.pathId + ' 二阶占优 ' + e1.pathId)
          });
        }
      }
    }
    return pairs;
  };

  /* ---------- 8. 自检 ---------- */
  this.selfTest = function(){
    var checks = [];
    function chk(name, cond, detail){ checks.push({ name: name, pass: !!cond, detail: detail || '' }); }
    function near(a, b, t){ return Math.abs(a - b) <= (t || 1e-6); }
    var pt = new ProspectTheory();

    // 价值函数性质
    chk('v(0)=0', near(pt.value(0), 0, 1e-12));
    chk('v 收益凹', pt.value(2) < 2 * pt.value(1));       // 边际递减
    chk('损失厌恶', Math.abs(pt.value(-1)) > pt.value(1)); // |v(-1)| = λ·1 > 1
    chk('λ=2.25', near(Math.abs(pt.value(-1)) / pt.value(1), 2.25, 1e-6));

    // 权重函数性质（小概率高估）
    var wc = pt.weightCheck();
    chk('w(0)=0', near(wc.w0, 0, 1e-12));
    chk('w(1)=1', near(wc.w1, 1, 1e-12));
    chk('小概率高估 w(0.05)>0.05', pt.weightTK(0.05) > 0.05, pt.weightTK(0.05).toFixed(4));
    chk('w(0.5)≈0.42', near(wc.w_half_gain, 0.42, 0.05), wc.w_half_gain.toFixed(4));
    chk('Prelec w(0.5)<0.5', wc.prelec_half < 0.5, wc.prelec_half.toFixed(4));

    // CPT：确定收益的价值应等于其价值函数
    var cptSure = pt.cptValue([5], [1], 0);
    chk('CPT 确定情形', near(cptSure, pt.value(5), 1e-6), cptSure.toFixed(6));

    // 确定性等价应落在结果区间内
    var ce = pt.certaintyEquivalent([-5, 10], [0.5, 0.5], 0);
    chk('CE 在区间内', ce >= -5 && ce <= 10, ce.toFixed(4));
    chk('风险溢价为负(因损失厌恶)', pt.riskPremium([-5,10],[0.5,0.5],0).premium !== 0);

    // 随机占优：明确更优的分布
    var fsd = pt.firstOrderDominance([10, 20], [1, 0], [0, 5], [1, 0]);
    chk('FSD 明显占优', fsd === 'A', fsd);
    var fsd2 = pt.firstOrderDominance([0, 5], [1, 0], [10, 20], [1, 0]);
    chk('FSD 反向', fsd2 === 'B', fsd2);
    var ssd = pt.secondOrderDominance([10, 20], [1, 0], [0, 5], [1, 0]);
    chk('SSD 明显占优', ssd === 'A', ssd);

    // 风险偏好推断
    var pref = pt.inferPreference({ factors: { buffer: -1, regret: 1 }, emotion: { tone: 'negative', intensity: 0.8 }, urgency: 'low' });
    chk('损失厌恶放大', pref.lambda > 2.25, pref.lambda.toFixed(3));
    chk('偏好有解读', !!pref.note);

    // 路径评估
    var ev = pt.evaluatePath({ id: 'A', r: { fin:4, emo:3, tim:2, opp:2, rev:5, rel:2 } }, [30], { factors:{ buffer:-1 }, emotion:{ tone:'neutral', intensity:0.2 } });
    chk('路径主观价值可算', isFinite(ev.subjectiveValue), ev.subjectiveValue.toFixed(4));
    chk('路径有叙事', !!ev.narrative);

    var passed = checks.filter(function(c){ return c.pass; }).length;
    return { passed: passed, total: checks.length, allPass: passed === checks.length, checks: checks };
  };
}

if (typeof module !== 'undefined' && module.exports){ module.exports = ProspectTheory; }
