import { createAudioPlaylist, setAudioModeAsync, type AudioPlaylist, type AudioPlaylistStatus } from 'expo-audio';
import type { OfflineDownloads } from './downloads';
import { SignalSpectrum } from './spectrum';
import { mediaSource, type MediaController, type MediaSource, type MediaTrack, type PlayOptions, type RepeatMode } from './types';

type PlaybackSnapshot = Pick<MediaController,
  'track' | 'queue' | 'queueIndex' | 'isPlaying' | 'isLoading' | 'isLive' | 'isOfflinePlayback' | 'isAdaptivePlayback' |
  'position' | 'duration' | 'error' | 'volume' | 'shuffle' | 'repeat'>;

type QueueItem = {
  track: MediaTrack;
  source: MediaSource;
  offline: boolean;
  adaptive: boolean;
  fallback?: 'remote' | 'adaptive';
};

const loopModes = { off: 'none', all: 'all', one: 'single' } as const;
const playbackError = 'Não foi possível reproduzir. Confira a conexão com a biblioteca e tente novamente.';
const lookupError = 'Nenhum arquivo disponível para reproduzir esta faixa.';
const loadTimeoutMs = 18_000;
const initialSnapshot: PlaybackSnapshot = {
  track: null, queue: [], queueIndex: -1, isPlaying: false, isLoading: false, isLive: false,
  isOfflinePlayback: false, isAdaptivePlayback: false, position: 0, duration: 0, error: null, volume: 1, shuffle: false, repeat: 'off',
};

type SignalFrame = { samples: number[]; sampleRate: number };
type SignalListener = (bands: Float64Array) => void;
// This method/event are supplied by the local Expo Audio patch on mobile.
type SignalPlaylist = AudioPlaylist & {
  setSignalSamplingEnabled?: (enabled: boolean) => void;
  addListener(event: 'playlistSignal', listener: (frame: SignalFrame) => void): { remove(): void };
};

function isLocal(source: MediaSource) {
  return /^(file|content):/i.test(mediaSource(source).uri);
}

function shuffleUpcoming<T>(items: T[]) {
  for (let index = items.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [items[index], items[other]] = [items[other], items[index]];
  }
  return items;
}

export class AudioPlayback {
  private snapshot = initialSnapshot;
  private listeners = new Set<() => void>();
  private playlist: AudioPlaylist | null = null;
  private subscription: { remove(): void } | null = null;
  private signalSubscription: { remove(): void } | null = null;
  private signalListeners = new Set<SignalListener>();
  private spectrum = new SignalSpectrum();
  private waveformForeground = true;
  private audioMode: Promise<void> | null = null;
  private starting = false;
  private generation = 0;
  private originalQueue: readonly MediaTrack[] = [];
  private items: QueueItem[] = [];
  private loadTimer: ReturnType<typeof setTimeout> | null = null;
  private loadTimerIndex = -1;
  private ended = false;
  private lastStatusAt = 0;
  private fallbacks = new Map<string, QueueItem['fallback']>();

  private scrobbled: string | null = null;
  private nowPlaying: string | null = null;

  constructor(private readonly offline: OfflineDownloads, private readonly scrobble?: (track: MediaTrack, submission: boolean) => void) {}

  refresh = (force = false) => {
    if (this.playlist && (force || Date.now() - this.lastStatusAt >= 750)) {
      this.handleStatus(this.playlist, this.playlist.currentStatus);
    }
  };

  getSnapshot = () => this.snapshot;
  getTrack = () => this.snapshot.track;
  getError = () => this.snapshot.error;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  subscribeSignal = (listener: SignalListener) => {
    this.signalListeners.add(listener);
    this.updateSignal();
    return () => {
      this.signalListeners.delete(listener);
      this.updateSignal();
    };
  };

  setWaveformForeground(active: boolean) {
    this.waveformForeground = active;
    this.updateSignal();
  }

