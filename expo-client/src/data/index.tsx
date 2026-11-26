import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import type { MediaTrack } from '../media';
import type { LyricLine } from '../media/lyrics';
import {
  resolveLyrics,
  type LyricsCacheAdapter,
  type ResolvedLyricsResult,
  type StructuredLyricsTrack,
} from '../media/lyrics-resolver';
import {
  translateLyricsLines,
  type TranslationCacheAdapter,
  type TranslationResult,
} from '../media/lyrics-translator';
import {
  createDiskLyricsCache,
  createDiskTranslationCache,
  defaultAppPreferences,
  patchPersistedState,
  readPersistedState,
  sanitizePreferences,
  type AppPreferences,
  type PinnedItem,
} from '../media/persistence';
import { parseRemotePlayQueue, type RemotePlayQueueSnapshot } from '../media/queue-sync';
import type { OpenSubsonicClient, Playlist, Song } from '../../opensubsonic';
import { AnnotationStore, type AnnotationMutationResult } from './annotations';
import { invalidatePlaylistCaches, invalidateStarredCache } from './catalog';
import { connect, coverSizes, friendlyError, loadStorage, matchesServer, toConnection, toTrack, type ConnectionInput, type Profile, type SavedConnection, type Storage } from './library';
import { musicOnly } from './podcast-filter';

export type { ConnectionInput, Profile } from './library';
export type { AppPreferences, PinnedItem } from '../media/persistence';

type Status = 'idle' | 'loading' | 'online' | 'offline' | 'error';
type Session = { profile: Profile; client: OpenSubsonicClient };

export type RadioSeed =
  | { kind: 'track'; track: MediaTrack }
  | { kind: 'artist'; artistId: string; artistName: string };

type DiscotecaData = {
  profile: Profile | null;
  /** Active OpenSubsonic client, or null while disconnected. Screens load on demand through it. */
  client: OpenSubsonicClient | null;
  /** Bumped by refresh()/reconnect so on-demand queries drop their cache and load again. */
  epoch: number;
  /** Bumped after playlist CRUD mutations so playlist screens reload cleanly. */
  playlistEpoch: number;
  status: Status;
  loading: boolean;
  error: string | null;
  storage: Storage | null;
  /** Stable identifier for this device used by playQueue sync. */
  deviceName: string;
  /** Monotonic version incremented whenever optimistic likes/ratings change. */
  annotationVersion: number;
  isStarred: (track: Pick<MediaTrack, 'mediaId' | 'starred'> | null | undefined) => boolean;
  getRating: (track: Pick<MediaTrack, 'mediaId' | 'userRating'> | null | undefined) => number;
  toggleStar: (track: MediaTrack) => Promise<AnnotationMutationResult>;
  toggleDislike: (track: MediaTrack) => Promise<AnnotationMutationResult>;
  setTrackRating: (
    track: Pick<MediaTrack, 'mediaId' | 'serverId' | 'starred' | 'userRating' | 'kind'>,
    rating: number,
  ) => Promise<AnnotationMutationResult>;
  /** Registers a listener fired when a track is newly starred and autoDownloadFavorites is on. */
  registerAutoDownloader: (fn: ((track: MediaTrack) => void) | null) => void;
  /** Re-signs a track's server URLs with the current session (persisted queues outlive tokens). */
  refreshTrack: (track: MediaTrack) => MediaTrack;
  /** User preferences persisted per profile. */
  preferences: AppPreferences;
  updatePreferences: (patch: Partial<AppPreferences>) => void;
  /** Pinned albums, artists and playlists. */
  pins: readonly PinnedItem[];
  isPinned: (kind: PinnedItem['kind'], id: string) => boolean;
  togglePin: (item: Omit<PinnedItem, 'pinnedAt'>) => boolean;
  /** Playlists CRUD (OpenSubsonic). */
  createPlaylist: (name: string, songIds?: string[]) => Promise<Playlist | undefined>;
  addSongsToPlaylist: (playlistId: string, songIds: string[]) => Promise<void>;
  removeSongFromPlaylist: (playlistId: string, songIndex: number) => Promise<void>;
  renamePlaylist: (playlistId: string, name: string, comment?: string) => Promise<void>;
  deletePlaylist: (playlistId: string) => Promise<void>;
  /** Similar tracks & radio queue generation (OpenSubsonic). */
  fetchSimilarTracks: (seedTrack: MediaTrack, excludeIds?: ReadonlySet<string>) => Promise<MediaTrack[]>;
  buildRadioTracks: (seed: RadioSeed) => Promise<MediaTrack[]>;
  /** Remote play queue sync (savePlayQueueByIndex / getPlayQueueByIndex with legacy fallback). */
  fetchRemotePlayQueue: () => Promise<RemotePlayQueueSnapshot<MediaTrack> | null>;
  pushRemotePlayQueue: (tracks: readonly MediaTrack[], currentIndex: number, positionMs: number) => Promise<void>;
  saveProfile: (input: ConnectionInput) => Promise<void>;
  disconnect: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Used by offline downloader to prefetch lyrics for a track. */
  loadLyrics: (trackId: string, track?: MediaTrack) => Promise<MediaTrack['lyrics']>;
  /** Full multi-source lyrics pipeline (cache -> OpenSubsonic -> legacy getLyrics -> LRCLIB). */
  resolveTrackLyrics: (track: MediaTrack, options?: { forceRefresh?: boolean }) => Promise<ResolvedLyricsResult>;
  /** Line-by-line translation via OpenSubsonic lang variants or optional Ollama endpoint. */
  translateTrackLyrics: (params: {
    songId: string;
    lines: readonly LyricLine[];
    targetLang: string;
    variants?: readonly StructuredLyricsTrack[];
    manualOffsetMs?: number;
    forceRefresh?: boolean;
  }) => Promise<TranslationResult>;
  lyricOffsets: Readonly<Record<string, number>>;
  getLyricOffset: (trackId: string | undefined) => number;
  setLyricOffset: (trackId: string, offsetMs: number) => void;
  scrobble: (track: MediaTrack, submission: boolean) => void;
};

