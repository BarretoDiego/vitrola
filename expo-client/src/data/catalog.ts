import { useCallback, useEffect, useRef, useState } from 'react';
import type { Album, AlbumInfo2, AlbumListType, Artist, ArtistInfo2, OpenSubsonicClient, Playlist, Song } from '../../opensubsonic';
import type { MediaTrack } from '../media';
import { useDiscoteca } from '.';
import { coverSizes, friendlyError, toRadio, toTrack, type Profile } from './library';
import { isPodcastAlbum, musicOnly, musicPlaylist } from './podcast-filter';

/**
 * On-demand reads from the OpenSubsonic server. Every screen asks only for what it shows
 * (getAlbumList2, getArtists, getArtist, getAlbum, search3, getPlaylists...) and shares an
 * in-memory cache; covers are cached on disk by expo-image (see Artwork).
 */

const freshMs = 3 * 60_000;
type Entry = { value?: unknown; at: number; promise?: Promise<unknown> };
const cache = new Map<string, Entry>();

function cachedValue<T>(key: string | null): T | undefined {
  const entry = key ? cache.get(key) : undefined;
  return entry && 'value' in entry ? entry.value as T : undefined;
}

function fetchCached<T>(key: string, load: () => Promise<T>, force: boolean): Promise<T> {
  const entry = cache.get(key);
  if (!force && entry?.promise) return entry.promise as Promise<T>;
  if (!force && entry && 'value' in entry && Date.now() - entry.at < freshMs) return Promise.resolve(entry.value as T);
  const promise = load().then(value => {
    cache.set(key, { value, at: Date.now() });
    return value;
  }, error => {
    const previous = cache.get(key);
    cache.set(key, previous && 'value' in previous ? { value: previous.value, at: previous.at } : { at: 0 });
    throw error;
  });
  cache.set(key, { ...(entry && 'value' in entry ? { value: entry.value } : {}), at: entry?.at ?? 0, promise });
  return promise;
}

/** Drops everything cached for a profile (pull to refresh, reconnect). */
export function invalidateCatalog() {
  cache.clear();
  pagedCache.clear();
}

/** Drops cached playlists and single-playlist details after CRUD mutations. */
export function invalidatePlaylistCaches(playlistId?: string) {
  for (const key of cache.keys()) {
    if (key.includes(':playlists') || (playlistId && key.includes(`:playlist:${playlistId}`))) {
      cache.delete(key);
    }
  }
}

/** Drops cached starred catalog after likes change. */
export function invalidateStarredCache() {
  for (const key of cache.keys()) {
    if (key.includes(':starred2')) cache.delete(key);
  }
}

export type Query<T> = {
  data: T | undefined;
  loading: boolean;
  error: string | null;
  reload: () => void;
};

export function useQuery<T>(key: string | null, load: (client: OpenSubsonicClient, profile: Profile) => Promise<T>, enabled = true): Query<T> {
  const { client, profile, epoch } = useDiscoteca();
  const full = enabled && key && client && profile ? `${profile.id}:${epoch}:${key}` : null;
  const loader = useRef(load);
  loader.current = load;
  const [state, setState] = useState<{ key: string | null; data?: T; error: string | null; loading: boolean }>({ key: null, error: null, loading: false });
  const [attempt, setAttempt] = useState(0);
  const forced = useRef(false);

  useEffect(() => {
    if (!full || !client || !profile) {
      setState({ key: full, error: null, loading: false });
      return;
    }
    let live = true;
    const hit = cachedValue<T>(full);
    const force = forced.current;
    forced.current = false;
    setState(previous => ({ key: full, data: hit ?? (previous.key === full ? previous.data : undefined), error: null, loading: true }));
    fetchCached(full, () => loader.current(client, profile), force).then(data => {
      if (live) setState({ key: full, data, error: null, loading: false });
    }, cause => {
      if (live) setState(previous => ({ key: full, data: previous.key === full ? previous.data : undefined, error: friendlyError(cause), loading: false }));
    });
    return () => { live = false; };
  }, [attempt, client, full, profile]);

  const reload = useCallback(() => {
    forced.current = true;
    setAttempt(value => value + 1);
  }, []);

  const hit = cachedValue<T>(full);
  const current = state.key === full ? state : undefined;
  return {
    data: current?.data ?? hit,
    loading: !!full && (current ? current.loading : hit === undefined),
    error: current?.error ?? null,
    reload,
  };
}

