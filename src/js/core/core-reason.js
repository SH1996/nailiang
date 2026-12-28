/* ===== scripts/core-reason.js ===== */
/* ============================================================
   耐良内核 · 模块 4：推演引擎
   路径个性化 / 六维风险 / 多步局面推演 / 信号实验室 / 因果链
   ============================================================ */

function clampR(v, lo, hi){ return Math.max(lo, Math.min(hi, v)); }

/* ---------- 路径工厂 ---------- */
function PathFactory(){

  // 把用户提到的具体数字安全地注入到动作/信号描述中
  function enrich(text, analysis){
    if (!text) return text;
    var notes = [];
    var money = null, time = null;
    for (var i = 0; i < analysis.entities.length; i++){
      var e = analysis.entities[i];
      if (e.type === 'money' && !money) money = e;
      if (e.type === 'time' && !time) time = e;
    }
    if (money && /费用|成本|资金|预算|现金|首付|月供|投入|存款|积蓄|钱|还款/.test(text)){
      notes.push('你提到的' + String(money.raw).replace(/\s+/g, '') + '已算进去');
    }
    if (time && /周期|个月|周|天|时间|观察|期|之后|内/.test(text)){
      notes.push('你提到的' + String(time.raw).replace(/\s+/g, '') + '也已算进去');
    }
    if (notes.length) return text + '（' + notes.join('；') + '）';
    return text;
  }

  this.build = function(analysis, prob){
    var domain = NLData.DOMAINS[analysis.domain] || NLData.DOMAINS.life;
    var letters = ['A','B','C','D','E'];
    var paths = domain.paths.map(function(t, idx){
      return {
        idx: idx,
        id: letters[idx] || ('P' + (idx + 1)),
        t: t.t,
        a: (t.a || []).map(function(x){ return enrich(x, analysis); }),
        prior: t.p,
        p: prob ? prob.posteriors[idx] : t.p,
        r: Object.assign({}, t.r || {}),
        rtext: enrich(t.rn, analysis),
        sg: enrich(t.sg, analysis),
        sb: enrich(t.sb, analysis),
        react: enrich(t.react, analysis),
        evolve: enrich(t.evolve, analysis),
        affinity: prob ? prob.affinities[idx] : null
      };
    });

    // 若用户处于强负面情绪，把第一条路径标注为「先稳住」
    if (analysis.emotion.tone === 'negative' && analysis.factors.calmFirst > 0){
      paths[0].t = '先稳住，再决定 · ' + paths[0].t;
    }
    return paths;
  };
}

/* ---------- 六维风险模型 ---------- */
function RiskModel(){
  this.score = function(path, analysis){
    var w = analysis.weights || {};
    var dims = NLData.RISK_DIMS;
    var scores = {}, total = 0, keys = Object.keys(dims);
    keys.forEach(function(k){
      var raw = (path.r && path.r[k]) || 1;
      scores[k] = clampR(raw * (w[k] || 1), 0, 5);
      total += scores[k] / keys.length;
    });

    var mitigations = [];
    if (scores.fin >= 3.2) mitigations.push('先把最坏情况下的月度支出算清楚，确认现金能撑住');
    if (scores.emo >= 3.2) mitigations.push('找一个能说真话的人复述你的判断，降低情绪单点决策');
    if (scores.tim >= 3.2) mitigations.push('给这条路设一个明确的复盘日期，避免无限期投入');
    if (scores.opp >= 3.2) mitigations.push('写下放弃的那两个选项，确认它们的价值被认真计过');
    if (scores.rev >= 3.2) mitigations.push('在行动前保留一个可退回的口子，哪怕成本更高');
    if (scores.rel >= 3.2) mitigations.push('把受影响的关系逐一说清楚，而不是笼统担心');
    if (!mitigations.length) mitigations.push('风险整体可控，按 signals 定期核对即可');

    var level = total >= 3.6 ? '高' : total >= 2.4 ? '中' : '低';
    return { dims: scores, total: total, level: level, mitigations: mitigations };
  };
}

/* ---------- 多步局面推演 ---------- */
function ReasonChain(){
  this.build = function(paths, analysis){
    return paths.map(function(p){
      var steps = [];
      steps.push({
        n: 1, actor: '你',
        text: '落下第一子：' + (p.a[0] || p.t) + '。这一步是可控的，成本也最低。'
      });
      steps.push({
        n: 2, actor: '环境',
        text: p.react || '环境的反应会取决于你行动的可见程度，通常比想象中慢。'
      });
      steps.push({
        n: 3, actor: '局面',
        text: p.evolve || '局面会逐渐显形：要么出现正反馈，要么暴露原先忽略的约束。'
      });
      var lastAction = p.a[p.a.length - 1] || p.a[0] || p.t;
      steps.push({
        n: 4, actor: '后续',
        text: '此时再决定要不要做「' + lastAction + '」——用前三步的信息做判断，而不是现在。'
      });
      var narrow = /越走越窄|难以回头|不可逆|风险失控|没有改善|越走越窄/.test(p.evolve || '');
      return { id: p.id, title: p.t, steps: steps, narrowing: narrow, evolve: p.evolve };
    });
  };
}

