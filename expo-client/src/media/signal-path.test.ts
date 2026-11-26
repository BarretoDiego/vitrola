import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSignalPath } from './signal-path.ts';

test('buildSignalPath returns bitPerfect tier and FLAC 24/96 badge for raw Hi-Res FLAC without DSP', () => {
  const path = buildSignalPath(
    { kind: 'song', codec: 'flac', bitDepth: 24, samplingRate: 96000, channelCount: 2 },
    { isOfflinePlayback: false, isAdaptivePlayback: false },
  );
  assert.equal(path.tier, 'bitPerfect');
  assert.equal(path.badge, 'FLAC 24/96');
  assert.deepEqual(path.nodes.map((n) => n.stage), ['source', 'transport', 'processing', 'output']);
  assert.match(path.nodes[0].detail, /24-bit/);
  assert.match(path.nodes[0].detail, /96 kHz/);
});

test('buildSignalPath returns enhanced tier when ReplayGain or PEQ is active on lossless track', () => {
  const path = buildSignalPath(
    { kind: 'song', codec: 'flac', bitDepth: 16, samplingRate: 44100 },
    { replayGainDb: -6.4, activePeqProfileName: 'HD 600' },
  );
  assert.equal(path.tier, 'enhanced');
  assert.equal(path.badge, 'FLAC 16/44.1');
  assert.match(path.nodes[2].detail, /ReplayGain -6\.4 dB/);
  assert.match(path.nodes[2].detail, /PEQ HD 600/);
});

test('buildSignalPath returns adaptive tier and Adaptativo badge for adaptive stream', () => {
  const path = buildSignalPath(
    { kind: 'song', codec: 'flac', bitDepth: 24, samplingRate: 96000 },
    { isAdaptivePlayback: true },
  );
  assert.equal(path.tier, 'adaptive');
  assert.equal(path.badge, 'Adaptativo');
  assert.match(path.nodes[1].detail, /adaptativo/i);
});

test('buildSignalPath marks offline playback clearly', () => {
  const losslessOffline = buildSignalPath(
    { kind: 'song', codec: 'flac', bitDepth: 24, samplingRate: 96000 },
    { isOfflinePlayback: true },
  );
  assert.equal(losslessOffline.tier, 'bitPerfect');
  assert.equal(losslessOffline.badge, 'FLAC 24/96 · Offline');
  assert.match(losslessOffline.nodes[1].detail, /offline/i);

  const genericOffline = buildSignalPath({ kind: 'song', codec: 'mp3' }, { isOfflinePlayback: true });
  assert.equal(genericOffline.badge, 'Offline');
});
