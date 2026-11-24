import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPodcastAlbum, isPodcastPath, isPodcastSong, musicOnly, musicPlaylist } from './podcast-filter.ts';

test('path starting with Podcasts/ is a podcast, in any casing or separator', () => {
  assert.equal(isPodcastPath('Podcasts/Nerdcast/ep-01.mp3'), true);
  assert.equal(isPodcastPath('podcasts/Show/ep.mp3'), true);
  assert.equal(isPodcastPath('PODCASTS\\Show\\ep.mp3'), true);
});

test('music paths are not podcasts', () => {
  assert.equal(isPodcastPath('Radiohead/OK Computer/01 Airbag.flac'), false);
  assert.equal(isPodcastPath('Podcasts'), false);
  assert.equal(isPodcastPath('Rock/Podcasts/01.flac'), false);
  assert.equal(isPodcastPath('Podcasts.Anthology/Disc 1/01.flac'), false);
  assert.equal(isPodcastPath('Artist/Podcasts of Love/01.flac'), false);
  assert.equal(isPodcastPath(undefined), false);
});

test('genre Podcast, mediaType and type also mark a song as podcast', () => {
  assert.equal(isPodcastSong({ genre: 'Podcast' }), true);
  assert.equal(isPodcastSong({ genre: ' podcasts ' }), true);
  assert.equal(isPodcastSong({ genres: [{ name: 'Rock' }, { name: 'Podcast' }] }), true);
  assert.equal(isPodcastSong({ mediaType: 'podcast' }), true);
  assert.equal(isPodcastSong({ type: 'podcast' }), true);
  assert.equal(isPodcastSong({ path: 'Podcasts/X/y.mp3', genre: 'Rock' }), true);
  assert.equal(isPodcastSong({ path: 'A/B/c.flac', genre: 'Rock', mediaType: 'song' }), false);
  assert.equal(isPodcastSong({ genre: 'Podcast Rock' }), false);
});

test('musicOnly drops podcast songs and keeps order', () => {
  const songs = [{ id: 1, path: 'A/a.flac' }, { id: 2, path: 'Podcasts/S/e.mp3' }, { id: 3, genre: 'Podcast' }, { id: 4, path: 'B/b.flac' }];
  assert.deepEqual(musicOnly(songs).map(song => song.id), [1, 4]);
});

test('podcast-only playlists are flagged, mixed ones keep their music', () => {
  assert.deepEqual(musicPlaylist([{ path: 'Podcasts/S/1.mp3' }, { path: 'Podcasts/S/2.mp3' }]), { entries: [], podcastOnly: true });
  const mixed = musicPlaylist([{ path: 'Podcasts/S/1.mp3' }, { path: 'A/a.flac' }]);
  assert.equal(mixed.podcastOnly, false);
  assert.equal(mixed.entries.length, 1);
  assert.deepEqual(musicPlaylist([]), { entries: [], podcastOnly: false });
});

test('albums are filtered only by genre because the server sends no path for them', () => {
  assert.equal(isPodcastAlbum({ genre: 'Podcast' }), true);
  assert.equal(isPodcastAlbum({ genres: [{ name: 'podcast' }] }), true);
  assert.equal(isPodcastAlbum({ genre: 'Jazz' }), false);
});
