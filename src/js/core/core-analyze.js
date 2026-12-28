/* ===== scripts/core-analyze.js ===== */
/* ============================================================
   耐良内核 · 模块 2：问题解析器
   领域分类 / 案例模式匹配 / 情绪图谱 / 规则引擎 / 因子抽取
   ============================================================ */

function QuestionAnalyzer(seg){
  var syntaxEngine = (typeof Syntax === 'function') ? new Syntax() : null;
  // 预先展开情绪词典
  var emoMap = Object.create(null);
  var elines = NLData.EMOTION_RAW.split('\n');
  for (var i = 0; i < elines.length; i++){
    var p = elines[i].split('|');
    if (p.length < 3) continue;
    var val = parseInt(p[1], 10) || 0;
    var inten = parseInt(p[2], 10) || 1;
    // 重复词取更强的那条
    if (!emoMap[p[0]] || Math.abs(val) * inten > Math.abs(emoMap[p[0]].val) * emoMap[p[0]].int){
      emoMap[p[0]] = { val: val, int: inten };
    }
  }

  // 预先展开同义词 → 标准词映射
  var synMap = Object.create(null);
  NLData.SYNONYM_GROUPS.forEach(function(group){
    for (var k = 1; k < group.length; k++) synMap[group[k]] = group[0];
  });

  function hit(text, tokens, word){
    if (!word) return false;
    return text.indexOf(word) !== -1 || tokens[word] !== undefined;
  }

  // 归一化因子到合理区间
  function clamp(v, lo, hi){ return Math.max(lo, Math.min(hi, v)); }

  this.analyze = function(question){
    var text = String(question || '').trim();
    var tokens = seg.tokens(text);
    var segList = seg.segment(text);
    var ents = seg.entities(text);

    /* ---- 1. 领域评分 ---- */
    var scores = Object.create(null);
    var domainKeys = Object.keys(NLData.DOMAINS);
    domainKeys.forEach(function(domain){
      var d = NLData.DOMAINS[domain];
      var sc = 0, hits = [];
      for (var i = 0; i < d.kw.length; i++){
        var kw = d.kw[i];
        if (hit(text, tokens, kw)){
          sc += kw.length >= 3 ? 2 : 1;
          hits.push(kw);
        }
      }
      scores[domain] = { score: sc, hits: hits };
    });

    /* ---- 2. 同义词归一后补充打分 ---- */
    Object.keys(synMap).forEach(function(syn){
      if (hit(text, tokens, syn)){
        var std = synMap[syn];
        domainKeys.forEach(function(domain){
          if (NLData.DOMAINS[domain].kw.indexOf(std) !== -1){
            scores[domain].score += 0.5;
          }
        });
      }
    });

    /* ---- 3. 案例模式 ---- */
    var patterns = [];
    NLData.CASE_PATTERNS.forEach(function(cp){
      var h = 0;
      for (var i = 0; i < cp.keys.length; i++){
        if (hit(text, tokens, cp.keys[i])) h++;
      }
      if (h >= 2){
        if (scores[cp.domain]) scores[cp.domain].score += cp.boost * (h / cp.keys.length);
        patterns.push({ name: cp.name, match: h, hint: cp.hint, domain: cp.domain });
      }
    });

    /* ---- 4. 选主/次领域 ---- */
    var ranked = domainKeys.slice().sort(function(a, b){
      return scores[b].score - scores[a].score;
    });
    var primary = ranked[0];
    var maxScore = scores[primary].score;
    if (maxScore <= 0){
      primary = 'general';
      scores.general.score = 1;
      ranked = domainKeys.slice().sort(function(a, b){ return scores[b].score - scores[a].score; });
    }
    var secondary = ranked[1];
    var domainConfidence = clamp(maxScore / 12, 0.15, 1);

    /* ---- 5. 情绪图谱 ---- */
    var emoScore = 0, emoHits = [];
    var dominant = { val: 0, int: 0, word: '' };
    Object.keys(emoMap).forEach(function(w){
      if (hit(text, tokens, w)){
        var e = emoMap[w];
        var s = Math.abs(e.val) * e.int;
        emoScore += e.val * e.int;
        emoHits.push({ word: w, val: e.val, int: e.int });
        if (s > Math.abs(dominant.val) * dominant.int){
          dominant = { val: e.val, int: e.int, word: w };
        }
      }
    });
    var emoTone = emoScore <= -3 ? 'negative' : emoScore >= 3 ? 'positive' : 'neutral';
    var emoIntensity = clamp(Math.abs(emoScore) / 18, 0, 1);

    // 安抚策略：按词典顺序匹配，空 match 为兜底
    var strategy = NLData.CALM_STRATEGIES[NLData.CALM_STRATEGIES.length - 1].text;
    for (var si = 0; si < NLData.CALM_STRATEGIES.length; si++){
      var st = NLData.CALM_STRATEGIES[si];
      if (!st.match.length) continue;
      var matched = false;
      for (var mi = 0; mi < st.match.length; mi++){
        if (hit(text, tokens, st.match[mi])) { matched = true; break; }
      }
      if (matched){ strategy = st.text; break; }
    }

    /* ---- 6. 规则引擎 ---- */
    var defaults = {
      urgency:0, reversibility:0, riskUp:0, finWeight:0, emoWeight:0,
      timeWeight:0, oppWeight:0, relWeight:0, infoWeight:0, biasCheck:0,
      pattern:0, deadline:0, support:0, transfer:0, evidence:0,
      buffer:0, compare:0, regret:0, calmFirst:0, existing:0, partner:0
    };
    var factors = Object.create(null);
    Object.keys(defaults).forEach(function(k){ factors[k] = defaults[k]; });
    var triggered = [];

    function isNegated(word){
      var idx = text.indexOf(word);
      if (idx < 0) return false;
      var prefix = text.slice(Math.max(0, idx - 5), idx);
      return /没有|没|无|缺乏|不足|不是|非|缺|少了/.test(prefix);
    }

    NLData.RULES.forEach(function(rule){
      var h = 0, neg = 0;
      for (var i = 0; i < rule.when.length; i++){
        var w = rule.when[i];
        if (hit(text, tokens, w)){
          if (isNegated(w)) neg++; else h++;
        }
      }
      if (h > 0){
        var scale = clamp(h / Math.max(1, rule.when.length - 1), 0.6, 1.6);
        Object.keys(rule.effect).forEach(function(k){
          if (factors[k] !== undefined) factors[k] += rule.effect[k] * scale;
        });
        triggered.push({ id: rule.id, note: rule.note, hits: h });
      } else if (neg > 0){
        // 否定语境：规则效果反向并折减，避免把「没有客户」误判成「有客户资源」
        var nscale = clamp(neg / Math.max(1, rule.when.length - 1), 0.6, 1.6) * 0.7;
        Object.keys(rule.effect).forEach(function(k){
          if (factors[k] !== undefined) factors[k] -= rule.effect[k] * nscale;
        });
        triggered.push({ id: rule.id + '_neg', note: '否定语境：' + rule.note, hits: neg, negated: true });
      }
    });

    // 情绪强度也影响 emoWeight 与 calmFirst
    if (emoTone === 'negative'){
      factors.emoWeight += emoIntensity * 2;
      if (emoIntensity > 0.5) factors.calmFirst += 1;
    }

    /* ---- 7. 派生指标 ---- */
    var urgencyLevel = factors.urgency >= 1.6 ? 'high' : factors.urgency >= 0.6 ? 'medium' : 'low';
    var revDifficulty = factors.reversibility > 0 ? 'high' : factors.reversibility < 0 ? 'low' : 'medium';
    var specificity = clamp((ents.length * 0.8 + (/\d/.test(text) ? 1 : 0)) / 4, 0, 1);
    var hasMoney = ents.some(function(e){ return e.type === 'money'; });
    var hasTime = ents.some(function(e){ return e.type === 'time'; });
    var subjectivity = (text.match(/我|我们|自己|我的/g) || []).length;

    /* ---- 7.5 问法分型：不同问法摆不同的路 ---- */
    var syn = syntaxEngine ? syntaxEngine.detect(text) : { kind:'binary', label:'要不要做', hint:'', left:'', right:'', topic:'' };
    if (syn.kind === 'diagnose' && NLData.DOMAINS.diagnose){
      // 「为什么/怎么才能」不是要不要的选择题：换到找原因的路径，别硬套搬迁/辞职模板
      primary = 'diagnose';
      domainConfidence = Math.max(domainConfidence, 0.55);
    }
    var pathSet = null;
    if (syn.kind === 'choice' && syn.left && syn.right && typeof NLData.makeChoicePaths === 'function'){
      pathSet = NLData.makeChoicePaths(syn.left, syn.right);
    } else if (syn.kind === 'howmuch' && NLData.HOWMUCH_PATHS){
      pathSet = NLData.HOWMUCH_PATHS;
    }

    /* ---- 8. 权重向量（供概率引擎使用） ---- */
    var weights = {
      fin: clamp(1 + factors.finWeight * 0.5 - factors.buffer * 0.3, 0.4, 2.5),
      emo: clamp(1 + factors.emoWeight * 0.5 + factors.support * -0.25, 0.4, 2.5),
      tim: clamp(1 + factors.timeWeight * 0.5, 0.4, 2.5),
      opp: clamp(1 + factors.oppWeight * 0.4 + factors.compare * 0.25, 0.4, 2.5),
      rev: clamp(1 + factors.reversibility * 0.35 + factors.riskUp * 0.25, 0.4, 2.5),
      rel: clamp(1 + factors.relWeight * 0.5, 0.4, 2.5)
    };

    return {
      question: text,
      tokens: segList,
      tokenSet: tokens,
      entities: ents,
      domain: primary,
      domainName: NLData.DOMAINS[primary].name,
      secondary: secondary,
      secondaryName: NLData.DOMAINS[secondary] ? NLData.DOMAINS[secondary].name : '',
      domainScores: scores,
      domainConfidence: domainConfidence,
      patterns: patterns,
      emotion: {
        score: emoScore,
        tone: emoTone,
        intensity: emoIntensity,
        dominant: dominant,
        hits: emoHits,
        strategy: strategy
      },
      factors: factors,
      weights: weights,
      urgency: urgencyLevel,
      reversibility: revDifficulty,
      specificity: specificity,
      subjectivity: subjectivity,
      hasMoney: hasMoney,
      hasTime: hasTime,
      rules: triggered,
      syntax: syn,
      pathSet: pathSet,
      length: text.length
    };
  };
}