/* ---------- 信号实验室 ---------- */
function SignalLab(){
  function dedupe(arr){
    var seen = Object.create(null), out = [];
    arr.forEach(function(x){
      var key = x.text.replace(/[\s，。；、]/g, '');
      if (!seen[key]) { seen[key] = 1; out.push(x); }
    });
    return out;
  }

  this.build = function(paths, analysis, prob){
    var out = [];
    paths.forEach(function(p){
      if (p.sg) out.push({ text: p.sg, type: 'good', source: p.id, freq: '每周' });
      if (p.sb) out.push({ text: p.sb, type: 'bad', source: p.id, freq: '每周' });
    });

    var domain = NLData.DOMAINS[analysis.domain] || NLData.DOMAINS.life;
    (domain.signals || []).forEach(function(s){
      out.push({ text: s, type: 'fact', source: '领域', freq: '一次核实' });
    });

    // 今日动作：取最高概率路径的前两个动作
    var best = paths[prob ? prob.bestIdx : 0] || paths[0];
    var today = (best.a || []).slice(0, 3).map(function(x, i){
      return { text: x, n: i + 1 };
    });

    out = dedupe(out);
    // 优先领域事实信号，其次正负信号
    var order = { fact: 0, good: 1, bad: 2 };
    out.sort(function(a, b){ return (order[a.type] || 9) - (order[b.type] || 9); });

    return {
      watch: out.slice(0, 6),
      today: today,
      checkin: '建议每 7 天回看一次这 3 个信号；连续两周无变化就算一个明确信号。'
    };
  };
}

/* ---------- 因果链与关键变量 ---------- */
function CausalBuilder(){
  this.build = function(path, analysis, prob){
    var idx = path.idx;
    var aff = prob && prob.affinities[idx] ? prob.affinities[idx] : { reasons: [] };
    var reasons = (aff.reasons || []);
    var cause = reasons.length
      ? reasons[0]
      : '这条路径与当前情境的风险结构更匹配';
    var cause2 = reasons.length > 1 ? reasons[1] : '它保留了最多可撤回的余地';
    var prior = path.prior;
    var post = path.p;

    /* path.react 是一整句（自带句号），直接拼「，局面会沿着」会出「。，」。
       先剥掉句尾标点；先验与后验相等时也不能说「被调整到」同一个数。 */
    var react = String(path.react || '环境会以可观察的方式回应').replace(/[。．.；;，,\s]+$/g, '');
    var probPart = (prior === post)
      ? ('它在一般情境下的先验概率是 ' + prior + '%，结合你的描述后仍落在 ' + post + '%（你的补充没有把它推离一般经验）')
      : ('它在一般情境下的先验概率是 ' + prior + '%，结合你的描述后调整到 ' + post + '%');
    var chain = '因为' + cause + '；' + probPart + '。于是' + react +
      '，局面会沿着「' + path.t + '」的方向展开。';

    // 两个可能改变结论的变量
    var variables = [];
    if (analysis.hasMoney){
      variables.push('你提到的金额如果被核实（或口径变化），风险敞口会重新计算，概率排序可能改变');
    } else {
      variables.push('一个被你省略的关键数字（现金流、时间或距离）一旦补齐，可能重排路径');
    }
    if (analysis.urgency === 'high'){
      variables.push('截止日期如果后移，等待类路径的价值会上升；如果提前，它的价值会迅速下降');
    } else {
      variables.push('如果对方或环境先做出意外动作，你的路径会从被动观察切换为主动应对');
    }
    if (analysis.factors.support < 0){
      variables.push('是否有一个可靠的人愿意实际支持你，会显著改变这条路径的可执行性');
    }
    variables = variables.slice(0, 2);

    var caveat = '这不是必然。以上概率是基于已知信息的估计；' +
      '这两个变量任何一个发生变化，都值得重新推演一次。';

    return { chain: chain, variables: variables, caveat: caveat, certainty: prob ? prob.certainty : 0.5 };
  };
}

/* ---------- 汇总表数据 ---------- */
function SummaryTable(){
  this.build = function(paths){
    return paths.map(function(p){
      var keyAction = (p.a && p.a[0]) ? p.a[0] : p.t;
      if (keyAction.length > 26) keyAction = keyAction.slice(0, 24) + '…';
      var risk = (p.rtext || '').split('；')[0];
      if (risk.length > 26) risk = risk.slice(0, 24) + '…';
      return {
        id: p.id,
        p: p.p + '%',
        action: keyAction,
        risk: risk || '见路径说明'
      };
    });
  };
}
