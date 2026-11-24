import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { OfflineDownloads } from './downloads';
import { AudioPlayback } from './playback';
import type { MediaController, MediaTrack } from './types';

const MediaContext = createContext<{ playback: AudioPlayback; offline: OfflineDownloads } | null>(null);

export function MediaProvider({ children, loadLyrics }: {
  children: ReactNode;
  loadLyrics?: (trackId: string) => Promise<MediaTrack['lyrics']>;
}) {
  const lyricsLoader = useRef(loadLyrics);
  useEffect(() => { lyricsLoader.current = loadLyrics; }, [loadLyrics]);
  const stores = useMemo(() => {
    const offline = new OfflineDownloads(async (trackId) => lyricsLoader.current?.(trackId));
    return { offline, playback: new AudioPlayback(offline) };
  }, []);

  useEffect(() => {
    void stores.offline.initialize();
    stores.playback.setWaveformForeground(AppState.currentState === 'active');
    const refresh = setInterval(() => {
      if (AppState.currentState === 'active') stores.playback.refresh();
    }, 750);
    const lifecycle = AppState.addEventListener('change', (state) => {
      stores.playback.setWaveformForeground(state === 'active');
      if (state === 'active') stores.playback.refresh(true);
    });
    return () => {
      clearInterval(refresh);
      lifecycle.remove();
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
    clearQueue: playback.clearQueue,
    downloadTrack: offline.downloadTrack,
    cancelDownload: offline.cancelDownload,
    removeDownload: offline.removeDownload,
  }), [downloads, offline, playback, track, error]);
}
