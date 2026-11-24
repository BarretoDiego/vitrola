/**
 * Podcast episodes live inside the folder Navidrome scans (`<library>/Podcasts/<show>/...`), so the
 * server reports them as ordinary songs and its `.m3u8` podcast playlists as ordinary playlists.
 * This is the single rule the client uses to keep them out of every music surface
 * (Início, Biblioteca, Busca, counts, playlists); podcasts only appear in the Podcasts section.
 *
 * Kept free of React/Expo imports so it can be tested with `npm test`.
 */

type Tagged = {
  path?: string;
  genre?: string;
  genres?: ReadonlyArray<{ name?: string }>;
  type?: string;
  mediaType?: string;
};

const isPodcastGenre = (value?: string) => /^podcasts?$/i.test(value?.trim() ?? '');

/** True for a file inside the library's top-level `Podcasts` folder (paths are relative to the library root). */
export function isPodcastPath(path?: string) {
  const parts = (path ?? '').replace(/\\/g, '/').split('/').filter(Boolean);
  return parts.length > 1 && /^podcasts$/i.test(parts[0]);
}

export function isPodcastSong(song: Tagged) {
  return isPodcastPath(song.path)
    || song.type === 'podcast' || song.mediaType === 'podcast'
    || isPodcastGenre(song.genre) || (song.genres ?? []).some(genre => isPodcastGenre(genre.name));
}

/** Albums only expose genres (no path), so this catches the tagged case; songs are always checked by path. */
export function isPodcastAlbum(album: Pick<Tagged, 'genre' | 'genres'>) {
  return isPodcastGenre(album.genre) || (album.genres ?? []).some(genre => isPodcastGenre(genre.name));
}

export function musicOnly<T extends Tagged>(songs: readonly T[]): T[] {
  return songs.filter(song => !isPodcastSong(song));
}

/**
 * A playlist made only of podcast episodes (e.g. an imported `playlists/<show>.m3u8`) is a podcast
 * playlist. Mixed playlists stay, minus their episodes. Empty playlists stay as they are.
 */
export function musicPlaylist<T extends Tagged>(entries: readonly T[]): { entries: T[]; podcastOnly: boolean } {
  const music = musicOnly(entries);
  return { entries: music, podcastOnly: entries.length > 0 && music.length === 0 };
}
