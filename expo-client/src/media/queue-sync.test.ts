import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatResumeBanner,
  parseRemotePlayQueue,
  reconcileRemotePlayQueue,
  type RemotePlayQueueSnapshot,
} from './queue-sync.ts';

const sampleSongs = [
  { id: 's1', title: 'So What', artist: 'Miles Davis', duration: 562 },
  { id: 's2', title: 'Freddie Freeloader', artist: 'Miles Davis', duration: 586 },
  { id: 's1', title: 'So What', artist: 'Miles Davis', duration: 562 },
];

test('parseRemotePlayQueue parses index-based queue preserving duplicate currentIndex', () => {
  const snap = parseRemotePlayQueue({
    entry: sampleSongs,
    currentIndex: 2,
    position: 134_200,
    changed: '2026-11-24T12:00:00.000Z',
    changedBy: 'Vitrola-Mac',
  });
  assert.ok(snap);
  assert.equal(snap.songs.length, 3);
  assert.equal(snap.currentIndex, 2);
  assert.equal(snap.positionMs, 134_200);
  assert.equal(snap.changedBy, 'Vitrola-Mac');
  assert.equal(snap.changed, Date.parse('2026-11-24T12:00:00.000Z'));
});

test('parseRemotePlayQueue falls back to legacy playQueue using current song ID', () => {
  const snap = parseRemotePlayQueue({
    entry: sampleSongs.slice(0, 2),
    current: 's2',
    position: 45_000,
    changed: 1_795_572_000_000,
    changedBy: 'Vitrola-Web',
  });
  assert.ok(snap);
  assert.equal(snap.currentIndex, 1);
  assert.equal(snap.positionMs, 45_000);
});

test('reconcileRemotePlayQueue only offers banner when changed > localChanged and changedBy !== thisDeviceName', () => {
  const remote: RemotePlayQueueSnapshot = {
    songs: sampleSongs.slice(0, 2),
    currentIndex: 0,
    positionMs: 134_000,
    changed: 2_000_000,
    changedBy: 'Vitrola-Mac',
  };

  // Newer from another device -> offers banner
  const offer = reconcileRemotePlayQueue(remote, {
    localChanged: 1_000_000,
    thisDeviceName: 'Vitrola-Android',
  });
  assert.ok(offer);
  assert.equal(offer.deviceLabel, 'Vitrola-Mac');
  assert.equal(offer.currentSong.id, 's1');
  assert.equal(offer.positionSeconds, 134);

  const banner = formatResumeBanner(offer);
  assert.equal(banner.title, 'Retomar de Vitrola-Mac?');
  assert.equal(banner.subtitle, 'So What · Miles Davis (2:14)');

  // Same device (case-insensitive) -> null
  assert.equal(
    reconcileRemotePlayQueue(remote, {
      localChanged: 1_000_000,
      thisDeviceName: 'vitrola-mac ',
    }),
    null,
  );

  // Older or equal timestamp -> null
  assert.equal(
    reconcileRemotePlayQueue(remote, {
      localChanged: 2_000_000,
      thisDeviceName: 'Vitrola-Android',
    }),
    null,
  );
  assert.equal(
    reconcileRemotePlayQueue(remote, {
      localChanged: 3_000_000,
      thisDeviceName: 'Vitrola-Android',
    }),
    null,
  );

  // Already dismissed timestamp -> null
  assert.equal(
    reconcileRemotePlayQueue(remote, {
      localChanged: 1_000_000,
      thisDeviceName: 'Vitrola-Android',
      dismissedChangedAt: 2_000_000,
    }),
    null,
  );
});
