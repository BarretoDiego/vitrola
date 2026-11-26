import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeededRandom, smartShuffle } from './smart-shuffle.ts';

type DemoTrack = {
  id: string;
  title: string;
  artistId: string;
  artist: string;
  starred?: string;
  userRating?: number;
};

function makeTracks(): DemoTrack[] {
  return [
    { id: 'a1', title: 'A1', artistId: 'art-a', artist: 'Artist A' },
    { id: 'a2', title: 'A2', artistId: 'art-a', artist: 'Artist A' },
    { id: 'a3', title: 'A3', artistId: 'art-a', artist: 'Artist A' },
    { id: 'b1', title: 'B1', artistId: 'art-b', artist: 'Artist B' },
    { id: 'b2', title: 'B2', artistId: 'art-b', artist: 'Artist B' },
    { id: 'b3', title: 'B3', artistId: 'art-b', artist: 'Artist B' },
    { id: 'c1', title: 'C1', artistId: 'art-c', artist: 'Artist C' },
    { id: 'c2', title: 'C2', artistId: 'art-c', artist: 'Artist C' },
    { id: 'c3', title: 'C3', artistId: 'art-c', artist: 'Artist C' },
    { id: 'd1', title: 'D1', artistId: 'art-d', artist: 'Artist D' },
  ];
}

test('smartShuffle enforces anti-consecutive artist spacing k=2 when enough artists exist', () => {
  const pool = makeTracks();
  for (let seed = 1; seed <= 20; seed++) {
    const shuffled = smartShuffle(pool, { seed, artistWindow: 2 });
    assert.equal(shuffled.length, pool.length);
    for (let i = 1; i < shuffled.length; i++) {
      assert.notEqual(shuffled[i].artistId, shuffled[i - 1].artistId, `seed=${seed} repeated artist at ${i}`);
      if (i >= 2) {
        assert.notEqual(shuffled[i].artistId, shuffled[i - 2].artistId, `seed=${seed} violated k=2 window at ${i}`);
      }
    }
  }
});

test('smartShuffle relaxes cleanly on single-artist album without dropping tracks', () => {
  const singleArtist: DemoTrack[] = [
    { id: '1', title: 'One', artistId: 'miles', artist: 'Miles Davis' },
    { id: '2', title: 'Two', artistId: 'miles', artist: 'Miles Davis' },
    { id: '3', title: 'Three', artistId: 'miles', artist: 'Miles Davis' },
  ];
  const shuffled = smartShuffle(singleArtist, { seed: 42, context: 'collection' });
  assert.equal(shuffled.length, 3);
  assert.deepEqual(shuffled.map((t) => t.id).sort(), ['1', '2', '3']);
});

test('smartShuffle excludes rating===1 in library/discovery and moves rating===1 to end in collection', () => {
  const tracks: DemoTrack[] = [
    { id: 'ok1', title: 'Ok 1', artistId: 'a', artist: 'A' },
    { id: 'bad1', title: 'Bad 1', artistId: 'b', artist: 'B', userRating: 1 },
    { id: 'ok2', title: 'Ok 2', artistId: 'c', artist: 'C' },
    { id: 'bad2', title: 'Bad 2', artistId: 'd', artist: 'D', userRating: 1 },
    { id: 'ok3', title: 'Ok 3', artistId: 'e', artist: 'E' },
  ];

  const libResult = smartShuffle(tracks, { context: 'library', seed: 7 });
  assert.equal(libResult.length, 3);
  assert.equal(libResult.some((t) => t.userRating === 1), false);

  const discoveryResult = smartShuffle(tracks, { context: 'discovery', seed: 7 });
  assert.equal(discoveryResult.length, 3);
  assert.equal(discoveryResult.some((t) => t.userRating === 1), false);

  const colResult = smartShuffle(tracks, { context: 'collection', seed: 7 });
  assert.equal(colResult.length, 5);
  assert.deepEqual(colResult.slice(3).map((t) => t.userRating), [1, 1]);
});

test('smartShuffle boosts starred and rating>=4 tracks (1.6x weight) towards the front statistically', () => {
  const tracks: DemoTrack[] = [];
  for (let i = 0; i < 10; i++) {
    tracks.push({
      id: `fav-${i}`,
      title: `Fav ${i}`,
      artistId: `art-fav-${i}`,
      artist: `Fav Artist ${i}`,
      starred: i < 5 ? '2026-01-01T00:00:00Z' : undefined,
      userRating: i >= 5 ? 5 : 0,
    });
  }
  for (let i = 0; i < 10; i++) {
    tracks.push({
      id: `reg-${i}`,
      title: `Reg ${i}`,
      artistId: `art-reg-${i}`,
      artist: `Reg Artist ${i}`,
    });
  }

  let favTopHalf = 0;
  const trials = 200;
  for (let seed = 1; seed <= trials; seed++) {
    const out = smartShuffle(tracks, { seed, artistWindow: 2, favoriteWeight: 1.6 });
    const top10 = out.slice(0, 10);
    favTopHalf += top10.filter((t) => t.id.startsWith('fav-')).length;
  }
  const avgFavInTop10 = favTopHalf / trials;
  // Without weighting expected is 5.0; with 1.6x weight it should clearly exceed 5.4.
  assert.ok(avgFavInTop10 > 5.4, `expected favorites bias > 5.4 in top 10, got ${avgFavInTop10.toFixed(2)}`);
});

test('smartShuffle is deterministic with a seed and pureRandom keeps disliked tracks in place', () => {
  const tracks: DemoTrack[] = [
    { id: '1', title: '1', artistId: 'a', artist: 'A', userRating: 1 },
    { id: '2', title: '2', artistId: 'b', artist: 'B' },
    { id: '3', title: '3', artistId: 'c', artist: 'C' },
    { id: '4', title: '4', artistId: 'd', artist: 'D' },
  ];

  const run1 = smartShuffle(tracks, { seed: 'vitrola-seed', context: 'collection' });
  const run2 = smartShuffle(tracks, { seed: 'vitrola-seed', context: 'collection' });
  assert.deepEqual(run1.map((t) => t.id), run2.map((t) => t.id));

  const pure = smartShuffle(tracks, { seed: 'vitrola-seed', pureRandom: true, context: 'library' });
  assert.equal(pure.length, 4);
  assert.equal(pure.some((t) => t.id === '1'), true);

  const prngA = createSeededRandom(12345);
  const prngB = createSeededRandom(12345);
  assert.equal(prngA(), prngB());
});
