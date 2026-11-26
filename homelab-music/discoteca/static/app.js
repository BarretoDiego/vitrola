const STATUS_LABELS = {
  a_baixar: "Falta baixar",
  baixando: "Baixando",
  salvo: "No servidor",
  ouvindo: "Ouvindo",
  completo: "Completo",
};
const SAVED_STATUSES = ["salvo", "ouvindo", "completo"];

/* Preferencias leves do catalogo (filtro de situacao e "faltando primeiro"). Falha em silencio sem storage. */
const STATUS_CHIP_KEY = "discoteca_status_chip";
const MISSING_FIRST_KEY = "discoteca_missing_first";
const STATUS_CHIPS = [
  { value: "a_baixar", label: "Faltando", tone: "missing" },
  { value: "baixando", label: "Baixando", tone: "downloading" },
  { value: "salvo", label: "No servidor", tone: "saved" },
  { value: "all", label: "Todos", tone: "all" },
];
const REMEMBER_PRESETS = ["selected"];

function readPref(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

function writePref(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}

function rememberedStatusChip() {
  const value = readPref(STATUS_CHIP_KEY, "a_baixar");
  return STATUS_CHIPS.some((chip) => chip.value === value) ? value : "a_baixar";
}

function missingFirstPreferred() {
  return readPref(MISSING_FIRST_KEY, "1") !== "0";
}

/* Icones dos selos: sempre acompanham texto, a cor nunca e o unico sinal. */
const STATUS_ICONS = {
  missing: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><path d="M8 2.5v7m0 0L5 6.8M8 9.5l3-2.7M3 12.5h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  downloading: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.8v2.6h-2.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  saved: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><path d="M3.2 8.4l3 3 6.6-6.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  suggestion: '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false"><path d="M8 2.6l1.5 3.2 3.5.4-2.6 2.4.7 3.5L8 10.3l-3.1 1.8.7-3.5L3 6.2l3.5-.4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
};

const SPOTLIGHT_IDS = [
  "pilar-racionais",
  "pilar-mj",
  "pilar-bob",
  "klj-nabatida",
  "lat-canserbero",
  "lat-cultura",
  "br-fbc",
  "pilar-stromae",
];
const HOME_ARTIST_IDS = ["lat-manu-chao", "extra-charlie-brown-jr", "reg-matisyahu", "bon-skrillex"];

const RADIO_COVERS = new Map([
  ["2000 FM - R&B & Hip-Hop", "2000-fm"],
  ["90s90s Hip-Hop & Rap", "90s90s"],
  ["Alpha MPB", "alpha-mpb"],
  ["Bossa Jazz Brasil", "bossa-jazz-brasil"],
  ["FIP Groove", "fip-groove"],
  ["FIP Hip-Hop", "fip-hip-hop"],
  ["FIP Reggae", "fip-reggae"],
  ["FIP World / Musiques du Monde", "fip-world"],
  ["FUNKY RADIO", "funky-radio"],
  ["Hot 108 JAMZ", "hot-108"],
  ["Kiss FM 92.5", "kiss-fm"],
  ["La Grosse Radio Reggae", "la-grosse-reggae"],
  ["Latina Reggaeton", "latina-reggaeton"],
  ["Latina Salsa", "latina-salsa"],
  ["MGT Forró", "mgt-forro"],
  ["Novabrasil FM São Paulo", "novabrasil"],
  ["Olímpica Stereo Medellín", "olimpica-stereo"],
  ["Rádio 105 FM", "radio-105"],
  ["Rádio Batuta MPB", "radio-batuta"],
  ["Rádio Charme", "radio-charme"],
  ["Rádio Cultura Brasil", "cultura-brasil"],
  ["Rádio Eldorado FM", "eldorado-fm"],
  ["Rádio Forró", "radio-forro"],
  ["Rádio Forró Tradicional", "forro-tradicional"],
  ["Rádio Reggae Brasil", "reggae-brasil"],
  ["Rádio Soul One", "soul-one"],
  ["Rádio Yard Sounds", "yard-sounds"],
]);

const PODCAST_DATE = new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium", timeZone: "UTC" });

const WAVE_HEIGHTS = [
  24, 38, 55, 42, 70, 88, 60, 48, 82, 95, 68, 45, 76, 92, 62, 40,
  58, 85, 100, 72, 50, 64, 90, 78, 52, 36, 66, 86, 94, 60, 44, 74,
  88, 65, 48, 80, 96, 70, 50, 62, 84, 72, 46, 58, 78, 64, 42, 30,
];

const state = {
  mode: "crate",
  layout: "discog", // discog | grid | list
  artistView: "list",
  preset: "all",
  data: null,
  items: [],
  radios: [],
  podcasts: [],
  activePodcast: null,
  selectionFilter: "all",
  statusFilter: "all",
  collectionFilter: "all",
  axisFilter: "all",
  onlyMissingAlbums: true,
  search: "",
  sort: "order",
  spotlightIdx: 0,
  focusedItemId: null,
  focusedAlbum: null, // { itemId, key, artist, name, raw, year }
  deckItemId: null,
  deckAlbumKey: null,
  deckRadioUrl: null,
  previewRequest: null,
};

let audioEl = document.getElementById("audio-el");
const seekEl = document.getElementById("deck-seek");
const playEl = document.getElementById("deck-play-btn");
const WAVEFORM_KEY = "discoteca_waveform";
const waveforms = [];
let waveformMode = "fixed";
let waveformFrame = 0;
let waveformTheme = "";
let waveformColors;
let waveformContext;
let waveformSignal;
let directAudio;
let waveformReadable = false;
let deckVolume = .85;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const rootStyle = getComputedStyle(document.documentElement);
const entranceTiming = {
  easing: rootStyle.getPropertyValue("--motion-ease").trim(),
  page: parseFloat(rootStyle.getPropertyValue("--motion-page")),
  panel: parseFloat(rootStyle.getPropertyValue("--motion-panel")),
  scroll: parseFloat(rootStyle.getPropertyValue("--motion-scroll")),
};
const entrances = new Map();
const vinylLabels = document.querySelectorAll(".vinyl-label");
const menuMedia = matchMedia("(max-width: 880px)");
const inspectorMedia = matchMedia("(max-width: 1170px)");
const rail = document.getElementById("left-rail");
const inspector = document.getElementById("right-panel");
const inspectorCard = document.getElementById("inspector-card");
const libraryOverview = document.getElementById("library-overview");
const backdrop = document.getElementById("drawer-backdrop");
const settings = document.getElementById("settings");
const settingsHeading = document.getElementById("settings-heading");
const settingsAdvanced = document.getElementById("settings-advanced");
let settingsReturn = null;
const catalogFilters = document.getElementById("catalog-filters");
const searchInput = document.getElementById("search-input");
const menuButton = document.getElementById("btn-menu");
const inspectorButton = document.getElementById("btn-open-inspector");
let activeDrawer = null;
let drawerTrigger = null;
const HISTORY_KEY = "discoteca_playback_history";
let playbackHistory = readPlaybackHistory();
let currentPlayback = null;
let lastPositionPush = 0;
const playQueue = { list: [], index: -1 };
const prefetchedTracks = new Set();
let updateInstall;
let playerView = null;
let lastPlaybackWrite = 0;
let vinylPlaying = false;
let vinylArtwork = null;
let restoringWorkspace = false;
audioEl.volume = deckVolume;
catalogFilters.open = false; /* a barra de situacao vem primeiro; estilos ficam sob "Filtros" */

function enterSurface(element, kind) {
  if (!element || reduceMotion.matches || document.hidden) return;
  entrances.get(element)?.cancel();
  const shift = kind === "panel" ? 6 : 10;
  const animation = element.animate(
    [{ opacity: .72, translate: `0 ${shift}px` }, { opacity: 1, translate: "0 0" }],
    { id: `discoteca-${kind}`, duration: entranceTiming[kind], easing: entranceTiming.easing },
  );
  entrances.set(element, animation);
  const clear = () => {
    if (entrances.get(element) === animation) entrances.delete(element);
  };
  animation.onfinish = animation.oncancel = clear;
}

reduceMotion.addEventListener("change", () => {
  if (reduceMotion.matches) for (const animation of entrances.values()) animation.cancel();
});

function initScrollEntrances() {
  const targets = "[data-reveal], .artist-section, .podcast-card, .radio-card";
  const revealed = new WeakSet();
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting, intersectionRatio } of entries) {
      if (!isIntersecting || intersectionRatio < .12) continue;
      observer.unobserve(target);
      revealed.add(target);
      if (window.scrollY > 8 && !restoringWorkspace) enterSurface(target, "scroll");
    }
  }, { threshold: .12, rootMargin: "0px 0px -32px 0px" });

  function watch(node, added) {
    if (!(node instanceof Element)) return;
    if (node.matches(targets)) {
      if (added && !revealed.has(node)) observer.observe(node);
      else observer.unobserve(node);
    }
  }
  const changes = new MutationObserver((records) => {
    for (const record of records) {
      record.removedNodes.forEach(node => watch(node, false));
      record.addedNodes.forEach(node => watch(node, true));
    }
  });
  function configure() {
    if (reduceMotion.matches) {
      observer.disconnect();
      changes.disconnect();
      return;
    }
    document.querySelectorAll(targets).forEach(node => watch(node, true));
    for (const id of ["catalog-container", "podcasts-grid", "radios-grid"]) {
      changes.observe(document.getElementById(id), { childList: true });
    }
  }
  reduceMotion.addEventListener("change", configure);
  configure();
}

function paintVinylArtwork(art) {
  const url = art || null;
  if (url === vinylArtwork) return;
  vinylArtwork = url;
  for (const label of vinylLabels) label.innerHTML = coverMarkup(url, "♪");
}

function syncVinylPhase() {
  if (reduceMotion.matches) return;
  const phase = document.getElementById("deck-disc").getAnimations()[0]?.currentTime;
  if (typeof phase !== "number") return;
  for (const record of document.querySelectorAll("#player-view .vinyl-disc")) {
    const animation = record.getAnimations()[0];
    if (animation) animation.currentTime = phase;
  }
}

function updateVinylMotion() {
  document.documentElement.toggleAttribute("data-vinyl-playing", vinylPlaying && !document.hidden);
  requestWaveformPaint();
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
}

function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

const sizeNumber = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

function downloadSize(media, count) {
  if (!Number.isFinite(media?.sizeBytes) || media.sizeBytes <= 0) return "";
  const [unit, scale] = media.sizeBytes >= 1e9 ? ["GB", 1e9] : media.sizeBytes >= 1e6 ? ["MB", 1e6] : ["KB", 1e3];
  const partial = count !== undefined && media.sizedCount < count;
  return `${media.sizeEstimated ? "≈ " : ""}${sizeNumber.format(media.sizeBytes / scale)} ${unit}${partial ? " (parcial)" : ""}`;
}

function artistDownloadSize(albums) {
  const entries = [...albums.values()].filter(size => size?.sizeBytes > 0);
  return downloadSize({
    sizeBytes: entries.reduce((sum, size) => sum + size.sizeBytes, 0),
    sizeEstimated: entries.some(size => size.sizeEstimated),
    sizedCount: entries.length,
  }, albums.size) + (entries.length === albums.size && entries.some(size => size.sizedCount < size.trackCount) ? " (parcial)" : "");
}

/* Theme Persistence */
const THEME_KEY = "discoteca_color_preference";
const systemTheme = matchMedia("(prefers-color-scheme: dark)");

window.setTheme = applyTheme;
let themePreference;
try { themePreference = localStorage.getItem(THEME_KEY); } catch {}
applyTheme(themePreference);
systemTheme.addEventListener("change", () => {
  if (document.documentElement.dataset.themePreference === "auto") applyTheme("auto");
});

function applyTheme(theme) {
  const selected = theme === "light" || theme === "dark" ? theme : "auto";
  document.documentElement.dataset.theme = selected === "auto"
    ? (systemTheme.matches ? "dark" : "light")
    : selected;
  document.documentElement.dataset.themePreference = selected;
  try { localStorage.setItem(THEME_KEY, selected); } catch {}
  requestWaveformPaint();
  document.querySelectorAll(".theme-btn").forEach((button) => {
    const active = button.dataset.t === selected;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active);
  });
}

function initQuality() {
  const buttons = document.querySelectorAll("#quality-mode [data-quality]");
  const status = document.getElementById("quality-status");
  function update() {
    const selected = readQuality();
    for (const button of buttons) {
      const active = button.dataset.quality === selected;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active);
    }
    if (status) {
      status.hidden = false;
      status.textContent = wantsEconomy()
        ? "Próximas faixas: Opus 192 kbps (economiza dados)."
        : "Próximas faixas: original sem perdas (FLAC).";
    }
  }
  for (const button of buttons) {
    button.addEventListener("click", () => {
      try { localStorage.setItem(QUALITY_KEY, button.dataset.quality); } catch {}
      update();
    });
  }
  navigator.connection?.addEventListener?.("change", update);
  update();
}

function initWaveforms() {
  try { waveformMode = localStorage.getItem(WAVEFORM_KEY) === "animated" ? "animated" : "fixed"; } catch {}
  const modes = document.querySelectorAll("#waveform-mode [data-waveform-mode]");
  function updateMode() {
    for (const mode of modes) {
      const selected = mode.dataset.waveformMode === waveformMode;
      mode.classList.toggle("active", selected);
      mode.setAttribute("aria-pressed", selected);
    }
    updateWaveformSourceStatus();
    wakeWaveformAudio();
    requestWaveformPaint();
  }
  for (const mode of modes) {
    mode.addEventListener("click", () => {
      waveformMode = mode.dataset.waveformMode === "animated" ? "animated" : "fixed";
      try { localStorage.setItem(WAVEFORM_KEY, waveformMode); } catch {}
      updateMode();
    });
  }
  const canvasWaves = new Map();
  const resize = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      const wave = canvasWaves.get(target);
      wave.width = contentRect.width;
      wave.height = contentRect.height;
    }
    requestWaveformPaint();
  });
  for (const element of document.querySelectorAll(".waveform")) {
    const canvas = element.querySelector("canvas");
    const input = element.querySelector("input");
    const tooltip = element.querySelector(".waveform-time");
    const wave = { canvas, context: canvas.getContext("2d"), input, tooltip, target: null, drag: null, width: 0, height: 0 };
    waveforms.push(wave);
    canvasWaves.set(canvas, wave);
    resize.observe(canvas);

    function point(event) {
      const bounds = input.getBoundingClientRect();
      return bounds.width > 0 ? Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)) : 0;
    }
    function preview(next) {
      wave.target = next;
      requestWaveformPaint();
    }
    input.addEventListener("pointermove", event => {
      if (input.disabled || (event.pointerType === "touch" && wave.drag === null)) return;
      preview(point(event));
    });
    input.addEventListener("pointerleave", () => { if (wave.drag === null) preview(null); });
    input.addEventListener("pointerdown", event => {
      if (input.disabled || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      input.focus({ preventScroll: true });
      input.setPointerCapture(event.pointerId);
      wave.drag = event.pointerId;
      preview(point(event));
    });
    input.addEventListener("pointerup", event => {
      if (wave.drag !== event.pointerId) return;
      wave.drag = null;
      if (!input.disabled) seekWaveform(point(event) * Number(input.max));
      preview(event.pointerType === "touch" ? null : point(event));
    });
    input.addEventListener("lostpointercapture", () => {
      if (wave.drag === null) return;
      wave.drag = null;
      preview(null);
    });
    input.addEventListener("input", () => seekWaveform(input.valueAsNumber));
    input.addEventListener("keydown", event => {
      if (input.disabled || !["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(event.key)) return;
      event.preventDefault();
      seekWaveform(audioEl.currentTime + (["ArrowLeft", "ArrowDown"].includes(event.key) ? -1 : 1));
    });
  }
  reduceMotion.addEventListener("change", updateMode);
  updateMode();
}

function updateWaveformSourceStatus() {
  const status = document.getElementById("waveform-source-status");
  if (!status) return;
  const unavailable = waveformMode === "animated" && currentPlayback && !waveformReadable;
  status.hidden = !unavailable;
  status.textContent = unavailable ? "A fonte atual não disponibiliza o sinal. As barras ficam fixas durante a reprodução." : "";
}

function wakeWaveformAudio(prepareOnly = false) {
  const existingGraph = waveformSignal?.element === audioEl;
  if (!existingGraph && (waveformMode !== "animated" || reduceMotion.matches || (!prepareOnly && !waveformReadable))) return;
  let context = waveformContext;
  if (!context) {
    const AudioEngine = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioEngine) return;
    try { waveformContext = context = new AudioEngine(); } catch { return; }
  }
  const element = audioEl;
  function attach() {
    if (prepareOnly || context.state !== "running" || element !== audioEl || !waveformReadable
      || waveformMode !== "animated" || reduceMotion.matches || waveformSignal) return;
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = .68;
    // Observe the signal before applying the playback volume.
    const output = context.createGain();
    output.gain.value = deckVolume;
    analyser.connect(output).connect(context.destination);
    try {
      context.createMediaElementSource(element).connect(analyser);
    } catch {
      analyser.disconnect();
      output.disconnect();
      return;
    }
    element.volume = 1;
    const bins = new Float32Array(analyser.frequencyBinCount);
    const levels = new Float32Array(64);
    const binWidth = context.sampleRate / analyser.fftSize;
    const limits = Array.from({length: levels.length + 1}, (_, index) =>
      Math.min(bins.length - 1, Math.round((42 * (14000 / 42) ** (index / levels.length)) / binWidth)));
    waveformSignal = {element, analyser, output, bins, levels, limits};
    requestWaveformPaint();
  }
  if (context.state === "running") attach();
  else context.resume().then(attach, () => {});
}

function readWaveformLevels() {
  const {analyser, bins, limits, levels} = waveformSignal;
  analyser.getFloatFrequencyData(bins);
  for (let index = 0; index < levels.length; index++) {
    const first = limits[index];
    const end = Math.max(first + 1, limits[index + 1]);
    let peak = -82;
    for (let bin = first; bin < end; bin++) peak = Math.max(peak, bins[bin]);
    levels[index] = Math.min(1, (peak + 82) / 59);
  }
  return levels;
}

/* Streams transcodificados (Opus) nao informam a duracao ao navegador: usa a duracao conhecida da faixa. */
function deckDuration() {
  if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) return audioEl.duration;
  return currentPlayback?.knownDuration > 0 ? currentPlayback.knownDuration : 0;
}

function seekWaveform(time) {
  if (seekEl.disabled || !Number.isFinite(time)) return;
  audioEl.currentTime = Math.max(0, Math.min(deckDuration(), time));
  updateDeckProgress();
}

function requestWaveformPaint() {
  if (waveforms.length && !waveformFrame && !document.hidden) waveformFrame = requestAnimationFrame(drawWaveforms);
}

