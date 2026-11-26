import { createAudioPlaylist, setAudioModeAsync, type AudioPlaylist, type AudioPlaylistStatus } from 'expo-audio';
import type { OfflineDownloads } from './downloads';
import {
  clearPersistedPlayback,
  patchPersistedState,
  readPersistedState,
  type PersistedPlaybackState,
} from './persistence';
import {
  addToQueue as engineAddToQueue,
  appendAutoplay as engineAppendAutoplay,
  clearHistory as engineClearHistory,
  clearQueue as engineClearQueue,
  clearUpcoming as engineClearUpcoming,
  createQueueState,
  currentQueueEntry,
  handleTrackEnded as engineHandleTrackEnded,
  hydrateQueueState,
  jumpTo as engineJumpTo,
  MAX_HISTORY_ENTRIES,
  MAX_PERSISTED_QUEUE_ENTRIES,
  moveUpcoming as engineMoveUpcoming,
  next as engineNext,
  play as enginePlay,
  playNext as enginePlayNext,
  previous as enginePrevious,
  removeUpcoming as engineRemoveUpcoming,
  setRepeat as engineSetRepeat,
  setShuffle as engineSetShuffle,
  syncCurrentIndex,
  type PlaybackQueueState,
  type QueueEntry,
  type QueueShuffleOptions,
  type RepeatMode,
} from './queue-engine';
import {
  reconcileRemotePlayQueue,
  type RemotePlayQueueSnapshot,
  type RemoteResumeOffer,
} from './queue-sync';
import {
  calculateReplayGain,
  isSequentialAlbumContext,
  type ReplayGainMode,
} from './replay-gain';
import type { SmartShuffleContext } from './smart-shuffle';
import { SignalSpectrum } from './spectrum';
import {
  mediaSource,
  type MediaController,
  type MediaSource,
  type MediaTrack,
  type PlayOptions,
  type RadioSeed,
  type SleepTimerMode,
} from './types';

type PlaybackSnapshot = Pick<MediaController,
  'track' | 'queue' | 'queueEntries' | 'queueIndex' | 'history' | 'isPlaying' | 'isLoading' | 'isLive' |
  'isOfflinePlayback' | 'isAdaptivePlayback' | 'position' | 'duration' | 'error' | 'volume' | 'shuffle' |
  'repeat' | 'autoplayEnabled' | 'appliedReplayGainDb' | 'playbackRate' | 'sleepTimerMode' |
  'sleepTimerEndsAt' | 'remoteResumeOffer'>;

export type PlaybackHooks = {
  scrobble?: (track: MediaTrack, submission: boolean) => void;
  getPreferences?: () => { replayGainMode: ReplayGainMode; pureRandomShuffle: boolean };
  isStarred?: (track: MediaTrack) => boolean;
  getRating?: (track: MediaTrack) => number;
  fetchSimilarTracks?: (seedTrack: MediaTrack, excludeIds: ReadonlySet<string>) => Promise<MediaTrack[]>;
  buildRadioTracks?: (seed: RadioSeed) => Promise<MediaTrack[]>;
  fetchRemotePlayQueue?: () => Promise<RemotePlayQueueSnapshot<MediaTrack> | null>;
  pushRemotePlayQueue?: (tracks: readonly MediaTrack[], currentIndex: number, positionMs: number) => Promise<void>;
  deviceName?: string;
  /** Rebuilds server URLs (stream, cover, download) with the current session's credentials. */
  refreshTrack?: (track: MediaTrack) => MediaTrack;
};

type ResolvedQueueItem = {
  entryId: string;
  track: MediaTrack;
  source: MediaSource;
  offline: boolean;
  adaptive: boolean;
  fallback?: 'remote' | 'adaptive';
};

const playbackError = 'Não foi possível reproduzir. Confira a conexão com a biblioteca e tente novamente.';
const lookupError = 'Nenhum arquivo disponível para reproduzir esta faixa.';
const loadTimeoutMs = 18_000;
const persistDebounceMs = 4_000;
const remoteSyncDebounceMs = 3_000;
const sleepFadeDurationMs = 5_000;

