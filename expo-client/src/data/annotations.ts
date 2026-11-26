export type AnnotationOverlay = {
  starred?: boolean;
  rating?: number;
};

export type AnnotationBase = {
  starred?: boolean | string;
  userRating?: number;
};

export type AnnotationApi = {
  setStarred(mediaId: string, starred: boolean): Promise<void>;
  setRating(mediaId: string, rating: number): Promise<void>;
};

export type AnnotationMutationResult = {
  ok: boolean;
  starred: boolean;
  rating: number;
  error?: string;
};

type SyncChannel = {
  baseline: { starred: boolean; rating: number };
  desired: { starred: boolean; rating: number };
  lastSent: { starred: boolean; rating: number };
  running: boolean;
  generation: number;
  waiters: Array<{ generation: number; resolve: (result: AnnotationMutationResult) => void }>;
};

const defaultErrorMessage = 'Não foi possível salvar a curtida. Confira a conexão.';

function normalizeBaseStarred(value?: boolean | string): boolean {
  return typeof value === 'string' ? value.length > 0 : Boolean(value);
}

function normalizeRating(value?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(5, Math.round(value)));
}

export class AnnotationStore {
  private overlays = new Map<string, AnnotationOverlay>();
  private serverStarredIds: Set<string> | null = null;
  private channels = new Map<string, SyncChannel>();
  private listeners = new Set<() => void>();
  private version = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getVersion = (): number => this.version;

  getOverlay(mediaId: string): AnnotationOverlay | undefined {
    return this.overlays.get(mediaId);
  }

  isInFlight(mediaId: string): boolean {
    return Boolean(this.channels.get(mediaId)?.running);
  }

  isStarred(mediaId: string | undefined, baseStarred?: boolean | string): boolean {
    if (!mediaId) return normalizeBaseStarred(baseStarred);
    const overlay = this.overlays.get(mediaId);
    if (overlay && overlay.starred !== undefined) return overlay.starred;
    if (this.serverStarredIds !== null) return this.serverStarredIds.has(mediaId);
    return normalizeBaseStarred(baseStarred);
  }

  getRating(mediaId: string | undefined, baseRating?: number): number {
    if (!mediaId) return normalizeRating(baseRating);
    const overlay = this.overlays.get(mediaId);
    if (overlay && overlay.rating !== undefined) return overlay.rating;
    return normalizeRating(baseRating);
  }

  toggleStar(mediaId: string, base: AnnotationBase, api: AnnotationApi): Promise<AnnotationMutationResult> {
    const currentStarred = this.isStarred(mediaId, base.starred);
    const currentRating = this.getRating(mediaId, base.userRating);
    const nextStarred = !currentStarred;
    // Mutual exclusion: liking a track marked "Suggest less" (rating === 1) clears rating to 0.
    const nextRating = nextStarred && currentRating === 1 ? 0 : currentRating;
    return this.enqueueMutation(mediaId, { starred: currentStarred, rating: currentRating }, { starred: nextStarred, rating: nextRating }, api);
  }

  setRating(mediaId: string, rating: number, base: AnnotationBase, api: AnnotationApi): Promise<AnnotationMutationResult> {
    const currentStarred = this.isStarred(mediaId, base.starred);
    const currentRating = this.getRating(mediaId, base.userRating);
    const clamped = normalizeRating(rating);
    // Mutual exclusion: setting rating = 1 ("Suggest less") removes like.
    const nextStarred = clamped === 1 ? false : currentStarred;
    return this.enqueueMutation(mediaId, { starred: currentStarred, rating: currentRating }, { starred: nextStarred, rating: clamped }, api);
  }

  reconcileStarred(starredIds: Iterable<string>): void {
    const nextSet = new Set(starredIds);
    this.serverStarredIds = nextSet;
    let changed = true;

    for (const [mediaId, overlay] of this.overlays.entries()) {
      const channel = this.channels.get(mediaId);
      if (channel?.running) continue;
      const serverValue = nextSet.has(mediaId);
      if (overlay.starred !== undefined) {
        if (overlay.rating !== undefined) {
          this.overlays.set(mediaId, { ...overlay, starred: serverValue });
        } else {
          this.overlays.delete(mediaId);
        }
      }
    }

    if (changed) this.notify();
  }

