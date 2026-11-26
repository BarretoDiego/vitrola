export type LyricsSource = 'library' | 'lrclib' | 'offline';

export type StructuredLyricsTrack = {
  synced: boolean;
  offset?: number;
  lang?: string;
  displayArtist?: string;
  displayTitle?: string;
  line: Array<{ start?: number; value: string }>;
};

export type LyricPayload = string | StructuredLyricsTrack;

export type LyricsQueryTrack = {
  id: string;
  mediaId?: string;
  title: string;
  artist?: string;
  album?: string;
  duration?: number;
  lyrics?: LyricPayload;
  lyricsSource?: LyricsSource;
};

export type CachedLyricsEntry = {
  found: boolean;
  lyrics?: LyricPayload;
  source?: LyricsSource;
  variants?: StructuredLyricsTrack[];
  cachedAt: number;
};

export type LyricsCacheAdapter = {
  get(key: string): Promise<CachedLyricsEntry | null>;
  set(key: string, entry: CachedLyricsEntry): Promise<void>;
  delete?(key: string): Promise<void>;
};

export type LyricsOpenSubsonicAdapter = {
  getLyricsBySongId(songId: string): Promise<StructuredLyricsTrack[]>;
  getLyrics?: (artist?: string, title?: string) => Promise<string | undefined>;
};

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export type ResolvedLyricsResult =
  | {
      status: 'found';
      lyrics: LyricPayload;
      source: LyricsSource;
      variants?: StructuredLyricsTrack[];
      fromCache: boolean;
    }
  | {
      status: 'not_found';
      fromCache: boolean;
    }
  | {
      status: 'error';
      error: string;
    };

export type LrclibRecord = {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
};

export const DEFAULT_LYRICS_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const NEGATIVE_LYRICS_TTL_MS = 24 * 60 * 60 * 1000; // 1 day for verified not-found
const LRCLIB_BASE = 'https://lrclib.net/api';
const DURATION_TOLERANCE_SECONDS = 3;

