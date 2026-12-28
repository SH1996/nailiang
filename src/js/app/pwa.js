/* ===== scripts/pwa.js ===== */
/* ============================================================
   pwa.js · 离线外壳注册
   sw.js 由 build.mjs 生成，缓存版本号随内容哈希变化。
   只在 https / localhost 下注册；不支持或被拒绝时静默降级，不影响主流程。
   ============================================================ */
(function(root, nav){
  'use strict';
  if (!('serviceWorker' in nav)) return;
  var loc = root.location;
  var host = loc.hostname;
  var secure = loc.protocol === 'https:' || host === 'localhost' || host === '127.0.0.1';
  if (!secure) return;
  root.addEventListener('load', function(){
    nav.serviceWorker.register('./sw.js', { scope: './' }).catch(function(){ /* 静默降级 */ });
  });
})(window, navigator);
