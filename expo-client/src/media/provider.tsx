import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { OfflineDownloads } from './downloads';
import { AudioPlayback, type PlaybackHooks } from './playback';
import type { RemotePlayQueueSnapshot } from './queue-sync';
import type { ReplayGainMode } from './replay-gain';
import type { MediaController, MediaTrack, RadioSeed } from './types';

const MediaContext = createContext<{ playback: AudioPlayback; offline: OfflineDownloads } | null>(null);

export type MediaProviderProps = {
  children: ReactNode;
  profileId?: string | null;
  online?: boolean;
  deviceName?: string;
  replayGainMode?: ReplayGainMode;
  pureRandomShuffle?: boolean;
  loadLyrics?: (trackId: string, track?: MediaTrack) => Promise<MediaTrack['lyrics']>;
  scrobble?: (track: MediaTrack, submission: boolean) => void;
  isStarred?: (track: MediaTrack) => boolean;
  getRating?: (track: MediaTrack) => number;
  fetchSimilarTracks?: (seedTrack: MediaTrack, excludeIds: ReadonlySet<string>) => Promise<MediaTrack[]>;
  buildRadioTracks?: (seed: RadioSeed) => Promise<MediaTrack[]>;
  fetchRemotePlayQueue?: () => Promise<RemotePlayQueueSnapshot<MediaTrack> | null>;
  pushRemotePlayQueue?: (tracks: readonly MediaTrack[], currentIndex: number, positionMs: number) => Promise<void>;
  registerAutoDownloader?: (fn: ((track: MediaTrack) => void) | null) => void;
  refreshTrack?: (track: MediaTrack) => MediaTrack;
};

export function MediaProvider({
  children,
  profileId,
  online = false,
  deviceName,
  replayGainMode = 'auto',
  pureRandomShuffle = false,
  loadLyrics,
  scrobble,
  isStarred,
  getRating,
  fetchSimilarTracks,
  buildRadioTracks,
  fetchRemotePlayQueue,
  pushRemotePlayQueue,
  registerAutoDownloader,
  refreshTrack,
}: MediaProviderProps) {
  const lyricsLoader = useRef(loadLyrics);
  const prefsRef = useRef({ replayGainMode, pureRandomShuffle });
  prefsRef.current = { replayGainMode, pureRandomShuffle };

  const hooksRef = useRef<PlaybackHooks>({});
  hooksRef.current = {
    scrobble,
    getPreferences: () => prefsRef.current,
    isStarred,
    getRating,
    fetchSimilarTracks,
    buildRadioTracks,
    fetchRemotePlayQueue,
    refreshTrack,
    pushRemotePlayQueue,
    deviceName,
  };

  useEffect(() => {
    lyricsLoader.current = loadLyrics;
  }, [loadLyrics]);

  const stores = useMemo(() => {
    const offline = new OfflineDownloads(async (trackId, track) => lyricsLoader.current?.(trackId, track));
    const playback = new AudioPlayback(offline, {
      scrobble: (track, submission) => hooksRef.current.scrobble?.(track, submission),
      getPreferences: () => prefsRef.current,
      isStarred: (track) => hooksRef.current.isStarred?.(track) ?? Boolean(track.starred),
      getRating: (track) => hooksRef.current.getRating?.(track) ?? (track.userRating ?? 0),
      fetchSimilarTracks: (seed, exclude) => hooksRef.current.fetchSimilarTracks?.(seed, exclude) ?? Promise.resolve([]),
      buildRadioTracks: (seed) => hooksRef.current.buildRadioTracks?.(seed) ?? Promise.resolve([]),
      fetchRemotePlayQueue: () => hooksRef.current.fetchRemotePlayQueue?.() ?? Promise.resolve(null),
      pushRemotePlayQueue: (tracks, currentIndex, positionMs) =>
        hooksRef.current.pushRemotePlayQueue?.(tracks, currentIndex, positionMs) ?? Promise.resolve(),
      refreshTrack: (track) => hooksRef.current.refreshTrack?.(track) ?? track,
      deviceName,
    });
    return { offline, playback };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- deviceName updated via updateHooks below
  }, []);

  useEffect(() => {
    stores.playback.updateHooks({
      scrobble: (track, submission) => hooksRef.current.scrobble?.(track, submission),
      getPreferences: () => prefsRef.current,
      isStarred: (track) => hooksRef.current.isStarred?.(track) ?? Boolean(track.starred),
      getRating: (track) => hooksRef.current.getRating?.(track) ?? (track.userRating ?? 0),
      fetchSimilarTracks: (seed, exclude) => hooksRef.current.fetchSimilarTracks?.(seed, exclude) ?? Promise.resolve([]),
      buildRadioTracks: (seed) => hooksRef.current.buildRadioTracks?.(seed) ?? Promise.resolve([]),
      fetchRemotePlayQueue: () => hooksRef.current.fetchRemotePlayQueue?.() ?? Promise.resolve(null),
      pushRemotePlayQueue: (tracks, currentIndex, positionMs) =>
        hooksRef.current.pushRemotePlayQueue?.(tracks, currentIndex, positionMs) ?? Promise.resolve(),
      refreshTrack: (track) => hooksRef.current.refreshTrack?.(track) ?? track,
      deviceName,
    });
  }, [deviceName, stores]);

  useEffect(() => {
    stores.playback.refreshReplayGain();
  }, [replayGainMode, stores]);

  useEffect(() => {
    if (!registerAutoDownloader) return;
    registerAutoDownloader((track) => {
      void stores.offline.downloadTrack(track);
    });
    return () => registerAutoDownloader(null);
  }, [registerAutoDownloader, stores]);

  useEffect(() => {
    stores.playback.setProfile(profileId);
  }, [profileId, stores]);

  // Check remote play queue once connected online
  useEffect(() => {
    if (!online || !profileId) return;
    const timer = setTimeout(() => {
      void stores.playback.checkRemotePlayQueue();
    }, 600);
    return () => clearTimeout(timer);
  }, [online, profileId, stores]);

  useEffect(() => {
    void stores.offline.initialize();
    stores.playback.setWaveformForeground(AppState.currentState === 'active');
    const refresh = setInterval(() => {
      if (AppState.currentState === 'active') stores.playback.refresh();
    }, 750);
    const lifecycle = AppState.addEventListener('change', (state) => {
      stores.playback.setWaveformForeground(state === 'active');
      if (state === 'active') {
        stores.playback.refresh(true);
        void stores.playback.checkRemotePlayQueue();
      } else {
        stores.playback.flushPersistence(true);
      }
    });
    return () => {
      clearInterval(refresh);
      lifecycle.remove();
      stores.playback.flushPersistence(true);
      stores.playback.clearQueue();
    };
  }, [stores]);

  return <MediaContext.Provider value={stores}>{children}</MediaContext.Provider>;
}