  private updateSignal() {
    const playlist = this.playlist as SignalPlaylist | null;
    const active = this.waveformForeground && this.snapshot.isPlaying && !this.snapshot.isLoading && this.signalListeners.size > 0;
    if (!active || !playlist?.setSignalSamplingEnabled) {
      this.stopSignal(playlist);
    } else if (!this.signalSubscription) {
      this.signalSubscription = playlist.addListener('playlistSignal', ({samples, sampleRate}) => {
        if (this.playlist !== playlist || !this.signalSubscription) return;
        const spectrum = this.spectrum.analyze(samples, sampleRate);
        if (spectrum) for (const listener of this.signalListeners) listener(spectrum);
      });
      playlist.setSignalSamplingEnabled(true);
    }
  }

  private stopSignal(playlist: SignalPlaylist | null) {
    if (!this.signalSubscription) return;
    this.signalSubscription.remove();
    this.signalSubscription = null;
    this.spectrum.reset();
    playlist?.setSignalSamplingEnabled?.(false);
  }

  play = async (track: MediaTrack, queue?: readonly MediaTrack[], options?: PlayOptions) => {
    if (options?.shuffle !== undefined && options.shuffle !== this.snapshot.shuffle) this.publish({ shuffle: options.shuffle });
    const provided = queue ? [...queue] : [track];
    const index = provided.findIndex((candidate) => candidate === track || candidate.id === track.id);
    this.originalQueue = index < 0 ? [track, ...provided] : provided.map((candidate, idx) => idx === index ? track : candidate);
    this.fallbacks.clear();
    await this.load(track, this.orderedQueue(track), 0, true);
  };

  toggle = async () => {
    const { track, position, queue, error } = this.snapshot;
    if (!track) return;
    if (!this.playlist && this.starting) {
      this.starting = false;
      ++this.generation;
      this.publish({ isLoading: false });
      return;
    }
    if (!this.playlist || error || this.ended) {
      this.fallbacks.delete(track.id);
      await this.load(track, queue.length ? queue : this.orderedQueue(track), this.ended ? 0 : position, true);
      return;
    }
    try {
      if (this.playlist.playing || this.starting) {
        this.starting = false;
        this.clearLoadTimer();
        this.playlist.pause();
        this.publish({ isPlaying: false, isLoading: false });
      } else {
        this.starting = true;
        this.playlist.play();
        this.watchLoading(this.playlist, this.playlist.currentIndex);
      }
    } catch {
      this.publish({ error: playbackError, isPlaying: false, isLoading: false });
    }
  };

  seek = async (seconds: number) => {
    const playlist = this.playlist;
    const { isLive, duration } = this.snapshot;
    if (!playlist || isLive || !Number.isFinite(seconds) || duration <= 0) return;
    const target = Math.min(duration, Math.max(0, seconds));
    try {
      await playlist.seekTo(target);
      if (this.playlist === playlist) this.publish({ position: target });
    } catch {
      if (this.playlist === playlist) this.publish({ error: playbackError });
    }
  };

  next = async () => {
    this.skip(1);
  };

  previous = async () => {
    if (this.snapshot.position > 3 && !this.snapshot.isLive) await this.seek(0);
    else this.skip(-1);
  };

  private skip(direction: 1 | -1) {
    const playlist = this.playlist;
    if (!playlist) return;
    const current = playlist.currentIndex;
    const target = current + direction;
    if ((target < 0 || target >= this.items.length) && this.snapshot.repeat !== 'all') return;
    const next = (target + this.items.length) % this.items.length;
    if (next === current) return;
    try {
      const shouldContinue = playlist.playing || this.starting || this.ended;
      this.ended = false;
      this.starting = shouldContinue;
      playlist.skipTo(next);
      if (shouldContinue) playlist.play();
      this.handleStatus(playlist, playlist.currentStatus);
    } catch {
      this.publish({ error: playbackError, isLoading: false });
    }
  }

  clearQueue = () => {
    ++this.generation;
    this.releasePlaylist();
    this.originalQueue = [];
    this.items = [];
    this.fallbacks.clear();
    this.starting = false;
    this.ended = false;
    const { volume, shuffle, repeat } = this.snapshot;
    this.publish({ ...initialSnapshot, volume, shuffle, repeat });
  };

  playNext = (tracks: readonly MediaTrack[]) => this.enqueue(tracks, 'next');

  addToQueue = (tracks: readonly MediaTrack[]) => this.enqueue(tracks, 'end');

