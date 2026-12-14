const CACHE = "hearthroom-shell-v2";
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add("/")));
  self.skipWaiting();
});
self.addEventListener("activate", (event) => event.waitUntil(Promise.all([
  caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))),
  self.clients.claim(),
])));
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const privatePaths = ["/api", "/auth", "/groups", "/attachments", "/shared", "/ws"];
  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.searchParams.has("invite") || privatePaths.some((path) => url.pathname.startsWith(path))) return;
  event.respondWith(fetch(event.request).then((response) => {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(event.request, copy));
    return response;
  }).catch(() => caches.match(event.request).then((cached) => cached || caches.match("/"))));
});
