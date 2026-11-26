import type { Contributor, ReplayGain } from '../../opensubsonic';
import type { LyricsSource, StructuredLyricsTrack } from './lyrics-resolver';
import type { QueueEntry, RepeatMode } from './queue-engine';
import type { RemoteResumeOffer } from './queue-sync';
import type { SmartShuffleContext } from './smart-shuffle';

export type { RepeatMode, QueueEntry, RemoteResumeOffer };
export type MediaSource = string | { uri: string; headers?: Record<string, string> };
export type SleepTimerMode = 'off' | 'endOfTrack' | 'minutes';
export const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

export type RadioSeed =
  | { kind: 'track'; track: MediaTrack }
  | { kind: 'artist'; artistId: string; artistName: string };

export type MediaTrack = {
  /** Keep IDs unique across server profiles. Use mediaId for server API calls. */
  id: string;
  mediaId?: string;
  serverId?: string;
  title: string;
  artist?: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  albumArtist?: string;
  artworkUri?: string;
  /** Server cover id: lets lists request small covers instead of the full-size artwork. */
  coverArt?: string;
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
  starred?: string;
  userRating?: number;
  playCount?: number;
  created?: string;
  played?: string;
  replayGain?: ReplayGain;
  bpm?: number;
  contributors?: Contributor[];
  displayComposer?: string;
  moods?: string[];
  lyrics?: string | StructuredLyricsTrack;
  lyricsSource?: LyricsSource;
};

export type MediaDownload = {
  status: 'queued' | 'downloading' | 'ready' | 'error';
  progress: number | null;
  bytesWritten: number;
  totalBytes: number | null;
  uri?: string;
  error?: string;
};

export type PlayOptions = { shuffle?: boolean; context?: SmartShuffleContext };

export type MediaController = {
  track: MediaTrack | null;
  queue: readonly MediaTrack[];
  queueEntries: readonly QueueEntry<MediaTrack>[];
  queueIndex: number;
  history: readonly QueueEntry<MediaTrack>[];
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
  autoplayEnabled: boolean;
  appliedReplayGainDb: number | null;
  playbackRate: number;
  sleepTimerMode: SleepTimerMode;
  sleepTimerEndsAt: number | null;
  remoteResumeOffer: RemoteResumeOffer<MediaTrack> | null;
  downloads: Readonly<Record<string, MediaDownload>>;
  downloadsLoaded: boolean;
  downloadsError: string | null;
  offlineTracks: MediaTrack[];
  /** Downloads queued, running or failed (not yet available offline). */
  pendingTracks: MediaTrack[];
  play(track: MediaTrack, queue?: readonly MediaTrack[], options?: PlayOptions): Promise<void>;
  /** Inserts right after the current track. Starts playback when nothing is playing. */
  playNext(tracks: readonly MediaTrack[]): void;
  /** Appends to the end of the queue. Starts playback when nothing is playing. */
  addToQueue(tracks: readonly MediaTrack[]): void;
  /** Jumps to an entry of the current queue. */
  jumpTo(index: number): void;
  /** Reorders an upcoming (not yet played) queue entry. */
  moveUpcoming(from: number, to: number): void;
  /** Removes an upcoming (not yet played) queue entry. */
  removeUpcoming(index: number): void;
  /** Clears only upcoming entries (index > currentIndex), keeping current playback running. */
  clearUpcoming(): void;
  clearHistory(): void;
  setAutoplayEnabled(enabled: boolean): void;
  startRadio(seed: RadioSeed): Promise<boolean>;
  acceptRemoteResume(): Promise<void>;
  dismissRemoteResume(): void;
  setSleepTimer(value: number | 'endOfTrack' | null): void;
  setPlaybackRate(rate: number): void;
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