  private enqueue(tracks: readonly MediaTrack[], where: 'next' | 'end') {
    const playlist = this.playlist;
    if (!tracks.length) return;
    if (!playlist || !this.snapshot.track) {
      void this.play(tracks[0], tracks);
      return;
    }
    const added = tracks.flatMap((track) => this.resolve(track) ?? []);
    if (!added.length) return;
    try {
      const current = playlist.currentIndex;
      const at = where === 'next' ? current + 1 : this.items.length;
      added.forEach((item, offset) => {
        const source = { ...mediaSource(item.source), name: item.track.title };
        if (where === 'next') playlist.insert(source, at + offset);
        else playlist.add(source);
      });
      this.items.splice(at, 0, ...added);
      const currentId = this.items[current]?.track.id;
      const originalAt = where === 'next' ? this.originalQueue.findIndex((item) => item.id === currentId) + 1 : this.originalQueue.length;
      const copy = [...this.originalQueue];
      copy.splice(originalAt < 0 ? copy.length : originalAt, 0, ...added.map((item) => item.track));
      this.originalQueue = copy;
      this.publish({ queue: this.items.map((item) => item.track), queueIndex: current });
    } catch {
      this.publish({ error: playbackError });
    }
  }

  /** Jumps to another entry of the current queue without rebuilding it. */
  jumpTo = (index: number) => {
    const playlist = this.playlist;
    if (!playlist || index < 0 || index >= this.items.length || index === playlist.currentIndex) return;
    try {
      this.ended = false;
      this.starting = true;
      playlist.skipTo(index);
      playlist.play();
      this.handleStatus(playlist, playlist.currentStatus);
    } catch {
      this.starting = false;
      this.publish({ error: playbackError, isLoading: false });
    }
  };

  moveUpcoming = (from: number, to: number) => {
    const playlist = this.playlist;
    const current = playlist?.currentIndex ?? -1;
    if (!playlist || from === to || from <= current || to <= current || from >= this.items.length || to >= this.items.length) return;
    try {
      const [item] = this.items.splice(from, 1);
      playlist.remove(from);
      playlist.insert({ ...mediaSource(item.source), name: item.track.title }, to);
      this.items.splice(to, 0, item);
      this.syncOriginalOrder();
      this.publish({ queue: this.items.map((entry) => entry.track), queueIndex: current });
    } catch {
      this.publish({ error: playbackError });
    }
  };

  removeUpcoming = (index: number) => {
    const playlist = this.playlist;
    const current = playlist?.currentIndex ?? -1;
    if (!playlist || index <= current || index >= this.items.length) return;
    try {
      this.items.splice(index, 1);
      playlist.remove(index);
      this.syncOriginalOrder();
      this.publish({ queue: this.items.map((entry) => entry.track), queueIndex: current });
    } catch {
      this.publish({ error: playbackError });
    }
  };

  /** Keeps the un-shuffled queue aligned with manual edits so toggling shuffle later keeps them. */
  private syncOriginalOrder() {
    if (this.snapshot.shuffle) return;
    this.originalQueue = this.items.map((item) => item.track);
  }

  setVolume = (volume: number) => {
    if (!Number.isFinite(volume)) return;
    const value = Math.min(1, Math.max(0, volume));
    if (this.playlist) this.playlist.volume = value;
    this.publish({ volume: value });
  };

  setShuffle = (shuffle: boolean) => {
    if (shuffle === this.snapshot.shuffle) return;
    const { track, position, isPlaying } = this.snapshot;
    this.publish({ shuffle });
    if (track) void this.load(track, this.orderedQueue(track), position, isPlaying || this.starting);
  };

  setRepeat = (repeat: RepeatMode) => {
    if (this.playlist) this.playlist.loop = loopModes[repeat];
    this.publish({ repeat });
  };

  private orderedQueue(track: MediaTrack): readonly MediaTrack[] {
    if (!this.snapshot.shuffle) return this.originalQueue.length ? this.originalQueue : [track];
    const index = this.originalQueue.findIndex((item) => item.id === track.id);
    const rest = this.originalQueue.filter((_, offset) => offset !== index);
    return [track, ...shuffleUpcoming(rest)];
  }

