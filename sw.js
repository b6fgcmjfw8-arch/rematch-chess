// Keeps the whole app on the device so it opens instantly and works offline.
// tools/build-site.py fills in the version and the file list.
const CACHE = 'rematch-75ae457f76', FILES = ["./", "app.js", "bot.js", "bots.js", "coach.js", "engine-worker.js", "engine.js", "fx.js", "icon-180.png", "icon-192.png", "icon-512.png", "index.html", "manifest.webmanifest", "rating.js", "sound.js", "store.js", "style.css", "vendor/LICENSE-GPL3.txt", "vendor/chess.js", "vendor/chessground.css", "vendor/chessground.js", "vendor/pieces-modern.css", "vendor/stockfish-wasm.js", "vendor/stockfish.js"];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(async f => {
  const r = await fetch(f + '?v=75ae457f76', { cache: 'reload' }); if (!r.ok) throw new Error(f); await c.put(f, r);   // the version in the address rules out stale server copies
}))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('rematch-') && k !== CACHE && k !== 'rematch-fonts').map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
  else if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) e.respondWith(caches.open('rematch-fonts').then(c => c.match(e.request).then(r => r || fetch(e.request).then(x => { c.put(e.request, x.clone()); return x; }))));
});
