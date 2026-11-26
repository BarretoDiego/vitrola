import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addToQueue,
  appendAutoplay,
  clearHistory,
  clearQueue,
  clearUpcoming,
  createQueueState,
  currentQueueEntry,
  handleTrackEnded,
  hasNext,
  hasPrevious,
  hydrateQueueState,
  jumpTo,
  moveUpcoming,
  next,
  play,
  playNext,
  previous,
  removeUpcoming,
  setRepeat,
  setShuffle,
} from './queue-engine.ts';

type Track = { id: string; title: string };

function seqIds() {
  let n = 0;
  return () => `e-${++n}`;
}

function fixedRandom(values: number[]) {
  let i = 0;
  return () => values[i++ % values.length];
}

const tracks: Track[] = [
  { id: 't1', title: 'Track 1' },
  { id: 't2', title: 'Track 2' },
  { id: 't3', title: 'Track 3' },
  { id: 't4', title: 'Track 4' },
  { id: 't5', title: 'Track 5' },
];

test('play creates unique entryIds even for duplicate tracks and respects index', () => {
  const duplicates = [tracks[0], tracks[1], tracks[0]];
  const state = play(createQueueState<Track>(), duplicates, 2, { createId: seqIds() });
  assert.equal(state.currentIndex, 2);
  assert.equal(state.entries.length, 3);
  assert.equal(new Set(state.entries.map((e) => e.entryId)).size, 3);
  assert.equal(state.entries[0].entryId !== state.entries[2].entryId, true);
  assert.equal(currentQueueEntry(state)?.entryId, 'e-3');
});

test('play respects shuffle=true by pinning clicked track at index 0 and preserving originalOrder', () => {
  const state = play(createQueueState<Track>({ shuffle: true }), tracks, 2, {
    createId: seqIds(),
    random: fixedRandom([0.1, 0.9, 0.4, 0.2]),
  });
  assert.equal(state.shuffle, true);
  assert.equal(state.currentIndex, 0);
  assert.equal(state.entries[0].track.id, 't3');
  assert.deepEqual(state.originalOrder.map((e) => e.track.id), ['t1', 't2', 't3', 't4', 't5']);
  assert.equal(new Set(state.entries.map((e) => e.entryId)).size, 5);
});

test('setShuffle OFF->ON preserves current entry (even duplicate!) and ON->OFF restores originalOrder', () => {
  const duplicates = [tracks[0], tracks[1], tracks[0], tracks[2]];
  let state = play(createQueueState<Track>(), duplicates, 2, { createId: seqIds() });
  const playingEntryId = currentQueueEntry(state)?.entryId;
  assert.equal(playingEntryId, 'e-3');

  state = setShuffle(state, true, fixedRandom([0.2, 0.8, 0.1]));
  assert.equal(state.shuffle, true);
  assert.equal(state.currentIndex, 0);
  assert.equal(state.entries[0].entryId, playingEntryId);
  assert.equal(state.entries.length, 4);

  state = setShuffle(state, false);
  assert.equal(state.shuffle, false);
  assert.deepEqual(state.entries.map((e) => e.entryId), ['e-1', 'e-2', 'e-3', 'e-4']);
  assert.equal(state.currentIndex, 2);
  assert.equal(currentQueueEntry(state)?.entryId, playingEntryId);
});

test('playNext inserts immediately after currentIndex even when shuffle is ON and preserves it on unshuffle', () => {
  const idGen = seqIds();
  let state = play(createQueueState<Track>(), tracks.slice(0, 3), 1, { createId: idGen });
  state = setShuffle(state, true, fixedRandom([0.1, 0.9]));
  const currentId = currentQueueEntry(state)!.entryId;

  const inserted: Track = { id: 'tx', title: 'Next Up' };
  state = playNext(state, [inserted], idGen);
  assert.equal(state.entries[state.currentIndex].entryId, currentId);
  assert.equal(state.entries[state.currentIndex + 1].track.id, 'tx');
  assert.equal(state.entries[state.currentIndex + 1].isManualInsertion, true);

  const unshuffled = setShuffle(state, false);
  assert.equal(unshuffled.entries[unshuffled.currentIndex].entryId, currentId);
  assert.equal(unshuffled.entries[unshuffled.currentIndex + 1].track.id, 'tx');
});

