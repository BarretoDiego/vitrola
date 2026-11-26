export type RemotePlayQueueSong = {
  id: string;
  title: string;
  artist?: string;
  album?: string;
  duration?: number;
  coverArt?: string;
};

export type RemotePlayQueueSnapshot<T extends RemotePlayQueueSong = RemotePlayQueueSong> = {
  songs: readonly T[];
  currentIndex: number;
  positionMs: number;
  /** Epoch milliseconds parsed from OpenSubsonic `changed` ISO string or numeric timestamp. */
  changed: number;
  changedBy: string;
};

export type RawPlayQueuePayload<T extends RemotePlayQueueSong = RemotePlayQueueSong> = {
  entry?: readonly T[];
  currentIndex?: number;
  /** Legacy getPlayQueue returns `current` as a song ID string instead of numeric index. */
  current?: string | number;
  position?: number;
  changed?: string | number;
  changedBy?: string;
  username?: string;
};

export type LocalQueueSyncState = {
  /** Last timestamp (ms) when local queue was modified or synchronized. */
  localChanged: number;
  /** Current client/device identifier sent in OpenSubsonic `c` param or device label. */
  thisDeviceName: string;
  /** Optional `changed` timestamp of an offer the user already dismissed. */
  dismissedChangedAt?: number | null;
};

export type RemoteResumeOffer<T extends RemotePlayQueueSong = RemotePlayQueueSong> = {
  snapshot: RemotePlayQueueSnapshot<T>;
  deviceLabel: string;
  currentSong: T;
  positionSeconds: number;
};

export function parseQueueTimestamp(value: string | number | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.trunc(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber > 0) return Math.trunc(asNumber);
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/**
 * Normalizes both `playQueueByIndex` (OpenSubsonic extension) and legacy `playQueue`
 * payloads into a unified `RemotePlayQueueSnapshot`.
 */
export function parseRemotePlayQueue<T extends RemotePlayQueueSong>(
  payload: RawPlayQueuePayload<T> | null | undefined,
): RemotePlayQueueSnapshot<T> | null {
  if (!payload || !Array.isArray(payload.entry) || payload.entry.length === 0) {
    return null;
  }

  const songs = payload.entry.filter((song) => song && typeof song.id === 'string' && song.id.length > 0);
  if (songs.length === 0) return null;

  let currentIndex = 0;
  if (typeof payload.currentIndex === 'number' && Number.isInteger(payload.currentIndex)) {
    currentIndex = Math.max(0, Math.min(songs.length - 1, payload.currentIndex));
  } else if (typeof payload.current === 'number' && Number.isInteger(payload.current)) {
    currentIndex = Math.max(0, Math.min(songs.length - 1, payload.current));
  } else if (typeof payload.current === 'string' && payload.current.trim()) {
    const idx = songs.findIndex((song) => song.id === payload.current);
    currentIndex = idx >= 0 ? idx : 0;
  }

  const positionMs =
    typeof payload.position === 'number' && Number.isFinite(payload.position) && payload.position > 0
      ? Math.round(payload.position)
      : 0;

  const changed = parseQueueTimestamp(payload.changed);
  const changedBy = (payload.changedBy ?? '').trim();

  return {
    songs,
    currentIndex,
    positionMs,
    changed,
    changedBy,
  };
}

function normalizeDeviceName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Reconciles remote queue state with local state.
 * Only offers "Retomar de [Aparelho]?" when:
 * - remote has songs and a valid timestamp `changed > localChanged`
 * - `changedBy !== thisDeviceName` (normalized)
 * - this exact remote timestamp has not already been dismissed by the user.
 */
export function reconcileRemotePlayQueue<T extends RemotePlayQueueSong>(
  remote: RemotePlayQueueSnapshot<T> | null | undefined,
  local: LocalQueueSyncState,
): RemoteResumeOffer<T> | null {
  if (!remote || remote.songs.length === 0) return null;
  if (remote.changed <= 0 || remote.changed <= local.localChanged) return null;
  if (local.dismissedChangedAt && remote.changed <= local.dismissedChangedAt) return null;

  const remoteDevice = normalizeDeviceName(remote.changedBy);
  const thisDevice = normalizeDeviceName(local.thisDeviceName);
  if (remoteDevice && thisDevice && remoteDevice === thisDevice) return null;

  const safeIndex = Math.max(0, Math.min(remote.songs.length - 1, remote.currentIndex));
  const currentSong = remote.songs[safeIndex];
  if (!currentSong) return null;

  return {
    snapshot: { ...remote, currentIndex: safeIndex },
    deviceLabel: remote.changedBy.trim() || 'outro aparelho',
    currentSong,
    positionSeconds: Math.max(0, Math.floor(remote.positionMs / 1000)),
  };
}

export function formatResumeBanner(offer: RemoteResumeOffer): { title: string; subtitle: string } {
  const totalSec = Math.max(0, Math.floor(offer.positionSeconds));
  const minutes = Math.floor(totalSec / 60);
  const seconds = String(totalSec % 60).padStart(2, '0');
  const timeLabel = `${minutes}:${seconds}`;
  const artistPart = offer.currentSong.artist ? ` · ${offer.currentSong.artist}` : '';
  return {
    title: `Retomar de ${offer.deviceLabel}?`,
    subtitle: `${offer.currentSong.title}${artistPart} (${timeLabel})`,
  };
}
