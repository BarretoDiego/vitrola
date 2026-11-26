export type SmartShuffleContext = 'library' | 'discovery' | 'collection';

export type SmartShuffleTrackMeta = {
  id?: string;
  artistId?: string;
  artist?: string;
  starred?: boolean | string;
  userRating?: number;
  played?: string;
};

export type SmartShuffleOptions<T> = {
  /** 'library' and 'discovery' exclude rating === 1; 'collection' (album/playlist) moves rating === 1 to the end. */
  context?: SmartShuffleContext;
  /** Minimum tracks between the same artist (default 2). Relaxes automatically if artist variety is insufficient. */
  artistWindow?: number;
  /** Weight multiplier for starred tracks or userRating >= 4 (default 1.6). */
  favoriteWeight?: number;
  /** When true, performs unbiased Fisher-Yates shuffle ignoring artist spacing and ratings. */
  pureRandom?: boolean;
  /** Optional deterministic seed (number or string). */
  seed?: number | string;
  /** Optional custom PRNG returning [0, 1). Overrides seed when provided. */
  random?: () => number;
  /** Track metadata extractor for wrapper types like QueueEntry<T>. */
  getMeta?: (item: T) => SmartShuffleTrackMeta | null | undefined;
  /** Optional live starred resolver (overrides metadata.starred). */
  isStarred?: (item: T) => boolean;
  /** Optional live rating resolver (overrides metadata.userRating). */
  getRating?: (item: T) => number;
  /** Optional artist key already playing immediately before the shuffled list. */
  leadingArtistKey?: string | null;
};

/**
 * Mulberry32 deterministic PRNG seeded from number or string (FNV-1a 32-bit hash).
 */
export function createSeededRandom(seed: number | string): () => number {
  let state: number;
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    state = seed >>> 0;
  } else {
    const text = String(seed);
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    state = hash >>> 0;
  }
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nextRandom(random: () => number): number {
  const raw = random();
  if (!Number.isFinite(raw)) return 0;
  if (raw <= 0) return 0;
  if (raw >= 1) return 0.9999999999;
  return raw;
}

export function fisherYatesShuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(random) * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function normalizeArtistKey(meta: SmartShuffleTrackMeta | null | undefined): string | null {
  if (!meta) return null;
  const id = meta.artistId?.trim();
  if (id) return `id:${id.toLowerCase()}`;
  const name = meta.artist?.trim();
  if (name) return `name:${name.toLowerCase()}`;
  return null;
}

function defaultMeta<T>(item: T): SmartShuffleTrackMeta | undefined {
  if (!item || typeof item !== 'object') return undefined;
  return item as SmartShuffleTrackMeta;
}

function resolveStarred<T>(item: T, meta: SmartShuffleTrackMeta | null | undefined, options?: SmartShuffleOptions<T>): boolean {
  if (options?.isStarred) return Boolean(options.isStarred(item));
  const raw = meta?.starred;
  return typeof raw === 'string' ? raw.length > 0 : Boolean(raw);
}

function resolveRating<T>(item: T, meta: SmartShuffleTrackMeta | null | undefined, options?: SmartShuffleOptions<T>): number {
  const raw = options?.getRating ? options.getRating(item) : meta?.userRating;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(5, Math.round(raw)));
}

/**
 * Weighted anti-consecutive-artist shuffle:
 * - Pure random mode falls back to unbiased Fisher-Yates.
 * - Tracks with userRating === 1 ("Sugerir menos") are excluded in library/discovery contexts
 *   or deferred to the tail in collection (album/playlist) contexts.
 * - Starred tracks and tracks rated >= 4 receive a 1.6x sampling weight.
 * - Maintains a sliding anti-artist window of k=2 tracks (relaxing smoothly if artist diversity is low).
 */