test('addToQueue appends to end of entries and originalOrder', () => {
  const idGen = seqIds();
  let state = play(createQueueState<Track>(), tracks.slice(0, 2), 0, { createId: idGen });
  state = setShuffle(state, true, fixedRandom([0.3]));
  state = addToQueue(state, [tracks[4]], idGen);
  assert.equal(state.entries[state.entries.length - 1].track.id, 't5');
  assert.equal(state.entries[state.entries.length - 1].isManualInsertion, true);
  assert.equal(state.originalOrder[state.originalOrder.length - 1].track.id, 't5');
});

test('removeUpcoming while shuffled removes entry from BOTH entries and originalOrder (fixes syncOriginalOrder bug)', () => {
  const idGen = seqIds();
  let state = play(createQueueState<Track>(), tracks.slice(0, 4), 0, { createId: idGen });
  state = setShuffle(state, true, fixedRandom([0.2, 0.7, 0.4]));
  const victim = state.entries[2];

  state = removeUpcoming(state, 2);
  assert.equal(state.entries.some((e) => e.entryId === victim.entryId), false);
  assert.equal(state.originalOrder.some((e) => e.entryId === victim.entryId), false);

  const restored = setShuffle(state, false);
  assert.equal(restored.entries.length, 3);
  assert.equal(restored.entries.some((e) => e.entryId === victim.entryId), false);
});

test('moveUpcoming reorders entries and keeps originalOrder intact when shuffled vs synced when unshuffled', () => {
  const idGen = seqIds();
  let state = play(createQueueState<Track>(), tracks.slice(0, 4), 0, { createId: idGen });
  // Unshuffled move
  state = moveUpcoming(state, 3, 1);
  assert.deepEqual(state.entries.map((e) => e.track.id), ['t1', 't4', 't2', 't3']);
  assert.deepEqual(state.originalOrder.map((e) => e.track.id), ['t1', 't4', 't2', 't3']);

  // Shuffled move does not corrupt originalOrder
  state = setShuffle(state, true, fixedRandom([0.1, 0.8, 0.3]));
  const origBefore = state.originalOrder.map((e) => e.entryId);
  const movedEntry = state.entries[3];
  state = moveUpcoming(state, 3, 1);
  assert.equal(state.entries[1].entryId, movedEntry.entryId);
  assert.deepEqual(state.originalOrder.map((e) => e.entryId), origBefore);
});

test('clearUpcoming removes only index > currentIndex and keeps current and prior entries', () => {
  let state = play(createQueueState<Track>(), tracks, 2, { createId: seqIds() });
  state = clearUpcoming(state);
  assert.deepEqual(state.entries.map((e) => e.track.id), ['t1', 't2', 't3']);
  assert.deepEqual(state.originalOrder.map((e) => e.track.id), ['t1', 't2', 't3']);
  assert.equal(state.currentIndex, 2);
});

test('next(manual=true) skips even in repeat=one, and restarts when queue has 1 track', () => {
  let state = setRepeat(play(createQueueState<Track>(), tracks.slice(0, 3), 0, { createId: seqIds() }), 'one');
  const res1 = next(state, true);
  assert.equal(res1.action, 'play');
  assert.equal(res1.state.currentIndex, 1);

  // At end of multi-track queue in repeat=one, manual next is no-op
  const atEnd = jumpTo(res1.state, 2);
  assert.equal(hasNext(atEnd), false);
  assert.equal(next(atEnd, true).action, 'none');

  // Single-track queue in repeat=one restarts on manual next
  const single = setRepeat(play(createQueueState<Track>(), [tracks[0]], 0, { createId: seqIds() }), 'one');
  assert.equal(hasNext(single), true);
  const resSingle = next(single, true);
  assert.equal(resSingle.action, 'restart');
  assert.equal(resSingle.position, 0);
});

test('handleTrackEnded repeats current in repeat=one and stops at end in repeat=off', () => {
  const repOne = setRepeat(play(createQueueState<Track>(), tracks.slice(0, 2), 0, { createId: seqIds() }), 'one');
  const endedOne = handleTrackEnded(repOne);
  assert.equal(endedOne.action, 'restart');
  assert.equal(endedOne.state.currentIndex, 0);

  const repOffEnd = play(createQueueState<Track>(), tracks.slice(0, 2), 1, { createId: seqIds() });
  const endedOff = handleTrackEnded(repOffEnd);
  assert.equal(endedOff.action, 'stop');
});

