import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPreset, defaultEqualizer, eqPresets, sanitizeEqualizer, setBandGain, toNativeEqualizer } from './equalizer.ts';

test('toNativeEqualizer uses shelves at the ends and peaking bands in between', () => {
  const native = toNativeEqualizer({ enabled: true, preset: 'bass', gains: [...eqPresets.bass.gains] });
  assert.equal(native.bands.length, 10);
  assert.equal(native.bands[0][0], 1);
  assert.equal(native.bands[9][0], 2);
  assert.ok(native.bands.slice(1, 9).every((band) => band[0] === 0));
});

test('toNativeEqualizer lowers the preamp by the largest boost to avoid clipping', () => {
  const native = toNativeEqualizer({ enabled: true, preset: 'custom', gains: [0, 0, 0, 0, 0, 0, 0, 0, 7.5, 3] });
  assert.equal(native.preampDb, -7.5);
});

test('a flat curve is bypassed even when the equalizer is on', () => {
  assert.equal(toNativeEqualizer({ ...defaultEqualizer, enabled: true }).enabled, false);
});

test('editing a band switches to custom and clamps to ±12 dB', () => {
  const edited = setBandGain(applyPreset(defaultEqualizer, 'rock'), 3, 40);
  assert.equal(edited.preset, 'custom');
  assert.equal(edited.gains[3], 12);
});

test('sanitizeEqualizer rejects malformed stored values', () => {
  assert.deepEqual(sanitizeEqualizer({ enabled: 'yes', gains: [1, 2] }).gains, defaultEqualizer.gains);
  assert.equal(sanitizeEqualizer({ enabled: true, preset: 'vocal', gains: eqPresets.vocal.gains }).preset, 'vocal');
});
