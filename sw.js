/* 相場帳 Service Worker — cache-first(index.html のみ) */
/* キャッシュ更新はこの CACHE 文字列のバージョンを上げる */
var CACHE = "soubacho-v2";
var ASSETS = [
  "./",
  "./index.html",
  "./manifest.json"
];

self.addEventListener("install", function(e){
  e.waitUntil(
    caches.open(CACHE).then(function(c){ return c.addAll(ASSETS); }).then(function(){ return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function(e){
  e.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.map(function(k){ if(k!==CACHE) return caches.delete(k); }));
    }).then(function(){ return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function(e){
  if(e.request.method !== "GET") return;
  e.respondWith(
    caches.match(e.request).then(function(hit){
      if(hit) return hit;
      return fetch(e.request).then(function(res){
        // 同一オリジンの GET のみ追記キャッシュ
        try{
          var url = new URL(e.request.url);
          if(url.origin === self.location.origin && res && res.status === 200){
            var copy = res.clone();
            caches.open(CACHE).then(function(c){ c.put(e.request, copy); });
          }
        }catch(err){}
        return res;
      }).catch(function(){
        // オフライン時は index.html へフォールバック
        return caches.match("./index.html");
      });
    })
  );
});
