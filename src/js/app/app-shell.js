/* ===== scripts/app-shell.js ===== */
/* ============================================================
   app-shell.js · App 化外壳运行时
   只做四件事：
   1) 视口高度同步（键盘弹出时压缩，收起时还原）
   2) 手势（不拦双指缩放：可放大阅读是基本无障碍能力；整页橡皮筋交给 CSS）
   3) 视图切换的方向判定
   4) 输入框聚焦时把它滚到可视区中部
   任何一步失败都必须安静退出，不能影响主流程。
   ============================================================ */
(function(root, doc){
  'use strict';

  var app = doc.getElementById('app');
  if (!app) return;

  var vv = root.visualViewport || null;
  var rafPending = false;
  var baseHeight = 0;
  var baseWidth = 0;

  /* ---------- 1. 视口高度 ---------- */

  /* 布局视口高度：不含浏览器地址栏那部分。
     用 clientHeight 而不是 innerHeight，后者在 iOS 地址栏收起时会突然变大，
     导致整块内容瞬间拉伸一下——那正是"网页感"的来源。 */
  function layoutHeight(){
    return doc.documentElement.clientHeight || root.innerHeight || 0;
  }

  function syncViewport(){
    rafPending = false;
    var h = layoutHeight();
    if (!h) return;
    var w = doc.documentElement.clientWidth || root.innerWidth || 0;

    /* 基准高度只在首次加载、转屏或桌面改窗（宽度变了）时重新校准。
       键盘弹出只改变高度、不改变宽度，所以基准保持不动，才能看出「缩了多少」。 */
    if (!baseHeight || baseWidth !== w){ baseHeight = h; baseWidth = w; }

    /* 没有 visualViewport 的老浏览器：交给 100dvh 兜底，不强行写死像素值，
       否则旋转屏幕后高度会停在上一个方向。 */
    if (!vv) return;

    /* 键盘判定（两种情况）：
       ① iOS：布局高度不变，可视高度被键盘顶小 → gap 明显；
       ② Android（interactive-widget=resizes-content）：布局高度和可视高度一起缩小
          → 与基准高度的落差明显，且此时确实有输入框在聚焦。
       桌面/外接键盘聚焦时两处都为 0，不会误判。
       之前 focusin 无条件加 is-keyboard，电脑上点一下输入框，底部主按钮就消失。 */
    var threshold = Math.min(140, Math.max(h, baseHeight) * 0.28);
    var gap = h - vv.height;
    var a = doc.activeElement;
    var activeTag = a && a.tagName ? a.tagName.toLowerCase() : '';
    var typing = activeTag === 'input' || activeTag === 'textarea';
    var keyboardOpen = gap > threshold || (typing && (baseHeight - h) > threshold);

    if (keyboardOpen){
      /* 键盘占位时，让容器正好等于可视高度，内容区自己滚，
         不要出现"页面上移 + 容器没变"的双重位移。 */
      app.style.setProperty('--app-h', Math.round(vv.height) + 'px');
      app.classList.add('is-keyboard');
    } else {
      app.style.removeProperty('--app-h');
      app.classList.remove('is-keyboard');
    }
  }

  function scheduleViewport(){
    if (rafPending) return;
    rafPending = true;
    root.requestAnimationFrame(syncViewport);
  }

  syncViewport();
  root.addEventListener('resize', scheduleViewport, { passive: true });
  root.addEventListener('orientationchange', function(){
    /* 旋转后 iOS 给的高度有时还是旧的，等两帧再算 */
    setTimeout(scheduleViewport, 120);
    setTimeout(scheduleViewport, 420);
  }, { passive: true });
  if (vv){
    vv.addEventListener('resize', scheduleViewport, { passive: true });
    vv.addEventListener('scroll', scheduleViewport, { passive: true });
  }

  /* ---------- 2. 手势 ---------- */

  /* 不再拦截双指缩放：可放大阅读是基本的无障碍能力（WCAG 1.4.4）。
     双击缩放交给 CSS 的 touch-action:manipulation 处理，不需要 JS 掺和。
     以前这里拦了 gesture 事件 + 多指 touchmove + 双击 touchend，
     配合 viewport 的 user-scalable=no，把整页成了「不能放大」的页面。 */

  /* 所有触摸滚动都交给浏览器，JS 不插手：
     ① 在 touchmove 里读 scrollWidth/scrollHeight 会触发强制同步布局，
        滚动本该在合成线程跑，被主线程每帧拉回来重排 → 真机卡顿、发粘；
     ② 一旦 preventDefault，这次触摸产生的 click 会被取消，
        按钮就变成「点了没反应」。
     整页锁定交给 CSS：html/body overflow:hidden + body position:fixed
     + overscroll-behavior:none，实测 iOS 上足够。 */

  /* ---------- 3. 视图方向 ---------- */

  var ORDER = { 'view-home': 0, 'view-transition': 1, 'view-result': 2, 'view-chess': 3 };
  var lastId = 'view-home';
  var DIR_CLASSES = ['enter-right', 'enter-left', 'enter-fade', 'no-anim'];

  function strip(el){
    if (!el || !el.classList) return;
    for (var i = 0; i < DIR_CLASSES.length; i++) el.classList.remove(DIR_CLASSES[i]);
  }

  var sections = doc.querySelectorAll('.view');

  function decide(target, fromId){
    var to = ORDER[target.id];
    var from = ORDER[fromId];
    /* 回到首页 = 后退；进结果页 = 前进；中间夹着呼吸页 = 淡入 */
    if (target.id === 'view-transition' || fromId === 'view-transition') return 'enter-fade';
    if (to === undefined || from === undefined) return 'enter-fade';
    if (to > from) return 'enter-right';
    if (to < from) return 'enter-left';
    return 'enter-fade';
  }

  var obs = new MutationObserver(function(muts){
    for (var i = 0; i < muts.length; i++){
      var t = muts[i].target;
      if (!t.classList || !t.classList.contains('view')) continue;
      if (!t.classList.contains('active')) continue;
      if (t.id === lastId) continue;

      for (var j = 0; j < sections.length; j++) strip(sections[j]);

      var cls = decide(t, lastId);
      /* 先加类再触发动画：remove + 强制重排 + add，确保同一视图二次进入也能重播 */
      t.classList.add(cls);
      void t.offsetWidth;
      lastId = t.id;
    }
  });

  for (var k = 0; k < sections.length; k++){
    obs.observe(sections[k], { attributes: true, attributeFilter: ['class'] });
  }

  /* ---------- 4. 输入聚焦 ---------- */

  /* 向上找最近一个「纵向真的能滚」的容器。
     之前这里调用的是 inScrollable，而那个函数在重构手势时被删掉了，
     于是每次触摸都抛 ReferenceError，整条触摸事件链被截断——
     表现就是「按钮点不动、页面像卡死」。 */
  function scrollBoxOf(el){
    var n = el;
    while (n && n !== doc.body && n.nodeType === 1){
      var oy = '';
      try { oy = root.getComputedStyle(n).overflowY; } catch (e){}
      if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
      n = n.parentNode;
    }
    return null;
  }

  function keepVisible(el){
    setTimeout(function(){
      if (!el || doc.activeElement !== el) return;
      var box = scrollBoxOf(el) || el.closest('.scroll-y');
      if (!box) return;
      var r = el.getBoundingClientRect();
      var vh = (vv ? vv.height : root.innerHeight) || 0;
      /* 只在下半区被键盘压到时才滚，避免每次聚焦都跳一下 */
      if (r.bottom > vh * 0.62){
        var delta = r.bottom - vh * 0.42;
        box.scrollBy({ top: delta, behavior: 'smooth' });
      }
    }, 280);
  }

  doc.addEventListener('focusin', function(e){
    var el = e.target;
    if (!el || !el.tagName) return;
    var tag = el.tagName.toLowerCase();
    if (tag !== 'input' && tag !== 'textarea') return;
    /* 不在这里直接加 is-keyboard：桌面或外接键盘聚焦时并没有软键盘。
       是否真的弹出键盘，统一交给 syncViewport 按高度差判定。 */
    root.setTimeout(scheduleViewport, 80);
    root.setTimeout(scheduleViewport, 320);
    keepVisible(el);
  }, { passive: true });

  doc.addEventListener('focusout', function(e){
    var el = e.target;
    if (!el || !el.tagName) return;
    var tag = el.tagName.toLowerCase();
    if (tag !== 'input' && tag !== 'textarea') return;
    setTimeout(function(){
      var a = doc.activeElement;
      var t2 = a && a.tagName ? a.tagName.toLowerCase() : '';
      if (t2 !== 'input' && t2 !== 'textarea'){
        app.classList.remove('is-keyboard');
        app.style.removeProperty('--app-h');
      }
    }, 80);
  }, { passive: true });

  /* ---------- 5. 首屏不播入场 ---------- */

  var first = doc.getElementById('view-home');
  if (first){
    first.classList.add('no-anim');
    setTimeout(function(){ first.classList.remove('no-anim'); }, 60);
  }

  root.NLShell = {
    syncViewport: syncViewport,
    layoutHeight: layoutHeight,
    version: '1.0'
  };
})(window, document);
