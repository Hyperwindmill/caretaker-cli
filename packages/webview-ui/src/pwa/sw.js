// The service worker: shows the notifications that the server sends with the
// page closed (cli/web/push.ts) and opens what they speak of. It keeps no file
// for offline use: without its server the GUI has nothing to show.

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // Shown anyway: a browser takes the permission back after a silent push.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'Caretaker', {
      body: message.body || '',
      tag: message.id,
      renotify: !!message.id,
      icon: '/icon-192.png',
      data: { id: message.id, projectId: message.projectId },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notice = event.notification.data || {};
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Not a canvas or a plugin's page opened in a tab of its own.
      const open = windows.filter((w) => new URL(w.url).pathname === '/');
      const page = open.find((w) => w.focused) || open[0];
      if (page) {
        page.postMessage({ type: 'openNotice', notice });
        return page.focus();
      }
      const query = new URLSearchParams();
      if (notice.id && notice.id !== 'test') query.set('open', notice.id);
      if (notice.projectId) query.set('project', notice.projectId);
      return self.clients.openWindow(query.size ? `/?${query}` : '/');
    })(),
  );
});
