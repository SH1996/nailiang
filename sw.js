/* ============================================================
   耐良 · Service Worker
   VERSION 由 build.mjs 按内容哈希注入：内容变了版本就变，旧缓存自动清掉。

   策略：
   - 导航请求：网络优先；断网时回退到缓存里的 index.html（真离线可用）
   - 同源静态资源：缓存优先 + 后台更新（stale-while-revalidate）
   - 词典与人生大账词库随 install 预缓存，首次打开后立刻断网也能完成本地推演
   - 跨域请求（AI 接口、GitHub API 等）：一律不拦截
   ============================================================ */
'use strict';

var VERSION = 'f4273341f9';
var CACHE = 'nailiang-' + VERSION;
var CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './dict.js?v=f4273341f9',
  './life.js?v=f4273341f9',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', function(event){
  event.waitUntil(
    caches.open(CACHE)
      .then(function(cache){ return cache.addAll(CORE); })
      .then(function(){ return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function(event){
  event.waitUntil(
    caches.keys()
      .then(function(keys){
        return Promise.all(keys.filter(function(k){
          return k.indexOf('nailiang-') === 0 && k !== CACHE;
        }).map(function(k){ return caches.delete(k); }));
      })
      .then(function(){ return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function(event){
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e){ return; }
  if (url.origin !== self.location.origin) return;

  /* 页面导航：网络优先，断网回退缓存 */
  if (req.mode === 'navigate'){
    event.respondWith(
      fetch(req).then(function(res){
        if (res && res.ok){
          var copy = res.clone();
          caches.open(CACHE).then(function(c){ c.put('./index.html', copy); });
        }
        return res;
      }).catch(function(){
        return caches.match('./index.html').then(function(r){
          return r || caches.match('./');
        });
      })
    );
    return;
  }

  /* 其余同源静态资源：缓存优先，同时后台拉新 */
  event.respondWith(
    caches.match(req).then(function(cached){
      var network = fetch(req).then(function(res){
        if (res && res.ok){
          var copy = res.clone();
          caches.open(CACHE).then(function(c){ c.put(req, copy); });
        }
        return res;
      }).catch(function(){ return cached; });
      return cached || network;
    })
  );
});