function drawWaveforms() {
  waveformFrame = 0;
  const dur = Number(seekEl.max);
  const time = audioEl.currentTime || 0;
  const fixed = waveformMode === "fixed";
  const motionAllowed = !reduceMotion.matches;
  const animating = !fixed && waveformSignal?.element === audioEl
    && waveformContext?.state === "running" && vinylPlaying && !audioEl.seeking && motionAllowed;
  const levels = animating ? readWaveformLevels() : null;
  const theme = document.documentElement.dataset.theme;
  if (waveformTheme !== theme) {
    const style = getComputedStyle(document.documentElement);
    waveformColors = [style.getPropertyValue("--accent").trim(), style.getPropertyValue("--accent-2").trim()];
    waveformTheme = theme;
  }
  for (const wave of waveforms) {
    const { canvas, input, context, tooltip, drag, width, height } = wave;
    if (!width || height < 4 || !context) continue;
    const dpr = devicePixelRatio;
    const pixels = Math.round(width * dpr);
    const rows = Math.round(height * dpr);
    if (canvas.width !== pixels || canvas.height !== rows) {
      canvas.width = pixels;
      canvas.height = rows;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    if (input.disabled) wave.target = null;
    const target = wave.target;
    const progress = input.disabled ? 0 : Math.min(1, Math.max(0, drag !== null && target !== null ? target : time / dur));
    const count = Math.max(1, Math.min(fixed ? 160 : 88, Math.floor(width / (fixed ? 4 : 6))));
    const spacing = width / count;
    const barWidth = Math.min(spacing * 0.63, fixed ? 2.5 : 5);
    const bars = new Path2D();
    for (let i = 0; i < count; i++) {
      const center = (i + 0.5) * spacing;
      const distance = target === null ? 48 : Math.abs(target * width - center);
      const zoom = fixed && motionAllowed ? 1 + 0.40 * Math.max(0, 1 - distance / 48) : 1;
      const band = levels ? (i + .5) * (levels.length - 1) / count : 0;
      const low = Math.floor(band);
      const magnitude = levels ? .95 * (levels[low] + (levels[low + 1] - levels[low]) * (band - low))
        : .65 * WAVE_HEIGHTS[i % WAVE_HEIGHTS.length] / 100;
      const h = Math.min(height - 2, Math.max(2, height * magnitude * zoom));
      bars.roundRect(center - barWidth / 2, (height - h) / 2, barWidth, h, barWidth / 2);
    }
    const [accent, coral] = waveformColors;
    context.fillStyle = accent;
    context.globalAlpha = levels && input.disabled ? .78 : .29;
    context.fill(bars);
    context.globalAlpha = 1;
    if (progress > 0) {
      if (wave.gradientWidth !== width || wave.gradientTheme !== theme) {
        const gradient = context.createLinearGradient(0, 0, width, 0);
        gradient.addColorStop(0.24, accent);
        gradient.addColorStop(0.70, coral);
        wave.gradient = gradient;
        wave.gradientWidth = width;
        wave.gradientTheme = theme;
      }
      context.save();
      context.beginPath();
      context.rect(0, 0, width * progress, height);
      context.clip();
      context.fillStyle = wave.gradient;
      context.fill(bars);
      context.restore();
    }
    if (tooltip.hidden !== (target === null)) tooltip.hidden = target === null;
    if (target !== null) {
      const label = fmtTime(target * dur);
      if (tooltip.textContent !== label) tooltip.textContent = label;
      const marker = `${target * 100}%`;
      if (tooltip.style.getPropertyValue("--wave-target") !== marker) tooltip.style.setProperty("--wave-target", marker);
      context.fillStyle = accent;
      context.globalAlpha = 0.72;
      context.fillRect(target * width - 0.5, 1, 1, height - 2);
      context.globalAlpha = 1;
    }
  }
  if (animating) requestWaveformPaint();
}

/* Album Helpers */
function parseAlbumEntry(raw, fallbackYear) {
  const m = String(raw || "").match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (m) {
    const inside = m[2];
    const yr = (inside.match(/\d{4}/) || [])[0] || fallbackYear || "";
    return { name: m[1].trim(), year: yr, raw: String(raw) };
  }
  return { name: String(raw || "").trim(), year: fallbackYear || "", raw: String(raw || "") };
}

function getItemAlbums(it) {
  const list = it.highlights && it.highlights.length ? it.highlights : [it.title];
  const localAlbums = it.localFiles?.albums || {};
  return list.map((raw) => {
    const parsed = parseAlbumEntry(raw, it.year);
    const key = parsed.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "album";
    const savedSt = (it.albumStates && it.albumStates[key]) || {};
    const localAlb = localAlbums[raw] || null;
    const selected = savedSt.selected !== undefined ? savedSt.selected : !!it.selected;
    let status;
    if (savedSt.status) {
      status = localAlb?.present && (savedSt.status === "a_baixar" || savedSt.status === "baixando") ? "salvo" : savedSt.status;
    } else if (localAlb?.present) {
      status = "salvo";
    } else if (localAlb?.pending) {
      status = "baixando";
    } else if (list.length === 1) {
      status = it.status || "a_baixar";
    } else {
      status = it.status === "completo" ? "completo" : "a_baixar";
    }
    return {
      ...parsed,
      key,
      selected,
      status,
      localPresent: Boolean(localAlb?.present),
      localPending: Boolean(localAlb?.pending),
      navidromeUrl: localAlb?.navidromeUrl || null,
      songCount: localAlb?.songCount || 0,
      folder: localAlb?.folder || null,
      pendingSource: localAlb?.pendingSource || null,
      pendingName: localAlb?.pendingName || null,
      downloadSize: it.albumSizes?.[raw],
    };
  });
}

function isAlbumSaved(alb) {
  return SAVED_STATUSES.includes(alb.status);
}

function getItemProgress(it) {
  const albums = getItemAlbums(it);
  const total = albums.length;
  let saved = 0;
  let downloading = 0;
  let toDownload = 0;
  let selectedTotal = 0;
  let selectedSaved = 0;
  let selectedMissing = 0;
  let missingBytes = 0;
  let missingSized = 0;
  for (const alb of albums) {
    const albSaved = isAlbumSaved(alb);
    if (albSaved) saved++;
    else if (alb.status === "baixando") downloading++;
    else toDownload++;
    if (alb.selected) {
      selectedTotal++;
      if (albSaved) selectedSaved++;
      else selectedMissing++;
    }
    if (!albSaved && Number.isFinite(alb.downloadSize?.sizeBytes) && alb.downloadSize.sizeBytes > 0) {
      missingBytes += alb.downloadSize.sizeBytes;
      missingSized++;
    }
  }
  const remaining = total - saved;
  const estGb = Number(it.estGb) || 0;
  const missingGb = missingSized === remaining && missingBytes > 0
    ? missingBytes / 1e9
    : total > 0 ? estGb * (remaining / total) : 0;
  return {
    albums,
    total,
    saved,
    downloading,
    toDownload,
    remaining,
    selectedTotal,
    selectedSaved,
    selectedMissing,
    missingGb,
    pct: total > 0 ? Math.round((saved / total) * 100) : 0,
    isPartial: saved > 0 && remaining > 0,
    isComplete: total > 0 && remaining === 0,
    inbox: it.localFiles?.serverPending?.length || 0,
    hasDownloading: downloading > 0 || Boolean(it.localFiles?.serverPending?.length),
  };
}

/* GB que ainda falta de um album: tamanho real quando ha, senao a fatia da estimativa do artista. */
function albumGb(it, prog, alb) {
  const bytes = alb.downloadSize?.sizeBytes;
  if (Number.isFinite(bytes) && bytes > 0) return bytes / 1e9;
  return prog.total > 0 ? (Number(it.estGb) || 0) / prog.total : 0;
}

function albumInScope(alb) {
  if (state.selectionFilter === "selected") return alb.selected;
  if (state.selectionFilter === "unselected") return !alb.selected;
  return true;
}

function albumMatchesStatus(alb, status) {
  if (status === "a_baixar") return !isAlbumSaved(alb);
  if (status === "baixando") return alb.status === "baixando";
  if (status === "salvo") return isAlbumSaved(alb);
  return true;
}

/* Resumo do recorte atual (Na lista / Sugestoes / Todos) em albuns: alimenta a barra de situacao. */
function getScopeStats() {
  const stats = { total: 0, saved: 0, missing: 0, downloading: 0, missingGb: 0, artists: 0 };
  for (const it of state.items) {
    const prog = getItemProgress(it);
    let albumsDownloading = 0;
    let hasMissing = false;
    let inScope = false;
    for (const alb of prog.albums) {
      if (!albumInScope(alb)) continue;
      inScope = true;
      stats.total++;
      if (isAlbumSaved(alb)) { stats.saved++; continue; }
      stats.missing++;
      hasMissing = true;
      stats.missingGb += albumGb(it, prog, alb);
      if (alb.status === "baixando") albumsDownloading++;
    }
    if (hasMissing) stats.artists++;
    if (inScope && hasMissing) stats.downloading += Math.max(albumsDownloading, prog.inbox);
  }
  return stats;
}

function getCollectionProgress() {
  let selTotal = 0;
  let selSaved = 0;
  let selDownloading = 0;
  let selMissing = 0;
  let selMissingGb = 0;
  let partialItems = 0;
  let missingItems = 0;
  let downloadingItems = 0;
  let allMissing = 0;
  for (const it of state.items) {
    const prog = getItemProgress(it);
    allMissing += prog.remaining;
    if (prog.isPartial) partialItems++;
    if (prog.hasDownloading && prog.remaining > 0) downloadingItems++;
    if (prog.selectedMissing > 0) missingItems++;
    for (const alb of prog.albums) {
      if (!alb.selected) continue;
      selTotal++;
      if (isAlbumSaved(alb)) selSaved++;
      else if (alb.status === "baixando") {
        selDownloading++;
        selMissing++;
      } else {
        selMissing++;
      }
    }
    for (const alb of prog.albums) {
      if (alb.selected && !isAlbumSaved(alb)) selMissingGb += albumGb(it, prog, alb);
    }
  }
  const pct = selTotal > 0 ? Math.round((selSaved / selTotal) * 100) : 0;
  return {
    selTotal,
    selSaved,
    selDownloading,
    selMissing,
    selToDownload: Math.max(0, selMissing - selDownloading),
    selMissingGb,
    partialItems,
    missingItems,
    downloadingItems,
    allMissing,
    pct,
  };
}

function isMissingFocusMode() {
  return state.preset === "missing" || state.statusFilter === "a_baixar" || state.statusFilter === "parcial" || state.statusFilter === "baixando";
}

function itemMatchesStatus(it, statusFilter) {
  if (statusFilter === "all") return true;
  const prog = getItemProgress(it);
  if (statusFilter === "parcial") return prog.isPartial;
  if (statusFilter === "baixando") return prog.hasDownloading && prog.albums.some((alb) => albumInScope(alb) && !isAlbumSaved(alb));
  if (statusFilter === "a_baixar" || statusFilter === "salvo") {
    return prog.albums.some((alb) => albumInScope(alb) && albumMatchesStatus(alb, statusFilter));
  }
  return it.status === statusFilter;
}

function visibleAlbumsForItem(it) {
  const prog = getItemProgress(it);
  const status = state.statusFilter;
  const onlyMissing = (status === "parcial" || (state.preset === "missing" && status === "all")) && state.onlyMissingAlbums;
  return prog.albums.filter((alb) => {
    if (!albumInScope(alb)) return false;
    // Download sem album identificado (so o lote na inbox): mostra o que ainda falta do artista.
    if (status === "baixando") return alb.status === "baixando" || (prog.downloading === 0 && !isAlbumSaved(alb));
    if (status === "a_baixar" || status === "salvo") return albumMatchesStatus(alb, status);
    return !onlyMissing || !isAlbumSaved(alb);
  });
}

function albumCoverUrl(artist, rawAlbum) {
  return `/api/album-cover?artist=${encodeURIComponent(artist)}&album=${encodeURIComponent(rawAlbum)}&v=2`;
}

/* Capas originais tem 1000 px (~190 KB). Listas pedem miniaturas (w=192/384/640) gerada no servidor. */
function thumb(url, width) {
  if (!url || /^(?:data:|blob:|https?:)/i.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}w=${width}`;
}

function albumThumb(artist, rawAlbum, width = 384) {
  return thumb(albumCoverUrl(artist, rawAlbum), width);
}

const sceneKey = "discoteca_scenery";
const sceneButtons = [...document.querySelectorAll("[data-scene]")];
const validScenes = new Set(sceneButtons.map(button => button.dataset.scene));

function applyScenery(scene) {
  const selected = validScenes.has(scene) ? scene : "horizonte";
  document.documentElement.style.setProperty("--scenery-image", `url("/scenery/${selected}.svg?v=2")`);
  for (const button of sceneButtons) button.setAttribute("aria-pressed", button.dataset.scene === selected);
}

try { applyScenery(localStorage.getItem(sceneKey)); }
catch { applyScenery("horizonte"); }
for (const button of sceneButtons) {
  button.addEventListener("click", () => {
    const scene = button.dataset.scene;
    applyScenery(scene);
    try { localStorage.setItem(sceneKey, scene); } catch {}
  });
}
window.addEventListener("storage", event => {
  if (event.key === sceneKey || event.key === null) applyScenery(event.newValue);
});

/* Data Loaders */
/* O service worker responde /api/catalog na hora com a copia salva e revalida em segundo plano.
   `fresh` pula essa copia (ex.: depois de "Conferir arquivos"). */
const CATALOG_CACHE = "discoteca-data-v1";

function invalidateCatalogCache() {
  try { caches?.open(CATALOG_CACHE).then(cache => cache.delete("/api/catalog")).catch(() => {}); } catch {}
}

function updateHomelabLinks(configuredNavidromeUrl) {
  const catalog = new URL(location.origin);
  const ports = catalog.protocol === "https:"
    ? { navidrome: 8470, lidarr: 8471, importer: 8474, files: 8473 }
    : { navidrome: 4533, lidarr: 8686, importer: 8474, files: 8088 };

  let navidrome = null;
  if (configuredNavidromeUrl) {
    try {
      const candidate = new URL(configuredNavidromeUrl);
      const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])$/;
      if (["http:", "https:"].includes(candidate.protocol) &&
          !candidate.username && !candidate.password &&
          (!loopback.test(candidate.hostname) || loopback.test(catalog.hostname))) {
        navidrome = candidate;
      }
    } catch {
      // The default port on the catalog host still provides a usable link.
    }
  }

  for (const link of document.querySelectorAll("[data-homelab-link]")) {
    const service = link.dataset.homelabLink;
    const target = new URL("/", catalog);
    target.port = ports[service];
    link.href = service === "navidrome" && navidrome ? navidrome.href : target.href;
  }
}

async function fetchCatalog({ fresh = false, quiet = false } = {}) {
  const request = new AbortController();
  const timeout = setTimeout(() => request.abort(), 15000);
  let res;
  try {
    res = await fetch("/api/catalog", { signal: request.signal, cache: fresh ? "no-cache" : "default" });
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) throw new Error("Não foi possível carregar a discoteca.");
  const etag = res.headers.get("ETag");
  if (quiet && etag && etag === state.catalogEtag) return;
  const data = await res.json();
  state.catalogEtag = etag;
  state.data = data;
  state.items = data.items || [];
  updateHomelabLinks(data.navidromeUrl);
  if (!state.focusedItemId && state.items.length) {
    state.focusedItemId = getSpotlightItems()[0].id;
  }
  renderAll({ keep: true });
}

let catalogRefreshTimer = 0;
function refreshCatalogQuietly() {
  clearTimeout(catalogRefreshTimer);
  catalogRefreshTimer = setTimeout(() => {
    if (restoringWorkspace || !state.data) return;
    fetchCatalog({ quiet: true }).catch(() => {});
  }, 150);
}
navigator.serviceWorker?.addEventListener("message", (event) => {
  if (event.data?.type === "catalog-updated") refreshCatalogQuietly();
});

async function loadCatalog() {
  const notice = document.getElementById("catalog-error");
  const retry = document.getElementById("btn-retry-catalog");
  const restoreFocus = document.activeElement === retry;
  const summary = document.getElementById("section-sub");
  if (retry.disabled) return;
  retry.disabled = true;
  summary.textContent = "Carregando biblioteca…";
  try {
    await fetchCatalog();
    notice.hidden = true;
    const dashboard = document.getElementById("home-dashboard");
    if (!dashboard.hidden && !restoringWorkspace) enterSurface(dashboard, "page");
    if (restoreFocus) document.getElementById("section-title").focus({ preventScroll: true });
  } catch {
    summary.textContent = "Biblioteca indisponível";
    notice.hidden = false;
    if (!restoringWorkspace && await offlineView.hasSaved() && state.mode === "crate" && state.preset === "all") window.openCollection("offline");
  } finally {
    retry.disabled = false;
    if (restoreFocus && !notice.hidden) retry.focus({ preventScroll: true });
  }
}

async function loadRadios() {
  const refresh = document.getElementById("btn-refresh-radios");
  const summary = document.getElementById("radios-summary");
  const restoreFocus = document.activeElement === refresh;
  if (refresh.disabled) return;
  refresh.disabled = true;
  summary.textContent = "Carregando estações…";
  try {
    const res = await fetch("/api/radios");
    if (!res.ok) throw new Error("Estações indisponíveis");
    const data = await res.json();
    state.radios = data.radios || [];
    document.getElementById("badge-radios").textContent = state.radios.length;
    const count = state.radios.length;
    summary.textContent = count ? `${count} ${count === 1 ? "estação disponível" : "estações disponíveis"}` : "Nenhuma estação disponível.";
    renderRadios();
    renderHomeMetrics();
    renderHomeShortcuts();
  } catch {
    summary.textContent = state.radios.length
      ? "Atualização indisponível. Mostrando as últimas estações."
      : "As estações estão indisponíveis. Tente atualizar.";
  } finally {
    refresh.disabled = false;
    if (restoreFocus && document.activeElement === document.body) refresh.focus({ preventScroll: true });
  }
}

async function loadPodcasts() {
  const notice = document.getElementById("podcasts-notice");
  const message = notice.querySelector("p");
  const retry = notice.querySelector("button");
  const restoreFocus = document.activeElement === retry;
  if (retry.disabled) return;
  retry.disabled = true;
  notice.hidden = false;
  message.textContent = "Carregando episódios…";
  try {
    const res = await fetch("/api/podcasts");
    if (!res.ok) throw new Error("Podcasts indisponíveis");
    const data = await res.json();
    state.podcasts = (data.shows || []).map(show => ({ ...show, count: show.episodes.length }));
    const totalEps = state.podcasts.reduce((a, p) => a + (p.count || 0), 0);
    document.getElementById("badge-podcasts").textContent = totalEps;
    renderPodcasts(totalEps);
    renderHomeMetrics();
    renderHomeShortcuts();
    schedulePodcastRefresh();
    notice.hidden = state.podcasts.length > 0;
    message.textContent = notice.hidden ? "" : "Nenhum episódio na biblioteca do homelab.";
    retry.hidden = true;
    if (restoreFocus) document.querySelector("#view-podcasts h2").focus({ preventScroll: true });
  } catch {
    message.textContent = "Não foi possível carregar os podcasts.";
    retry.hidden = false;
  } finally {
    retry.disabled = false;
    if (restoreFocus && !retry.hidden) retry.focus({ preventScroll: true });
  }
}

/* Download pedido para um álbum (POST /api/direct com itemId + albumKey): o job informa
   receivedBytes, totalBytes e progress (0..1, ou null quando o servidor remoto não diz o tamanho). */
function albumJob(itemId, albumKey) {
  return (state.data?.jobs || []).find((job) => job.itemId === itemId && job.albumKey === albumKey && job.status === "running") || null;
}

function downloadLabel(job) {
  if (!job) return "Baixando";
  if (typeof job.progress === "number") return `Baixando ${Math.floor(job.progress * 100)}%`;
  return job.receivedBytes ? `Baixando · ${sizeNumber.format(job.receivedBytes / 1048576)} MB` : "Baixando";
}

/* Atualiza só os selos de progresso já desenhados, sem redesenhar o catálogo a cada consulta. */
function paintAlbumProgress() {
  for (const el of document.querySelectorAll("[data-dl]")) {
    const [itemId, albumKey] = el.dataset.dl.split("::");
    const job = albumJob(itemId, albumKey);
    const label = el.querySelector("[data-dl-label]");
    if (label) label.textContent = downloadLabel(job);
    const bar = el.querySelector("[data-dl-bar]");
    if (bar) {
      const known = typeof job?.progress === "number";
      bar.hidden = !known;
      if (known) bar.style.setProperty("--dl", `${Math.round(job.progress * 100)}%`);
    }
  }
}

let lastJobsSnapshot = "";
let lastAlbumJobs = "";
async function refreshJobs() {
  try {
    const res = await fetch("/api/jobs");
    const data = await res.json();
    if (state.data) {
      const snapshot = JSON.stringify([data.jobs, data.importLog]);
      state.data.jobs = data.jobs || [];
      state.data.importLog = data.importLog || "";
      if (snapshot !== lastJobsSnapshot) {
        lastJobsSnapshot = snapshot;
        renderJobs();
        paintAlbumProgress();
        // Quando um pedido de álbum termina ou falha, o estado do álbum mudou no servidor.
        const albumJobs = JSON.stringify(state.data.jobs.filter((job) => job.albumKey).map((job) => [job.id, job.status]));
        if (albumJobs !== lastAlbumJobs) {
          const settled = lastAlbumJobs !== "";
          lastAlbumJobs = albumJobs;
          if (settled) refreshCatalogQuietly();
        }
      }
    }
  } catch {}
}

/* Sem tarefas em andamento a consulta e rara; com a aba oculta, nenhuma. */
let jobsTimer = 0;
function scheduleJobs() {
  clearTimeout(jobsTimer);
  const active = state.data?.jobs?.some(job => job.status === "running");
  jobsTimer = setTimeout(async () => {
    if (!document.hidden) await refreshJobs();
    scheduleJobs();
  }, active ? 4000 : 20000);
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { refreshJobs(); scheduleJobs(); }
});

function startStorageUpdates() {
  const meter = document.getElementById("disk-meter");
  const status = document.getElementById("kpi-disk-status");
  const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
  let pending = false;
  let lastDisk = null;
  let lastCount = null;

  function render() {
    const count = lastCount;
    const tracks = count === null ? "Contagem indisponível"
      : `${number.format(count)} ${count === 1 ? "faixa" : "faixas"} no homelab`;
    const { totalBytes, usedBytes, freeBytes } = lastDisk || {};
    const used = lastDisk ? Math.max(0, Math.min(1, usedBytes / totalBytes)) : 0;
    const toGb = (bytes) => `${number.format(bytes / 1e9)}\u00a0GB`;
    const labels = {
      "kpi-disk-tracks": tracks,
      "kpi-disk-used": lastDisk ? `${Math.round(used * 100)}%` : "—",
      "kpi-disk-free": lastDisk ? `${toGb(freeBytes)} livres de ${toGb(totalBytes)}` : "Espaço livre indisponível",
    };
    for (const [id, text] of Object.entries(labels)) {
      const label = document.getElementById(id);
      if (label.textContent !== text) label.textContent = text;
    }
    meter.style.setProperty("--used-angle", `${used * 360}deg`);
  }

  async function refresh() {
    if (pending || document.hidden) return;
    pending = true;
    try {
      const res = await fetch("/api/storage", { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error("Storage status unavailable");
      const disk = await res.json();
      const hasCount = Number.isSafeInteger(disk.trackCount) && disk.trackCount >= 0;
      const hasDisk = Number.isFinite(disk.totalBytes) && disk.totalBytes > 0
        && Number.isFinite(disk.freeBytes) && Number.isFinite(disk.usedBytes);
      if (hasDisk) lastDisk = disk;
      if (hasCount) lastCount = disk.trackCount;
      status.hidden = hasDisk && hasCount;
    } catch {
      status.hidden = false;
    } finally {
      render();
      pending = false;
    }
  }

  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", refresh);
  setInterval(refresh, 30000);
  refresh();
}

function normalizeCatalogSearch(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function getFilteredItems() {
  const q = normalizeCatalogSearch(state.search.trim());
  let list = state.items.filter((it) => {
    const prog = getItemProgress(it);
    if (state.selectionFilter === "selected" && !it.selected && prog.selectedTotal === 0) return false;
    if (state.selectionFilter === "unselected" && it.selected) return false;
    if (state.preset === "missing") {
      if (state.selectionFilter === "selected" && prog.selectedMissing === 0) return false;
      if (state.selectionFilter !== "selected" && prog.remaining === 0) return false;
    }
    if (state.preset === "saved" && prog.saved === 0 && !isSavedItem(it)) return false;
    if (state.preset === "discographies" && !isDiscography(it)) return false;
    if (!itemMatchesStatus(it, state.statusFilter)) return false;
    if (state.collectionFilter !== "all" && it.collection !== state.collectionFilter) return false;
    if (state.axisFilter !== "all" && it.axis !== state.axisFilter) return false;
    if (q) {
      const hay = [it.artist, it.title, it.axis, it.collection, it.subgenre, it.reference, it.description, ...(it.highlights || [])];
      if (!normalizeCatalogSearch(hay.join(" ")).includes(q)) return false;
    }
    return true;
  });

  if (state.sort === "artist") list = [...list].sort((a, b) => a.artist.localeCompare(b.artist, "pt-BR"));
  else if (state.sort === "missing") {
    list = [...list].sort((a, b) => {
      const pa = getItemProgress(a);
      const pb = getItemProgress(b);
      if (pb.remaining !== pa.remaining) return pb.remaining - pa.remaining;
      return a.artist.localeCompare(b.artist, "pt-BR");
    });
  } else if (state.sort === "almost") {
    list = [...list].sort((a, b) => {
      const pa = getItemProgress(a);
      const pb = getItemProgress(b);
      const ra = pa.isPartial ? 0 : pa.remaining > 0 ? 1 : 2;
      const rb = pb.isPartial ? 0 : pb.remaining > 0 ? 1 : 2;
      if (ra !== rb) return ra - rb;
      if (pa.remaining !== pb.remaining) return pa.remaining - pb.remaining;
      return pb.pct - pa.pct;
    });
  } else if (state.sort === "status") {
    list = [...list].sort((a, b) => {
      const pa = getItemProgress(a);
      const pb = getItemProgress(b);
      if (pb.pct !== pa.pct) return pb.pct - pa.pct;
      return pb.saved - pa.saved;
    });
  } else if (state.sort === "size") list = [...list].sort((a, b) => (b.estGb || 0) - (a.estGb || 0));
  return list;
}

/* Situacao padrao ao abrir uma lista: "Faltando" em Minha lista/Catalogo (ou a ultima escolha do dono). */
function defaultStatusFilter(preset) {
  if (preset === "missing") return "a_baixar";
  return REMEMBER_PRESETS.includes(preset) ? rememberedStatusChip() : "all";
}

function catalogFilterDefaults(preset) {
  return {
    axisFilter: "all",
    statusFilter: defaultStatusFilter(preset),
    collectionFilter: "all",
    selectionFilter: preset === "selected" || preset === "missing" ? "selected" : "all",
  };
}

/* A situacao fica nos chips da barra de status; so estilo, colecao e recorte contam como filtro da biblioteca. */
function activeCatalogFilters() {
  const { statusFilter, ...defaults } = catalogFilterDefaults(state.preset);
  return Object.entries(defaults).filter(([key, value]) => state[key] !== value).length;
}

function resetCatalogFilters(clearSearch = false) {
  Object.assign(state, catalogFilterDefaults(state.preset), { statusFilter: state.preset === "missing" ? "a_baixar" : "all" });
  if (clearSearch) searchInput.value = state.search = "";
  renderRail();
  renderCatalog();
  document.getElementById("section-title").focus();
}

function renderEmptyCatalog(message, filters) {
  const catalog = document.getElementById("catalog-container");
  const search = Boolean(state.search.trim());
  const action = filters && search ? "Limpar busca e filtros" : search ? "Limpar busca" : "Limpar filtros";
  catalog.className = "";
  catalog.innerHTML = `<div class="view-state">
    <p>${esc(message)}</p>
    ${filters || search ? `<button class="soft-btn" type="button" onclick="resetCatalogFilters(${search})">${action}</button>` : ""}
  </div>`;
}

/* Render Sidebar & Genre Pills */
function renderRail() {
  const items = state.items;
  const collections = ["all", ...Array.from(new Set(items.map((i) => i.collection)))];
  document.getElementById("filter-collection").innerHTML = collections
    .map((c) => {
      const count = c === "all" ? items.length : items.filter((i) => i.collection === c).length;
      const lbl = c === "all" ? "Todas as coleções" : c;
      return `<button class="rail-btn ${state.collectionFilter === c ? "active" : ""}" aria-pressed="${state.collectionFilter === c}" onclick="setFilter('collectionFilter', ${esc(JSON.stringify(c))})"><span>${esc(lbl)}</span><span class="rc">${count}</span></button>`;
    })
    .join("");

  const statusOptions = [
    ["all", "Todos os status"],
    ["a_baixar", "Faltando baixar"],
    ["parcial", "Parciais (incompletos)"],
    ["baixando", "Baixando / Inbox"],
    ["salvo", "No servidor"],
  ];
  document.getElementById("filter-status").innerHTML = statusOptions
    .map(([st, lbl]) => {
      const count = st === "all" ? items.length : items.filter((i) => itemMatchesStatus(i, st)).length;
      return `<button class="rail-btn ${state.statusFilter === st ? "active" : ""}" aria-pressed="${state.statusFilter === st}" onclick="setFilter('statusFilter', '${st}')"><span>${lbl}</span><span class="rc">${count}</span></button>`;
    })
    .join("");

  const axes = ["all", ...Array.from(new Set(items.map((i) => i.axis)))];
  document.getElementById("genre-pills").innerHTML = axes
    .map((ax) => {
      const lbl = ax === "all" ? "Todos os estilos" : ax;
      return `<button class="gpill ${state.axisFilter === ax ? "active" : ""}" aria-pressed="${state.axisFilter === ax}" onclick="setFilter('axisFilter', ${esc(JSON.stringify(ax))})">${esc(lbl)}</button>`;
    })
    .join("");
}

/* Render Spotlight Carousel */
function getSpotlightItems() {
  const picked = SPOTLIGHT_IDS.map((id) => state.items.find((i) => i.id === id)).filter(Boolean);
  return picked.length ? picked : state.items.slice(0, 6);
}

function renderSpotlight() {
  const list = getSpotlightItems();
  document.querySelector(".spot-controls").hidden = list.length < 2;
  if (!list.length) return;
  state.spotlightIdx = ((state.spotlightIdx % list.length) + list.length) % list.length;
  const it = list[state.spotlightIdx];
  const album = it.highlights?.length ? getItemAlbums(it)[0] : null;
  const title = album?.name || it.artist;
  const artOriginal = album ? albumCoverUrl(it.artist, album.raw) : it.coverUrl;
  const art = thumb(artOriginal, 640);

  document.getElementById("spot-badge").textContent = album ? "Álbum em destaque" : it.axis;
  document.getElementById("spot-title").textContent = title;
  document.getElementById("spot-meta").textContent = album
    ? `${albumCredit(it, album)} · ${album.year}`
    : `${it.year} · ${it.albumsCount} álbuns na curadoria`;
  document.getElementById("spot-desc").textContent = it.description;
  document.getElementById("spot-cover").innerHTML = coverMarkup(art, title);
  document.getElementById("spot-bg").style.backgroundImage = art ? `url(${JSON.stringify(thumb(artOriginal, 192))})` : "none";

  const play = document.getElementById("spot-play");
  const focus = document.getElementById("spot-focus");
  play.disabled = false;
  focus.disabled = false;
  play.onclick = () => album
    ? window.playAlbumPreview(it.id, album.key, it.artist, album.raw)
    : window.playPreview(it.id);
  focus.textContent = album ? "Ver álbum" : "Ver discografia";
  focus.onclick = () => window.focusItem(it.id, album?.key);
  const likeBtn = document.getElementById("spot-like");
  const selected = album?.selected ?? it.selected;
  likeBtn.disabled = false;
  likeBtn.classList.toggle("liked", !!selected);
  likeBtn.setAttribute("aria-pressed", !!selected);
  likeBtn.textContent = selected ? "♥" : "♡";
  likeBtn.onclick = () => album
    ? window.toggleAlbumState(it.id, album.key, { selected: !selected })
    : window.toggleSelected(it.id, !selected);

  document.getElementById("spot-dots").innerHTML = list
    .map((slide, idx) => `<button type="button" class="spot-dot ${idx === state.spotlightIdx ? "active" : ""}" onclick="goSpotlight(${idx})" aria-label="${esc(slide.artist)}" aria-current="${idx === state.spotlightIdx}"></button>`)
    .join("");
}

window.stepSpotlight = function (delta) {
  state.spotlightIdx += delta;
  renderSpotlight();
  enterSurface(document.querySelector(".spot-copy"), "panel");
};
window.goSpotlight = function (idx) {
  if (idx === state.spotlightIdx) return;
  state.spotlightIdx = idx;
  renderSpotlight();
  enterSurface(document.querySelector(".spot-copy"), "panel");
  document.querySelector(".spot-dot.active")?.focus();
};

function isSavedItem(item) {
  return item.localFiles?.present || SAVED_STATUSES.includes(item.status);
}

function isDiscography(item) {
  return item.kind === "Discografia" || item.tier === "Pilar";
}

function coverMarkup(url, fallback, lazy = false) {
  return url
    ? `<img src="${esc(url)}" alt="" decoding="async"${lazy ? ' loading="lazy"' : ""} data-fallback="${esc(fallback)}" onerror="this.parentNode.textContent=this.dataset.fallback" />`
    : esc(fallback);
}

function albumCredit(item, album) {
  const credit = album?.raw.match(/\(([^()]+),\s*(?:19|20)\d{2}\)$/)?.[1]?.trim();
  return credit && !/^(?:com\s|ao vivo\b|edição\b|reedi|póstum|dir\.|deluxe\b|vol\b)/i.test(credit) ? credit : item.artist;
}

function catalogArtists(items) {
  const artists = new Map();
  for (const item of items) {
    for (const album of getItemAlbums(item)) {
      const name = albumCredit(item, album);
      const key = name.toLocaleLowerCase("pt-BR");
      if (!artists.has(key)) artists.set(key, { name, item, album, titles: new Map() });
      artists.get(key).titles.set(album.name, album.downloadSize);
    }
  }
  return [...artists.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

function renderHomeMetrics() {
  const items = state.items;
  const prog = getCollectionProgress();
  const albumCount = items.reduce((count, item) => count + getItemAlbums(item).length, 0);
  const metrics = [
    ["◔", "peach", "Faltam baixar", prog.selMissing, "openCollection('missing')"],
    ["♡", "periwinkle", "Minha Lista", items.filter(item => item.selected).length, "openCollection('selected')"],
    ["♫", "lavender", "Discografias", items.filter(isDiscography).length, "openCatalog('discog')"],
    ["◎", "sky", "Álbuns", albumCount, "openCatalog('grid')"],
    ["♬", "lavender", "Podcasts", state.podcasts.length, "openCollection('podcasts')"],
    ["◉", "sky", "Rádios", state.radios.length, "openCollection('radios')"],
  ];
  document.getElementById("home-metrics").innerHTML = metrics.map(([icon, tone, label, count, action]) => `
    <button class="home-metric" type="button" onclick="${action}">
      <span class="home-metric-icon" data-tone="${tone}" aria-hidden="true">${icon}</span>
      <span class="home-metric-copy"><span>${label}</span><strong>${count}</strong></span>
    </button>`).join("");
}

function renderHomeShelves() {
  const picks = HOME_ARTIST_IDS.map(id => state.items.find(item => item.id === id)).filter(Boolean);
  const artists = [...picks, ...getSpotlightItems().filter(item => !picks.includes(item))].slice(0, 4);
  document.getElementById("home-artists").innerHTML = artists.map(item => `
    <button class="home-artist" type="button" onclick="focusItem('${item.id}', null)" title="${esc(item.artist)}">
      <span class="home-tile-art">${coverMarkup(thumb(item.coverUrl, 192), item.artist.slice(0, 2))}</span>
      <strong>${esc(item.artist)}</strong>
    </button>`).join("");
  document.getElementById("home-albums").innerHTML = getSpotlightItems().slice(0, 4).map(item => {
    const album = getItemAlbums(item)[0];
    const artist = albumCredit(item, album);
    return `<button class="home-album" type="button" onclick="focusItem('${item.id}', '${album.key}')" aria-label="Detalhes de ${esc(album.name)}, ${esc(artist)}">
      <span class="home-tile-art">${coverMarkup(albumThumb(item.artist, album.raw, 192), album.name)}</span>
      <strong>${esc(album.name)}</strong><small>${esc(artist)}</small>
    </button>`;
  }).join("");
}

function renderHomeShortcuts() {
  const prog = getCollectionProgress();
  const episodes = state.podcasts.reduce((sum, p) => sum + (p.count || 0), 0);
  const missingNote = prog.selMissing
    ? `${prog.selMissing} ${prog.selMissing === 1 ? "álbum" : "álbuns"} · ≈ ${sizeNumber.format(prog.selMissingGb)} GB`
    : "Tudo salvo no homelab";
  const shortcuts = [
    ["◔", "Faltando baixar", missingNote, "missing"],
    ["♫", "Podcasts", `${episodes} episódios`, "podcasts"],
    ["◉", "Rádios ao vivo", `${state.radios.length} estações`, "radios"],
  ];
  document.getElementById("home-shortcuts").innerHTML = shortcuts.map(([icon, title, note, view]) => `
    <button class="home-shortcut" type="button" onclick="openCollection('${view}')">
      <span class="home-shortcut-icon" aria-hidden="true">${icon}</span>
      <span class="home-shortcut-copy"><strong>${title}</strong><small>${note}</small></span>
      <span class="listening-action" aria-hidden="true">→</span>
    </button>`).join("");
}

function renderHomeNext() {
  const prog = getCollectionProgress();
  const allBtn = document.getElementById("home-next-all");
  if (allBtn) {
    allBtn.hidden = prog.selMissing === 0;
    allBtn.innerHTML = `Ver todos (${prog.selMissing}) <span aria-hidden="true">→</span>`;
  }
  const withMissing = state.items
    .map((item) => ({ item, prog: getItemProgress(item) }))
    .filter(({ prog: p }) => p.selectedMissing > 0)
    .sort((a, b) => {
      // Prioritize almost-complete partial discographies first!
      const ra = a.prog.isPartial ? 0 : 1;
      const rb = b.prog.isPartial ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return a.prog.selectedMissing - b.prog.selectedMissing;
    });
  const rows = withMissing.flatMap(({ item, prog: p }) => {
    const album = p.albums.find(entry => entry.selected && !isAlbumSaved(entry));
    return album ? [{ item, album, prog: p }] : [];
  }).slice(0, 3);
  document.getElementById("home-next").innerHTML = rows.length ? rows.map(({ item, album, prog: p }) => {
    const note = p.isPartial
      ? `${albumCredit(item, album)} · falta ${p.selectedMissing} de ${p.total}`
      : `${albumCredit(item, album)}${album.year ? ` · ${album.year}` : ""}`;
    return `<button type="button" class="listening-row" onclick="focusItem('${item.id}', '${album.key}')" aria-label="Ver detalhes de ${esc(album.name)}, ${esc(albumCredit(item, album))}">
      <span class="listening-art">${coverMarkup(albumThumb(item.artist, album.raw, 192), "♪")}</span>
      <span class="listening-copy"><strong>${esc(album.name)}</strong><small>${esc(note)}</small></span>
      <span class="status-pill ${album.status === "baixando" ? "is-downloading" : "is-missing"}">${album.status === "baixando" ? "Baixando" : "Falta"}</span>
    </button>`;
  }).join("") : '<p class="home-empty">Todos os álbuns da sua lista já estão salvos!</p>';
}

/* Render Right Stats Card */
function renderStats() {
  const items = state.items;
  const selected = items.filter((i) => i.selected);
  const saved = items.filter((i) => getItemProgress(i).saved > 0 || isSavedItem(i));
  const prog = getCollectionProgress();

  document.getElementById("nav-cnt-discographies").textContent = items.filter(isDiscography).length;
  document.getElementById("nav-cnt-sel").textContent = selected.length;
  document.getElementById("nav-cnt-saved").textContent = saved.length;
  const navMissing = document.getElementById("nav-cnt-missing");
  if (navMissing) {
    navMissing.textContent = prog.selMissing;
    navMissing.classList.toggle("is-zero", prog.selMissing === 0);
  }
  const kpiMissing = document.getElementById("kpi-missing");
  if (kpiMissing) kpiMissing.textContent = `${prog.selMissing}`;
  document.getElementById("kpi-selected").textContent = `${selected.length}`;
  document.getElementById("kpi-saved").textContent = `${saved.length}`;
  document.getElementById("kpi-albums").textContent = prog.selMissing
    ? `Faltam ≈ ${sizeNumber.format(prog.selMissingGb)} GB em ${prog.missingItems} ${prog.missingItems === 1 ? "artista" : "artistas"}`
    : prog.selTotal ? `Todos os ${prog.selTotal} álbuns da lista estão salvos` : "";

  const pctEl = document.getElementById("kpi-progress-pct");
  const savedBar = document.getElementById("kpi-progress-saved");
  const dlBar = document.getElementById("kpi-progress-downloading");
  const copyEl = document.getElementById("kpi-progress-copy");
  if (pctEl && savedBar && dlBar && copyEl) {
    const savedPct = prog.selTotal ? (prog.selSaved / prog.selTotal) * 100 : 0;
    const dlPct = prog.selTotal ? (prog.selDownloading / prog.selTotal) * 100 : 0;
    pctEl.textContent = `${prog.pct}%`;
    savedBar.style.width = `${savedPct}%`;
    dlBar.style.width = `${dlPct}%`;
    copyEl.textContent = prog.selTotal
      ? `${prog.selSaved} de ${prog.selTotal} álbuns salvos · faltam ${prog.selMissing}`
      : "Selecione discos para acompanhar o progresso.";
  }

  renderHomeMetrics();
  renderHomeShortcuts();
  renderHomeNext();
}

/* Estado do album: faltando / baixando / no servidor / sugestao. Selo com icone + texto sobre a capa. */
const ALBUM_STATE_LABELS = { missing: "Falta baixar", downloading: "Baixando", saved: "No servidor", suggestion: "Sugestão" };

function albumStateKind(alb) {
  if (isAlbumSaved(alb)) return "saved";
  if (alb.status === "baixando") return "downloading";
  return alb.selected ? "missing" : "suggestion";
}

/* Render Album Tile (Clean Gallery Sleeve) */
function renderAlbumTile(it, alb, showArtist = false) {
  const composite = `${it.id}::${alb.key}`;
  const isPlaying = state.deckAlbumKey === composite && !audioEl.paused;
  const isFocused = state.focusedItemId === it.id && state.focusedAlbum?.key === alb.key;
  const kind = albumStateKind(alb);
  const label = ALBUM_STATE_LABELS[kind];
  const source = kind === "downloading" && alb.pendingSource ? ` title="Baixando · ${esc(alb.pendingSource)}"` : "";
  const size = downloadSize(alb.downloadSize, alb.downloadSize?.trackCount);

  return `
    <div class="album-tile st-${kind} ${isPlaying ? "is-playing" : ""} ${isFocused ? "active-focus" : ""}" data-album-card="${esc(composite)}">
      <div class="tile-art-stage">
        <div class="tile-cover">
          <img src="${esc(albumThumb(it.artist, alb.raw, 384))}" alt="" width="154" height="154" loading="lazy" decoding="async" onerror="this.remove()" />
          <span class="tile-state is-${kind}"${source}${kind === "downloading" ? ` data-dl="${esc(composite)}"` : ""} aria-hidden="true">${STATUS_ICONS[kind]}<span${kind === "downloading" ? " data-dl-label" : ""}>${kind === "downloading" ? esc(downloadLabel(albumJob(it.id, alb.key))) : label}</span></span>
          <div class="tile-fb-artist" aria-hidden="true">${esc(it.artist)}</div>
          <div class="tile-fb-title" aria-hidden="true">${esc(alb.name)}</div>
          <div class="tile-hover-bar">
            <button class="tile-inc ${alb.selected ? "on" : ""}" onclick="toggleAlbumState('${it.id}', '${alb.key}', {selected: ${!alb.selected}})" aria-label="${esc(alb.name)} na minha lista" aria-pressed="${alb.selected}">${alb.selected ? "✓" : "+"}</button>
            <button class="tile-play" onclick="playAlbumPreview('${it.id}', '${alb.key}', ${esc(JSON.stringify(it.artist))}, ${esc(JSON.stringify(alb.raw))})" aria-label="${isPlaying ? "Pausar" : "Ouvir prévia de"} ${esc(alb.name)}">${isPlaying ? "❚❚" : "▶"}</button>
          </div>
        </div>
      </div>
      <button class="tile-title tile-focus" onclick="focusItem('${it.id}', '${alb.key}')" aria-label="Detalhes de ${esc(alb.name)}, ${esc(it.artist)}. ${label}" title="${esc(alb.raw)}">${esc(alb.name)}</button>
      ${showArtist ? `<div class="tile-artist">${esc(it.artist)}</div>` : ""}
      <div class="tile-sub">
        <span>${esc([alb.year, size].filter(Boolean).join(" · "))}</span>
      </div>
    </div>`;
}

/* Render Main Catalog */
/* Renderizacao incremental: o catalogo tem ~140 secoes / ~460 capas. Montar tudo de uma vez
   travava o celular; agora entra o primeiro bloco e o resto chega conforme a rolagem. */
const chunked = { el: null, list: [], renderOne: null, next: 0, size: 12, observer: null, sentinel: null };

function stopChunks() {
  chunked.observer?.disconnect();
  chunked.observer = null;
  chunked.sentinel?.remove();
  chunked.sentinel = null;
  chunked.list = [];
  chunked.next = 0;
}

function appendChunk(count) {
  const { el, list, renderOne } = chunked;
  if (!el || chunked.next >= list.length) return;
  const end = Math.min(list.length, chunked.next + count);
  el.insertAdjacentHTML("beforeend", list.slice(chunked.next, end).map(renderOne).join(""));
  chunked.next = end;
  if (end >= list.length) stopChunks();
}

function flushCatalogChunks() {
  if (chunked.list.length) appendChunk(chunked.list.length);
}

function renderChunked(el, list, renderOne, { first = 8, size = 10, keep = false } = {}) {
  const alreadyShown = keep && chunked.el === el ? chunked.next : 0;
  stopChunks();
  Object.assign(chunked, { el, list, renderOne, next: 0, size });
  const initial = Math.min(list.length, Math.max(first, alreadyShown));
  el.innerHTML = list.slice(0, initial).map(renderOne).join("");
  chunked.next = initial;
  if (initial >= list.length) { stopChunks(); return; }
  if (!("IntersectionObserver" in window)) { flushCatalogChunks(); return; }
  const sentinel = document.createElement("div");
  sentinel.className = "chunk-sentinel";
  sentinel.setAttribute("aria-hidden", "true");
  el.after(sentinel);
  chunked.sentinel = sentinel;
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some(entry => entry.isIntersecting) || chunked.observer !== observer) return;
    appendChunk(chunked.size);
    if (chunked.observer === observer) {  // ainda ha itens: pede nova checagem (a sentinela pode seguir visivel)
      observer.unobserve(sentinel);
      observer.observe(sentinel);
    }
  }, { rootMargin: "1600px 0px" });
  chunked.observer = observer;
  observer.observe(sentinel);
}

function renderProgressPill(prog) {
  if (prog.isComplete) {
    return `<span class="status-pill is-complete">✓ Completa (${prog.saved}/${prog.total})</span>`;
  }
  if (prog.isPartial) {
    return `<span class="status-pill is-partial">Faltam ${prog.remaining} de ${prog.total}</span>`;
  }
  if (prog.hasDownloading) {
    return `<span class="status-pill is-downloading">↓ Baixando</span>`;
  }
  return `<span class="status-pill is-missing">${prog.total === 1 ? "Falta baixar" : `Faltam ${prog.total}`}</span>`;
}

function stateChip(kind, text) {
  return `<span class="state-chip is-${kind}">${STATUS_ICONS[kind]}<span>${text}</span></span>`;
}

/* Progresso do artista dentro do recorte atual: "2 de 6 no servidor", barra, GB que faltam e downloads. */
function renderArtistProgress(it, prog, { compact = false } = {}) {
  const scoped = prog.albums.filter(albumInScope);
  const list = scoped.length ? scoped : prog.albums;
  const total = list.length;
  const saved = list.filter(isAlbumSaved).length;
  const downloading = list.filter((alb) => !isAlbumSaved(alb) && alb.status === "baixando").length;
  const missing = total - saved;
  const inbox = prog.inbox && missing > 0 ? Math.max(downloading, prog.inbox) : downloading;
  const gb = list.reduce((sum, alb) => (isAlbumSaved(alb) ? sum : sum + albumGb(it, prog, alb)), 0);
  const gbNote = gb >= 0.05 ? ` · ≈ ${sizeNumber.format(gb)} GB` : "";
  const savedPct = total ? (saved / total) * 100 : 0;
  const dlPct = total ? (downloading / total) * 100 : 0;
  const complete = total > 0 && missing === 0;
  let chips;
  if (complete) chips = stateChip("saved", total === 1 ? "No servidor" : "Completa");
  else if (total === 1) chips = stateChip(inbox ? "downloading" : "missing", inbox ? "Baixando" : "Falta baixar");
  else chips = stateChip("missing", `${missing === 1 ? "Falta 1" : `Faltam ${missing}`}${gbNote}`) + (inbox ? stateChip("downloading", `${inbox} baixando`) : "");
  const bar = total > 1
    ? `<span class="progress-track artist-bar" aria-hidden="true"><span class="progress-fill-saved" style="width:${savedPct}%"></span><span class="progress-fill-downloading" style="width:${dlPct}%"></span></span>`
    : "";
  const text = total > 1 ? `<strong class="artist-progress-text">${saved} de ${total} no servidor</strong>` : "";
  return `<span class="artist-progress ${compact ? "is-compact" : ""}">${compact ? "" : text}${bar}<span class="artist-progress-chips">${chips}</span></span>`;
}

function renderDiscogSection(it) {
  const prog = getItemProgress(it);
  const shown = visibleAlbumsForItem(it);
  const albums = shown.length ? shown : prog.albums;
  const shownKeys = new Set(albums.map((alb) => alb.key));
  const hiddenSaved = prog.albums.filter((alb) => isAlbumSaved(alb) && albumInScope(alb) && !shownKeys.has(alb.key)).length;
  const showAll = state.statusFilter === "parcial" ? "toggleOnlyMissingAlbums(false)" : "setStatusChip('all')";
  const badge =
    it.tier === "Pilar"
      ? `<span class="pill-tag pilar">Discografia pilar</span>`
      : it.reference?.includes("KL Jay")
      ? `<span class="pill-tag klj">KL JAY</span>`
      : "";
  const sectionState = prog.isComplete ? "is-complete" : prog.remaining > 0 && it.selected ? "has-missing" : "";
  return `
          <section class="artist-section ${it.selected ? "" : "unselected"} ${sectionState} ${state.focusedItemId === it.id ? "focused" : ""}" data-item-section="${it.id}">
            <div class="artist-head">
              <button class="artist-head-left" onclick="focusItem('${it.id}', null)">
                <span class="artist-ring">${it.coverUrl ? `<img src="${esc(thumb(it.coverUrl, 192))}" alt="" loading="lazy" decoding="async" />` : esc(it.artist.slice(0, 2).toUpperCase())}</span>
                <span class="artist-label">
                  <span class="artist-h-name">${esc(it.artist)} ${badge}</span>
                  <span class="artist-h-sub">${esc(it.year)} · ${esc(it.axis)}</span>
                </span>
              </button>
              <div class="artist-head-right">
                ${renderArtistProgress(it, prog)}
                <button class="check-chip ${it.selected ? "on" : ""}" onclick="toggleSelected('${it.id}', ${!it.selected})">${it.selected ? "✓ Na lista" : "+ Incluir"}</button>
              </div>
            </div>
            <div class="sleeve-grid">
              ${albums.map((alb) => renderAlbumTile(it, alb)).join("")}
            </div>
            ${hiddenSaved > 0 ? `<p class="artist-hidden-note"><span>${hiddenSaved} ${hiddenSaved === 1 ? "álbum já no servidor oculto" : "álbuns já no servidor ocultos"}</span><button type="button" onclick="${showAll}">Mostrar todos os ${prog.total}</button></p>` : ""}
          </section>`;
}

function renderListRow(it) {
  const prog = getItemProgress(it);
  return `
      <div class="slist-row ${state.focusedItemId === it.id ? "active-focus" : ""}" data-item-row="${it.id}">
        <div class="slist-thumb">${it.coverUrl ? `<img src="${esc(thumb(it.coverUrl, 192))}" alt="" loading="lazy" decoding="async" />` : ""}</div>
        <div style="min-width:0">
          <button class="tile-title tile-focus" onclick="focusItem('${it.id}', null)">${esc(it.artist)} — ${esc(it.title)}</button>
          <div class="tile-sub"><span>${esc(it.reference)}</span></div>
        </div>
        <div class="tile-sub slist-extra"><span>${esc(it.axis)}</span></div>
        <div class="slist-extra">${renderArtistProgress(it, prog, { compact: true })}</div>
        <button class="check-chip ${it.selected ? "on" : ""}" onclick="toggleSelected('${it.id}', ${!it.selected})">${it.selected ? "✓ Na lista" : "+ Incluir"}</button>
      </div>`;
}

function renderMissingChecklistRow({ item: it, album: alb, prog }) {
  const composite = `${it.id}::${alb.key}`;
  const isFocused = state.focusedItemId === it.id && state.focusedAlbum?.key === alb.key;
  const isDownloading = alb.status === "baixando";
  const artist = albumCredit(it, alb);
  const size = downloadSize(alb.downloadSize, alb.downloadSize?.trackCount)
    || (it.estGb && prog.total ? `≈ ${sizeNumber.format(it.estGb / prog.total)} GB` : "");
  const job = isDownloading ? albumJob(it.id, alb.key) : null;
  const statusPill = isDownloading
    ? `<span class="status-pill is-downloading dl-pill" data-dl="${esc(composite)}" role="status">↓ <span data-dl-label>${esc(downloadLabel(job))}</span>${!job && alb.pendingSource ? ` · ${esc(alb.pendingSource)}` : ""}<span class="dl-bar" data-dl-bar ${typeof job?.progress === "number" ? `style="--dl:${Math.round(job.progress * 100)}%"` : "hidden"}></span></span>`
    : `<span class="status-pill is-missing">Falta baixar</span>`;
  const discogHint = prog.isPartial ? ` · ${prog.saved}/${prog.total} salvos` : "";
  return `
      <div class="checklist-row ${isFocused ? "active-focus" : ""} ${isDownloading ? "is-downloading" : ""}" data-album-card="${esc(composite)}">
        <div class="checklist-thumb">${coverMarkup(albumThumb(it.artist, alb.raw, 192), "♪", true)}</div>
        <div class="checklist-main">
          <button type="button" class="checklist-title" onclick="focusItem('${it.id}', '${alb.key}')">${esc(alb.name)}</button>
          <div class="checklist-meta">
            <span>${esc(artist)}</span>
            ${alb.year ? `<span>· ${esc(alb.year)}</span>` : ""}
            ${size ? `<span>· ${esc(size)}</span>` : ""}
            ${discogHint ? `<span>${esc(discogHint)}</span>` : ""}
          </div>
        </div>
        <div>${statusPill}</div>
        <div class="checklist-actions">
          <button type="button" class="checklist-btn" onclick="playAlbumPreview('${it.id}', '${alb.key}', ${esc(JSON.stringify(it.artist))}, ${esc(JSON.stringify(alb.raw))})" title="Ouvir prévia" aria-label="Ouvir prévia de ${esc(alb.name)}">▶</button>
          <button type="button" class="checklist-btn" onclick="focusItem('${it.id}', '${alb.key}')" title="Ver onde buscar">Buscar</button>
          <button type="button" class="checklist-btn" onclick="focusItemDownload('${it.id}', '${alb.key}')" title="Colar o link do álbum para o servidor baixar" aria-label="Pedir download de ${esc(alb.name)}">↓ Pedir</button>
          <button type="button" class="checklist-btn" onclick="focusItemUpload('${it.id}', '${alb.key}')" title="Enviar arquivos FLAC/ZIP">⬆ Subir</button>
          <button type="button" class="checklist-btn is-done" onclick="toggleAlbumState('${it.id}', '${alb.key}', {status: 'salvo'})" title="Marcar este álbum como salvo">✓ Salvo</button>
        </div>
      </div>`;
}

/* Barra de situacao: resumo do que falta + chips Faltando | Baixando | No servidor | Todos. */
function renderStatusBar(visible) {
  const bar = document.getElementById("status-bar");
  if (!bar) return;
  bar.hidden = !visible;
  if (!visible) return;

  const stats = getScopeStats();
  bar.classList.toggle("is-clear", stats.total > 0 && stats.missing === 0);
  const scopeName = { selected: "na sua lista", unselected: "nas sugestões", all: "no catálogo" }[state.selectionFilter] || "no catálogo";
  const dl = Math.min(stats.downloading, stats.missing);
  const savedPct = stats.total ? (stats.saved / stats.total) * 100 : 0;
  const dlPct = stats.total ? (dl / stats.total) * 100 : 0;
  const counts = { a_baixar: stats.missing, baixando: stats.downloading, salvo: stats.saved, all: stats.total };
  const headline = stats.total === 0
    ? "Nenhum álbum neste recorte"
    : stats.missing === 0
      ? "Tudo no servidor"
      : `${stats.missing} ${stats.missing === 1 ? "álbum falta" : "álbuns faltam"}`;
  const detail = stats.total === 0
    ? scopeName
    : stats.missing === 0
      ? `${stats.saved} de ${stats.total} álbuns ${scopeName}`
      : `${scopeName} · ≈ ${sizeNumber.format(stats.missingGb)} GB · ${stats.artists} ${stats.artists === 1 ? "artista" : "artistas"}`;
  const jump = stats.missing > 0 && state.statusFilter !== "a_baixar"
    ? `<button type="button" class="status-jump" onclick="showMissing()">Ver o que falta</button>`
    : "";
  const chips = STATUS_CHIPS.map(({ value, label, tone }) => {
    const active = state.statusFilter === value;
    const icon = tone === "all" ? "" : STATUS_ICONS[tone];
    const hint = value === "baixando" ? ' title="Downloads em andamento na inbox do servidor"' : "";
    return `<button type="button" class="status-chip is-${tone} ${active ? "active" : ""}" aria-pressed="${active}"${hint} onclick="setStatusChip('${value}')">${icon}<span>${label}</span><b>${counts[value]}</b></button>`;
  }).join("");
  const scopeBtn = (value, label) => `<button type="button" class="status-scope-btn ${state.selectionFilter === value ? "active" : ""}" aria-pressed="${state.selectionFilter === value}" onclick="setSelection('${value}')">${label}</button>`;
  const parcialToggle = state.statusFilter === "parcial"
    ? `<label class="status-toggle"><input type="checkbox" ${state.onlyMissingAlbums ? "checked" : ""} onchange="toggleOnlyMissingAlbums(this.checked)" /><span>Só os álbuns que faltam</span></label>`
    : "";

  bar.innerHTML = `
    <div class="status-bar-top">
      <div class="status-bar-copy">
        <strong>${headline}</strong>
        <span>${esc(detail)}</span>
      </div>
      ${jump}
    </div>
    <div class="progress-track status-bar-track" aria-hidden="true">
      <span class="progress-fill-saved" style="width:${savedPct}%"></span>
      <span class="progress-fill-downloading" style="width:${dlPct}%"></span>
    </div>
    <div class="status-bar-controls">
      <div class="status-chips" role="group" aria-label="Situação dos álbuns">${chips}</div>
      <div class="status-bar-extras">
        <div class="status-scope" role="group" aria-label="Recorte">${scopeBtn("selected", "Na lista")}${scopeBtn("all", "Catálogo todo")}</div>
        <button type="button" class="status-sort ${state.sort === "missing" ? "active" : ""}" aria-pressed="${state.sort === "missing"}" onclick="toggleMissingFirst()">Faltando primeiro</button>
        ${parcialToggle}
      </div>
    </div>`;
}

/* options.keep: mantem a quantidade ja renderizada (mutacoes nao devem devolver a rolagem ao topo). */
function renderCatalog(options = {}) {
  if (!state.data) return;
  catalogFilters.hidden = false;
  const list = getFilteredItems();
  const filterCount = activeCatalogFilters();
  const filterLabel = document.getElementById("catalog-filter-count");
  filterLabel.textContent = filterCount === 1 ? "1 ativo" : `${filterCount} ativos`;
  filterLabel.hidden = !filterCount;
  document.getElementById("btn-clear-filters").hidden = !filterCount;
  const artistsPage = state.preset === "artists";
  const missingMode = isMissingFocusMode();
  document.getElementById("catalog-view-controls").toggleAttribute("hidden", artistsPage);
  document.getElementById("artist-view-controls").toggleAttribute("hidden", !artistsPage);
  const listBtn = document.getElementById("btn-view-list");
  if (listBtn) {
    listBtn.textContent = missingMode ? "Checklist" : "Lista";
    listBtn.title = missingMode ? "Checklist de álbuns que faltam" : "Lista";
  }
  document.querySelectorAll("#seg-selection .qf").forEach((button) => {
    const selected = button.dataset.sel === state.selectionFilter;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", selected);
  });
  const showHome = state.mode === "crate" && state.preset === "all" && state.layout === "discog"
    && state.sort === "order" && !state.search.trim()
    && [state.axisFilter, state.collectionFilter, state.selectionFilter, state.statusFilter].every((filter) => filter === "all");
  document.getElementById("home-dashboard").hidden = !showHome;
  const title =
    state.collectionFilter !== "all"
      ? state.collectionFilter
      : state.axisFilter !== "all"
      ? state.axisFilter
      : { missing: "Faltando baixar", selected: "Minha lista", saved: "Salvos", discographies: "Discografias" }[state.preset]
        || (artistsPage ? "Artistas" : state.layout === "grid" ? "Álbuns" : "Catálogo");
  document.getElementById("section-title").textContent = title;
  renderStatusBar(state.mode === "crate" && !showHome && !artistsPage);
  const visibleAlbumCount = list.reduce((count, item) => count + visibleAlbumsForItem(item).length, 0);
  const el = document.getElementById("catalog-container");
  if (artistsPage) {
    const artists = catalogArtists(list);
    const grid = state.artistView === "grid";
    document.getElementById("section-sub").textContent = `${artists.length} ${artists.length === 1 ? "artista" : "artistas"}`;
    el.className = artists.length ? (grid ? "artist-grid" : "studio-list artist-index") : "";
    if (!artists.length) {
      stopChunks();
      renderEmptyCatalog("Nenhum artista para os filtros atuais.", filterCount);
      return;
    }
    renderChunked(el, artists, ({ name, item, album, titles }) => {
      const isCredit = name !== item.artist;
      const art = isCredit ? albumThumb(item.artist, album.raw, 192) : thumb(item.coverUrl, 192);
      const open = `focusItem('${item.id}', ${isCredit ? `'${album.key}'` : "null"})`;
      const total = artistDownloadSize(titles) || (!isCredit && item.estGb ? `≈ ${sizeNumber.format(item.estGb)} GB` : "");
      const count = [`${titles.size} ${titles.size === 1 ? "álbum" : "álbuns"}`, total].filter(Boolean).join(" · ");
      const image = art ? `<img src="${esc(art)}" alt="" loading="lazy" decoding="async" onerror="this.remove()" />` : "";
      if (grid) return `<button type="button" class="artist-grid-tile" data-item-row="${item.id}" onclick="${open}">
        <span class="artist-grid-cover" aria-hidden="true">${esc(name.slice(0, 2).toLocaleUpperCase("pt-BR"))}${image}</span>
        <strong>${esc(name)}</strong>
        <span class="artist-stat">${count}</span>
      </button>`;
      return `<div class="slist-row" data-item-row="${item.id}">
        <div class="slist-thumb">${image}</div>
        <button class="tile-title tile-focus" onclick="${open}">${esc(name)}</button>
        <span class="tile-sub slist-extra">${esc(item.axis)}</span>
        <span class="artist-stat">${count}</span>
      </div>`;
    }, { first: grid ? 24 : 30, size: 30, keep: options.keep });
    return;
  }

  document.getElementById("section-sub").textContent = state.layout === "grid" || (missingMode && state.layout === "list")
    ? `${visibleAlbumCount} ${visibleAlbumCount === 1 ? "álbum" : "álbuns"}${{ a_baixar: " faltando", baixando: " baixando", salvo: " no servidor" }[state.statusFilter] || ""}`
    : `${list.length} ${list.length === 1 ? "registro" : "registros"} · ${visibleAlbumCount} ${visibleAlbumCount === 1 ? "álbum" : "álbuns"}`;

  if (!list.length) {
    stopChunks();
    const message = state.preset === "missing" || state.statusFilter === "a_baixar"
      ? "Nada faltando neste recorte: tudo já está no servidor."
      : state.preset === "saved" && !state.items.some(isSavedItem)
        ? "Os registros salvos aparecerão aqui."
        : "Nenhum resultado para os filtros atuais.";
    renderEmptyCatalog(message, filterCount);
    return;
  }

  if (state.layout === "discog") {
    el.className = "discog-stack";
    renderChunked(el, list, renderDiscogSection, { first: 6, size: 8, keep: options.keep });
    return;
  }

  if (state.layout === "grid") {
    el.className = "gallery-grid";
    const albums = list.flatMap((item) => visibleAlbumsForItem(item).map((album) => ({ item, album })));
    if (!albums.length) {
      stopChunks();
      renderEmptyCatalog("Nenhum álbum para os filtros atuais.", filterCount);
      return;
    }
    renderChunked(el, albums, ({ item, album }) => renderAlbumTile(item, album, true), { first: 30, size: 40, keep: options.keep });
    return;
  }

  if (missingMode) {
    const entries = list.flatMap((item) => {
      const prog = getItemProgress(item);
      return visibleAlbumsForItem(item).map((album) => ({ item, album, prog }));
    });
    if (!entries.length) {
      stopChunks();
      renderEmptyCatalog("Nenhum álbum pendente para os filtros atuais.", filterCount);
      return;
    }
    el.className = "missing-checklist";
    renderChunked(el, entries, renderMissingChecklistRow, { first: 30, size: 40, keep: options.keep });
    return;
  }

  el.className = "studio-list";
  renderChunked(el, list, renderListRow, { first: 30, size: 40, keep: options.keep });
}

/* Atualiza so o que mudou (sem reconstruir centenas de capas) quando um item e alterado. */
function patchCatalogItem(id) {
  const item = state.items.find((entry) => entry.id === id);
  const dependsOnState = state.selectionFilter !== "all" || state.statusFilter !== "all"
    || ["selected", "saved", "missing"].includes(state.preset)
    || ["status", "missing", "almost"].includes(state.sort)
    || state.preset === "artists";
  if (!item || dependsOnState || !state.data) return renderCatalog({ keep: true });
  const el = document.getElementById("catalog-container");
  if (state.layout === "discog") {
    const section = el.querySelector(`[data-item-section="${CSS.escape(id)}"]`);
    if (!section) return;
    const shelf = section.querySelector(".sleeve-grid");
    const scroll = shelf?.scrollLeft || 0;
    const hadFocus = section.contains(document.activeElement);
    section.outerHTML = renderDiscogSection(item);
    const next = el.querySelector(`[data-item-section="${CSS.escape(id)}"]`);
    if (next?.querySelector(".sleeve-grid")) next.querySelector(".sleeve-grid").scrollLeft = scroll;
    if (hadFocus) next?.querySelector(".check-chip")?.focus({ preventScroll: true });
  } else if (state.layout === "list") {
    const row = el.querySelector(`[data-item-row="${CSS.escape(id)}"]`);
    if (row) row.outerHTML = renderListRow(item);
  } else {
    for (const album of getItemAlbums(item)) {
      const tile = el.querySelector(`[data-album-card="${CSS.escape(`${id}::${album.key}`)}"]`);
      if (tile) tile.outerHTML = renderAlbumTile(item, album, true);
    }
  }
}

/* Render Right Inspector Panel */
function renderInspector() {
  const it = state.items.find((x) => x.id === state.focusedItemId) || state.items[0];
  if (!it) return;
  const alb = state.focusedAlbum && state.focusedAlbum.itemId === it.id ? state.focusedAlbum : null;

  const coverSrc = alb ? albumThumb(it.artist, alb.raw, 640) : thumb(it.coverUrl, 640);
  document.getElementById("d-cover").innerHTML = coverSrc ? `<img src="${esc(coverSrc)}" alt="" onerror="this.remove()" />` : "";
  const axisIncludesCollection = it.axis === it.collection || it.axis.startsWith(`${it.collection} (`);
  document.getElementById("d-eyebrow").textContent = axisIncludesCollection ? it.axis : `${it.collection} · ${it.axis}`;
  document.getElementById("d-title").textContent = alb ? alb.name : it.title;
  const artist = albumCredit(it, alb);
  document.getElementById("d-artist").textContent = `${artist} · ${alb?.year || it.year}`;

  const playBtn = document.getElementById("btn-d-preview");
  playBtn.onclick = () => {
    if (alb) window.playAlbumPreview(it.id, alb.key, it.artist, alb.raw);
    else window.playPreview(it.id);
  };
  const tracksBtn = document.getElementById("btn-d-tracks");
  tracksBtn.hidden = !alb;
  tracksBtn.onclick = alb ? () => {
    if (activeDrawer === inspector) setDrawer(null);
    window.openNavMode("tracks", null, document.querySelector('.nav-link[data-mode="tracks"]'), {
      item: it.id, raw: alb.raw, title: alb.name,
    });
    document.getElementById("tracks-heading").focus({ preventScroll: true });
  } : null;

  const selBtn = document.getElementById("btn-d-selected");
  const isSel = alb ? alb.selected : !!it.selected;
  selBtn.classList.toggle("on", isSel);
  selBtn.textContent = isSel ? "✓ Na lista" : "+ Incluir";
  selBtn.onclick = () => {
    if (alb) window.toggleAlbumState(it.id, alb.key, { selected: !alb.selected });
    else window.toggleSelected(it.id, !it.selected);
  };

  const stSel = document.getElementById("d-status");
  stSel.value = alb ? alb.status : it.status;
  stSel.onchange = (e) => {
    if (alb) window.toggleAlbumState(it.id, alb.key, { status: e.target.value });
    else window.changeStatus(it.id, e.target.value);
  };

  const checklistEl = document.getElementById("d-discog-checklist");
  if (checklistEl) {
    const prog = getItemProgress(it);
    if (!alb && prog.total > 1) {
      checklistEl.hidden = false;
      const ordered = [...prog.albums].sort((a, b) => Number(isAlbumSaved(a)) - Number(isAlbumSaved(b)));
      checklistEl.innerHTML = `
        <div class="insp-discog-head">
          <span>Álbuns da discografia</span>
          ${renderProgressPill(prog)}
        </div>
        <ul class="insp-discog-items" role="list">
          ${ordered.map((entry) => {
            const saved = isAlbumSaved(entry);
            const dl = entry.status === "baixando";
            const cls = saved ? "is-saved" : dl ? "is-downloading" : "is-missing";
            const mark = saved ? "✓" : dl ? "↓" : "○";
            return `<li><button type="button" class="insp-discog-item ${cls}" onclick="focusItem('${it.id}', '${entry.key}')">
              <span class="insp-discog-mark" aria-hidden="true">${mark}</span>
              <span class="insp-discog-name">${esc(entry.name)}</span>
              ${entry.year ? `<span class="insp-discog-year">${esc(entry.year)}</span>` : ""}
            </button></li>`;
          }).join("")}
        </ul>`;
    } else {
      checklistEl.hidden = true;
      checklistEl.innerHTML = "";
    }
  }

  document.getElementById("d-discography-context").hidden = !alb || !it.description;
  document.getElementById("d-desc").textContent = it.description;
  document.getElementById("d-meta-grid").innerHTML = [
    ["Qualidade Alvo", it.targetFormat],
    ["Escopo", `${it.albumsCount} álb.`],
    [alb ? "Tamanho do álbum" : "Estimativa da discografia", alb
      ? downloadSize(alb.downloadSize, alb.downloadSize?.trackCount) || "Indisponível"
      : it.estGb ? `≈ ${sizeNumber.format(it.estGb)} GB` : "Indisponível"],
    ["Referência", it.reference],
    ["Subgênero", it.subgenre],
  ]
    .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
    .join("");

  const lookup = document.getElementById("d-search-links");
  lookup.parentElement.hidden = !alb;
  const term = alb ? `${artist} ${alb.name}` : artist;
  const search = encodeURIComponent(term);
  if (alb) {
    const archive = new URLSearchParams({ query: `mediatype:audio AND (${term.replace(/[():"]/g, " ")})` });
    const sites = [
      { label: "Internet Archive", url: `https://archive.org/search?${archive}` },
      { label: "RuTracker", url: `https://www.google.com/search?q=${encodeURIComponent(`site:rutracker.org/forum ${term} FLAC`)}` },
      { label: "1337x", url: `https://www.google.com/search?q=${encodeURIComponent(`site:1337x.to ${term} FLAC`)}` },
    ];
    lookup.innerHTML = sites.map(({ label, url }) =>
      `<a class="store-pill" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label} <span aria-hidden="true">↗</span></a>`
    ).join("");
  }
  const sources = [
    ...(it.sources || []).filter(source => source.album && (!alb || source.album === alb.name)),
    { label: "Qobuz BR", url: `https://www.qobuz.com/br-pt/search?q=${search}` },
    { label: "7digital", url: `https://www.7digital.com/search?q=${search}` },
    { label: "Bandcamp", url: `https://bandcamp.com/search?q=${search}&item_type=${alb ? "a" : "b"}` },
    { label: "HDtracks", url: `https://www.hdtracks.com/#/search?q=${search}` },
  ];
  document.getElementById("d-sources").innerHTML = sources
    .map((s) => `<a class="store-pill" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`)
    .join("");

  const lf = it.localFiles || {};
  const localEl = document.getElementById("d-local-files");
  if (lf.present) {
    const ndBtns = (lf.navidromeAlbums || [])
      .map((a) => `<a class="store-pill" href="${esc(a.url)}" target="_blank">▶ ${esc(a.name)} (${a.songCount})</a>`)
      .join("");
    localEl.innerHTML = `<div class="local-box ok"><strong>📥 Salvo em ~/Music/library</strong><br/>${esc((lf.formats || []).join(", "))} · ${lf.trackCount} faixas · ${lf.sizeMb} MB<div class="insp-stores" style="margin-top:8px">${ndBtns}</div></div>`;
  } else {
    localEl.innerHTML = `<div class="local-box">Nenhum arquivo deste artista detectado ainda em <code>~/Music/library</code>. Suba o .zip/.flac abaixo ou clique em <strong>↻ Conferir FLACs</strong>.</div>`;
  }

  document.getElementById("d-notes").value = it.notes || "";
  document.getElementById("d-notes-msg").textContent = "";
}

function radioCoverUrl(name) {
  const station = name.normalize("NFC").split(" (")[0].trim();
  return `/radio-covers/${RADIO_COVERS.get(station) || "radio"}.jpg`;
}

function renderRadios() {
  const el = document.getElementById("radios-grid");
  el.innerHTML = state.radios
    .map((r, index) => {
      const live = state.deckRadioUrl === r.streamUrl && !audioEl.paused && !audioEl.ended;
      const nameId = `radio-name-${index}`;
      return `
        <button type="button" class="radio-card ${live ? "live" : ""}" aria-labelledby="${nameId}" aria-pressed="${live}" onclick="playRadio(${esc(JSON.stringify(r.name))}, ${esc(JSON.stringify(r.streamUrl))})">
          <span class="radio-cover" aria-hidden="true">
            <span class="radio-image">${coverMarkup(radioCoverUrl(r.name), "◉", true)}</span>
            <span class="radio-btn">${live ? "❚❚" : "▶"}</span>
          </span>
          <span class="radio-info">
            <span class="radio-name" id="${nameId}">${esc(r.name)}</span>
            <span class="radio-sub">${live ? "Em reprodução" : "Ao vivo"}</span>
          </span>
        </button>`;
    })
    .join("");
}

const tracksView = (() => {
  const element = id => document.getElementById(id);
  const heading = element("tracks-heading");
  const summary = element("tracks-summary");
  const notice = element("tracks-notice");
  const message = notice.querySelector("p");
  const retry = element("tracks-retry");
  const table = element("track-sheet");
  const rows = element("track-rows");
  const pages = element("track-pages");
  const previous = element("tracks-prev");
  const next = element("tracks-next");
  const sort = element("track-sort");
  const details = element("track-details");
  const controls = document.querySelectorAll("[data-track-source]");
  const number = new Intl.NumberFormat("pt-BR");
  let source = "catalog";
  let filter = null;
  let query = "";
  let page = 1;
  let timer;
  let pending;
  let current = [];
  let detailId = null;

  const value = input => input === null || input === undefined || input === "" ? "—" : String(input);
  const duration = input => Number.isFinite(input) && input > 0 ? fmtTime(input) : "—";

  function setNotice(text, failed = false) {
    notice.hidden = !text;
    message.textContent = text;
    retry.hidden = !failed;
  }

  function renderTrack(track, index) {
    const credit = [track.artist, track.album].filter(Boolean).join(" · ");
    return `<tr>
      <td><button class="track-name" type="button" data-track-index="${index}" aria-haspopup="dialog">
        <strong>${esc(value(track.title))}</strong><small>${esc(credit)}</small>
      </button></td>
      <td>${esc(value(track.artist))}</td>
      <td>${esc(value(track.album))}</td>
      <td>${esc(value(track.year))}</td>
      <td class="track-duration">${duration(track.duration)}</td>
      <td class="track-duration">${esc(downloadSize(track) || "—")}</td>
    </tr>`;
  }

  function render(data) {
    current = data.tracks;
    page = data.page;
    const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));
    const count = `${number.format(data.total)} ${data.total === 1 ? "faixa" : "faixas"}`;
    const coverage = data.coverage && !filter
      ? ` · ${number.format(data.coverage.resolved)} de ${number.format(data.coverage.total)} lançamentos com faixas confirmadas` : "";
    summary.textContent = count + coverage;
    rows.innerHTML = current.map(renderTrack).join("");
    table.hidden = !current.length;
    pages.hidden = totalPages <= 1;
    previous.disabled = page <= 1;
    next.disabled = page >= totalPages;
    element("tracks-page").textContent = `Página ${number.format(page)} de ${number.format(totalPages)}`;
    const empty = query.trim() ? "Nenhuma faixa encontrada para esta busca."
      : filter ? "A lista de faixas deste álbum ainda aguarda confirmação."
        : source === "library" ? "O Navidrome ainda não indexou faixas de música no Homelab."
          : "O catálogo aguarda a identificação das faixas.";
    setNotice(current.length ? "" : empty);
  }

  async function load() {
    const request = new AbortController();
    pending = request;
    summary.textContent = "Carregando músicas…";
    setNotice("");
    table.hidden = pages.hidden = true;
    const params = new URLSearchParams({ source, q: query, page, sort: filter ? "album" : sort.value });
    if (filter) {
      params.set("item", filter.item);
      params.set("album", filter.raw);
    }
    try {
      const response = await fetch(`/api/tracks?${params}`, { signal: request.signal });
      if (!response.ok) throw new Error("Músicas indisponíveis");
      const data = await response.json();
      if (!request.signal.aborted) render(data);
    } catch {
      if (request.signal.aborted) return;
      summary.textContent = "Músicas indisponíveis";
      setNotice("Não foi possível carregar as faixas desta origem.", true);
      table.hidden = true;
      pages.hidden = true;
    }
  }

  function refresh(delay = 0) {
    clearTimeout(timer);
    pending?.abort();
    previous.disabled = next.disabled = true;
    if (delay) timer = setTimeout(load, delay);
    else return load();
  }

  function updateControls() {
    controls.forEach(button => {
      const selected = button.dataset.trackSource === source;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", selected);
    });
    element("track-album-filter").hidden = !filter;
    element("track-album-name").textContent = filter?.title || "";
    sort.parentElement.hidden = Boolean(filter);
  }

  function showTrack(track, context = current) {
    detailId = track.id;
    element("track-detail-title").textContent = value(track.title);
    const info = [
      ["Artista", track.artist], ["Álbum", track.album], ["Artista do álbum", track.albumArtist],
      ["Ano", track.year], ["Data da edição", track.editionDate], ["Gênero", track.genre],
      ["Duração", duration(track.duration)],
      ["Faixa", track.number], ["Disco", track.disc], ["Gravadora", track.label],
      ["Composição", track.composer], ["BPM", track.bpm],
      ["ISRC", Array.isArray(track.isrc) ? track.isrc.join(", ") : track.isrc],
      ["Explícita", typeof track.explicit === "boolean" ? (track.explicit ? "Sim" : "Não") : null],
      ["Formato", track.format?.toUpperCase()], ["Bitrate", track.bitRate ? `${track.bitRate} kbps` : null],
      ["Resolução", track.bitDepth ? `${track.bitDepth} bit` : null],
      ["Amostragem", track.sampleRate ? `${number.format(track.sampleRate)} Hz` : null],
      ["Canais", track.channels], [track.sizeEstimated ? "Tamanho estimado" : "Tamanho", downloadSize(track)],
      ["Adicionada em", track.addedAt?.slice(0, 10)],
      ["Origem", track.source],
    ];
    element("track-detail-data").innerHTML = info
      .filter(([, entry]) => entry !== null && entry !== undefined && entry !== "" && entry !== "—")
      .map(([label, entry]) => `<div><dt>${label}</dt><dd>${esc(String(entry))}</dd></div>`).join("");
    const link = element("track-detail-source");
    link.hidden = !track.url;
    link.href = track.url || "#";
    link.textContent = `Abrir no ${track.source}`;
    const streaming = element("track-detail-play");
    const save = element("track-detail-offline");
    const feedback = element("track-detail-feedback");
    const entry = {...track, kind: "song", fileName: `${track.title}.${track.format || "audio"}`};
    streaming.hidden = save.hidden = !track.audioUrl;
    feedback.hidden = true;
    offlineView.setSaveButton(save, entry.id);
    streaming.onclick = async () => {
      setPlayQueue(context, track);
      await playSongEntry(track, text => setOfflineMessage(feedback, text));
    };
    save.onclick = () => offlineView.save(entry, save, text => setOfflineMessage(feedback, text));
    playlistsView.prepareTrack(track);
    details.showModal();
  }

  controls.forEach(button => button.addEventListener("click", () => {
    if (source === button.dataset.trackSource) return;
    source = button.dataset.trackSource;
    filter = null;
    page = 1;
    updateControls();
    refresh();
  }));
  sort.addEventListener("change", () => { page = 1; refresh(); });
  retry.addEventListener("click", refresh.bind(null, 0));
  element("track-album-clear").addEventListener("click", () => {
    filter = null;
    page = 1;
    updateControls();
    heading.focus({ preventScroll: true });
    refresh();
  });
  function movePage(direction) {
    page += direction;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start" });
    refresh();
  }
  previous.addEventListener("click", () => movePage(-1));
  next.addEventListener("click", () => movePage(1));
  rows.addEventListener("click", event => {
    const button = event.target.closest("[data-track-index]");
    if (button) showTrack(current[Number(button.dataset.trackIndex)]);
  });
  return {
    showTrack,
    openDetailId: () => details.open ? detailId : null,
    findTrack: id => current.find(track => track.id === id),
    open(album = null) {
      if (album) {
        source = "catalog";
        query = "";
        filter = album;
        page = 1;
      }
      searchInput.value = query;
      updateControls();
      return refresh();
    },
    snapshot() {
      return { source, filter, query, page, sort: sort.value };
    },
    restore(saved) {
      source = saved?.source === "library" ? "library" : "catalog";
      query = storedText(saved?.query);
      page = Math.max(1, storedOffset(saved?.page));
      if ([...sort.options].some(option => option.value === saved?.sort)) sort.value = saved.sort;
      filter = source === "catalog" && typeof saved?.filter?.item === "string" && typeof saved.filter.raw === "string"
        ? { item: saved.filter.item, raw: saved.filter.raw, title: storedText(saved.filter.title) } : null;
    },
    search(text) {
      query = text;
      page = 1;
      refresh(200);
    },
    close() {
      clearTimeout(timer);
      pending?.abort();
      searchInput.value = state.search;
    },
    reset() {
      filter = null;
      query = "";
      page = 1;
    },
  };
})();

const playlistsView = (() => {
  const element = id => document.getElementById(id);
  const grid = element("playlist-grid");
  const section = element("playlist-selected");
  const heading = element("playlist-name");
  const rows = element("playlist-tracks");
  const status = element("playlists-status");
  const retry = element("playlists-retry");
  const editor = element("playlist-editor");
  const editorForm = element("playlist-editor-form");
  const editorName = element("playlist-editor-name");
  const editorDescription = element("playlist-editor-description");
  const editorStatus = element("playlist-editor-status");
  const addForm = element("track-playlist-form");
  const addSelect = element("track-playlist-choice");
  const addStatus = element("track-playlist-status");
  const addButton = addForm.querySelector("button");
  let cards = [];
  let activeId = "";
  let active = null;
  let editorId = "";
  let addTrack = null;
  let selection = 0;
  let loading = 0;
  let busy = false;

  const countLabel = count => `${count} ${count === 1 ? "faixa" : "faixas"}`;

  async function request(id = "", body = null) {
    const query = id ? `?${new URLSearchParams({ id })}` : "";
    const response = await fetch(`/api/playlists${query}`, body ? {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    } : {});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Não foi possível carregar a playlist.");
    return data;
  }

  function renderCards() {
    grid.innerHTML = cards.map(card => {
      const covers = card.covers.length === 4 ? card.covers : card.covers.slice(0, 1);
      const art = covers.map(url => `<span>${coverMarkup(thumb(url, covers.length === 4 ? 192 : 384), "♫", true)}</span>`).join("");
      return `<button class="playlist-tile" type="button" data-playlist-id="${esc(card.id)}"
          aria-pressed="${card.id === activeId}" aria-controls="playlist-selected">
        <span class="playlist-art${covers.length === 4 ? " mosaic" : ""}" aria-hidden="true">${art || "♫"}</span>
        <span class="playlist-card-copy"><strong>${esc(card.name)}</strong><small>${esc([countLabel(card.count), downloadSize(card, card.count)].filter(Boolean).join(" · "))}</small></span>
      </button>`;
    }).join("");
  }

  function renderList() {
    section.hidden = !active;
    if (!active) return;
    heading.textContent = active.name;
    element("playlist-description").textContent = active.description;
    const duration = active.duration ? ` · ${Math.round(active.duration / 60)} min` : "";
    element("playlist-metadata").textContent = active.count
      ? [countLabel(active.count) + duration, downloadSize(active, active.count)].filter(Boolean).join(" · ") : "Abra Músicas para adicionar a primeira faixa.";
    rows.innerHTML = active.tracks.map((track, index) => `
      <li class="playlist-track" data-track-id="${esc(track.id)}">
        <span class="playlist-position" aria-hidden="true">${index + 1}</span>
        <button class="playlist-track-info" type="button" data-track-action="detail" aria-haspopup="dialog">
          <strong>${esc(track.title)}</strong>
          <small>${esc([track.artist, track.album].filter(Boolean).join(" · "))}</small>
        </button>
        <span class="playlist-track-time">${track.duration ? fmtTime(track.duration) : "—"}</span>
        <div class="playlist-track-actions">
          <button type="button" data-track-action="up" aria-label="Subir ${esc(track.title)}" title="Subir faixa" ${index === 0 ? "disabled" : ""}>↑</button>
          <button type="button" data-track-action="down" aria-label="Descer ${esc(track.title)}" title="Descer faixa" ${index === active.count - 1 ? "disabled" : ""}>↓</button>
          <button type="button" data-track-action="remove" aria-label="Remover ${esc(track.title)}" title="Remover faixa">×</button>
        </div>
      </li>`).join("");
  }

  async function select(id, userInitiated = false) {
    const requested = ++selection;
    activeId = id;
    active = null;
    renderList();
    for (const card of grid.querySelectorAll("[data-playlist-id]")) {
      card.setAttribute("aria-pressed", card.dataset.playlistId === id);
    }
    if (!id) return;
    status.textContent = "Carregando faixas…";
    retry.hidden = true;
    try {
      const data = await request(id);
      if (requested !== selection) return;
      active = data.playlist;
      status.textContent = "";
      renderList();
      if (userInitiated) {
        enterSurface(section, "panel");
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: "start" });
      }
    } catch {
      if (requested !== selection) return;
      status.textContent = "Não foi possível carregar as faixas da playlist.";
      retry.hidden = false;
    }
  }

  async function open() {
    const requested = ++loading;
    status.textContent = "Carregando playlists…";
    retry.hidden = true;
    try {
      const data = await request();
      if (requested !== loading) return;
      cards = data.playlists;
      renderCards();
      await select(cards.some(card => card.id === activeId) ? activeId : cards[0]?.id ?? "");
    } catch {
      if (requested !== loading) return;
      status.textContent = "Não foi possível carregar as playlists.";
      retry.hidden = false;
    }
  }

  function applyUpdate(playlist) {
    ++loading;
    const index = cards.findIndex(card => card.id === playlist.id);
    if (index === -1) cards.push(playlist);
    else cards[index] = playlist;
    renderCards();
    if (activeId === playlist.id) {
      ++selection;
      active = playlist;
      renderList();
    }
  }

  function openEditor(playlist = null) {
    editorId = playlist?.id || "";
    element("playlist-editor-title").textContent = playlist ? "Editar playlist" : "Nova playlist";
    editorName.value = playlist?.name || "";
    editorDescription.value = playlist?.description || "";
    editorStatus.textContent = "";
    editor.showModal();
  }

  retry.addEventListener("click", open);
  element("playlist-create").addEventListener("click", () => openEditor());
  element("playlist-edit").addEventListener("click", () => openEditor(active));
  element("playlist-editor-cancel").addEventListener("click", () => editor.close());
  element("playlist-find").addEventListener("click", () => {
    tracksView.reset();
    window.openNavMode("tracks", null, document.querySelector('[data-mode="tracks"]'));
    searchInput.focus();
  });
  grid.addEventListener("click", event => {
    const button = event.target.closest("[data-playlist-id]");
    if (!button || (active && button.dataset.playlistId === activeId)) return;
    select(button.dataset.playlistId, true);
  });
  editorForm.addEventListener("submit", async event => {
    event.preventDefault();
    const submit = editorForm.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    editorStatus.textContent = "Salvando…";
    try {
      const { playlist } = await request("", {
        action: editorId ? "edit" : "create", id: editorId,
        name: editorName.value, description: editorDescription.value,
      });
      activeId = playlist.id;
      applyUpdate(playlist);
      editor.close();
      status.textContent = "Playlist salva.";
      heading.focus({ preventScroll: true });
    } catch (error) {
      editorStatus.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  rows.addEventListener("click", async event => {
    const button = event.target.closest("[data-track-action]");
    if (!button || !active) return;
    const trackId = button.closest("[data-track-id]").dataset.trackId;
    const action = button.dataset.trackAction;
    if (action === "detail") {
      tracksView.showTrack(active.tracks.find(track => track.id === trackId), active.tracks);
      return;
    }
    if (busy) return;
    busy = true;
    const id = active.id;
    try {
      const { playlist } = await request("", {
        action: action === "remove" ? "remove" : "move", id, trackId, direction: action === "up" ? -1 : 1,
      });
      applyUpdate(playlist);
      status.textContent = action === "remove" ? "Faixa removida." : "Ordem atualizada.";
      if (id === activeId) {
        const row = rows.querySelector(`[data-track-id="${CSS.escape(trackId)}"]`);
        (row?.querySelector(`[data-track-action="${action}"]:not(:disabled)`) ||
          row?.querySelector("[data-track-action=detail]") || heading).focus({ preventScroll: true });
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      busy = false;
    }
  });
  addForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (!addTrack || !addSelect.value || addButton.disabled) return;
    const track = addTrack;
    addButton.disabled = true;
    addStatus.textContent = "Salvando…";
    try {
      const { playlist } = await request("", { action: "add", id: addSelect.value, trackId: track.id });
      if (state.mode === "playlists") applyUpdate(playlist);
      if (addTrack === track) addStatus.textContent = `Faixa salva em ${playlist.name}.`;
    } catch (error) {
      if (addTrack === track) addStatus.textContent = error.message;
    } finally {
      if (addTrack === track) addButton.disabled = false;
    }
  });
  return {
    open,
    snapshot: () => activeId,
    restore: id => { activeId = storedText(id); },
    findTrack: id => active?.tracks.find(track => track.id === id),
    draft: () => editor.open
      ? { id: editorId, name: editorName.value, description: editorDescription.value } : null,
    restoreDraft(saved) {
      if (!saved || typeof saved.id !== "string" || (saved.id && active?.id !== saved.id)) return;
      openEditor(saved.id ? active : null);
      editorName.value = storedText(saved.name).slice(0, editorName.maxLength);
      editorDescription.value = storedText(saved.description).slice(0, editorDescription.maxLength);
    },
    async prepareTrack(track) {
      addTrack = track;
      addForm.hidden = !track.id;
      addButton.disabled = true;
      addSelect.innerHTML = "";
      addStatus.textContent = "";
      if (!track.id) return;
      try {
        const { playlists } = await request();
        if (addTrack !== track) return;
        addSelect.innerHTML = playlists.map(playlist => `<option value="${esc(playlist.id)}">${esc(playlist.name)}</option>`).join("");
        if (playlists.some(playlist => playlist.id === activeId)) addSelect.value = activeId;
        addButton.disabled = !playlists.length;
      } catch {
        if (addTrack === track) addStatus.textContent = "Playlists indisponíveis. Abra os detalhes da faixa novamente para tentar.";
      }
    },
  };
})();

function episodeCountLabel(count) {
  return `${count} ${count === 1 ? "episódio" : "episódios"}`;
}

const PODCAST_PAGE_SIZE = 30;
let podcastPage = 0;
let podcastRefreshTimer = 0;
const podcastSearch = document.getElementById("podcast-search");
const podcastSection = document.getElementById("podcast-episodes");
const podcastBody = document.getElementById("podcast-episodes-body");
const podcastPrev = document.getElementById("podcast-prev");
const podcastNext = document.getElementById("podcast-next");

function podcastFeedback(message) {
  const feedback = document.getElementById("podcast-feedback");
  feedback.textContent = message;
  feedback.hidden = !message;
}

function activePodcast() {
  return state.podcasts.find(program => program.id === state.activePodcast);
}

function podcastActions(episode) {
  const title = esc(episode.title);
  if (episode.status === "ready") {
    const saved = offlineView.saved(episode.audioUrl);
    return `<button class="soft-btn podcast-play" type="button" data-podcast-action="play" aria-label="Ouvir ${title}">▶ Ouvir</button>
      <button class="soft-btn" type="button" data-podcast-action="offline" aria-label="Salvar ${title} offline"${saved ? " disabled" : ""}>${saved ? "Salvo offline" : "↓ Salvar offline"}</button>
      <a class="soft-btn podcast-save" href="${esc(episode.audioUrl)}?download=1" download aria-label="Exportar ${title} como arquivo">Exportar</a>`;
  }
  if (episode.status === "queued" || episode.status === "downloading") {
    return `<span class="podcast-state">${episode.status === "queued" ? "Na fila" : "Baixando…"}</span>`;
  }
  const failed = episode.status === "error";
  return `${failed ? '<span class="podcast-state">Falha no download</span>' : ""}
    <button class="soft-btn" type="button" data-podcast-action="download"
      aria-label="${failed ? "Tentar baixar novamente" : "Baixar no homelab"}: ${title}">${failed ? "Tentar novamente" : "↓ Baixar no homelab"}</button>`;
}

function renderPodcastEpisode(episode) {
  const stamp = episode.publishedAt ? Date.parse(episode.publishedAt) : NaN;
  const minutes = episode.durationSeconds > 0 ? Math.round(episode.durationSeconds / 60) : null;
  const title = episode.title
    .replace(/^NerdCast\s+\d+[a-z]?\s*[-–—:]\s*/iu, "")
    .replace(/\s*(?:[-–—/]+)\s*(?:DESCE A LETRA SHOW|DL\s*SHOW)\s*#?\d+\s*$/iu, "")
    .trim();
  return `<li class="podcast-episode" data-episode-id="${esc(episode.id)}">
    ${episode.number == null ? "" : `<span class="podcast-episode-number">#${esc(episode.number)}</span>`}
    <div class="podcast-episode-copy">
      <strong>${esc(title || episode.title)}</strong>
      <div class="podcast-episode-meta">
        ${Number.isFinite(stamp) ? `<time datetime="${esc(episode.publishedAt)}">${esc(PODCAST_DATE.format(stamp))}</time>` : ""}
        ${minutes ? `<span>${minutes} min</span>` : ""}
        <span data-episode-size>${esc(downloadSize(episode) || "Tamanho indisponível")}</span>
      </div>
    </div>
    <div class="podcast-actions">${podcastActions(episode)}</div>
  </li>`;
}

function showPodcastEpisodes(program, animate = false) {
  podcastSection.hidden = !program;
  if (!program) return;
  state.activePodcast = program.id;
  document.getElementById("podcast-program-name").textContent =
    [program.title, downloadSize(program, program.count)].filter(Boolean).join(" · ");
  const term = podcastSearch.value.trim().toLocaleLowerCase("pt-BR");
  const filtered = program.episodes.filter(episode => !term
    || episode.title.toLocaleLowerCase("pt-BR").includes(term)
    || `#${episode.number ?? ""}` === term || String(episode.number) === term);
  const pages = Math.ceil(filtered.length / PODCAST_PAGE_SIZE);
  podcastPage = Math.min(podcastPage, Math.max(0, pages - 1));
  const start = podcastPage * PODCAST_PAGE_SIZE;
  const episodes = filtered.slice(start, start + PODCAST_PAGE_SIZE);
  podcastBody.innerHTML = episodes.length
    ? `<ul class="podcast-episode-list" role="list">${episodes.map(renderPodcastEpisode).join("")}</ul>`
    : '<p class="podcast-empty">Nenhum episódio encontrado.</p>';
  podcastPrev.parentElement.hidden = pages < 2;
  podcastPrev.disabled = podcastPage === 0;
  podcastNext.disabled = podcastPage + 1 >= pages;
  document.getElementById("podcast-page-label").textContent = `${start + 1}–${start + episodes.length} de ${filtered.length}`;
  if (animate) enterSurface(podcastBody, "panel");
}

function renderPodcasts(totalEps) {
  const grid = document.getElementById("podcasts-grid");
  const programs = state.podcasts;
  const active = activePodcast() || programs[0];
  document.getElementById("podcasts-summary").textContent = programs.length
    ? `${programs.length} ${programs.length === 1 ? "programa" : "programas"} · ${episodeCountLabel(totalEps)} no catálogo`
    : "";
  grid.innerHTML = programs.map((program, index) => `
    <button class="podcast-program" type="button" data-program-index="${index}" aria-controls="podcast-episodes" aria-pressed="${program === active}">
      <span class="podcast-art" aria-hidden="true">${coverMarkup(program.coverUrl, "♫")}</span>
      <span class="podcast-program-copy">
        <strong>${esc(program.title)}</strong>
        <small data-podcast-summary="${index}">${esc([episodeCountLabel(program.count), downloadSize(program, program.count)].filter(Boolean).join(" · "))}</small>
      </span>
      <span class="podcast-program-indicator" aria-hidden="true"></span>
    </button>`).join("");
  showPodcastEpisodes(active);
}

function schedulePodcastRefresh() {
  clearTimeout(podcastRefreshTimer);
  const pending = state.podcasts.some(show => show.episodes.some(ep => ep.status === "queued" || ep.status === "downloading"));
  if (!pending) return;
  podcastRefreshTimer = setTimeout(async () => {
    try {
      const response = await fetch("/api/podcasts");
      if (!response.ok) return;
      const { shows } = await response.json();
      for (const [index, show] of state.podcasts.entries()) {
        const updated = shows.find(program => program.id === show.id);
        if (!updated) continue;
        const { sizeBytes, sizeEstimated, sizedCount } = updated;
        Object.assign(show, { sizeBytes, sizeEstimated, sizedCount });
        const size = downloadSize(show, show.count);
        const summary = document.querySelector(`[data-podcast-summary="${index}"]`);
        if (summary) summary.textContent = [episodeCountLabel(show.count), size].filter(Boolean).join(" · ");
        if (show.id === state.activePodcast) {
          document.getElementById("podcast-program-name").textContent = [show.title, size].filter(Boolean).join(" · ");
        }
        const episodes = new Map(updated.episodes.map(ep => [ep.id, ep]));
        for (const item of show.episodes) {
          const fresh = episodes.get(item.id);
          if (!fresh || (fresh.status === item.status && fresh.sizeBytes === item.sizeBytes
            && fresh.sizeEstimated === item.sizeEstimated)) continue;
          Object.assign(item, fresh);
          if (show.id !== state.activePodcast) continue;
          const row = podcastBody.querySelector(`[data-episode-id="${CSS.escape(item.id)}"]`);
          if (row) {
            row.querySelector(".podcast-actions").innerHTML = podcastActions(item);
            row.querySelector("[data-episode-size]").textContent = downloadSize(item) || "Tamanho indisponível";
          }
          if (fresh.status === "ready") podcastFeedback(`Disponível para ouvir e salvar: ${item.title}`);
          if (fresh.status === "error") podcastFeedback(`Falha ao baixar: ${item.title}`);
        }
      }
    } catch {
      // Keep the last known download status and retry on the next poll.
    } finally {
      schedulePodcastRefresh();
    }
  }, 6000);
}

/* ---- Qualidade do streaming -------------------------------------------------------------
   Original = FLAC direto do servidor. Economia = Opus 192 kbps transcodificado pelo Navidrome
   (~1/4 dos dados). Automatica escolhe economia em rede movel / economia de dados / conexao lenta. */
const QUALITY_KEY = "discoteca_quality";
const QUALITY_CHOICES = ["auto", "original", "economia"];

function readQuality() {
  try {
    const saved = localStorage.getItem(QUALITY_KEY);
    return QUALITY_CHOICES.includes(saved) ? saved : "auto";
  } catch {
    return "auto";
  }
}

function wantsEconomy() {
  const preference = readQuality();
  if (preference !== "auto") return preference === "economia";
  const connection = navigator.connection;
  if (!connection) return false;
  return Boolean(connection.saveData || connection.type === "cellular"
    || ["slow-2g", "2g", "3g"].includes(connection.effectiveType)
    || (connection.downlink > 0 && connection.downlink < 2.5));
}

function streamUrlFor(entry) {
  const match = /^\/api\/music\/audio\/([A-Za-z0-9_-]+)$/.exec(entry.audioUrl || "");
  if (!match || !wantsEconomy() || (entry.bitRate && entry.bitRate <= 200)) return entry.audioUrl;
  return `/api/music/stream/${match[1]}?format=opus&maxBitRate=192`;
}

/* ---- Fila: continua sozinho na proxima faixa e aquece a seguinte ------------------------- */
function songEntry(track) {
  return { ...track, kind: "song", fileName: `${track.title}.${track.format || "audio"}` };
}

function setPlayQueue(tracks, track) {
  const list = (tracks || []).filter(item => item?.audioUrl);
  const index = list.findIndex(item => item.id === track.id);
  playQueue.list = index >= 0 ? list : [track];
  playQueue.index = Math.max(0, index);
  syncMediaSession();
}

async function playSongEntry(track, feedback = () => {}) {
  const entry = songEntry(track);
  if (offlineView.saved(entry.id)) await offlineView.play(entry.id, feedback);
  else await playStream(entry, "HOMELAB", feedback);
}

async function playQueueStep(delta) {
  const index = playQueue.index + delta;
  const track = playQueue.list[index];
  if (!track) return false;
  playQueue.index = index;
  syncMediaSession();
  await playSongEntry(track);
  return true;
}

function queueIsCurrent() {
  const id = playQueue.list[playQueue.index]?.id;
  return Boolean(id) && (currentPlayback?.key === id || currentPlayback?.localId === id);
}

/* Le so os primeiros ~256 KB da proxima faixa: aquece o servidor (caminho do arquivo, cache de disco). */
function prefetchNext() {
  const next = playQueue.list[playQueue.index + 1];
  if (!next || !queueIsCurrent() || offlineView.saved(next.id)) return;
  const url = streamUrlFor(songEntry(next));
  if (!url || prefetchedTracks.has(url)) return;
  if (prefetchedTracks.size > 24) prefetchedTracks.clear();
  prefetchedTracks.add(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  (async () => {
    const response = await fetch(url, { headers: { Range: "bytes=0-262143" }, signal: controller.signal, priority: "low" });
    const reader = response.body?.getReader();
    let received = 0;
    while (reader && received < 262144) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
    }
    await reader?.cancel();
  })().catch(() => {}).finally(() => { clearTimeout(timer); controller.abort(); });
}

/* ---- Media Session: controles na tela de bloqueio / notificacao ------------------------- */
function pushMediaPosition(force = false) {
  if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
  const now = performance.now();
  if (!force && now - lastPositionPush < 1000) return;
  lastPositionPush = now;
  const duration = deckDuration();
  try {
    if (duration > 0 && !state.deckRadioUrl) {
      navigator.mediaSession.setPositionState({
        duration, position: Math.min(audioEl.currentTime || 0, duration), playbackRate: audioEl.playbackRate || 1,
      });
    } else {
      navigator.mediaSession.setPositionState();
    }
  } catch {}
}

function updateMediaSession(title, subtitle, art) {
  if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
  try {
    const source = art ? new URL(thumb(art, 640), location.href).href : null;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: title || "Discoteca", artist: subtitle || "", album: "Discoteca",
      artwork: source ? [{ src: source, sizes: "640x640", type: "image/jpeg" }] : [],
    });
  } catch {}
}

function syncMediaSession() {
  if (!("mediaSession" in navigator)) return;
  const set = (action, handler) => { try { navigator.mediaSession.setActionHandler(action, handler); } catch {} };
  const seekBy = offset => {
    const limit = deckDuration() || Infinity;
    audioEl.currentTime = Math.min(limit, Math.max(0, audioEl.currentTime + offset));
  };
  set("play", () => { if (audioEl.src && audioEl.paused) window.toggleDeckPlay(); });
  set("pause", () => { if (!audioEl.paused) audioEl.pause(); });
  set("stop", () => { audioEl.pause(); });
  set("seekbackward", details => seekBy(-(details?.seekOffset || 10)));
  set("seekforward", details => seekBy(details?.seekOffset || 10));
  set("seekto", details => {
    if (!Number.isFinite(details?.seekTime)) return;
    audioEl.currentTime = Math.min(deckDuration() || Infinity, Math.max(0, details.seekTime));
  });
  const hasNext = queueIsCurrent() && playQueue.index + 1 < playQueue.list.length;
  const hasPrevious = queueIsCurrent() && playQueue.index > 0;
  set("nexttrack", hasNext ? () => { playQueueStep(1).catch(() => {}); } : null);
  set("previoustrack", hasPrevious || audioEl.src ? () => {
    if ((audioEl.currentTime || 0) > 3 || !hasPrevious) audioEl.currentTime = 0;
    else playQueueStep(-1).catch(() => {});
  } : null);
}
syncMediaSession();

async function playStream(entry, tag, feedback, resumeAt = null) {
  const mediaUrl = streamUrlFor(entry);
  if (currentPlayback?.mediaUrl === mediaUrl || currentPlayback?.mediaUrl === entry.audioUrl) return window.toggleDeckPlay();
  clearPlayback();
  state.deckItemId = state.deckAlbumKey = state.deckRadioUrl = null;
  const playback = {
    kind: entry.kind, key: entry.id, title: entry.title, mediaUrl,
    subtitle: entry.artist, art: entry.coverUrl, knownDuration: entry.duration,
  };
  currentPlayback = playback;
  if (entry.kind !== "song") { playQueue.list = []; playQueue.index = -1; }
  setDeckLabel(entry.title, entry.artist, tag, entry.coverUrl);
  prepareDeckAudio(playback, resumeAt);
  syncMediaSession();
  if (resumeAt !== null) return;
  try {
    await playDeckAudio();
  } catch (error) {
    if (currentPlayback === playback && error.name !== "AbortError") {
      clearPlayback();
      setDeckLabel(entry.title, "Não foi possível reproduzir o áudio", tag, entry.coverUrl);
      feedback("Não foi possível reproduzir o áudio.");
    }
  }
}

podcastSearch.addEventListener("input", () => {
  podcastPage = 0;
  showPodcastEpisodes(activePodcast());
});
for (const [button, change] of [[podcastPrev, -1], [podcastNext, 1]]) {
  button.addEventListener("click", () => {
    podcastPage += change;
    showPodcastEpisodes(activePodcast());
    podcastSection.scrollIntoView({ block: "start" });
    (button.disabled ? (change < 0 ? podcastNext : podcastPrev) : button).focus({ preventScroll: true });
  });
}
podcastBody.addEventListener("click", async event => {
  const button = event.target.closest("[data-podcast-action]");
  if (!button) return;
  const program = activePodcast();
  const episodeId = button.closest("[data-episode-id]").dataset.episodeId;
  const episode = program?.episodes.find(ep => ep.id === episodeId);
  if (!episode) return;
  const entry = {
    id: episode.audioUrl, kind: "podcast", title: episode.title, artist: program.title,
    audioUrl: episode.audioUrl, coverUrl: program.coverUrl, fileName: episode.title,
  };
  if (button.dataset.podcastAction === "play") {
    if (offlineView.saved(entry.id)) await offlineView.play(entry.id, podcastFeedback);
    else await playStream(entry, "PODCAST", podcastFeedback);
    return;
  }
  if (button.dataset.podcastAction === "offline") {
    await offlineView.save(entry, button, podcastFeedback);
    return;
  }
  button.disabled = true;
  try {
    const response = await fetch("/api/podcasts/download", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ showId: program.id, episodeId }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    Object.assign(episode, result);
    button.parentElement.innerHTML = podcastActions(episode);
    podcastFeedback(episode.status === "ready" ? "Episódio disponível." : "Download solicitado ao homelab.");
    schedulePodcastRefresh();
  } catch (error) {
    podcastFeedback(error.message || "Não foi possível solicitar o download.");
  } finally {
    button.disabled = false;
  }
});
document.getElementById("podcasts-grid").addEventListener("click", event => {
  const button = event.target.closest("[data-program-index]");
  if (!button || button.getAttribute("aria-pressed") === "true") return;
  const program = state.podcasts[Number(button.dataset.programIndex)];
  if (!program) return;
  button.parentElement.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
  button.setAttribute("aria-pressed", "true");
  podcastPage = 0;
  podcastSearch.value = "";
  podcastFeedback("");
  showPodcastEpisodes(program, true);
});

function renderJobs() {
  const jobs = state.data?.jobs || [];
  document.getElementById("jobs-dot").classList.toggle("hidden", !jobs.some((j) => j.status === "running"));
  document.getElementById("jobs-list").innerHTML = jobs.length
    ? jobs.slice(0, 6).map((j) => `<div class="job-item"><strong>${esc(j.title)}</strong> <span style="opacity:.7">(${esc(j.status)})</span><div style="color:var(--muted);margin-top:2px">${esc(j.detail)}</div></div>`).join("")
    : `<div class="job-item" style="color:var(--muted)">Nenhuma tarefa em andamento.</div>`;
  document.getElementById("import-log").textContent = state.data?.importLog || "Sem logs do Beets registrados ainda.";
}

function renderAll(options = {}) {
  renderRail();
  renderSpotlight();
  renderStats();
  renderHomeShelves();
  renderListeningHistory();
  renderCatalog(options);
  renderInspector();
  renderJobs();
}

/* Interactions */
window.openNavMode = function (mode, preset, btn, album = null, restoring = false) {
  const changed = mode !== state.mode || (preset && preset !== state.preset);
  if (state.mode === "tracks" && mode !== "tracks") tracksView.close();
  if (state.mode === "offline" && mode !== "offline") {
    searchInput.value = state.search;
    searchInput.placeholder = "Buscar";
    searchInput.setAttribute("aria-label", "Buscar artista, álbum ou estilo");
  }
  state.mode = mode;
  updateInstall?.();
  document.querySelectorAll(".nav-link").forEach((button) => {
    button.classList.toggle("active", button === btn);
    button.setAttribute("aria-pressed", button === btn);
  });
  document.getElementById("view-crate").classList.toggle("hidden", mode !== "crate");
  document.getElementById("view-tracks").classList.toggle("hidden", mode !== "tracks");
  document.getElementById("view-playlists").classList.toggle("hidden", mode !== "playlists");
  document.getElementById("view-radios").classList.toggle("hidden", mode !== "radios");
  document.getElementById("view-podcasts").classList.toggle("hidden", mode !== "podcasts");
  document.getElementById("view-offline").classList.toggle("hidden", mode !== "offline");
  document.getElementById("view-settings").classList.toggle("hidden", mode !== "settings");
  if (mode === "settings") settings.setAttribute("aria-current", "page");
  else settings.removeAttribute("aria-current");
  let ready;
  const sectionHash = { offline: "#offline", settings: "#ajustes" }[mode];
  if (sectionHash && location.hash !== sectionHash) {
    history.replaceState(null, "", sectionHash);
  } else if (!sectionHash && ["#offline", "#ajustes"].includes(location.hash)) {
    history.replaceState(null, "", location.pathname + location.search);
  }
  if (mode === "offline") ready = offlineView.open();
  if (activeDrawer === rail) setDrawer(null);
  if (!restoring) window.scrollTo(0, 0);
  if (mode === "tracks" && (changed || album)) ready = tracksView.open(album);
  if (mode === "playlists" && changed) ready = playlistsView.open();
  if (restoring) return ready;

  if (mode === "crate" && preset) {
    state.preset = preset;
    searchInput.value = state.search = "";
    Object.assign(state, catalogFilterDefaults(preset));
    if (REMEMBER_PRESETS.includes(preset)) {
      state.sort = missingFirstPreferred() ? "missing" : "order";
      document.getElementById("sort-select").value = state.sort;
    }
    if (preset === "discographies") setCatalogLayout("discog");
    if (preset === "missing") {
      state.onlyMissingAlbums = true;
      setCatalogLayout("list");
      state.sort = "almost";
      document.getElementById("sort-select").value = "almost";
    }
    if (preset === "all") {
      setCatalogLayout("discog");
      state.sort = "order";
      document.getElementById("sort-select").value = "order";
      window.showLibrarySummary();
    }
    renderRail();
    renderCatalog();
  }
  if (changed && mode === "crate") {
    const dashboard = document.getElementById("home-dashboard");
    if (!dashboard.hidden) enterSurface(dashboard, "page");
    else {
      enterSurface(document.getElementById("catalog-heading"), "page");
      enterSurface(document.getElementById("catalog-container"), "panel");
    }
  } else if (changed) {
    enterSurface(document.getElementById(`view-${mode}`), "page");
  }
};

window.openSettings = function () {
  if (state.mode !== "settings") {
    const nav = rail.querySelector(".nav-link.active");
    settingsReturn = { mode: state.mode, nav: nav?.id || nav?.dataset.preset, top: window.scrollY };
    window.openNavMode("settings", null, document.getElementById("nav-settings"));
  }
  settingsHeading.focus({ preventScroll: true });
};
settings.onclick = window.openSettings;
document.getElementById("settings-back").onclick = async () => {
  const previous = settingsReturn;
  const mode = previous && workspaceChoices.mode.includes(previous.mode) && previous.mode !== "settings" ? previous.mode : "crate";
  const nav = resumeNavigation(mode, previous?.nav);
  const viewReady = window.openNavMode(mode, null, nav);
  (settings.getClientRects().length ? settings : nav)?.focus({ preventScroll: true });
  await viewReady;
  if (state.mode === mode) window.scrollTo(0, storedOffset(previous?.top));
};

window.openCollection = function (view) {
  if (view === "selected" || view === "missing" || view === "saved") {
    window.openNavMode("crate", view, document.querySelector(`[data-preset="${view}"]`));
  } else {
    window.openNavMode(view, null, document.querySelector(`[data-mode="${view}"]`));
  }
};

window.openCatalog = function (layout, button) {
  if (layout || state.mode !== "crate") {
    const nav = button || (layout === "grid" ? document.getElementById("nav-albums")
      : layout === "list" ? document.getElementById("nav-artists")
        : document.querySelector(layout === "discog" ? '[data-preset="discographies"]' : '[data-preset="all"]'));
    const preset = { discog: "discographies", list: "artists" }[layout] || "catalog";
    window.openNavMode("crate", preset, nav);
  } else if (state.preset === "all") {
    state.preset = "catalog";
  }
  if (layout) setCatalogLayout(layout);
  renderCatalog();
  if (layout) document.getElementById("section-title").focus({ preventScroll: true });
  else {
    catalogFilters.open = true;
    catalogFilters.querySelector("summary").focus({ preventScroll: true });
  }
  document.getElementById("catalog-heading").scrollIntoView({
    block: "start", behavior: !layout && !reduceMotion.matches ? "smooth" : "auto",
  });
};

window.setFilter = function (key, val) {
  const filter = document.activeElement;
  const group = filter?.closest("#filter-collection, #filter-status, #genre-pills");
  const index = group ? Array.from(group.children).indexOf(filter) : -1;
  state[key] = val;
  if (state.mode !== "crate") window.openNavMode("crate", null, document.querySelector('[data-mode="crate"]'));
  if (activeDrawer === rail) setDrawer(null);
  renderRail();
  renderCatalog();
  group?.children[index]?.focus({ preventScroll: true });
};

window.setSelection = function (val) {
  state.selectionFilter = val;
  renderCatalog();
};

/* Chip de situacao da barra: lembra a escolha e a reaplica ao abrir Minha lista. */
window.setStatusChip = function (value) {
  if (!STATUS_CHIPS.some((chip) => chip.value === value)) return;
  writePref(STATUS_CHIP_KEY, value);
  if (state.preset === "missing" && value !== "a_baixar") {
    window.openNavMode("crate", "selected", document.querySelector('[data-preset="selected"]'));
  }
  state.statusFilter = value;
  renderRail();
  renderCatalog();
};

function setCatalogSort(value) {
  state.sort = value;
  document.getElementById("sort-select").value = value;
  renderCatalog();
}

window.toggleMissingFirst = function () {
  const on = state.sort !== "missing";
  writePref(MISSING_FIRST_KEY, on ? "1" : "0");
  setCatalogSort(on ? "missing" : "order");
};

/* Atalho do resumo: Faltando + os que mais faltam primeiro, de volta ao topo da lista. */
window.showMissing = function () {
  writePref(STATUS_CHIP_KEY, "a_baixar");
  writePref(MISSING_FIRST_KEY, "1");
  state.statusFilter = "a_baixar";
  state.sort = "missing";
  document.getElementById("sort-select").value = "missing";
  renderRail();
  renderCatalog();
  document.getElementById("catalog-heading").scrollIntoView({ block: "start", behavior: reduceMotion.matches ? "auto" : "smooth" });
};

window.setMissingScope = function (scope) {
  if (scope === "selected") {
    state.selectionFilter = "selected";
    state.statusFilter = "all";
  } else if (scope === "parcial") {
    state.selectionFilter = "all";
    state.statusFilter = "parcial";
  } else if (scope === "baixando") {
    state.selectionFilter = "all";
    state.statusFilter = "baixando";
  } else {
    state.selectionFilter = "all";
    state.statusFilter = "all";
  }
  renderRail();
  renderCatalog();
};

window.toggleOnlyMissingAlbums = function (checked) {
  state.onlyMissingAlbums = Boolean(checked);
  renderCatalog();
};

window.focusItemUpload = function (itemId, albumKey) {
  window.focusItem(itemId, albumKey);
  window.setInspectorTab("files");
};

window.focusItemDownload = function (itemId, albumKey) {
  window.focusItemUpload(itemId, albumKey);
  const input = document.getElementById("d-direct-url");
  input.scrollIntoView({ block: "center", behavior: "smooth" });
  input.focus({ preventScroll: true });
};

function setCatalogLayout(layout) {
  state.layout = layout;
  for (const view of ["discog", "grid", "list"]) {
    const button = document.getElementById(`btn-view-${view}`);
    button.classList.toggle("active", layout === view);
    button.setAttribute("aria-pressed", layout === view);
  }
}

window.setLayout = function (layout) {
  setCatalogLayout(layout);
  if (state.preset === "all" || (state.preset === "artists" && layout !== "list")) state.preset = "catalog";
  renderCatalog();
  enterSurface(document.getElementById("catalog-container"), "panel");
};

const artistViewButtons = document.querySelectorAll("[data-artist-view]");
artistViewButtons.forEach((button) => {
  button.onclick = () => {
    if (state.artistView === button.dataset.artistView) return;
    state.artistView = button.dataset.artistView;
    for (const choice of artistViewButtons) {
      choice.classList.toggle("active", choice === button);
      choice.setAttribute("aria-pressed", choice === button);
    }
    renderCatalog();
    enterSurface(document.getElementById("catalog-container"), "panel");
  };
});

window.showLibrarySummary = function () {
  if (inspector.dataset.inspectorView === "library") return;
  inspector.dataset.inspectorView = "library";
  inspectorCard.hidden = true;
  libraryOverview.hidden = false;
  inspector.scrollTop = 0;
};

document.getElementById("inspector-back").onclick = () => {
  window.showLibrarySummary();
  document.getElementById("library-summary-title").focus({ preventScroll: true });
};

for (const action of libraryOverview.querySelectorAll("[data-library-view]")) {
  action.onclick = () => {
    const preset = action.dataset.libraryView;
    if (activeDrawer === inspector) setDrawer(null);
    window.openNavMode("crate", preset, document.querySelector(`.nav-link[data-preset="${preset}"]`));
    document.getElementById("section-title").focus({ preventScroll: true });
  };
}

window.setInspectorTab = function (tab, animate = true) {
  inspector.dataset.inspectorView = "details";
  libraryOverview.hidden = true;
  inspectorCard.hidden = false;
  document.querySelectorAll(".it-btn").forEach((button) => {
    const selected = button.dataset.tab === tab;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", selected);
  });
  document.getElementById("insp-tab-info").classList.toggle("hidden", tab !== "info");
  document.getElementById("insp-tab-files").classList.toggle("hidden", tab !== "files");
  document.getElementById("insp-tab-activity").classList.toggle("hidden", tab !== "activity");
  const content = document.getElementById(`insp-tab-${tab}`);
  content.scrollTop = 0;
  inspector.scrollTop = 0;
  if (animate) enterSurface(content, "panel");
  if (tab === "activity") refreshJobs();
};

window.focusItem = function (itemId, albumKey, openOnMobile = true) {
  const it = state.items.find((x) => x.id === itemId);
  if (!it) return;
  state.focusedItemId = itemId;
  if (albumKey) {
    const alb = getItemAlbums(it).find((a) => a.key === albumKey);
    state.focusedAlbum = alb ? { ...alb, itemId } : null;
  } else {
    state.focusedAlbum = null;
  }
  window.setInspectorTab("info");
  renderInspector();
  document.querySelectorAll("[data-album-card]").forEach((card) => card.classList.toggle("active-focus", card.dataset.albumCard === `${itemId}::${albumKey}`));
  document.querySelectorAll("[data-item-section]").forEach((section) => section.classList.toggle("focused", section.dataset.itemSection === itemId));
  document.querySelectorAll("[data-item-row]").forEach((row) => row.classList.toggle("active-focus", row.dataset.itemRow === itemId));
  if (inspectorMedia.matches && openOnMobile) setDrawer(inspector);
  else if (!inspectorMedia.matches) inspector.scrollTop = 0;
};

/* State Mutations */
window.toggleSelected = async function (id, checked) {
  const it = state.items.find((x) => x.id === id);
  if (it) it.selected = checked;
  renderStats();
  renderSpotlight();
  patchCatalogItem(id);
  renderInspector();
  updateDeckHeart();
  await fetch("/api/item/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, selected: checked }),
  });
  invalidateCatalogCache();
};

window.changeStatus = async function (id, status) {
  const it = state.items.find((x) => x.id === id);
  if (it) it.status = status;
  renderRail();
  renderStats();
  patchCatalogItem(id);
  renderInspector();
  await fetch("/api/item/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, status }),
  });
  invalidateCatalogCache();
};

