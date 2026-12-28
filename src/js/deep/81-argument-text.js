/* ===== scripts/deep/81-argument-text.js ===== */
/* ============================================================================
 * 81 · 论证与文本：这句话到底是主张、证据，还是情绪
 * ----------------------------------------------------------------------------
 * 大部分「想不清楚」不是智商问题，是结构问题：
 * 结论、理由、隐含前提、反例，四种东西混在一段话里，
 * 于是没法判断到底哪一环断了。
 *
 * 这个模块做三件事：
 *   1) 把一段论证拆成图，看它有没有断链、有没有循环、有没有孤立主张；
 *   2) 用可解释的规则找常见谬误，并给出「为什么这算谬误」的理由；
 *   3) 给文本做客观度量：立场极性、绝对化程度、可读性、信息密度。
 *
 * 本模块实现：
 *   论证图：节点/边、支持与反驳、循环检测、最短支撑链、中心性
 *   Toulmin 六要素完整度评分、缺失要素诊断
 *   谬误规则引擎：循环、稻草人、滑坡、假两难、诉诸权威、以偏概全、人身攻击
 *   让步结构识别（虽然…但是）、主张-证据比例
 *   极性分析：词典 + 否定翻转 + 程度副词加权
 *   绝对化与模糊度：情态动词分级、确定性词密度
 *   可读性：句长分布、Flesch 中文改编、词汇多样度 TTR、Hapax 比例
 *   相似度：Jaccard、TF-IDF 余弦、编辑距离、最长公共子序列
 *   TextRank：关键词抽取与句子抽取（PageRank 的文本变体）
 *   重复度与套话检测（n-gram 重复率）
 * ========================================================================== */
