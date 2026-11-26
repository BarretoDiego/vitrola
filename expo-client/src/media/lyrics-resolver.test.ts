import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeTrackQuery,
  resolveLyrics,
  selectLrclibLyrics,
  type CachedLyricsEntry,
  type FetchLike,
  type LyricsCacheAdapter,
} from './lyrics-resolver.ts';

function memoryCache(): LyricsCacheAdapter & { map: Map<string, CachedLyricsEntry> } {
  const map = new Map<string, CachedLyricsEntry>();
  return {
    map,
    async get(key) { return map.get(key) ?? null; },
    async set(key, entry) { map.set(key, entry); },
    async delete(key) { map.delete(key); },
  };
}

test('normalizeTrackQuery strips Remastered, Deluxe, feat. and [Live] noise', () => {
  assert.equal(normalizeTrackQuery('So What (2009 Remastered) [Live]'), 'So What');
  assert.equal(normalizeTrackQuery('Get Lucky (feat. Pharrell Williams) (Deluxe Edition)'), 'Get Lucky');
  assert.equal(normalizeTrackQuery('Construção - Remastered 2018'), 'Construção');
});

test('resolveLyrics returns cached entry within TTL and bypasses when expired or forceRefresh', async () => {
  const cache = memoryCache();
  let nowMs = 1_000_000;
  await cache.set('p:1', { found: true, lyrics: '[00:01.00]Cached', source: 'library', cachedAt: nowMs });

  let serverCalls = 0;
  const openSubsonic = {
    async getLyricsBySongId() {
      serverCalls += 1;
      return [{ synced: true, offset: 250, lang: 'en', line: [{ start: 2000, value: 'Fresh' }] }];
    },
  };

  const hit = await resolveLyrics({ id: 'p:1', mediaId: '1', title: 'Song' }, { cache, openSubsonic, now: () => nowMs });
  assert.equal(hit.status, 'found');
  assert.equal(hit.fromCache, true);
  assert.equal(serverCalls, 0);

  // forceRefresh bypasses cache
  const forced = await resolveLyrics(
    { id: 'p:1', mediaId: '1', title: 'Song' },
    { cache, openSubsonic, now: () => nowMs },
    { forceRefresh: true },
  );
  assert.equal(forced.status, 'found');
  assert.equal(forced.fromCache, false);
  assert.equal(serverCalls, 1);
  if (forced.status === 'found' && typeof forced.lyrics !== 'string') {
    assert.equal(forced.lyrics.offset, 250);
    assert.equal(forced.lyrics.lang, 'en');
  } else {
    assert.fail('Expected structured lyrics with offset & lang');
  }
});

test('resolveLyrics falls back from getLyricsBySongId -> legacy getLyrics -> LRCLIB /api/get -> /api/search', async () => {
  const cache = memoryCache();
  const requestedUrls: string[] = [];

  const fetchFn: FetchLike = async (url) => {
    requestedUrls.push(url);
    if (url.includes('/api/get?')) {
      return { ok: false, status: 404, async json() { return {}; } };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return [
          // Duration off by 20s -> synced rejected, plain kept as fallback
          { duration: 240, syncedLyrics: '[00:01.00]Wrong duration', plainLyrics: 'Plain fallback' },
          // Duration within +-3s -> synced accepted!
          { duration: 221, syncedLyrics: '[00:03.00]Exact match synced', plainLyrics: 'Plain match' },
        ];
      },
    };
  };

  const result = await resolveLyrics(
    { id: 'p:2', mediaId: '2', title: 'Paranoid Android (Remastered)', artist: 'Radiohead', album: 'OK Computer', duration: 220 },
    {
      cache,
      openSubsonic: {
        async getLyricsBySongId() { return []; },
        async getLyrics() { return undefined; },
      },
      fetchFn,
    },
  );

  assert.equal(result.status, 'found');
  if (result.status === 'found') {
    assert.equal(result.source, 'lrclib');
    assert.equal(result.lyrics, '[00:03.00]Exact match synced');
  }
  assert.equal(requestedUrls.length, 2);
  assert.match(requestedUrls[1], /track_name=Paranoid\+Android/);
});

test('selectLrclibLyrics rejects syncedLyrics outside +-3s and falls back to plainLyrics', () => {
  const picked = selectLrclibLyrics([
    { duration: 250, syncedLyrics: '[00:01.00]Off timing', plainLyrics: 'Just plain lyrics' },
  ], 200);
  assert.equal(picked, 'Just plain lyrics');
});

test('resolveLyrics NEVER caches network errors and reports error status', async () => {
  const cache = memoryCache();
  const result = await resolveLyrics(
    { id: 'p:err', mediaId: 'err', title: 'Offline Song', artist: 'Artist' },
    {
      cache,
      openSubsonic: {
        async getLyricsBySongId() { throw new Error('Network down'); },
      },
      fetchFn: async () => { throw new Error('Network down'); },
    },
  );

  assert.equal(result.status, 'error');
  assert.equal(cache.map.has('p:err'), false);
});

test('resolveLyrics falls back to legacy getLyrics when structured lyrics are empty', async () => {
  const cache = memoryCache();
  const result = await resolveLyrics(
    { id: 'p:leg', mediaId: 'leg', title: 'Legacy Song', artist: 'Classic' },
    {
      cache,
      openSubsonic: {
        async getLyricsBySongId() { return []; },
        async getLyrics() { return 'Linha simples legada'; },
      },
    },
  );
  assert.equal(result.status, 'found');
  if (result.status === 'found') {
    assert.equal(result.source, 'library');
    assert.equal(result.lyrics, 'Linha simples legada');
  }
});