window.toggleAlbumState = async function (itemId, albumKey, patch) {
  const card = document.activeElement?.closest("[data-album-card]");
  const cardKey = card?.dataset.albumCard;
  const restoreButton = document.activeElement?.classList.contains("tile-inc");
  const it = state.items.find((x) => x.id === itemId);
  if (it) {
    it.albumStates = it.albumStates || {};
    it.albumStates[albumKey] = { ...(it.albumStates[albumKey] || {}), ...patch };
    if (state.focusedAlbum && state.focusedAlbum.itemId === itemId && state.focusedAlbum.key === albumKey) {
      state.focusedAlbum = { ...state.focusedAlbum, ...patch };
    }
  }
  renderRail();
  renderStats();
  renderSpotlight();
  patchCatalogItem(itemId);
  renderInspector();
  if (restoreButton && cardKey) {
    document.querySelector(`[data-album-card="${CSS.escape(cardKey)}"] .tile-inc`)?.focus({ preventScroll: true });
  }
  await fetch("/api/album/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ itemId, albumKey, ...patch }),
  });
  invalidateCatalogCache();
};

/* Listening history records previews and radios successfully started in this browser. */
function readPlaybackHistory() {
  try {
    const records = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(records) ? records.filter(entry =>
      entry && typeof entry.title === "string" && Number.isFinite(entry.playedAt) && Math.abs(entry.playedAt) <= 8.64e15
      && (entry.kind === "preview" || entry.kind === "radio")
    ).slice(0, 5) : [];
  } catch {
    return [];
  }
}