type Page<T> = { items: T[]; raw: number };
type PagedState<T> = { items: T[]; offset: number; done: boolean };
const pagedCache = new Map<string, PagedState<unknown>>();

export type Paged<T> = {
  items: T[];
  loading: boolean;
  done: boolean;
  error: string | null;
  loadMore: () => void;
  reload: () => void;
};

/** Infinite list: fetches the next page when the list asks for it (onEndReached). */
export function usePaged<T extends { id: string }>(
  key: string | null,
  pageSize: number,
  fetchPage: (client: OpenSubsonicClient, profile: Profile, offset: number, size: number) => Promise<Page<T>>,
): Paged<T> {
  const { client, profile, epoch } = useDiscoteca();
  const full = key && client && profile ? `${profile.id}:${epoch}:${key}` : null;
  const fetcher = useRef(fetchPage);
  fetcher.current = fetchPage;
  const [state, setState] = useState<PagedState<T> & { key: string | null; loading: boolean; error: string | null }>(() => {
    const seeded = full ? pagedCache.get(full) as PagedState<T> | undefined : undefined;
    return { key: full, items: seeded?.items ?? [], offset: seeded?.offset ?? 0, done: seeded?.done ?? false, loading: false, error: null };
  });
  const busy = useRef<string | null>(null);
  const current = state.key === full ? state : null;

  const load = useCallback((from: PagedState<T>, target: string) => {
    if (!client || !profile || busy.current === target || from.done) return;
    busy.current = target;
    setState(previous => previous.key === target ? { ...previous, loading: true, error: null } : { key: target, ...from, loading: true, error: null });
    fetcher.current(client, profile, from.offset, pageSize).then(page => {
      const known = new Set(from.items.map(item => item.id));
      const next: PagedState<T> = {
        items: [...from.items, ...page.items.filter(item => !known.has(item.id))],
        offset: from.offset + page.raw,
        done: page.raw < pageSize,
      };
      pagedCache.set(target, next);
      if (busy.current === target) busy.current = null;
      setState(previous => previous.key === target ? { key: target, ...next, loading: false, error: null } : previous);
    }, cause => {
      if (busy.current === target) busy.current = null;
      setState(previous => previous.key === target ? { ...previous, loading: false, error: friendlyError(cause) } : previous);
    });
  }, [client, pageSize, profile]);

  useEffect(() => {
    busy.current = null;
    if (!full) {
      setState({ key: null, items: [], offset: 0, done: false, loading: false, error: null });
      return;
    }
    const seeded = pagedCache.get(full) as PagedState<T> | undefined;
    const start = seeded ?? { items: [], offset: 0, done: false };
    setState({ key: full, ...start, loading: false, error: null });
    if (!seeded) load(start, full);
  }, [full, load]);

  const loadMore = useCallback(() => {
    if (full && current) load(current, full);
  }, [current, full, load]);

  const reload = useCallback(() => {
    if (!full) return;
    pagedCache.delete(full);
    busy.current = null;
    const start = { items: [], offset: 0, done: false };
    setState({ key: full, ...start, loading: false, error: null });
    load(start, full);
  }, [full, load]);

  return {
    items: current?.items ?? [], loading: !current || current.loading, done: current?.done ?? false,
    error: current?.error ?? null, loadMore, reload,
  };
}

