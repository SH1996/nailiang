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
  /* ---------- 几条路先后的引导语（人话，不提先验后验） ---------- */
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
        h + '让几条路的先后动了位置：最多挪了 ' + n + ' 个点，值得对照下面的数字看看。',
        '和这类事通常的情况相比，' + lead(a, 'prob2') + '有几条路最多挪了 ' + n + ' 个点。'
      ], key);
    }
    if (n === 0){
      if (a.hasMoney || a.hasTime){
        return pick([
          '你给的数字已经算进去了，但这次没有哪条路因此被抬高或压低，先后和这类事通常的情况一样。',
          h ? (lead(a, 'prob') + '几条路的先后没有变化，还是按这类事通常的情况排。') : '几条路的先后和这类事通常的情况一样。'
        ], key);
      }
      return pick([
        '几条路的先后和这类事通常的情况一样。补一个具体数字或时间，排序才可能变。',
        '这次几条路一条都没挪——你写的还落在常见情形里。'
      ], key);
    }
    return pick([
      h + '让先后有了一点变化，最多 ' + n + ' 个点，不用太较真。',
      '和这类事通常的情况比，先后只有一点不同——情况不算反常。'
    ], key);
  };

  /* ---------- 六维雷达的引导语 ---------- */
  /* ---------- 代价雷达的引导语（不报 x/5） ---------- */
  this.radarHint = function(result, focusIdx){
    var risks = result.risks || [];
    var r = risks[focusIdx] || risks[0];
    var a = result.analysis;
    if (!r || !r.dims) return '越靠外，说明在这方面要付的代价越大。';
    var dims = (typeof NLData !== 'undefined' && NLData.RISK_DIMS) ? NLData.RISK_DIMS : {};
    var topKey = '', topVal = -1;
    Object.keys(r.dims).forEach(function(k){
      if (r.dims[k] > topVal){ topVal = r.dims[k]; topKey = k; }
    });
    var topName = (dims[topKey] && dims[topKey].name) || topKey || '—';
    var key = a.question + '|radar|' + focusIdx;
    if (topVal >= 3.5){
      return pick([
        '这条路最容易吃亏的地方是「' + topName + '」，最该先给它留点余量。',
        lead(a, 'radar') + '这条路最吃紧的是「' + topName + '」，最可能先在这里出问题。'
      ], key);
    }
    if (topVal >= 2.5){
      return pick([
        '最要留意的是「' + topName + '」，还没到警戒线，但值得留点余地。',
        lead(a, 'radar') + '这条路里「' + topName + '」最吃紧，值得提前准备一下。'
      ], key);
    }
    return pick([
      lead(a, 'radar') + '这条路的代价都不大，最高的是「' + topName + '」，没有哪一项特别吃紧。',
      '这条路各面的代价都不大（最紧的是「' + topName + '」），换一条路，形状会跟着变。'
    ], key);
  };

  /* ---------- 三情景面板的引导语 ---------- */
  this.scenarioHint = function(sc, result){
    var a = result ? result.analysis : null;
    var d = 0; (sc.scenarios || []).forEach(function(s){ if (s.key === 'down') d = s.p; });
    var head = d >= 30 ? '三种局面都摆出来了，最坏的那种很可能发生，先看看你受不受得了。'
      : d <= 15 ? '三种局面都摆出来了，最坏的那种不太会发生，但也不是零。'
      : '三种局面都摆出来了，先看看最坏的那种你受不受得了。';
    return a ? (lead(a, 'scen') + head) : head;
  };

  /* ---------- 清单面板的引导语 ---------- */
  this.signalHint = function(result){
    var a = result && result.analysis;
    if (!a) return '今天先做一件，之后每 7 天看一眼这几条信号。';
    var key = a.question + '|sig';
    if (a.urgency === 'high'){
      return pick([
        '时间紧，今天先做第一件，别一次铺开。' + lead(a, 'sig') + '这几条信号每两天对一次。',
        '这件事拖不起：' + lead(a, 'sig') + '今天先走出一步，接下来几天盯着这几条信号。'
      ], key);
    }
    if (a.emotion.tone === 'negative' && a.emotion.intensity > 0.3){
      return pick([
        '情绪还在头上时，别把三件事一次做完。' + lead(a, 'sig') + '先挑最小的一件，做完再看下一步。',
        '先把节奏稳住：' + lead(a, 'sig') + '今天只做一件，信号每 7 天看一次。'
      ], key);
    }
    return pick([
      '今天先做一件，之后每 7 天看一眼这几条信号。',
      lead(a, 'sig') + '三件事不用今天全做完，先做第一件；信号每 7 天看一次。'
    ], key);
  };

  /* ---------- 敏感性面板的收尾 ---------- */
  this.sensFoot = function(sens, top){
    if (top && top.flip){
      return '一次只动一件事，其余保持不变。把「' + top.label + '」推到另一头，答案就会换——这是这次最该先去弄清楚的一件事。';
    }
    return '一次只动一件事，其余保持不变。几件事推到头答案也没变——说明这次结论比较稳，不是一个新的预测。';
  };

  /* ---------- 内核透视的开场 ---------- */
  this.insightLead = function(result){
    var a = result && result.analysis;
    if (!a) return '';
    return lead(a, 'ins') + '这一节说的都是按你原话里的线索推出来的，不是套话。';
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

    add('report', 'secReport', '看全局', 100,
      '几条路各是什么、这一步怎么走，都在这里。', '');

    add('prob', 'secProb', '比先后', 92,
      shift >= 6 ? ('你写的细节让几条路的先后动了，最多 ' + shift + ' 个点。')
                 : '先看哪条路排在最前面。', '');

    add('scenario', 'secScenario', '最好的情况', 40 + (frag / 100) * 45 + (a.urgency === 'high' ? 15 : 0),
      down ? ('最坏的那种' + (down.p >= 30 ? '很可能发生' : down.p >= 15 ? '有可能发生' : '不太会发生') + '，先看看它会坏到哪。')
           : '顺利、不温不火、不顺，三种都摆出来了。',
      '最坏的那种不太可能发生，想看再展开。');

    add('chain', 'secChain', '往后看几步', 100,
      '一步出去会分出三种情况，每种情况该怎么办都写好了。', '');

    add('radar', 'secRadar', '代价', 30 + top.v * 12 + (heavy ? 8 : 0),
      '这条路最吃亏的地方是「' + top.name + '」' +
        (heavy ? '，也正是你最在意的' : '') + '。',
      '各项代价都不大，想看再展开。');

    add('signals', 'secSignals', '做什么', 50 + (a.urgency === 'high' ? 25 : a.urgency === 'medium' ? 15 : 0) +
        (a.emotion.intensity > 0.3 ? 8 : 0) + (a.specificity || 0) * 8,
      a.urgency === 'high' ? '时间紧，今天先做第一件。'
                           : '今天做三件，之后盯住两条信号。',
      '清单和一般情况差不多，想看再展开。');

    add('sens', 'secSens', '什么会改变答案', 40 + (sensTop ? (sensTop.flip ? 45 : Math.min(25, sensTop.swing || 0)) : 0),
      sensTop && sensTop.flip
        ? ('「' + sensTop.label + '」一变，答案就跟着变——这是最该先弄清楚的一件事。')
        : sensTop ? ('「' + sensTop.label + '」变了，答案也不会变。')
                  : '看看哪件事一变，答案就变。',
      '不管哪件事变，答案都不变，想看再展开。');

    add('insight', 'secInsight', '怎么想出来的', 45 + (a.specificity || 0) * 20 +
        (a.patterns && a.patterns.length ? 8 : 0) + ((a.hasMoney || a.hasTime) ? 8 : 0),
      '几步讲清这个结论是怎么来的。',
      '想较真的话，可以看看它是怎么推的。');

    // 分诊：至多收 2 节，且只收分数明显偏低的；报告与概率永远不静默
    var quietCandidates = items.filter(function(x){
      /* 报告、概率、往后几步、今天做什么 这四节永远不收起：
         用户最需要的就是「现在做什么」，不能因为分数低就藏起来 */
      return x.key !== 'report' && x.key !== 'prob' && x.key !== 'chain' && x.key !== 'signals' && x.score < 58;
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