function resumablePreview() {
  for (const entry of playbackHistory) {
    if (entry.kind !== "preview") continue;
    const item = state.items.find(it => it.id === entry.itemId);
    if (!item) continue;
    const album = entry.albumKey ? getItemAlbums(item).find(it => `${item.id}::${it.key}` === entry.albumKey) : null;
    if (entry.albumKey && !album) continue;
    return { entry, item, album };
  }
  return null;
}

function previewTime(entry) {
  const duration = Number.isFinite(entry.duration) ? Math.max(0, entry.duration) : 0;
  const position = Number.isFinite(entry.position) ? Math.min(duration, Math.max(0, entry.position)) : 0;
  return { duration, position };
}

function renderListeningHistory() {
  const resume = document.getElementById("home-resume");
  const hadFocus = resume.contains(document.activeElement);
  const preview = resumablePreview();
  if (preview) {
    const { entry, item, album } = preview;
    const { duration, position } = previewTime(entry);
    const ended = duration > 0 && position >= duration - 0.5;
    const playing = currentPlayback?.key === entry.key && !audioEl.paused && !audioEl.ended;
    const action = playing ? "Pausar prévia" : ended ? "Ouvir prévia novamente" : "Retomar prévia";
    const art = album ? albumThumb(item.artist, album.raw, 192) : thumb(item.coverUrl, 192);
    const progress = duration > 0 ? `<progress class="home-progress" value="${position}" max="${duration}" aria-label="Posição da prévia"></progress>
      <small class="listening-time">${fmtTime(position)} / ${fmtTime(duration)}</small>` : "";
    resume.innerHTML = `<button type="button" class="listening-row home-resume-row" onclick="resumeLastPreview()" aria-label="${action} de ${esc(entry.title)}">
      <span class="listening-art">${coverMarkup(art, "♪")}</span>
      <span class="listening-copy"><strong>${esc(entry.title)}</strong><small>${esc(entry.subtitle)}</small>${progress}</span>
      <span class="listening-action" aria-hidden="true">${playing ? "❚❚" : "▶"}</span>
    </button>`;
    if (hadFocus) resume.querySelector("button").focus({ preventScroll: true });
  } else {
    resume.innerHTML = '<p class="home-empty">Ouça uma prévia para retomar por aqui.</p>';
  }

  const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
  document.getElementById("home-activity").innerHTML = playbackHistory.length
    ? `<ul class="activity-list" role="list">${playbackHistory.slice(0, 3).map(entry => {
      const played = new Date(entry.playedAt);
      const radio = entry.kind === "radio";
      return `<li class="activity-row">
        <span class="activity-icon" aria-hidden="true">${radio ? coverMarkup(radioCoverUrl(entry.title), "◉") : "♪"}</span>
        <div class="activity-copy">
          <strong>${esc(entry.title)}</strong>
          <small>${radio ? "Rádio ao vivo" : entry.kind === "podcast" ? "Podcast" : entry.kind === "song" ? "Faixa" : "Prévia"} · <time datetime="${played.toISOString()}">${esc(date.format(played))}</time></small>
        </div>
      </li>`;
    }).join("")}</ul>`
    : '<p class="home-empty">O que você ouvir neste navegador aparece aqui.</p>';
}

