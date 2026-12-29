/* ===== scripts/json.js ===== */
/* ============================================================
   json.js · 宽松 JSON 解析（全站共用）
   AI 输出常见的不干净：Markdown 代码围栏、前后夹解释、字符串里直接换行、
   字符串里夹了没转义的引号、尾逗号、输出被截断。
   这里先把明显坏掉的地方修一修，再按括号配平切出对象，最后才做截断抢救。
   任何一处 AI 解析都不该因为「少了几个右括号」或「多了句说明」整节丢掉。
   ============================================================ */

function parseLooseJSON(text){
  var src = String(text == null ? '' : text)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/```[a-zA-Z0-9_-]*[ \t]*\n?/g, '')
    .replace(/```/g, '');
  if (!src) return null;

  /* 清理字符串内部：裸换行 / 制表符转义；字符串里没转义的引号补上反斜杠 */
  function fixStr(s){
    var out = '', inStr = false, esc = false, i, ch;
    for (i = 0; i < s.length; i++){
      ch = s.charAt(i);
      if (inStr){
        if (esc){ out += ch; esc = false; continue; }
        if (ch === '\\'){ out += ch; esc = true; continue; }
        if (ch === '"'){
          var j = i + 1;
          while (j < s.length && (s.charAt(j) === ' ' || s.charAt(j) === '\t' || s.charAt(j) === '\n')) j++;
          var nx = s.charAt(j);
          /* 后面跟着 , } ] : 或结尾，才算这个字符串真的结束了；否则是正文里的引号 */
          if (nx === '' || nx === ',' || nx === '}' || nx === ']' || nx === ':'){ inStr = false; out += '"'; }
          else out += '\\"';
          continue;
        }
        if (ch === '\n'){ out += '\\n'; continue; }
        if (ch === '\t'){ out += '\\t'; continue; }
        out += ch;
        continue;
      }
      if (ch === '"') inStr = true;
      out += ch;
    }
    return out;
  }

  /* 依次尝试：原样 / 去尾逗号 / 修字符串（再分别去一次尾逗号） */
  function tryParse(s){
    var fixed = fixStr(s);
    var cands = [
      s,
      s.replace(/,\s*([}\]])/g, '$1'),
      fixed,
      fixed.replace(/,\s*([}\]])/g, '$1')
    ];
    for (var i = 0; i < cands.length; i++){
      try {
        var v = JSON.parse(cands[i]);
        if (v && typeof v === 'object') return v;
      } catch (e) {}
    }
    return null;
  }

  /* 从 start 的 { 开始配平括号，返回完整对象的结束位置（找不到返回 -1） */
  function scanEnd(s, start){
    var depth = 0, inStr = false, esc = false, i, ch;
    for (i = start; i < s.length; i++){
      ch = s.charAt(i);
      if (inStr){
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}'){ depth--; if (depth === 0) return i + 1; }
    }
    return -1;
  }

  /* 把截断到一半的对象补完整：补字符串的右引号、按括号栈补右括号 */
  function closeAll(s){
    s = s.replace(/[\s,]+$/, '');
    if (/:$/.test(s)) s += 'null';
    var st = [], inStr = false, esc = false, i, ch;
    for (i = 0; i < s.length; i++){
      ch = s.charAt(i);
      if (inStr){
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') st.push('}');
      else if (ch === '[') st.push(']');
      else if ((ch === '}' || ch === ']') && st.length && st[st.length - 1] === ch) st.pop();
    }
    var out = s;
    if (inStr) out += '"';
    for (i = st.length - 1; i >= 0; i--) out += st[i];
    return out;
  }

  /* 截断抢救：补全一次不成就往回剪掉最后一个成员再试 */
  function rescue(seg){
    var t = seg;
    for (var step = 0; step < 24 && t.length > 2; step++){
      var r = tryParse(closeAll(t));
      if (r) return r;
      var cutComma = t.lastIndexOf(','), cutColon = t.lastIndexOf(':'), cutBrace = t.lastIndexOf('{');
      var cut = Math.max(cutComma, cutColon, cutBrace);
      if (cut <= 0) break;
      var atColon = cutColon >= cutComma && cutColon >= cutBrace;
      t = t.slice(0, cut);
      /* 剪在冒号处时，把前面那个键名一起剪掉，避免留下孤零零的 "key" */
      if (atColon && t.slice(-1) === '"'){
        var q = t.lastIndexOf('"', t.length - 2);
        if (q >= 0) t = t.slice(0, q);
      }
      t = t.replace(/[\s,]+$/, '');
    }
    return null;
  }

  /* 1. 每个可能的 { 起点都试一遍（前面夹着解释、后面还跟着说明都能切出来）。
        只保留最外层的对象：嵌套在另一个完整对象里的小对象（如 rebuttals 里的一项）
        不能当结果，否则外层被截断时会误把内层片段当整份数据。 */
  var starts = [];
  for (var i = 0; i < src.length && starts.length < 40; i++){
    if (src.charAt(i) === '{') starts.push(i);
  }
  var cands = [];
  for (i = 0; i < starts.length; i++){
    var end = scanEnd(src, starts[i]);
    if (end < 0) continue;
    var o = tryParse(src.slice(starts[i], end));
    if (o) cands.push({ start: starts[i], end: end, obj: o });
  }
  var tops = [];
  for (i = 0; i < cands.length; i++){
    var inner = false;
    for (var j = 0; j < cands.length; j++){
      if (j === i) continue;
      if (cands[j].start <= cands[i].start && cands[j].end >= cands[i].end &&
          (cands[j].start !== cands[i].start || cands[j].end !== cands[i].end)){ inner = true; break; }
    }
    if (!inner) tops.push(cands[i]);
  }
  var result = null, resultLen = -1;
  function keep(o){
    if (!o || typeof o !== 'object') return;
    var len = 0;
    try { len = JSON.stringify(o).length; } catch (e) { len = 1; }
    if (len > resultLen){ result = o; resultLen = len; }
  }
  for (i = 0; i < tops.length; i++) keep(tops[i].obj);

  /* 第一个 { 就是一份完整对象时，不用再费劲抢救（绝大多数正常返回走这里） */
  for (i = 0; i < tops.length; i++){
    if (tops[i].start === starts[0]) return result;
  }

  /* 2. 对每个起点做截断抢救（输出被截断时，完整对象一个都切不出来；
        但内嵌的小对象可能完整，所以要和外层的抢救结果比信息量，取份量最大的那个） */
  for (i = 0; i < starts.length && i < 6; i++){
    keep(rescue(src.slice(starts[i])));
  }
  return result;
}