export function byYear(a: Album, b: Album) {
  return (a.year ?? Infinity) - (b.year ?? Infinity) || a.name.localeCompare(b.name, 'pt-BR');
}

function orderTracks(tracks: MediaTrack[]) {
  return [...tracks].sort((a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.trackNumber ?? 0) - (b.trackNumber ?? 0));
}

export const shelfTitles: Record<'recent' | 'newest' | 'frequent' | 'random', string> = {
  recent: 'Tocados recentemente',
  newest: 'Adicionados recentemente',
  frequent: 'Mais tocados',
  random: 'Descubra',
};

export function useAlbumShelf(type: AlbumListType) {
  return useQuery(`shelf:${type}`, async client => (await client.getAlbumList(type, 20)).filter(album => !isPodcastAlbum(album)));
}

export function useAlbumPages(type: AlbumListType, genre?: string) {
  return usePaged<Album>(genre ? `albums:genre:${genre}` : `albums:${type}`, 60, async (client, _profile, offset, size) => {
    const albums = await client.getAlbumList(genre ? 'byGenre' : type, size, offset, genre);
    return { items: albums.filter(album => !isPodcastAlbum(album)), raw: albums.length };
  });
}

export function useSongPages() {
  return usePaged<MediaTrack>('songs', 100, async (client, profile, offset, size) => {
    const songs = await client.getSongsPage(offset, size);
    const items = musicOnly(songs.filter(song => !song.isVideo)).map(song => toTrack(song, profile, client));
    return { items, raw: songs.length };
  });
}

export function useArtists() {
  return useQuery('artists', client => client.getArtists());
}

export function useGenres() {
  return useQuery('genres', async client => {
    const unique = new Map((await client.getGenres())
      .filter(genre => typeof genre.value === 'string' && genre.value.trim())
      .map(genre => [genre.value, genre]));
    return [...unique.values()].sort((a, b) => a.value.localeCompare(b.value, 'pt-BR'));
  });
}

export type AlbumDetails = { album: Album; tracks: MediaTrack[] };

export function useAlbum(id: string) {
  return useQuery<AlbumDetails>(`album:${id}`, async (client, profile) => {
    const album = await client.getAlbum(id);
    return { album, tracks: orderTracks(musicOnly(album.song ?? []).map(song => toTrack(song, profile, client))) };
  });
}

export type ArtistDetails = { artist: Artist; albums: Album[] };

export function useArtist(id: string) {
  return useQuery<ArtistDetails>(`artist:${id}`, async client => {
    const artist = await client.getArtist(id);
    return { artist, albums: [...(artist.album ?? [])].sort(byYear) };
  });
}

export type SearchResults = { artists: Artist[]; albums: Album[]; songs: MediaTrack[] };

export function useSearch(query: string) {
  const text = query.trim();
  return useQuery<SearchResults>(text ? `search:${text.toLocaleLowerCase('pt-BR')}` : null, async (client, profile) => {
    const result = await client.search(text, { artistCount: 8, albumCount: 12, songCount: 30 });
    return {
      artists: result.artists,
      albums: result.albums.filter(album => !isPodcastAlbum(album)),
      songs: musicOnly(result.songs.filter(song => !song.isVideo)).map(song => toTrack(song, profile, client)),
    };
  });
}

export type PlaylistSummary = { id: string; name: string; comment?: string; coverArt?: string; songCount: number };

/** Music playlists only: podcast playlists (e.g. imported .m3u8 of episodes) are dropped, counts exclude episodes. */
export function usePlaylists() {
  return useQuery<PlaylistSummary[]>('playlists', async client => {
    const summaries = await client.getPlaylists();
    const result: PlaylistSummary[] = [];
    for (let offset = 0; offset < summaries.length; offset += 4) {
      const batch = summaries.slice(offset, offset + 4);
      const details = await Promise.all(batch.map(item => item.songCount === 0 ? item : client.getPlaylist(item.id).catch(() => item)));
      details.forEach((detail, index) => {
        const base = batch[index];
        const { entries, podcastOnly } = detail.entry ? musicPlaylist(detail.entry) : { entries: [], podcastOnly: false };
        if (podcastOnly) return;
        result.push({
          id: base.id, name: base.name, comment: base.comment, coverArt: detail.coverArt ?? base.coverArt,
          songCount: detail.entry ? entries.length : base.songCount ?? 0,
        });
      });
    }
    return result;
  });
}