export function smartShuffle<T>(items: readonly T[], options: SmartShuffleOptions<T> = {}): T[] {
  if (items.length <= 1) {
    if (items.length === 0) return [];
    const context = options.context ?? 'collection';
    if (!options.pureRandom && (context === 'library' || context === 'discovery')) {
      const meta = options.getMeta ? options.getMeta(items[0]) : defaultMeta(items[0]);
      if (resolveRating(items[0], meta, options) === 1) return [];
    }
    return [...items];
  }

  const random = options.random ?? (options.seed !== undefined ? createSeededRandom(options.seed) : Math.random);

  if (options.pureRandom) {
    return fisherYatesShuffle(items, random);
  }

  const context = options.context ?? 'collection';
  const artistWindow = Math.max(0, Math.trunc(options.artistWindow ?? 2));
  const favoriteWeight = typeof options.favoriteWeight === 'number' && options.favoriteWeight > 0
    ? options.favoriteWeight
    : 1.6;

  type Candidate = {
    item: T;
    artistKey: string | null;
    weight: number;
    disliked: boolean;
  };

  const primary: Candidate[] = [];
  const dislikedTail: Candidate[] = [];

  for (const item of items) {
    const meta = options.getMeta ? options.getMeta(item) : defaultMeta(item);
    const rating = resolveRating(item, meta, options);
    const starred = resolveStarred(item, meta, options);
    const artistKey = normalizeArtistKey(meta);
    const disliked = rating === 1;

    if (disliked) {
      if (context === 'collection') {
        dislikedTail.push({ item, artistKey, weight: 0.05, disliked: true });
      }
      // In 'library' / 'discovery', rating === 1 tracks are excluded entirely.
      continue;
    }

    const isFavorite = starred || rating >= 4;
    const weight = isFavorite ? favoriteWeight : 1.0;
    primary.push({ item, artistKey, weight, disliked: false });
  }

  const orderPool = (pool: Candidate[], initialHistory: Array<string | null>): T[] => {
    const remaining = [...pool];
    const result: T[] = [];
    const recentArtists: Array<string | null> = [...initialHistory];
    const artistCounts = new Map<string, number>();
    for (const candidate of remaining) {
      if (candidate.artistKey) {
        artistCounts.set(candidate.artistKey, (artistCounts.get(candidate.artistKey) ?? 0) + 1);
      }
    }

    while (remaining.length > 0) {
      let eligibleIndices: number[] = [];

      // Try full window k, then progressively relax (k-1 ... 1) if artist variety is constrained.
      for (let w = Math.min(artistWindow, recentArtists.length); w >= 1; w--) {
        const forbidden = new Set<string>();
        for (let i = recentArtists.length - w; i < recentArtists.length; i++) {
          const key = recentArtists[i];
          if (key) forbidden.add(key);
        }
        if (forbidden.size === 0) {
          eligibleIndices = remaining.map((_, idx) => idx);
          break;
        }
        eligibleIndices = [];
        for (let idx = 0; idx < remaining.length; idx++) {
          const artist = remaining[idx].artistKey;
          if (!artist || !forbidden.has(artist)) {
            eligibleIndices.push(idx);
          }
        }
        if (eligibleIndices.length > 0) break;
      }

      if (eligibleIndices.length === 0) {
        eligibleIndices = remaining.map((_, idx) => idx);
      }

      // Pigeonhole guard: if any eligible artist has too many remaining tracks to fit
      // in the leftover slots with `artistWindow` spacing, pick among those urgent artists now.
      if (artistWindow > 0 && remaining.length > 1) {
        const maxWithoutPickingNow = Math.ceil((remaining.length - 1) / (artistWindow + 1));
        const urgentIndices = eligibleIndices.filter((idx) => {
          const key = remaining[idx].artistKey;
          return key !== null && (artistCounts.get(key) ?? 0) > maxWithoutPickingNow;
        });
        if (urgentIndices.length > 0) {
          eligibleIndices = urgentIndices;
        }
      }

      let totalWeight = 0;
      for (const idx of eligibleIndices) {
        totalWeight += remaining[idx].weight;
      }

      let pickIndex = eligibleIndices[eligibleIndices.length - 1];
      if (totalWeight > 0) {
        let threshold = nextRandom(random) * totalWeight;
        for (const idx of eligibleIndices) {
          threshold -= remaining[idx].weight;
          if (threshold <= 0) {
            pickIndex = idx;
            break;
          }
        }
      } else {
        pickIndex = eligibleIndices[Math.floor(nextRandom(random) * eligibleIndices.length)];
      }

      const [picked] = remaining.splice(pickIndex, 1);
      if (picked.artistKey) {
        const nextCount = (artistCounts.get(picked.artistKey) ?? 1) - 1;
        if (nextCount <= 0) artistCounts.delete(picked.artistKey);
        else artistCounts.set(picked.artistKey, nextCount);
      }
      result.push(picked.item);
      recentArtists.push(picked.artistKey);
    }

    return result;
  };

  const leadingHistory = options.leadingArtistKey ? [options.leadingArtistKey] : [];
  const orderedPrimary = orderPool(primary, leadingHistory);

  if (dislikedTail.length === 0) return orderedPrimary;

  const tailHistory: Array<string | null> = [];
  for (let i = Math.max(0, orderedPrimary.length - artistWindow); i < orderedPrimary.length; i++) {
    const meta = options.getMeta ? options.getMeta(orderedPrimary[i]) : defaultMeta(orderedPrimary[i]);
    tailHistory.push(normalizeArtistKey(meta));
  }
  const orderedDisliked = orderPool(dislikedTail, tailHistory);
  return [...orderedPrimary, ...orderedDisliked];
}