function savePlayback(force = false) {
  if (!currentPlayback?.playedAt || currentPlayback.kind === "file") return;
  const now = Date.now();
  if (!force && now - lastPlaybackWrite < 1000) return;
  lastPlaybackWrite = now;

  const { mediaUrl, lyricsIdentity, ...entry } = currentPlayback;
  if (entry.kind === "preview") {
    entry.position = audioEl.currentTime;
    entry.duration = Number.isFinite(audioEl.duration) ? audioEl.duration : 0;
  }
  playbackHistory = [entry, ...playbackHistory.filter(it => it.key !== entry.key)].slice(0, 5);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(playbackHistory));
  } catch {}
  if (force) {
    renderListeningHistory();
  } else if (entry.kind === "preview") {
    const { position, duration } = previewTime(entry);
    const progress = document.querySelector("#home-resume .home-progress");
    const time = document.querySelector("#home-resume .listening-time");
    if (progress && duration > 0) {
      progress.max = duration;
      progress.value = position;
      time.textContent = `${fmtTime(position)} / ${fmtTime(duration)}`;
    }
  }
}

window.resumeLastPreview = function () {
  const preview = resumablePreview();
  if (!preview) return;
  const { entry, item, album } = preview;
  if (album) {
    const query = new URLSearchParams({ artist: item.artist, album: album.raw });
    return playCatalogPreview(item.id, entry.albumKey, item.artist, album.raw, albumCoverUrl(item.artist, album.raw), query, entry);
  }
  return playCatalogPreview(item.id, null, item.artist, item.title, item.coverUrl, `id=${encodeURIComponent(item.id)}`, entry);
};