  clear(): void {
    this.overlays.clear();
    this.serverStarredIds = null;
    this.channels.clear();
    this.notify();
  }

  private enqueueMutation(
    mediaId: string,
    current: { starred: boolean; rating: number },
    desired: { starred: boolean; rating: number },
    api: AnnotationApi,
  ): Promise<AnnotationMutationResult> {
    let channel = this.channels.get(mediaId);
    if (!channel) {
      channel = {
        baseline: { ...current },
        desired: { ...desired },
        lastSent: { ...current },
        running: false,
        generation: 0,
        waiters: [],
      };
      this.channels.set(mediaId, channel);
    } else {
      channel.desired = { ...desired };
    }

    channel.generation += 1;
    const myGeneration = channel.generation;

    // Apply optimistic state immediately (0 ms latency).
    this.overlays.set(mediaId, { starred: desired.starred, rating: desired.rating });
    this.notify();

    return new Promise<AnnotationMutationResult>((resolve) => {
      channel!.waiters.push({ generation: myGeneration, resolve });
      if (!channel!.running) {
        void this.flushChannel(mediaId, channel!, api);
      }
    });
  }

  private async flushChannel(mediaId: string, channel: SyncChannel, api: AnnotationApi): Promise<void> {
    channel.running = true;
    try {
      while (true) {
        const target = { ...channel.desired };
        const targetGeneration = channel.generation;
        const needStar = target.starred !== channel.lastSent.starred;
        const needRating = target.rating !== channel.lastSent.rating;

        if (!needStar && !needRating) {
          this.resolveWaitersUpTo(channel, targetGeneration, {
            ok: true,
            starred: target.starred,
            rating: target.rating,
          });
          break;
        }

        try {
          if (needStar) {
            await api.setStarred(mediaId, target.starred);
            channel.lastSent = { ...channel.lastSent, starred: target.starred };
          }
          if (needRating) {
            await api.setRating(mediaId, target.rating);
            channel.lastSent = { ...channel.lastSent, rating: target.rating };
          }
          channel.baseline = { ...channel.lastSent };
          if (this.serverStarredIds !== null) {
            if (channel.baseline.starred) this.serverStarredIds.add(mediaId);
            else this.serverStarredIds.delete(mediaId);
          }

          // If no newer mutation arrived while this request was in flight, resolve and stop.
          if (channel.generation === targetGeneration) {
            this.resolveWaitersUpTo(channel, targetGeneration, {
              ok: true,
              starred: channel.baseline.starred,
              rating: channel.baseline.rating,
            });
            break;
          }
          // Otherwise loop to coalesce and send the latest desired state.
        } catch (cause) {
          // If a newer tap already superseded this failed attempt, continue flushing the newer desire.
          if (channel.generation > targetGeneration) {
            continue;
          }
          // Roll back to last confirmed baseline.
          const rollback = { ...channel.baseline };
          channel.desired = { ...rollback };
          channel.lastSent = { ...rollback };
          this.overlays.set(mediaId, { starred: rollback.starred, rating: rollback.rating });
          this.notify();

          const message = cause instanceof Error && cause.message.trim()
            ? cause.message
            : defaultErrorMessage;
          this.resolveWaitersUpTo(channel, targetGeneration, {
            ok: false,
            starred: rollback.starred,
            rating: rollback.rating,
            error: message,
          });
          break;
        }
      }
    } finally {
      channel.running = false;
      if (this.channels.get(mediaId) === channel && channel.waiters.length === 0) {
        this.channels.delete(mediaId);
      }
    }
  }

  private resolveWaitersUpTo(channel: SyncChannel, generation: number, result: AnnotationMutationResult): void {
    const remaining: SyncChannel['waiters'] = [];
    for (const waiter of channel.waiters) {
      if (waiter.generation <= generation) waiter.resolve(result);
      else remaining.push(waiter);
    }
    channel.waiters = remaining;
  }

  private notify(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}
