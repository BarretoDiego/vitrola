import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { mediaSource, type MediaTrack } from './types';

const folderName = 'discoteca-offline-v1/';
const storageKeyPattern = /^[a-z0-9]+-[a-z0-9]+$/;
const extensionPattern = /^[a-z0-9]{1,8}$/;

export type OfflineEntry = {
  key: string;
  fileExtension: string;
  artExtension?: string;
  size: number;
  track: MediaTrack;
};

export const downloadErrors = {
  location: 'O armazenamento offline está indisponível neste dispositivo.',
  media: 'O servidor enviou uma resposta que não é um arquivo de áudio.',
  source: 'Esta faixa não disponibiliza um arquivo original para download.',
  transfer: 'Não foi possível salvar a faixa. Confira a conexão com a biblioteca e tente novamente.',
  empty: 'O arquivo chegou vazio ou incompleto. Tente baixar a faixa novamente.',
};

export async function openOfflineFolder(): Promise<string> {
  if (!FileSystem.documentDirectory) throw new Error(downloadErrors.location);
  const directory = FileSystem.documentDirectory + folderName;
  if (!(await FileSystem.getInfoAsync(directory)).exists) {
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
  }
  return directory;
}

const audioFile = (entry: OfflineEntry) => `${entry.key}.${entry.fileExtension}`;
const artworkFile = (entry: OfflineEntry) => `${entry.key}.cover.${entry.artExtension}`;
const manifestFile = (entry: OfflineEntry) => `${entry.key}.json`;

export function offlineTrack(directory: string, entry: OfflineEntry): MediaTrack {
  return {
    ...entry.track,
    size: entry.size,
    sizeEstimated: false,
    source: directory + audioFile(entry),
    artworkUri: entry.artExtension ? directory + artworkFile(entry) : undefined,
  };
}

function looksLikeEntry(value: unknown): value is OfflineEntry {
  const entry = value as Partial<OfflineEntry> | null;
  return !!entry
    && typeof entry.key === 'string' && storageKeyPattern.test(entry.key)
    && typeof entry.fileExtension === 'string' && extensionPattern.test(entry.fileExtension)
    && (!entry.artExtension || extensionPattern.test(entry.artExtension))
    && typeof entry.size === 'number' && Number.isFinite(entry.size) && entry.size > 0
    && typeof entry.track?.id === 'string' && typeof entry.track.title === 'string';
}

export async function readOfflineFolder(directory: string): Promise<OfflineEntry[]> {
  const filenames = await FileSystem.readDirectoryAsync(directory);
  const filenameSet = new Set(filenames);
  const referenced = new Set<string>();
  const entries: OfflineEntry[] = [];
  const manifests = filenames.filter((name) => name.endsWith('.json')).sort();
  async function readManifest(filename: string) {
    try {
      const manifest: unknown = JSON.parse(await FileSystem.readAsStringAsync(directory + filename));
      if (!looksLikeEntry(manifest) || manifestFile(manifest) !== filename) return;
      const audio = audioFile(manifest);
      if (!filenameSet.has(audio)) return;
      const file = await FileSystem.getInfoAsync(directory + audio);
      if (!file.exists || file.isDirectory || file.size !== manifest.size) return;
      if (manifest.artExtension) {
        const cover = artworkFile(manifest);
        if (filenameSet.has(cover)) referenced.add(cover);
        else delete manifest.artExtension;
      }
      referenced.add(audio);
      referenced.add(filename);
      return manifest;
    } catch {
      // An individual invalid manifest must not block the other downloads.
    }
  }
  for (let offset = 0; offset < manifests.length; offset += 16) {
    const batch = await Promise.all(manifests.slice(offset, offset + 16).map(readManifest));
    for (const entry of batch) if (entry) entries.push(entry);
  }

  await Promise.allSettled(filenames
    .filter((filename) => storageKeyPattern.test(filename.split('.')[0]) && !referenced.has(filename))
    .map((filename) => FileSystem.deleteAsync(directory + filename, { idempotent: true })));
  return entries;
}

