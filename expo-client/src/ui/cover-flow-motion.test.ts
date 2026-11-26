import assert from 'node:assert/strict';
import test from 'node:test';
import { coverDimensions, coverIndex } from './cover-flow-motion.ts';

test('covers settle at the closest item without selecting past either end', () => {
  const { pitch } = coverDimensions(800, 220, false);
  assert.equal(coverIndex(-pitch, pitch, 12), 0);
  assert.equal(coverIndex(pitch * 3.48, pitch, 12), 3);
  assert.equal(coverIndex(pitch * 3.52, pitch, 12), 4);
  assert.equal(coverIndex(pitch * 20, pitch, 12), 11);
});

test('reflections fit the stage and reduced motion gives the flat cards their full width', () => {
  const perspective = coverDimensions(720, 214, false);
  assert.ok(perspective.side * 1.23 <= 214);
  assert.ok(perspective.pitch < perspective.side / 2);
  const still = coverDimensions(720, 214, true);
  assert.ok(still.pitch > still.side);
});
