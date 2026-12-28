/* ===== scripts/ticket.js ===== */
/* ============================================================
   耐良 · 决策小票
   纯 canvas 手绘一张可保存/转发的水单式小票，不依赖任何库
   返回 dataURL（PNG）；手机端展示成 <img> 长按即可保存
   ============================================================ */

function Ticket(){
  var W = 720, PAD = 46;
  var C = {
    bg:'#f4ecd9', ink:'#2b2419', sub:'#6f6350', line:'#b9ab90',
    gold:'#a4742a', goldBg:'#e8d9b8', red:'#a63d33'
  };

  function pad2(n){ return (n < 10 ? '0' : '') + n; }
  function hash(s){
    var h = 2166136261; s = String(s || '');
    for (var i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ('0000' + (h >>> 0).toString(16)).slice(-4);
  }
  function wrap(ctx, text, maxW){
    var lines = [], cur = '';
    text = String(text || '').replace(/\s+/g, ' ').trim();
    for (var i = 0; i < text.length; i++){
      var ch = text.charAt(i), test = cur + ch;
      if (ctx.measureText(test).width > maxW && cur){ lines.push(cur); cur = ch; }
      else cur = test;
    }
    if (cur) lines.push(cur);
    return lines;
  }
  function short(s, n){ s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function dashed(ctx, y, H){
    ctx.save();
    ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.setLineDash([9, 9]);
    ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke();
    ctx.restore();
  }
  function font(ctx, px, bold, mono){
    ctx.font = (bold ? '600 ' : '400 ') + px + 'px ' +
      (mono ? 'ui-monospace, Menlo, Consolas, monospace' : '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif');
  }

  this.draw = function(result, opts){
    opts = opts || {};
    result = result || {};
    var p = result.prob || {}, paths = result.paths || [];
    var aiV = (result.__ai && result.__ai.verdict) || {};
    var best = paths[p.bestIdx] || paths[0] || { id:'—', p:0, t:'' };
    var q = String(opts.question || '').trim();
    var now = new Date(opts.now || Date.now());
    var stamp = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()) + ' ' + pad2(now.getHours()) + ':' + pad2(now.getMinutes());
    var no = hash(q + stamp);
    var headline = aiV.headline || (best.t ? ('更可能是：' + best.t) : '');
    var note = aiV.note || '';
    var honest = aiV.honest || '这些百分比是按你的描述估的，换个说法就会变。';

    function paint(ctx, H){
      var y = 0;
      ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H || 3200);
      ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';

      /* 票头 */
      y = 62;
      font(ctx, 15, false, true); ctx.fillStyle = C.sub; ctx.fillText('NAILIANG · DECISION SLIP', PAD, y);
      y = 100;
      font(ctx, 31, true); ctx.fillStyle = C.ink; ctx.fillText('耐良 · 决策小票', PAD, y);
      y = 130;
      font(ctx, 15, false, true); ctx.fillStyle = C.sub; ctx.fillText('NO.' + no + '  ·  ' + stamp, PAD, y);
      y += 26; dashed(ctx, y, H);

      /* 问题 */
      y += 36;
      font(ctx, 14, false); ctx.fillStyle = C.sub; ctx.fillText('问题', PAD, y);
      y += 30;
      font(ctx, 22, true); ctx.fillStyle = C.ink;
      var ql = wrap(ctx, q || '（未记录问题）', W - PAD * 2);
      if (ql.length > 4){ ql = ql.slice(0, 4); ql[3] = short(ql[3], Math.max(4, ql[3].length - 1)) + '…'; }
      ql.forEach(function(ln){ ctx.fillText(ln, PAD, y); y += 32; });
      y += 8; dashed(ctx, y, H);

      /* 结论大字 */
      y += 50;
      font(ctx, 14, false); ctx.fillStyle = C.sub; ctx.fillText('结论', PAD, y);
      y += 22;
      font(ctx, 74, true); ctx.fillStyle = C.gold;
      var idText = String(best.id);
      ctx.fillText(idText, PAD, y + 52);
      var idW = ctx.measureText(idText).width;
      font(ctx, 54, true); ctx.fillStyle = C.ink;
      ctx.fillText(String(best.p) + '%', PAD + idW + 18, y + 50);
      font(ctx, 17, false); ctx.fillStyle = C.sub;
      ctx.fillText('最可能', PAD + idW + 18, y + 18);
      y += 74;
      font(ctx, 23, true); ctx.fillStyle = C.ink;
      wrap(ctx, best.t || '', W - PAD * 2).slice(0, 2).forEach(function(ln){ ctx.fillText(ln, PAD, y); y += 32; });
      if (headline){
        y += 10;
        font(ctx, 21, false); ctx.fillStyle = C.gold;
        wrap(ctx, '“' + headline + '”', W - PAD * 2).slice(0, 3).forEach(function(ln){ ctx.fillText(ln, PAD, y); y += 30; });
      }
      y += 14;

      /* 四条路 */
      paths.forEach(function(pa){
        var y0 = y;
        font(ctx, 17, true); ctx.fillStyle = C.ink;
        ctx.fillText(String(pa.id), PAD, y + 20);
        font(ctx, 18, false); ctx.fillStyle = pa.id === best.id ? C.ink : C.sub;
        ctx.fillText(short(pa.t || '', 18), PAD + 32, y + 20);
        font(ctx, 18, true); ctx.fillStyle = pa.id === best.id ? C.gold : C.sub;
        ctx.textAlign = 'right'; ctx.fillText(String(pa.p) + '%', W - PAD, y + 20); ctx.textAlign = 'left';
        /* 条 */
        var bx = PAD + 32, bw = W - PAD * 2 - 32 - 62;
        ctx.fillStyle = C.goldBg; ctx.fillRect(bx, y + 28, bw, 6);
        ctx.fillStyle = pa.id === best.id ? C.gold : C.line;
        ctx.fillRect(bx, y + 28, Math.max(4, bw * Math.max(0, Math.min(100, pa.p)) / 100), 6);
        y = y0 + 48;
      });

      /* 押注 */
      if (opts.myP){
        y += 8;
        font(ctx, 18, false); ctx.fillStyle = C.ink;
        ctx.fillText('AI 押 ' + best.id + ' ' + best.p + '%  ·  你押 ' + (opts.myPick || best.id) + ' ' + opts.myP + '%', PAD, y);
        y += 10;
      }
      y += 22; dashed(ctx, y, H);

      /* 一句话 */
      if (note){
        y += 36;
        font(ctx, 17, false); ctx.fillStyle = C.ink;
        wrap(ctx, note, W - PAD * 2).slice(0, 4).forEach(function(ln){ ctx.fillText(ln, PAD, y); y += 28; });
      }
      y += 18;
      font(ctx, 14, false); ctx.fillStyle = C.sub;
      wrap(ctx, honest, W - PAD * 2).slice(0, 2).forEach(function(ln){ ctx.fillText(ln, PAD, y); y += 22; });
      y += 16; dashed(ctx, y, H);

      /* 票尾 */
      y += 40;
      font(ctx, 21, true); ctx.fillStyle = C.ink;
      ctx.fillText('30 天后回来问你一句：成了没？', PAD, y);
      y += 28;
      font(ctx, 14, false, true); ctx.fillStyle = C.sub;
      ctx.fillText('nailiang · 把问题摆上棋盘 · 把账记下来', PAD, y);
      y += 38;

      /* 齿孔边 */
      ctx.fillStyle = C.bg;
      for (var sx = 0; sx < W; sx += 24){
        ctx.beginPath(); ctx.arc(sx, y, 8, 0, Math.PI * 2); ctx.fill();
      }
      return y;
    }

    var m = document.createElement('canvas');
    m.width = W; m.height = 100;
    var mctx = m.getContext('2d');
    var needH = Math.ceil(paint(mctx, 3600)) + 2;

    var cv = document.createElement('canvas');
    cv.width = W; cv.height = needH;
    var ctx = cv.getContext('2d');
    paint(ctx, needH);

    /* 外框 */
    ctx.strokeStyle = C.line; ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, needH - 2);
    return cv.toDataURL('image/png');
  };
}
