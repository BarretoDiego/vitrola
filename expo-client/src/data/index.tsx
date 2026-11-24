import * as SecureStore from 'expo-secure-store';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import type { MediaTrack } from '../media';
import type { OpenSubsonicClient } from '../../opensubsonic';
import { connect, friendlyError, loadStorage, matchesServer, toConnection, type ConnectionInput, type Profile, type SavedConnection, type Storage } from './library';

export type { ConnectionInput, Profile } from './library';

type Status = 'idle' | 'loading' | 'online' | 'offline' | 'error';
type Session = { profile: Profile; client: OpenSubsonicClient };

type DiscotecaData = {
  profile: Profile | null;
  /** Active OpenSubsonic client, or null while disconnected. Screens load on demand through it. */
  client: OpenSubsonicClient | null;
  /** Bumped by refresh()/reconnect so on-demand queries drop their cache and load again. */
  epoch: number;
  status: Status;
  loading: boolean;
  error: string | null;
  storage: Storage | null;
  saveProfile: (input: ConnectionInput) => Promise<void>;
  disconnect: () => Promise<void>;
  refresh: () => Promise<void>;
  loadLyrics: (trackId: string) => Promise<MediaTrack['lyrics']>;
  scrobble: (track: MediaTrack, submission: boolean) => void;
};

const credentialKey = 'discoteca.connection.v1';
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const DiscotecaContext = createContext<DiscotecaData | null>(null);

export function DataProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [storage, setStorage] = useState<Storage | null>(null);
  const active = useRef<Session | null>(null);
  const version = useRef(0);
  const changing = useRef(false);
  const lyricCache = useRef(new Map<string, MediaTrack['lyrics']>());
  const profile = session?.profile ?? null;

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
    } catch (cause) {
      if (version.current !== attempt) return;
      setStatus('offline');
      setError(friendlyError(cause));
    }
  }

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
      const connection = await toConnection({...input, password});
      const client = await connect(connection);
      try {
        await client.ping();
      } catch (cause) {
        throw new Error(friendlyError(cause));
      }
      await SecureStore.setItemAsync(credentialKey, JSON.stringify(connection), secureOptions);
      const next = { client, profile: connection.profile };
      active.current = next;
      lyricCache.current.clear();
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
      lyricCache.current.clear();
      setSession(null);
      setEpoch(value => value + 1);
      setError(null);
      setStatus('idle');
    } finally {
      changing.current = false;
    }
  }

  async function loadLyrics(trackId: string): Promise<MediaTrack['lyrics']> {
    const current = active.current;
    const prefix = current ? `${current.profile.id}:` : '';
    if (!current || !trackId.startsWith(prefix)) return undefined;
    if (lyricCache.current.has(trackId)) return lyricCache.current.get(trackId);
    const songId = trackId.slice(prefix.length);
    const options = await current.client.getLyricsBySongId(songId).catch(() => undefined);
    if (!options || active.current !== current) return undefined;
    const lyrics = options.find(option => option.synced && option.line.some(line => typeof line.start === 'number'))
      ?? options.find(option => option.line.length);
    lyricCache.current.set(trackId, lyrics);
    return lyrics;
  }

  function scrobble(track: MediaTrack, submission: boolean) {
    const current = active.current;
    if (!current || !track.mediaId || track.serverId !== current.profile.id) return;
    void current.client.scrobble(track.mediaId, submission).catch(() => {});
  }

  const value: DiscotecaData = useMemo(() => ({
    profile, client: session?.client ?? null, epoch, status, loading: status === 'loading', error, storage,
    refresh, saveProfile, disconnect, loadLyrics, scrobble,
  // The handlers only read refs and stable setters, so they never need to invalidate the context.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [session, epoch, status, error, storage]);

  return <DiscotecaContext.Provider value={value}>{children}</DiscotecaContext.Provider>;
}

export function useDiscoteca() {
  const context = useContext(DiscotecaContext);
  if (!context) throw new Error('DataProvider ausente.');
  return context;
}
