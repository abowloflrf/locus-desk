const SHELL_CACHE = 'locus-shell-v1';
const APP_SHELL = '/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch(APP_SHELL, { cache: 'no-cache' })
      .then((response) => {
        if (!response.ok) throw new Error('Unable to cache the application shell');
        return caches.open(SHELL_CACHE).then((cache) => cache.put(APP_SHELL, response));
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== SHELL_CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const requestUrl = new URL(event.request.url);
  if (event.request.mode !== 'navigate' || requestUrl.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.put(APP_SHELL, copy)));
        }
        return response;
      })
      .catch(() => caches.match(APP_SHELL)),
  );
});

self.addEventListener('push', (event) => {
  let title = 'Locus Desk';
  let body = '';
  let url = '/';

  if (event.data) {
    try {
      const payload = event.data.json();
      if (payload && typeof payload === 'object') {
        if (typeof payload.title === 'string' && payload.title.trim()) title = payload.title;
        if (typeof payload.body === 'string') body = payload.body;
        if (typeof payload.url === 'string' && payload.url.startsWith('/')) url = payload.url;
      }
    } catch {
      body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icons/app-icon-192.png',
      badge: '/icons/app-icon-192.png',
      data: { url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl =
    event.notification.data && typeof event.notification.data.url === 'string'
      ? event.notification.data.url
      : '/';
  const targetUrl = new URL(rawUrl, self.location.origin);
  if (targetUrl.origin !== self.location.origin) return;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (new URL(client.url).origin === self.location.origin) {
          const navigated =
            typeof client.navigate === 'function'
              ? client.navigate(targetUrl.href).catch(() => client)
              : Promise.resolve(client);
          return navigated.then((nextClient) =>
            typeof nextClient?.focus === 'function' ? nextClient.focus() : undefined,
          );
        }
      }
      return self.clients.openWindow(targetUrl.href);
    }),
  );
});
