import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateReplayGain, dbToLinear, isSequentialAlbumContext } from './replay-gain.ts';

test('calculateReplayGain returns unity gain when mode is off or tags are missing', () => {
  const off = calculateReplayGain({ trackGain: -7.5, albumGain: -6.0 }, 'off');
  assert.equal(off.applied, false);
  assert.equal(off.linearGain, 1);
  assert.equal(off.source, 'none');

  const missing = calculateReplayGain(undefined, 'auto');
  assert.equal(missing.applied, false);
  assert.equal(missing.linearGain, 1);
});

test('calculateReplayGain auto mode picks albumGain for sequential album and trackGain for shuffle/playlist', () => {
  const tags = { trackGain: -8.0, albumGain: -5.0, trackPeak: 0.98, albumPeak: 0.99 };

  const seq = calculateReplayGain(tags, 'auto', { isSequentialAlbum: true, shuffle: false });
  assert.equal(seq.applied, true);
  assert.equal(seq.source, 'album');
  assert.equal(seq.gainDb, -5.0);
  assert.ok(Math.abs(seq.linearGain - dbToLinear(-5.0)) < 0.001);

  const shuffled = calculateReplayGain(tags, 'auto', { isSequentialAlbum: true, shuffle: true });
  assert.equal(shuffled.source, 'track');
  assert.equal(shuffled.gainDb, -8.0);
  assert.ok(Math.abs(shuffled.linearGain - dbToLinear(-8.0)) < 0.001);

  const playlist = calculateReplayGain(tags, 'auto', { isSequentialAlbum: false, shuffle: false });
  assert.equal(playlist.source, 'track');
  assert.equal(playlist.gainDb, -8.0);
});

test('calculateReplayGain applies anti-clipping peak limiter and respects <= 1.0 volume ceiling', () => {
  // Positive gain +6 dB with peak 0.8 would push peak to 1.6 -> peak limiter caps to 1/0.8 = 1.25,
  // then ceiling caps to 1.0 when maxLinearGain=1.0, or 1.25 when maxLinearGain=2.0.
  const tags = { trackGain: 6.0, trackPeak: 0.8 };

  const withHeadroom = calculateReplayGain(tags, 'track', { maxLinearGain: 2.0 });
  assert.equal(withHeadroom.peakLimited, true);
  assert.ok(Math.abs(withHeadroom.linearGain - 1.25) < 0.0001);

  const cappedForPlayer = calculateReplayGain(tags, 'track', { maxLinearGain: 1.0 });
  assert.equal(cappedForPlayer.peakLimited, true);
  assert.equal(cappedForPlayer.linearGain, 1.0);

  // Negative gain with hot inter-sample peak > 1.0 (e.g. peak 1.4, -1 dB -> 0.891 > 1/1.4=0.714)
  const hotMaster = calculateReplayGain({ trackGain: -1.0, trackPeak: 1.4 }, 'track');
  assert.equal(hotMaster.peakLimited, true);
  assert.ok(Math.abs(hotMaster.linearGain - (1 / 1.4)) < 0.0001);
});

test('calculateReplayGain falls back gracefully when preferred tag is missing', () => {
  const onlyAlbum = calculateReplayGain({ albumGain: -4.5 }, 'track');
  assert.equal(onlyAlbum.applied, true);
  assert.equal(onlyAlbum.source, 'album');

  const onlyFallback = calculateReplayGain({ fallbackGain: -3.0 }, 'album');
  assert.equal(onlyFallback.applied, true);
  assert.equal(onlyFallback.source, 'fallback');
});

test('isSequentialAlbumContext detects ordered album playback vs mixed playlist or shuffle', () => {
  const album = [
    { albumId: 'alb-1', discNumber: 1, trackNumber: 1 },
    { albumId: 'alb-1', discNumber: 1, trackNumber: 2 },
    { albumId: 'alb-1', discNumber: 1, trackNumber: 3 },
  ];
  assert.equal(isSequentialAlbumContext(album, 0, false), true);
  assert.equal(isSequentialAlbumContext(album, 1, false), true);
  assert.equal(isSequentialAlbumContext(album, 1, true), false);

  const mixed = [
    { albumId: 'alb-1', trackNumber: 1 },
    { albumId: 'alb-2', trackNumber: 5 },
    { albumId: 'alb-3', trackNumber: 2 },
  ];
  assert.equal(isSequentialAlbumContext(mixed, 1, false), false);
});
