import * as FileSystem from 'expo-file-system/legacy';
import type { AlbumListType } from '../../opensubsonic';
import { isValidTrackSort, type TrackSort } from '../data/track-sorting';
import type { CachedLyricsEntry, LyricsCacheAdapter } from './lyrics-resolver';
import type { CachedTranslationEntry, TranslationCacheAdapter } from './lyrics-translator';
import { MAX_HISTORY_ENTRIES, MAX_PERSISTED_QUEUE_ENTRIES, type QueueEntry, type RepeatMode } from './queue-engine';
import { isValidReplayGainMode, type ReplayGainMode } from './replay-gain';
import type { MediaTrack } from './types';
import { mediaStyles, type MediaStyle } from './media-style';
import { defaultEqualizer, sanitizeEqualizer, type EqualizerSettings } from './equalizer';

export type PersistedAlbumSort = Extract<AlbumListType, 'alphabeticalByName' | 'alphabeticalByArtist' | 'newest'>;
export type VisualizerMode = 'fixed' | 'animated' | 'aura';
export { mediaStyles, type MediaStyle } from './media-style';

export type AppPreferences = {
  replayGainMode: ReplayGainMode;
  pureRandomShuffle: boolean;
  mediaStyle: MediaStyle;
  equalizer: EqualizerSettings;
  autoDownloadFavorites: boolean;
  ollamaUrl: string;
  ollamaModel: string;
  visualizerMode: VisualizerMode;
  showStarRatings: boolean;
  coverFlowLandscape: boolean;
};

export const defaultAppPreferences: AppPreferences = {
  replayGainMode: 'auto',
  pureRandomShuffle: false,
  mediaStyle: 'auto',
  equalizer: defaultEqualizer,
  autoDownloadFavorites: false,
  ollamaUrl: '',
  ollamaModel: 'llama3.2',
  visualizerMode: 'aura',
  showStarRatings: false,
  coverFlowLandscape: false,
};

export type PinnedItem = {
  kind: 'album' | 'artist' | 'playlist';
  id: string;
  title: string;
  subtitle?: string;
  coverArt?: string;
  pinnedAt: number;
};

export type PersistedPlaybackState = {
  entries: QueueEntry<MediaTrack>[];
  originalOrder: QueueEntry<MediaTrack>[];
  currentIndex: number;
  position: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  autoplayEnabled?: boolean;
  playbackRate?: number;
  history?: QueueEntry<MediaTrack>[];
  localChangedAt?: number;
};

export type PersistedSorts = {
  albumSort?: PersistedAlbumSort;
  songsSort?: TrackSort;
  downloadsSort?: TrackSort;
  playlistSort?: TrackSort;
};

export type PersistedAppState = {
  version: 1;
  updatedAt: number;
  playback?: PersistedPlaybackState;
  sorts?: PersistedSorts;
  lyricOffsets?: Record<string, number>;
  preferences?: AppPreferences;
  pins?: PinnedItem[];
};

const STATE_DIR = 'discoteca-state-v1/';
const LYRICS_CACHE_DIR = 'discoteca-lyrics-v1/';
const TRANSLATIONS_CACHE_DIR = 'discoteca-translations-v1/';
const MAX_LYRIC_OFFSETS = 300;
const MAX_PINS = 12;
const validAlbumSorts = new Set<string>(['alphabeticalByName', 'alphabeticalByArtist', 'newest']);
const validVisualizerModes = new Set<string>(['fixed', 'animated', 'aura']);
const validPinKinds = new Set<string>(['album', 'artist', 'playlist']);

const writeChains = new Map<string, Promise<void>>();
const memoryState = new Map<string, PersistedAppState>();

function safeKey(input: string | null | undefined): string {
  const clean = (input ?? 'local').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return clean || 'local';
}

function hashKey(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

async function ensureDir(subDir: string): Promise<string | null> {
  const root = FileSystem.documentDirectory;
  if (!root) return null;
  const dir = root + subDir;
  const info = await FileSystem.getInfoAsync(dir);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  }
  return dir;
}

function sanitizeTrackForStorage(track: MediaTrack): MediaTrack {
  const { lyrics: _lyrics, ...rest } = track;
  return rest;
}

