/* ===== scripts/md.js ===== */
/* ============================================================
   耐良 · 轻量 Markdown 渲染器（零依赖）
   支持：标题 / 粗体 / 斜体 / 行内代码 / 有序无序列表 /
   任务列表 / 表格 / 引用 / 分隔线 / 代码块
   ============================================================ */

function Markdown(){

  function escapeHtml(s){
    return String(s)
      .replace(/&/g,'&amp;')
      .replace(/</g,'&lt;')
      .replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;');
  }

  function inline(text){
    var codes = [];
    var s = escapeHtml(text);
    // 行内代码优先占位，避免内部符号被解析
    s = s.replace(/`([^`]+)`/g, function(m, c){
      codes.push('<code>' + c + '</code>');
      return '\u0000C' + (codes.length - 1) + '\u0000';
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/_([^_\n]+)_/g, '<em>$1</em>');
    s = s.replace(/\u0000C(\d+)\u0000/g, function(m, i){ return codes[Number(i)] || ''; });
    return s;
  }

  function parseRow(line){
    return line.trim()
      .replace(/^\|/, '').replace(/\|$/, '')
      .split('|').map(function(c){ return c.trim(); });
  }

  function isBlockStart(line){
    return /^\s*#{1,6}\s+/.test(line) ||
           /^\s*[-*+]\s+/.test(line) ||
           /^\s*\d+\.\s+/.test(line) ||
           /^\s*>\s?/.test(line) ||
           /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
           /^\s*```/.test(line) ||
           line.indexOf('|') !== -1;
  }

  function renderTable(header, rows){
    var t = '<div class="table-wrap"><table><thead><tr>';
    header.forEach(function(c){ t += '<th>' + inline(c) + '</th>'; });
    t += '</tr></thead><tbody>';
    rows.forEach(function(r){
      t += '<tr>';
      // data-label 供窄屏堆叠成卡片时显示列名，避免右列被横向裁掉
      header.forEach(function(h, idx){
        var label = escapeHtml(String(h).replace(/[*`]/g, ''));
        t += '<td data-label="' + label + '">' + inline(r[idx] || '') + '</td>';
      });
      t += '</tr>';
    });
    t += '</tbody></table></div>';
    return t;
  }

  this.render = function(text){
    var lines = String(text == null ? '' : text).split('\n');
    var out = [], i = 0, inCode = false, codeBuf = [];

    while (i < lines.length){
      var line = lines[i];
      var trimmed = line.trim();

      // 代码块
      if (/^\s*```/.test(line)){
        if (!inCode){ inCode = true; codeBuf = []; }
        else { out.push('<pre><code>' + escapeHtml(codeBuf.join('\n')) + '</code></pre>'); inCode = false; }
        i++; continue;
      }
      if (inCode){ codeBuf.push(line); i++; continue; }
      if (trimmed === ''){ i++; continue; }

      // 分隔线
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(trimmed)){ out.push('<hr>'); i++; continue; }

      // 标题
      var h = line.match(/^\s*(#{1,6})\s+(.*)$/);
      if (h){
        var lv = h[1].length;
        out.push('<h' + lv + '>' + inline(h[2]) + '</h' + lv + '>');
        i++; continue;
      }

      // 表格
      if (line.indexOf('|') !== -1 && i + 1 < lines.length &&
          lines[i + 1].indexOf('|') !== -1 &&
          /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) &&
          lines[i + 1].indexOf('-') !== -1){
        var header = parseRow(line);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].trim() !== '' && lines[i].indexOf('|') !== -1){
          rows.push(parseRow(lines[i])); i++;
        }
        out.push(renderTable(header, rows)); continue;
      }

      // 引用
      if (/^\s*>\s?/.test(line)){
        var q = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])){
          q.push(lines[i].replace(/^\s*>\s?/, '')); i++;
        }
        out.push('<blockquote>' + this.render(q.join('\n')) + '</blockquote>'); continue;
      }

      // 任务列表
      if (/^\s*[-*+]\s+\[([ xX])\]\s+/.test(line)){
        var tasks = [];
        while (i < lines.length && /^\s*[-*+]\s+\[([ xX])\]\s+/.test(lines[i])){
          var m = lines[i].match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
          tasks.push('<li><input type="checkbox" disabled' + (m[1].toLowerCase() === 'x' ? ' checked' : '') + '>' + inline(m[2]) + '</li>');
          i++;
        }
        out.push('<ul class="md-tasks">' + tasks.join('') + '</ul>'); continue;
      }

      // 无序列表
      if (/^\s*[-*+]\s+/.test(line)){
        var ul = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])){
          ul.push(lines[i].replace(/^\s*[-*+]\s+/, '')); i++;
        }
        out.push('<ul>' + ul.map(function(x){ return '<li>' + inline(x) + '</li>'; }).join('') + '</ul>'); continue;
      }

      // 有序列表
      if (/^\s*\d+\.\s+/.test(line)){
        var ol = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])){
          ol.push(lines[i].replace(/^\s*\d+\.\s+/, '')); i++;
        }
        out.push('<ol>' + ol.map(function(x){ return '<li>' + inline(x) + '</li>'; }).join('') + '</ol>'); continue;
      }

      // 段落
      var para = [line]; i++;
      while (i < lines.length && lines[i].trim() !== '' && !isBlockStart(lines[i])){
        para.push(lines[i]); i++;
      }
      out.push('<p>' + inline(para.join(' ')) + '</p>');
    }

    if (inCode) out.push('<pre><code>' + escapeHtml(codeBuf.join('\n')) + '</code></pre>');
    return out.join('\n');
  };
}
