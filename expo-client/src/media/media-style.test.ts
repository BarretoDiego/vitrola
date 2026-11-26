import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mediaStyleForYear, resolveMediaStyle } from './media-style.ts';

test('mediaStyleForYear maps each era to its dominant format', () => {
  assert.equal(mediaStyleForYear(1959), 'vinyl');
  assert.equal(mediaStyleForYear(1982), 'vinyl');
  assert.equal(mediaStyleForYear(1983), 'cassette');
  assert.equal(mediaStyleForYear(1991), 'cassette');
  assert.equal(mediaStyleForYear(1997), 'cd');
  assert.equal(mediaStyleForYear(2004), 'usb');
  assert.equal(mediaStyleForYear(2008), 'ipod');
  assert.equal(mediaStyleForYear(2017), 'cover');
});

test('mediaStyleForYear falls back to cover art without a usable year', () => {
  assert.equal(mediaStyleForYear(undefined), 'cover');
  assert.equal(mediaStyleForYear(0), 'cover');
  assert.equal(mediaStyleForYear(Number.NaN), 'cover');
});

test('resolveMediaStyle keeps manual choices and only resolves auto', () => {
  assert.equal(resolveMediaStyle('cd', 1970), 'cd');
  assert.equal(resolveMediaStyle('sleeve', 2020), 'sleeve');
  assert.equal(resolveMediaStyle('auto', 1975), 'vinyl');
});
