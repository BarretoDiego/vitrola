export type MediaSource = string | { uri: string; headers?: Record<string, string> };
export type RepeatMode = 'off' | 'all' | 'one';

export type MediaTrack = {
  /** Keep IDs unique across server profiles. Use mediaId for server API calls. */
  id: string;
  mediaId?: string;
  serverId?: string;
  title: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  artworkUri?: string;
  artworkHeaders?: Record<string, string>;
  duration?: number;
  kind?: 'song' | 'podcast' | 'radio' | 'preview';
  source?: MediaSource;
  adaptiveSource?: MediaSource;
  download?: MediaSource;
  fileExtension?: string;
  codec?: string;
  year?: number;
  trackNumber?: number;
  discNumber?: number;
  genre?: string;
  size?: number;
  sizeEstimated?: boolean;
  bitRate?: number;
  bitDepth?: number;
  samplingRate?: number;
  channelCount?: number;
  lyrics?: string | { synced: boolean; line: Array<{ start?: number; value: string }> };
};

export type MediaDownload = {
  status: 'queued' | 'downloading' | 'ready' | 'error';
  progress: number | null;
  bytesWritten: number;
  totalBytes: number | null;
  uri?: string;
  error?: string;
};

export type MediaController = {
  track: MediaTrack | null;
  queue: readonly MediaTrack[];
  queueIndex: number;
  isPlaying: boolean;
  isLoading: boolean;
  isLive: boolean;
  isOfflinePlayback: boolean;
  isAdaptivePlayback: boolean;
  position: number;
  duration: number;
  error: string | null;
  volume: number;
  shuffle: boolean;
  repeat: RepeatMode;
  downloads: Readonly<Record<string, MediaDownload>>;
  downloadsLoaded: boolean;
  downloadsError: string | null;
  offlineTracks: MediaTrack[];
  play(track: MediaTrack, queue?: readonly MediaTrack[]): Promise<void>;
  toggle(): Promise<void>;
  seek(seconds: number): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  clearQueue(): void;
  setVolume(volume: number): void;
  setShuffle(enabled: boolean): void;
  setRepeat(mode: RepeatMode): void;
  downloadTrack(track: MediaTrack): Promise<void>;
  cancelDownload(id: string): Promise<void>;
  removeDownload(id: string): Promise<void>;
};

export function mediaSource(source: MediaSource) {
  return typeof source === 'string' ? { uri: source } : source;
}
