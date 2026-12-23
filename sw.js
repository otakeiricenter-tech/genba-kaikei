// 変更したら VERSION を上げる（上げないと端末側が更新されない）
const VERSION = 'v6';
const FILES = ['./', './index.html', './manifest.webmanifest', './css/app.css', ...['app', 'ui', 'db', 'core', 'masters', 'mfcsv', 'v-entry', 'v-reports', 'v-ledger', 'v-settings'].map(f => `./js/${f}.js`), './icons/icon-192.png', './icons/icon-512.png', './icons/apple-180.png'];
const NAME = 'kaikei-' + VERSION;
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('kaikei-') && n !== NAME).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'activate') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(NAME).then(async c => (await c.match(e.request.mode === 'navigate' ? './index.html' : e.request, { ignoreSearch: true })) || fetch(e.request)));
});
