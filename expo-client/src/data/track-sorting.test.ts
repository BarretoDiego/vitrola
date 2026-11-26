import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultDirectionForSort, sortTracks, toggleTrackSort, type SortableTrack } from './track-sorting.ts';

const sample: SortableTrack[] = [
  { id: '1', title: 'Época 10', artist: 'Caetano Veloso', album: 'Transa', duration: 240, year: 1972, playCount: 12, created: '2026-01-10T10:00:00Z', starred: '2026-02-01T10:00:00Z' },
  { id: '2', title: 'Água de Beber', artist: 'Antônio Carlos Jobim', album: 'Wave', duration: 150, year: 1967, playCount: 0, created: '2026-03-05T10:00:00Z' },
  { id: '3', title: 'Época 2', artist: 'Chico Buarque', album: 'Construção', duration: 310, year: 1971, playCount: 35, created: '2025-12-01T10:00:00Z', starred: '2026-04-01T10:00:00Z' },
  { id: '4', title: 'Sem Metadados', artist: undefined, album: undefined, duration: undefined, year: undefined, playCount: undefined, created: undefined },
];

test('pt-BR collation sorts accents and numeric segments naturally', () => {
  const sorted = sortTracks(sample, { field: 'title', direction: 'asc' });
  assert.deepEqual(sorted.map((t) => t.title), ['Água de Beber', 'Época 2', 'Época 10', 'Sem Metadados']);

  const desc = sortTracks(sample, { field: 'title', direction: 'desc' });
  assert.deepEqual(desc.map((t) => t.title), ['Sem Metadados', 'Época 10', 'Época 2', 'Água de Beber']);
});

test('missing values always stay at the end in both asc and desc directions', () => {
  for (const field of ['artist', 'album', 'duration', 'year', 'playCount', 'added'] as const) {
    const asc = sortTracks(sample, { field, direction: 'asc' });
    const desc = sortTracks(sample, { field, direction: 'desc' });
    assert.equal(asc[asc.length - 1].id, '4', `${field} asc must keep missing last`);
    assert.equal(desc[desc.length - 1].id, '4', `${field} desc must keep missing last`);
  }
});

test('duration, year, playCount and added sort accurately', () => {
  assert.deepEqual(sortTracks(sample, { field: 'duration', direction: 'desc' }).map((t) => t.id), ['3', '1', '2', '4']);
  assert.deepEqual(sortTracks(sample, { field: 'year', direction: 'asc' }).map((t) => t.id), ['2', '3', '1', '4']);
  assert.deepEqual(sortTracks(sample, { field: 'playCount', direction: 'desc' }).map((t) => t.id), ['3', '1', '2', '4']);
  assert.deepEqual(sortTracks(sample, { field: 'added', direction: 'desc' }).map((t) => t.id), ['2', '1', '3', '4']);
});

test('starred sort supports live overlay callback and keeps starred first in desc', () => {
  const overlay = new Set(['2']);
  const sorted = sortTracks(sample, { field: 'starred', direction: 'desc' }, {
    isStarred: (t) => overlay.has(t.id),
  });
  assert.equal(sorted[0].id, '2');
});

test('default sort preserves order in asc and reverses in desc; toggleTrackSort flips direction', () => {
  assert.deepEqual(sortTracks(sample, { field: 'default', direction: 'asc' }).map((t) => t.id), ['1', '2', '3', '4']);
  assert.deepEqual(sortTracks(sample, { field: 'default', direction: 'desc' }).map((t) => t.id), ['4', '3', '2', '1']);

  assert.equal(defaultDirectionForSort('title'), 'asc');
  assert.equal(defaultDirectionForSort('starred'), 'desc');

  const s1 = toggleTrackSort({ field: 'default', direction: 'asc' }, 'duration');
  assert.deepEqual(s1, { field: 'duration', direction: 'desc' });
  const s2 = toggleTrackSort(s1, 'duration');
  assert.deepEqual(s2, { field: 'duration', direction: 'asc' });
});