/* Audio Deck (30s Previews & Live Radios) */
function updateDeckHeart() {
  const btn = document.getElementById("deck-include-btn");
  const it = state.items.find((x) => x.id === state.deckItemId);
  if (!it) { btn.classList.add("hidden"); return; }
  btn.classList.remove("hidden");
  btn.classList.toggle("on", !!it.selected);
  btn.onclick = () => window.toggleSelected(it.id, !it.selected);
}

function clearPlayback() {
  savePlayback(true);
  const previousFile = currentPlayback?.kind === "file" ? currentPlayback.mediaUrl : null;
  currentPlayback = null;
  waveformReadable = false;
  updateWaveformSourceStatus();
  vinylPlaying = false;
  updateVinylMotion();
  state.previewRequest?.abort();
  state.previewRequest = null;
  audioEl.pause();
  audioEl.removeAttribute("src");
  audioEl.preload = "none";
  audioEl.load();
  if (previousFile) URL.revokeObjectURL(previousFile);
  if ("mediaSession" in navigator) { navigator.mediaSession.playbackState = "none"; pushMediaPosition(true); }
  playEl.disabled = true;
  updateDeckProgress();
}

function setDeckLabel(title, subtitle, tag, art) {
  document.getElementById("deck-title").textContent = title;
  document.getElementById("deck-sub").textContent = subtitle;
  const tagEl = document.getElementById("deck-tag");
  tagEl.textContent = tag;
  tagEl.hidden = false;
  paintVinylArtwork(art);
  updateDeckHeart();
  updateMediaSession(title, subtitle, art);
  playerView?.refresh();
}

window.playPreview = function (itemId) {
  const item = state.items.find((entry) => entry.id === itemId);
  if (item) return playCatalogPreview(itemId, null, item.artist, item.title, item.coverUrl, `id=${encodeURIComponent(itemId)}`);
};

window.playAlbumPreview = function (itemId, albumKey, artist, rawAlbum) {
  const query = new URLSearchParams({ artist, album: rawAlbum });
  return playCatalogPreview(itemId, `${itemId}::${albumKey}`, artist, rawAlbum, albumCoverUrl(artist, rawAlbum), query);
};

async function playCatalogPreview(itemId, albumKey, artist, album, art, query, resume, paused = false) {
  if (state.deckItemId === itemId && state.deckAlbumKey === albumKey) {
    if (state.previewRequest) return;
    if (audioEl.getAttribute("src")) return window.toggleDeckPlay();
  }
  if (!paused) wakeWaveformAudio(true);
  clearPlayback();
  const request = new AbortController();
  state.previewRequest = request;
  state.deckItemId = itemId;
  state.deckAlbumKey = albumKey;
  state.deckRadioUrl = null;
  setDeckLabel("Carregando prévia…", `${artist} · ${album}`, "PRÉVIA", art);
  try {
    const res = await fetch(`/api/preview?${query}`, { signal: request.signal });
    if (!res.ok) throw new Error("Prévia indisponível");
    const track = ((await res.json()).tracks || [])[0];
    if (request.signal.aborted) return;
    if (!track?.previewUrl) {
      setDeckLabel("Prévia indisponível", `${artist} · ${album}`, "PRÉVIA", art);
      return;
    }
    const title = track.trackName || album;
    const subtitle = `${track.artistName || artist} · ${track.collectionName || album}`;
    const lyricsIdentity = track.trackName && track.artistName ? {
      title: track.trackName, artist: track.artistName, album: track.collectionName, duration: track.durationMs / 1000,
    } : null;
    currentPlayback = { kind: "preview", key: `preview:${albumKey || itemId}`, itemId, albumKey, title, subtitle, mediaUrl: track.previewUrl, lyricsIdentity };
    setDeckLabel(title, subtitle, "PRÉVIA", track.artworkUrl || art);
    const position = resume?.title === title && resume.subtitle === subtitle
      ? previewTime(resume).position : 0;
    const resumeAt = paused || (position > 0 && position < resume.duration - 0.5) ? position : null;
    prepareDeckAudio(currentPlayback, resumeAt);
    if (paused) return;
    await playDeckAudio();
  } catch (error) {
    if (!request.signal.aborted && error.name !== "AbortError") {
      setDeckLabel("Não foi possível reproduzir a prévia", `${artist} · ${album}`, "PRÉVIA", art);
    }
  } finally {
    if (state.previewRequest === request) state.previewRequest = null;
  }
}

window.playRadio = async function (name, url, paused = false) {
  if (state.deckRadioUrl === url && audioEl.getAttribute("src")) return window.toggleDeckPlay();
  clearPlayback();
  state.deckItemId = null;
  state.deckAlbumKey = null;
  state.deckRadioUrl = url;
  currentPlayback = { kind: "radio", key: `radio:${name}`, title: name, mediaUrl: url };
  const art = radioCoverUrl(name);
  setDeckLabel(name, "Estação de rádio", "AO VIVO", art);
  setDeckAudioSource(currentPlayback);
  playEl.disabled = false;
  if (paused) return;
  try {
    await playDeckAudio();
  } catch (error) {
    if (state.deckRadioUrl === url && error.name !== "AbortError") {
      setDeckLabel(name, "Não foi possível reproduzir esta estação", "AO VIVO", art);
    }
  }
};

function prepareDeckAudio(playback, position, allowPreviewCORS = true) {
  if (position !== null) audioEl.preload = "metadata";
  setDeckAudioSource(playback, allowPreviewCORS);
  if (position > 0) {
    playback.resumePosition = position;
    const element = audioEl;
    element.addEventListener("loadedmetadata", () => {
      if (currentPlayback === playback && element === audioEl && Number.isFinite(element.duration)) {
        element.currentTime = Math.min(position, Math.max(0, element.duration - 0.05));
        delete playback.resumePosition;
      }
    }, { once: true });
  }
  playEl.disabled = false;
  updatePlaybackControls();
}

function setDeckAudioSource(playback, allowPreviewCORS = true) {
  let url;
  try { url = new URL(playback.mediaUrl, location.href); } catch {}
  const local = url?.origin === location.origin;
  const previewCORS = allowPreviewCORS && playback.kind === "preview" && url?.protocol === "https:"
    && (url.hostname === "audio-ssl.itunes.apple.com" || url.hostname.endsWith(".mzstatic.com"));
  waveformReadable = local || previewCORS;
  // An audio element stays routed through Web Audio once attached. Keep opaque streams on a separate native element.
  if (waveformSignal) {
    let next = waveformSignal.element;
    if (!waveformReadable) {
      if (!directAudio) {
        directAudio = document.createElement("audio");
        listenDeckAudio(directAudio);
      }
      next = directAudio;
    }
    if (next !== audioEl) {
      next.preload = audioEl.preload;
      audioEl.removeAttribute("id");
      audioEl.replaceWith(next);
      audioEl = next;
      audioEl.id = "audio-el";
    }
  }
  if (previewCORS) audioEl.crossOrigin = "anonymous";
  else audioEl.removeAttribute("crossorigin");
  audioEl.volume = waveformSignal?.element === audioEl ? 1 : deckVolume;
  audioEl.src = playback.mediaUrl;
  updateWaveformSourceStatus();
}

async function playDeckAudio() {
  wakeWaveformAudio();
  const element = audioEl;
  const playback = currentPlayback;
  try {
    await element.play();
  } catch (error) {
    if (element !== audioEl || playback !== currentPlayback || !playback || !element.crossOrigin
      || (!element.error && error.name !== "NotSupportedError")) throw error;
    // Preview CDNs can deny CORS on individual files. Retry their standard playback path.
    element.removeAttribute("src");
    element.load();
    prepareDeckAudio(playback, playback.resumePosition ?? null, false);
    await audioEl.play();
  }
}

function setDeckVolume(volume) {
  deckVolume = volume;
  if (waveformSignal) waveformSignal.output.gain.value = volume;
  if (waveformSignal?.element !== audioEl) audioEl.volume = volume;
}

window.toggleDeckPlay = function () {
  if (!audioEl.src) return;
  if (audioEl.paused) playDeckAudio().catch(() => {});
  else audioEl.pause();
};

function updatePlaybackControls() {
  const playing = !audioEl.paused && !audioEl.ended;
  playEl.textContent = playing ? "❚❚" : "▶";
  playEl.setAttribute("aria-label", playing ? "Pausar" : "Reproduzir");
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = !currentPlayback ? "none" : playing ? "playing" : "paused";
  playerView?.refreshControls();
  document.querySelectorAll("[data-album-card]").forEach((card) => {
    const isPlaying = playing && card.dataset.albumCard === state.deckAlbumKey;
    const button = card.querySelector(".tile-play");
    const title = card.querySelector(".tile-title").textContent;
    card.classList.toggle("is-playing", isPlaying);
    button.textContent = isPlaying ? "❚❚" : "▶";
    button.setAttribute("aria-label", `${isPlaying ? "Pausar" : "Ouvir prévia de"} ${title}`);
  });
  document.querySelectorAll(".radio-card").forEach((card, index) => {
    const live = playing && state.deckRadioUrl === state.radios[index]?.streamUrl;
    if (card.classList.contains("live") === live) return;
    card.classList.toggle("live", live);
    card.setAttribute("aria-pressed", live);
    card.querySelector(".radio-btn").textContent = live ? "❚❚" : "▶";
    card.querySelector(".radio-sub").textContent = live ? "Em reprodução" : "Ao vivo";
  });
}

