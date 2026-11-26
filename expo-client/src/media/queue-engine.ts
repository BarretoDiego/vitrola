import {
  normalizeArtistKey,
  smartShuffle,
  type SmartShuffleContext,
  type SmartShuffleTrackMeta,
} from './smart-shuffle.ts';

export type RepeatMode = 'off' | 'all' | 'one';

export type QueueEntry<T> = {
  readonly entryId: string;
  readonly track: T;
  readonly isManualInsertion: boolean;
  readonly isAutoplay?: boolean;
};

export type PlaybackQueueState<T> = {
  readonly entries: readonly QueueEntry<T>[];
  readonly originalOrder: readonly QueueEntry<T>[];
  readonly currentIndex: number;
  readonly shuffle: boolean;
  readonly repeat: RepeatMode;
  readonly history: readonly QueueEntry<T>[];
};

export type QueueAdvanceAction = 'play' | 'restart' | 'stop' | 'none';

export type QueueTransitionResult<T> = {
  readonly state: PlaybackQueueState<T>;
  readonly action: QueueAdvanceAction;
  readonly position?: number;
  readonly reshuffled?: boolean;
};

export type QueueRandom = () => number;
export type QueueIdFactory = () => string;

export type QueueShuffleOptions<T> = {
  random?: QueueRandom;
  pureRandom?: boolean;
  context?: SmartShuffleContext;
  seed?: number | string;
  isStarred?: (track: T) => boolean;
  getRating?: (track: T) => number;
};

export const MAX_HISTORY_ENTRIES = 100;
export const MAX_PERSISTED_QUEUE_ENTRIES = 500;

let entrySequence = 0;

