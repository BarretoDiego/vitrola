import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AnnotationStore, type AnnotationApi } from './annotations.ts';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('toggleStar applies optimistically at 0ms and persists on success', async () => {
  const store = new AnnotationStore();
  const calls: Array<{ type: string; id: string; value: boolean | number }> = [];
  const api: AnnotationApi = {
    async setStarred(id, starred) { calls.push({ type: 'star', id, value: starred }); },
    async setRating(id, rating) { calls.push({ type: 'rating', id, value: rating }); },
  };

  const pending = store.toggleStar('song-1', { starred: undefined, userRating: 0 }, api);
  // Optimistic state must be reflected immediately before await
  assert.equal(store.isStarred('song-1', undefined), true);
  const result = await pending;
  assert.equal(result.ok, true);
  assert.equal(result.starred, true);
  assert.deepEqual(calls, [{ type: 'star', id: 'song-1', value: true }]);
});

test('toggleStar rolls back cleanly when server request fails', async () => {
  const store = new AnnotationStore();
  const api: AnnotationApi = {
    async setStarred() { throw new Error('Servidor indisponível'); },
    async setRating() {},
  };

  const pending = store.toggleStar('song-2', { starred: undefined, userRating: 0 }, api);
  assert.equal(store.isStarred('song-2', undefined), true);

  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.starred, false);
  assert.match(result.error ?? '', /indisponível/i);
  assert.equal(store.isStarred('song-2', undefined), false);
});

test('mutual exclusion: starring clears rating===1 and setting rating===1 unstars', async () => {
  const store = new AnnotationStore();
  const calls: string[] = [];
  const api: AnnotationApi = {
    async setStarred(_id, starred) { calls.push(`star:${starred}`); },
    async setRating(_id, rating) { calls.push(`rating:${rating}`); },
  };

  // Track starts with rating 1 ("Sugerir menos")
  const r1 = await store.toggleStar('song-3', { starred: undefined, userRating: 1 }, api);
  assert.equal(r1.ok, true);
  assert.equal(r1.starred, true);
  assert.equal(r1.rating, 0);
  assert.deepEqual(calls, ['star:true', 'rating:0']);

  calls.length = 0;
  // Now setting rating=1 must unstar the track
  const r2 = await store.setRating('song-3', 1, { starred: '2026-01-01', userRating: 0 }, api);
  assert.equal(r2.ok, true);
  assert.equal(r2.starred, false);
  assert.equal(r2.rating, 1);
  assert.deepEqual(calls, ['star:false', 'rating:1']);
});

test('coalescing rapid taps skips superseded intermediate network calls', async () => {
  const store = new AnnotationStore();
  const firstCall = deferred<void>();
  const sent: boolean[] = [];

  const api: AnnotationApi = {
    async setStarred(_id, starred) {
      sent.push(starred);
      if (sent.length === 1) await firstCall.promise;
    },
    async setRating() {},
  };

  // Tap 1: false -> true (starts firstCall)
  const p1 = store.toggleStar('song-4', { starred: false }, api);
  assert.equal(store.isStarred('song-4', false), true);
  // Tap 2: true -> false (queued)
  const p2 = store.toggleStar('song-4', { starred: false }, api);
  assert.equal(store.isStarred('song-4', false), false);
  // Tap 3: false -> true (coalesces over tap 2; final desired === true === lastSent after firstCall!)
  const p3 = store.toggleStar('song-4', { starred: false }, api);
  assert.equal(store.isStarred('song-4', false), true);

  firstCall.resolve();
  const results = await Promise.all([p1, p2, p3]);
  assert.equal(results.every((r) => r.ok && r.starred), true);
  // Only ONE network call needed because tap 3 matches tap 1!
  assert.deepEqual(sent, [true]);
});

test('reconcileStarred updates server truth while preserving in-flight mutations', async () => {
  const store = new AnnotationStore();
  const gate = deferred<void>();
  const api: AnnotationApi = {
    async setStarred() { await gate.promise; },
    async setRating() {},
  };

  const inflight = store.toggleStar('song-a', { starred: false }, api);
  assert.equal(store.isStarred('song-a', false), true);

  // Server snapshot doesn't have song-a yet, but has song-b
  store.reconcileStarred(['song-b']);
  assert.equal(store.isStarred('song-a', false), true); // preserved because in-flight!
  assert.equal(store.isStarred('song-b', false), true);
  assert.equal(store.isStarred('song-c', '2025-01-01'), false); // reconciled to server truth

  gate.resolve();
  await inflight;
  assert.equal(store.isStarred('song-a', false), true);
});
