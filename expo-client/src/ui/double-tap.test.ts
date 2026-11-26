import assert from 'node:assert/strict';
import test from 'node:test';
import { isDoubleTap } from './double-tap.ts';

test('only a quick pair of nearby taps activates the artwork action', () => {
  const first = { x: 90, y: 120, time: 500 };
  assert.ok(isDoubleTap(first, { x: 100, y: 132, time: 740 }));
  assert.equal(isDoubleTap(first, { x: 130, y: 120, time: 740 }), false);
  assert.equal(isDoubleTap(first, { x: 90, y: 120, time: 800 }), false);
  assert.equal(isDoubleTap(null, first), false);
});