export function defaultEntryId(): string {
  entrySequence += 1;
  return `q-${Date.now().toString(36)}-${entrySequence.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createQueueState<T>(options?: { shuffle?: boolean; repeat?: RepeatMode }): PlaybackQueueState<T> {
  return {
    entries: [],
    originalOrder: [],
    currentIndex: -1,
    shuffle: options?.shuffle ?? false,
    repeat: options?.repeat ?? 'off',
    history: [],
  };
}

export function currentQueueEntry<T>(state: PlaybackQueueState<T>): QueueEntry<T> | null {
  if (state.currentIndex < 0 || state.currentIndex >= state.entries.length) return null;
  return state.entries[state.currentIndex] ?? null;
}

export function upcomingQueueEntries<T>(state: PlaybackQueueState<T>): readonly QueueEntry<T>[] {
  if (state.currentIndex < 0 || state.currentIndex >= state.entries.length - 1) return [];
  return state.entries.slice(state.currentIndex + 1);
}

function appendHistory<T>(history: readonly QueueEntry<T>[], entry: QueueEntry<T> | null): readonly QueueEntry<T>[] {
  if (!entry) return history;
  const next = [...history, entry];
  return next.length > MAX_HISTORY_ENTRIES ? next.slice(next.length - MAX_HISTORY_ENTRIES) : next;
}

function resolveShuffleOptions<T>(arg?: QueueRandom | QueueShuffleOptions<T>): QueueShuffleOptions<T> {
  if (typeof arg === 'function') return { random: arg };
  return arg ?? {};
}

function extractTrackMeta<T>(entry: QueueEntry<T>): SmartShuffleTrackMeta | undefined {
  const track = entry.track;
  if (!track || typeof track !== 'object') return undefined;
  return track as SmartShuffleTrackMeta;
}

function shuffleEntries<T>(
  items: readonly QueueEntry<T>[],
  options: QueueShuffleOptions<T>,
  leadingEntry?: QueueEntry<T> | null,
): QueueEntry<T>[] {
  const leadingArtistKey = leadingEntry ? normalizeArtistKey(extractTrackMeta(leadingEntry)) : null;
  return smartShuffle(items, {
    context: options.context ?? 'collection',
    pureRandom: options.pureRandom ?? false,
    seed: options.seed,
    random: options.random,
    getMeta: extractTrackMeta,
    isStarred: options.isStarred ? (entry) => options.isStarred!(entry.track) : undefined,
    getRating: options.getRating ? (entry) => options.getRating!(entry.track) : undefined,
    leadingArtistKey,
  });
}

function shuffleAvoidingFirst<T>(
  items: readonly QueueEntry<T>[],
  avoidEntryId: string,
  options: QueueShuffleOptions<T>,
  leadingEntry?: QueueEntry<T> | null,
): QueueEntry<T>[] {
  if (items.length <= 1) return [...items];
  const shuffled = shuffleEntries(items, options, leadingEntry);
  if (shuffled.length > 1 && shuffled[0].entryId === avoidEntryId) {
    const swapIndex = shuffled.findIndex((entry, index) => index > 0 && entry.entryId !== avoidEntryId);
    if (swapIndex > 0) {
      [shuffled[0], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[0]];
    }
  }
  return shuffled;
}

function makeEntries<T>(
  tracks: readonly T[],
  isManualInsertion: boolean,
  createId: QueueIdFactory = defaultEntryId,
  isAutoplay = false,
): QueueEntry<T>[] {
  return tracks.map((track) => ({
    entryId: createId(),
    track,
    isManualInsertion,
    ...(isAutoplay ? { isAutoplay: true } : {}),
  }));
}

export function play<T>(
  state: PlaybackQueueState<T>,
  tracks: readonly T[],
  index: number,
  options?: QueueShuffleOptions<T> & { shuffle?: boolean; createId?: QueueIdFactory },
): PlaybackQueueState<T> {
  const shuffle = options?.shuffle ?? state.shuffle;
  const history = appendHistory(state.history, currentQueueEntry(state));
  if (tracks.length === 0) {
    return {
      ...state,
      entries: [],
      originalOrder: [],
      currentIndex: -1,
      shuffle,
      history,
    };
  }

  const safeIndex = Math.max(0, Math.min(tracks.length - 1, Math.trunc(index)));
  const created = makeEntries(tracks, false, options?.createId);
  const selected = created[safeIndex];

  if (shuffle) {
    const rest = created.filter((_, idx) => idx !== safeIndex);
    const shuffled = shuffleEntries(rest, options ?? {}, selected);
    return {
      ...state,
      entries: [selected, ...shuffled],
      originalOrder: created,
      currentIndex: 0,
      shuffle: true,
      history,
    };
  }

  return {
    ...state,
    entries: created,
    originalOrder: created,
    currentIndex: safeIndex,
    shuffle: false,
    history,
  };
}

export function setShuffle<T>(
  state: PlaybackQueueState<T>,
  enabled: boolean,
  randomOrOptions?: QueueRandom | QueueShuffleOptions<T>,
): PlaybackQueueState<T> {
  if (enabled === state.shuffle) return state;
  const active = currentQueueEntry(state);
  if (!active || state.entries.length === 0) {
    return { ...state, shuffle: enabled };
  }

  if (enabled) {
    const options = resolveShuffleOptions(randomOrOptions);
    const pool = state.originalOrder.length ? state.originalOrder : state.entries;
    const rest = pool.filter((entry) => entry.entryId !== active.entryId);
    const shuffled = shuffleEntries(rest, options, active);
    return {
      ...state,
      entries: [active, ...shuffled],
      originalOrder: pool,
      currentIndex: 0,
      shuffle: true,
    };
  }

  const restored = state.originalOrder.length ? [...state.originalOrder] : [...state.entries];
  let nextIndex = restored.findIndex((entry) => entry.entryId === active.entryId);
  if (nextIndex < 0) {
    restored.unshift(active);
    nextIndex = 0;
  }
  return {
    ...state,
    entries: restored,
    originalOrder: restored,
    currentIndex: nextIndex,
    shuffle: false,
  };
}

export function setRepeat<T>(state: PlaybackQueueState<T>, repeat: RepeatMode): PlaybackQueueState<T> {
  return state.repeat === repeat ? state : { ...state, repeat };
}

export function playNext<T>(
  state: PlaybackQueueState<T>,
  tracks: readonly T[],
  createId: QueueIdFactory = defaultEntryId,
): PlaybackQueueState<T> {
  if (tracks.length === 0) return state;
  const active = currentQueueEntry(state);
  if (!active) {
    const created = makeEntries(tracks, true, createId);
    return {
      ...state,
      entries: created,
      originalOrder: created,
      currentIndex: 0,
    };
  }

  const inserted = makeEntries(tracks, true, createId);
  const nextEntries = [...state.entries];
  nextEntries.splice(state.currentIndex + 1, 0, ...inserted);

  const nextOriginal = [...state.originalOrder];
  const origIdx = nextOriginal.findIndex((entry) => entry.entryId === active.entryId);
  const originalInsertAt = origIdx >= 0 ? origIdx + 1 : nextOriginal.length;
  nextOriginal.splice(originalInsertAt, 0, ...inserted);

  return {
    ...state,
    entries: nextEntries,
    originalOrder: nextOriginal,
  };
}

export function addToQueue<T>(
  state: PlaybackQueueState<T>,
  tracks: readonly T[],
  createId: QueueIdFactory = defaultEntryId,
): PlaybackQueueState<T> {
  if (tracks.length === 0) return state;
  const active = currentQueueEntry(state);
  if (!active) {
    const created = makeEntries(tracks, true, createId);
    return {
      ...state,
      entries: created,
      originalOrder: created,
      currentIndex: 0,
    };
  }

  const appended = makeEntries(tracks, true, createId);
  return {
    ...state,
    entries: [...state.entries, ...appended],
    originalOrder: [...state.originalOrder, ...appended],
  };
}

export function appendAutoplay<T>(
  state: PlaybackQueueState<T>,
  tracks: readonly T[],
  createId: QueueIdFactory = defaultEntryId,
): PlaybackQueueState<T> {
  if (tracks.length === 0) return state;
  const appended = makeEntries(tracks, false, createId, true);
  if (state.entries.length === 0) {
    return {
      ...state,
      entries: appended,
      originalOrder: appended,
      currentIndex: 0,
    };
  }
  return {
    ...state,
    entries: [...state.entries, ...appended],
    originalOrder: [...state.originalOrder, ...appended],
  };
}

export function clearHistory<T>(state: PlaybackQueueState<T>): PlaybackQueueState<T> {
  if (state.history.length === 0) return state;
  return { ...state, history: [] };
}

export function moveUpcoming<T>(
  state: PlaybackQueueState<T>,
  from: number,
  to: number,
): PlaybackQueueState<T> {
  if (
    from === to ||
    from <= state.currentIndex ||
    to <= state.currentIndex ||
    from >= state.entries.length ||
    to >= state.entries.length
  ) {
    return state;
  }

  const nextEntries = [...state.entries];
  const [moved] = nextEntries.splice(from, 1);
  nextEntries.splice(to, 0, moved);

  return {
    ...state,
    entries: nextEntries,
    originalOrder: state.shuffle ? state.originalOrder : nextEntries,
  };
}

export function removeUpcoming<T>(
  state: PlaybackQueueState<T>,
  index: number,
): PlaybackQueueState<T> {
  if (index <= state.currentIndex || index >= state.entries.length) {
    return state;
  }

  const removed = state.entries[index];
  const nextEntries = state.entries.filter((_, idx) => idx !== index);
  const nextOriginal = state.originalOrder.filter((entry) => entry.entryId !== removed.entryId);

  return {
    ...state,
    entries: nextEntries,
    originalOrder: nextOriginal,
  };
}

export function clearUpcoming<T>(state: PlaybackQueueState<T>): PlaybackQueueState<T> {
  if (state.currentIndex < 0 || state.currentIndex >= state.entries.length - 1) {
    return state;
  }

  const removedIds = new Set(state.entries.slice(state.currentIndex + 1).map((entry) => entry.entryId));
  const nextEntries = state.entries.slice(0, state.currentIndex + 1);
  const nextOriginal = state.originalOrder.filter((entry) => !removedIds.has(entry.entryId));

  return {
    ...state,
    entries: nextEntries,
    originalOrder: nextOriginal,
  };
}

export function clearQueue<T>(state: PlaybackQueueState<T>): PlaybackQueueState<T> {
  return {
    ...state,
    entries: [],
    originalOrder: [],
    currentIndex: -1,
  };
}

export function jumpTo<T>(state: PlaybackQueueState<T>, index: number): PlaybackQueueState<T> {
  if (index < 0 || index >= state.entries.length || index === state.currentIndex) {
    return state;
  }
  const history = appendHistory(state.history, currentQueueEntry(state));
  return {
    ...state,
    currentIndex: index,
    history,
  };
}

export function next<T>(
  state: PlaybackQueueState<T>,
  manual = true,
  randomOrOptions?: QueueRandom | QueueShuffleOptions<T>,
): QueueTransitionResult<T> {
  const active = currentQueueEntry(state);
  if (!active) return { state, action: 'none' };
  if (!manual) return handleTrackEnded(state, randomOrOptions);

  if (state.currentIndex + 1 < state.entries.length) {
    const history = appendHistory(state.history, active);
    return {
      state: { ...state, currentIndex: state.currentIndex + 1, history },
      action: 'play',
      position: 0,
    };
  }

  if (state.repeat === 'all') {
    if (state.entries.length === 1) {
      return { state, action: 'restart', position: 0 };
    }
    const history = appendHistory(state.history, active);
    if (state.shuffle) {
      const options = resolveShuffleOptions(randomOrOptions);
      const reshuffled = shuffleAvoidingFirst(
        state.originalOrder.length ? state.originalOrder : state.entries,
        active.entryId,
        options,
        active,
      );
      return {
        state: { ...state, entries: reshuffled, currentIndex: 0, history },
        action: 'play',
        position: 0,
        reshuffled: true,
      };
    }
    return {
      state: { ...state, currentIndex: 0, history },
      action: 'play',
      position: 0,
    };
  }

  if (state.repeat === 'one' && state.entries.length === 1) {
    return { state, action: 'restart', position: 0 };
  }

  return { state, action: 'none' };
}

export function handleTrackEnded<T>(
  state: PlaybackQueueState<T>,
  randomOrOptions?: QueueRandom | QueueShuffleOptions<T>,
): QueueTransitionResult<T> {
  const active = currentQueueEntry(state);
  if (!active) return { state, action: 'stop' };

  if (state.repeat === 'one') {
    return { state, action: 'restart', position: 0 };
  }

  if (state.currentIndex + 1 < state.entries.length) {
    const history = appendHistory(state.history, active);
    return {
      state: { ...state, currentIndex: state.currentIndex + 1, history },
      action: 'play',
      position: 0,
    };
  }

  if (state.repeat === 'all') {
    if (state.entries.length === 1) {
      return { state, action: 'restart', position: 0 };
    }
    const history = appendHistory(state.history, active);
    if (state.shuffle) {
      const options = resolveShuffleOptions(randomOrOptions);
      const reshuffled = shuffleAvoidingFirst(
        state.originalOrder.length ? state.originalOrder : state.entries,
        active.entryId,
        options,
        active,
      );
      return {
        state: { ...state, entries: reshuffled, currentIndex: 0, history },
        action: 'play',
        position: 0,
        reshuffled: true,
      };
    }
    return {
      state: { ...state, currentIndex: 0, history },
      action: 'play',
      position: 0,
    };
  }

  return { state, action: 'stop' };
}

export function previous<T>(
  state: PlaybackQueueState<T>,
  elapsedSeconds: number,
): QueueTransitionResult<T> {
  const active = currentQueueEntry(state);
  if (!active) return { state, action: 'none' };

  if (Number.isFinite(elapsedSeconds) && elapsedSeconds > 3) {
    return { state, action: 'restart', position: 0 };
  }

  if (state.currentIndex > 0) {
    const history = appendHistory(state.history, active);
    return {
      state: { ...state, currentIndex: state.currentIndex - 1, history },
      action: 'play',
      position: 0,
    };
  }

  if (state.repeat === 'all' && state.entries.length > 1) {
    const history = appendHistory(state.history, active);
    return {
      state: { ...state, currentIndex: state.entries.length - 1, history },
      action: 'play',
      position: 0,
    };
  }

  return { state, action: 'restart', position: 0 };
}

export function hasNext<T>(state: PlaybackQueueState<T>): boolean {
  if (state.currentIndex < 0 || state.entries.length === 0) return false;
  if (state.currentIndex + 1 < state.entries.length) return true;
  if (state.repeat === 'all') return true;
  if (state.repeat === 'one' && state.entries.length === 1) return true;
  return false;
}

export function hasPrevious<T>(state: PlaybackQueueState<T>, elapsedSeconds = 0): boolean {
  if (state.currentIndex < 0 || state.entries.length === 0) return false;
  return state.currentIndex > 0 || state.repeat === 'all' || (Number.isFinite(elapsedSeconds) && elapsedSeconds > 3);
}

export function syncCurrentIndex<T>(state: PlaybackQueueState<T>, index: number): PlaybackQueueState<T> {
  if (index < 0 || index >= state.entries.length || index === state.currentIndex) return state;
  const history = appendHistory(state.history, currentQueueEntry(state));
  return {
    ...state,
    currentIndex: index,
    history,
  };
}

export function hydrateQueueState<T>(input: {
  entries: readonly QueueEntry<T>[];
  originalOrder?: readonly QueueEntry<T>[];
  currentIndex: number;
  shuffle?: boolean;
  repeat?: RepeatMode;
  history?: readonly QueueEntry<T>[];
}): PlaybackQueueState<T> {
  const entries = input.entries.slice(0, MAX_PERSISTED_QUEUE_ENTRIES);
  const history = (input.history ?? []).slice(-MAX_HISTORY_ENTRIES);
  if (entries.length === 0) {
    return { ...createQueueState({ shuffle: input.shuffle, repeat: input.repeat }), history };
  }
  const safeIndex = Math.max(0, Math.min(entries.length - 1, Math.trunc(input.currentIndex)));
  const validOriginal = input.originalOrder?.length
    ? input.originalOrder.slice(0, MAX_PERSISTED_QUEUE_ENTRIES)
    : entries;
  return {
    entries,
    originalOrder: validOriginal,
    currentIndex: safeIndex,
    shuffle: Boolean(input.shuffle),
    repeat: input.repeat === 'all' || input.repeat === 'one' ? input.repeat : 'off',
    history,
  };
}
