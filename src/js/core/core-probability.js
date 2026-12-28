/* ===== scripts/core-probability.js ===== */
/* ============================================================
   耐良内核 · 模块 3：概率推理引擎
   贝叶斯后验更新 / 路径适配度 / 确定性蒙特卡洛 / Wilson 区间
   ============================================================ */

function BayesEngine(){

  function clamp(v, lo, hi){ return Math.max(lo, Math.min(hi, v)); }

  // 确定性伪随机数生成器 mulberry32：同一问题得到可复现的模拟结果
  function mulberry32(seed){
    var a = seed >>> 0;
    return function(){
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function seedFromText(text){
    var h = 2166136261;
    for (var i = 0; i < text.length; i++){
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // Wilson 得分区间：小样本下比正态近似更稳健
  this.wilson = function(p, n, z){
    z = z || 1.96;
    if (n <= 0) return [0, 1];
    var phat = clamp(p, 0, 1);
    var denom = 1 + z * z / n;
    var center = (phat + z * z / (2 * n)) / denom;
    var margin = z * Math.sqrt(phat * (1 - phat) / n + z * z / (4 * n * n)) / denom;
    return [clamp(center - margin, 0, 1), clamp(center + margin, 0, 1)];
  };

  // Shannon 熵：衡量概率分布的确定性（0 = 完全确定）
  this.entropy = function(probs){
    var e = 0;
    probs.forEach(function(p){
      if (p > 0) e -= (p / 100) * Math.log2(p / 100);
    });
    return e;
  };

  // 路径与用户情境的适配度：每条规则都有明确的可解释理由
  this.pathAffinity = function(path, analysis){
    var a = 0, reasons = [];
    var f = analysis.factors, w = analysis.weights, r = path.r || {};

    // 综合风险分（0~5）
    var riskScore = (
      (r.fin || 0) * w.fin + (r.emo || 0) * w.emo +
      (r.tim || 0) * w.tim + (r.opp || 0) * w.opp +
      (r.rev || 0) * w.rev + (r.rel || 0) * w.rel
    ) / (15 * 1.2);

    // 风险维度权重惩罚：用户在意的维度上，路径风险越高越不适配
    var penalty = 0, heavy = [];
    ['fin','emo','tim','opp','rev','rel'].forEach(function(k){
      var delta = ((w[k] || 1) - 1) * ((r[k] || 0) - 2) * 0.09;
      penalty += delta;
      if (Math.abs(delta) > 0.06 && (w[k] || 1) > 1) heavy.push(NLData.RISK_DIMS[k].name);
    });
    a -= penalty;
    if (heavy.length) reasons.push('你格外在意的' + heavy.join('、') + '维度上，这条路径的风险结构被重新加权');

    // 风险规避倾向
    var aversion = (f.emoWeight + (f.buffer < 0 ? 1.5 : 0) + (f.support < 0 ? 1 : 0)) / 4;
    if (aversion > 0.15){
      a += aversion * (2.5 - riskScore) * 0.45;
      if (riskScore < 1.6) reasons.push('情境偏规避，这条路径的风险敞口较小');
    }

    // 信息不足 → 信息收集/验证类路径加分
    var infoWords = ['信息','验证','试','诊断','咨询','核实','准备','观察','调研','第二意见','明确','整理','确认'];
    var isInfoPath = infoWords.some(function(k){ return path.t.indexOf(k) !== -1; });
    if (f.infoWeight > 0.5 && isInfoPath){
      a += 0.5; reasons.push('关键信息不足，先收集信息的路径更适配');
    }

    // 紧迫度高 → 等待类减分、行动类加分
    if (analysis.urgency === 'high'){
      if (/等待|观望|维持|准备|暗中/.test(path.t)){
        a -= 0.45; reasons.push('紧迫度较高，等待类路径的时间成本上升');
      }
      if (/试|诊断|咨询|直接|立即|执行|切换/.test(path.t)){
        a += 0.28; reasons.push('紧迫度较高，快速行动路径更适配');
      }
    }

    // 可逆性诉求
    if (f.reversibility < 0 && (r.rev || 0) <= 2){
      a += 0.3; reasons.push('尚未做出不可撤销承诺，低可逆风险的路径更稳妥');
    }
    if (f.reversibility > 0 && (r.rev || 0) >= 4){
      a -= 0.22; reasons.push('已有不可逆动作，高不可逆路径需更谨慎');
    }

    // 证据强度 → 强行动路径
    if (f.evidence > 0.5 && /程序|直接|执行|诉讼|切换|正式/.test(path.t)){
      a += 0.35; reasons.push('证据较充分，强行动路径具备执行基础');
    }
    if (f.evidence < -0.5 && /程序|诉讼|正式|仲裁/.test(path.t)){
      a -= 0.4; reasons.push('证据薄弱，正式程序的风险显著上升');
    }

    // 现金缓冲
    if (f.buffer < 0 && /全力|一次性|直接|切换|全力投入/.test(path.t)){
      a -= 0.4; reasons.push('现金缓冲不足，高投入路径的容错空间很小');
    }

    // 家庭责任重 → 稳妥低风险路径加分，激进切换减分
    // （relWeight 由「孩子/父母/家庭/老人」等规则抬高，是有家人要顾的真实信号）
    if ((f.relWeight || 0) > 1.2){
      if (/稳住|维持|等待|观望|准备|暗中|保守|保留|兼职|试水/.test(path.t)){
        a += 0.3; reasons.push('有家人要顾，稳妥、可回头的路径更适配');
      }
      if (/全力|一次性|直接|切换|辞职|全押|孤注/.test(path.t)){
        a -= 0.28; reasons.push('有家庭责任，高波动路径的容错空间有限');
      }
    }

    // 重复模式 → 单次沟通类减分
    if (f.pattern > 0 && /沟通|谈一次|结构化沟通/.test(path.t)){
      a -= 0.35; reasons.push('存在重复模式，单次沟通难以改变局面');
    }

    // 后悔恐惧 → 激进路径减分
    if (f.regret > 0 && (r.rev || 0) >= 4){
      a -= 0.2; reasons.push('对后悔的恐惧被激活，高可逆成本路径需额外确认');
    }

    // 能力可复用 → 切换类路径加分
    if (f.transfer > 0 && /切换|接受|转向|试水|兼职/.test(path.t)){
      a += 0.25; reasons.push('能力与人脉可复用，切换成本低于一般情况');
    }

    // 截止点明确 → 延迟类路径减分
    if (f.deadline > 0 && /等待|观望|维持/.test(path.t)){
      a -= 0.3; reasons.push('存在明确截止点，延迟类路径的空间被压缩');
    }

    // 已有现成生意/资源 → 小步加码加分，推倒重来减分
    if (f.existing > 0){
      if (/试水|小摊|先试|加品|扩店|加一|小步/.test(path.t)){
        a += 0.28; reasons.push('你已经有现成的基础，小步往上加比推倒重来更稳');
      }
      if (/换品类|换位置|搬迁|转租|退出|清盘/.test(path.t)){
        a -= 0.22; reasons.push('已有现成基础，换位置或推倒重来的代价更高');
      }
    }

    // 合伙出资 → 规则 / 协议 / 退出条款类路径加分
    if (f.partner > 0){
      if (/规则|协议|书面|退出|合同|条款/.test(path.t)){
        a += 0.5; reasons.push('涉及合伙出资，先把规则、股权和退出写清楚更稳');
      }
      if (/全力|一次投|押满|直接切换/.test(path.t)){
        a -= 0.25; reasons.push('涉及合伙出资，一次性押满的容错空间很小');
      }
    }

    return { affinity: clamp(a, -1.6, 1.6), reasons: reasons, riskScore: riskScore };
  };

  // 蒙特卡洛：按后验概率轮盘赌抽样，得到经验频率
  this.simulate = function(posteriors, iterations, seed){
    iterations = iterations || 4000;
    var rand = mulberry32(seed || 12345);
    var cumulative = [];
    var acc = 0;
    for (var i = 0; i < posteriors.length; i++){
      acc += posteriors[i];
      cumulative.push(acc);
    }
    var counts = new Array(posteriors.length).fill(0);
    for (var k = 0; k < iterations; k++){
      var x = rand() * 100;
      for (var j = 0; j < cumulative.length; j++){
        if (x <= cumulative[j]) { counts[j]++; break; }
      }
    }
    var freqs = counts.map(function(c){ return c / iterations * 100; });
    return { iterations: iterations, counts: counts, frequencies: freqs };
  };

  // 主入口：先验 × 似然 → 后验，并给出置信区间
  this.compute = function(paths, analysis){
    var self = this;
    var priors = paths.map(function(p){ return p.p || 10; });
    var affinities = paths.map(function(p){ return self.pathAffinity(p, analysis); });

    var likelihoods = affinities.map(function(a){
      return Math.exp(clamp(a.affinity, -1.6, 1.6) * 0.9);
    });
    var unnorm = priors.map(function(p, i){ return p * likelihoods[i]; });
    var sum = unnorm.reduce(function(a, b){ return a + b; }, 0) || 1;
    var posteriors = unnorm.map(function(x){ return x / sum * 100; });

    // 归一到整数百分比且总和 100
    var rounded = posteriors.map(function(p){ return Math.round(p); });
    var diff = 100 - rounded.reduce(function(a, b){ return a + b; }, 0);
    if (diff !== 0){
      var maxIdx = 0;
      for (var i = 1; i < rounded.length; i++) if (rounded[i] > rounded[maxIdx]) maxIdx = i;
      rounded[maxIdx] += diff;
    }

    var seed = seedFromText(analysis.question);
    var sim = self.simulate(posteriors, 4000, seed);
    var intervals = posteriors.map(function(p, i){
      return self.wilson(sim.frequencies[i] / 100, sim.iterations);
    });

    var ent = self.entropy(posteriors);
    var sortedRounded = rounded.slice().sort(function(a, b){ return b - a; });
    var margin = sortedRounded[0] - (sortedRounded[1] || 0);
    var certainty = clamp(margin / 25, 0, 1);

    // 最受证据支持（affinity）与后验概率最高（bestIdx）分开计算
    var affinityIdx = 0, worstIdx = 0;
    for (var k = 1; k < affinities.length; k++){
      if (affinities[k].affinity > affinities[affinityIdx].affinity) affinityIdx = k;
      if (affinities[k].affinity < affinities[worstIdx].affinity) worstIdx = k;
    }
    var bestIdx = 0;
    for (var k2 = 1; k2 < rounded.length; k2++){
      if (rounded[k2] > rounded[bestIdx]) bestIdx = k2;
    }

    return {
      priors: priors,
      posteriors: rounded,
      rawPosteriors: posteriors,
      affinities: affinities,
      likelihoods: likelihoods,
      simulation: sim,
      intervals: intervals,
      entropy: ent,
      certainty: certainty,
      bestIdx: bestIdx,
      affinityIdx: affinityIdx,
      worstIdx: worstIdx
    };
  };
}
