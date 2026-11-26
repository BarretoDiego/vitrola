const cachePrefix = "discoteca-app-";
const shellCache = `${cachePrefix}v20`;
/* Dados e capas ficam em cache proprio: trocar a versao do shell nao apaga o que ja foi baixado. */
const dataCache = "discoteca-data-v1";
const maxDataEntries = 1400;
const assets = [
  "/styles.css?v=pwa-20", "/app.js?v=pwa-20", "/offline.js?v=pwa-20",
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

/* Abre na hora com o shell salvo e atualiza a copia em segundo plano (vale na proxima abertura). */
async function navigate(event) {
  const cache = await caches.open(shellCache);
  const saved = await cache.match("/");
  const update = fetch("/", {cache: "no-cache"}).then(async response => {
    if (response.ok) await cache.put("/", response.clone());
    return response;
  });
  if (!saved) return update;
  event.waitUntil(update.catch(() => {}));
  return saved;
}

async function trimDataCache(cache) {
  const keys = await cache.keys();
  if (keys.length > maxDataEntries) await Promise.all(keys.slice(0, keys.length - maxDataEntries).map(key => cache.delete(key)));
}

async function notifyCatalogUpdate() {
  for (const client of await self.clients.matchAll({type: "window"})) client.postMessage({type: "catalog-updated"});
}

/* /api/catalog: responde com a copia salva e revalida; avisa a pagina so se algo mudou. */
async function catalogResponse(event) {
  const cache = await caches.open(dataCache);
  const request = event.request;
  const saved = await cache.match("/api/catalog");
  const forceFresh = ["no-cache", "reload", "no-store"].includes(request.cache);
  const revalidate = fetch(request.url, {cache: "no-cache"}).then(async response => {
    if (!response.ok) return response;
    const previous = saved?.headers.get("ETag");
    await cache.put("/api/catalog", response.clone());
    if (saved && previous !== response.headers.get("ETag")) await notifyCatalogUpdate();
    return response;
  });
  if (saved && !forceFresh) {
    event.waitUntil(revalidate.catch(() => {}));
    return saved;
  }
  try {
    return await revalidate;
  } catch (error) {
    if (saved) return saved;
    throw error;
  }
}

/* Capas: ja vem com ?v= (imutaveis) ou revalidam em segundo plano. */
async function coverResponse(event) {
  const cache = await caches.open(dataCache);
  const request = event.request;
  const saved = await cache.match(request);
  const immutable = new URL(request.url).searchParams.has("v");
  if (saved && immutable) return saved;
  const refresh = fetch(request).then(async response => {
    if (response.ok) {
      await cache.put(request, response.clone());
      event.waitUntil(trimDataCache(cache));
    }
    return response;
  });
  if (saved) {
    event.waitUntil(refresh.catch(() => {}));
    return saved;
  }
  return refresh;
}

self.addEventListener("fetch", (event) => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || request.headers.has("range")) return;
  if (request.mode === "navigate" && ["/", "/index.html"].includes(url.pathname)) {
    event.respondWith(navigate(event));
    return;
  }
  if (url.pathname === "/api/catalog") {
    event.respondWith(catalogResponse(event));
    return;
  }
  if (/^\/(?:covers|radio-covers)\//.test(url.pathname) || url.pathname === "/api/album-cover") {
    event.respondWith(coverResponse(event));
    return;
  }
  if (assets.includes(url.pathname + url.search)) {
    event.respondWith(caches.open(shellCache).then(async cache => (await cache.match(request)) || fetch(request)));
  }
});