export function usePlaybackSignal() {
  const stores = useContext(MediaContext);
  if (!stores) throw new Error('usePlaybackSignal precisa de um MediaProvider.');
  return stores.playback.subscribeSignal;
}

export function useMedia(): MediaController {
  const stores = useContext(MediaContext);
  if (!stores) throw new Error('useMedia precisa de um MediaProvider.');
  const { offline, playback } = stores;
  const downloads = useSyncExternalStore(offline.subscribe, offline.getSnapshot, offline.getSnapshot);
  const player = useSyncExternalStore(playback.subscribe, playback.getSnapshot, playback.getSnapshot);
  return useMemo(() => ({
    ...player,
    ...downloads,
    play: playback.play,
    playNext: playback.playNext,
    addToQueue: playback.addToQueue,
    jumpTo: playback.jumpTo,
    moveUpcoming: playback.moveUpcoming,
    removeUpcoming: playback.removeUpcoming,
    clearUpcoming: playback.clearUpcoming,
    clearHistory: playback.clearHistory,
    setAutoplayEnabled: playback.setAutoplayEnabled,
    startRadio: playback.startRadio,
    acceptRemoteResume: playback.acceptRemoteResume,
    dismissRemoteResume: playback.dismissRemoteResume,
    setSleepTimer: playback.setSleepTimer,
    setPlaybackRate: playback.setPlaybackRate,
    toggle: playback.toggle,
    seek: playback.seek,
    next: playback.next,
    previous: playback.previous,
    clearQueue: playback.clearQueue,
    setVolume: playback.setVolume,
    setShuffle: playback.setShuffle,
    setRepeat: playback.setRepeat,
    downloadTrack: offline.downloadTrack,
    cancelDownload: offline.cancelDownload,
    removeDownload: offline.removeDownload,
  }), [downloads, offline, playback, player]);
}

export function useMediaLibrary() {
  const stores = useContext(MediaContext);
  if (!stores) throw new Error('useMediaLibrary precisa de um MediaProvider.');
  const { offline, playback } = stores;
  const downloads = useSyncExternalStore(offline.subscribe, offline.getSnapshot, offline.getSnapshot);
  const track = useSyncExternalStore(playback.subscribe, playback.getTrack, playback.getTrack);
  const error = useSyncExternalStore(playback.subscribe, playback.getError, playback.getError);
  return useMemo(() => ({
    ...downloads,
    track,
    error,
    play: playback.play,
    playNext: playback.playNext,
    addToQueue: playback.addToQueue,
    startRadio: playback.startRadio,
    setShuffle: playback.setShuffle,
    clearQueue: playback.clearQueue,
    clearUpcoming: playback.clearUpcoming,
    downloadTrack: offline.downloadTrack,
    cancelDownload: offline.cancelDownload,
    removeDownload: offline.removeDownload,
  }), [downloads, offline, playback, track, error]);
}