const bracketNoise = /\s*[\(\[](?:[^()\[\]]*(?:remaster(?:ed)?|deluxe|edition|feat\.?|ft\.?|featuring|live|bonus\s*track|radio\s*edit|single\s*version|album\s*version|anniversary|mono|stereo|explicit|clean|acoustic|demo|version|mix)[^()\[\]]*)[\)\]]/gi;
const dashNoise = /\s+-\s+(?:(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?|deluxe(?:\s+edition)?|live(?:\s+at\s+.+)?|radio\s+edit|single\s+version|bonus\s+track|acoustic|mono|stereo).*$/i;
const featSuffix = /\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i;

export function normalizeTrackQuery(input: string | undefined): string {
  if (!input) return '';
  let value = input.trim();
  let previous = '';
  while (value !== previous) {
    previous = value;
    value = value
      .replace(bracketNoise, '')
      .replace(dashNoise, '')
      .replace(featSuffix, '')
      .trim();
  }
  return value.replace(/\s{2,}/g, ' ').trim();
}

export function hasUsableLyrics(payload: LyricPayload | undefined): boolean {
  if (!payload) return false;
  if (typeof payload === 'string') return payload.trim().length > 0;
  return payload.line.some((item) => item.value.trim().length > 0);
}

export function pickBestStructuredLyrics(
  options: readonly StructuredLyricsTrack[],
): StructuredLyricsTrack | undefined {
  const usable = options.filter((option) => option.line.some((line) => line.value.trim().length > 0));
  if (!usable.length) return undefined;
  return (
    usable.find((option) => option.synced && option.line.some((line) => typeof line.start === 'number' && Number.isFinite(line.start)))
    ?? usable[0]
  );
}

function durationMatches(candidateDuration: number | undefined, targetDuration: number | undefined): boolean {
  if (typeof targetDuration !== 'number' || !Number.isFinite(targetDuration) || targetDuration <= 0) return true;
  if (typeof candidateDuration !== 'number' || !Number.isFinite(candidateDuration) || candidateDuration <= 0) return true;
  return Math.abs(candidateDuration - targetDuration) <= DURATION_TOLERANCE_SECONDS;
}

export function selectLrclibLyrics(
  candidates: readonly LrclibRecord[],
  targetDuration?: number,
): string | undefined {
  const syncedMatches: Array<{ lyrics: string; delta: number }> = [];
  let bestPlain: { lyrics: string; delta: number } | undefined;

  for (const record of candidates) {
    if (!record || record.instrumental) continue;
    const delta =
      typeof targetDuration === 'number' &&
      Number.isFinite(targetDuration) &&
      typeof record.duration === 'number' &&
      Number.isFinite(record.duration)
        ? Math.abs(record.duration - targetDuration)
        : 0;

    const synced = record.syncedLyrics?.trim();
    if (synced && durationMatches(record.duration, targetDuration)) {
      syncedMatches.push({ lyrics: synced, delta });
    }

    const plain = record.plainLyrics?.trim();
    if (plain && (!bestPlain || delta < bestPlain.delta)) {
      bestPlain = { lyrics: plain, delta };
    }
  }

  if (syncedMatches.length > 0) {
    syncedMatches.sort((a, b) => a.delta - b.delta);
    return syncedMatches[0].lyrics;
  }
  return bestPlain?.lyrics;
}

async function fetchJsonWithTimeout(
  fetchFn: FetchLike,
  url: string,
  timeoutMs = 9_000,
): Promise<{ status: number; ok: boolean; data?: unknown }> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  try {
    const response = await fetchFn(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Vitrola/1.0 (https://selfstream.org)',
      },
      signal: controller?.signal,
    });
    if (response.status === 404) return { status: 404, ok: false };
    if (!response.ok) return { status: response.status, ok: false };
    const data = await response.json();
    return { status: response.status, ok: true, data };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function resolveLyrics(
  track: LyricsQueryTrack,
  deps: {
    cache?: LyricsCacheAdapter;
    openSubsonic?: LyricsOpenSubsonicAdapter;
    fetchFn?: FetchLike;
    now?: () => number;
  },
  options?: {
    forceRefresh?: boolean;
    ttlMs?: number;
    negativeTtlMs?: number;
  },
): Promise<ResolvedLyricsResult> {
  const now = deps.now ?? Date.now;
  const forceRefresh = options?.forceRefresh ?? false;
  const ttlMs = options?.ttlMs ?? DEFAULT_LYRICS_TTL_MS;
  const negativeTtlMs = options?.negativeTtlMs ?? NEGATIVE_LYRICS_TTL_MS;
  const cacheKey = track.id;

  // 0. Embedded / offline lyrics on the track itself (skipped when forcing refresh).
  if (!forceRefresh && hasUsableLyrics(track.lyrics)) {
    return {
      status: 'found',
      lyrics: track.lyrics!,
      source: track.lyricsSource ?? 'offline',
      fromCache: true,
    };
  }

  // 1. Local cache with TTL (never stores network errors).
  if (!forceRefresh && deps.cache) {
    try {
      const cached = await deps.cache.get(cacheKey);
      if (cached) {
        const age = now() - cached.cachedAt;
        if (cached.found && hasUsableLyrics(cached.lyrics) && age < ttlMs) {
          return {
            status: 'found',
            lyrics: cached.lyrics!,
            source: cached.source ?? 'library',
            variants: cached.variants,
            fromCache: true,
          };
        }
        if (!cached.found && age < negativeTtlMs) {
          return { status: 'not_found', fromCache: true };
        }
      }
    } catch {
      // Cache read errors should never fail lyrics resolution.
    }
  }

  let hadNetworkError = false;
  const songId = track.mediaId ?? (track.id.includes(':') ? track.id.slice(track.id.indexOf(':') + 1) : track.id);

  // 2. OpenSubsonic getLyricsBySongId (preserves offset, lang, displayArtist, displayTitle).
  if (deps.openSubsonic && songId) {
    try {
      const structured = await deps.openSubsonic.getLyricsBySongId(songId);
      const best = pickBestStructuredLyrics(structured);
      if (best) {
        const variants = structured.filter((item) => item.line.some((line) => line.value.trim().length > 0));
        await saveCache(deps.cache, cacheKey, {
          found: true,
          lyrics: best,
          source: 'library',
          variants,
          cachedAt: now(),
        });
        return {
          status: 'found',
          lyrics: best,
          source: 'library',
          variants,
          fromCache: false,
        };
      }
    } catch {
      hadNetworkError = true;
    }

    // 3. Legacy Subsonic getLyrics(artist, title).
    if (deps.openSubsonic.getLyrics && track.title.trim()) {
      try {
        const legacy = await deps.openSubsonic.getLyrics(track.artist, track.title);
        if (legacy && legacy.trim().length > 0) {
          await saveCache(deps.cache, cacheKey, {
            found: true,
            lyrics: legacy,
            source: 'library',
            cachedAt: now(),
          });
          return {
            status: 'found',
            lyrics: legacy,
            source: 'library',
            fromCache: false,
          };
        }
      } catch {
        hadNetworkError = true;
      }
    }
  }

  // 4. Automatic LRCLIB fallback: /api/get -> on 404 or miss, /api/search with normalized metadata & +-3s duration check.
  const fetchFn = deps.fetchFn;
  if (fetchFn && track.title.trim()) {
    const cleanTitle = track.title.trim();
    const cleanArtist = track.artist?.trim() ?? '';
    const cleanAlbum = track.album?.trim() ?? '';

    let shouldSearch = false;
    if (cleanArtist) {
      const getParams = new URLSearchParams({
        track_name: cleanTitle,
        artist_name: cleanArtist,
      });
      if (cleanAlbum) getParams.set('album_name', cleanAlbum);
      if (typeof track.duration === 'number' && Number.isFinite(track.duration) && track.duration > 0) {
        getParams.set('duration', String(Math.round(track.duration)));
      }
      try {
        const getRes = await fetchJsonWithTimeout(fetchFn, `${LRCLIB_BASE}/get?${getParams.toString()}`);
        if (getRes.ok && getRes.data && typeof getRes.data === 'object') {
          const picked = selectLrclibLyrics([getRes.data as LrclibRecord], track.duration);
          if (picked) {
            await saveCache(deps.cache, cacheKey, {
              found: true,
              lyrics: picked,
              source: 'lrclib',
              cachedAt: now(),
            });
            return {
              status: 'found',
              lyrics: picked,
              source: 'lrclib',
              fromCache: false,
            };
          }
          shouldSearch = true;
        } else if (getRes.status === 404) {
          shouldSearch = true;
        } else {
          hadNetworkError = true;
        }
      } catch {
        hadNetworkError = true;
      }
    } else {
      shouldSearch = true;
    }

    if (shouldSearch) {
      const normalizedTitle = normalizeTrackQuery(cleanTitle) || cleanTitle;
      const normalizedArtist = normalizeTrackQuery(cleanArtist) || cleanArtist;
      const searchParams = new URLSearchParams({ track_name: normalizedTitle });
      if (normalizedArtist) searchParams.set('artist_name', normalizedArtist);

      try {
        const searchRes = await fetchJsonWithTimeout(fetchFn, `${LRCLIB_BASE}/search?${searchParams.toString()}`);
        if (searchRes.ok && Array.isArray(searchRes.data)) {
          const picked = selectLrclibLyrics(searchRes.data as LrclibRecord[], track.duration);
          if (picked) {
            await saveCache(deps.cache, cacheKey, {
              found: true,
              lyrics: picked,
              source: 'lrclib',
              cachedAt: now(),
            });
            return {
              status: 'found',
              lyrics: picked,
              source: 'lrclib',
              fromCache: false,
            };
          }
        } else if (searchRes.status !== 404) {
          hadNetworkError = true;
        }
      } catch {
        hadNetworkError = true;
      }
    }
  }

  // 5. Never cache network errors!
  if (hadNetworkError) {
    return {
      status: 'error',
      error: 'Não foi possível buscar a letra. Confira a conexão e tente novamente.',
    };
  }

  await saveCache(deps.cache, cacheKey, {
    found: false,
    cachedAt: now(),
  });
  return { status: 'not_found', fromCache: false };
}

async function saveCache(cache: LyricsCacheAdapter | undefined, key: string, entry: CachedLyricsEntry): Promise<void> {
  if (!cache) return;
  try {
    await cache.set(key, entry);
  } catch {
    // Cache write errors are non-fatal.
  }
}