function storedMetadata(track: MediaTrack): MediaTrack {
  return {
    id: track.id,
    mediaId: track.mediaId,
    serverId: track.serverId,
    title: track.title,
    artist: track.artist,
    album: track.album,
    albumArtist: track.albumArtist,
    duration: track.duration,
    kind: track.kind,
    fileExtension: track.fileExtension,
    codec: track.codec,
    year: track.year,
    trackNumber: track.trackNumber,
    discNumber: track.discNumber,
    genre: track.genre,
    size: track.size,
    bitRate: track.bitRate,
    bitDepth: track.bitDepth,
    samplingRate: track.samplingRate,
    channelCount: track.channelCount,
    starred: track.starred,
    userRating: track.userRating,
    playCount: track.playCount,
    created: track.created,
    played: track.played,
    replayGain: track.replayGain,
    bpm: track.bpm,
    contributors: track.contributors,
    displayComposer: track.displayComposer,
    moods: track.moods,
    lyrics: track.lyrics,
    lyricsSource: track.lyricsSource,
  };
}

function header(result: FileSystem.FileSystemDownloadResult, name: string) {
  return Object.entries(result.headers ?? {}).find(([key]) => key.toLowerCase() === name)?.[1];
}

function contentType(result: FileSystem.FileSystemDownloadResult) {
  return (result.mimeType || header(result, 'content-type') || '').toLowerCase().split(';')[0].trim();
}