function updateDeckProgress() {
  const cur = audioEl.currentTime || 0;
  const dur = deckDuration();
  seekEl.disabled = dur <= 0 || Boolean(state.deckRadioUrl);
  document.getElementById("deck-skip-back").disabled = seekEl.disabled;
  document.getElementById("deck-skip-forward").disabled = seekEl.disabled;
  seekEl.max = String(dur);
  seekEl.value = String(cur);
  seekEl.setAttribute("aria-valuetext", `${fmtTime(cur)} de ${fmtTime(dur)}`);
  document.getElementById("deck-cur").textContent = fmtTime(cur);
  document.getElementById("deck-dur").textContent = state.deckRadioUrl ? "Ao vivo" : fmtTime(dur);
  requestWaveformPaint();
  pushMediaPosition();
  playerView?.refreshControls();
}

function listenDeckAudio(element) {
  function on(event, listener) {
    element.addEventListener(event, () => {
      if (element === audioEl) listener();
    });
  }
  for (const event of ["play", "pause", "ended", "emptied"]) on(event, updatePlaybackControls);
  for (const event of ["timeupdate", "durationchange", "seeking", "seeked", "emptied"]) on(event, updateDeckProgress);
  on("playing", () => {
    vinylPlaying = true;
    wakeWaveformAudio();
    updateVinylMotion();
    if (currentPlayback?.mediaUrl !== element.getAttribute("src")) return;
    currentPlayback.playedAt ||= Date.now();
    savePlayback(true);
    pushMediaPosition(true);
    prefetchNext();
    syncMediaSession();
  });
  on("ended", () => {
    if (queueIsCurrent() && playQueue.index + 1 < playQueue.list.length) playQueueStep(1).catch(() => {});
  });
  for (const event of ["durationchange", "seeked"]) on(event, () => pushMediaPosition(true));
  for (const event of ["pause", "ended", "waiting", "emptied", "error"]) {
    on(event, () => {
      vinylPlaying = false;
      updateVinylMotion();
    });
  }
  on("timeupdate", () => savePlayback());
  for (const event of ["pause", "ended", "seeked"]) on(event, () => savePlayback(true));
  on("loadedmetadata", () => playerView?.refreshLyrics());
}
listenDeckAudio(audioEl);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !audioEl.paused) wakeWaveformAudio();
  updateVinylMotion();
});
window.addEventListener("pagehide", () => savePlayback(true));
for (const [id, offset] of [["deck-skip-back", -5], ["deck-skip-forward", 5]]) {
  document.getElementById(id).onclick = () => {
    if (!seekEl.disabled) audioEl.currentTime = Math.min(deckDuration(), Math.max(0, audioEl.currentTime + offset));
  };
}
document.getElementById("deck-vol").oninput = (e) => setDeckVolume(Number(e.target.value));

function parseTimedLyrics(lrc) {
  const offset = Number(lrc.match(/^\s*\[offset:\s*([+-]?\d+)\]/im)?.[1] || 0) / 1000;
  const seconds = (minute, second) => Number(minute) * 60 + Number(second.replace(":", "."));
  return lrc.split(/\r?\n/).flatMap((line) => {
    const marks = [...line.matchAll(/\[(\d+):([0-5]?\d(?:[.:]\d{1,3})?)\]/g)];
    const last = marks.at(-1);
    if (!last) return [];
    const content = line.slice(last.index + last[0].length).trim();
    const wordMarks = [...content.matchAll(/<(\d+):([0-5]?\d(?:[.:]\d{1,3})?)>/g)];
    const text = content.replace(/<\d+:[\d.:]+>/g, "").trim();
    const firstTime = seconds(marks[0][1], marks[0][2]);
    return marks.map(([, minute, second]) => {
      const rawTime = seconds(minute, second);
      const time = Math.max(0, rawTime - offset);
      if (!wordMarks.length) return { time, text };
      const words = [{ time, text: content.slice(0, wordMarks[0].index) }];
      for (const [index, mark] of wordMarks.entries()) {
        const wordTime = seconds(mark[1], mark[2]) - offset + rawTime - firstTime;
        words.push({
          time: Math.max(time, wordTime),
          text: content.slice(mark.index + mark[0].length, wordMarks[index + 1]?.index),
        });
      }
      return { time, text, words: words.filter((word) => word.text) };
    });
  }).sort((a, b) => a.time - b.time);
}

function initPlayerView() {
  const byId = (id) => document.getElementById(id);
  const dialog = byId("player-view");
  const expand = byId("deck-expand");
  const close = byId("player-view-close");
  const maximize = byId("player-view-maximize");
  const playing = byId("player-view-playing-panel");
  const lyricsPanel = byId("player-view-lyrics-panel");
  const lyricsList = byId("player-view-lyrics");
  const lyricScroll = byId("player-view-lyrics-scroll");
  const lyricsStatus = byId("player-view-lyrics-status");
  const lyricsSource = byId("player-view-lyrics-source");
  const lyricTrack = byId("player-view-lyric-track");
  const follow = byId("player-view-follow");
  const lrcTools = byId("player-view-lrc-tools");
  const fileStatus = byId("player-view-file-status");
  const seek = byId("player-view-seek");
  const play = byId("player-view-play");
  const back = byId("player-view-back");
  const forward = byId("player-view-forward");
  const tabs = [...dialog.querySelectorAll("[data-player-tab]")];
  let tab = "playing";
  let lyricsPlayback = null;
  let request = null;
  let searched = false;
  let lines = [];
  let activeLine = -1;
  let activeWord = null;
  let following = true;
  let lrcRead = 0;

  function centerLyric(line) {
    if (!line || !dialog.open || lyricsPanel.hidden) return;
    const viewport = lyricScroll.getBoundingClientRect();
    const rect = line.getBoundingClientRect();
    lyricScroll.scrollTo({
      top: lyricScroll.scrollTop + rect.top - viewport.top - (viewport.height - rect.height) * .38,
      behavior: reduceMotion.matches ? "instant" : "smooth",
    });
  }

  function setFollowing(enabled) {
    if (following !== enabled) {
      following = enabled;
      follow.setAttribute("aria-pressed", String(enabled));
    }
    if (enabled) centerLyric(lyricsList.children[activeLine]);
  }

  function highlightLyrics() {
    if (lyricsPanel.hidden || !lines.length) return;
    const position = audioEl.currentTime;
    const lineIndex = lines.findLastIndex(({ time }) => time <= position);
    const line = lyricsList.children[lineIndex];
    if (activeLine !== lineIndex) {
      const previous = lyricsList.children[activeLine];
      previous?.classList.remove("is-current");
      previous?.removeAttribute("aria-current");
      activeLine = lineIndex;
      activeWord = null;
      if (line && lines[lineIndex].text) {
        line.classList.add("is-current");
        line.setAttribute("aria-current", "true");
        if (following) centerLyric(line);
      }
    }
    const words = lines[lineIndex]?.words;
    if (!line || !words?.length) return;
    const wordIndex = words.findLastIndex(({ time }) => time <= position);
    if (activeWord === wordIndex) return;
    activeWord = wordIndex;
    for (const [index, word] of Array.from(line.children).entries()) {
      word.classList.toggle("is-sung", index < wordIndex);
      word.classList.toggle("is-word-current", index === wordIndex);
    }
  }

  function paintLyrics(text, synced, status, source = "") {
    lyricsStatus.textContent = status;
    lyricsSource.textContent = source;
    lyricsSource.hidden = !source;
    activeLine = -1;
    activeWord = null;
    lines = synced;
    follow.hidden = !lines.length;
    setFollowing(true);
    const rows = synced.length ? synced : text.split(/\r?\n/).map((text) => ({ text }));
    const fragment = document.createDocumentFragment();
    for (const row of rows) {
      const seekable = row.time !== undefined && row.text;
      const node = document.createElement(seekable ? "button" : "p");
      node.className = "player-view-line";
      if (row.words?.length) {
        node.classList.add("has-timed-words");
        for (const word of row.words) {
          const segment = document.createElement("span");
          segment.textContent = word.text;
          node.append(segment);
        }
      } else {
        node.textContent = row.text;
      }
      if (seekable) {
        node.type = "button";
        node.onclick = () => {
          if (seek.disabled) return;
          setFollowing(true);
          audioEl.currentTime = Math.min(row.time, audioEl.duration);
        };
      } else if (!row.text) {
        node.setAttribute("aria-hidden", "true");
      }
      fragment.append(node);
    }
    lyricsList.replaceChildren(fragment);
    lyricScroll.hidden = !synced.length && !text;
    lyricScroll.scrollTop = 0;
    highlightLyrics();
  }

  async function refreshLyrics() {
    const track = currentPlayback;
    if (track !== lyricsPlayback) {
      request?.abort();
      request = null;
      lrcRead++;
      lyricsPlayback = track;
      searched = false;
      const empty = track?.kind === "radio" ? "Letras indisponíveis para rádio ao vivo."
        : track?.kind === "podcast" ? "Letras indisponíveis para episódios."
        : track?.kind === "file" ? "Carregue o .lrc desta faixa para acompanhar a letra."
        : track ? "Letra indisponível para esta prévia." : "Escolha uma faixa para ver a letra.";
      paintLyrics("", [], empty);
    }
    lrcTools.hidden = track?.kind !== "file";
    const identity = track?.lyricsIdentity;
    if (lyricsPanel.hidden || searched || !identity || !dialog.open) return;
    const duration = track.kind === "file" ? Math.round(audioEl.duration) : identity.duration;
    if (track.kind === "file" && !Number.isFinite(duration)) return;
    searched = true;
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), 7000);
    const query = new URLSearchParams({ track_name: identity.title, artist_name: identity.artist });
    if (identity.album) query.set("album_name", identity.album);
    if (Number.isFinite(duration) && duration > 0) query.set("duration", String(duration));
    paintLyrics("", [], "Buscando letra…");
    try {
      const response = await fetch(`https://lrclib.net/api/get?${query}`, { signal: controller.signal });
      const record = response.status === 404 ? null : await response.json();
      if (request !== controller) return;
      if (!response.ok && response.status !== 404) throw new Error("Lyrics request failed");
      const timed = parseTimedLyrics(record?.syncedLyrics || "");
      const plain = record?.plainLyrics?.trim() || timed.map(({ text }) => text).join("\n").trim();
      const canSync = track.kind === "file" && Math.abs(record?.duration - duration) <= 2 && timed.some(({ text }) => text);
      if (canSync) paintLyrics("", timed, "Letra sincronizada", "LRCLIB");
      else if (plain) paintLyrics(plain, [], track.kind === "preview" ? "Letra da faixa completa · prévia sem sincronização" : "Letra sem sincronização", "LRCLIB");
      else paintLyrics("", [], record?.instrumental ? "Faixa instrumental." : "Nenhuma letra encontrada.");
    } catch {
      if (request === controller) {
        paintLyrics("", [], "A busca de letra está indisponível.");
        searched = false;
      }
    } finally {
      clearTimeout(timeout);
      if (request === controller) request = null;
    }
  }

  function refreshControls() {
    if (!dialog.open) return;
    seek.disabled = seekEl.disabled;
    seek.max = seekEl.max;
    seek.value = seekEl.value;
    seek.setAttribute("aria-valuetext", seekEl.getAttribute("aria-valuetext") || "0:00");
    byId("player-view-time").textContent = byId("deck-cur").textContent;
    byId("player-view-duration").textContent = byId("deck-dur").textContent;
    play.disabled = playEl.disabled;
    play.textContent = playEl.textContent;
    play.setAttribute("aria-label", playEl.getAttribute("aria-label"));
    back.disabled = forward.disabled = seek.disabled;
    highlightLyrics();
  }

  function refresh() {
    if (!dialog.open) return;
    byId("player-view-title").textContent = byId("deck-title").textContent;
    byId("player-view-sub").textContent = byId("deck-tag").hidden
      ? "Escolha uma prévia, uma estação de rádio ou um arquivo de áudio."
      : byId("deck-sub").textContent;
    const mode = byId("player-view-mode");
    mode.textContent = byId("deck-tag").textContent;
    mode.hidden = byId("deck-tag").hidden;
    lyricTrack.textContent = currentPlayback ? byId("deck-title").textContent : "";
    lyricTrack.hidden = !currentPlayback || tab !== "lyrics" || dialog.dataset.layout !== "sidebar";
    refreshControls();
    refreshLyrics();
  }

  function showTab(next) {
    const changed = tab !== next;
    tab = next;
    const full = dialog.dataset.layout === "maximized";
    playing.hidden = !full && tab !== "playing";
    lyricsPanel.hidden = !full && tab !== "lyrics";
    for (const button of tabs) {
      const selected = button.dataset.playerTab === tab;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    if (activeLine >= 0) {
      lyricsList.children[activeLine]?.classList.remove("is-current");
      lyricsList.children[activeLine]?.removeAttribute("aria-current");
      activeLine = -1;
      activeWord = null;
    }
    refresh();
    syncVinylPhase();
    if (changed && !full) enterSurface(tab === "playing" ? playing : lyricsPanel, "panel");
  }

  function openLayout(layout, focus, animate = true) {
    const modal = layout === "maximized" || inspectorMedia.matches;
    const reopens = dialog.open && dialog.matches(":modal") !== modal;
    if (reopens) dialog.close();
    dialog.dataset.layout = layout;
    maximize.textContent = layout === "maximized" ? "Barra lateral" : "Maximizar";
    maximize.setAttribute("aria-label", layout === "maximized" ? "Voltar à barra lateral" : "Maximizar player");
    maximize.setAttribute("aria-pressed", String(layout === "maximized"));
    if (!dialog.open) {
      if (modal) dialog.showModal();
      else dialog.show();
    }
    updateExpandButton(true);
    showTab(tab);
    if (animate) enterSurface(byId("player-view-surface"), "panel");
    focus?.focus({ preventScroll: true });
  }

  function closePlayer() {
    dialog.close();
    updateExpandButton(false);
    expand.focus({ preventScroll: true });
  }

  function updateExpandButton(open) {
    const label = open ? "Recolher player" : "Abrir player";
    expand.setAttribute("aria-expanded", String(open));
    expand.setAttribute("aria-label", label);
    expand.title = label;
  }

  expand.onclick = () => {
    if (dialog.open) closePlayer();
    else openLayout("sidebar", close);
  };
  close.onclick = closePlayer;
  maximize.onclick = () => openLayout(dialog.dataset.layout === "maximized" ? "sidebar" : "maximized", maximize);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closePlayer();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog || !dialog.matches(":modal")) return;
    const box = dialog.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) closePlayer();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && dialog.open && !dialog.matches(":modal") && !activeDrawer) closePlayer();
  });
  inspectorMedia.addEventListener("change", () => {
    if (dialog.open) openLayout(dialog.dataset.layout, close);
  });
  for (const button of tabs) {
    button.onclick = () => showTab(button.dataset.playerTab);
    button.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key.startsWith("Arrow") ? tabs.find((item) => item !== button)
        : event.key === "Home" ? tabs[0] : tabs.at(-1);
      showTab(next.dataset.playerTab);
      next.focus();
    });
  }
  play.onclick = window.toggleDeckPlay;
  back.onclick = () => byId("deck-skip-back").click();
  forward.onclick = () => byId("deck-skip-forward").click();
  follow.onclick = () => setFollowing(!following);
  for (const event of ["wheel", "touchmove"]) {
    lyricScroll.addEventListener(event, () => setFollowing(false), { passive: true });
  }
  lyricScroll.addEventListener("pointerdown", (event) => {
    if (event.target === lyricScroll) setFollowing(false);
  });
  lyricScroll.addEventListener("keydown", (event) => {
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) setFollowing(false);
  });

  byId("player-view-file").onchange = async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const name = file.name.replace(/\.[^.]+$/, "");
    const parts = name.match(/^(.+?)\s+[–—-]\s+(.+)$/);
    fileStatus.textContent = "";
    await playLocalAudio({title: parts?.[2] || name, artist: parts?.[1]}, file,
      text => { fileStatus.textContent = text; });
  };
  byId("player-view-lrc").onchange = async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    const track = currentPlayback;
    if (!file || track?.kind !== "file") return;
    const read = ++lrcRead;
    try {
      if (file.size > 256 * 1024) throw new Error("LRC too large");
      const synced = parseTimedLyrics(await file.text());
      if (track !== currentPlayback || read !== lrcRead) return;
      if (!synced.some(({ text }) => text)) throw new Error("Missing timed lyrics");
      request?.abort();
      request = null;
      searched = true;
      paintLyrics("", synced, "Letra sincronizada", "Arquivo .lrc");
    } catch {
      if (track === currentPlayback && read === lrcRead) lyricsStatus.textContent = "Use um arquivo .lrc com linhas e marcações de tempo.";
    }
  };
  return {
    refresh, refreshControls, refreshLyrics,
    snapshot: () => ({ open: dialog.open, layout: dialog.dataset.layout, tab, following }),
    restore(saved) {
      if (!saved) return;
      tab = saved.tab === "lyrics" ? "lyrics" : "playing";
      setFollowing(saved.following !== false);
      if (saved.open === true) openLayout(saved.layout === "maximized" ? "maximized" : "sidebar", null, false);
    },
  };
}

/* Controls & Keyboard Shortcut */
function syncDrawers() {
  rail.inert = (menuMedia.matches && activeDrawer !== rail) || (activeDrawer !== null && activeDrawer !== rail);
  inspector.inert = (inspectorMedia.matches && activeDrawer !== inspector) || (activeDrawer !== null && activeDrawer !== inspector);
  document.querySelector(".center-col").inert = Boolean(activeDrawer);
  document.querySelector(".player-bar").inert = Boolean(activeDrawer);
  backdrop.hidden = !activeDrawer;
  document.body.classList.toggle("drawer-open", Boolean(activeDrawer));
  menuButton.setAttribute("aria-expanded", activeDrawer === rail);
  inspectorButton.setAttribute("aria-expanded", activeDrawer === inspector);
}

function setDrawer(panel) {
  if (panel === activeDrawer) return;
  if (activeDrawer) {
    activeDrawer.classList.remove("open");
    activeDrawer.removeAttribute("role");
    activeDrawer.removeAttribute("aria-modal");
  } else {
    drawerTrigger = document.activeElement;
  }
  activeDrawer = panel;
  if (panel) {
    panel.classList.add("open");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
  }
  syncDrawers();
  if (panel) panel.querySelector("button")?.focus();
  else if (drawerTrigger?.getClientRects().length) drawerTrigger.focus({ preventScroll: true });
}

menuButton.onclick = () => setDrawer(rail);
inspectorButton.onclick = () => {
  window.showLibrarySummary();
  setDrawer(inspector);
};
document.getElementById("btn-close-inspector").onclick = () => setDrawer(null);
document.getElementById("btn-close-menu").onclick = () => setDrawer(null);
backdrop.onclick = () => setDrawer(null);
registerDrawerBreakpoints();

function registerDrawerBreakpoints() {
  const onChange = () => {
    if ((activeDrawer === rail && !menuMedia.matches) || (activeDrawer === inspector && !inspectorMedia.matches)) setDrawer(null);
    else syncDrawers();
  };
  menuMedia.addEventListener("change", onChange);
  inspectorMedia.addEventListener("change", onChange);
  syncDrawers();
}

const shortcutPlatform = navigator.userAgentData?.platform || navigator.platform;
document.getElementById("search-shortcut").textContent = /mac|iphone|ipad/i.test(shortcutPlatform) ? "⌘K" : "Ctrl K";
let searchRenderTimer = 0;
searchInput.oninput = (event) => {
  if (state.mode === "offline") {
    offlineView.search(event.target.value);
    return;
  }
  const query = event.target.value;
  if (state.mode === "tracks") {
    tracksView.search(query);
    return;
  }
  if (state.mode !== "crate") {
    window.openNavMode("crate", "all", document.querySelector('[data-preset="all"]'));
  }
  event.target.value = state.search = query;
  clearTimeout(searchRenderTimer);
  searchRenderTimer = setTimeout(renderCatalog, 140);
};
document.getElementById("btn-retry-catalog").onclick = loadCatalog;
document.getElementById("btn-clear-filters").onclick = () => resetCatalogFilters();
document.getElementById("sort-select").onchange = (e) => { state.sort = e.target.value; renderCatalog(); };
document.addEventListener("keydown", (e) => {
  if (document.querySelector("#player-view:modal, #track-details:modal, #playlist-editor:modal")) return;
  if (activeDrawer) {
    if (e.key === "Escape") setDrawer(null);
    if (e.key === "Tab") {
      const controls = [...activeDrawer.querySelectorAll("button, a[href], input, select, textarea, summary")]
        .filter((control) => !control.disabled && control.getClientRects().length);
      const first = controls[0];
      const last = controls.at(-1);
      if (e.shiftKey ? document.activeElement === first : document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    }
    return;
  }
  if (e.key === "Escape" && document.activeElement === searchInput && searchInput.value) {
    e.preventDefault();
    searchInput.value = "";
    searchInput.dispatchEvent(new Event("input"));
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    searchInput.focus();
  }
});

document.getElementById("btn-save-notes").onclick = async () => {
  if (!state.focusedItemId) return;
  const notes = document.getElementById("d-notes").value;
  const it = state.items.find((x) => x.id === state.focusedItemId);
  if (it) it.notes = notes;
  await fetch("/api/item/state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: state.focusedItemId, notes }),
  });
  document.getElementById("d-notes-msg").textContent = "Salvo!";
};

document.getElementById("btn-d-upload").onclick = async () => {
  const it = state.items.find((x) => x.id === state.focusedItemId);
  const input = document.getElementById("d-upload-file");
  const msg = document.getElementById("d-upload-msg");
  if (!input.files.length) { msg.textContent = "Escolha um .zip ou .flac."; return; }
  const folder = it ? `${it.artist} - ${state.focusedAlbum ? state.focusedAlbum.name : it.title}` : "upload";
  for (let i = 0; i < input.files.length; i++) {
    const f = input.files[i];
    msg.textContent = `Enviando ${i + 1}/${input.files.length}: ${f.name}…`;
    await fetch(`/api/upload?filename=${encodeURIComponent(f.name)}&folder=${encodeURIComponent(folder)}&itemId=${encodeURIComponent(state.focusedItemId || "")}`, { method: "POST", body: f });
  }
  input.value = "";
  msg.textContent = "✅ Enviado! Beets + Navidrome processando.";
  await fetchCatalog();
};

document.getElementById("btn-d-direct").onclick = async () => {
  const it = state.items.find((x) => x.id === state.focusedItemId);
  const url = document.getElementById("d-direct-url").value.trim();
  const msg = document.getElementById("d-upload-msg");
  if (!url) return;
  const album = state.focusedAlbum;
  const res = await fetch("/api/direct", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      folder: it ? (album ? `${it.artist} - ${album.name}` : it.artist) : "",
      itemId: state.focusedItemId,
      albumKey: album?.key || undefined,
    }),
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    msg.textContent = error.error ? `Não foi possível baixar: ${error.error}` : "Não foi possível usar esse link.";
    return;
  }
  document.getElementById("d-direct-url").value = "";
  msg.textContent = album ? `Baixando “${album.name}” no servidor. O progresso aparece na lista.` : "Download iniciado no servidor.";
  await refreshJobs();
  if (album) await fetchCatalog();
  scheduleJobs();
};

document.getElementById("btn-scan").onclick = async ({ currentTarget: btn }) => {
  const status = document.getElementById("scan-status");
  btn.disabled = true;
  status.textContent = "Conferindo arquivos no homelab…";
  try {
    const res = await fetch("/api/scan", { method: "POST" });
    if (!res.ok) throw new Error("Verificação indisponível");
    await fetchCatalog({ fresh: true });
    status.textContent = "Biblioteca atualizada.";
  } catch {
    status.textContent = "A verificação falhou. Tente novamente.";
  } finally {
    btn.disabled = false;
    if (state.mode === "settings" && document.activeElement === document.body) btn.focus({ preventScroll: true });
  }
};
document.getElementById("btn-enrich").onclick = async () => { await fetch("/api/enrich", { method: "POST" }); refreshJobs(); };
document.getElementById("btn-lidarr").onclick = async ({ currentTarget: button }) => {
  const status = document.getElementById("lidarr-status");
  button.disabled = true;
  status.textContent = "Enviando solicitação ao Lidarr…";
  try {
    const response = await fetch("/api/lidarr/sync", { method: "POST" });
    if (!response.ok) throw new Error("Sincronização indisponível.");
    status.textContent = "Sincronização solicitada. Consulte a fila no painel da biblioteca.";
    window.setInspectorTab("activity");
    if (state.mode === "settings" && inspectorMedia.matches) setDrawer(inspector);
  } catch {
    status.textContent = "Não foi possível iniciar a sincronização. Tente novamente.";
  } finally {
    button.disabled = false;
    if (state.mode === "settings" && !activeDrawer && document.activeElement === document.body) button.focus();
  }
};
document.getElementById("settings-copy-pair").onclick = async () => {
  const command = document.getElementById("settings-pair-command");
  const status = document.getElementById("settings-pair-status");
  try {
    await navigator.clipboard.writeText(command.textContent);
    status.textContent = "Comando copiado. Cole no terminal do homelab.";
  } catch {
    const range = document.createRange();
    range.selectNodeContents(command);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    status.textContent = "Copie o comando selecionado e cole no terminal do homelab.";
  }
};
document.getElementById("btn-trigger-import").onclick = async () => { await fetch("/api/trigger-import", { method: "POST" }); refreshJobs(); };