test('handleTrackEnded in repeat=all + shuffle wraps and avoids repeating last track first', () => {
  const base = play(createQueueState<Track>({ repeat: 'all' }), tracks.slice(0, 3), 0, { createId: seqIds() });
  const shuffled = setShuffle(base, true, fixedRandom([0.1, 0.2]));
  const atLast = jumpTo(shuffled, 2);
  const lastEntryId = currentQueueEntry(atLast)!.entryId;

  // Even with random always returning 0 (worst case), avoid repeating lastEntryId at index 0.
  const wrapped = handleTrackEnded(atLast, () => 0);
  assert.equal(wrapped.action, 'play');
  assert.equal(wrapped.reshuffled, true);
  assert.equal(wrapped.state.currentIndex, 0);
  assert.notEqual(wrapped.state.entries[0].entryId, lastEntryId);
});

test('previous restarts current track if elapsed > 3s, otherwise moves back or wraps in repeat=all', () => {
  let state = play(createQueueState<Track>(), tracks.slice(0, 3), 1, { createId: seqIds() });
  const restart = previous(state, 3.1);
  assert.equal(restart.action, 'restart');
  assert.equal(restart.position, 0);
  assert.equal(restart.state.currentIndex, 1);

  const back = previous(state, 2.5);
  assert.equal(back.action, 'play');
  assert.equal(back.state.currentIndex, 0);

  // At index 0 with repeat=off: restarts
  const atZeroOff = previous(back.state, 1);
  assert.equal(atZeroOff.action, 'restart');
  assert.equal(atZeroOff.state.currentIndex, 0);

  // At index 0 with repeat=all: wraps to last
  const atZeroAll = previous(setRepeat(back.state, 'all'), 1);
  assert.equal(atZeroAll.action, 'play');
  assert.equal(atZeroAll.state.currentIndex, 2);
  assert.equal(hasPrevious(back.state, 4), true);
  assert.equal(hasPrevious(back.state, 1), false);
  assert.equal(hasPrevious(setRepeat(back.state, 'all'), 1), true);
});

test('clearQueue preserves shuffle/repeat and hydrateQueueState clamps index safely', () => {
  const populated = play(createQueueState<Track>({ shuffle: true, repeat: 'all' }), tracks, 1, { createId: seqIds() });
  const cleared = clearQueue(populated);
  assert.equal(cleared.entries.length, 0);
  assert.equal(cleared.currentIndex, -1);
  assert.equal(cleared.shuffle, true);
  assert.equal(cleared.repeat, 'all');

  const hydrated = hydrateQueueState({
    entries: populated.entries,
    originalOrder: populated.originalOrder,
    currentIndex: 99,
    shuffle: true,
    repeat: 'one',
  });
  assert.equal(hydrated.currentIndex, populated.entries.length - 1);
  assert.equal(hydrated.repeat, 'one');
});

test('queue-engine integrates smartShuffle (anti-artist & disliked tail) and autoplay/history helpers', () => {
  type RichTrack = { id: string; title: string; artistId: string; userRating?: number };
  const pool: RichTrack[] = [
    { id: '1', title: 'A1', artistId: 'A' },
    { id: '2', title: 'A2', artistId: 'A' },
    { id: '3', title: 'B1', artistId: 'B' },
    { id: '4', title: 'B2', artistId: 'B' },
    { id: '5', title: 'C1', artistId: 'C' },
    { id: '6', title: 'Disliked', artistId: 'D', userRating: 1 },
  ];

  let state = play(createQueueState<RichTrack>(), pool, 0, {
    shuffle: true,
    seed: 11,
    context: 'collection',
    createId: seqIds(),
  });
  assert.equal(state.entries[0].track.id, '1');
  assert.equal(state.entries[state.entries.length - 1].track.id, '6');

  // Autoplay appends marked entries and history tracks transitions + clearHistory resets it
  state = appendAutoplay(state, [{ id: 'auto1', title: 'Auto 1', artistId: 'E' }], seqIds());
  assert.equal(state.entries[state.entries.length - 1].isAutoplay, true);

  const stepped = next(state, true);
  assert.equal(stepped.state.history.length, 1);
  assert.equal(stepped.state.history[0].track.id, '1');
  assert.equal(clearHistory(stepped.state).history.length, 0);
});
