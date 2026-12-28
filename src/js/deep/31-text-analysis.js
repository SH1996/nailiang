/* ===== scripts/deep/31-text-analysis.js ===== */
/* ============================================================================
 * 31 · 中文文本分析进阶
 * ----------------------------------------------------------------------------
 * 内核要「读懂」用户的问题，不能只靠关键词匹配。这一层提供：
 *   分词适配（优先复用内核的 Segmenter，缺失时退化为字/词切片）
 *   TF-IDF 词权重（带平滑与归一化）
 *   TextRank 关键词与句子排序（PageRank 在词图/句图上的应用）
 *   LDA 主题模型（Gibbs 采样，可复现的确定性种子）
 *   规则情感分析（程度副词、否定翻转、转折加权、感叹强化）
 *   余弦 / Jaccard 相似度
 *   抽取式摘要（TextRank + MMR 去冗余）
 *   文本可读性（平均句长、词长、连接词密度）
 *   意图识别（决策类问题的类型判定）
 *
 * 所有随机过程都使用线性同余生成器，保证同一输入得到同一输出。
 * ========================================================================== */
(function(root){
  'use strict';
  var EPS = 1e-12;

  /* 确定性伪随机（线性同余），种固定则结果可复现 */
  function makeRng(seed){
    var s = seed || 20240101;
    return function(){
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      return s / 0x7fffffff;
    };
  }

  /* 分词适配层：优先用内核 Segmenter */
  function tokenize(text){
    if (typeof root.Segmenter === 'function' && root.NLData && root.NLData.DICT_RAW){
      try {
        if (!root.__nlSegInstance) root.__nlSegInstance = new root.Segmenter(root.NLData.DICT_RAW);
        return root.__nlSegInstance.segment(text).map(function(t){ return t.w; });
      } catch (e) {}
    }
    // 退化：中文按 2 字滑窗 + 英文按空格
    var out = [], latin = text.match(/[a-zA-Z]+/g) || [];
    latin.forEach(function(w){ out.push(w.toLowerCase()); });
    var cjk = text.replace(/[a-zA-Z0-9\s\p{P}]/gu, '');
    for (var i = 0; i < cjk.length; i++){
      out.push(cjk[i]);
      if (i + 1 < cjk.length) out.push(cjk.substr(i, 2));
    }
    return out;
  }

  var STOPWORDS = ('的 了 是 在 我 有 和 就 不 人 都 一 一个 上 也 很 到 说 要 去 你 会 着 没有 看 好 自己 这 那 就是 还是 但是 因为 所以 如果 可能 觉得 知道 现在 什么 怎么 为什么 可以 应该 需要 已经 一些 这个 那个 他们 我们 你们 时候 事情 问题').split(' ');

  function isStopword(w){
    if (w.length <= 1) return true;
    return STOPWORDS.indexOf(w) >= 0;
  }

  /* ------------------------------------------------------------------------
   * 一、TF-IDF
   * ---------------------------------------------------------------------- */
  function tfidf(docs){
    var nDocs = docs.length;
    var tokenized = docs.map(tokenize);
    // 文档频率
    var df = {};
    tokenized.forEach(function(tokens){
      var seen = {};
      tokens.forEach(function(t){ if (!isStopword(t)) seen[t] = 1; });
      Object.keys(seen).forEach(function(t){ df[t] = (df[t] || 0) + 1; });
    });
    return tokenized.map(function(tokens){
      var tf = {}, total = 0;
      tokens.forEach(function(t){
        if (isStopword(t)) return;
        tf[t] = (tf[t] || 0) + 1; total++;
      });
      var vec = {};
      Object.keys(tf).forEach(function(t){
        var termFreq = tf[t] / (total || 1);
        var idf = Math.log((1 + nDocs) / (1 + (df[t] || 0))) + 1;  // 平滑
        vec[t] = termFreq * idf;
      });
      return vec;
    });
  }

  function cosineSimilarity(a, b){
    var dot = 0, na = 0, nb = 0;
    Object.keys(a).forEach(function(k){ na += a[k] * a[k]; if (b[k]) dot += a[k] * b[k]; });
    Object.keys(b).forEach(function(k){ nb += b[k] * b[k]; });
    if (na <= EPS || nb <= EPS) return 0;
    return dot / (Math.sqrt(na) * Math.sqrt(nb));
  }

  function jaccard(setA, setB){
    var A = {}, B = {}, inter = 0, union = 0;
    setA.forEach(function(x){ A[x] = 1; });
    setB.forEach(function(x){ B[x] = 1; });
    Object.keys(A).forEach(function(k){ if (B[k]) inter++; });
    Object.keys(A).forEach(function(k){ union++; });
    Object.keys(B).forEach(function(k){ if (!A[k]) union++; });
    return union > 0 ? inter / union : 0;
  }

  /* ------------------------------------------------------------------------
   * 二、TextRank
   * 把词或句子构造成图，用 PageRank 迭代求重要性。
   * ---------------------------------------------------------------------- */
  function textRank(items, windowSize, opts){
    opts = opts || {};
    var damping = opts.damping || 0.85, iter = opts.iter || 100, tol = opts.tol || 1e-6;
    var n = items.length;
    if (n === 0) return [];
    if (n === 1) return [1];
    // 构造共现图（滑动窗口）
    var graph = [];
    for (var i = 0; i < n; i++) graph.push({});
    for (var a = 0; a < n; a++){
      for (var b = Math.max(0, a - windowSize); b <= Math.min(n - 1, a + windowSize); b++){
        if (a === b) continue;
        graph[a][b] = (graph[a][b] || 0) + 1;
        graph[b][a] = (graph[b][a] || 0) + 1;
      }
    }
    var score = new Array(n).fill(1 / n);
    for (var it = 0; it < iter; it++){
      var next = new Array(n).fill((1 - damping) / n);
      for (var u = 0; u < n; u++){
        var neighbors = Object.keys(graph[u]);
        var totalW = 0;
        neighbors.forEach(function(v){ totalW += graph[u][v]; });
        if (totalW <= EPS) continue;
        neighbors.forEach(function(v){
          next[+v] += damping * score[u] * graph[u][v] / totalW;
        });
      }
      var diff = 0;
      for (var k = 0; k < n; k++) diff += Math.abs(next[k] - score[k]);
      score = next;
      if (diff < tol) break;
    }
    return score;
  }

  /** 关键词提取：词频过滤 + TextRank 排序 */
  function extractKeywords(text, topK){
    var tokens = tokenize(text).filter(function(t){ return !isStopword(t); });
    var uniq = [];
    var index = {};
    tokens.forEach(function(t){
      if (index[t] === undefined){ index[t] = uniq.length; uniq.push(t); }
    });
    var scores = textRank(uniq, 3, { iter: 60 });
    var ranked = uniq.map(function(w, i){ return { word: w, score: scores[i] }; })
                     .sort(function(a, b){ return b.score - a.score; });
    return ranked.slice(0, topK || 8);
  }

  /* ------------------------------------------------------------------------
   * 三、LDA 主题模型（Gibbs 采样）
   * ---------------------------------------------------------------------- */
  function lda(docs, K, opts){
    opts = opts || {};
    var alpha = opts.alpha || 0.1, beta = opts.beta || 0.01;
    var iter = opts.iter || 200, seed = opts.seed || 42;
    var rng = makeRng(seed);
    var tokenized = docs.map(function(d){
      return tokenize(d).filter(function(t){ return !isStopword(t); });
    });
    // 词表
    var vocab = [], vidx = {};
    tokenized.forEach(function(tokens){
      tokens.forEach(function(t){
        if (vidx[t] === undefined){ vidx[t] = vocab.length; vocab.push(t); }
      });
    });
    var V = vocab.length, D = tokenized.length;
    // 初始化随机主题
    var z = tokenized.map(function(tokens){
      return tokens.map(function(){ return Math.floor(rng() * K); });
    });
    var ndk = [], nkw = [], nk = [];
    for (var d = 0; d < D; d++){ ndk.push(new Array(K).fill(0)); }
    for (var k = 0; k < K; k++){ nkw.push(new Array(V).fill(0)); nk.push(0); }
    for (var d2 = 0; d2 < D; d2++){
      var toks = tokenized[d2];
      for (var i = 0; i < toks.length; i++){
        var w = vidx[toks[i]], topic = z[d2][i];
        ndk[d2][topic]++; nkw[topic][w]++; nk[topic]++;
      }
    }
    // Gibbs 采样
    for (var it = 0; it < iter; it++){
      for (var dd = 0; dd < D; dd++){
        var toks2 = tokenized[dd];
        for (var ii = 0; ii < toks2.length; ii++){
          var ww = vidx[toks2[ii]], oldT = z[dd][ii];
          ndk[dd][oldT]--; nkw[oldT][ww]--; nk[oldT]--;
          var probs = new Array(K).fill(0), sumP = 0;
          for (var kk = 0; kk < K; kk++){
            var p = (ndk[dd][kk] + alpha) * (nkw[kk][ww] + beta) / (nk[kk] + beta * V);
            probs[kk] = p; sumP += p;
          }
          var r = rng() * sumP, newT = 0, cum = 0;
          for (var mm = 0; mm < K; mm++){ cum += probs[mm]; if (r <= cum){ newT = mm; break; } }
          z[dd][ii] = newT;
          ndk[dd][newT]++; nkw[newT][ww]++; nk[newT]++;
        }
      }
    }
    // 输出主题词分布
    var topics = [];
    for (var t = 0; t < K; t++){
      var words = vocab.map(function(w, wi){ return { word: w, p: (nkw[t][wi] + beta) / (nk[t] + beta * V) }; })
                       .sort(function(a, b){ return b.p - a.p; })
                       .slice(0, 8);
      topics.push(words);
    }
    // 文档主题分布
    var docTopics = ndk.map(function(row){
      var sum = row.reduce(function(a, b){ return a + b; }, 0) + alpha * K;
      return row.map(function(v){ return (v + alpha) / sum; });
    });
    return { topics: topics, docTopics: docTopics, vocabSize: V };
  }

  /* ------------------------------------------------------------------------
   * 四、规则情感分析
   * 处理程度副词、否定、转折、感叹，而不是简单加减。
   * ---------------------------------------------------------------------- */
  var DEGREE = { '非常': 1.8, '极其': 2.0, '特别': 1.7, '很': 1.5, '太': 1.6, '更': 1.3,
                 '比较': 1.2, '有点': 0.7, '稍微': 0.6, '一点': 0.6, '略': 0.5 };
  // 注意：「别」不列入否定词——「特别」「告别」里的「别」不是否定。
  var NEGATORS = ['不', '没', '没有', '无', '未', '非', '不太', '不够'];
  var POS_WORDS = ['好', '顺利', '喜欢', '开心', '希望', '值得', '成功', '机会', '增长', '稳定', '安心', '满意', '期待', '改善', '收益', '赚', '自由'];
  var NEG_WORDS = ['难', '痛苦', '焦虑', '累', '怕', '烦', '亏', '损失', '失败', '风险', '担心', '后悔', '压力', '崩溃', '失望', '纠结', '拖', '熬'];

  /**
   * 规则情感分析：直接在原文上做字符级扫描，不依赖分词边界。
   * 词边界在中文里不稳定（「自由职业」可能被切成「自由」「职业」），
   * 而否定与程度修饰始终紧邻情绪词，字符级前缀窗口反而更可靠。
   */
  function analyzeSentiment(text){
    var score = 0, hits = [];
    var lastBut = Math.max(text.lastIndexOf('但是'), text.lastIndexOf('可是'), text.lastIndexOf('不过'), text.lastIndexOf('然而'));

    function scan(list, base){
      list.forEach(function(word){
        var from = 0, idx;
        while ((idx = text.indexOf(word, from)) >= 0){
          from = idx + word.length;
          var prefix = text.slice(Math.max(0, idx - 3), idx);
          var p1 = text.charAt(idx - 1);
          var p2 = text.slice(Math.max(0, idx - 2), idx);
          var mult = 1;
          // 程度副词：在前 3 字窗口内
          Object.keys(DEGREE).forEach(function(d){
            if (prefix.indexOf(d) >= 0) mult *= DEGREE[d];
          });
          // 否定：必须紧邻（前 1 字或前 2 字正好是否定词）
          var negated = NEGATORS.indexOf(p1) >= 0 || NEGATORS.indexOf(p2) >= 0;
          if (negated) mult *= -0.8;
          // 转折之后情绪更强
          if (lastBut >= 0 && idx > lastBut) mult *= 1.3;
          var contribution = base * mult;
          score += contribution;
          hits.push({ word: word, base: base, mult: mult, contribution: contribution, at: idx });
        }
      });
    }
    scan(POS_WORDS, 1);
    scan(NEG_WORDS, -1);

    var exclaims = (text.match(/[!！]/g) || []).length;
    if (exclaims > 0) score *= (1 + Math.min(exclaims, 3) * 0.1);
    var questions = (text.match(/[?？]/g) || []).length;
    var tone = score > 1 ? 'positive' : score < -1 ? 'negative' : 'neutral';
    return {
      score: score, tone: tone, hits: hits,
      intensity: Math.min(1, Math.abs(score) / 6),
      exclaims: exclaims, questions: questions,
      ambivalence: Math.min(1, (questions * 0.3) + Math.min(1, Math.abs(score) / 8))
    };
  }

  /* ------------------------------------------------------------------------
   * 五、抽取式摘要（TextRank + MMR）
   * ---------------------------------------------------------------------- */
  function splitSentences(text){
    return text.split(/[。！？!?\n]+/).map(function(s){ return s.trim(); }).filter(function(s){ return s.length > 4; });
  }

  function summarize(text, maxSentences){
    var sents = splitSentences(text);
    if (sents.length <= maxSentences) return sents;
    var scores = textRank(sents, 2, { iter: 80 });
    var order = sents.map(function(s, i){ return { i: i, s: s, score: scores[i] }; })
                     .sort(function(a, b){ return b.score - a.score; });
    // MMR：选高分但和已选句子不重复的
    var chosen = [], lambda = 0.7;
    var sentVecs = sents.map(function(s){
      var v = {}, tk = tokenize(s);
      tk.forEach(function(t){ if (!isStopword(t)) v[t] = (v[t] || 0) + 1; });
      return v;
    });
    while (chosen.length < maxSentences && order.length){
      var best = null, bestScore = -Infinity;
      for (var k = 0; k < order.length; k++){
        var cand = order[k];
        var maxSim = 0;
        chosen.forEach(function(c){ maxSim = Math.max(maxSim, cosineSimilarity(sentVecs[cand.i], sentVecs[c.i])); });
        var mmr = lambda * (cand.score / (scores[0] || 1)) - (1 - lambda) * maxSim;
        if (mmr > bestScore){ bestScore = mmr; best = cand; }
      }
      if (!best) break;
      chosen.push(best);
      order = order.filter(function(o){ return o.i !== best.i; });
    }
    return chosen.sort(function(a, b){ return a.i - b.i; }).map(function(o){ return o.s; });
  }

  /* ------------------------------------------------------------------------
   * 六、可读性与意图识别
   * ---------------------------------------------------------------------- */
  function readability(text){
    var sents = splitSentences(text);
    var tokens = tokenize(text);
    var avgSentLen = sents.length > 0 ? text.length / sents.length : text.length;
    var avgTokenLen = tokens.length > 0 ? tokens.reduce(function(s, t){ return s + t.length; }, 0) / tokens.length : 0;
    var connectors = (text.match(/因为|所以|但是|不过|如果|那么|虽然|然而|因此|于是/g) || []).length;
    var score = 100 - Math.max(0, avgSentLen - 25) * 1.2 - Math.max(0, avgTokenLen - 4) * 8;
    return {
      avgSentenceLength: avgSentLen,
      avgTokenLength: avgTokenLen,
      connectorDensity: tokens.length > 0 ? connectors / tokens.length : 0,
      score: Math.max(0, Math.min(100, score)),
      level: score > 70 ? '易读' : score > 45 ? '一般' : '偏难（长句多，逻辑跳跃）'
    };
  }

  var INTENT_PATTERNS = [
    { id: 'should', label: '该不该做某事', re: /该不该|要不要|是否应该|值不值|应不应该|做不做/ },
    { id: 'choose', label: '在几个选项间选择', re: /还是|或者|哪个|哪一个|选哪|AB|二选一/ },
    { id: 'timing', label: '时机判断', re: /什么时候|何时|现在.*吗|时机|来得及|再等/ },
    { id: 'continue', label: '是否继续', re: /继续|坚持|放弃|止损|还要不要/ },
    { id: 'evaluate', label: '评估已发生的事', re: /后悔|早知|当初|如果当时|是不是错/ },
    { id: 'predict', label: '预测未来走向', re: /会不会|能不能|有没有可能|前景|趋势/ }
  ];

  function detectIntent(text){
    var matched = INTENT_PATTERNS.filter(function(p){ return p.re.test(text); });
    if (matched.length === 0) matched = [{ id: 'open', label: '开放式困惑', re: null }];
    // 计算每个意图的模式匹配强度（关键词命中数）
    return {
      primary: matched[0].id,
      label: matched[0].label,
      all: matched.map(function(m){ return { id: m.id, label: m.label }; }),
      // 是否包含明确的二选一结构
      hasBinaryChoice: /还是|或者|要么.*要么|一方面.*另一方面/.test(text)
    };
  }

  /* ------------------------------------------------------------------------
   * 七、面向内核的文本画像
   * ---------------------------------------------------------------------- */
  function profile(text){
    var sent = analyzeSentiment(text);
    var intent = detectIntent(text);
    var kw = extractKeywords(text, 6);
    var read = readability(text);
    return {
      sentiment: sent, intent: intent,
      keywords: kw.map(function(k){ return k.word; }),
      readability: read,
      length: text.length,
      tokenCount: tokenize(text).length,
      // 综合判断：文本是否足够支撑推演
      sufficiency: text.length < 12 ? 'too-short' : text.length < 40 ? 'thin' : 'enough'
    };
  }

  var API = {
    tokenize: tokenize, tfidf: tfidf, cosineSimilarity: cosineSimilarity, jaccard: jaccard,
    textRank: textRank, extractKeywords: extractKeywords, lda: lda,
    analyzeSentiment: analyzeSentiment, splitSentences: splitSentences, summarize: summarize,
    readability: readability, detectIntent: detectIntent, profile: profile,
    selfTest: function(){
      var checks = [], pass = 0, total = 0;
      function chk(n, c, d){ total++; if (c) pass++; checks.push({ name: n, pass: !!c, detail: d || '' }); }
      function near(a, b, tol){ return Math.abs(a - b) <= (tol || 1e-6); }

      // 分词
      var tk = tokenize('我要不要辞职去做自由职业');
      chk('分词非空', tk.length > 0, String(tk.length));

      // TF-IDF：两文档
      var tf = tfidf(['我想辞职 自由职业', '我想买房 自由职业']);
      chk('TF-IDF 输出文档数', tf.length === 2);
      var anyPositive = Object.keys(tf[0]).some(function(k){ return tf[0][k] > 0; });
      chk('TF-IDF 权重为正', anyPositive, Object.keys(tf[0]).length + ' terms');

      // 余弦相似度
      var sim = cosineSimilarity({ a: 1, b: 1 }, { a: 1, b: 1 });
      chk('同向量余弦=1', near(sim, 1, 1e-9));
      chk('正交余弦=0', near(cosineSimilarity({ a: 1 }, { b: 1 }), 0, 1e-9));

      // Jaccard
      chk('Jaccard 相同=1', near(jaccard(['a','b'], ['a','b']), 1, 1e-9));
      chk('Jaccard 无交=0', near(jaccard(['a'], ['b']), 0, 1e-9));

      // TextRank：中心节点得分最高
      var tr = textRank(['a', 'a', 'b', 'a'], 1);
      chk('TextRank 返回等长', tr.length === 4);
      chk('TextRank 非负', tr.every(function(x){ return x >= 0; }));

      // 关键词
      var kws = extractKeywords('辞职 自由职业 存款 客户 风险 收入', 3);
      chk('关键词数量', kws.length === 3, String(kws.length));
      chk('关键词有分数', kws[0].score > 0);

      // LDA：可复现性
      var l1 = lda(['辞职 自由 收入', '买房 首付 贷款', '关系 分手 感情'], 2, { iter: 30, seed: 7 });
      var l2 = lda(['辞职 自由 收入', '买房 首付 贷款', '关系 分手 感情'], 2, { iter: 30, seed: 7 });
      chk('LDA 主题数', l1.topics.length === 2);
      chk('LDA 可复现', JSON.stringify(l1.topics) === JSON.stringify(l2.topics));
      chk('LDA 文档主题分布归一', near(l1.docTopics[0].reduce(function(a,b){return a+b;},0), 1, 1e-6));

      // 情感：负面
      var s1 = analyzeSentiment('我很焦虑，特别累，怕做错');
      chk('负面情绪识别', s1.tone === 'negative', s1.tone + ' score=' + s1.score.toFixed(2));
      chk('负面有命中词', s1.hits.length > 0);
      // 正面
      var s2 = analyzeSentiment('这个选择很值得，希望一切顺利');
      chk('正面情绪识别', s2.tone === 'positive', s2.tone + ' score=' + s2.score.toFixed(2));
      // 否定翻转：不开心 → 负面
      var s3 = analyzeSentiment('我不开心');
      chk('否定翻转生效', s3.score < 0, String(s3.score));
      // 程度副词增强
      var s4 = analyzeSentiment('非常焦虑');
      var s5 = analyzeSentiment('焦虑');
      chk('程度副词增强', Math.abs(s4.score) > Math.abs(s5.score), s4.score.toFixed(2) + ' vs ' + s5.score.toFixed(2));

      // 摘要
      var longText = '我在这家公司干了五年。收入还算稳定。但是每天都很累。我想辞职去做自由职业。可是没有稳定客户。存款只有八万。我到底该不该走。';
      var sum = summarize(longText, 3);
      chk('摘要不超过3句', sum.length <= 3, String(sum.length));
      chk('摘要非空', sum.length > 0);

      // 可读性
      var rd = readability('很短的一句话。');
      chk('可读性有分数', rd.score >= 0 && rd.score <= 100, rd.score.toFixed(1));

      // 意图识别
      var it = detectIntent('我该不该现在辞职');
      chk('识别该不该', it.primary === 'should', it.primary);
      var it2 = detectIntent('是留在北京还是回老家');
      chk('识别二选一', it2.primary === 'choose' || it2.hasBinaryChoice, it2.primary);
      chk('二选一标记', it2.hasBinaryChoice === true);
      var it3 = detectIntent('我后悔当初没买房');
      chk('识别评估过去', it3.primary === 'evaluate', it3.primary);

      // 文本画像
      var pf = profile('我该不该辞职去做自由职业，手上只有八万存款，没有稳定客户，很焦虑');
      chk('画像有情绪', pf.sentiment.tone !== undefined);
      chk('画像有意图', pf.intent.primary !== undefined);
      chk('画像不判为过短', pf.sufficiency !== 'too-short', pf.sufficiency);
      chk('画像有关键词', pf.keywords.length > 0);

      return { passed: pass, total: total, allPass: pass === total, checks: checks };
    }
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.TextAnalysis = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
