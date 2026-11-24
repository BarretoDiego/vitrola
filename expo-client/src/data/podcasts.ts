import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { MediaTrack } from '../media';
import type { Profile } from './library';

type EpisodeStatus = 'available' | 'queued' | 'downloading' | 'ready' | 'error';

export type PodcastEpisode = {
  id: string;
  showId: string;
  status: EpisodeStatus;
  publishedAt?: string;
  track: MediaTrack;
};

export type PodcastShow = {
  id: string;
  title: string;
  coverUri?: string;
  episodes: PodcastEpisode[];
};

const statusValues = new Set<unknown>(['available', 'queued', 'downloading', 'ready', 'error']);
const emptyShows: PodcastShow[] = [];
const catalogError = 'Não foi possível atualizar os podcasts do homelab. Confira a conexão com a Tailscale e tente novamente.';
const requestError = 'Não foi possível solicitar o download no homelab. Tente novamente.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

function assetUrl(base: string, path: unknown): string | undefined {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return undefined;
  try {
    const origin = new URL(base).origin;
    const resolved = new URL(path, origin);
    return resolved.origin === origin ? resolved.href : undefined;
  } catch {
    return undefined;
  }
}

function showFromData(row: unknown, base: string, profileId: string): PodcastShow[] {
  if (!isRecord(row) || typeof row.id !== 'string' || typeof row.title !== 'string' || !Array.isArray(row.episodes)) return [];
  const { id, title } = row;
  const coverUri = assetUrl(base, row.coverUrl);
  const seen = new Set<string>();
  const episodes = row.episodes.flatMap((value: unknown): PodcastEpisode[] => {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.title !== 'string'
        || !statusValues.has(value.status) || seen.has(value.id)) return [];
    seen.add(value.id);
    const source = value.status === 'ready' ? assetUrl(base, value.audioUrl) : undefined;
    const status = value.status === 'ready' && !source ? 'error' : value.status as EpisodeStatus;
    return [{
      id: value.id, showId: id, status,
      publishedAt: typeof value.publishedAt === 'string' ? value.publishedAt : undefined,
      track: {
        id: `${profileId}:podcast:${encodeURIComponent(base)}:${encodeURIComponent(id)}:${encodeURIComponent(value.id)}`,
        title: value.title,
        artist: title,
        artworkUri: assetUrl(base, value.coverUrl) ?? coverUri,
        duration: typeof value.durationSeconds === 'number' && Number.isFinite(value.durationSeconds) && value.durationSeconds > 0
          ? value.durationSeconds : undefined,
        kind: 'podcast',
        size: typeof value.sizeBytes === 'number' && Number.isFinite(value.sizeBytes) && value.sizeBytes > 0
          ? value.sizeBytes : undefined,
        sizeEstimated: value.sizeEstimated === true,
        source,
        download: source,
      },
    }];
  });
  return [{id, title, coverUri, episodes}];
}

async function timedFetch(url: string, controller: AbortController, options?: RequestInit) {
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {...options, signal: controller.signal});
    const payload: unknown = response.ok ? await response.json().catch(() => undefined) : undefined;
    return { response, payload };
  } finally {
    clearTimeout(timeout);
  }
}

type Snapshot = {
  key: string;
  shows: PodcastShow[];
  loading: boolean;
  supported: boolean;
  error: string | null;
};

export function useHomelabPodcasts(profile: Profile | null, pollJobs: boolean, enabled = true) {
  const base = profile?.discotecaUrl;
  const profileId = profile?.id;
  const key = base && profileId ? `${profileId}:${base}` : undefined;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [requestFailed, setRequestFailed] = useState<ReadonlySet<string>>(new Set());
  const read = useRef<AbortController | null>(null);
  const writes = useRef(new Map<string, AbortController>());

  const refresh = useCallback(async (visible = true) => {
    if (!base || !profileId || !key) return;
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    if (visible) {
      setSnapshot(previous => ({
        key, shows: previous?.key === key ? previous.shows : emptyShows,
        supported: previous?.key === key && previous.supported, loading: true, error: null,
      }));
    }
    try {
      const {response, payload} = await timedFetch(`${base}/api/podcasts`, controller);
      if (read.current !== controller) return;
      if (response.status === 404 || (isRecord(payload) && Array.isArray(payload.podcasts) && !Array.isArray(payload.shows))) {
        setSnapshot({key, shows: emptyShows, supported: false, loading: false, error: null});
        return;
      }
      if (!response.ok || !isRecord(payload) || !Array.isArray(payload.shows)) throw new Error(catalogError);
      // Older servers report program names and counts without stable episode IDs.
      const legacy = payload.shows.some(row => isRecord(row) && typeof row.name === 'string' && typeof row.id !== 'string');
      const shows = payload.shows.flatMap(row => showFromData(row, base, profileId));
      setSnapshot({key, shows, supported: !legacy || shows.length > 0, loading: false, error: null});
    } catch {
      if (read.current !== controller) return;
      setSnapshot(previous => ({
        key, shows: previous?.key === key ? previous.shows : emptyShows,
        supported: previous?.key === key && previous.supported, loading: false, error: catalogError,
      }));
    } finally {
      if (read.current === controller) read.current = null;
    }
  }, [base, key, profileId]);

  useEffect(() => {
    setPending(new Set());
    setRequestFailed(new Set());
    if (!enabled) return;
    void refresh();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh(false);
    });
    const requests = writes.current;
    return () => {
      read.current?.abort();
      read.current = null;
      requests.forEach(controller => controller.abort());
      requests.clear();
      subscription.remove();
    };
  }, [enabled, refresh]);

  const current = snapshot?.key === key ? snapshot : undefined;
  const shows = current?.shows ?? emptyShows;
  const hasJobs = shows.some(show => show.episodes.some(episode => episode.status === 'queued' || episode.status === 'downloading'));
  useEffect(() => {
    if (!pollJobs || !hasJobs) return;
    const timer = setInterval(() => {
      if (!read.current && AppState.currentState === 'active') void refresh(false);
    }, 5000);
    return () => clearInterval(timer);
  }, [hasJobs, pollJobs, refresh]);

  const prepare = useCallback(async (episode: PodcastEpisode) => {
    const trackId = episode.track.id;
    if (!base || !key || writes.current.has(trackId)) return;
    const controller = new AbortController();
    writes.current.set(trackId, controller);
    setPending(previous => new Set(previous).add(trackId));
    setRequestFailed(previous => {
      const next = new Set(previous);
      next.delete(trackId);
      return next;
    });
    try {
      const {response} = await timedFetch(`${base}/api/podcasts/download`, controller, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({showId: episode.showId, episodeId: episode.id}),
      });
      if (!response.ok) throw new Error(requestError);
      if (writes.current.get(trackId) !== controller) return;
      setSnapshot(previous => previous?.key === key ? {
        ...previous,
        shows: previous.shows.map(show => show.id === episode.showId
          ? {...show, episodes: show.episodes.map(item => item.id === episode.id ? {...item, status: 'queued'} : item)}
          : show),
      } : previous);
      void refresh(false);
    } catch {
      if (writes.current.get(trackId) === controller) setRequestFailed(previous => new Set(previous).add(trackId));
    } finally {
      if (writes.current.get(trackId) === controller) {
        writes.current.delete(trackId);
        setPending(previous => {
          const next = new Set(previous);
          next.delete(trackId);
          return next;
        });
      }
    }
  }, [base, key, refresh]);

  return { shows, supported: current?.supported ?? false, loading: Boolean(enabled && key && (current?.loading ?? true)),
    error: current?.error ?? null, pending, requestFailed, refresh, prepare };
}