function sanitizeEntries(entries: readonly QueueEntry<MediaTrack>[], limit = MAX_PERSISTED_QUEUE_ENTRIES): QueueEntry<MediaTrack>[] {
  return entries
    .slice(0, limit)
    .filter((entry) => entry && typeof entry.entryId === 'string' && typeof entry.track?.id === 'string' && typeof entry.track?.title === 'string')
    .map((entry) => ({
      entryId: entry.entryId,
      isManualInsertion: Boolean(entry.isManualInsertion),
      ...(entry.isAutoplay ? { isAutoplay: true } : {}),
      track: sanitizeTrackForStorage(entry.track),
    }));
}

function sanitizePlayback(raw: unknown): PersistedPlaybackState | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = raw as Partial<PersistedPlaybackState>;
  const entries = Array.isArray(value.entries) ? sanitizeEntries(value.entries) : [];
  const originalOrder = Array.isArray(value.originalOrder) ? sanitizeEntries(value.originalOrder) : entries;
  const history = Array.isArray(value.history) ? sanitizeEntries(value.history.slice(-MAX_HISTORY_ENTRIES), MAX_HISTORY_ENTRIES) : [];
  const repeat: RepeatMode = value.repeat === 'all' || value.repeat === 'one' ? value.repeat : 'off';
  const volume = typeof value.volume === 'number' && Number.isFinite(value.volume)
    ? Math.min(1, Math.max(0, value.volume))
    : 1;
  const position = typeof value.position === 'number' && Number.isFinite(value.position) && value.position >= 0
    ? value.position
    : 0;
  const currentIndex = typeof value.currentIndex === 'number' && Number.isInteger(value.currentIndex)
    ? (entries.length ? Math.max(0, Math.min(entries.length - 1, value.currentIndex)) : -1)
    : (entries.length ? 0 : -1);
  const playbackRate = typeof value.playbackRate === 'number' && Number.isFinite(value.playbackRate)
    ? Math.min(2.0, Math.max(0.5, value.playbackRate))
    : 1.0;
  const localChangedAt = typeof value.localChangedAt === 'number' && Number.isFinite(value.localChangedAt) && value.localChangedAt > 0
    ? Math.trunc(value.localChangedAt)
    : undefined;

  return {
    entries,
    originalOrder,
    currentIndex,
    position,
    shuffle: Boolean(value.shuffle),
    repeat,
    volume,
    autoplayEnabled: Boolean(value.autoplayEnabled),
    playbackRate,
    history,
    localChangedAt,
  };
}

function sanitizeSorts(raw: unknown): PersistedSorts | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = raw as Partial<PersistedSorts>;
  const sorts: PersistedSorts = {};
  if (typeof value.albumSort === 'string' && validAlbumSorts.has(value.albumSort)) {
    sorts.albumSort = value.albumSort;
  }
  if (isValidTrackSort(value.songsSort)) sorts.songsSort = value.songsSort;
  if (isValidTrackSort(value.downloadsSort)) sorts.downloadsSort = value.downloadsSort;
  if (isValidTrackSort(value.playlistSort)) sorts.playlistSort = value.playlistSort;
  return sorts;
}

function sanitizeLyricOffsets(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const result: Record<string, number> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(-MAX_LYRIC_OFFSETS);
  for (const [key, val] of entries) {
    if (typeof val === 'number' && Number.isFinite(val) && val !== 0) {
      result[key] = Math.max(-15_000, Math.min(15_000, Math.round(val)));
    }
  }
  return result;
}

export function sanitizePreferences(raw: unknown): AppPreferences {
  if (!raw || typeof raw !== 'object') return { ...defaultAppPreferences };
  const value = raw as Partial<AppPreferences> & { vinylMode?: unknown };
  return {
    replayGainMode: isValidReplayGainMode(value.replayGainMode)
      ? value.replayGainMode
      : defaultAppPreferences.replayGainMode,
    pureRandomShuffle: typeof value.pureRandomShuffle === 'boolean'
      ? value.pureRandomShuffle
      : defaultAppPreferences.pureRandomShuffle,
    // Older builds stored a boolean `vinylMode` (cover with the disc sliding out): keep that look.
    mediaStyle: typeof value.mediaStyle === 'string' && (mediaStyles as readonly string[]).includes(value.mediaStyle)
      ? value.mediaStyle
      : value.vinylMode === true ? 'sleeve' : defaultAppPreferences.mediaStyle,
    equalizer: sanitizeEqualizer(value.equalizer),
    autoDownloadFavorites: typeof value.autoDownloadFavorites === 'boolean'
      ? value.autoDownloadFavorites
      : defaultAppPreferences.autoDownloadFavorites,
    ollamaUrl: typeof value.ollamaUrl === 'string'
      ? value.ollamaUrl.trim().slice(0, 240)
      : defaultAppPreferences.ollamaUrl,
    ollamaModel: typeof value.ollamaModel === 'string' && value.ollamaModel.trim()
      ? value.ollamaModel.trim().slice(0, 80)
      : defaultAppPreferences.ollamaModel,
    visualizerMode: typeof value.visualizerMode === 'string' && validVisualizerModes.has(value.visualizerMode)
      ? value.visualizerMode
      : defaultAppPreferences.visualizerMode,
    showStarRatings: typeof value.showStarRatings === 'boolean'
      ? value.showStarRatings
      : defaultAppPreferences.showStarRatings,
    coverFlowLandscape: value.coverFlowLandscape === true,
  };
}