  private resolve(track: MediaTrack): QueueItem | null {
    const offline = this.offline.getOfflineTrack(track.id);
    const fallback = this.fallbacks.get(track.id);
    const localSource = fallback ? null : offline?.source;
    const source = localSource ?? (fallback === 'adaptive' ? track.adaptiveSource : track.source ?? track.adaptiveSource);
    if (!source || (fallback === 'remote' && isLocal(source))) return null;
    const localArtwork = localSource ? offline?.artworkUri : undefined;
    return {
      track: { ...track, artworkUri: localArtwork ?? track.artworkUri,
        artworkHeaders: localArtwork ? undefined : track.artworkHeaders, lyrics: track.lyrics ?? offline?.lyrics },
      source,
      offline: isLocal(source),
      adaptive: !localSource && !!track.adaptiveSource && source === track.adaptiveSource,
      fallback,
    };
  }

  private async load(track: MediaTrack, queue: readonly MediaTrack[], position: number, play: boolean) {
    const generation = ++this.generation;
    this.releasePlaylist();
    this.starting = play;
    this.ended = false;
    this.publish({ track, queue, queueIndex: queue.findIndex((item) => item.id === track.id), position,
      duration: track.duration ?? 0, isPlaying: false, isLoading: true, error: null,
      isOfflinePlayback: false, isAdaptivePlayback: false, isLive: track.kind === 'radio' });

    try {
      await this.offline.initialize();
      if (generation !== this.generation) return;
      this.items = queue.flatMap((item) => this.resolve(item) ?? []);
      const currentIndex = this.items.findIndex((item) => item.track.id === track.id);
      if (currentIndex < 0) {
        this.starting = false;
        this.publish({ isLoading: false, error: lookupError });
        return;
      }
      this.audioMode ??= setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' });
      await this.audioMode.catch((error: unknown) => { this.audioMode = null; throw error; });
      if (generation !== this.generation) return;

      const playlist = createAudioPlaylist({
        sources: this.items.map((item) => ({ ...mediaSource(item.source), name: item.track.title })),
        loop: loopModes[this.snapshot.repeat], updateInterval: 300,
      });
      this.playlist = playlist;
      this.subscription = playlist.addListener('playlistStatusUpdate', (status) => this.handleStatus(playlist, status));
      playlist.volume = this.snapshot.volume;
      if (currentIndex !== 0) playlist.skipTo(currentIndex);
      this.showOnLockScreen(playlist, this.items[currentIndex]);
      this.publish({ track: this.items[currentIndex].track, queue: this.items.map((item) => item.track), queueIndex: currentIndex,
        isOfflinePlayback: this.items[currentIndex].offline, isAdaptivePlayback: this.items[currentIndex].adaptive });
      if (play) this.watchLoading(playlist, currentIndex);
      if (position > 0 && track.kind !== 'radio') await playlist.seekTo(position);
      if (generation !== this.generation) return;
      if (this.starting) playlist.play();
      this.handleStatus(playlist, playlist.currentStatus);
    } catch {
      if (generation !== this.generation) return;
      this.releasePlaylist();
      this.starting = false;
      this.publish({ error: playbackError, isPlaying: false, isLoading: false });
    }
  }

  private showOnLockScreen(playlist: AudioPlaylist, item: QueueItem) {
    const { track } = item;
    const isLiveStream = track.kind === 'radio';
    const multipleTracks = this.items.length > 1;
    playlist.setActiveForLockScreen(true, {
      title: track.title, artist: track.artist, albumTitle: track.album,
      artworkUrl: track.artworkHeaders ? undefined : track.artworkUri,
    }, {
      isLiveStream,
      showNextTrack: multipleTracks, showPreviousTrack: multipleTracks,
      showSeekBackward: !multipleTracks && !isLiveStream, showSeekForward: !multipleTracks && !isLiveStream,
    });
  }

