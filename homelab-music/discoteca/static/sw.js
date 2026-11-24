const cachePrefix = "discoteca-app-";
const shellCache = `${cachePrefix}v14`;
const assets = [
  "/styles.css?v=pwa-14", "/app.js?v=pwa-14", "/offline.js?v=pwa-14",
  "/manifest.webmanifest", "/favicon.ico", "/favicon.ico?v=1",
  "/icons/discoteca-180.png", "/icons/discoteca-192.png", "/icons/discoteca-512.png", "/icons/discoteca-maskable.png",
  ...["horizonte", "aurora", "atlantico", "metropole", "jardim", "cobre", "sintonia", "orbita"]
    .map(scene => `/scenery/${scene}.svg?v=2`),
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(shellCache);
    await cache.addAll(["/", ...assets].map(path => new Request(path, {cache: "reload"})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(cachePrefix) && key !== shellCache).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function navigate(request) {
  const cache = await caches.open(shellCache);
  const saved = await cache.match("/");
  const deadline = new AbortController();
  const timer = saved ? setTimeout(() => deadline.abort(), 2800) : 0;
  try {
    const response = await fetch(request, {signal: deadline.signal});
    if (response.status >= 500 && saved) return saved;
    return response;
  } catch (error) {
    if (saved) return saved;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("fetch", (event) => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && ["/", "/index.html"].includes(url.pathname)) {
    event.respondWith(navigate(request));
    return;
  }
  if (assets.includes(url.pathname + url.search)) {
    event.respondWith(caches.open(shellCache).then(async cache => (await cache.match(request)) || fetch(request)));
  }
});
