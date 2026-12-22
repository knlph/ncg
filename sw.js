/* NiamChat service worker: shows push notifications and focuses the app when one is tapped.
   (No offline caching on purpose, so you never get stuck on an old version of the site.) */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { body: e.data && e.data.text() }; }
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const ios = /iPhone|iPad|iPod/.test(self.navigator.userAgent);
    // If you are looking at the app right now, the in-app toast is enough (iOS requires we always show one).
    if (!ios && wins.some(w => w.visibilityState === 'visible' && w.focused)) return;
    const opts = { body: d.body || '', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', data: { url: d.url || './' } };
    if (d.tag) { opts.tag = d.tag; opts.renotify = true; }
    await self.registration.showNotification(d.title || 'NiamChat', opts);
  })());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) if ('focus' in w) return w.focus();
    return self.clients.openWindow(url);
  })());
});