/* Keep the moving light on its own layer so content and hit areas stay still. */
function initPointerField() {
  const media = matchMedia("(any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference) and (forced-colors: none)");
  const surfaces = ".home-intro, .spotlight, .home-panel, .panel-card, .artist-section, .podcast-card, .home-metric, .home-shortcut, .home-artist, .home-album, .album-tile, .artist-grid-tile, .radio-card, .slist-row, .listening-row";
  const scrollRegions = ".rail-scroll, .right-panel, .insp-body, .sleeve-grid, .beets-log, textarea, .player-view-playing, .player-view-lyrics-scroll, .player-view-body";
  const lightReachSquared = 170 ** 2;
  const targets = `${surfaces}, ${scrollRegions}`;
  const root = document.documentElement;
  const expandedPlayer = document.getElementById("player-view");
  const light = document.createElement("div");
  light.className = "pointer-light";
  light.setAttribute("aria-hidden", "true");

  const visible = new Map();
  let geometry = [];
  let dirty = true;
  let pointer = null;
  let source = null;
  let frame = 0;
  let lastFrame = 0;
  let modal = false;
  let scrollLit = new Set();

  function updateActive(active, next, attribute) {
    for (const el of active) {
      if (!next.has(el)) el.removeAttribute(attribute);
    }
    for (const el of next) {
      if (!active.has(el)) el.setAttribute(attribute, "");
    }
    return next;
  }

  function clear() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    pointer = source = null;
    light.removeAttribute("data-visible");
    scrollLit = updateActive(scrollLit, new Set(), "data-scroll-near");
  }

  function schedule() {
    if (pointer && !frame) frame = requestAnimationFrame(draw);
  }

  function invalidate() {
    dirty = true;
    schedule();
  }

  function measure() {
    modal = expandedPlayer.matches(":modal");
    geometry = [];
    if (!modal && root.scrollHeight > root.clientHeight + 1) {
      geometry.push({ el: root, left: 0, top: 0, right: root.clientWidth, bottom: root.clientHeight, vertical: true });
    }
    for (const [el, { surface, scroll }] of visible) {
      if (!el.isConnected || el.closest("[inert]") || (modal && !expandedPlayer.contains(el))) continue;
      const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
      if (!width || !height) continue;
      const vertical = scroll && el.scrollHeight > el.clientHeight + 1;
      const horizontal = scroll && !el.matches(".right-panel, .rail-scroll") && el.scrollWidth > el.clientWidth + 1;
      if (surface || vertical || horizontal) geometry.push({ el, left, top, right, bottom, surface, vertical, horizontal });
    }
    dirty = false;
  }

  function draw(now) {
    frame = 0;
    if (dirty) measure();
    source ??= { ...pointer };
    const dx = pointer.x - source.x;
    const dy = pointer.y - source.y;
    const settling = dx * dx + dy * dy > 1;
    const ease = settling ? 1 - Math.exp(-Math.min(now - lastFrame, 32) / 34) : 1;
    source.x += dx * ease;
    source.y += dy * ease;
    lastFrame = now;

    const { x, y } = source;
    const { x: px, y: py } = pointer;
    let closestSquared = lightReachSquared;
    const nextScroll = new Set();
    for (const { el, left, top, right, bottom, surface, vertical, horizontal } of geometry) {
      if (surface) {
        const ox = Math.max(left - x, x - right, 0);
        const oy = Math.max(top - y, y - bottom, 0);
        closestSquared = Math.min(closestSquared, ox * ox + oy * oy);
      }
      const reach = scrollLit.has(el) ? 42 : 30;
      if ((vertical && Math.abs(right - px) < reach && py >= top && py <= bottom)
        || (horizontal && Math.abs(bottom - py) < reach && px >= left && px <= right)) {
        nextScroll.add(el);
      }
    }
    // Fade into empty space while keeping the gradient on a single decorative layer.
    const intensity = modal ? 0 : Math.round(100 * (1 - closestSquared / lightReachSquared) ** 2) / 100;
    if (intensity) {
      const transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
      if (light.style.transform !== transform) light.style.transform = transform;
      const value = String(intensity);
      if (light.style.getPropertyValue("--pointer-intensity") !== value) light.style.setProperty("--pointer-intensity", value);
    }
    light.toggleAttribute("data-visible", intensity > 0);
    scrollLit = updateActive(scrollLit, nextScroll, "data-scroll-near");
    if (settling) schedule();
  }

  const intersection = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && target.isConnected) {
        visible.set(target, { surface: target.matches(surfaces), scroll: target.matches(scrollRegions) });
      } else {
        visible.delete(target);
      }
    }
    invalidate();
  });

  const resize = new ResizeObserver(invalidate);
  function watch(node, added) {
    if (!(node instanceof Element)) return false;
    const elements = [...node.querySelectorAll(targets)];
    if (node.matches(targets)) elements.push(node);
    for (const el of elements) {
      if (added) intersection.observe(el);
      else {
        intersection.unobserve(el);
        visible.delete(el);
      }
    }
    return elements.length > 0;
  }

  const mutations = new MutationObserver(changes => {
    let changed = false;
    for (const change of changes) {
      if (change.type === "attributes") changed = true;
      for (const node of change.removedNodes) changed = watch(node, false) || changed;
      for (const node of change.addedNodes) changed = watch(node, true) || changed;
    }
    if (changed) invalidate();
  });

  function configure() {
    if (media.matches) {
      document.body.prepend(light);
      watch(document.body, true);
      document.querySelectorAll(".workspace, .center-col, .rail-scroll, .right-panel, .player-view-surface")
        .forEach(el => resize.observe(el));
      mutations.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["inert", "open", "hidden"] });
    } else {
      intersection.disconnect();
      resize.disconnect();
      mutations.disconnect();
      visible.clear();
      geometry = [];
      dirty = true;
      clear();
      light.remove();
    }
  }

  document.addEventListener("pointermove", event => {
    if (!media.matches || event.pointerType === "touch") return;
    pointer = { x: event.clientX, y: event.clientY };
    schedule();
  }, { capture: true, passive: true });
  root.addEventListener("pointerleave", clear);
  document.addEventListener("pointercancel", clear);
  window.addEventListener("blur", clear);
  window.addEventListener("scroll", invalidate, { capture: true, passive: true });
  window.addEventListener("resize", invalidate, { passive: true });
  media.addEventListener("change", configure);
  configure();
}

function setOfflineMessage(element, text) {
  element.textContent = text;
  element.hidden = !text;
}

async function playLocalAudio(entry, blob, feedback, resumeAt = null) {
  clearPlayback();
  state.deckItemId = state.deckAlbumKey = state.deckRadioUrl = null;
  const lyricsIdentity = entry.artist && entry.kind !== "podcast" ? {artist: entry.artist, title: entry.title} : null;
  const track = {kind: "file", localId: entry.id, mediaUrl: URL.createObjectURL(blob), lyricsIdentity};
  currentPlayback = track;
  setDeckLabel(entry.title, entry.artist || "Arquivo local", "OFFLINE", null);
  prepareDeckAudio(track, resumeAt);
  if (resumeAt !== null) return;
  try {
    await playDeckAudio();
  } catch (error) {
    if (track !== currentPlayback || error.name === "AbortError") return;
    feedback("Não foi possível reproduzir este áudio neste navegador.");
    clearPlayback();
    setDeckLabel(entry.title, "Áudio indisponível", "OFFLINE", null);
  }
}

const offlineView = (() => {
  const list = document.getElementById("offline-tracks");
  const summary = document.getElementById("offline-summary");
  const message = document.getElementById("offline-message");
  const empty = document.getElementById("offline-empty");
  const input = document.getElementById("offline-import");
  const badge = document.getElementById("badge-offline");
  const pending = new Set();
  let entries = [];
  let query = "";
  let loaded = false;
  let refreshRevision = 0;
  const feedback = text => setOfflineMessage(message, text);

  function render() {
    const total = downloadSize({sizeBytes: entries.reduce((sum, entry) => sum + (entry.sizeBytes || 0), 0)});
    const term = normalizeOffline(query);
    const filtered = entries.filter(entry => !term ||
      normalizeOffline(`${entry.title} ${entry.artist || ""}`).includes(term));
    badge.hidden = entries.length === 0;
    badge.textContent = entries.length;
    summary.textContent = [entries.length ? `${entries.length} ${entries.length === 1 ? "arquivo" : "arquivos"}` : "",
      total, navigator.onLine ? "" : "Sem conexão"].filter(Boolean).join(" · ");
    empty.hidden = !loaded || entries.length > 0;
    list.innerHTML = filtered.map(entry => `<li class="offline-row" data-offline-id="${esc(entry.id)}">
      <div class="offline-row-copy">
        <strong>${esc(entry.title)}</strong>
        <small>${esc([entry.artist, downloadSize(entry)].filter(Boolean).join(" · "))}</small>
      </div>
      <div class="offline-actions">
        <button class="soft-btn" type="button" data-offline-action="play" aria-label="Ouvir ${esc(entry.title)} offline">▶ Ouvir</button>
        <button class="soft-btn" type="button" data-offline-action="export" aria-label="Exportar ${esc(entry.title)} como arquivo">Exportar</button>
        <button class="soft-btn" type="button" data-offline-action="remove" aria-label="Remover ${esc(entry.title)} do armazenamento offline">Remover</button>
      </div>
    </li>`).join("");
    if (entries.length && !filtered.length) list.innerHTML = '<li class="view-state">Nenhum arquivo encontrado.</li>';
  }

  function normalizeOffline(text) {
    return text.trim().normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR");
  }

  async function refresh() {
    const revision = ++refreshRevision;
    try {
      const stored = await window.discotecaAudio.list();
      if (revision !== refreshRevision) return;
      entries = stored;
      loaded = true;
      render();
    } catch (error) {
      if (revision !== refreshRevision) return;
      feedback(error.message);
    }
  }

  function saved(id) {
    return entries.some(entry => entry.id === id);
  }

  function setSaveButton(button, id) {
    button.disabled = saved(id) || pending.has(id);
    button.textContent = saved(id) ? "Salvo offline" : pending.has(id) ? "Salvando…" : "Salvar offline";
  }

  async function save(entry, button, output) {
    if (pending.has(entry.id) || saved(entry.id)) return;
    pending.add(entry.id);
    setSaveButton(button, entry.id);
    output("Salvando o áudio neste dispositivo…");
    try {
      await window.discotecaAudio.save(entry);
      await refresh();
      output("Salvo. Você pode ouvir sem conexão na área Offline.");
    } catch (error) {
      output(error instanceof TypeError ? "Sem acesso ao homelab. Confira a conexão e tente novamente." : error.message);
    } finally {
      pending.delete(entry.id);
      setSaveButton(button, entry.id);
    }
  }

  async function play(id, output = feedback, resumeAt = null, signal) {
    if (currentPlayback?.localId === id) return window.toggleDeckPlay();
    const entry = entries.find(item => item.id === id);
    if (!entry) return;
    try {
      const response = await window.discotecaAudio.fetchLocal(id);
      const audio = await response.blob();
      if (signal?.aborted) return;
      await playLocalAudio(entry, audio, output, resumeAt);
    } catch (error) {
      output(error.message);
    }
  }

  list.addEventListener("click", async event => {
    const button = event.target.closest("[data-offline-action]");
    const id = button?.closest("[data-offline-id]").dataset.offlineId;
    const entry = entries.find(item => item.id === id);
    if (!entry) return;
    button.disabled = true;
    try {
      if (button.dataset.offlineAction === "play") await play(id);
      if (button.dataset.offlineAction === "export") {
        const response = await window.discotecaAudio.fetchLocal(id);
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = url;
        link.download = entry.fileName || entry.title;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
      if (button.dataset.offlineAction === "remove") {
        await window.discotecaAudio.remove(id);
        await refresh();
        feedback("Arquivo removido deste dispositivo.");
        document.getElementById("offline-heading").focus();
        const active = activePodcast();
        if (active) showPodcastEpisodes(active);
      }
    } catch (error) {
      feedback(error.message);
    } finally {
      button.disabled = false;
    }
  });

  input.addEventListener("change", async () => {
    const files = [...input.files];
    input.value = "";
    if (!files.length) return;
    input.disabled = true;
    feedback("Importando áudio para uso offline…");
    const errors = [];
    let imported = 0;
    try {
      for (const file of files) {
        try {
          await window.discotecaAudio.importFile(file);
          imported++;
        } catch (error) {
          errors.push(error.message);
        }
      }
      await refresh();
      feedback([`${imported} ${imported === 1 ? "arquivo importado" : "arquivos importados"}.`, ...errors].join(" "));
    } finally {
      input.disabled = false;
    }
  });

  for (const event of ["online", "offline"]) window.addEventListener(event, render);
  return {refresh, saved, setSaveButton, save, play,
    snapshot: () => query,
    restore: value => { query = storedText(value); },
    async hasSaved() {
      if (!loaded) await refresh();
      return entries.length > 0;
    },
    open() {
      searchInput.value = query;
      searchInput.placeholder = "Buscar arquivos offline";
      searchInput.setAttribute("aria-label", "Buscar arquivos offline");
      return refresh();
    },
    search(text) {
      query = text;
      render();
    },
  };
})();

function initInstall() {
  const settingsButton = document.getElementById("pwa-install");
  const settingsCard = document.getElementById("settings-install-card");
  const settingsInstalled = document.getElementById("settings-installed");
  const invite = document.getElementById("pwa-invite");
  const help = document.getElementById("pwa-install-help");
  const guide = document.getElementById("pwa-install-guide");
  const standalone = matchMedia("(display-mode: standalone), (display-mode: window-controls-overlay)");
  const dismissalKey = "discoteca-install-remind-after";
  const userAgent = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const macSafari = /Macintosh/.test(userAgent) && /Version\/.*Safari\//.test(userAgent);
  let prompt;
  let confirming = false;
  let installed = false;
  let remindAfter = 0;
  try { remindAfter = Number(localStorage.getItem(dismissalKey)) || 0; } catch {}

  function update() {
    const isInstalled = installed || standalone.matches || navigator.standalone;
    const available = window.isSecureContext && navigator.onLine && !isInstalled;
    settingsCard.hidden = !available && !isInstalled;
    settingsInstalled.hidden = !isInstalled;
    settingsButton.hidden = !available;
    invite.hidden = !available || confirming || ["offline", "settings"].includes(state.mode)
      || Date.now() < remindAfter || !(prompt || ios || macSafari);
  }

  function dismiss() {
    remindAfter = Date.now() + 7 * 24 * 60 * 60 * 1000;
    try { localStorage.setItem(dismissalKey, String(remindAfter)); } catch {}
    update();
  }

  function installedApp() {
    installed = true;
    prompt = null;
    if (help.open) help.close();
    update();
  }

  async function install() {
    if (confirming) return;
    if (!prompt) {
      guide.textContent = ios
        ? "Abra o menu Compartilhar, toque em Adicionar à Tela de Início e ative Abrir como App da Web, se a opção aparecer."
        : macSafari
          ? "No Safari, abra o menu Arquivo e escolha Adicionar ao Dock."
          : "Abra o menu do navegador e procure Instalar Discoteca, Instalar página como app ou Adicionar à tela inicial.";
      dismiss();
      help.showModal();
      return;
    }
    const request = prompt;
    prompt = null;
    confirming = true;
    try {
      const choice = (await request.prompt()) || await request.userChoice;
      if (choice?.outcome === "accepted") installedApp();
      else dismiss();
    } catch {
      dismiss();
      guide.textContent = "Abra o menu do navegador para instalar a Discoteca.";
      help.showModal();
    } finally {
      confirming = false;
      update();
    }
  }

  settingsButton.onclick = install;
  document.getElementById("pwa-install-now").onclick = install;
  document.getElementById("pwa-later").onclick = dismiss;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    prompt = event;
    update();
  });
  window.addEventListener("appinstalled", installedApp);
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  standalone.addEventListener("change", update);
  return update;
}

function initPWA(shortcuts = true) {
  const updateInstall = initInstall();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  function followShortcut() {
    if (location.hash === "#offline" && state.mode !== "offline") window.openCollection("offline");
    if (location.hash === "#ajustes" && state.mode !== "settings") window.openSettings();
  }
  window.addEventListener("hashchange", followShortcut);
  if (shortcuts) {
    followShortcut();
    if (!navigator.onLine && !["offline", "settings"].includes(state.mode)) window.openCollection("offline");
  }
  updateInstall();
  return updateInstall;
}

const workspaceKey = "discoteca-workspace-v1";
const workspaceChoices = {
  mode: ["crate", "tracks", "playlists", "radios", "podcasts", "offline", "settings"],
  preset: ["all", "catalog", "discographies", "artists", "missing", "selected", "saved"],
  layout: ["discog", "grid", "list"],
  artistView: ["list", "grid"],
  sort: ["order", "missing", "almost", "artist", "status", "size"],
  selectionFilter: ["all", "selected", "unselected"],
  statusFilter: ["all", "parcial", ...Object.keys(STATUS_LABELS)],
};

function storedText(value) {
  return typeof value === "string" ? value.slice(0, 512) : "";
}

function storedOffset(value) {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function readWorkspace() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(workspaceKey));
    if (workspaceChoices.mode.includes(saved?.catalog?.mode)) return saved;
  } catch {}
  return null;
}

function snapshotPlayback() {
  if (!currentPlayback) return null;
  const { kind, key, itemId, albumKey, localId, mediaUrl, title, subtitle, art } = currentPlayback;
  if (kind === "file" && !localId) return null;
  return {
    kind, key, itemId, albumKey, localId, title, subtitle, art,
    mediaUrl: kind === "song" || kind === "podcast" ? mediaUrl : undefined,
    position: currentPlayback.resumePosition ?? audioEl.currentTime,
    duration: Number.isFinite(audioEl.duration) ? audioEl.duration : currentPlayback.resumePosition ?? 0,
  };
}

function saveWorkspace() {
  if (restoringWorkspace) return;
  const catalog = Object.fromEntries([...Object.keys(workspaceChoices), "axisFilter", "collectionFilter",
    "search", "spotlightIdx", "activePodcast"].map(key => [key, state[key]]));
  const scroll = {
    page: window.scrollY,
    navigation: rail.querySelector(".rail-scroll").scrollTop,
    inspector: inspector.scrollTop,
    shelves: [...document.querySelectorAll("[data-item-section] .sleeve-grid")]
      .filter(shelf => shelf.scrollLeft > 0)
      .map(shelf => [shelf.closest("[data-item-section]").dataset.itemSection, shelf.scrollLeft]),
  };
  const nav = rail.querySelector(".nav-link.active");
  try {
    sessionStorage.setItem(workspaceKey, JSON.stringify({
      catalog, scroll, filtersOpen: catalogFilters.open, activeNav: nav?.id || nav?.dataset.preset,
      panel: {
        tab: inspector.dataset.inspectorView === "details" ? inspector.querySelector(".it-btn.active")?.dataset.tab : null,
        item: state.focusedItemId, album: state.focusedAlbum?.key,
        drawer: activeDrawer?.id, settingsAdvanced: settingsAdvanced.open, settingsReturn,
      },
      tracks: tracksView.snapshot(), playlist: playlistsView.snapshot(), playlistDraft: playlistsView.draft(),
      trackDetails: tracksView.openDetailId(),
      podcast: { query: podcastSearch.value, page: podcastPage },
      offlineQuery: offlineView.snapshot(),
      player: playerView.snapshot(), playback: snapshotPlayback(), volume: deckVolume,
    }));
  } catch {}
}

function restoreCatalog(saved) {
  for (const [key, options] of Object.entries(workspaceChoices)) {
    if (key !== "mode" && options.includes(saved[key])) state[key] = saved[key];
  }
  for (const key of ["axisFilter", "collectionFilter"]) state[key] = storedText(saved[key]) || "all";
  searchInput.value = state.search = storedText(saved.search);
  state.activePodcast = storedText(saved.activePodcast) || null;
  state.spotlightIdx = storedOffset(saved.spotlightIdx);
  setCatalogLayout(state.layout);
  document.getElementById("sort-select").value = state.sort;
  for (const button of artistViewButtons) {
    const selected = button.dataset.artistView === state.artistView;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-pressed", selected);
  }
}

function resumeNavigation(mode, activeNav) {
  const buttons = [...rail.querySelectorAll(".nav-link")];
  if (mode !== "crate") return buttons.find(button => button.dataset.mode === mode);
  const previous = buttons.find(button => button.id === activeNav || button.dataset.preset === activeNav);
  if (activeNav && previous) return previous;
  if (state.preset === "artists") return document.getElementById("nav-artists");
  if (state.preset === "catalog" && state.layout === "grid") return document.getElementById("nav-albums");
  return buttons.find(button => button.dataset.preset === state.preset) || buttons[0];
}

async function restoreDeck(saved, signal) {
  if (!saved || signal.aborted || currentPlayback || state.previewRequest) return;
  const position = Math.max(0, Number.isFinite(saved.position) ? saved.position : 0);
  if (saved.kind === "file" && typeof saved.localId === "string") {
    await offlineView.play(saved.localId, undefined, position, signal);
    return;
  }
  if (!navigator.onLine) return;
  if (saved.kind === "radio") {
    const radio = state.radios.find(station => station.name === saved.title);
    if (radio) window.playRadio(radio.name, radio.streamUrl, true);
  } else if (saved.kind === "preview") {
    const item = state.items.find(entry => entry.id === saved.itemId);
    if (!item) return;
    const album = getItemAlbums(item).find(entry => saved.albumKey === `${item.id}::${entry.key}`);
    if (saved.albumKey && !album) return;
    const query = album ? new URLSearchParams({ artist: item.artist, album: album.raw })
      : new URLSearchParams({ id: item.id });
    await playCatalogPreview(item.id, saved.albumKey ?? null, item.artist, album?.raw ?? item.title,
      album ? albumCoverUrl(item.artist, album.raw) : item.coverUrl, query, saved, true);
  } else if ((saved.kind === "song" || saved.kind === "podcast") &&
    /^\/api\/(?:music|podcasts)\/(?:audio|stream)\/[a-z0-9_\/-]+(?:\?[a-z0-9=&]+)?$/i.test(saved.mediaUrl || "")) {
    const art = /^\/(?!\/)/.test(saved.art || "") ? saved.art : null;
    await playStream({
      kind: saved.kind, id: storedText(saved.key), title: storedText(saved.title),
      artist: storedText(saved.subtitle), coverUrl: art, audioUrl: saved.mediaUrl,
    }, saved.kind === "podcast" ? "PODCAST" : "HOMELAB", () => {}, position);
  }
}

async function restoreWorkspace(saved) {
  restoringWorkspace = true;
  history.scrollRestoration = "manual";
  const userAction = new AbortController();
  const { signal } = userAction;
  const interrupt = () => {
    userAction.abort();
    restoringWorkspace = false;
  };
  for (const event of ["pointerdown", "wheel", "touchstart", "keydown"]) {
    document.addEventListener(event, interrupt, { capture: true, passive: true, signal });
  }

  try {
    restoreCatalog(saved.catalog);
    tracksView.restore(saved.tracks);
    playlistsView.restore(saved.playlist);
    podcastSearch.value = storedText(saved.podcast?.query);
    podcastPage = storedOffset(saved.podcast?.page);
    offlineView.restore(saved.offlineQuery);
    if (typeof saved.filtersOpen === "boolean") catalogFilters.open = saved.filtersOpen;
    if (Number.isFinite(saved.volume)) setDeckVolume(Math.max(0, Math.min(1, saved.volume)));
    document.getElementById("deck-vol").value = deckVolume;
    const mode = location.hash === "#ajustes" ? "settings"
      : location.hash === "#offline" || (!navigator.onLine && saved.catalog.mode !== "settings") ? "offline"
        : saved.panel?.settingsOpen ? "settings" : saved.catalog.mode;
    settingsReturn = saved.panel?.settingsReturn ?? (saved.catalog.mode === "settings" ? null : {
      mode: saved.catalog.mode, nav: saved.activeNav, top: saved.scroll?.page,
    });
    settingsAdvanced.open = mode === "settings" && saved.panel?.settingsAdvanced === true;
    const activeView = window.openNavMode(mode, null, resumeNavigation(mode, saved.activeNav), null, true);
    const catalog = loadCatalog();
    const radios = loadRadios();
    const podcasts = loadPodcasts();
    const offline = mode === "offline" ? activeView : offlineView.refresh();
    const viewReady = { crate: catalog, radios, podcasts }[mode] || activeView;
    const deckReady = { preview: catalog, radio: radios, file: offline }[saved.playback?.kind];
    const resumeDeck = Promise.resolve(deckReady).then(() => restoreDeck(saved.playback, signal));

    await viewReady;
    if (signal.aborted) return;
    if (mode === saved.catalog.mode) {
      if (mode === "crate" && storedOffset(saved.scroll?.page) > 600) flushCatalogChunks();
      window.scrollTo({ top: storedOffset(saved.scroll?.page), behavior: "instant" });
    }
    if (mode === "crate" && Array.isArray(saved.scroll?.shelves)) {
      const offsets = new Map(saved.scroll.shelves.filter(pair => Array.isArray(pair) && typeof pair[0] === "string"));
      for (const shelf of document.querySelectorAll("[data-item-section] .sleeve-grid")) {
        shelf.scrollLeft = storedOffset(offsets.get(shelf.closest("[data-item-section]").dataset.itemSection));
      }
    }
    rail.querySelector(".rail-scroll").scrollTop = storedOffset(saved.scroll?.navigation);
    playerView.restore(saved.player);

    const panel = saved.panel;
    if (panel && !saved.player?.open) {
      if (["info", "files", "activity"].includes(panel.tab)) {
        await catalog;
        if (signal.aborted) return;
        const item = state.items.find(entry => entry.id === panel.item);
        if (item) {
          state.focusedItemId = item.id;
          const album = getItemAlbums(item).find(entry => entry.key === panel.album);
          state.focusedAlbum = album ? { ...album, itemId: item.id } : null;
          window.setInspectorTab(panel.tab, false);
          renderInspector();
        }
      }
      if (panel.drawer === rail.id && menuMedia.matches) setDrawer(rail);
      if (panel.drawer === inspector.id && inspectorMedia.matches) setDrawer(inspector);
      inspector.scrollTop = storedOffset(saved.scroll?.inspector);
    }
    if (!activeDrawer && !saved.player?.open && typeof saved.trackDetails === "string") {
      const track = mode === "tracks" ? tracksView.findTrack(saved.trackDetails)
        : mode === "playlists" ? playlistsView.findTrack(saved.trackDetails) : null;
      if (track) tracksView.showTrack(track);
    }
    if (!activeDrawer && !saved.player?.open && mode === "playlists") playlistsView.restoreDraft(saved.playlistDraft);
    await resumeDeck;
  } finally {
    interrupt();
  }
}

updateHomelabLinks();
initWaveforms();
initQuality();
playerView = initPlayerView();
initPointerField();
initScrollEntrances();
const savedWorkspace = readWorkspace();
updateInstall = initPWA(!savedWorkspace);
startStorageUpdates();
if (savedWorkspace) {
  restoreWorkspace(savedWorkspace).catch(() => {});
} else {
  if (state.mode !== "offline") offlineView.refresh();
  loadCatalog();
  loadRadios();
  loadPodcasts();
}
window.addEventListener("pagehide", saveWorkspace);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) saveWorkspace();
});
scheduleJobs();
