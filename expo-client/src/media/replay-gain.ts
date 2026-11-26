export type ReplayGainMode = 'off' | 'track' | 'album' | 'auto';

export type ReplayGainTags = {
  trackGain?: number;
  albumGain?: number;
  trackPeak?: number;
  albumPeak?: number;
  baseGain?: number;
  fallbackGain?: number;
};

export type ReplayGainContext = {
  /** Whether playback is currently sequential within the same album (non-shuffled). */
  isSequentialAlbum?: boolean;
  /** Whether shuffle is active (auto mode always prefers track gain when shuffling). */
  shuffle?: boolean;
  /** Additional preamp offset in dB (default 0). */
  preampDb?: number;
  /** Maximum linear output gain (default 1.0 to match expo-audio playlist.volume ceiling). */
  maxLinearGain?: number;
};

export type ReplayGainResult = {
  applied: boolean;
  source: 'album' | 'track' | 'fallback' | 'none';
  /** Requested ReplayGain adjustment in dB from metadata (before clamping to ceiling). */
  gainDb: number | null;
  /** Effective applied gain in dB after anti-clipping and ceiling clamp. */
  effectiveGainDb: number | null;
  /** Linear gain multiplier (1.0 = unity, clamped to [0, maxLinearGain]). */
  linearGain: number;
  /** True when the peak limiter reduced the gain to prevent digital clipping. */
  peakLimited: boolean;
};

export const replayGainModeLabels: Record<ReplayGainMode, string> = {
  off: 'Desligado',
  track: 'Faixa',
  album: 'Álbum',
  auto: 'Automático',
};

export function isValidReplayGainMode(value: unknown): value is ReplayGainMode {
  return value === 'off' || value === 'track' || value === 'album' || value === 'auto';
}

function finiteNumber(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function validPeak(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function linearToDb(linear: number): number {
  if (linear <= 0) return -Infinity;
  return 20 * Math.log10(linear);
}

/**
 * Determines whether the current queue context represents sequential album playback
 * (not shuffled, and adjacent track belongs to the same album in disc/track order).
 */
export function isSequentialAlbumContext(
  tracks: ReadonlyArray<{ albumId?: string; album?: string; discNumber?: number; trackNumber?: number }>,
  currentIndex: number,
  shuffle: boolean,
): boolean {
  if (shuffle || currentIndex < 0 || currentIndex >= tracks.length) return false;
  const current = tracks[currentIndex];
  const currentAlbumKey = current.albumId?.trim() || current.album?.trim();
  if (!currentAlbumKey) return false;

  const sameAlbum = (other: { albumId?: string; album?: string } | undefined): boolean => {
    if (!other) return false;
    const otherKey = other.albumId?.trim() || other.album?.trim();
    return Boolean(otherKey && otherKey === currentAlbumKey);
  };

  const prev = tracks[currentIndex - 1];
  const next = tracks[currentIndex + 1];
  if (sameAlbum(prev)) {
    const prevDisc = prev.discNumber ?? 1;
    const currDisc = current.discNumber ?? 1;
    const prevTrack = prev.trackNumber ?? 0;
    const currTrack = current.trackNumber ?? 0;
    if (currDisc > prevDisc || (currDisc === prevDisc && currTrack >= prevTrack)) return true;
  }
  if (sameAlbum(next)) {
    const nextDisc = next.discNumber ?? 1;
    const currDisc = current.discNumber ?? 1;
    const nextTrack = next.trackNumber ?? 0;
    const currTrack = current.trackNumber ?? 0;
    if (nextDisc > currDisc || (nextDisc === currDisc && nextTrack >= currTrack)) return true;
  }
  return false;
}

/**
 * Calculates ReplayGain linear multiplier with peak anti-clipping limiter.
 */
export function calculateReplayGain(
  tags: ReplayGainTags | null | undefined,
  mode: ReplayGainMode,
  context: ReplayGainContext = {},
): ReplayGainResult {
  if (mode === 'off' || !tags) {
    return {
      applied: false,
      source: 'none',
      gainDb: null,
      effectiveGainDb: null,
      linearGain: 1,
      peakLimited: false,
    };
  }

  const preferAlbum =
    mode === 'album' ||
    (mode === 'auto' && Boolean(context.isSequentialAlbum) && !context.shuffle);

  const trackGain = finiteNumber(tags.trackGain);
  const albumGain = finiteNumber(tags.albumGain);
  const trackPeak = validPeak(tags.trackPeak);
  const albumPeak = validPeak(tags.albumPeak);
  const fallbackGain = finiteNumber(tags.fallbackGain) ?? finiteNumber(tags.baseGain);

  let selectedGainDb: number | null = null;
  let selectedPeak: number | null = null;
  let source: ReplayGainResult['source'] = 'none';

  if (preferAlbum) {
    if (albumGain !== null) {
      selectedGainDb = albumGain;
      selectedPeak = albumPeak ?? trackPeak;
      source = 'album';
    } else if (trackGain !== null) {
      selectedGainDb = trackGain;
      selectedPeak = trackPeak ?? albumPeak;
      source = 'track';
    } else if (fallbackGain !== null) {
      selectedGainDb = fallbackGain;
      selectedPeak = albumPeak ?? trackPeak;
      source = 'fallback';
    }
  } else {
    if (trackGain !== null) {
      selectedGainDb = trackGain;
      selectedPeak = trackPeak ?? albumPeak;
      source = 'track';
    } else if (albumGain !== null) {
      selectedGainDb = albumGain;
      selectedPeak = albumPeak ?? trackPeak;
      source = 'album';
    } else if (fallbackGain !== null) {
      selectedGainDb = fallbackGain;
      selectedPeak = trackPeak ?? albumPeak;
      source = 'fallback';
    }
  }

  if (selectedGainDb === null) {
    return {
      applied: false,
      source: 'none',
      gainDb: null,
      effectiveGainDb: null,
      linearGain: 1,
      peakLimited: false,
    };
  }

  const preampDb = typeof context.preampDb === 'number' && Number.isFinite(context.preampDb) ? context.preampDb : 0;
  const maxLinearGain =
    typeof context.maxLinearGain === 'number' && Number.isFinite(context.maxLinearGain) && context.maxLinearGain > 0
      ? context.maxLinearGain
      : 1.0;

  const targetDb = selectedGainDb + preampDb;
  const rawLinear = dbToLinear(targetDb);

  let limitedLinear = rawLinear;
  let peakLimited = false;
  if (selectedPeak !== null) {
    const peakCeiling = 1.0 / selectedPeak;
    if (limitedLinear > peakCeiling) {
      limitedLinear = peakCeiling;
      peakLimited = true;
    }
  }

  const clampedLinear = Math.max(0.05, Math.min(maxLinearGain, limitedLinear));
  const effectiveGainDb = Math.round(linearToDb(clampedLinear) * 100) / 100;

  return {
    applied: true,
    source,
    gainDb: selectedGainDb,
    effectiveGainDb,
    linearGain: clampedLinear,
    peakLimited,
  };
}