export type PlaylistDetails = { playlist: Playlist; tracks: MediaTrack[] };

export function usePlaylist(id: string) {
  return useQuery<PlaylistDetails>(`playlist:${id}`, async (client, profile) => {
    const playlist = await client.getPlaylist(id);
    return { playlist, tracks: musicPlaylist(playlist.entry ?? []).entries.map(song => toTrack(song, profile, client)) };
  });
}

export function useRadios() {
  return useQuery('radios', async (client, profile) => (await client.getRadioStations()).map(station => toRadio(station, profile)));
}

export type StarredCatalog = {
  songs: MediaTrack[];
  albums: Album[];
  artists: Artist[];
};

export function useStarred() {
  return useQuery<StarredCatalog>('starred2', async (client, profile) => {
    const data = await client.getStarred2();
    return {
      songs: musicOnly(data.songs.filter(song => !song.isVideo)).map(song => toTrack(song, profile, client)),
      albums: data.albums.filter(album => !isPodcastAlbum(album)),
      artists: data.artists,
    };
  });
}

export function useArtistInfo(id: string | undefined) {
  return useQuery<ArtistInfo2>(id ? `artistInfo2:${id}` : null, client => client.getArtistInfo2(id!, 10), Boolean(id));
}

export function useAlbumInfo(id: string | undefined) {
  return useQuery<AlbumInfo2>(id ? `albumInfo2:${id}` : null, client => client.getAlbumInfo2(id!), Boolean(id));
}

export type PodcastChannelView = { id: string; title: string; coverArt?: string; episodes: MediaTrack[] };

/** Podcasts that live inside the Navidrome/OpenSubsonic server (not the homelab downloader). */
export function useServerPodcasts(enabled: boolean) {
  return useQuery<PodcastChannelView[]>('podcasts', async (client, profile) => {
    const channels = await client.getPodcasts();
    return channels.map(channel => ({
      id: channel.id,
      title: channel.title,
      coverArt: channel.coverArt,
      episodes: (channel.episode ?? []).flatMap((episode) => {
        const playable: Song = { ...episode, id: episode.streamId ?? episode.id, album: channel.title, coverArt: episode.coverArt ?? channel.coverArt };
        const track = toTrack(playable, profile, client, 'podcast');
        return [episode.status && episode.status !== 'completed' ? { ...track, source: undefined, download: undefined } : track];
      }),
    }));
  }, enabled);
}

/** Every track of an artist (albums in the order given), loading up to 4 albums at a time. */
export async function loadArtistTracks(client: OpenSubsonicClient, profile: Profile, albums: readonly Album[]): Promise<MediaTrack[]> {
  const result: MediaTrack[][] = [];
  for (let offset = 0; offset < albums.length; offset += 4) {
    result.push(...await Promise.all(albums.slice(offset, offset + 4).map(async album => {
      const details = await fetchCached(`${profile.id}:x:album:${album.id}`, async () => {
        const full = await client.getAlbum(album.id);
        return orderTracks(musicOnly(full.song ?? []).map(song => toTrack(song, profile, client)));
      }, false);
      return details;
    })));
  }
  return result.flat();
}

/** Cover URL builder bound to the active session. */
export function useCoverUri() {
  const { client } = useDiscoteca();
  return useCallback((id: string | undefined, size: number = coverSizes.thumb) => id && client ? client.getCoverArtUrl(id, size) : undefined, [client]);
}
