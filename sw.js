const cacheName='syncwave-olive-v16';
const files=['SyncWave-Logo.png','offline.html','wave-192.png','wave-512.png','wave-180.png','manifest.webmanifest','theme.css?v=stage16','qr-code.js'];
const assets=new Set(files.map(f=>new URL(f,self.registration.scope).href));
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(c=>c.addAll(files))));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const name of await caches.keys())
   if(name!==cacheName && /^syncwave-(olive|shell)-/.test(name))await caches.delete(name);
 await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
 const r=e.request;
 if(r.method!=='GET'||!r.url.startsWith(self.registration.scope))return;
 if(r.mode==='navigate'){
   e.respondWith(fetch(r).catch(()=>caches.match('./offline.html')));
 }else if(assets.has(r.url)||r.url.startsWith(new URL('fonts/',self.registration.scope).href)){
   e.respondWith((async()=>{
     const c=await caches.open(cacheName);
     const hit=await c.match(r);
     if(hit)return hit;
     const response=await fetch(r);
     if(response.ok)await c.put(r,response.clone());
     return response;
   })());
 }
});
