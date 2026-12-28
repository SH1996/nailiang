/* ===== scripts/core-voice.js ===== */
/* ============================================================
   耐良内核 · 模块 8：说法层（Voice）与维度分诊（Triage）
   - 说法层：同一个结论换一种问法就换一套说法。从用户原话里取「钩子」
     （引号里的词、金额、时间、情绪词），再按内容确定性地选句架——
     同一个问题结果稳定，不同问题说法不同。
   - 分诊：判断这一次哪几节真被触发、哪几节可以收起来，
     并给出每个板块「为什么这次看它」的一句人话。
   ============================================================ */

function Voice(){

  /* FNV-1a：同输入同输出，用于「按内容选句架」，不依赖随机数 */
  function hash(s){
    s = String(s == null ? '' : s);
    var h = 2166136261;
    for (var i = 0; i < s.length; i++){
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function pick(arr, key){
    return arr[hash(key) % arr.length];
  }
  /* 去掉句尾标点：拼进别的句子时不产生「。，」「。。」 */
  function clean(s){
    return String(s == null ? '' : s).replace(/[。．.！!？?；;，,\s]+$/g, '');
  }
  function trim(s, n){
    s = clean(s);
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  /* 可引用的「钩子」：优先级 引号词 > 金额/时间 > 具体名词 > 兜底
     不拿「自由」「值得」「轻松」这类情绪形容词当钩子——它们指认不了处境，
     读起来像在硬贴标签。 */
  function candidates(a){
    var out = [];
    if (!a) return [{ text:'你的描述' }];
    var q = String(a.question || '');
    var m = q.match(/[「『“"]([^」』”"]{2,14})[」』”"]/);
    if (m && clean(m[1])) out.push({ text:'你说的「' + trim(m[1], 14) + '」' });
    var hasNum = false;
    (a.entities || []).forEach(function(e){
      if (e.type === 'money' && /万|千|百|块|元|美|欧|rmb/i.test(e.raw)){
        hasNum = true;
        out.push({ text:'你提到的「' + trim(e.raw, 10) + '」' });
      } else if (e.type === 'time'){
        hasNum = true;
        out.push({ text:'你说的「' + trim(e.raw, 8) + '」' });
      }
    });
    if (!hasNum){
      var nouns = ['存款','积蓄','首付','月供','房贷','房租','涨租','工资','收入','客户','订单','孩子','老人','父母','学费','裁员','编制','加班','异地','彩礼','婚房','项目','摊位','店面','设备','客流','考试','体检','身体','债务','合伙','股权','合同','押金','offer','融资','贷款','同事','老板','对象','伴侣'];
      for (var i = 0; i < nouns.length; i++){
        if (q.indexOf(nouns[i]) !== -1){ out.push({ text:'你提到的「' + nouns[i] + '」' }); break; }
      }
    }
    if (!out.length) out.push({ text:'你的描述' });
    return out;
  }

  /* 钩子短语，如「你提到的『8 万存款』」；salt 用于让不同板块取到不同钩子 */
  function hook(a, salt){
    var list = candidates(a);
    if (list.length === 1) return list[0].text;
    return pick(list, String(salt || '') + '|' + (a && a.question ? a.question : '')).text;
  }
  /* 句首状语：按你提到的「8 万存款」来看， */
  function lead(a, salt){
    return '按' + hook(a, salt) + '来看，';
  }

  /* ---------- 概率面板的引导语 ---------- */
  this.probHint = function(result){
    var a = result.analysis, p = result.prob, paths = result.paths || [];
    var shift = 0;
    paths.forEach(function(x, i){
      if (p.priors && p.posteriors){
        shift = Math.max(shift, Math.abs((p.posteriors[i] || 0) - (p.priors[i] || 0)));
      }
    });
    var n = Math.round(shift * 10) / 10;
    var h = hook(a, 'prob');
    var key = a.question + '|prob';
    if (n >= 6){
      return pick([
        '这次概率被你的描述挪了位置：灰条是一般经验，亮条是结合你说的算出来的，差得最远的一条动了 ' + n + ' 个点。',
        h + '让几条路的概率明显偏离了灰条（最多差 ' + n + ' 个点）——这就是你的信息换来的修正。',
        '先看灰条和亮条差在哪：' + lead(a, 'prob2') + '概率最多被挪了 ' + n + ' 个点。'
      ], key);
    }
    if (n === 0){
      if (a.hasMoney || a.hasTime){
        return pick([
          '先验到后验没有变化（差 0 个点）：你给的数字已经记进推演，但这次没有哪条路因此被明显抬高或压低。',
          '灰条和亮条完全重合（最多差 0 个点）：你提到的具体数字没有触发修正，先按一般经验看。'
        ], key);
      }
      return pick([
        '灰条和亮条完全重合：你的描述没有让任何一条路的概率偏离一般经验。补一个具体数字或约束，才会看到修正。',
        '这次四条路一条都没动（最多差 0 个点）——你的描述还落在常见情形里；补上具体数字或时间，修正才会出现。',
        '先验到后验没有变化（差 0 个点）。不是算错了，是你给的信息还不足以把它推离一般经验。'
      ], key);
    }
    return pick([
      '灰条是一般经验，亮条是结合你说的算出来的。这次两条贴得近（最多差 ' + n + ' 个点），说明情况没有因为' + h + '而变得反常。',
      h + '没有把概率推离一般经验太远，灰条和亮条最多只差 ' + n + ' 个点——情况不反常。',
      '这次修正很小（最多 ' + n + ' 个点）：这类问题通常就落在常见情形里，别硬把偶然当成转折。'
    ], key);
  };

  /* ---------- 六维雷达的引导语 ---------- */
  this.radarHint = function(result, focusIdx){
    var risks = result.risks || [];
    var r = risks[focusIdx] || risks[0];
    var a = result.analysis;
    if (!r || !r.dims) return '越靠近外圈，说明这个维度上要承担的代价越大。';
    var dims = (typeof NLData !== 'undefined' && NLData.RISK_DIMS) ? NLData.RISK_DIMS : {};
    var topKey = '', topVal = -1;
    Object.keys(r.dims).forEach(function(k){
      if (r.dims[k] > topVal){ topVal = r.dims[k]; topKey = k; }
    });
    var topName = (dims[topKey] && dims[topKey].name) || topKey || '—';
    var v = Math.round(topVal * 10) / 10;
    var key = a.question + '|radar|' + focusIdx;
    if (topVal >= 3.5){
      return pick([
        '越靠外风险越高。这条路上最吃紧的是「' + topName + '」（' + v + '/5）——最该先给它留余量的就是这一项。',
        lead(a, 'radar') + '这条路的「' + topName + '」已经顶到外圈（' + v + '/5），最可能先在这里出问题。'
      ], key);
    }
    if (topVal >= 2.5){
      return pick([
        '六项里「' + topName + '」最吃紧（' + v + '/5），还没到红线，但值得给它留出余量。',
        lead(a, 'radar') + '这条路的六项里「' + topName + '」最高（' + v + '/5），还没到红线，值得留点余量。'
      ], key);
    }
    return pick([
      lead(a, 'radar') + '六项都在内圈（最高是「' + topName + '」' + v + '/5），没有哪一维特别吃紧。换一条路，形状会跟着变。',
      '这条路的六项都还宽松（最高「' + topName + '」' + v + '/5），暂时没有哪一维在吃紧。'
    ], key);
  };

  /* ---------- 三情景面板的引导语 ---------- */
  this.scenarioHint = function(sc, result){
    if (!sc) return '';
    var a = result ? result.analysis : null;
    var frag = Math.round((sc.fragility || 0) * 100);
    var pes = 0, neu = 0, opt = 0;
    (sc.scenarios || []).forEach(function(s){
      if (s.key === 'down') pes = s.p;
      if (s.key === 'flat') neu = s.p;
      if (s.key === 'up') opt = s.p;
    });
    var head = '假设你走了最可能的 ' + sc.baseId + '，接下来更可能落入哪种局面。';
    if (frag >= 55){
      return head + '脆弱度 ' + frag + '% 偏高：悲观剧本占 ' + pes + '%，最坏那格值得先看。';
    }
    if (frag < 35){
      return head + '脆弱度只有 ' + frag + '%：中性占 ' + neu + '%、乐观占 ' + opt + '%，局面更可能是不温不火。';
    }
    return head + (a ? lead(a, 'scen') : '') + '脆弱度 ' + frag + '%，三份剧本都摆着，先盯下面那对信号。';
  };

  /* ---------- 清单面板的引导语 ---------- */
  this.signalHint = function(result){
    var a = result && result.analysis;
    if (!a) return '建议每 7 天回看一次下面的信号；连续两周没有变化，本身也是一个信号。';
    var key = a.question + '|sig';
    if (a.urgency === 'high'){
      return pick([
        '时间紧，先做今天那一件，别一次铺开。' + lead(a, 'sig') + '下面几条信号每两天对一次。',
        '这件事拖不起：' + lead(a, 'sig') + '今天先落一子，未来几天用下面几条信号核对。'
      ], key);
    }
    if (a.emotion.tone === 'negative' && a.emotion.intensity > 0.3){
      return pick([
        '情绪还在高位时，别把清单一次做完。' + lead(a, 'sig') + '先挑一件最小的，做完再看下一步。',
        '先稳住节奏：' + lead(a, 'sig') + '今天只做一件，下面的信号每 7 天对一次。'
      ], key);
    }
    return pick([
      '建议每 7 天回看一次下面的信号；连续两周没有变化，本身也是一个信号。',
      lead(a, 'sig') + '清单不用全做：今天做完一件，信号的账每 7 天对一次。'
    ], key);
  };

  /* ---------- 敏感性面板的收尾 ---------- */
  this.sensFoot = function(sens, top){
    if (top && top.flip){
      return '一次只动一个假设，其余保持现状，用的是同一套算法重算。把「' + top.label + '」推到另一头，最可能的路会换人——这是这次最该先去核实的一项。';
    }
    return '一次只动一个假设，其余保持现状，用的是同一套算法重算。把几个假设都推到头，结论也没翻盘——这看的是稳不稳，不是新的预测。';
  };

  /* ---------- 内核透视的开场 ---------- */
  this.insightLead = function(result){
    var a = result && result.analysis;
    if (!a) return '';
    return lead(a, 'ins') + '这一节的每个数字，都是按你原话里的线索推的，不是套话。';
  };
}

/* ============================================================
   维度分诊：这一节这次值不值得展开
   输出每个板块的 score / reason / quiet；报告与概率永远不静默
   ============================================================ */
function Triage(){

  function clean(s){
    return String(s == null ? '' : s).replace(/[。．.！!？?；;，,\s]+$/g, '');
  }

  function dimsTop(risk){
    var out = { key:'', name:'—', v:0 };
    if (!risk || !risk.dims) return out;
    var dims = (typeof NLData !== 'undefined' && NLData.RISK_DIMS) ? NLData.RISK_DIMS : {};
    Object.keys(risk.dims).forEach(function(k){
      if (risk.dims[k] > out.v){
        out = { key:k, name:(dims[k] && dims[k].name) || k, v:risk.dims[k] };
      }
    });
    return out;
  }

  this.build = function(result, sc, sens){
    if (!result || !result.analysis || !result.prob) return null;
    var a = result.analysis, p = result.prob;
    var paths = result.paths || [], risks = result.risks || [];
    var best = paths[p.bestIdx] || paths[0] || {};
    var bestRisk = risks[p.bestIdx] || risks[0];
    var top = dimsTop(bestRisk);

    // 概率被你的描述挪动的最大幅度
    var shift = 0;
    paths.forEach(function(x, i){
      if (p.priors && p.posteriors){
        shift = Math.max(shift, Math.abs((p.posteriors[i] || 0) - (p.priors[i] || 0)));
      }
    });
    shift = Math.round(shift * 10) / 10;

    // 你最在意、权重被抬高最多的维度
    var heavy = '';
    var w = a.weights || {};
    Object.keys(w).forEach(function(k){
      if (!heavy && w[k] > 1.2){
        heavy = ((typeof NLData !== 'undefined' && NLData.RISK_DIMS && NLData.RISK_DIMS[k]) ?
          NLData.RISK_DIMS[k].name : k);
      }
    });

    var reasons = (best.affinity && best.affinity.reasons) || [];
    var down = null;
    (sc && sc.scenarios ? sc.scenarios : []).forEach(function(s){ if (s.key === 'down') down = s; });
    var frag = sc ? Math.round(sc.fragility * 100) : 0;
    var sensTop = sens && sens.rows ? sens.rows[0] : null;

    var items = [];
    function add(key, id, label, score, reason, quietReason){
      items.push({ key:key, id:id, label:label, score:Math.round(score), reason:reason, quietReason:quietReason });
    }

    add('report', 'secReport', '报告', 100,
      '整份推演从这一节开始，先看它再往下翻。', '');

    add('prob', 'secProb', '概率', 92,
      shift >= 6 ? ('你的描述最多把概率挪了 ' + shift + ' 个点，灰条和亮条值得对着看。')
                 : ('修正不大（最多 ' + shift + ' 个点），扫一眼谁高谁低就够。'), '');

    add('scenario', 'secScenario', '情景', 40 + (frag / 100) * 45 + (a.urgency === 'high' ? 15 : 0),
      down ? ('脆弱度 ' + frag + '%，悲观那格占 ' + down.p + '%，值得先看最坏会坏到哪。')
           : '乐观、中性、悲观三份剧本，先看最坏那格。',
      '脆弱度只有 ' + frag + '%，最坏那格不重，先收着，想看再展开。');

    add('chain', 'secChain', '推演', 45 + (reasons.length ? 25 : 0) + (best.prior !== best.p ? 20 : 0) + (a.urgency === 'high' ? 10 : 0),
      reasons.length ? ('因为' + clean(reasons[0]) + '，这条路值得往后推两步。')
                     : '四步往后推，看看哪一步开始定型。',
      '这次没有哪条路被明显修正，四步流程比较常规，先不铺开。');

    add('radar', 'secRadar', '风险', 30 + top.v * 12 + (heavy ? 8 : 0),
      '六维里最吃紧的是「' + top.name + '」（' + (Math.round(top.v * 10) / 10) + '/5）' +
        (heavy ? '，也正好是你最在意的「' + heavy + '」' : '') + '。',
      '六项都在中低位，没有哪一维特别吃紧，先不摆雷达。');

    add('signals', 'secSignals', '清单', 50 + (a.urgency === 'high' ? 25 : a.urgency === 'medium' ? 15 : 0) +
        (a.emotion.intensity > 0.3 ? 8 : 0) + (a.specificity || 0) * 8,
      a.urgency === 'high' ? '时间紧，今天那一件先落地，别一次铺开。'
                           : '今天能做的三件 + 该盯的信号，勾选会存在本机。',
      '这次没有明显的时间压力，清单比较常规，先收着。');

    add('sens', 'secSens', '敏感性', 40 + (sensTop ? (sensTop.flip ? 45 : Math.min(25, sensTop.swing || 0)) : 0),
      sensTop && sensTop.flip
        ? ('把「' + sensTop.label + '」推到另一头，最可能的路会换人——这是最该先去核实的一项。')
        : sensTop ? ('「' + sensTop.label + '」一动，概率会挪 ' + sensTop.swing + ' 个点，结论整体没翻盘。')
                  : '看看哪个假设一动，结论就变。',
      '四个假设推到头结论也不翻盘，比较稳，先不展开。');

    add('insight', 'secInsight', '内核', 45 + (a.specificity || 0) * 20 +
        (a.patterns && a.patterns.length ? 8 : 0) + ((a.hasMoney || a.hasTime) ? 8 : 0),
      '你的描述够具体（数字或情境对得上），四步拆开看还算有料。',
      '这次线索偏少，算路拆开和一般经验差不多；想较真再展开。');

    // 分诊：至多收 2 节，且只收分数明显偏低的；报告与概率永远不静默
    var quietCandidates = items.filter(function(x){
      return x.key !== 'report' && x.key !== 'prob' && x.score < 58;
    }).sort(function(x, y){ return x.score - y.score; });

    var quietMap = {};
    quietCandidates.slice(0, 2).forEach(function(x){ quietMap[x.key] = true; });

    var map = {};
    items.forEach(function(x){
      x.quiet = !!quietMap[x.key];
      x.reason = x.quiet ? x.quietReason : x.reason;
      delete x.quietReason;
      map[x.key] = x;
    });

    return { list: items, map: map };
  };
}
