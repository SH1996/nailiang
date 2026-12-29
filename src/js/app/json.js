/* ===== scripts/json.js ===== */
/* ============================================================
   json.js · 宽松 JSON 解析（全站共用）
   AI 输出常见三种不干净：Markdown 代码围栏、尾逗号、被输出上限截断。
   统一在这里处理，任何一处 AI 解析都不该因为「少了几个右括号」整节丢掉。
   ============================================================ */

function parseLooseJSON(text){
  var t = String(text == null ? '' : text)
    .replace(/^```[a-zA-Z]*\s*/i, '')
    .replace(/```\s*$/, '')
    .replace(/```[a-zA-Z]*\s*/g, '')
    .replace(/```/g, '');
  var s = t.indexOf('{'), e = t.lastIndexOf('}');
  var body = (s >= 0 && e > s) ? t.slice(s, e + 1) : '';

  /* 1. 完整 JSON；2. 去尾逗号 */
  if (body){
    try { return JSON.parse(body); } catch (err1) {}
    try { return JSON.parse(body.replace(/,\s*([}\]])/g, '$1')); } catch (err2) {}
  }

  /* 3. 截断抢救：补半个字符串、去掉悬挂的逗号/冒号/半个键，再按括号栈补全 */
  if (s < 0) return null;
  var raw = t.slice(s);
  var inStr = false, esc = false, stack = [], i, ch;
  for (i = 0; i < raw.length; i++){
    ch = raw.charAt(i);
    if (inStr){
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if ((ch === '}' || ch === ']') && stack.length && stack[stack.length - 1] === ch) stack.pop();
  }
  var tail = raw;
  if (inStr) tail += '"';
  for (var k = 0; k < 8; k++){
    var before = tail;
    tail = tail.replace(/,\s*$/, '');
    tail = tail.replace(/:\s*$/, ':null');
    tail = tail.replace(/,\s*"[^"]*"\s*$/, '');
    if (tail === before) break;
  }
  stack = []; inStr = false; esc = false;
  for (i = 0; i < tail.length; i++){
    ch = tail.charAt(i);
    if (inStr){
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if ((ch === '}' || ch === ']') && stack.length && stack[stack.length - 1] === ch) stack.pop();
  }
  for (i = stack.length - 1; i >= 0; i--) tail += stack[i];
  try { return JSON.parse(tail); } catch (err3) {}
  try { return JSON.parse(tail.replace(/,\s*([}\]])/g, '$1')); } catch (err4) {}
  return null;
}