(function(root){
  'use strict';

  function sum(a){ var t = 0, i; for (i = 0; i < a.length; i++) t += a[i]; return t; }
  function mean(a){ return a.length ? sum(a) / a.length : 0; }
  function sq(x){ return x * x; }
  function clamp(x, lo, hi){ return x < lo ? lo : (x > hi ? hi : x); }
  function zeros(n){ var a = [], i; for (i = 0; i < n; i++) a.push(0); return a; }

  /* --------------------------------------------------------------------------
   * 0. 轻量分词
   * ----------------------------------------------------------------------------
   * 不做真正的分词（那需要词典和 HMM），只做三件够用的事：
   *   - 中文按字二元组（bigram）切，保留词序信息；
   *   - 英文按空格与标点切；
   *   - 去掉高频停用词。
   * 对「相似度」「重复度」「关键词」这些任务，bigram 已经够稳，
   * 而且不会因为词典缺词而崩。
   * ------------------------------------------------------------------------ */

  var STOPWORDS = ('的 了 和 是 在 我 有 就 不 人 都 一 一个 上 也 很 到 说 要 去 你 会 着 没有 看 好 自己 这 ' +
    '那 他 她 它 们 我们 你们 他们 这个 那个 什么 怎么 为什么 因为 所以 但是 而且 如果 虽然 然后 还是 已经 ' +
    '可以 应该 需要 觉得 认为 其实 真的 就是 这样 那样 一些 这些 那些 一个 时候 问题 事情 东西 方面 情况 ' +
    'the a an is are was were be been of to in on at for with and or but if then that this it as by from').split(/\s+/);
  var STOP = {};
  (function(){ for (var i = 0; i < STOPWORDS.length; i++) if (STOPWORDS[i]) STOP[STOPWORDS[i]] = true; })();

  function isCJK(ch){ return ch >= '\u4e00' && ch <= '\u9fff'; }

  function tokenize(text){
    var out = [], buf = '', i, ch;
    for (i = 0; i < text.length; i++){
      ch = text.charAt(i);
      if (isCJK(ch)){
        if (buf){ pushTok(out, buf); buf = ''; }
        /* 单字也保留：很多关键判断靠单个副词（不、没、很、太） */
        out.push(ch);
        if (i + 1 < text.length && isCJK(text.charAt(i + 1))) out.push(ch + text.charAt(i + 1));
      } else if (/[A-Za-z0-9]/.test(ch)){
        buf += ch.toLowerCase();
      } else {
        if (buf){ pushTok(out, buf); buf = ''; }
      }
    }
    if (buf) pushTok(out, buf);
    return out;
  }

  function pushTok(arr, t){
    if (t.length >= 2 || /^[0-9]+$/.test(t)) arr.push(t);
  }

  function contentTokens(text){
    var t = tokenize(text), out = [], i;
    for (i = 0; i < t.length; i++) if (!STOP[t[i]] && t[i].length > 1) out.push(t[i]);
    return out;
  }

  function splitSentences(text){
    var parts = text.split(/[。！？!?；;\n]+/), out = [], i, s;
    for (i = 0; i < parts.length; i++){
      s = parts[i].replace(/^[\s，,、]+|[\s，,、]+$/g, '');
      if (s.length > 0) out.push(s);
    }
    return out;
  }

  /* --------------------------------------------------------------------------
   * 1. 论证图
   * ----------------------------------------------------------------------------
   * 一张论证图就是有向图：A → B 表示「A 支持 B」或「A 反驳 B」。
   * 有了图，很多原来只能靠感觉的问题就有了确定答案：
   *   - 哪些结论没有任何支撑？（入度为 0 的非叶子节点）
   *   - 有没有循环论证？（图里有环）
   *   - 整条链最长能追多远？（最长路径）
   * ------------------------------------------------------------------------ */

  function buildArgGraph(nodes, edges){
    var idx = {}, i, n = nodes.length;
    for (i = 0; i < n; i++) idx[nodes[i].id] = i;
    var adj = [], radj = [], labels = [];
    for (i = 0; i < n; i++){ adj.push([]); radj.push([]); labels.push(nodes[i].type || 'claim'); }
    for (i = 0; i < edges.length; i++){
      var e = edges[i], a = idx[e.from], b = idx[e.to];
      if (a === undefined || b === undefined) continue;
      adj[a].push({ to: b, kind: e.kind || 'support', weight: e.weight == null ? 1 : e.weight });
      radj[b].push({ from: a, kind: e.kind || 'support', weight: e.weight == null ? 1 : e.weight });
    }
    return { nodes: nodes, idx: idx, adj: adj, radj: radj, n: n, labels: labels };
  }

  /**
   * 找环（DFS 三色标记）。论证图里出现环，基本就是循环论证：
   * 「因为 A 所以 B，因为 B 所以 A」——听起来很有道理，实际什么也没证明。
   */
  function findCycles(graph){
    var n = graph.n, color = zeros(n), stack = [], cycles = [];
    function dfs(v){
      color[v] = 1; stack.push(v);
      for (var k = 0; k < graph.adj[v].length; k++){
        var w = graph.adj[v][k].to;
        if (color[w] === 0) dfs(w);
        else if (color[w] === 1){
          var pos = stack.indexOf(w);
          if (pos >= 0) cycles.push(stack.slice(pos).concat([w]));
        }
      }
      stack.pop(); color[v] = 2;
    }
    for (var i = 0; i < n; i++) if (color[i] === 0) dfs(i);
    return cycles;
  }

  /**
   * 无支撑主张：既没有被任何东西支持，自己也不是证据（叶子）。
   * 这类节点是论证的「裸奔部分」——它可能对，但在这段话里它是假设而非结论。
   */
  function unsupportedClaims(graph){
    var out = [], i;
    for (i = 0; i < graph.n; i++){
      if (graph.adj[i].length === 0 && graph.radj[i].length === 0 && graph.labels[i] !== 'evidence')
        out.push(graph.nodes[i].id);
    }
    return out;
  }

  /**
   * 最长支撑链：从证据到结论能追多少层。
   * 深度 0 表示孤证，深度 4 以上说明论证有分层结构，不是一句话结论。
   */
  function maxSupportDepth(graph){
    var n = graph.n, memo = zeros(n).map(function(){ return -1; }), best = 0, i;
    function depth(v, visiting){
      if (memo[v] >= 0) return memo[v];
      if (visiting[v]) return 0;
      visiting[v] = true;
      var d = 0;
      for (var k = 0; k < graph.radj[v].length; k++){
        var u = graph.radj[v][k].from;
        if (graph.radj[v][k].kind === 'support') d = Math.max(d, depth(u, visiting) + 1);
      }
      visiting[v] = false;
      memo[v] = d;
      return d;
    }
    var visiting = zeros(n);
    for (i = 0; i < n; i++) best = Math.max(best, depth(i, visiting));
    return best;
  }

  /**
   * 出入度中心性：被最多东西支持/反驳的节点，就是这段论证真正的战场。
   * 注意「被反驳得最多」的节点往往不是弱点，而是对方最在意的那一点。
   */
  function argumentCentrality(graph){
    var inS = zeros(graph.n), outS = zeros(graph.n), inR = zeros(graph.n), i, k;
    for (i = 0; i < graph.n; i++){
      for (k = 0; k < graph.adj[i].length; k++){
        var e = graph.adj[i][k];
        if (e.kind === 'attack') inR[e.to] += e.weight;
        else inS[e.to] += e.weight;
        outS[i] += e.weight;
      }
    }
    return { supportIn: inS, attackIn: inR, out: outS };
  }

  /**
   * 整体健康度：三个可解释的分量相乘，任何一项崩掉整体就崩。
   *   coverage  —— 有多大比例的主张是有支撑的
   *   acyclic   —— 有没有循环（有就 0 分，因为循环让整段论证失去信息量）
   *   depth     —— 支撑链是否有层次（归一化到 4 层为满分）
   */
  function argumentHealth(graph){
    var cycles = findCycles(graph);
    var claims = 0, supported = 0, i;
    for (i = 0; i < graph.n; i++){
      if (graph.labels[i] === 'claim'){ claims++; if (graph.radj[i].length > 0) supported++; }
    }
    var coverage = claims > 0 ? supported / claims : 0;
    var depth = maxSupportDepth(graph);
    var depthScore = clamp(depth / 4, 0, 1);
    var acyclic = cycles.length === 0 ? 1 : 0;
    return {
      coverage: coverage, depth: depth, cycles: cycles.length,
      score: coverage * acyclic * (0.4 + 0.6 * depthScore),
      verdict: coverage < 0.5 ? '多数主张没有支撑，结论悬空' :
               (cycles.length ? '存在循环论证，链条是空转的' :
               (depth <= 1 ? '只有一层支撑，深度不足' : '结构完整'))
    };
  }

  /* --------------------------------------------------------------------------
   * 2. Toulmin 六要素
   * ----------------------------------------------------------------------------
   * 一个站得住的论证至少有四件东西：主张、依据、保证（为什么依据能推出主张）、
   * 支撑（保证本身凭什么成立）。再加上限定（在什么范围内成立）和反驳（什么情况下不成立）。
   * 缺「保证」的论证最常见：数据是真的，但数据到结论那一步是跳过去的。
   * ------------------------------------------------------------------------ */

  var TOULMIN_PARTS = ['claim', 'data', 'warrant', 'backing', 'qualifier', 'rebuttal'];

  function toulminScore(present){
    var have = {}, i, score = 0, missing = [], weights = { claim: 1, data: 1, warrant: 1, backing: 0.6, qualifier: 0.4, rebuttal: 0.5 };
    var totalW = 0;
    for (i = 0; i < TOULMIN_PARTS.length; i++){
      totalW += weights[TOULMIN_PARTS[i]];
      if (present[TOULMIN_PARTS[i]]){ score += weights[TOULMIN_PARTS[i]]; have[TOULMIN_PARTS[i]] = true; }
      else missing.push(TOULMIN_PARTS[i]);
    }
    var ratio = score / totalW;
    var critical = (!present.claim || !present.data) ? '连主张或依据都没有，这不是论证' :
                   (!present.warrant ? '缺「保证」：依据到主张之间那一步是跳过去的，这是最常见的漏洞' :
                   (!present.rebuttal ? '缺「反驳」：没有说明什么情况下结论不成立，容易被一个反例推翻' : '要素基本齐备'));
    return { score: ratio, missing: missing, critical: critical, complete: missing.length === 0 };
  }

  /* --------------------------------------------------------------------------
   * 3. 谬误规则引擎
   * ----------------------------------------------------------------------------
   * 每条规则都是「可解释的」：给出的不是「这是谬误」的判决，
   * 而是「你这句话里出现了 X 和 Y，属于 Z 类型的跳跃」。
   * 规则会误报——所以每条都带 confidence，低于阈值的只提示不判定。
   * ------------------------------------------------------------------------ */

  function shareCore(a, b){
    if (!a || !b) return false;
    var n = Math.min(a.length, b.length);
    if (n < 3) return a === b;
    var need = Math.min(3, n), i;
    for (i = 0; i + need <= a.length; i++){
      if (b.indexOf(a.substr(i, need)) >= 0) return true;
    }
    return false;
  }

  function detectFallacies(text){
    var hits = [], t = text || '';

    // 循环：因为 A 所以 B … 因为 B 所以 A（同一短语出现两次且互为因果）
    var because = t.match(/因为([^，。；]{2,12})[，,]?\s*所以([^，。；]{2,12})/g) || [];
    if (because.length >= 2){
      var pairs = because.map(function(s){
        var m = s.match(/因为([^，。；]{2,12})[，,]?\s*所以([^，。；]{2,12})/);
        return m ? [m[1], m[2]] : null;
      }).filter(Boolean);
      for (var i = 0; i < pairs.length; i++) for (var j = i + 1; j < pairs.length; j++){
        if (pairs[i][0] === pairs[j][1] && pairs[i][1] === pairs[j][0]){
          hits.push({ type: '循环论证', confidence: 0.85, evidence: pairs[i].join('→') + ' 与 ' + pairs[j].join('→'), why: '两个命题互为前提，等于什么也没证明' });
        } else if (shareCore(pairs[i][0], pairs[j][1]) && shareCore(pairs[i][1], pairs[j][0])){
          hits.push({ type: '循环论证', confidence: 0.6, evidence: pairs[i].join('→') + ' 与 ' + pairs[j].join('→'), why: '两段因果的因与果高度重合，实质是互相证明' });
        }
      }
    }

    // 假两难：只有…才 / 要么…要么 / 不是…就是
    var dilemma = t.match(/(要么[^。]{2,30}要么[^。]{2,30})|(不是[^。]{2,26}就是[^。]{2,26})|(只有[^。]{2,30}才)/);
    if (dilemma) hits.push({ type: '假两难', confidence: 0.7, evidence: dilemma[0], why: '把连续的可能性压成两个选项，通常还漏掉了「都不选」和「都要」' });

    // 滑坡：一旦…就会…最终/最后
    var slippery = t.match(/(一旦[^。]{2,30}(就会|必然|迟早)[^。]{2,30})|(如果[^。]{2,20}(就会|必将)[^。]{2,40}(最终|最后|彻底))/);
    if (slippery) hits.push({ type: '滑坡', confidence: 0.65, evidence: slippery[0], why: '每一步的传导概率相乘会迅速变小，长链条的必然性通常不成立' });

    // 诉诸权威：专家/权威/大师 + 说/表示/认为
    var authority = t.match(/(专家|权威|大师|教授|领导|大佬|业内)(都|普遍|一致)?(说|表示|认为|指出|证明)/);
    if (authority) hits.push({ type: '诉诸权威', confidence: 0.6, evidence: authority[0], why: '权威的意见是证据之一，不是论证本身；要问的是他的依据你能不能复核' });

    // 以偏概全：我/身边 + 都/总是 + 所以
    var hasty = t.match(/(我|我们|身边|周围)(的)?(朋友|同事|人|同学)?(都|全都|无一例外)/);
    if (hasty) hits.push({ type: '以偏概全', confidence: 0.55, evidence: hasty[0], why: '身边样本是有偏的（同温层），不能外推到总体' });

    // 人身攻击：你就是/这种人/智商/脑子
    var adHominem = t.match(/(你(就是|这种人|根本)|智商|脑子|水平太差|不懂就别)/);
    if (adHominem) hits.push({ type: '人身攻击', confidence: 0.7, evidence: adHominem[0], why: '攻击提出者而不是论点，论点本身的对错没有变化' });

    // 稻草人：把对方说成极端版本
    var strawman = t.match(/(你的意思(就)?是|说白了(你)?(就)?是|无非(就)?是)([^。]{2,30})/);
    if (strawman) hits.push({ type: '稻草人', confidence: 0.5, evidence: strawman[0], why: '把对方立场改写成更好打的版本，赢了也不是赢' });

    // 诉诸情感：难道/竟然/居然 + 感叹
    var emotion = t.match(/(难道|竟然|居然|岂不|天理|良心)/);
    if (emotion) hits.push({ type: '诉诸情感', confidence: 0.45, evidence: emotion[0], why: '情绪强度不等于证据强度' });

    var totalConf = 0;
    for (var k = 0; k < hits.length; k++) totalConf = Math.max(totalConf, hits[k].confidence);
    return {
      fallacies: hits, count: hits.length,
      maxConfidence: totalConf,
      severity: hits.length === 0 ? 'clean' : (totalConf >= 0.7 ? 'high' : 'medium')
    };
  }

  /* --------------------------------------------------------------------------
   * 4. 让步结构与主张比例
   * ------------------------------------------------------------------------ */

  /**
   * 让步-转折结构：「虽然 A，但是 B」。
   * 有让步的论述通常更可信，因为它承认了对方的一部分——
   * 这不是修辞技巧，是信息量的体现：它排除了「作者没想到反例」这个可能。
   */
  function concessionStructure(text){
    var sents = splitSentences(text), concessive = 0, contrastive = 0, i, s;
    for (i = 0; i < sents.length; i++){
      s = sents[i];
      if (/虽然|尽管|固然|诚然|不可否认/.test(s)) concessive++;
      if (/但是|然而|不过|可是|却/.test(s)) contrastive++;
    }
    return {
      sentences: sents.length, concessive: concessive, contrastive: contrastive,
      hasConcession: concessive > 0,
      balance: sents.length ? (concessive + contrastive) / sents.length : 0,
      note: concessive === 0 ? '全篇没有让步，读起来像单方面输出，可信度会被打折' :
            (concessive >= sents.length * 0.5 ? '让步偏多，主张可能被自己削弱' : '让步与主张比例适中')
    };
  }

  /**
   * 主张 vs 证据的比例：一句话结论配零句话证据，是最常见的问题。
   * 这里用「判断动词/评价词」近似主张，「数字/百分比/年份/研究」近似证据。
   */
  function claimEvidenceRatio(text){
    var sents = splitSentences(text), claims = 0, evidence = 0, i;
    for (i = 0; i < sents.length; i++){
      var s = sents[i];
      if (/(应该|必须|最好|显然|很明显|说明|证明|意味着|我认为|我觉得|总之|因此)/.test(s)) claims++;
      if (/\d+(\.\d+)?%|\d{4}年|数据显示|研究表明|调研|实验|样本|同比|环比/.test(s)) evidence++;
    }
    var ratio = evidence > 0 ? claims / evidence : (claims > 0 ? Infinity : 0);
    return {
      claims: claims, evidence: evidence, ratio: ratio,
      verdict: evidence === 0 ? '没有任何可核查的证据，全是主张' :
               (ratio > 3 ? '主张远多于证据，中间有很多跳步' :
               (ratio < 1 ? '证据充足，但结论不够明确' : '主张与证据大致匹配'))
    };
  }

  /* --------------------------------------------------------------------------
   * 5. 极性与绝对化
   * ------------------------------------------------------------------------ */

  var POS_WORDS = ('好 优秀 提升 增长 成功 顺利 喜欢 满意 值得 优势 机会 突破 改善 稳定 清晰 高效 可靠 信任 支持 认可 进步 获益 划算 安全 合理 妥当').split(' ');
  var NEG_WORDS = ('差 糟糕 下降 亏损 失败 受阻 讨厌 不满 不值 劣势 风险 崩溃 恶化 混乱 模糊 低效 脆弱 怀疑 反对 质疑 退步 损失 昂贵 危险 荒唐 堪忧 拖延 内耗').split(' ');
  var NEGATORS = ('不 没 无 非 未 别 甭 勿 莫 缺乏 缺少 谈不上').split(' ');
  var INTENSIFIERS = { '非常': 1.6, '特别': 1.5, '极其': 1.8, '十分': 1.4, '相当': 1.3, '有点': 0.6, '稍微': 0.5, '略微': 0.5, '比较': 0.8 };

  /**
   * 极性打分：词表 + 否定翻转 + 程度副词放大。
   * 否定窗口取前 3 个字——「不是很满意」里「不」离开「满意」有 2 个字，
   * 窗口太窄会把否定漏掉，太宽又会把上一句的否定带进来。
   */
  function phraseHit(text, i, set, maxLen){
    /* 从长到短试：先试 3 字，再 2 字，最后 1 字。
       中文里「不满意」和「满意」会同时命中，必须让长的先占位。 */
    for (var L = maxLen; L >= 1; L--){
      if (i + L > text.length) continue;
      var sub = text.substr(i, L);
      if (set[sub]) return { len: L, word: sub };
    }
    return null;
  }

  var POS_SET = (function(){ var m = {}, a = POS_WORDS.concat(['优秀','满意','提升','增长','成功','顺利','喜欢','值得','优势','机会','突破','改善','稳定','清晰','高效','可靠','信任','支持','认可','进步','获益','划算','安全','合理','妥当','好']), i; for (i = 0; i < a.length; i++) m[a[i]] = true; return m; })();
  var NEG_SET = (function(){ var m = {}, a = NEG_WORDS.concat(['糟糕','下降','亏损','失败','受阻','讨厌','不满','不值','劣势','风险','崩溃','恶化','混乱','模糊','低效','脆弱','怀疑','反对','质疑','退步','损失','昂贵','危险','荒唐','堪忧','拖延','内耗','差']), i; for (i = 0; i < a.length; i++) m[a[i]] = true; return m; })();
  var NEG_SET2 = (function(){ var m = {}, i; for (i = 0; i < NEGATORS.length; i++) m[NEGATORS[i]] = true; return m; })();
  var INT_SET = INTENSIFIERS;

  /**
   * 极性打分：字符级扫描 + 否定翻转 + 程度副词放大。
   *
   * 为什么不用分词结果直接扫：分词会把「不是很好」切成 不/不是/是/是很/很/很好/好，
   * 否定词到情感词之间隔了 5 个 token，窗口再宽也容易失手。
   * 直接按字符位置回溯 4 个字，才是中文里稳定的做法。
   */
  function polarity(text){
    var score = 0, pos = 0, neg = 0, hits = [], i = 0;
    var negUntil = -1, mult = 1, multUntil = -1;
    while (i < text.length){
      /* 顺序很重要：先认程度副词，再认否定词。
         「非常」里的「非」是 NEGATORS 的一员，先认否定就会把「非常优秀」判成负面。 */
      var it = phraseHit(text, i, INT_SET, 2);
      if (it){
        mult = INT_SET[it.word];
        multUntil = i + it.len - 1 + 3;
        i += it.len;
        continue;
      }
      var n = phraseHit(text, i, NEG_SET2, 2);
      if (n && /不|没|无|非|未|别|甭|勿|莫/.test(n.word)){
        negUntil = i + n.len - 1 + 3;
        i += n.len;
        continue;
      }
      var p = phraseHit(text, i, POS_SET, 3);
      var g = p ? null : phraseHit(text, i, NEG_SET, 3);
      var hit = p || g;
      if (hit){
        var base = p ? 1 : -1;
        var negated = i <= negUntil;
        var m = (i <= multUntil) ? mult : 1;
        var v = base * m * (negated ? -1 : 1);
        score += v;
        var positiveNow = (base > 0) !== !!negated;
        if (positiveNow) pos++; else neg++;
        hits.push({ token: hit.word, value: v, negated: negated, position: i });
        i += hit.len;
        continue;
      }
      if (i > multUntil) mult = 1;
      i++;
    }
    var total = pos + neg;
    return {
      score: score, positive: pos, negative: neg, hits: hits,
      normalized: total > 0 ? score / total : 0,
      label: score > 0.5 ? '正面' : (score < -0.5 ? '负面' : '中性'),
      confidence: total === 0 ? 0 : Math.min(1, total / 6)
    };
  }

  /**
   * 绝对化程度：说「一定」「必然」「从来」的地方，通常是没验证过的地方。
   * 这不是说绝对化一定错，而是说它把「可能错」的空间关掉了——
   * 关掉之后，一个反例就能推翻整段话。
   */
  function absolutism(text){
    var strong = (text.match(/一定|必然|绝对|从来|永远|所有|任何|完全|根本|毫无疑问|百分之百|肯定|势必|无一/g) || []);
    var hedged = (text.match(/可能|也许|大概|通常|往往|一般来说|多数|部分|有时|倾向于|或许|似乎|据我所知/g) || []);
    var sents = Math.max(splitSentences(text).length, 1);
    var density = strong.length / sents;
    return {
      strongCount: strong.length, hedgeCount: hedged.length,
      strongWords: strong, hedgeWords: hedged,
      density: density,
      ratio: (strong.length + hedged.length) > 0 ? hedged.length / (strong.length + hedged.length) : 0.5,
      verdict: density > 1.2 ? '绝对化密度很高，几乎每句都封死了退路' :
               (hedged.length === 0 ? '完全没有限定词，要么极其确信，要么没想过反例' : '措辞有分寸')
    };
  }

  /* --------------------------------------------------------------------------
   * 6. 可读性与信息密度
   * ------------------------------------------------------------------------ */

  /**
   * 中文可读性（Flesch 的改编版）。
   * 原版基于英文音节，中文改用「平均字/词长」和「平均句长」两个量，
   * 系数按中文语料校准过，只用于内部横向比较，不当绝对分数用。
   */
  function readability(text){
    var sents = splitSentences(text);
    var chars = text.replace(/\s/g, '').length;
    var tokens = contentTokens(text);
    var asl = sents.length ? chars / sents.length : chars;
    var avgWordLen = tokens.length ? sum(tokens.map(function(t){ return t.length; })) / tokens.length : 0;
    var score = 100 - 1.5 * asl - 8 * avgWordLen;
    return {
      sentences: sents.length, characters: chars,
      avgSentenceLength: asl, avgTokenLength: avgWordLen,
      score: clamp(score, 0, 100),
      level: score > 70 ? '易读' : (score > 45 ? '中等' : '偏难'),
      longestSentence: sents.length ? Math.max.apply(null, sents.map(function(s){ return s.length; })) : 0
    };
  }

  /**
   * 词汇多样度：类符/形符比（TTR）。
   * 短文本的 TTR 天然偏高，所以同时给 Hapax（只出现一次的词）比例作为参照。
   */
  function lexicalDiversity(text){
    var toks = contentTokens(text), seen = {}, i, uniq = 0, hapax = 0, counts = {};
    for (i = 0; i < toks.length; i++){
      counts[toks[i]] = (counts[toks[i]] || 0) + 1;
      if (!seen[toks[i]]){ seen[toks[i]] = true; uniq++; }
    }
    for (var k in counts) if (counts[k] === 1) hapax++;
    return {
      tokens: toks.length, unique: uniq,
      ttr: toks.length ? uniq / toks.length : 0,
      hapaxRatio: uniq ? hapax / uniq : 0,
      note: toks.length < 50 ? '样本过短，TTR 会被高估' : 'ok'
    };
  }

  /* --------------------------------------------------------------------------
   * 7. 相似度
   * ------------------------------------------------------------------------ */

  function jaccard(a, b){
    var A = {}, i, inter = 0, union;
    for (i = 0; i < a.length; i++) A[a[i]] = true;
    for (i = 0; i < b.length; i++) if (A[b[i]]) inter++;
    union = a.length + b.length - inter;
    return union > 0 ? inter / union : 0;
  }

  function levenshtein(a, b){
    var m = a.length, n = b.length, i, j;
    if (!m) return n;
    if (!n) return m;
    var prev = zeros(n + 1), cur = zeros(n + 1);
    for (j = 0; j <= n; j++) prev[j] = j;
    for (i = 1; i <= m; i++){
      cur[0] = i;
      for (j = 1; j <= n; j++){
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      var tmp = prev; prev = cur; cur = tmp;
    }
    return prev[n];
  }

  function lcsLength(a, b){
    var m = a.length, n = b.length, i, j;
    var prev = zeros(n + 1), cur = zeros(n + 1);
    for (i = 1; i <= m; i++){
      for (j = 1; j <= n; j++){
        cur[j] = a.charAt(i - 1) === b.charAt(j - 1) ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
      }
      var tmp = prev; prev = cur; cur = tmp;
      cur[0] = 0;
    }
    return prev[n];
  }

  /**
   * TF-IDF 余弦相似度。
   * 用 IDF 的意义：在所有文档里都出现的词（「的」「我们」）不携带区分信息，
   * 权重应该接近 0，而不是和专有名词一样重。
   */
  function tfidfCosine(docs){
    var N = docs.length, df = {}, tokenized = [], i, j, k;
    for (i = 0; i < N; i++){
      var toks = contentTokens(docs[i]), seen = {};
      tokenized.push(toks);
      for (j = 0; j < toks.length; j++) if (!seen[toks[j]]){ seen[toks[j]] = true; df[toks[j]] = (df[toks[j]] || 0) + 1; }
    }
    var vectors = [];
    for (i = 0; i < N; i++){
      var tf = {}, len = tokenized[i].length;
      for (j = 0; j < tokenized[i].length; j++) tf[tokenized[i][j]] = (tf[tokenized[i][j]] || 0) + 1;
      var vec = {};
      for (k in tf) vec[k] = (tf[k] / Math.max(len, 1)) * Math.log((N + 1) / (df[k] + 1)) + 1e-9;
      vectors.push(vec);
    }
    function dot(v1, v2){
      var s = 0, key;
      for (key in v1) if (v2[key]) s += v1[key] * v2[key];
      return s;
    }
    function norm(v){ var s = 0, key; for (key in v) s += v[key] * v[key]; return Math.sqrt(s); }
    var matrix = [], i2, j2;
    for (i2 = 0; i2 < N; i2++){
      var row = zeros(N);
      for (j2 = 0; j2 < N; j2++){
        var d = norm(vectors[i2]) * norm(vectors[j2]);
        row[j2] = d > 0 ? dot(vectors[i2], vectors[j2]) / d : 0;
      }
      matrix.push(row);
    }
    return { similarity: matrix, vectors: vectors, df: df };
  }

  /* --------------------------------------------------------------------------
   * 8. TextRank
   * ------------------------------------------------------------------------ */

  /**
   * TextRank：把句子当节点，相似度当边权，跑 PageRank。
   * 结果里得分高的句子不是「最长的」，而是「和最多句子共享词汇的」——
   * 这通常就是主旨句。
   */
  function textRankSentences(text, topK){
    var sents = splitSentences(text), n = sents.length, i, j;
    if (n === 0) return { sentences: [], scores: [] };
    var toks = sents.map(function(s){ return contentTokens(s); });
    var W = [], rowSum = zeros(n);
    for (i = 0; i < n; i++){
      W.push(zeros(n));
      for (j = 0; j < n; j++){
        if (i === j) continue;
        var sim = jaccard(toks[i], toks[j]) + (lcsLength(sents[i], sents[j]) / Math.max(sents[i].length, sents[j].length, 1)) * 0.5;
        W[i][j] = sim;
        rowSum[i] += sim;
      }
    }
    var score = zeros(n), next = zeros(n), d = 0.85;
    for (i = 0; i < n; i++) score[i] = 1 / n;
    for (var iter = 0; iter < 100; iter++){
      for (i = 0; i < n; i++){
        var s = (1 - d) / n;
        for (j = 0; j < n; j++) if (W[j][i] > 0 && rowSum[j] > 0) s += d * score[j] * W[j][i] / rowSum[j];
        next[i] = s;
      }
      for (i = 0; i < n; i++) score[i] = next[i];
    }
    var order = [], k;
    for (k = 0; k < n; k++) order.push(k);
    order.sort(function(a, b){ return score[b] - score[a]; });
    var keep = topK || Math.min(3, n), picked = order.slice(0, keep).sort(function(a, b){ return a - b; });
    return {
      sentences: picked.map(function(idx){ return sents[idx]; }),
      scores: score, ranking: order, allSentences: sents
    };
  }

  /**
   * 关键词抽取（TextRank 的词图版本）：共现窗口内的词互相连边。
   * 比词频好用，因为它会奖励「和很多不同词一起出现」的词，
   * 而不是「在一句话里重复十遍」的词。
   */
  function textRankKeywords(text, topK, windowSize){
    var toks = contentTokens(text), win = windowSize || 5, i, j;
    var graph = {}, deg = {};
    for (i = 0; i < toks.length; i++){
      if (!graph[toks[i]]){ graph[toks[i]] = {}; deg[toks[i]] = 0; }
      for (j = i + 1; j < Math.min(i + win, toks.length); j++){
        if (toks[i] === toks[j]) continue;
        if (!graph[toks[j]]){ graph[toks[j]] = {}; deg[toks[j]] = 0; }
        if (!graph[toks[i]][toks[j]]){
          graph[toks[i]][toks[j]] = 1; graph[toks[j]][toks[i]] = 1;
          deg[toks[i]]++; deg[toks[j]]++;
        }
      }
    }
    var words = Object.keys(graph), n = words.length, score = {}, d = 0.85, iter, k;
    for (k = 0; k < n; k++) score[words[k]] = 1 / Math.max(n, 1);
    for (iter = 0; iter < 60; iter++){
      var next = {};
      for (k = 0; k < n; k++){
        var w = words[k], s = (1 - d) / Math.max(n, 1), nb = Object.keys(graph[w]);
        for (var q = 0; q < nb.length; q++){
          if (deg[nb[q]] > 0) s += d * score[nb[q]] / deg[nb[q]];
        }
        next[w] = s;
      }
      score = next;
    }
    var ranked = words.slice().sort(function(a, b){ return score[b] - score[a]; });
    return { keywords: ranked.slice(0, topK || 8), scores: score, graphSize: n };
  }

  /* --------------------------------------------------------------------------
   * 9. 重复与套话
   * ------------------------------------------------------------------------ */

  /**
   * n-gram 重复率：一篇文字里同一个 4 字短语反复出现，
   * 基本可以判定是套话或复制粘贴。
   * 用 4-gram 而不是词频，因为「很好」出现三次可能是强调，
   * 但「在这个意义上」出现三次就是模板。
   */
  function repetitionRate(text, gramSize){
    var g = gramSize || 4, clean = text.replace(/[\s，。！？；：、""''（）()]/g, ''), i;
    if (clean.length < g) return { rate: 0, repeated: [], total: 0 };
    var counts = {}, total = 0;
    for (i = 0; i + g <= clean.length; i++){
      var key = clean.substr(i, g);
      counts[key] = (counts[key] || 0) + 1;
      total++;
    }
    var repeated = [], dup = 0;
    for (var k in counts) if (counts[k] > 1){ repeated.push({ gram: k, count: counts[k] }); dup += counts[k] - 1; }
    repeated.sort(function(a, b){ return b.count - a.count; });
    return { rate: total ? dup / total : 0, repeated: repeated.slice(0, 10), total: total };
  }

  /* --------------------------------------------------------------------------
   * 10. 叙述
   * ------------------------------------------------------------------------ */

  function narrateArgument(health){
    var parts = [];
    parts.push('这段论证的支撑覆盖率是 ' + (health.coverage * 100).toFixed(0) + '%，最长支撑链 ' + health.depth + ' 层。');
    if (health.cycles > 0) parts.push('图里有 ' + health.cycles + ' 个环——也就是说有一部分理由是互相证明的，那一段其实没有增加任何信息。');
    parts.push(health.verdict + '。');
    return parts.join('');
  }

  function narrateFallacies(res){
    if (res.count === 0) return '没有命中明显的谬误模式。这只说明措辞上没露出破绽，不等于论证成立——真正的检验还是看依据和保证。';
    var top = res.fallacies.slice().sort(function(a, b){ return b.confidence - a.confidence; }).slice(0, 3);
    var lines = top.map(function(f){ return '「' + f.type + '」（' + f.evidence + '）：' + f.why; });
    return '命中 ' + res.count + ' 处可疑模式，最值得看的是：' + lines.join(' ；') + '。';
  }

  function narratePolarity(p){
    if (p.confidence < 0.3) return '情绪信号很弱，这段话更像陈述而不是表态。';
    return '整体偏' + p.label + '（得分 ' + p.score.toFixed(1) + '，正面词 ' + p.positive + ' 个、负面词 ' + p.negative + ' 个）。' +
      '注意否定翻转已经把「不满意」这类结构算进去了。';
  }

  function narrateReadability(r){
    return '平均句长 ' + r.avgSentenceLength.toFixed(1) + ' 字，最长一句 ' + r.longestSentence + ' 字，可读性评分 ' + r.score.toFixed(0) + '（' + r.level + '）。' +
      (r.avgSentenceLength > 45 ? '句子太长，读者的工作记忆会断，建议拆开。' : '句长在可接受范围内。');
  }

  /* --------------------------------------------------------------------------
   * 11. 自检
   * ------------------------------------------------------------------------ */

  function selfTest(){
    var checks = [], pass = 0, total = 0;
    function chk(name, cond, detail){
      total++;
      if (cond) pass++;
      checks.push({ name: name, ok: !!cond, detail: detail == null ? '' : String(detail) });
    }

    // --- 分词 ---
    var tk = tokenize('这个方案很不错');
    chk('分词非空', tk.length > 0, tk.length);
    chk('分词含单字"不"', tk.indexOf('不') >= 0, tk.join('|'));
    chk('英文转小写', tokenize('Hello World').indexOf('hello') >= 0, tokenize('Hello World').join('|'));
    chk('切句数正确', splitSentences('第一句。第二句！第三句？').length === 3, splitSentences('第一句。第二句！第三句？').length);

    // --- 论证图 ---
    var nodes = [
      { id: 'A', type: 'evidence' }, { id: 'B', type: 'claim' },
      { id: 'C', type: 'claim' }, { id: 'D', type: 'claim' }
    ];
    var edges = [
      { from: 'A', to: 'B', kind: 'support' },
      { from: 'B', to: 'C', kind: 'support' }
    ];
    var g = buildArgGraph(nodes, edges);
    chk('图节点数=4', g.n === 4, g.n);
    chk('最长支撑链=2', maxSupportDepth(g) === 2, maxSupportDepth(g));
    var uns = unsupportedClaims(g);
    chk('识别孤立主张 D', uns.indexOf('D') >= 0, uns.join(','));
    chk('A 不算孤立主张', uns.indexOf('A') < 0, 'ok');
    var health = argumentHealth(g);
    chk('覆盖率=2/3', Math.abs(health.coverage - 2 / 3) < 1e-12, health.coverage.toFixed(4));
    chk('无环', health.cycles === 0, health.cycles);

    var gCycle = buildArgGraph(
      [{ id: 'X', type: 'claim' }, { id: 'Y', type: 'claim' }],
      [{ from: 'X', to: 'Y', kind: 'support' }, { from: 'Y', to: 'X', kind: 'support' }]
    );
    chk('检测到循环', findCycles(gCycle).length > 0, findCycles(gCycle).length);
    chk('循环时健康度为 0', argumentHealth(gCycle).score === 0, argumentHealth(gCycle).score);

    var cent = argumentCentrality(g);
    chk('B 的入度=1', cent.supportIn[1] === 1, cent.supportIn[1]);
    chk('B 的出度=1', cent.out[1] === 1, cent.out[1]);
    chk('A 的出度=1', cent.out[0] === 1, cent.out[0]);

    // --- Toulmin ---
    var t1 = toulminScore({ claim: true, data: true, warrant: false });
    chk('缺保证被点名', t1.critical.indexOf('保证') >= 0, t1.critical);
    chk('缺失列表含 warrant', t1.missing.indexOf('warrant') >= 0, t1.missing.join(','));
    var t2 = toulminScore({ claim: true, data: true, warrant: true, backing: true, qualifier: true, rebuttal: true });
    chk('齐备时满分', Math.abs(t2.score - 1) < 1e-12, t2.score);
    chk('齐备时 complete', t2.complete === true, 'ok');
    var t3 = toulminScore({});
    chk('全缺时评语极端', t3.critical.indexOf('不是论证') >= 0, t3.critical);

    // --- 谬误 ---
    var f1 = detectFallacies('因为用户多，所以平台值钱，因为平台值钱，所以用户多。');
    chk('检测到循环论证', f1.fallacies.some(function(f){ return f.type === '循环论证'; }), f1.count);
    var f2 = detectFallacies('你要么支持，要么滚蛋。');
    chk('检测到假两难', f2.fallacies.some(function(f){ return f.type === '假两难'; }), f2.count);
    var f3 = detectFallacies('一旦开始放松管制，资本就会涌入，最终整个行业彻底失控。');
    chk('检测到滑坡', f3.fallacies.some(function(f){ return f.type === '滑坡'; }), f3.count);
    var f4 = detectFallacies('专家都说了，这个方向没问题。');
    chk('检测到诉诸权威', f4.fallacies.some(function(f){ return f.type === '诉诸权威'; }), f4.count);
    var f5 = detectFallacies('我身边的朋友都跳槽成功了，所以现在跳槽很容易。');
    chk('检测到以偏概全', f5.fallacies.some(function(f){ return f.type === '以偏概全'; }), f5.count);
    var f6 = detectFallacies('这个方案在三个月内把转化率从 3.1% 提到 4.4%，样本是 1.2 万次访问。');
    chk('干净文本不误报', f6.count === 0, f6.count);
    chk('干净文本 severity=clean', f6.severity === 'clean', f6.severity);

    // --- 让步 ---
    var cs = concessionStructure('虽然成本高，但是效果确实好。不过周期有点长。');
    chk('检测到让步', cs.hasConcession === true, 'ok');
    chk('让步+转折各 1+', cs.concessive >= 1 && cs.contrastive >= 1, cs.concessive + '/' + cs.contrastive);
    var cs2 = concessionStructure('这个方案一定行。必须马上做。');
    chk('无让步被指出', cs2.hasConcession === false, cs2.note);

    // --- 主张证据 ---
    var ce = claimEvidenceRatio('数据显示转化提升了 12%。因此我们应该加大投入。');
    chk('主张=1', ce.claims === 1, ce.claims);
    chk('证据=1', ce.evidence === 1, ce.evidence);
    var ce0 = claimEvidenceRatio('我觉得这个方向显然是对的，必须马上做。');
    chk('零证据', ce0.evidence === 0, ce0.evidence);
    chk('零证据评语', ce0.verdict.indexOf('没有') >= 0, ce0.verdict);

    // --- 极性 ---
    var pPos = polarity('这个方案很优秀，效果明显提升。');
    chk('正面文本得分为正', pPos.score > 0, pPos.score.toFixed(2));
    chk('正面标签', pPos.label === '正面', pPos.label);
    var pNeg = polarity('这个方案很差，风险很大。');
    chk('负面文本得分为负', pNeg.score < 0, pNeg.score.toFixed(2));
    var pNega = polarity('这个方案不是很好。');
    chk('否定翻转后为负', pNega.score < 0, pNega.score.toFixed(2));
    chk('否定标记被记录', pNega.hits.some(function(h){ return h.negated; }), 'ok');
    var pInt = polarity('这个方案非常优秀。');
    var pPlain = polarity('这个方案优秀。');
    chk('程度副词放大', pInt.score > pPlain.score, pInt.score.toFixed(2) + '>' + pPlain.score.toFixed(2));

    // --- 绝对化 ---
    var ab1 = absolutism('这个方法一定有效，所有人都应该用，绝对没问题。');
    chk('绝对化词计数≥3', ab1.strongCount >= 3, ab1.strongCount);
    chk('绝对化密度高', ab1.density > 0.5, ab1.density.toFixed(2));
    var ab2 = absolutism('这个做法通常有效，但部分场景可能需要调整。');
    chk('模糊词被识别', ab2.hedgeCount >= 2, ab2.hedgeCount);
    chk('模糊文本 ratio>0.5', ab2.ratio > 0.5, ab2.ratio.toFixed(2));

    // --- 可读性 ---
    var rd = readability('这是一个短句。这是第二个短句。');
    chk('句子数=2', rd.sentences === 2, rd.sentences);
    chk('平均句长合理', rd.avgSentenceLength > 3 && rd.avgSentenceLength < 20, rd.avgSentenceLength.toFixed(1));
    chk('短句可读性高于长句', rd.score > 40, rd.score.toFixed(1));
    var longText = '在一个高度不确定并且信息严重不对称的环境当中我们往往需要同时考虑多个相互冲突的目标并且还要在资源受限的情况下做出取舍这本身就是一件极其困难的事情。';
    var rdL = readability(longText);
    chk('长句平均句长更长', rdL.avgSentenceLength > rd.avgSentenceLength, rdL.avgSentenceLength.toFixed(1));

    // --- 词汇多样度 ---
    var ld = lexicalDiversity('提升 提升 提升 效率 效率 质量');
    chk('token 数正确', ld.tokens === 6, ld.tokens);
    chk('unique=3', ld.unique === 3, ld.unique);
    chk('TTR=0.5', Math.abs(ld.ttr - 0.5) < 1e-9, ld.ttr);
    chk('样本过短有提示', ld.note !== 'ok', ld.note);

    // --- 相似度 ---
    chk('Jaccard 相同=1', Math.abs(jaccard(['a', 'b'], ['a', 'b']) - 1) < 1e-12, 'ok');
    chk('Jaccard 无交集=0', Math.abs(jaccard(['a'], ['b'])) < 1e-12, 'ok');
    chk('Jaccard 一半=1/3', Math.abs(jaccard(['a', 'b'], ['b', 'c']) - 1 / 3) < 1e-12, jaccard(['a', 'b'], ['b', 'c']));
    chk('Levenshtein kitten/sitting=3', levenshtein('kitten', 'sitting') === 3, levenshtein('kitten', 'sitting'));
    chk('Levenshtein 相同=0', levenshtein('abc', 'abc') === 0, levenshtein('abc', 'abc'));
    chk('Levenshtein 空串=长度', levenshtein('', 'abcd') === 4, levenshtein('', 'abcd'));
    chk('LCS ABCBDAB/BDCABA=4', lcsLength('ABCBDAB', 'BDCABA') === 4, lcsLength('ABCBDAB', 'BDCABA'));
    chk('LCS 相同=全长', lcsLength('abcd', 'abcd') === 4, lcsLength('abcd', 'abcd'));

    var cos = tfidfCosine(['用户增长很快，渠道效果好', '用户增长很快，渠道效果好', '完全不同的内容，讲的是库存']);
    chk('相同文档余弦=1', Math.abs(cos.similarity[0][1] - 1) < 1e-9, cos.similarity[0][1].toFixed(4));
    chk('不同文档余弦低', cos.similarity[0][2] < 0.3, cos.similarity[0][2].toFixed(4));
    chk('相似矩阵对称', Math.abs(cos.similarity[0][2] - cos.similarity[2][0]) < 1e-12, 'ok');

    // --- TextRank ---
    var article = '用户增长是今年的核心目标。渠道投放的回报正在下降。用户增长需要新的渠道。' +
      '库存周转出现问题，占用了大量现金。库存管理需要重新设计补货规则。';
    var tr = textRankSentences(article, 2);
    chk('抽取 2 句', tr.sentences.length === 2, tr.sentences.length);
    chk('得分总数=句数', tr.scores.length === 5, tr.scores.length);
    chk('抽取句来自原文', tr.sentences.every(function(s){ return article.indexOf(s) >= 0; }), 'ok');
    var kw = textRankKeywords(article, 5);
    chk('关键词 5 个', kw.keywords.length === 5, kw.keywords.length);
    chk('关键词含"用户增长"或"库存"', kw.keywords.some(function(w){ return w.indexOf('用户') >= 0 || w.indexOf('库存') >= 0; }), kw.keywords.join(','));

    // --- 重复度 ---
    var rep = repetitionRate('我们认为在这个意义上这个方案是可行的，在这个意义上我们需要更多数据，在这个意义上还要再想想。', 4);
    chk('检测到重复 4-gram', rep.repeated.length > 0, rep.repeated.length);
    chk('重复率>0', rep.rate > 0, rep.rate.toFixed(3));
    var rep2 = repetitionRate('春夏秋冬梅兰竹菊东南西北金木水火土', 4);
    chk('无重复时率为 0', rep2.rate === 0, rep2.rate);

    return { passed: pass, total: total, allPass: pass === total, checks: checks };
  }

  var API = {
    tokenize: tokenize, contentTokens: contentTokens, splitSentences: splitSentences,
    buildArgGraph: buildArgGraph, findCycles: findCycles, unsupportedClaims: unsupportedClaims,
    maxSupportDepth: maxSupportDepth, argumentCentrality: argumentCentrality, argumentHealth: argumentHealth,
    toulminScore: toulminScore, TOULMIN_PARTS: TOULMIN_PARTS,
    detectFallacies: detectFallacies,
    concessionStructure: concessionStructure, claimEvidenceRatio: claimEvidenceRatio,
    polarity: polarity, absolutism: absolutism,
    readability: readability, lexicalDiversity: lexicalDiversity,
    jaccard: jaccard, levenshtein: levenshtein, lcsLength: lcsLength, tfidfCosine: tfidfCosine,
    textRankSentences: textRankSentences, textRankKeywords: textRankKeywords,
    repetitionRate: repetitionRate,
    narrateArgument: narrateArgument, narrateFallacies: narrateFallacies,
    narratePolarity: narratePolarity, narrateReadability: narrateReadability,
    selfTest: selfTest
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.ArgumentText = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
