// BUZZ service worker
// - API / live data: ALWAYS network (never serve stale bus positions or announcements)
// - Page navigations: network-first, fall back to the cached app shell when offline
// - Static assets (JS, CSS, fonts, images): cache-first, filled as they are used
const CACHE_NAME = "buzz-app-shell-v2";
const APP_SHELL_URLS = ["/"];
const API_PATH = /^\/(buses|admin|driver|traveller|feedback|health|ws)(\/|$)/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_URLS)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Only handle same-origin requests; let the browser deal with everything else
  // (cross-origin API hosts, map tiles, fonts CDNs, ...).
  if (url.origin !== self.location.origin) return;

  // Live data must never come from cache.
  if (API_PATH.test(url.pathname)) return;

  // Navigations: try the network first so deployments show up immediately.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put("/", copy))
            .catch(() => {});
          return response;
        })
        .catch(() => caches.match("/")),
    );
    return;
  }

  // Static assets: cache-first.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(request, copy))
            .catch(() => {});
        }
        return response;
      });
    }),
  );
});