  private handleStatus(playlist: AudioPlaylist, status: AudioPlaylistStatus & { error?: unknown }) {
    if (this.playlist !== playlist) return;
    this.lastStatusAt = Date.now();
    const item = this.items[status.currentIndex];
    if (!item) return;
    if (status.error) {
      this.recover(item);
      return;
    }
    const trackChanged = status.currentIndex !== this.snapshot.queueIndex;
    if (trackChanged) {
      this.spectrum.reset();
      this.showOnLockScreen(playlist, item);
      this.starting ||= this.snapshot.isPlaying;
      this.ended = false;
    }
    if (status.playing) this.starting = false;
    const duration = Number.isFinite(status.duration) && status.duration > 0
      ? status.duration : (trackChanged ? item.track.duration ?? 0 : this.snapshot.duration);
    const position = Number.isFinite(status.currentTime) ? status.currentTime : 0;
    const reachedEnd = duration > 0 && position >= duration && !status.isBuffering;
    if (!status.playing && (status.didJustFinish || reachedEnd)) {
      this.starting = false;
      this.ended = true;
    }

    this.reportListening(item.track, status.playing, position, duration);

    const bufferingPlayback = status.isBuffering && (this.snapshot.isPlaying || this.snapshot.isLoading);
    const isLoading = !this.ended && (this.starting || bufferingPlayback);
    this.publish({ track: item.track, queueIndex: status.currentIndex, isPlaying: status.playing,
      isLoading, position: this.ended ? duration : position, duration, isLive: item.track.kind === 'radio',
      isOfflinePlayback: item.offline, isAdaptivePlayback: item.adaptive, error: null });
    if (isLoading) this.watchLoading(playlist, status.currentIndex);
    else this.clearLoadTimer();
  }

  /** "Now playing" on start and a play count after half the track (max. 4 min), as most Subsonic clients do. */
  private reportListening(track: MediaTrack, playing: boolean, position: number, duration: number) {
    if (!this.scrobble || track.kind !== 'song' || !track.mediaId) return;
    const key = `${track.id}#${this.generation}`;
    if (playing && this.nowPlaying !== key) {
      this.nowPlaying = key;
      this.scrobbled = null;
      this.scrobble(track, false);
    }
    if (this.nowPlaying === key && this.scrobbled !== key && duration > 0 && position >= Math.min(duration / 2, 240)) {
      this.scrobbled = key;
      this.scrobble(track, true);
    }
    if (this.nowPlaying === key && position < 2 && this.scrobbled === key) {
      this.nowPlaying = null;
    }
  }

  private watchLoading(playlist: AudioPlaylist, index: number) {
    if (this.loadTimer && this.loadTimerIndex === index) return;
    this.clearLoadTimer();
    this.loadTimerIndex = index;
    this.loadTimer = setTimeout(() => {
      if (this.playlist !== playlist || !this.items[index]) return;
      const status = playlist.currentStatus;
      if (status.currentIndex !== index || status.playing) this.handleStatus(playlist, status);
      else this.recover(this.items[index]);
    }, loadTimeoutMs);
  }

  private recover(item: QueueItem) {
    const position = this.snapshot.position;
    const source = item.track.source;
    const canStreamOriginal = item.offline && !item.fallback && source && !isLocal(source);
    const canStreamAlternate = !item.adaptive && item.track.adaptiveSource;
    if (canStreamOriginal || canStreamAlternate) {
      this.fallbacks.set(item.track.id, canStreamOriginal ? 'remote' : 'adaptive');
      void this.load(item.track, this.snapshot.queue, position, true);
      return;
    }
    this.releasePlaylist();
    this.starting = false;
    this.publish({ isPlaying: false, isLoading: false, error: playbackError });
  }

  private clearLoadTimer() {
    if (this.loadTimer) clearTimeout(this.loadTimer);
    this.loadTimer = null;
    this.loadTimerIndex = -1;
  }

  private releasePlaylist() {
    this.clearLoadTimer();
    this.subscription?.remove();
    this.subscription = null;
    const playlist = this.playlist;
    this.stopSignal(playlist as SignalPlaylist | null);
    this.playlist = null;
    if (playlist) {
      playlist.clearLockScreenControls();
      playlist.destroy();
    }
  }

  private publish(changes: Partial<PlaybackSnapshot>) {
    const entries = Object.entries(changes) as [keyof PlaybackSnapshot, unknown][];
    if (entries.every(([key, value]) => this.snapshot[key] === value)) return;
    this.snapshot = { ...this.snapshot, ...changes };
    this.updateSignal();
    for (const listener of this.listeners) listener();
  }
}