const initialSnapshot: PlaybackSnapshot = {
  track: null,
  queue: [],
  queueEntries: [],
  queueIndex: -1,
  history: [],
  isPlaying: false,
  isLoading: false,
  isLive: false,
  isOfflinePlayback: false,
  isAdaptivePlayback: false,
  position: 0,
  duration: 0,
  error: null,
  volume: 1,
  shuffle: false,
  repeat: 'off',
  autoplayEnabled: false,
  appliedReplayGainDb: null,
  playbackRate: 1,
  sleepTimerMode: 'off',
  sleepTimerEndsAt: null,
  remoteResumeOffer: null,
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

function toAudioSource(item: ResolvedQueueItem) {
  return { ...mediaSource(item.source), name: item.track.title };
}

function resolveNativeLoopMode(repeat: RepeatMode, shuffle: boolean, count: number): 'none' | 'all' | 'single' {
  if (repeat === 'one') return 'single';
  if (repeat === 'all') {
    // When shuffle + repeat all on multi-track queue, let JS handle end-of-queue wrap so we reshuffle avoiding repeat.
    return shuffle && count > 1 ? 'none' : 'all';
  }
  return 'none';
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
  private queueState: PlaybackQueueState<MediaTrack> = createQueueState();
  private items: ResolvedQueueItem[] = [];
  private loadTimer: ReturnType<typeof setTimeout> | null = null;
  private loadTimerIndex = -1;
  private ended = false;
  private lastStatusAt = 0;
  private mutatingPlaylist = false;
  private fallbacks = new Map<string, ResolvedQueueItem['fallback']>();

  private profileId: string = 'local';
  private hydrationToken = 0;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPersistedPosition = -1;

  private remoteSyncTimer: ReturnType<typeof setTimeout> | null = null;
  private localChangedAt = 0;
  private dismissedRemoteChangedAt: number | null = null;

  private replayGainLinear = 1;
  private sleepFadeMultiplier = 1;
  private sleepTimerTick: ReturnType<typeof setInterval> | null = null;

  private autoplayBusy = false;
  private lastAutoplaySeedKey: string | null = null;

  private scrobbled: string | null = null;
  private nowPlaying: string | null = null;
  private hooks: PlaybackHooks;

  constructor(
    private readonly offline: OfflineDownloads,
    hooks: PlaybackHooks = {},
  ) {
    this.hooks = hooks;
  }

  updateHooks = (hooks: PlaybackHooks) => {
    this.hooks = hooks;
  };

  setProfile = (profileId: string | null | undefined) => {
    const nextProfile = profileId ?? 'local';
    if (this.profileId === nextProfile && (this.snapshot.track || this.hydrationToken > 0)) return;
    this.profileId = nextProfile;
    this.dismissedRemoteChangedAt = null;
    const token = ++this.hydrationToken;
    void this.restorePersisted(nextProfile, token);
  };

  private async restorePersisted(profileId: string, token: number) {
    try {
      await this.offline.initialize();
      const saved = await readPersistedState(profileId);
      if (token !== this.hydrationToken || this.profileId !== profileId) return;
      // Do not clobber active playback if the user already started playing something.
      if (this.playlist || this.starting || this.snapshot.track) return;
      if (!saved?.playback) return;
      this.hydrate(saved.playback);
    } catch {
      // Ignore hydration errors on launch.
    }
  }

  private hydrate(saved: PersistedPlaybackState) {
    const hydrated = hydrateQueueState({
      entries: saved.entries,
      originalOrder: saved.originalOrder,
      currentIndex: saved.currentIndex,
      shuffle: saved.shuffle,
      repeat: saved.repeat,
      history: saved.history,
    });
    this.queueState = hydrated;
    this.localChangedAt = saved.localChangedAt ?? 0;
    const active = currentQueueEntry(hydrated);
    const activeTrack = active?.track ?? null;
    const duration = activeTrack?.duration ?? 0;
    const position = activeTrack && activeTrack.kind !== 'radio'
      ? Math.max(0, duration > 0 ? Math.min(duration, saved.position) : saved.position)
      : 0;
    this.lastPersistedPosition = position;
    const playbackRate = typeof saved.playbackRate === 'number' && Number.isFinite(saved.playbackRate)
      ? Math.min(2, Math.max(0.5, saved.playbackRate))
      : 1;
    const rg = this.computeReplayGain(activeTrack, hydrated);
    this.replayGainLinear = rg.linearGain;
    this.publish({
      track: activeTrack,
      queue: hydrated.entries.map((entry) => entry.track),
      queueEntries: hydrated.entries,
      queueIndex: hydrated.currentIndex,
      history: hydrated.history,
      position,
      duration,
      isPlaying: false,
      isLoading: false,
      isLive: activeTrack?.kind === 'radio',
      isOfflinePlayback: activeTrack ? Boolean(this.offline.getOfflineTrack(activeTrack.id)) : false,
      isAdaptivePlayback: false,
      error: null,
      volume: saved.volume,
      shuffle: hydrated.shuffle,
      repeat: hydrated.repeat,
      autoplayEnabled: Boolean(saved.autoplayEnabled),
      playbackRate,
      appliedReplayGainDb: rg.applied ? rg.effectiveGainDb : null,
    });
  }

  private getShuffleOptions(context?: SmartShuffleContext): QueueShuffleOptions<MediaTrack> {
    const prefs = this.hooks.getPreferences?.();
    return {
      pureRandom: prefs?.pureRandomShuffle ?? false,
      context: context ?? 'collection',
      isStarred: this.hooks.isStarred,
      getRating: this.hooks.getRating,
    };
  }

  private computeReplayGain(
    track: MediaTrack | null | undefined,
    state: PlaybackQueueState<MediaTrack> = this.queueState,
  ) {
    const mode = this.hooks.getPreferences?.().replayGainMode ?? 'auto';
    if (!track || track.kind === 'radio') {
      return calculateReplayGain(null, 'off');
    }
    const sequential = isSequentialAlbumContext(
      state.entries.map((entry) => entry.track),
      state.currentIndex,
      state.shuffle,
    );
    return calculateReplayGain(track.replayGain, mode, {
      isSequentialAlbum: sequential,
      shuffle: state.shuffle,
    });
  }

  private applyEffectiveVolume() {
    if (!this.playlist) return;
    const effective = Math.min(1, Math.max(0, this.snapshot.volume * this.replayGainLinear * this.sleepFadeMultiplier));
    this.playlist.volume = effective;
  }

  refreshReplayGain = () => {
    const active = currentQueueEntry(this.queueState)?.track ?? this.snapshot.track;
    const rg = this.computeReplayGain(active);
    this.replayGainLinear = rg.linearGain;
    this.applyEffectiveVolume();
    this.publish({ appliedReplayGainDb: rg.applied ? rg.effectiveGainDb : null });
  };

  private markLocalQueueChanged() {
    this.localChangedAt = Date.now();
  }

  flushPersistence = (pushRemote = false) => {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    const { entries, originalOrder, currentIndex, shuffle, repeat, history } = this.queueState;
    if (entries.length === 0) {
      void patchPersistedState(this.profileId, {
        playback: {
          entries: [],
          originalOrder: [],
          currentIndex: -1,
          position: 0,
          shuffle,
          repeat,
          volume: this.snapshot.volume,
          autoplayEnabled: this.snapshot.autoplayEnabled,
          playbackRate: this.snapshot.playbackRate,
          history: history.slice(-MAX_HISTORY_ENTRIES),
          localChangedAt: this.localChangedAt || undefined,
        },
      });
      return;
    }
    const position = this.snapshot.isLive ? 0 : this.snapshot.position;
    this.lastPersistedPosition = position;
    const payload: PersistedPlaybackState = {
      entries: entries.slice(0, MAX_PERSISTED_QUEUE_ENTRIES),
      originalOrder: originalOrder.slice(0, MAX_PERSISTED_QUEUE_ENTRIES),
      currentIndex: Math.min(currentIndex, Math.min(entries.length, MAX_PERSISTED_QUEUE_ENTRIES) - 1),
      position,
      shuffle,
      repeat,
      volume: this.snapshot.volume,
      autoplayEnabled: this.snapshot.autoplayEnabled,
      playbackRate: this.snapshot.playbackRate,
      history: history.slice(-MAX_HISTORY_ENTRIES),
      localChangedAt: this.localChangedAt || undefined,
    };
    void patchPersistedState(this.profileId, { playback: payload });
    if (pushRemote) this.flushRemoteSync();
  };

  private schedulePersist(immediate = false) {
    if (immediate) {
      this.flushPersistence();
      return;
    }
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flushPersistence();
    }, persistDebounceMs);
  }

  private scheduleRemoteSync(immediate = false) {
    if (!this.hooks.pushRemotePlayQueue) return;
    if (this.queueState.entries.length === 0) return;
    if (immediate) {
      this.flushRemoteSync();
      return;
    }
    if (this.remoteSyncTimer) clearTimeout(this.remoteSyncTimer);
    this.remoteSyncTimer = setTimeout(() => {
      this.remoteSyncTimer = null;
      this.flushRemoteSync();
    }, remoteSyncDebounceMs);
  }

  flushRemoteSync = () => {
    if (this.remoteSyncTimer) {
      clearTimeout(this.remoteSyncTimer);
      this.remoteSyncTimer = null;
    }
    const push = this.hooks.pushRemotePlayQueue;
    if (!push || this.queueState.entries.length === 0) return;
    const tracks = this.queueState.entries.map((entry) => entry.track);
    const currentIndex = Math.max(0, this.queueState.currentIndex);
    const positionMs = this.snapshot.isLive ? 0 : Math.max(0, Math.round(this.snapshot.position * 1000));
    void push(tracks, currentIndex, positionMs);
  };

  checkRemotePlayQueue = async () => {
    const fetcher = this.hooks.fetchRemotePlayQueue;
    if (!fetcher) return;
    try {
      const remote = await fetcher();
      const offer = reconcileRemotePlayQueue(remote, {
        localChanged: this.localChangedAt,
        thisDeviceName: this.hooks.deviceName ?? 'Vitrola',
        dismissedChangedAt: this.dismissedRemoteChangedAt,
      });
      if (offer) {
        this.publish({ remoteResumeOffer: offer });
      }
    } catch {
      // Non-fatal remote sync check
    }
  };

  acceptRemoteResume = async () => {
    const offer = this.snapshot.remoteResumeOffer;
    if (!offer) return;
    this.publish({ remoteResumeOffer: null });
    const songs = [...offer.snapshot.songs];
    if (!songs.length) return;
    const startIndex = Math.max(0, Math.min(songs.length - 1, offer.snapshot.currentIndex));
    const nextState = enginePlay(this.queueState, songs, startIndex, {
      ...this.getShuffleOptions('collection'),
      shuffle: false,
    });
    this.queueState = nextState;
    this.localChangedAt = Math.max(Date.now(), offer.snapshot.changed);
    this.fallbacks.clear();
    await this.loadState(nextState, offer.positionSeconds, true);
  };

  dismissRemoteResume = () => {
    const offer = this.snapshot.remoteResumeOffer;
    if (offer) {
      this.dismissedRemoteChangedAt = offer.snapshot.changed;
    }
    this.publish({ remoteResumeOffer: null });
  };

  refresh = (force = false) => {
    if (this.playlist && !this.mutatingPlaylist && (force || Date.now() - this.lastStatusAt >= 750)) {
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
      this.signalSubscription = playlist.addListener('playlistSignal', ({ samples, sampleRate }) => {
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
    const provided = queue ? [...queue] : [track];
    const foundIndex = provided.findIndex((candidate) => candidate === track || candidate.id === track.id);
    const tracks = foundIndex < 0
      ? [track, ...provided]
      : provided.map((candidate, idx) => (idx === foundIndex ? track : candidate));
    const startIndex = foundIndex < 0 ? 0 : foundIndex;

    const nextState = enginePlay(this.queueState, tracks, startIndex, {
      ...this.getShuffleOptions(options?.context),
      shuffle: options?.shuffle,
    });
    this.queueState = nextState;
    this.lastAutoplaySeedKey = null;
    this.markLocalQueueChanged();
    this.fallbacks.clear();
    await this.loadState(nextState, 0, true);
    this.scheduleRemoteSync(false);
    void this.maybeFetchAutoplay();
  };

  setAutoplayEnabled = (enabled: boolean) => {
    if (this.snapshot.autoplayEnabled === enabled) return;
    this.publish({ autoplayEnabled: enabled });
    this.schedulePersist(true);
    if (enabled) {
      this.lastAutoplaySeedKey = null;
      void this.maybeFetchAutoplay();
    }
  };

  clearHistory = () => {
    const nextState = engineClearHistory(this.queueState);
    if (nextState === this.queueState) return;
    this.queueState = nextState;
    this.publish({ history: nextState.history });
    this.schedulePersist(true);
  };

  startRadio = async (seed: RadioSeed): Promise<boolean> => {
    const builder = this.hooks.buildRadioTracks;
    if (!builder) return false;
    try {
      const rawTracks = await builder(seed);
      const filtered = rawTracks.filter((track) => {
        if (track.kind === 'podcast' || track.kind === 'radio') return false;
        const rating = this.hooks.getRating ? this.hooks.getRating(track) : (track.userRating ?? 0);
        return rating !== 1;
      });
      if (!filtered.length) return false;
      this.publish({ autoplayEnabled: true });
      await this.play(filtered[0], filtered, { shuffle: false, context: 'discovery' });
      return true;
    } catch {
      return false;
    }
  };

  private async maybeFetchAutoplay() {
    if (!this.snapshot.autoplayEnabled || this.queueState.repeat !== 'off' || this.autoplayBusy) return;
    const fetcher = this.hooks.fetchSimilarTracks;
    if (!fetcher) return;
    const entries = this.queueState.entries;
    const currentIndex = this.queueState.currentIndex;
    if (currentIndex < 0 || entries.length === 0) return;

    const activeTrack = entries[currentIndex]?.track;
    if (!activeTrack || activeTrack.kind === 'podcast' || activeTrack.kind === 'radio') return;

    const remaining = entries.length - 1 - currentIndex;
    if (remaining > 2) return;

    // Seed from the last music track in queue (or active track)
    let seedTrack = activeTrack;
    for (let i = entries.length - 1; i >= currentIndex; i--) {
      const candidate = entries[i].track;
      if (candidate.kind !== 'podcast' && candidate.kind !== 'radio') {
        seedTrack = candidate;
        break;
      }
    }

    const seedKey = `${seedTrack.id}:${entries.length}`;
    if (this.lastAutoplaySeedKey === seedKey) return;
    this.lastAutoplaySeedKey = seedKey;

    const excludeIds = new Set<string>();
    for (const entry of entries) {
      excludeIds.add(entry.track.id);
      if (entry.track.mediaId) excludeIds.add(entry.track.mediaId);
    }
    for (const entry of this.queueState.history) {
      excludeIds.add(entry.track.id);
      if (entry.track.mediaId) excludeIds.add(entry.track.mediaId);
    }

    const gen = this.generation;
    this.autoplayBusy = true;
    try {
      const candidates = await fetcher(seedTrack, excludeIds);
      if (gen !== this.generation || !this.snapshot.autoplayEnabled || this.queueState.repeat !== 'off') return;
      const clean = candidates.filter((track) => {
        if (track.kind === 'podcast' || track.kind === 'radio') return false;
        if (excludeIds.has(track.id) || (track.mediaId && excludeIds.has(track.mediaId))) return false;
        const rating = this.hooks.getRating ? this.hooks.getRating(track) : (track.userRating ?? 0);
        return rating !== 1;
      });
      if (!clean.length) return;
      this.appendAutoplayTracks(clean);
    } catch {
      // Autoplay fetch failures are silent
    } finally {
      this.autoplayBusy = false;
    }
  }

  private appendAutoplayTracks(tracks: readonly MediaTrack[]) {
    if (!tracks.length || this.queueState.entries.length === 0) return;
    const nextState = engineAppendAutoplay(this.queueState, tracks);
    const playlist = this.playlist;
    const insertStart = this.queueState.entries.length;
    const addedEntries = nextState.entries.slice(insertStart);

    if (!playlist) {
      this.queueState = nextState;
      this.markLocalQueueChanged();
      this.publish({
        queue: nextState.entries.map((entry) => entry.track),
        queueEntries: nextState.entries,
        queueIndex: nextState.currentIndex,
      });
      this.schedulePersist(false);
      this.scheduleRemoteSync(false);
      return;
    }

    const resolvedAdded: Array<{ entry: QueueEntry<MediaTrack>; item: ResolvedQueueItem }> = [];
    for (const entry of addedEntries) {
      const resolved = this.resolveEntry(entry);
      if (resolved) resolvedAdded.push({ entry, item: resolved });
    }
    if (!resolvedAdded.length) return;

    const validIds = new Set(resolvedAdded.map((pair) => pair.entry.entryId));
    const filteredState: PlaybackQueueState<MediaTrack> = {
      ...nextState,
      entries: nextState.entries.filter((entry) => !addedEntries.includes(entry) || validIds.has(entry.entryId)),
      originalOrder: nextState.originalOrder.filter((entry) => !addedEntries.includes(entry) || validIds.has(entry.entryId)),
    };

    this.mutatingPlaylist = true;
    try {
      for (const { item } of resolvedAdded) {
        playlist.add(toAudioSource(item));
      }
      this.items.push(...resolvedAdded.map((pair) => pair.item));
      this.queueState = filteredState;
      this.markLocalQueueChanged();
      this.syncNativeLoop();
      this.publish({
        queue: filteredState.entries.map((entry) => entry.track),
        queueEntries: filteredState.entries,
        queueIndex: filteredState.currentIndex,
      });
      this.schedulePersist(false);
      this.scheduleRemoteSync(false);
    } catch {
      // Ignore append error
    } finally {
      this.mutatingPlaylist = false;
    }
  }

  setSleepTimer = (value: number | 'endOfTrack' | null) => {
    this.clearSleepTimerTick();
    this.sleepFadeMultiplier = 1;
    this.applyEffectiveVolume();

    if (value === null || value === 0) {
      this.publish({ sleepTimerMode: 'off', sleepTimerEndsAt: null });
      return;
    }

    if (value === 'endOfTrack') {
      this.publish({ sleepTimerMode: 'endOfTrack', sleepTimerEndsAt: null });
      return;
    }

    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      const endsAt = Date.now() + Math.round(value * 60_000);
      this.publish({ sleepTimerMode: 'minutes', sleepTimerEndsAt: endsAt });
      this.sleepTimerTick = setInterval(() => this.tickSleepTimer(), 250);
    }
  };

  private clearSleepTimerTick() {
    if (this.sleepTimerTick) {
      clearInterval(this.sleepTimerTick);
      this.sleepTimerTick = null;
    }
  }

  private tickSleepTimer() {
    if (this.snapshot.sleepTimerMode !== 'minutes' || !this.snapshot.sleepTimerEndsAt) {
      this.clearSleepTimerTick();
      return;
    }
    const remainingMs = this.snapshot.sleepTimerEndsAt - Date.now();
    if (remainingMs <= 0) {
      this.pauseForSleepTimer();
      return;
    }
    if (remainingMs <= sleepFadeDurationMs && this.snapshot.isPlaying) {
      this.sleepFadeMultiplier = Math.max(0.05, remainingMs / sleepFadeDurationMs);
      this.applyEffectiveVolume();
    } else if (this.sleepFadeMultiplier !== 1) {
      this.sleepFadeMultiplier = 1;
      this.applyEffectiveVolume();
    }
  }

  private pauseForSleepTimer() {
    this.clearSleepTimerTick();
    if (this.playlist && (this.playlist.playing || this.starting)) {
      this.starting = false;
      this.clearLoadTimer();
      try {
        this.playlist.pause();
      } catch {
        // ignore
      }
    }
    this.sleepFadeMultiplier = 1;
    this.applyEffectiveVolume();
    this.publish({
      isPlaying: false,
      isLoading: false,
      sleepTimerMode: 'off',
      sleepTimerEndsAt: null,
    });
    this.schedulePersist(true);
    this.scheduleRemoteSync(true);
  }

  setPlaybackRate = (rate: number) => {
    if (!Number.isFinite(rate)) return;
    const clamped = Math.round(Math.min(2, Math.max(0.5, rate)) * 100) / 100;
    if (this.playlist && !this.snapshot.isLive) {
      try {
        this.playlist.playbackRate = clamped;
      } catch {
        // ignore unsupported rate
      }
    }
    this.publish({ playbackRate: clamped });
    this.schedulePersist(true);
  };

  toggle = async () => {
    const { track, position, error } = this.snapshot;
    if (!track) return;
    if (!this.playlist && this.starting) {
      this.starting = false;
      ++this.generation;
      this.publish({ isLoading: false });
      return;
    }
    if (!this.playlist || error || this.ended) {
      this.fallbacks.delete(track.id);
      const stateToLoad = this.queueState.entries.length
        ? this.queueState
        : enginePlay(this.queueState, [track], 0, this.getShuffleOptions());
      this.queueState = stateToLoad;
      await this.loadState(stateToLoad, this.ended ? 0 : position, true);
      return;
    }
    try {
      if (this.playlist.playing || this.starting) {
        this.starting = false;
        this.clearLoadTimer();
        this.playlist.pause();
        this.markLocalQueueChanged();
        this.publish({ isPlaying: false, isLoading: false });
        this.schedulePersist(true);
        this.scheduleRemoteSync(true);
      } else {
        this.starting = true;
        this.sleepFadeMultiplier = 1;
        this.applyEffectiveVolume();
        this.playlist.play();
        this.watchLoading(this.playlist, this.playlist.currentIndex);
      }
    } catch {
      this.publish({ error: playbackError, isPlaying: false, isLoading: false });
    }
  };

  seek = async (seconds: number) => {
    const { isLive, duration } = this.snapshot;
    if (isLive || !Number.isFinite(seconds) || duration <= 0) return;
    const target = Math.min(duration, Math.max(0, seconds));
    const playlist = this.playlist;
    if (!playlist) {
      this.markLocalQueueChanged();
      this.publish({ position: target });
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
      return;
    }
    try {
      await playlist.seekTo(target);
      if (this.playlist === playlist) {
        this.markLocalQueueChanged();
        this.publish({ position: target });
        this.schedulePersist(true);
        this.scheduleRemoteSync(false);
      }
    } catch {
      if (this.playlist === playlist) this.publish({ error: playbackError });
    }
  };

  next = async () => {
    const result = engineNext(this.queueState, true, this.getShuffleOptions());
    await this.applyTransition(result, true);
    void this.maybeFetchAutoplay();
  };

  previous = async () => {
    if (this.snapshot.isLive) return;
    const result = enginePrevious(this.queueState, this.snapshot.position);
    await this.applyTransition(result, true);
  };

  private async applyTransition(
    result: ReturnType<typeof engineNext<MediaTrack>>,
    keepPlayingFallback: boolean,
  ) {
    if (result.action === 'none') return;
    if (result.action === 'stop') {
      this.starting = false;
      this.ended = true;
      this.publish({ isPlaying: false, isLoading: false });
      this.schedulePersist(true);
      this.scheduleRemoteSync(true);
      return;
    }

    if (result.action === 'restart') {
      this.ended = false;
      if (this.playlist) {
        await this.seek(0);
        if (keepPlayingFallback && (this.snapshot.isPlaying || this.starting)) {
          this.playlist.play();
        }
      } else {
        this.publish({ position: 0 });
      }
      this.schedulePersist(true);
      return;
    }

    // action === 'play'
    const nextState = result.state;
    const shouldContinue = this.playlist
      ? (this.playlist.playing || this.starting || this.ended)
      : false;
    this.queueState = nextState;
    this.markLocalQueueChanged();

    if (!this.playlist || result.reshuffled) {
      await this.loadState(nextState, 0, result.reshuffled ? (shouldContinue || keepPlayingFallback) : shouldContinue);
      this.scheduleRemoteSync(false);
      return;
    }

    try {
      this.ended = false;
      this.starting = shouldContinue;
      this.playlist.skipTo(nextState.currentIndex);
      this.refreshReplayGain();
      const nextTrack = currentQueueEntry(nextState)?.track;
      try {
        this.playlist.playbackRate = nextTrack?.kind === 'radio' ? 1 : this.snapshot.playbackRate;
      } catch {
        // ignore
      }
      if (shouldContinue) this.playlist.play();
      this.syncNativeLoop();
      this.publish({ history: nextState.history });
      this.handleStatus(this.playlist, this.playlist.currentStatus);
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
    } catch {
      this.publish({ error: playbackError, isLoading: false });
    }
  }

  clearQueue = () => {
    ++this.generation;
    this.clearSleepTimerTick();
    if (this.remoteSyncTimer) {
      clearTimeout(this.remoteSyncTimer);
      this.remoteSyncTimer = null;
    }
    this.releasePlaylist();
    this.queueState = engineClearQueue(this.queueState);
    this.items = [];
    this.fallbacks.clear();
    this.starting = false;
    this.ended = false;
    this.sleepFadeMultiplier = 1;
    this.replayGainLinear = 1;
    const { volume, shuffle, repeat, autoplayEnabled, playbackRate } = this.snapshot;
    this.publish({
      ...initialSnapshot,
      volume,
      shuffle,
      repeat,
      autoplayEnabled,
      playbackRate,
      history: this.queueState.history,
    });
    void clearPersistedPlayback(this.profileId);
  };

  clearUpcoming = () => {
    const nextState = engineClearUpcoming(this.queueState);
    if (nextState === this.queueState) return;
    const playlist = this.playlist;
    const current = this.queueState.currentIndex;

    if (playlist && current >= 0) {
      this.mutatingPlaylist = true;
      try {
        for (let i = this.items.length - 1; i > current; i--) {
          playlist.remove(i);
        }
        this.items = this.items.slice(0, current + 1);
      } catch {
        this.publish({ error: playbackError });
        return;
      } finally {
        this.mutatingPlaylist = false;
      }
    } else {
      this.items = this.items.slice(0, Math.max(0, current + 1));
    }

    this.queueState = nextState;
    this.lastAutoplaySeedKey = null;
    this.markLocalQueueChanged();
    this.syncNativeLoop();
    const activeItem = this.items[nextState.currentIndex];
    if (playlist && activeItem) this.showOnLockScreen(playlist, activeItem);
    this.publish({
      queue: nextState.entries.map((entry) => entry.track),
      queueEntries: nextState.entries,
      queueIndex: nextState.currentIndex,
    });
    this.schedulePersist(true);
    this.scheduleRemoteSync(false);
    void this.maybeFetchAutoplay();
  };

  playNext = (tracks: readonly MediaTrack[]) => this.enqueue(tracks, 'next');

  addToQueue = (tracks: readonly MediaTrack[]) => this.enqueue(tracks, 'end');

  private enqueue(tracks: readonly MediaTrack[], where: 'next' | 'end') {
    if (!tracks.length) return;
    if (!this.snapshot.track || this.queueState.entries.length === 0) {
      void this.play(tracks[0], tracks);
      return;
    }

    const nextState = where === 'next'
      ? enginePlayNext(this.queueState, tracks)
      : engineAddToQueue(this.queueState, tracks);

    const playlist = this.playlist;
    if (!playlist) {
      this.queueState = nextState;
      this.markLocalQueueChanged();
      this.publish({
        queue: nextState.entries.map((entry) => entry.track),
        queueEntries: nextState.entries,
        queueIndex: nextState.currentIndex,
      });
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
      return;
    }

    const current = this.queueState.currentIndex;
    const insertStart = where === 'next' ? current + 1 : this.queueState.entries.length;
    const addedEntries = where === 'next'
      ? nextState.entries.slice(insertStart, insertStart + tracks.length)
      : nextState.entries.slice(insertStart);

    const resolvedAdded: Array<{ entry: QueueEntry<MediaTrack>; item: ResolvedQueueItem }> = [];
    for (const entry of addedEntries) {
      const resolved = this.resolveEntry(entry);
      if (resolved) resolvedAdded.push({ entry, item: resolved });
    }
    if (!resolvedAdded.length) return;

    const validIds = new Set(resolvedAdded.map((pair) => pair.entry.entryId));
    const filteredState: PlaybackQueueState<MediaTrack> = {
      ...nextState,
      entries: nextState.entries.filter((entry) => !addedEntries.includes(entry) || validIds.has(entry.entryId)),
      originalOrder: nextState.originalOrder.filter((entry) => !addedEntries.includes(entry) || validIds.has(entry.entryId)),
    };

    const savedTime = playlist.currentTime;
    const wasPlaying = playlist.playing || this.starting;
    this.mutatingPlaylist = true;
    try {
      resolvedAdded.forEach(({ item }, offset) => {
        if (where === 'next') playlist.insert(toAudioSource(item), insertStart + offset);
        else playlist.add(toAudioSource(item));
      });
      this.items.splice(insertStart, 0, ...resolvedAdded.map((pair) => pair.item));
      this.queueState = filteredState;
      this.markLocalQueueChanged();
      this.syncNativeLoop();
      const activeItem = this.items[filteredState.currentIndex];
      if (activeItem) this.showOnLockScreen(playlist, activeItem);
      this.restorePositionIfNativeRebuilt(playlist, savedTime, wasPlaying);
      this.publish({
        queue: filteredState.entries.map((entry) => entry.track),
        queueEntries: filteredState.entries,
        queueIndex: filteredState.currentIndex,
      });
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
    } catch {
      this.publish({ error: playbackError });
    } finally {
      this.mutatingPlaylist = false;
    }
  }

  /** Jumps to another entry of the current queue without rebuilding it. */
  jumpTo = (index: number) => {
    const nextState = engineJumpTo(this.queueState, index);
    if (nextState === this.queueState) return;
    this.queueState = nextState;
    this.markLocalQueueChanged();

    const playlist = this.playlist;
    if (!playlist) {
      void this.loadState(nextState, 0, true);
      this.scheduleRemoteSync(false);
      void this.maybeFetchAutoplay();
      return;
    }

    try {
      this.ended = false;
      this.starting = true;
      playlist.skipTo(index);
      this.refreshReplayGain();
      const activeTrack = currentQueueEntry(nextState)?.track;
      try {
        playlist.playbackRate = activeTrack?.kind === 'radio' ? 1 : this.snapshot.playbackRate;
      } catch {
        // ignore
      }
      playlist.play();
      this.publish({ history: nextState.history });
      this.handleStatus(playlist, playlist.currentStatus);
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
      void this.maybeFetchAutoplay();
    } catch {
      this.starting = false;
      this.publish({ error: playbackError, isLoading: false });
    }
  };

  moveUpcoming = (from: number, to: number) => {
    const nextState = engineMoveUpcoming(this.queueState, from, to);
    if (nextState === this.queueState) return;
    const playlist = this.playlist;

    if (!playlist) {
      this.queueState = nextState;
      this.markLocalQueueChanged();
      this.publish({
        queue: nextState.entries.map((entry) => entry.track),
        queueEntries: nextState.entries,
        queueIndex: nextState.currentIndex,
      });
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
      return;
    }

    const savedTime = playlist.currentTime;
    const wasPlaying = playlist.playing || this.starting;
    this.mutatingPlaylist = true;
    try {
      const [item] = this.items.splice(from, 1);
      playlist.remove(from);
      playlist.insert(toAudioSource(item), to);
      this.items.splice(to, 0, item);
      this.queueState = nextState;
      this.markLocalQueueChanged();
      this.restorePositionIfNativeRebuilt(playlist, savedTime, wasPlaying);
      this.publish({
        queue: nextState.entries.map((entry) => entry.track),
        queueEntries: nextState.entries,
        queueIndex: nextState.currentIndex,
      });
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
    } catch {
      this.publish({ error: playbackError });
    } finally {
      this.mutatingPlaylist = false;
    }
  };

  removeUpcoming = (index: number) => {
    const nextState = engineRemoveUpcoming(this.queueState, index);
    if (nextState === this.queueState) return;
    const playlist = this.playlist;

    if (!playlist) {
      this.queueState = nextState;
      this.markLocalQueueChanged();
      this.publish({
        queue: nextState.entries.map((entry) => entry.track),
        queueEntries: nextState.entries,
        queueIndex: nextState.currentIndex,
      });
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
      void this.maybeFetchAutoplay();
      return;
    }

    this.mutatingPlaylist = true;
    try {
      this.items.splice(index, 1);
      playlist.remove(index);
      this.queueState = nextState;
      this.markLocalQueueChanged();
      this.syncNativeLoop();
      const activeItem = this.items[nextState.currentIndex];
      if (activeItem) this.showOnLockScreen(playlist, activeItem);
      this.publish({
        queue: nextState.entries.map((entry) => entry.track),
        queueEntries: nextState.entries,
        queueIndex: nextState.currentIndex,
      });
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
      void this.maybeFetchAutoplay();
    } catch {
      this.publish({ error: playbackError });
    } finally {
      this.mutatingPlaylist = false;
    }
  };

  setVolume = (volume: number) => {
    if (!Number.isFinite(volume)) return;
    const value = Math.min(1, Math.max(0, volume));
    this.publish({ volume: value });
    this.applyEffectiveVolume();
    this.schedulePersist(false);
  };

  /**
   * Mutates the existing AudioPlaylist in-place without calling load(),
   * preserving continuous audio playback with zero cut/rebuffer.
   */
  setShuffle = (shuffle: boolean) => {
    const nextState = engineSetShuffle(this.queueState, shuffle, this.getShuffleOptions());
    if (nextState === this.queueState) return;

    const playlist = this.playlist;
    const oldIndex = this.queueState.currentIndex;
    const oldLength = this.items.length;

    if (!playlist || oldIndex < 0 || oldLength === 0) {
      this.queueState = nextState;
      this.markLocalQueueChanged();
      this.refreshReplayGain();
      this.publish({
        shuffle: nextState.shuffle,
        queue: nextState.entries.map((entry) => entry.track),
        queueEntries: nextState.entries,
        queueIndex: nextState.currentIndex,
      });
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
      return;
    }

    const existingByEntryId = new Map(this.items.map((item) => [item.entryId, item]));
    const newItems: ResolvedQueueItem[] = [];
    const keptEntries: QueueEntry<MediaTrack>[] = [];

    for (const entry of nextState.entries) {
      const resolved = existingByEntryId.get(entry.entryId) ?? this.resolveEntry(entry);
      if (resolved) {
        newItems.push(resolved);
        keptEntries.push(entry);
      }
    }

    const activeEntry = currentQueueEntry(nextState);
    const newIndex = activeEntry
      ? keptEntries.findIndex((entry) => entry.entryId === activeEntry.entryId)
      : 0;
    if (newIndex < 0) return;

    const finalState: PlaybackQueueState<MediaTrack> = {
      ...nextState,
      entries: keptEntries,
      currentIndex: newIndex,
    };

    const savedTime = playlist.currentTime;
    const wasPlaying = playlist.playing || this.starting;

    this.mutatingPlaylist = true;
    try {
      // 1. Remove everything after the currently playing item (seamless on iOS & Android).
      for (let i = oldLength - 1; i > oldIndex; i--) {
        playlist.remove(i);
      }
      // 2. Remove everything before the currently playing item.
      for (let i = oldIndex - 1; i >= 0; i--) {
        playlist.remove(i);
      }
      // 3. Insert items belonging before the current entry in the new order.
      for (let i = 0; i < newIndex; i++) {
        playlist.insert(toAudioSource(newItems[i]), i);
      }
      // 4. Append items belonging after the current entry (uses add() which is seamless on iOS & Android).
      for (let i = newIndex + 1; i < newItems.length; i++) {
        playlist.add(toAudioSource(newItems[i]));
      }

      this.items = newItems;
      this.queueState = finalState;
      this.markLocalQueueChanged();
      this.syncNativeLoop();
      this.refreshReplayGain();
      this.showOnLockScreen(playlist, newItems[newIndex]);
      this.restorePositionIfNativeRebuilt(playlist, savedTime, wasPlaying);

      this.publish({
        shuffle: finalState.shuffle,
        queue: finalState.entries.map((entry) => entry.track),
        queueEntries: finalState.entries,
        queueIndex: newIndex,
      });
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
    } catch {
      this.publish({ error: playbackError });
    } finally {
      this.mutatingPlaylist = false;
    }
  };

  setRepeat = (repeat: RepeatMode) => {
    const nextState = engineSetRepeat(this.queueState, repeat);
    if (nextState === this.queueState) return;
    this.queueState = nextState;
    this.syncNativeLoop();
    this.publish({ repeat });
    this.schedulePersist(true);
    if (repeat === 'off') void this.maybeFetchAutoplay();
  };

  private syncNativeLoop() {
    if (!this.playlist) return;
    this.playlist.loop = resolveNativeLoopMode(
      this.queueState.repeat,
      this.queueState.shuffle,
      this.items.length,
    );
  }

  private restorePositionIfNativeRebuilt(playlist: AudioPlaylist, savedTime: number, wasPlaying: boolean) {
    if (this.snapshot.isLive || !Number.isFinite(savedTime) || savedTime <= 0.5) return;
    const current = playlist.currentTime;
    if (Math.abs(current - savedTime) > 0.75) {
      void playlist.seekTo(savedTime).then(() => {
        if (this.playlist === playlist && wasPlaying && !playlist.playing) {
          playlist.play();
        }
      }).catch(() => {});
    }
  }

  private resolveEntry(entry: QueueEntry<MediaTrack>): ResolvedQueueItem | null {
    const { entryId } = entry;
    // Persisted queues keep URLs signed with the credentials of the session that built them;
    // after re-pairing those are stale, so always resolve against the current session.
    const track = this.hooks.refreshTrack?.(entry.track) ?? entry.track;
    const offline = this.offline.getOfflineTrack(track.id);
    const fallback = this.fallbacks.get(track.id);
    const localSource = fallback ? null : offline?.source;
    const source = localSource ?? (fallback === 'adaptive' ? track.adaptiveSource : track.source ?? track.adaptiveSource);
    if (!source || (fallback === 'remote' && isLocal(source))) return null;
    const localArtwork = localSource ? offline?.artworkUri : undefined;
    return {
      entryId,
      track: {
        ...track,
        artworkUri: localArtwork ?? track.artworkUri,
        artworkHeaders: localArtwork ? undefined : track.artworkHeaders,
        lyrics: track.lyrics ?? offline?.lyrics,
        lyricsSource: track.lyrics ? track.lyricsSource : offline?.lyrics ? (offline.lyricsSource ?? 'offline') : track.lyricsSource,
      },
      source,
      offline: isLocal(source),
      adaptive: !localSource && !!track.adaptiveSource && source === track.adaptiveSource,
      fallback,
    };
  }

  private async loadState(state: PlaybackQueueState<MediaTrack>, position: number, play: boolean) {
    const generation = ++this.generation;
    this.releasePlaylist();
    this.starting = play;
    this.ended = false;
    const activeEntry = currentQueueEntry(state);
    if (!activeEntry) {
      this.starting = false;
      this.publish({ isLoading: false, error: lookupError });
      return;
    }

    const initialRg = this.computeReplayGain(activeEntry.track, state);
    this.replayGainLinear = initialRg.linearGain;

    this.publish({
      track: activeEntry.track,
      queue: state.entries.map((entry) => entry.track),
      queueEntries: state.entries,
      queueIndex: state.currentIndex,
      history: state.history,
      shuffle: state.shuffle,
      repeat: state.repeat,
      position,
      duration: activeEntry.track.duration ?? 0,
      isPlaying: false,
      isLoading: true,
      error: null,
      isOfflinePlayback: false,
      isAdaptivePlayback: false,
      isLive: activeEntry.track.kind === 'radio',
      appliedReplayGainDb: initialRg.applied ? initialRg.effectiveGainDb : null,
    });

    try {
      await this.offline.initialize();
      if (generation !== this.generation) return;

      const resolvedItems: ResolvedQueueItem[] = [];
      const keptEntries: QueueEntry<MediaTrack>[] = [];
      for (const entry of state.entries) {
        const resolved = this.resolveEntry(entry);
        if (resolved) {
          resolvedItems.push(resolved);
          keptEntries.push({ ...entry, track: resolved.track });
        }
      }

      const currentIndex = keptEntries.findIndex((entry) => entry.entryId === activeEntry.entryId);
      if (currentIndex < 0) {
        this.starting = false;
        this.publish({ isLoading: false, error: lookupError });
        return;
      }

      this.items = resolvedItems;
      const keptIdSet = new Set(keptEntries.map((entry) => entry.entryId));
      this.queueState = {
        ...state,
        entries: keptEntries,
        originalOrder: state.originalOrder.filter((entry) => keptIdSet.has(entry.entryId)),
        currentIndex,
      };

      this.audioMode ??= setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' });
      await this.audioMode.catch((error: unknown) => { this.audioMode = null; throw error; });
      if (generation !== this.generation) return;

      const playlist = createAudioPlaylist({
        sources: this.items.map(toAudioSource),
        loop: resolveNativeLoopMode(this.queueState.repeat, this.queueState.shuffle, this.items.length),
        updateInterval: 300,
      });
      this.playlist = playlist;
      this.subscription = playlist.addListener('playlistStatusUpdate', (status) => this.handleStatus(playlist, status));

      const rg = this.computeReplayGain(this.items[currentIndex].track, this.queueState);
      this.replayGainLinear = rg.linearGain;
      this.applyEffectiveVolume();
      if (this.items[currentIndex].track.kind !== 'radio' && this.snapshot.playbackRate !== 1) {
        try {
          playlist.playbackRate = this.snapshot.playbackRate;
        } catch {
          // ignore
        }
      }

      if (currentIndex !== 0) playlist.skipTo(currentIndex);
      this.showOnLockScreen(playlist, this.items[currentIndex]);
      this.publish({
        track: this.items[currentIndex].track,
        queue: this.queueState.entries.map((entry) => entry.track),
        queueEntries: this.queueState.entries,
        queueIndex: currentIndex,
        history: this.queueState.history,
        isOfflinePlayback: this.items[currentIndex].offline,
        isAdaptivePlayback: this.items[currentIndex].adaptive,
        appliedReplayGainDb: rg.applied ? rg.effectiveGainDb : null,
      });
      if (play) this.watchLoading(playlist, currentIndex);
      if (position > 0 && activeEntry.track.kind !== 'radio') await playlist.seekTo(position);
      if (generation !== this.generation) return;
      if (this.starting) playlist.play();
      this.handleStatus(playlist, playlist.currentStatus);
      this.schedulePersist(true);
    } catch {
      if (generation !== this.generation) return;
      this.releasePlaylist();
      this.starting = false;
      this.publish({ error: playbackError, isPlaying: false, isLoading: false });
    }
  }

  private showOnLockScreen(playlist: AudioPlaylist, item: ResolvedQueueItem) {
    const { track } = item;
    const isLiveStream = track.kind === 'radio';
    const multipleTracks = this.items.length > 1;
    playlist.setActiveForLockScreen(true, {
      title: track.title,
      artist: track.artist,
      albumTitle: track.album,
      artworkUrl: track.artworkHeaders ? undefined : track.artworkUri,
    }, {
      isLiveStream,
      showNextTrack: multipleTracks,
      showPreviousTrack: multipleTracks,
      showSeekBackward: !multipleTracks && !isLiveStream,
      showSeekForward: !multipleTracks && !isLiveStream,
    });
  }

  private handleStatus(playlist: AudioPlaylist, status: AudioPlaylistStatus & { error?: unknown }) {
    if (this.playlist !== playlist || this.mutatingPlaylist) return;
    this.lastStatusAt = Date.now();
    const item = this.items[status.currentIndex];
    if (!item) return;
    if (status.error) {
      this.recover(item);
      return;
    }

    const trackChanged = status.currentIndex !== this.snapshot.queueIndex;
    if (trackChanged) {
      const wasEndOfTrackSleep = this.snapshot.sleepTimerMode === 'endOfTrack';
      this.queueState = syncCurrentIndex(this.queueState, status.currentIndex);
      this.markLocalQueueChanged();
      this.spectrum.reset();
      this.showOnLockScreen(playlist, item);
      this.refreshReplayGain();
      try {
        playlist.playbackRate = item.track.kind === 'radio' ? 1 : this.snapshot.playbackRate;
      } catch {
        // ignore
      }
      this.ended = false;
      if (wasEndOfTrackSleep) {
        this.pauseForSleepTimer();
        this.publish({
          track: item.track,
          queueIndex: status.currentIndex,
          history: this.queueState.history,
          position: 0,
          duration: item.track.duration ?? 0,
          isLive: item.track.kind === 'radio',
          isOfflinePlayback: item.offline,
          isAdaptivePlayback: item.adaptive,
        });
        return;
      }
      this.starting ||= this.snapshot.isPlaying;
      this.schedulePersist(true);
      this.scheduleRemoteSync(false);
      void this.maybeFetchAutoplay();
    }
    if (status.playing) this.starting = false;

    const duration = Number.isFinite(status.duration) && status.duration > 0
      ? status.duration
      : (trackChanged ? item.track.duration ?? 0 : this.snapshot.duration);
    const position = Number.isFinite(status.currentTime) ? status.currentTime : 0;
    const reachedEnd = duration > 0 && position >= duration && !status.isBuffering;

    // Fade out during last 5s when sleepTimerMode === 'endOfTrack'
    if (this.snapshot.sleepTimerMode === 'endOfTrack' && status.playing && duration > 5) {
      const remainingSec = duration - position;
      if (remainingSec > 0 && remainingSec <= 5) {
        this.sleepFadeMultiplier = Math.max(0.05, remainingSec / 5);
        this.applyEffectiveVolume();
      } else if (this.sleepFadeMultiplier !== 1) {
        this.sleepFadeMultiplier = 1;
        this.applyEffectiveVolume();
      }
    }

    if (!status.playing && (status.didJustFinish || reachedEnd) && !this.ended) {
      if (this.snapshot.sleepTimerMode === 'endOfTrack') {
        this.pauseForSleepTimer();
        return;
      }
      const endResult = engineHandleTrackEnded(this.queueState, this.getShuffleOptions());
      if (endResult.action === 'play' && endResult.reshuffled) {
        this.queueState = endResult.state;
        this.markLocalQueueChanged();
        void this.loadState(endResult.state, 0, true);
        return;
      }
      if (endResult.action === 'restart') {
        void this.seek(0).then(() => {
          if (this.playlist === playlist) playlist.play();
        });
        return;
      }
      this.starting = false;
      this.ended = true;
      this.schedulePersist(true);
      this.scheduleRemoteSync(true);
    }

    this.reportListening(item.track, status.playing, position, duration);

    const bufferingPlayback = status.isBuffering && (this.snapshot.isPlaying || this.snapshot.isLoading);
    const isLoading = !this.ended && (this.starting || bufferingPlayback);
    this.publish({
      track: item.track,
      queueIndex: status.currentIndex,
      history: this.queueState.history,
      isPlaying: status.playing,
      isLoading,
      position: this.ended ? duration : position,
      duration,
      isLive: item.track.kind === 'radio',
      isOfflinePlayback: item.offline,
      isAdaptivePlayback: item.adaptive,
      error: null,
    });
    if (status.playing && Math.abs(position - this.lastPersistedPosition) >= 4) {
      this.schedulePersist(false);
    }
    if (isLoading) this.watchLoading(playlist, status.currentIndex);
    else this.clearLoadTimer();
  }

  /** "Now playing" on start and a play count after half the track (max. 4 min), as most Subsonic clients do. */
  private reportListening(track: MediaTrack, playing: boolean, position: number, duration: number) {
    const scrobble = this.hooks.scrobble;
    if (!scrobble || track.kind !== 'song' || !track.mediaId) return;
    const key = `${track.id}#${this.generation}`;
    if (playing && this.nowPlaying !== key) {
      this.nowPlaying = key;
      this.scrobbled = null;
      scrobble(track, false);
    }
    if (this.nowPlaying === key && this.scrobbled !== key && duration > 0 && position >= Math.min(duration / 2, 240)) {
      this.scrobbled = key;
      scrobble(track, true);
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

  private recover(item: ResolvedQueueItem) {
    const position = this.snapshot.position;
    const source = item.track.source;
    const canStreamOriginal = item.offline && !item.fallback && source && !isLocal(source);
    const canStreamAlternate = !item.adaptive && item.track.adaptiveSource;
    if (canStreamOriginal || canStreamAlternate) {
      this.fallbacks.set(item.track.id, canStreamOriginal ? 'remote' : 'adaptive');
      void this.loadState(this.queueState, position, true);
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
      // destroy() alone does not stop the native player until it is garbage-collected; pause
      // first so starting another queue never plays on top of this one.
      try { playlist.pause(); } catch { /* already torn down */ }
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
