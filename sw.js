// Minimal service worker: network-first with revalidation (no-cache), so every deploy shows immediately;
// the cached copy is used only when offline. API/database calls (other origins) are never touched.
const CACHE = 'clinicos-v3';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // Page loads pass the original request: Cloudflare Pages redirects /x.html to /x, and a navigation
  // answered with a followed redirect fails (ERR_FAILED), which broke the book.html link.
  const net = e.request.mode === 'navigate' ? fetch(e.request) : fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' });
  e.respondWith(net
    .then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request)));
});

// ---- Web Push: show the notification, open the right page when tapped ----
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'ClinicOS', body: e.data ? e.data.text() : '' }; }
  e.waitUntil((async () => {
    await self.registration.showNotification(d.title || 'ClinicOS', { body: d.body || '', icon: 'assets/icons/dental-192.png', badge: 'assets/icons/dental-192.png', dir: 'rtl', lang: 'ar', tag: d.id || undefined, data: { link: d.link || '' } });
    for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'push' });
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL('./' + (e.notification.data?.link || ''), self.registration.scope).href;
  e.waitUntil((async () => {
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
      if (c.url.startsWith(self.registration.scope)) { await c.focus(); return c.navigate ? c.navigate(url) : null; }
    }
    return self.clients.openWindow(url);
  })());
});
