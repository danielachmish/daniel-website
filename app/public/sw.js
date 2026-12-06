// Service worker לדפי העסק: הדף נפתח גם בלי רשת (המידע האחרון שנשמר), ואין שמירה של מידע אישי
const CACHE = 'beyoman-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // API אישי (תורים שלי, ניהול, תשלום) לא נשמר לעולם
  if (url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/a/')) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(req, c)); return r; }).catch(() => caches.match(req).then((r) => r || new Response('<meta charset="utf-8"><p dir="rtl" style="font-family:sans-serif;padding:24px">אין חיבור לאינטרנט כרגע. נסו שוב בעוד רגע.</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } }))));
    return;
  }
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/api/a/') || url.pathname.includes('/icon/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(req, c)); return r; })));
  }
});