async function responseLooksLikeText(uri: string) {
  const handle = new File(uri).open();
  try {
    const intro = String.fromCharCode(...await handle.readBytes(32)).replace(/^\u00ef\u00bb\u00bf/, '').trimStart();
    return /^[<{\[]/.test(intro);
  } finally {
    handle.close();
  }
}

function getAudioExtension(track: MediaTrack, mime: string, url: string): string {
  const byMime: Record<string, string> = {
    'audio/aac': 'aac',
    'audio/aiff': 'aiff',
    'audio/flac': 'flac',
    'audio/mp4': 'm4a',
    'audio/mpeg': 'mp3',
    'audio/ogg': 'ogg',
    'audio/opus': 'opus',
    'audio/wav': 'wav',
    'audio/webm': 'webm',
    'application/ogg': 'ogg',
  };
  const hint = track.fileExtension?.replace(/^\./, '').toLowerCase();
  const fromUrl = url.match(/\.([a-z0-9]{1,8})(?:[?#]|$)/i)?.[1]?.toLowerCase();
  if (hint && extensionPattern.test(hint)) return hint === 'alac' ? 'm4a' : hint;
  return byMime[mime.replace('audio/x-', 'audio/')] ?? (fromUrl === 'view' ? null : fromUrl) ?? 'audio';
}

async function saveArtwork(directory: string, entry: OfflineEntry, track: MediaTrack, start: (task: FileSystem.DownloadResumable) => void) {
  if (!track.artworkUri || !/^https?:\/\//i.test(track.artworkUri)) return;
  const tempPath = `${directory}${entry.key}.cover.part`;
  const maxSize = 10 * 1024 * 1024;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const task = FileSystem.createDownloadResumable(track.artworkUri, tempPath, { headers: track.artworkHeaders }, (progress) => {
      if (progress.totalBytesWritten > maxSize) void task.cancelAsync().catch(() => {});
    });
    start(task);
    timeout = setTimeout(() => void task.cancelAsync().catch(() => {}), 8_000);
    const result = await task.downloadAsync();
    if (!result || result.status !== 200) return;
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[contentType(result)];
    const file = await FileSystem.getInfoAsync(tempPath);
    if (!extension || !file.exists || file.size === 0 || file.size > maxSize) return;
    await FileSystem.moveAsync({ from: tempPath, to: `${directory}${entry.key}.cover.${extension}` });
    entry.artExtension = extension;
  } catch {
    // An unavailable cover never makes the music unavailable offline.
  } finally {
    if (timeout) clearTimeout(timeout);
    await FileSystem.deleteAsync(tempPath, { idempotent: true }).catch(() => {});
  }
}

async function getLyrics(load: () => Promise<MediaTrack['lyrics']>) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      load(),
      new Promise<undefined>((resolve) => { timeout = setTimeout(() => resolve(undefined), 5_000); }),
    ]);
  } catch {
    return undefined;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function writeOfflineTrack(directory: string, track: MediaTrack, callbacks: {
  cancelled: () => boolean;
  progress: (data: FileSystem.DownloadProgressData) => void;
  start: (task: FileSystem.DownloadResumable) => void;
  lyrics?: () => Promise<MediaTrack['lyrics']>;
}): Promise<OfflineEntry | null> {
  if (!track.download || track.kind === 'radio' || track.kind === 'preview') throw new Error(downloadErrors.source);
  const source = mediaSource(track.download);
  if (!/^https?:\/\//i.test(source.uri)) throw new Error(downloadErrors.source);

  const key = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  const temporary = `${directory}${key}.part`;
  const temporaryManifest = `${directory}${key}.json.part`;
  let entry: OfflineEntry | undefined;
  let committed = false;
  try {
    const lyrics = !track.lyrics && callbacks.lyrics ? getLyrics(callbacks.lyrics) : Promise.resolve(track.lyrics);
    const task = FileSystem.createDownloadResumable(source.uri, temporary, { headers: source.headers }, callbacks.progress);
    callbacks.start(task);
    const result = await task.downloadAsync();
    if (callbacks.cancelled()) return null;
    if (!result || result.status !== 200) throw new Error(downloadErrors.transfer);

    const mime = contentType(result);
    if (/^(text\/|application\/(?:json|xml|xhtml\+xml))/.test(mime)) throw new Error(downloadErrors.media);
    const file = await FileSystem.getInfoAsync(temporary);
    if (!file.exists || file.isDirectory || file.size === 0) throw new Error(downloadErrors.empty);
    const contentLength = Number(header(result, 'content-length'));
    if (!header(result, 'content-encoding') && contentLength > 0 && file.size !== contentLength) {
      throw new Error(downloadErrors.empty);
    }
    if (!mime.startsWith('audio/') && await responseLooksLikeText(temporary)) throw new Error(downloadErrors.media);

    const fileExtension = getAudioExtension(track, mime, source.uri);
    entry = { key, fileExtension, size: file.size, track: { ...storedMetadata(track), fileExtension, size: file.size } };
    await FileSystem.moveAsync({ from: temporary, to: directory + audioFile(entry) });
    if (callbacks.cancelled()) return null;
    const [savedLyrics] = await Promise.all([lyrics, saveArtwork(directory, entry, track, callbacks.start)]);
    entry.track.lyrics = savedLyrics;
    if (callbacks.cancelled()) return null;
    await FileSystem.writeAsStringAsync(temporaryManifest, JSON.stringify(entry));
    if (callbacks.cancelled()) return null;
    await FileSystem.moveAsync({ from: temporaryManifest, to: directory + manifestFile(entry) });
    committed = true;
    return entry;
  } finally {
    await Promise.allSettled([
      FileSystem.deleteAsync(temporary, { idempotent: true }),
      FileSystem.deleteAsync(temporaryManifest, { idempotent: true }),
      ...(entry && !committed ? [clearOfflineTrack(directory, entry)] : []),
    ]);
  }
}

export async function clearOfflineTrack(directory: string, entry: OfflineEntry): Promise<void> {
  await FileSystem.deleteAsync(directory + manifestFile(entry), { idempotent: true });
  await Promise.allSettled([
    FileSystem.deleteAsync(directory + audioFile(entry), { idempotent: true }),
    ...(entry.artExtension ? [FileSystem.deleteAsync(directory + artworkFile(entry), { idempotent: true })] : []),
  ]);
}
