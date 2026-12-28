/* ===== fx-v21.js · 3D 倾斜 / 追光 / 滚动进度 / 章节入场 =====
   仅增强视觉，不改任何业务逻辑；失败时静默降级。 */
(function(){
  var doc = document, root = document.documentElement, win = window;
  var reduce = !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var fine = !!(win.matchMedia && win.matchMedia('(hover: hover) and (pointer: fine)').matches);
  root.classList.add('fx-ready');

  /* ---- 1. 章节入场 ---- */
  var rc = doc.getElementById('resultContent');
  var reveals = [];
  function collectReveals(){
    var els = doc.querySelectorAll('#resultContent .rsec, #resultContent .followup');
    for (var i = 0; i < els.length; i++){
      if (els[i].classList.contains('fx-reveal')) continue;
      els[i].classList.add('fx-reveal');
      reveals.push(els[i]);
    }
  }
  collectReveals();
  if (reduce || !('IntersectionObserver' in win)){
    for (var a = 0; a < reveals.length; a++) reveals[a].classList.add('fx-in');
  } else {
    var io = new IntersectionObserver(function(entries){
      for (var k = 0; k < entries.length; k++){
        if (entries[k].isIntersecting){
          entries[k].target.classList.add('fx-in');
          io.unobserve(entries[k].target);
        }
      }
    }, { root: rc || null, rootMargin: '0px 0px -5% 0px', threshold: 0.04 });
    for (var b = 0; b < reveals.length; b++) io.observe(reveals[b]);
  }

  /* ---- 2. 滚动进度 / 顶栏加深 / 首页视差 ---- */
  var prog = doc.getElementById('fxProgress');
  var pbar = prog ? prog.querySelector('i') : null;
  var topbar = doc.querySelector('.topbar');
  var resHeader = doc.querySelector('.result-header');
  var homeBody = doc.querySelector('.home-body');
  var hero = doc.querySelector('.hero');
  var ticking = false;
  function updateScroll(){
    ticking = false;
    if (rc){
      var max = rc.scrollHeight - rc.clientHeight;
      var p = max > 0 ? rc.scrollTop / max : 0;
      if (p < 0) p = 0; if (p > 1) p = 1;
      if (pbar) pbar.style.transform = 'scaleX(' + p.toFixed(4) + ')';
      if (prog) prog.classList.toggle('is-on', p > 0.01 && rc.offsetParent !== null);
      if (resHeader) resHeader.classList.toggle('is-scrolled', rc.scrollTop > 6);
      var vd = rc.querySelector('.verdict');
      if (vd){
        if (vd.classList.contains('is-tilting') || rc.offsetParent === null){
          if (!vd.classList.contains('is-tilting')) vd.style.transform = '';
        } else {
          var vr = vd.getBoundingClientRect();
          if (vr.bottom < -40 || vr.top > win.innerHeight + 40){
            vd.style.transform = '';
          } else {
            var mid = vr.top + vr.height / 2 - win.innerHeight / 2;
            var k = Math.max(-1, Math.min(1, mid / (win.innerHeight * 0.55)));
            vd.style.transform = 'perspective(1100px) rotateX(' + (k * 4.5).toFixed(2) + 'deg)';
          }
        }
      }
    }
    if (homeBody){
      var st = homeBody.scrollTop || 0;
      if (hero) hero.style.setProperty('--hero-y', Math.min(st, 180).toFixed(1) + 'px');
      if (topbar) topbar.classList.toggle('is-scrolled', st > 6);
      if (prog && homeBody.offsetParent !== null) prog.classList.remove('is-on');
    }
  }
  function onScroll(){
    if (!ticking){
      ticking = true;
      if (win.requestAnimationFrame) win.requestAnimationFrame(updateScroll);
      else setTimeout(updateScroll, 16);
    }
  }
  if (rc) rc.addEventListener('scroll', onScroll, { passive: true });
  if (homeBody) homeBody.addEventListener('scroll', onScroll, { passive: true });
  updateScroll();

  /* ---- 3. 卡片 3D 倾斜 + 聚光 ---- */
  if (fine && !reduce){
    var SEL = '.verdict,.scen,.sens-item,.snapshot-card,.prob-panel,.viz-card,.settings-extra,.cloud-item';
    var active = null;
    function clearActive(){
      if (active){
        active.classList.remove('is-tilting');
        active.style.transform = '';
        active = null;
      }
    }
    doc.addEventListener('pointermove', function(e){
      if (e.pointerType === 'touch') return;
      var t = e.target;
      var el = t && t.closest ? t.closest(SEL) : null;
      if (el !== active){
        if (active){ active.classList.remove('is-tilting'); active.style.transform = ''; }
        active = el;
        if (active) active.classList.add('is-tilting');
      }
      if (!active) return;
      var r = active.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var px = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      var py = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      active.style.setProperty('--mx', (px * 100).toFixed(1) + '%');
      active.style.setProperty('--my', (py * 100).toFixed(1) + '%');
      var ry = (px - 0.5) * 6.5, rx = (0.5 - py) * 5;
      active.style.transform = 'perspective(1000px) rotateX(' + rx.toFixed(2) + 'deg) rotateY(' + ry.toFixed(2) + 'deg) translateZ(0)';
    }, { passive: true });
    doc.addEventListener('pointerout', function(e){
      if (active && (!e.relatedTarget || !active.contains(e.relatedTarget))) clearActive();
    }, { passive: true });
    win.addEventListener('blur', clearActive);
  }

  /* ---- 4. 桌面追光 ---- */
  var cur = doc.getElementById('fxCursor');
  if (cur && fine && !reduce){
    var tx = win.innerWidth / 2, ty = win.innerHeight / 2, cx = tx, cy = ty, shown = false;
    function loop(){
      cx += (tx - cx) * 0.1;
      cy += (ty - cy) * 0.1;
      cur.style.transform = 'translate3d(' + (cx - 240).toFixed(1) + 'px,' + (cy - 240).toFixed(1) + 'px,0)';
      win.requestAnimationFrame(loop);
    }
    doc.addEventListener('pointermove', function(e){
      if (e.pointerType === 'touch') return;
      tx = e.clientX; ty = e.clientY;
      if (!shown){
        shown = true; cx = tx; cy = ty;
        cur.classList.add('is-on');
        win.requestAnimationFrame(loop);
      }
    }, { passive: true });
  } else if (cur){
    cur.parentNode && cur.parentNode.removeChild(cur);
  }

  /* 离开结果页时收起进度线 */
  doc.addEventListener('click', function(e){
    var el = e.target && e.target.closest ? e.target.closest('[data-action="back"],[data-action="newQuestion"]') : null;
    if (el && prog) setTimeout(function(){ prog.classList.remove('is-on'); }, 60);
  }, false);
})();