const credentialKey = 'discoteca.connection.v1';
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const DiscotecaContext = createContext<DiscotecaData | null>(null);
const STARRED_SYNC_THROTTLE_MS = 30_000;
const RECONNECT_BACKOFF_MS = [2_000, 5_000, 10_000, 30_000, 60_000];

function computeDeviceName(): string {
  if (Platform.OS === 'ios') return 'Vitrola iOS';
  if (Platform.OS === 'android') return 'Vitrola Android';
  return 'Vitrola Web';
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [playlistEpoch, setPlaylistEpoch] = useState(0);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [storage, setStorage] = useState<Storage | null>(null);
  const [lyricOffsets, setLyricOffsets] = useState<Record<string, number>>({});
  const [preferences, setPreferences] = useState<AppPreferences>(defaultAppPreferences);
  const [pins, setPins] = useState<PinnedItem[]>([]);

  const active = useRef<Session | null>(null);
  const version = useRef(0);
  const changing = useRef(false);
  const annotationsRef = useRef(new AnnotationStore());
  const lyricsCacheRef = useRef<{ profileId: string; adapter: LyricsCacheAdapter } | null>(null);
  const translationCacheRef = useRef<{ profileId: string; adapter: TranslationCacheAdapter } | null>(null);
  const lastStarredSyncRef = useRef(0);
  const lyricOffsetsRef = useRef<Record<string, number>>({});
  lyricOffsetsRef.current = lyricOffsets;
  const preferencesRef = useRef<AppPreferences>(preferences);
  preferencesRef.current = preferences;
  const pinsRef = useRef<PinnedItem[]>(pins);
  pinsRef.current = pins;
  const autoDownloaderRef = useRef<((track: MediaTrack) => void) | null>(null);
  const indexQueueSupportRef = useRef<Map<string, boolean>>(new Map());
  const deviceName = useMemo(() => computeDeviceName(), []);

  const annotationVersion = useSyncExternalStore(
    annotationsRef.current.subscribe,
    annotationsRef.current.getVersion,
    annotationsRef.current.getVersion,
  );

  const profile = session?.profile ?? null;

  const getLyricsCache = useCallback((profileId: string): LyricsCacheAdapter => {
    if (lyricsCacheRef.current?.profileId === profileId) return lyricsCacheRef.current.adapter;
    const adapter = createDiskLyricsCache(profileId);
    lyricsCacheRef.current = { profileId, adapter };
    return adapter;
  }, []);

  const getTranslationCache = useCallback((profileId: string): TranslationCacheAdapter => {
    if (translationCacheRef.current?.profileId === profileId) return translationCacheRef.current.adapter;
    const adapter = createDiskTranslationCache(profileId);
    translationCacheRef.current = { profileId, adapter };
    return adapter;
  }, []);

  const supportsIndexBasedQueue = useCallback(async (target: Session): Promise<boolean> => {
    const cached = indexQueueSupportRef.current.get(target.profile.id);
    if (cached !== undefined) return cached;
    try {
      const extensions = await target.client.getOpenSubsonicExtensions();
      const supported = extensions.some((ext) => ext.name === 'indexBasedQueue');
      indexQueueSupportRef.current.set(target.profile.id, supported);
      return supported;
    } catch {
      indexQueueSupportRef.current.set(target.profile.id, false);
      return false;
    }
  }, []);

  const syncStarred = useCallback(async (target: Session, force = false) => {
    const now = Date.now();
    if (!force && now - lastStarredSyncRef.current < STARRED_SYNC_THROTTLE_MS) return;
    lastStarredSyncRef.current = now;
    try {
      const starred = await target.client.getStarred2();
      if (active.current !== target) return;
      annotationsRef.current.reconcileStarred(starred.songs.map((song) => song.id));
    } catch {
      // Background reconciliation errors do not disturb playback or current UI.
    }
  }, []);

  function beginLoad() {
    setStatus('loading');
    setError(null);
    return ++version.current;
  }

  async function sync(next: Session, attempt: number, reload = false) {
    try {
      await next.client.ping();
      if (version.current !== attempt) return;
      if (reload) setEpoch(value => value + 1);
      setStatus('online');
      void syncStarred(next, true);
      void supportsIndexBasedQueue(next);
    } catch (cause) {
      if (version.current !== attempt) return;
      setStatus('offline');
      setError(friendlyError(cause));
    }
  }

  // Restore saved lyric offsets, preferences and pins per profile.
  useEffect(() => {
    const profileKey = profile?.id ?? 'local';
    let live = true;
    void readPersistedState(profileKey).then((saved) => {
      if (!live) return;
      setLyricOffsets(saved?.lyricOffsets ?? {});
      setPreferences(saved?.preferences ? sanitizePreferences(saved.preferences) : { ...defaultAppPreferences });
      setPins(saved?.pins ?? []);
    });
    return () => { live = false; };
  }, [profile?.id]);

  // Reconcile starred songs when returning from background.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && active.current) {
        void syncStarred(active.current, false);
      }
    });
    return () => subscription.remove();
  }, [syncStarred]);

  // Mesh routes (Tailscale/Headscale) take a few seconds to come back after the phone
  // wakes or changes network. While offline, retry with backoff and on every return to
  // the foreground instead of staying offline until the user taps "Atualizar".
  useEffect(() => {
    if (status !== 'offline') return;
    let step = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const retry = () => {
      const current = active.current;
      if (!current || changing.current || AppState.currentState !== 'active') return;
      void sync(current, version.current, true);
    };
    const schedule = () => {
      timer = setTimeout(() => {
        retry();
        step = Math.min(step + 1, RECONNECT_BACKOFF_MS.length - 1);
        schedule();
      }, RECONNECT_BACKOFF_MS[step]);
    };
    schedule();
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      step = 0;
      if (timer) clearTimeout(timer);
      retry();
      schedule();
    });
    return () => {
      if (timer) clearTimeout(timer);
      subscription.remove();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    const attempt = beginLoad();
    async function restore() {
      const saved = await SecureStore.getItemAsync(credentialKey, secureOptions);
      if (version.current !== attempt) return;
      if (!saved) {
        setStatus('idle');
        return;
      }
      const stored = JSON.parse(saved) as SavedConnection;
      const connection = await toConnection({ ...stored.profile, password: stored.password });
      const client = await connect(connection);
      if (version.current !== attempt) return;
      const restored = { client, profile: connection.profile };
      active.current = restored;
      setSession(restored);
      await sync(restored, attempt);
    }

    void restore().catch(() => {
      if (version.current !== attempt) return;
      setStatus('error');
      setError('Não foi possível recuperar a conexão salva. Conecte a biblioteca novamente.');
    });
    return () => { ++version.current; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const base = profile?.discotecaUrl;
    setStorage(null);
    if (!base) return;
    let live = true;
    const read = () => {
      if (AppState.currentState === 'background') return;
      void loadStorage(base).then(result => {
        if (live) setStorage(result);
      }).catch(() => {
        if (live) setStorage(null);
      });
    };
    read();
    const interval = setInterval(read, 60_000);
    return () => {
      live = false;
      clearInterval(interval);
    };
  }, [profile?.discotecaUrl]);

  async function refresh() {
    const current = active.current;
    if (current && !changing.current) await sync(current, beginLoad(), true);
  }

  async function saveProfile(input: ConnectionInput) {
    if (changing.current) throw new Error('Aguarde a conexão atual.');
    changing.current = true;
    const attempt = beginLoad();
    try {
      let password = input.password;
      if (!password && matchesServer(active.current?.profile ?? null, input)) {
        const saved = await SecureStore.getItemAsync(credentialKey, secureOptions);
        const stored = saved ? JSON.parse(saved) as SavedConnection : null;
        if (stored && matchesServer(stored.profile, input)) password = stored.password;
      }
      const connection = await toConnection({ ...input, password });
      const client = await connect(connection);
      try {
        await client.ping();
      } catch (cause) {
        throw new Error(friendlyError(cause));
      }
      await SecureStore.setItemAsync(credentialKey, JSON.stringify(connection), secureOptions);
      const next = { client, profile: connection.profile };
      active.current = next;
      annotationsRef.current.clear();
      lyricsCacheRef.current = null;
      translationCacheRef.current = null;
      lastStarredSyncRef.current = 0;
      setSession(next);
      await sync(next, attempt);
    } catch (cause) {
      if (version.current === attempt) {
        setStatus('error');
        setError(cause instanceof Error ? cause.message : friendlyError(cause));
      }
      throw cause;
    } finally {
      changing.current = false;
    }
  }

  async function disconnect() {
    if (changing.current) throw new Error('Aguarde a conexão atual.');
    changing.current = true;
    try {
      await SecureStore.deleteItemAsync(credentialKey, secureOptions);
      ++version.current;
      active.current = null;
      annotationsRef.current.clear();
      lyricsCacheRef.current = null;
      translationCacheRef.current = null;
      lastStarredSyncRef.current = 0;
      setSession(null);
      setEpoch(value => value + 1);
      setError(null);
      setStatus('idle');
    } finally {
      changing.current = false;
    }
  }

  const updatePreferences = useCallback((patch: Partial<AppPreferences>) => {
    const next = sanitizePreferences({ ...preferencesRef.current, ...patch });
    preferencesRef.current = next;
    setPreferences(next);
    const profileKey = active.current?.profile.id ?? 'local';
    void patchPersistedState(profileKey, { preferences: next });
  }, []);

  const isPinned = useCallback((kind: PinnedItem['kind'], id: string): boolean => {
    return pinsRef.current.some((pin) => pin.kind === kind && pin.id === id);
  }, []);

  const togglePin = useCallback((item: Omit<PinnedItem, 'pinnedAt'>): boolean => {
    const exists = pinsRef.current.some((pin) => pin.kind === item.kind && pin.id === item.id);
    const next = exists
      ? pinsRef.current.filter((pin) => !(pin.kind === item.kind && pin.id === item.id))
      : [{ ...item, pinnedAt: Date.now() }, ...pinsRef.current].slice(0, 12);
    pinsRef.current = next;
    setPins(next);
    const profileKey = active.current?.profile.id ?? 'local';
    void patchPersistedState(profileKey, { pins: next });
    return !exists;
  }, []);

  const registerAutoDownloader = useCallback((fn: ((track: MediaTrack) => void) | null) => {
    autoDownloaderRef.current = fn;
  }, []);

  const refreshTrack = useCallback((track: MediaTrack): MediaTrack => {
    const current = active.current;
    if (!current || track.kind !== 'song' || !track.mediaId || track.serverId !== current.profile.id) return track;
    const { client } = current;
    return {
      ...track,
      source: client.getStreamUrl(track.mediaId),
      adaptiveSource: client.getStreamUrl(track.mediaId, { lossless: false, format: 'mp3' }),
      download: client.getDownloadUrl(track.mediaId),
      artworkUri: track.coverArt ? client.getCoverArtUrl(track.coverArt, coverSizes.full) : track.artworkUri,
    };
  }, []);

  const isStarred = useCallback((track: Pick<MediaTrack, 'mediaId' | 'starred'> | null | undefined): boolean => {
    if (!track) return false;
    return annotationsRef.current.isStarred(track.mediaId, track.starred);
  }, []);

  const getRating = useCallback((track: Pick<MediaTrack, 'mediaId' | 'userRating'> | null | undefined): number => {
    if (!track) return 0;
    return annotationsRef.current.getRating(track.mediaId, track.userRating);
  }, []);

  const toggleStar = useCallback(
    async (track: MediaTrack): Promise<AnnotationMutationResult> => {
      const current = active.current;
      const baseStarred = annotationsRef.current.isStarred(track.mediaId, track.starred);
      const baseRating = annotationsRef.current.getRating(track.mediaId, track.userRating);
      if (track.kind === 'radio' || track.kind === 'podcast' || !track.mediaId) {
        return { ok: false, starred: baseStarred, rating: baseRating, error: 'Curtidas disponíveis apenas para músicas.' };
      }
      if (!current || (track.serverId && track.serverId !== current.profile.id)) {
        return { ok: false, starred: baseStarred, rating: baseRating, error: 'Conecte-se à biblioteca para salvar curtidas.' };
      }
      const result = await annotationsRef.current.toggleStar(
        track.mediaId,
        { starred: track.starred, userRating: track.userRating },
        {
          setStarred: (id, starred) => current.client.toggleStar(id, starred),
          setRating: (id, rating) => current.client.setRating(id, rating),
        },
      );
      if (result.ok) {
        invalidateStarredCache();
        if (result.starred && preferencesRef.current.autoDownloadFavorites && track.download) {
          autoDownloaderRef.current?.(track);
        }
      }
      return result;
    },
    [],
  );

  const setTrackRating = useCallback(
    async (
      track: Pick<MediaTrack, 'mediaId' | 'serverId' | 'starred' | 'userRating' | 'kind'>,
      rating: number,
    ): Promise<AnnotationMutationResult> => {
      const current = active.current;
      const baseStarred = annotationsRef.current.isStarred(track.mediaId, track.starred);
      const baseRating = annotationsRef.current.getRating(track.mediaId, track.userRating);
      if (track.kind === 'radio' || track.kind === 'podcast' || !track.mediaId) {
        return { ok: false, starred: baseStarred, rating: baseRating, error: 'Avaliações disponíveis apenas para músicas.' };
      }
      if (!current || (track.serverId && track.serverId !== current.profile.id)) {
        return { ok: false, starred: baseStarred, rating: baseRating, error: 'Conecte-se à biblioteca para salvar avaliações.' };
      }
      const result = await annotationsRef.current.setRating(
        track.mediaId,
        rating,
        { starred: track.starred, userRating: track.userRating },
        {
          setStarred: (id, starred) => current.client.toggleStar(id, starred),
          setRating: (id, nextRating) => current.client.setRating(id, nextRating),
        },
      );
      if (result.ok) invalidateStarredCache();
      return result;
    },
    [],
  );

  const toggleDislike = useCallback(
    async (track: MediaTrack): Promise<AnnotationMutationResult> => {
      const currentRating = annotationsRef.current.getRating(track.mediaId, track.userRating);
      const nextRating = currentRating === 1 ? 0 : 1;
      return setTrackRating(track, nextRating);
    },
    [setTrackRating],
  );

  const createPlaylist = useCallback(async (name: string, songIds: string[] = []): Promise<Playlist | undefined> => {
    const current = active.current;
    if (!current) throw new Error('Conecte-se à biblioteca para criar playlists.');
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Informe um nome para a playlist.');
    const created = await current.client.createPlaylist(trimmed, songIds);
    invalidatePlaylistCaches();
    setPlaylistEpoch((v) => v + 1);
    setEpoch((v) => v + 1);
    return created;
  }, []);

  const addSongsToPlaylist = useCallback(async (playlistId: string, songIds: string[]): Promise<void> => {
    const current = active.current;
    if (!current) throw new Error('Conecte-se à biblioteca para editar playlists.');
    if (!songIds.length) return;
    await current.client.updatePlaylist({ playlistId, songIdToAdd: songIds });
    invalidatePlaylistCaches(playlistId);
    setPlaylistEpoch((v) => v + 1);
    setEpoch((v) => v + 1);
  }, []);

  const removeSongFromPlaylist = useCallback(async (playlistId: string, songIndex: number): Promise<void> => {
    const current = active.current;
    if (!current) throw new Error('Conecte-se à biblioteca para editar playlists.');
    await current.client.updatePlaylist({ playlistId, songIndexToRemove: [songIndex] });
    invalidatePlaylistCaches(playlistId);
    setPlaylistEpoch((v) => v + 1);
    setEpoch((v) => v + 1);
  }, []);

  const renamePlaylist = useCallback(async (playlistId: string, name: string, comment?: string): Promise<void> => {
    const current = active.current;
    if (!current) throw new Error('Conecte-se à biblioteca para editar playlists.');
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Informe um nome para a playlist.');
    await current.client.updatePlaylist({ playlistId, name: trimmed, comment });
    invalidatePlaylistCaches(playlistId);
    setPlaylistEpoch((v) => v + 1);
    setEpoch((v) => v + 1);
  }, []);

  const deletePlaylist = useCallback(async (playlistId: string): Promise<void> => {
    const current = active.current;
    if (!current) throw new Error('Conecte-se à biblioteca para excluir playlists.');
    await current.client.deletePlaylist(playlistId);
    invalidatePlaylistCaches(playlistId);
    // Remove pin if deleted playlist was pinned
    if (pinsRef.current.some((pin) => pin.kind === 'playlist' && pin.id === playlistId)) {
      const nextPins = pinsRef.current.filter((pin) => !(pin.kind === 'playlist' && pin.id === playlistId));
      pinsRef.current = nextPins;
      setPins(nextPins);
      void patchPersistedState(current.profile.id, { pins: nextPins });
    }
    setPlaylistEpoch((v) => v + 1);
    setEpoch((v) => v + 1);
  }, []);

  const filterAndMapCandidates = useCallback(
    (
      songs: readonly Song[],
      target: Session,
      excludeIds: ReadonlySet<string>,
      limit: number,
    ): MediaTrack[] => {
      const seen = new Set<string>(excludeIds);
      const results: MediaTrack[] = [];
      for (const song of musicOnly(songs.filter((s) => !s.isVideo))) {
        if (seen.has(song.id) || seen.has(`${target.profile.id}:${song.id}`)) continue;
        const liveRating = annotationsRef.current.getRating(song.id, song.userRating);
        if (liveRating === 1) continue;
        seen.add(song.id);
        seen.add(`${target.profile.id}:${song.id}`);
        results.push(toTrack(song, target.profile, target.client));
        if (results.length >= limit) break;
      }
      return results;
    },
    [],
  );

  const fetchSimilarTracks = useCallback(
    async (seedTrack: MediaTrack, excludeIds: ReadonlySet<string> = new Set()): Promise<MediaTrack[]> => {
      const current = active.current;
      if (!current) return [];
      const exclude = new Set<string>(excludeIds);
      if (seedTrack.id) exclude.add(seedTrack.id);
      if (seedTrack.mediaId) exclude.add(seedTrack.mediaId);

      const collected: MediaTrack[] = [];
      const addFrom = (songs: readonly Song[]) => {
        const mapped = filterAndMapCandidates(songs, current, exclude, 12 - collected.length);
        for (const item of mapped) {
          exclude.add(item.id);
          if (item.mediaId) exclude.add(item.mediaId);
          collected.push(item);
        }
      };

      const seedId = seedTrack.artistId || seedTrack.mediaId;
      if (seedId) {
        try {
          addFrom(await current.client.getSimilarSongs2(seedId, 25));
        } catch {
          // fallback below
        }
      }

      if (collected.length < 6 && seedTrack.genre?.trim()) {
        try {
          addFrom(await current.client.getSongsByGenre(seedTrack.genre.trim(), 25, 0));
        } catch {
          // fallback below
        }
      }

      if (collected.length < 6) {
        try {
          addFrom(await current.client.getRandomSongs(20, seedTrack.genre?.trim() || undefined));
        } catch {
          // ignore
        }
      }

      return collected.slice(0, 10);
    },
    [filterAndMapCandidates],
  );

  const buildRadioTracks = useCallback(
    async (seed: RadioSeed): Promise<MediaTrack[]> => {
      const current = active.current;
      if (!current) return [];

      if (seed.kind === 'track') {
        const exclude = new Set<string>([seed.track.id]);
        if (seed.track.mediaId) exclude.add(seed.track.mediaId);
        const similar = await fetchSimilarTracks(seed.track, exclude);
        return [seed.track, ...similar];
      }

      const exclude = new Set<string>();
      const collected: MediaTrack[] = [];
      const addFrom = (songs: readonly Song[]) => {
        const mapped = filterAndMapCandidates(songs, current, exclude, 20 - collected.length);
        for (const item of mapped) {
          exclude.add(item.id);
          if (item.mediaId) exclude.add(item.mediaId);
          collected.push(item);
        }
      };

      try {
        addFrom(await current.client.getTopSongs(seed.artistName, 12));
      } catch {
        // continue to similar
      }
      try {
        addFrom(await current.client.getSimilarSongs2(seed.artistId, 25));
      } catch {
        // continue to random
      }
      if (collected.length < 10) {
        try {
          addFrom(await current.client.getRandomSongs(20));
        } catch {
          // ignore
        }
      }
      return collected;
    },
    [fetchSimilarTracks, filterAndMapCandidates],
  );

  const fetchRemotePlayQueue = useCallback(async (): Promise<RemotePlayQueueSnapshot<MediaTrack> | null> => {
    const current = active.current;
    if (!current) return null;
    try {
      const useIndex = await supportsIndexBasedQueue(current);
      const raw = useIndex
        ? await current.client.getPlayQueueByIndex().catch(() => current.client.getPlayQueue())
        : await current.client.getPlayQueue();
      const parsed = parseRemotePlayQueue(raw);
      if (!parsed) return null;
      const mappedSongs = musicOnly(parsed.songs.filter((s) => !s.isVideo)).map((s) =>
        toTrack(s, current.profile, current.client),
      );
      if (mappedSongs.length === 0) return null;
      const safeIndex = Math.max(0, Math.min(mappedSongs.length - 1, parsed.currentIndex));
      return {
        songs: mappedSongs,
        currentIndex: safeIndex,
        positionMs: parsed.positionMs,
        changed: parsed.changed,
        changedBy: parsed.changedBy,
      };
    } catch {
      return null;
    }
  }, [supportsIndexBasedQueue]);

  const pushRemotePlayQueue = useCallback(
    async (tracks: readonly MediaTrack[], currentIndex: number, positionMs: number): Promise<void> => {
      const current = active.current;
      if (!current) return;
      const serverTracks = tracks.filter(
        (t) => t.kind !== 'radio' && t.kind !== 'podcast' && Boolean(t.mediaId) && (!t.serverId || t.serverId === current.profile.id),
      );
      if (serverTracks.length === 0) return;
      const capped = serverTracks.slice(0, 200);
      const ids = capped.map((t) => t.mediaId!);
      const activeTrack = tracks[currentIndex];
      const mappedIndex = activeTrack
        ? Math.max(0, capped.findIndex((t) => t.id === activeTrack.id))
        : 0;
      const safePos = Math.max(0, Math.round(positionMs));

      try {
        const useIndex = await supportsIndexBasedQueue(current);
        if (useIndex) {
          await current.client.savePlayQueueByIndex({
            id: ids,
            currentIndex: mappedIndex,
            position: safePos,
          });
        } else {
          await current.client.savePlayQueue({
            id: ids,
            current: ids[mappedIndex],
            position: safePos,
          });
        }
      } catch {
        // Background queue sync errors are non-fatal.
      }
    },
    [supportsIndexBasedQueue],
  );

  const resolveTrackLyrics = useCallback(
    async (track: MediaTrack, options?: { forceRefresh?: boolean }): Promise<ResolvedLyricsResult> => {
      const current = active.current;
      const profileId = current?.profile.id ?? track.serverId ?? 'local';
      const matchesActiveServer = Boolean(current && (!track.serverId || track.serverId === current.profile.id));
      const openSubsonic = matchesActiveServer && current
        ? {
            getLyricsBySongId: (songId: string) => current.client.getLyricsBySongId(songId),
            getLyrics: (artist?: string, title?: string) => current.client.getLyrics(artist, title),
          }
        : undefined;

      return resolveLyrics(
        {
          id: track.id,
          mediaId: track.mediaId,
          title: track.title,
          artist: track.artist,
          album: track.album,
          duration: track.duration,
          lyrics: track.lyrics,
          lyricsSource: track.lyricsSource,
        },
        {
          cache: getLyricsCache(profileId),
          openSubsonic,
          fetchFn: (url, init) => fetch(url, init),
        },
        options,
      );
    },
    [getLyricsCache],
  );

  const translateTrackLyrics = useCallback(
    async (params: {
      songId: string;
      lines: readonly LyricLine[];
      targetLang: string;
      variants?: readonly StructuredLyricsTrack[];
      manualOffsetMs?: number;
      forceRefresh?: boolean;
    }): Promise<TranslationResult> => {
      const profileId = active.current?.profile.id ?? 'local';
      const prefs = preferencesRef.current;
      return translateLyricsLines({
        songId: params.songId,
        lines: params.lines,
        targetLang: params.targetLang,
        variants: params.variants,
        manualOffsetMs: params.manualOffsetMs,
        ollamaUrl: prefs.ollamaUrl,
        ollamaModel: prefs.ollamaModel,
        cache: getTranslationCache(profileId),
        fetchFn: (url, init) => fetch(url, init),
        forceRefresh: params.forceRefresh,
      });
    },
    [getTranslationCache],
  );

  const loadLyrics = useCallback(
    async (trackId: string, track?: MediaTrack): Promise<MediaTrack['lyrics']> => {
      if (track) {
        const result = await resolveTrackLyrics(track);
        if (result.status === 'found') return result.lyrics;
        if (result.status === 'error') throw new Error(result.error);
        return undefined;
      }
      const current = active.current;
      const prefix = current ? `${current.profile.id}:` : '';
      if (!current || !trackId.startsWith(prefix)) return undefined;
      const songId = trackId.slice(prefix.length);
      const result = await resolveLyrics(
        { id: trackId, mediaId: songId, title: '' },
        {
          cache: getLyricsCache(current.profile.id),
          openSubsonic: {
            getLyricsBySongId: (id) => current.client.getLyricsBySongId(id),
          },
        },
      );
      if (result.status === 'found') return result.lyrics;
      if (result.status === 'error') throw new Error(result.error);
      return undefined;
    },
    [getLyricsCache, resolveTrackLyrics],
  );

  const getLyricOffset = useCallback((trackId: string | undefined): number => {
    if (!trackId) return 0;
    return lyricOffsetsRef.current[trackId] ?? 0;
  }, []);

  const setLyricOffset = useCallback((trackId: string, offsetMs: number) => {
    const clamped = Math.max(-15_000, Math.min(15_000, Math.round(offsetMs)));
    const next = { ...lyricOffsetsRef.current };
    if (clamped === 0) delete next[trackId];
    else next[trackId] = clamped;
    lyricOffsetsRef.current = next;
    setLyricOffsets(next);
    const profileKey = active.current?.profile.id ?? 'local';
    void patchPersistedState(profileKey, { lyricOffsets: next });
  }, []);

  function scrobble(track: MediaTrack, submission: boolean) {
    const current = active.current;
    if (!current || !track.mediaId || track.serverId !== current.profile.id) return;
    void current.client.scrobble(track.mediaId, submission).catch(() => {});
  }

  const value: DiscotecaData = useMemo(() => ({
    profile,
    client: session?.client ?? null,
    epoch,
    playlistEpoch,
    status,
    loading: status === 'loading',
    error,
    storage,
    deviceName,
    annotationVersion,
    isStarred,
    getRating,
    toggleStar,
    toggleDislike,
    setTrackRating,
    registerAutoDownloader,
    refreshTrack,
    preferences,
    updatePreferences,
    pins,
    isPinned,
    togglePin,
    createPlaylist,
    addSongsToPlaylist,
    removeSongFromPlaylist,
    renamePlaylist,
    deletePlaylist,
    fetchSimilarTracks,
    buildRadioTracks,
    fetchRemotePlayQueue,
    pushRemotePlayQueue,
    refresh,
    saveProfile,
    disconnect,
    loadLyrics,
    resolveTrackLyrics,
    translateTrackLyrics,
    lyricOffsets,
    getLyricOffset,
    setLyricOffset,
    scrobble,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [
    session, epoch, playlistEpoch, status, error, storage, deviceName, annotationVersion, lyricOffsets,
    preferences, pins, isStarred, getRating, toggleStar, toggleDislike, setTrackRating, registerAutoDownloader, refreshTrack,
    updatePreferences, isPinned, togglePin, createPlaylist, addSongsToPlaylist, removeSongFromPlaylist,
    renamePlaylist, deletePlaylist, fetchSimilarTracks, buildRadioTracks, fetchRemotePlayQueue, pushRemotePlayQueue,
    loadLyrics, resolveTrackLyrics, translateTrackLyrics, getLyricOffset, setLyricOffset,
  ]);

  return <DiscotecaContext.Provider value={value}>{children}</DiscotecaContext.Provider>;
}

export function useDiscoteca() {
  const context = useContext(DiscotecaContext);
  if (!context) throw new Error('DataProvider ausente.');
  return context;
}
