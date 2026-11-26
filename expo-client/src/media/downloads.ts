import type { DownloadResumable } from 'expo-file-system/legacy';
import { clearOfflineTrack, downloadErrors, offlineTrack, openOfflineFolder, readOfflineFolder, writeOfflineTrack, type OfflineEntry } from './offline-storage';
import type { MediaDownload, MediaTrack } from './types';

type Transfer = {
  cancelled: boolean;
  task?: DownloadResumable;
  done?: Promise<void>;
};

type DownloadsSnapshot = {
  downloads: Readonly<Record<string, MediaDownload>>;
  downloadsLoaded: boolean;
  downloadsError: string | null;
  offlineTracks: MediaTrack[];
  pendingTracks: MediaTrack[];
};

function transferState(status: MediaDownload['status'], error?: string): MediaDownload {
  return { status, progress: null, bytesWritten: 0, totalBytes: null, error };
}

export class OfflineDownloads {
  private directory = '';
  private initialization: Promise<void> | undefined;
  private entries = new Map<string, OfflineEntry>();
  private states = new Map<string, MediaDownload>();
  private transfers = new Map<string, Transfer>();
  private removals = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();
  private queue: Promise<void> = Promise.resolve();
  private snapshot: DownloadsSnapshot = {
    downloads: {}, downloadsLoaded: false, downloadsError: null, offlineTracks: [], pendingTracks: [],
  };
  private known = new Map<string, MediaTrack>();

  constructor(private readonly loadLyrics?: (id: string, track?: MediaTrack) => Promise<MediaTrack['lyrics']>) {}

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  initialize = async () => {
    this.initialization ??= this.load();
    await this.initialization;
  };

  private async load() {
    try {
      const directory = await openOfflineFolder();
      const entries = await readOfflineFolder(directory);
      this.directory = directory;
      for (const entry of entries) this.setReady(entry);
      this.snapshot = { ...this.snapshot, downloadsLoaded: true, downloadsError: null };
    } catch {
      this.initialization = undefined;
      this.snapshot = { ...this.snapshot, downloadsLoaded: true, downloadsError: downloadErrors.location };
    }
    this.publish(true);
  }

  getOfflineTrack = (id: string): MediaTrack | null => {
    const entry = this.entries.get(id);
    return entry && !this.removals.has(id) ? offlineTrack(this.directory, entry) : null;
  };

  downloadTrack = async (track: MediaTrack) => {
    await this.initialize();
    this.known.set(track.id, track);
    const removal = this.removals.get(track.id);
    if (removal) await removal;
    const existing = this.transfers.get(track.id);
    if (existing) return existing.done;
    if (this.entries.has(track.id)) return;

    if (!this.directory || !track.download || track.kind === 'radio' || track.kind === 'preview') {
      const error = !this.directory ? downloadErrors.location : downloadErrors.source;
      this.states.set(track.id, transferState('error', error));
      this.publish();
      return;
    }

    const transfer: Transfer = { cancelled: false };
    this.transfers.set(track.id, transfer);
    this.states.set(track.id, transferState('queued'));
    this.publish();
    transfer.done = this.queue.then(() => this.transfer(track, transfer));
    this.queue = transfer.done.catch(() => {});
    await transfer.done;
  };

  cancelDownload = async (id: string) => {
    const transfer = this.transfers.get(id);
    if (!transfer) return;
    transfer.cancelled = true;
    this.transfers.delete(id);
    this.states.delete(id);
    this.publish();
    if (transfer.task) {
      await transfer.task.cancelAsync().catch(() => {});
      await transfer.done;
    }
  };

  removeDownload = async (id: string) => {
    await this.initialize();
    const existing = this.removals.get(id);
    if (existing) return existing;
    const removal = this.remove(id).catch(() => {
      this.snapshot = { ...this.snapshot, downloadsError: 'Não foi possível remover a cópia offline.' };
      this.publish();
    });
    this.removals.set(id, removal);
    try {
      await removal;
    } finally {
      this.removals.delete(id);
    }
  };

  private async remove(id: string) {
    await this.cancelDownload(id);
    const entry = this.entries.get(id);
    if (entry) await clearOfflineTrack(this.directory, entry);
    this.entries.delete(id);
    this.states.delete(id);
    if (this.directory) this.snapshot = { ...this.snapshot, downloadsError: null };
    this.publish(true);
  }

  private async transfer(track: MediaTrack, transfer: Transfer) {
    if (transfer.cancelled) return;
    this.states.set(track.id, transferState('downloading'));
    this.publish();
    let lastUpdate = 0;
    try {
      const entry = await writeOfflineTrack(this.directory, track, {
        start: (task) => { transfer.task = task; },
        lyrics: this.loadLyrics ? () => this.loadLyrics!(track.id, track) : undefined,
        cancelled: () => transfer.cancelled,
        progress: ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
          if (transfer.cancelled || Date.now() - lastUpdate < 200) return;
          lastUpdate = Date.now();
          const total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : null;
          this.states.set(track.id, {
            status: 'downloading',
            progress: total ? Math.min(1, totalBytesWritten / total) : null,
            bytesWritten: totalBytesWritten,
            totalBytes: total,
          });
          this.publish();
        },
      });
      if (!entry) return;
      if (transfer.cancelled) {
        await clearOfflineTrack(this.directory, entry);
        return;
      }
      this.setReady(entry);
      this.publish(true);
    } catch (error) {
      if (transfer.cancelled) return;
      const message = error instanceof Error && Object.values(downloadErrors).includes(error.message)
        ? error.message : downloadErrors.transfer;
      this.states.set(track.id, transferState('error', message));
      this.publish();
    } finally {
      if (this.transfers.get(track.id) === transfer) this.transfers.delete(track.id);
    }
  }

  private setReady(entry: OfflineEntry) {
    this.entries.set(entry.track.id, entry);
    this.states.set(entry.track.id, {
      status: 'ready', progress: 1, bytesWritten: entry.size, totalBytes: entry.size,
      uri: offlineTrack(this.directory, entry).source as string,
    });
  }

  private publish(offlineChanged = false) {
    const pendingTracks: MediaTrack[] = [];
    for (const [id, state] of this.states) {
      const track = this.known.get(id);
      if (state.status !== 'ready' && track) pendingTracks.push(track);
    }
    this.snapshot = {
      ...this.snapshot,
      pendingTracks,
      downloads: Object.fromEntries(this.states),
      offlineTracks: offlineChanged
        ? Array.from(this.entries.values(), (entry) => offlineTrack(this.directory, entry)).reverse()
        : this.snapshot.offlineTracks,
    };
    for (const listener of this.listeners) listener();
  }
}
