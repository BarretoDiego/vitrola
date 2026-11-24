/* Saved audio is kept apart from the replaceable service worker cache. */
window.discotecaAudio = (() => {
  const cacheName = "discoteca-offline-audio-v1";
  const prefix = "/__discoteca_audio__/";
  const metadataHeader = "X-Discoteca-Audio";
  const audioExtension = /\.(?:flac|alac|m4a|m4b|wav|mp3|ogg|oga|opus|aac|aif|aiff|webm)$/i;
  let persistenceRequested = false;

  async function open() {
    if (!window.isSecureContext || !window.caches) throw new Error("O armazenamento offline precisa de uma conexão HTTPS e de um navegador compatível.");
    return caches.open(cacheName);
  }

  function key(id) {
    return new URL(prefix + encodeURIComponent(id), location.origin).href;
  }

  function metadata(response) {
    try {
      const entry = JSON.parse(decodeURIComponent(response?.headers.get(metadataHeader)));
      if (typeof entry.id === "string" && typeof entry.title === "string") return entry;
    } catch {
      // An unreadable entry should not hide the other downloads.
    }
    return null;
  }

  async function list() {
    const cache = await open();
    const entries = await Promise.all((await cache.keys()).map(async request => metadata(await cache.match(request))));
    return entries.filter(Boolean).sort((a, b) => b.savedAt - a.savedAt);
  }

  async function fetchLocal(id) {
    const cache = await open();
    const response = await cache.match(key(id));
    if (!response) throw new Error("Este áudio não está salvo neste navegador.");
    return response;
  }

  async function store(entry, body, type) {
    const cache = await open();
    const record = {...entry, savedAt: Date.now()};
    const headers = new Headers({
      "Content-Type": type,
      [metadataHeader]: encodeURIComponent(JSON.stringify(record)),
    });
    if (entry.sizeBytes) headers.set("Content-Length", String(entry.sizeBytes));
    try {
      await cache.put(key(entry.id), new Response(body, {headers}));
    } catch (error) {
      if (error.name === "QuotaExceededError") throw new Error("Sem espaço no navegador. Libere espaço em Offline e tente novamente.");
      throw error;
    }
    return record;
  }

  function askForPersistence() {
    if (persistenceRequested) return;
    persistenceRequested = true;
    navigator.storage?.persist?.().catch(() => {});
  }

  async function save(entry) {
    askForPersistence();
    const url = new URL(entry.audioUrl, location.origin);
    if (url.origin !== location.origin || !/^\/api\/(?:music|podcasts)\/audio\//.test(url.pathname)) {
      throw new Error("O áudio não está disponível no homelab.");
    }
    url.searchParams.set("download", "1");
    const response = await fetch(url, {cache: "no-store", redirect: "error"});
    const type = response.headers.get("Content-Type") || "";
    if (response.status !== 200 || !response.body || !type.startsWith("audio/")) {
      throw new Error("Não foi possível baixar o áudio do homelab. Confira a conexão e tente novamente.");
    }
    const parameters = response.headers.get("Content-Disposition") || "";
    const originalName = parameters.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const fileName = originalName ? decodeURIComponent(originalName) : entry.fileName;
    const sizeBytes = Number(response.headers.get("Content-Length"));
    const {audioUrl, ...record} = entry;
    return store({...record, fileName, sizeBytes: sizeBytes > 0 ? sizeBytes : null}, response.body, type);
  }

  async function importFile(file) {
    askForPersistence();
    if (!file.size || (!file.type.startsWith("audio/") && !audioExtension.test(file.name))) {
      throw new Error(`Arquivo incompatível: ${file.name}`);
    }
    const name = file.name.replace(/\.[^.]+$/, "");
    const parts = name.match(/^(.+?)\s+[–—-]\s+(.+)$/);
    return store({
      id: `file:${crypto.randomUUID()}`, kind: "file",
      title: parts?.[2] || name, artist: parts?.[1] || "",
      fileName: file.name, sizeBytes: file.size,
    }, file, file.type.startsWith("audio/") ? file.type : "application/octet-stream");
  }

  async function remove(id) {
    return (await open()).delete(key(id));
  }

  return { list, fetchLocal, save, importFile, remove };
})();