function sanitizePins(raw: unknown): PinnedItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const result: PinnedItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<PinnedItem>;
    if (
      typeof candidate.kind !== 'string' ||
      !validPinKinds.has(candidate.kind) ||
      typeof candidate.id !== 'string' ||
      !candidate.id.trim() ||
      typeof candidate.title !== 'string' ||
      !candidate.title.trim()
    ) {
      continue;
    }
    const key = `${candidate.kind}:${candidate.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      kind: candidate.kind,
      id: candidate.id,
      title: candidate.title.slice(0, 140),
      subtitle: typeof candidate.subtitle === 'string' ? candidate.subtitle.slice(0, 140) : undefined,
      coverArt: typeof candidate.coverArt === 'string' ? candidate.coverArt : undefined,
      pinnedAt: typeof candidate.pinnedAt === 'number' && Number.isFinite(candidate.pinnedAt) ? candidate.pinnedAt : Date.now(),
    });
    if (result.length >= MAX_PINS) break;
  }
  return result;
}

export async function readPersistedState(profileId: string | null | undefined): Promise<PersistedAppState | null> {
  const key = safeKey(profileId);
  const cached = memoryState.get(key);
  if (cached) return cached;
  try {
    const dir = await ensureDir(STATE_DIR);
    if (!dir) return null;
    const path = `${dir}state-${key}.json`;
    const info = await FileSystem.getInfoAsync(path);
    if (!info.exists) return null;
    const raw = JSON.parse(await FileSystem.readAsStringAsync(path)) as Partial<PersistedAppState>;
    const normalized: PersistedAppState = {
      version: 1,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
      playback: sanitizePlayback(raw.playback),
      sorts: sanitizeSorts(raw.sorts),
      lyricOffsets: sanitizeLyricOffsets(raw.lyricOffsets),
      preferences: raw.preferences ? sanitizePreferences(raw.preferences) : undefined,
      pins: sanitizePins(raw.pins),
    };
    memoryState.set(key, normalized);
    return normalized;
  } catch {
    return null;
  }
}

export function patchPersistedState(
  profileId: string | null | undefined,
  patch: {
    playback?: PersistedPlaybackState | null;
    sorts?: Partial<PersistedSorts>;
    lyricOffsets?: Record<string, number>;
    preferences?: Partial<AppPreferences>;
    pins?: PinnedItem[];
  },
): Promise<void> {
  const key = safeKey(profileId);
  const previous = writeChains.get(key) ?? Promise.resolve();
  const next = previous
    .catch(() => {})
    .then(async () => {
      const existing = (await readPersistedState(key)) ?? { version: 1, updatedAt: Date.now() };
      const merged: PersistedAppState = {
        version: 1,
        updatedAt: Date.now(),
        playback:
          patch.playback === null
            ? undefined
            : patch.playback !== undefined
              ? sanitizePlayback(patch.playback)
              : existing.playback,
        sorts: patch.sorts !== undefined
          ? sanitizeSorts({ ...existing.sorts, ...patch.sorts })
          : existing.sorts,
        lyricOffsets: patch.lyricOffsets !== undefined
          ? sanitizeLyricOffsets(patch.lyricOffsets)
          : existing.lyricOffsets,
        preferences: patch.preferences !== undefined
          ? sanitizePreferences({ ...(existing.preferences ?? defaultAppPreferences), ...patch.preferences })
          : existing.preferences,
        pins: patch.pins !== undefined
          ? sanitizePins(patch.pins)
          : existing.pins,
      };
      memoryState.set(key, merged);
      const dir = await ensureDir(STATE_DIR);
      if (!dir) return;
      const target = `${dir}state-${key}.json`;
      const temp = `${target}.part`;
      await FileSystem.writeAsStringAsync(temp, JSON.stringify(merged));
      await FileSystem.moveAsync({ from: temp, to: target });
    })
    .catch(() => {
      // Persistence errors must never crash playback or UI interactions.
    });
  writeChains.set(key, next);
  return next;
}

export async function clearPersistedPlayback(profileId: string | null | undefined): Promise<void> {
  await patchPersistedState(profileId, { playback: null });
}

export function createDiskLyricsCache(profileId: string | null | undefined): LyricsCacheAdapter {
  const scope = safeKey(profileId);
  const memory = new Map<string, CachedLyricsEntry>();

  const filePathFor = async (cacheKey: string): Promise<string | null> => {
    const dir = await ensureDir(LYRICS_CACHE_DIR);
    if (!dir) return null;
    return `${dir}${scope}-${hashKey(cacheKey)}.json`;
  };

  return {
    async get(cacheKey: string): Promise<CachedLyricsEntry | null> {
      const mem = memory.get(cacheKey);
      if (mem) return mem;
      try {
        const path = await filePathFor(cacheKey);
        if (!path) return null;
        const info = await FileSystem.getInfoAsync(path);
        if (!info.exists) return null;
        const parsed = JSON.parse(await FileSystem.readAsStringAsync(path)) as Partial<CachedLyricsEntry>;
        if (typeof parsed.cachedAt !== 'number' || typeof parsed.found !== 'boolean') return null;
        const entry: CachedLyricsEntry = {
          found: parsed.found,
          lyrics: parsed.lyrics,
          source: parsed.source,
          variants: parsed.variants,
          cachedAt: parsed.cachedAt,
        };
        memory.set(cacheKey, entry);
        return entry;
      } catch {
        return null;
      }
    },

    async set(cacheKey: string, entry: CachedLyricsEntry): Promise<void> {
      memory.set(cacheKey, entry);
      try {
        const path = await filePathFor(cacheKey);
        if (!path) return;
        const temp = `${path}.part`;
        await FileSystem.writeAsStringAsync(temp, JSON.stringify(entry));
        await FileSystem.moveAsync({ from: temp, to: path });
      } catch {
        // Disk cache failures are non-fatal.
      }
    },

    async delete(cacheKey: string): Promise<void> {
      memory.delete(cacheKey);
      try {
        const path = await filePathFor(cacheKey);
        if (path) await FileSystem.deleteAsync(path, { idempotent: true });
      } catch {
        // Ignore cleanup errors.
      }
    },
  };
}

export function createDiskTranslationCache(profileId: string | null | undefined): TranslationCacheAdapter {
  const scope = safeKey(profileId);
  const memory = new Map<string, CachedTranslationEntry>();

  const composite = (songId: string, targetLang: string) => `${songId}::${targetLang.toLowerCase()}`;

  const filePathFor = async (songId: string, targetLang: string): Promise<string | null> => {
    const dir = await ensureDir(TRANSLATIONS_CACHE_DIR);
    if (!dir) return null;
    return `${dir}${scope}-${hashKey(composite(songId, targetLang))}.json`;
  };

  return {
    async get(songId: string, targetLang: string): Promise<CachedTranslationEntry | null> {
      const key = composite(songId, targetLang);
      const mem = memory.get(key);
      if (mem) return mem;
      try {
        const path = await filePathFor(songId, targetLang);
        if (!path) return null;
        const info = await FileSystem.getInfoAsync(path);
        if (!info.exists) return null;
        const parsed = JSON.parse(await FileSystem.readAsStringAsync(path)) as Partial<CachedTranslationEntry>;
        if (!Array.isArray(parsed.lines) || typeof parsed.cachedAt !== 'number') return null;
        const entry: CachedTranslationEntry = {
          targetLang: parsed.targetLang ?? targetLang,
          source: parsed.source === 'opensubsonic' ? 'opensubsonic' : 'ollama',
          lines: parsed.lines.filter((l): l is string => typeof l === 'string'),
          cachedAt: parsed.cachedAt,
        };
        memory.set(key, entry);
        return entry;
      } catch {
        return null;
      }
    },

    async set(songId: string, targetLang: string, entry: CachedTranslationEntry): Promise<void> {
      const key = composite(songId, targetLang);
      memory.set(key, entry);
      try {
        const path = await filePathFor(songId, targetLang);
        if (!path) return;
        const temp = `${path}.part`;
        await FileSystem.writeAsStringAsync(temp, JSON.stringify(entry));
        await FileSystem.moveAsync({ from: temp, to: path });
      } catch {
        // Non-fatal cache error.
      }
    },
  };
}
