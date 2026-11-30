// Favourite-stop and followed-line notifications (lib/push, backend
// services/pushNotify). Loaded into the generated service worker via
// workbox importScripts.

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'OpenTB', body: event.data && event.data.text() }; }
  event.waitUntil((async () => {
    // Open OpenTB pages hear that the push arrived, then whether showing
    // it worked, failed, or hung (the Settings test reports it;
    // lib/push sendTestPush).
    const tell = async (msg) => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of wins) w.postMessage({ type: 'opentb-push', tag: data.tag || null, ...msg });
    };
    await tell({ stage: 'received' });
    let error = null;
    try {
      const shown = self.registration.showNotification(data.title || 'OpenTB', {
        body: data.body || '',
        tag: data.tag,
        // A newer notice for the same thing replaces the old one and still
        // makes a sound (renotify needs a tag).
        renotify: !!data.tag,
        icon: '/brand/icon-a-192.png',
        badge: '/brand/icon-a-192.png',
        data: { url: data.url || '/' },
      });
      const hung = new Promise((resolve) => setTimeout(() => resolve('hung'), 8000));
      if ((await Promise.race([shown.then(() => 'ok'), hung])) === 'hung') error = 'showNotification did not finish within 8 s';
    } catch (err) {
      error = String(err && err.message ? err.message : err);
    }
    await tell({ stage: 'shown', error });
  })());
});

// Tapping a notification opens the stop or line it is about, in an open
// OpenTB window when there is one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil((async () => {
    // Only a tab this worker controls can be sent elsewhere (navigate()
    // rejects for one after a hard reload or a first visit), and the tap
    // allows one window action: focusing such a tab would use it up.
    const wins = await self.clients.matchAll({ type: 'window' });
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin && w.navigate);
    if (win) {
      try {
        await win.focus();
        return await win.navigate(url);
      } catch { /* falls through */ }
    }
    return self.clients.openWindow(url);
  })());
});
