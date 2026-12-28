/* ===== scripts/core-segment.js ===== */
/* ============================================================
   耐良内核 · 模块 1：中文分词器
   基于真实词典的正向最大匹配 + 歧义消解 + 单字合并
   ============================================================ */

function Segmenter(dictRaw){
  var map = Object.create(null);
  var maxLen = 2;
  var lines = dictRaw.split('\n');
  for (var i = 0; i < lines.length; i++){
    var parts = lines[i].split('|');
    if (parts.length < 3) continue;
    var w = parts[0];
    if (!w) continue;
    map[w] = { f: parseInt(parts[1], 10) || 0, p: parts[2] || 'n' };
    if (w.length > maxLen) maxLen = w.length;
  }
  this.size = Object.keys(map).length;

  this.has = function(w){ return map[w] !== undefined; };
  this.info = function(w){ return map[w] || null; };

  // ② 单字成词的合理性：高频单字动词/名词/形容词保留，量词助词降级
  var LOW_P = {u:1, r:1, d:1, c:1, p:1, t:1, m:1, y:1, e:1, w:1};
  function singleScore(ch){
    var it = map[ch];
    if (!it) return 0;
    var base = Math.log10(it.f + 1);
    if (LOW_P[it.p.charAt(0)]) return base * 0.35;
    return base;
  }

  // ③ 二元交叉消歧：A+B / AB 都成词时，用词频乘积与长度收益比较
  function resolve(text, i, a, b){
    var ab = a + b;
    if (!map[ab]) return null;
    var fa = map[a] ? map[a].f : 0;
    var fb = map[b] ? map[b].f : 0;
    var fab = map[ab].f;
    var splitScore = Math.log10(fa + 2) + Math.log10(fb + 2);
    var joinScore  = Math.log10(fab + 2) + 0.45;
    return joinScore > splitScore ? ab : null;
  }

  // 主分词：正向最大匹配 + 回溯消歧
  this.segment = function(text){
    var res = [];
    var i = 0, n = text.length;
    while (i < n){
      var ch = text.charAt(i);
      if (/\s/.test(ch)) { i++; continue; }

      var upper = Math.min(maxLen, n - i);
      var best = null;

      // 从最长候选向下找，记录第一个成词
      for (var L = upper; L >= 2; L--){
        var cand = text.substr(i, L);
        if (map[cand]) { best = cand; break; }
      }

      // 歧义消解：若最佳候选长度 > 2，检查切分后是否更合理
      if (best && best.length > 2){
        var first = best.charAt(0), rest = best.slice(1);
        if (map[first] && map[rest]){
          var s1 = Math.log10(map[best].f + 2);
          var s2 = Math.log10(map[first].f + 2) + Math.log10(map[rest].f + 2);
          if (s2 > s1 + 0.6) best = null; // 拆开更合理
        }
      }

      // 尝试二元交叉：当前词首字 + 下一字
      if (best && best.length >= 1 && i + best.length < n){
        var boundaryA = best.slice(-1);
        var boundaryB = text.charAt(i + best.length);
        var merged = resolve(text, i, boundaryA, boundaryB);
        if (merged && best.length > 1){
          var shorter = best.slice(0, -1);
          if (map[shorter]) best = shorter + merged;
        }
      }

      if (best){
        res.push({ w: best, p: map[best].p, f: map[best].f, i: i, reliable: true });
        i += best.length;
      } else {
        // 单字：评估是否保留
        var sc = singleScore(ch);
        if (sc > 0.7 || /[\u4e00-\u9fa5]/.test(ch) === false){
          res.push({ w: ch, p: map[ch] ? map[ch].p : 'x', f: map[ch] ? map[ch].f : 1, i: i, reliable: map[ch] ? true : false });
        }
        i++;
      }
    }
    return res;
  };

  // 关键词命中：优先在原串直接匹配（短语），再回退到分词结果
  this.hit = function(text, word){
    if (!word) return false;
    if (text.indexOf(word) !== -1) return true;
    return false;
  };

  // 输出可用于规则匹配的词集合（含单字与二元窗口）
  this.tokens = function(text){
    var seg = this.segment(text);
    var set = Object.create(null);
    for (var i = 0; i < seg.length; i++){
      set[seg[i].w] = (set[seg[i].w] || 0) + 1;
    }
    // 补充二元窗口，提升规则召回
    var clean = text.replace(/[\s，。！？；、,.\!?;:：]/g, '');
    for (var j = 0; j < clean.length - 1; j++){
      var bg = clean.substr(j, 2);
      if (map[bg]) set[bg] = (set[bg] || 0) + 0.5;
    }
    return set;
  };

  // 提取数字实体（金额、时间、比例）
  // 只把「有单位」或「明显是金额」的数字当金额：20% 是比例，5 公里是距离，
  // 不能让「涨租 20%」被当成「你提到的 20 块」。
  this.entities = function(text){
    var found = [];
    var moneyRe = /(\d+(?:\.\d+)?)\s*(万元|万块|万|千元|千|百元|百|块钱|块|元|美金|美元|欧|rmb|RMB)/g;
    var timeRe  = /(\d+(?:\.\d+)?)\s*(年|个月|月|周|天|小时|星期)/g;
    var pctRe   = /(\d+(?:\.\d+)?)\s*%/g;
    // 没有单位、但数值像金额的裸数字（如「月租 3000」）；带 %、里程、时间的都排除
    var bareRe  = /(\d+(?:\.\d+)?)(?!\s*(?:%|年|个月|月|周|天|小时|星期|公里|km|KM|平|岁|次|个|份|折|分|倍|号|楼|层|人|页|条|字|克|斤|升|度|瓦|万|千|百|块|元))/g;
    var m;
    while ((m = moneyRe.exec(text)) !== null){
      if (m[0].length > 1) found.push({type:'money', raw:m[0], n:parseFloat(m[1]), unit:m[2] || ''});
    }
    while ((m = bareRe.exec(text)) !== null){
      var bn = parseFloat(m[1]);
      if (bn >= 100) found.push({type:'money', raw:m[1], n:bn, unit:''});
    }
    while ((m = timeRe.exec(text)) !== null){
      found.push({type:'time', raw:m[0], n:parseFloat(m[1]), unit:m[2]});
    }
    while ((m = pctRe.exec(text)) !== null){
      found.push({type:'percent', raw:m[0], n:parseFloat(m[1]), unit:'%'});
    }
    return found;
  };
}
