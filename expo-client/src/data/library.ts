import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytesAsync } from 'expo-crypto';
import type { MediaTrack } from '../media';
import { OpenSubsonicClient, type Song } from '../../opensubsonic';


export type ConnectionInput = {
  name?: string;
  serverUrl: string;
  username: string;
  password: string;
  discotecaUrl?: string;
  paired?: boolean;
};

export type Profile = Omit<ConnectionInput, 'name' | 'password'> & {
  id: string;
  name: string;
};

export type SavedConnection = { profile: Profile; password: string };

export type Storage = {
  trackCount: number | null;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
};

export type ConnectionLink = Pick<Profile, 'name' | 'serverUrl' | 'discotecaUrl'>;

export function shareableConnection(profile: Profile) {
  const url = new URL(profile.serverUrl);
  if (url.protocol !== 'https:') return undefined;
  const query = new URLSearchParams({ name: profile.name, server: profile.serverUrl });
  if (profile.discotecaUrl && new URL(profile.discotecaUrl).protocol === 'https:') query.set('web', profile.discotecaUrl);
  return `discoteca://conectar?${query.toString()}`;
}

export function readConnectionLink(value: string): ConnectionLink | null {
  try {
    const link = new URL(value);
    const validScheme = link.protocol === 'discoteca:' || link.protocol === 'vitrola:';
    const validHost = link.hostname === 'conectar' || link.hostname === 'connect';
    if (!validScheme || !validHost || link.username || link.password) return null;
    const server = new URL(link.searchParams.get('server') ?? '');
    if (server.protocol !== 'https:' || server.username || server.password || server.search || server.hash) return null;
    const web = link.searchParams.get('web');
    let discotecaUrl: string | undefined;
    if (web) {
      const webUrl = new URL(web);
      if (webUrl.protocol !== 'https:' || webUrl.username || webUrl.password || webUrl.search || webUrl.hash) return null;
      discotecaUrl = webUrl.href.replace(/\/+$/, '');
    }
    return { name: link.searchParams.get('name')?.slice(0, 100) || server.hostname,
      serverUrl: server.href.replace(/\/+$/, ''), discotecaUrl };
  } catch {
    return null;
  }
}

function secureUrl(value: string, label: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`Informe o endereço HTTPS de ${label}.`);
  }
  const localDevelopment = __DEV__ && url.protocol === 'http:'
    && ['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !localDevelopment) || url.username || url.password || url.search || url.hash) {
    throw new Error(`Informe o endereço HTTPS de ${label}, sem credenciais ou parâmetros.`);
  }
  return url.href.replace(/\/+$/, '');
}

export async function toConnection(input: ConnectionInput): Promise<SavedConnection> {
  const username = input.username.trim();
  if (!username || !input.password) throw new Error('Informe usuário e senha.');
  if (input.paired && !/^[a-f0-9]{64}$/.test(input.password)) throw new Error('Credencial de pareamento inválida.');
  const serverUrl = secureUrl(input.serverUrl, 'Navidrome');
  const discotecaUrl = input.discotecaUrl?.trim() ? secureUrl(input.discotecaUrl, 'Discoteca Web') : undefined;
  const id = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([serverUrl, username]));
  return {
    profile: { id, name: input.name?.trim() || new URL(serverUrl).hostname, username, serverUrl, discotecaUrl, paired: input.paired },
    password: input.password,
  };
}

export function matchesServer(profile: Profile | null, input: ConnectionInput) {
  if (!profile || Boolean(profile.paired) !== Boolean(input.paired) || profile.username !== input.username.trim()) return false;
  try {
    return profile.serverUrl === secureUrl(input.serverUrl, 'Navidrome');
  } catch {
    return false;
  }
}

export async function connect({profile, password}: SavedConnection) {
  if (profile.paired) {
    return new OpenSubsonicClient({baseUrl: profile.serverUrl, username: '', token: '', salt: '', apiKey: password});
  }
  const salt = Array.from(await getRandomBytesAsync(16), byte => byte.toString(16).padStart(2, '0')).join('');
  const token = await digestStringAsync(CryptoDigestAlgorithm.MD5, password + salt);
  return new OpenSubsonicClient({ baseUrl: profile.serverUrl, username: profile.username, token, salt });
}

export const coverSizes = { thumb: 300, row: 120, full: 800 } as const;

export function toTrack(song: Song, profile: Profile, client: OpenSubsonicClient, kind: 'song' | 'podcast' = 'song'): MediaTrack {
  return {
    id: `${profile.id}:${song.id}`,
    mediaId: song.id,
    serverId: profile.id,
    title: song.title,
    artist: song.displayArtist || song.artist,
    artistId: song.artistId,
    album: song.album,
    albumId: song.albumId,
    albumArtist: song.displayAlbumArtist || song.albumArtist,
    coverArt: song.coverArt,
    artworkUri: song.coverArt ? client.getCoverArtUrl(song.coverArt, coverSizes.full) : undefined,
    duration: song.duration,
    kind,
    source: client.getStreamUrl(song.id),
    adaptiveSource: kind === 'song' ? client.getStreamUrl(song.id, {lossless: false, format: 'mp3'}) : undefined,
    download: client.getDownloadUrl(song.id),
    fileExtension: song.suffix,
    codec: song.suffix,
    year: song.year,
    trackNumber: song.track,
    discNumber: song.discNumber,
    genre: song.genre,
    size: song.size,
    bitRate: song.bitRate,
    bitDepth: song.bitDepth,
    samplingRate: song.samplingRate,
    channelCount: song.channelCount,
    starred: song.starred,
    userRating: song.userRating,
    playCount: song.playCount,
    created: song.created,
    played: song.played,
    replayGain: song.replayGain,
    bpm: song.bpm,
    contributors: song.contributors,
    displayComposer: song.displayComposer,
    moods: song.moods,
  };
}

export function radioSource(value?: string) {
  try {
    const url = new URL(value ?? '');
    if (url.username || url.password) return undefined;
    if (url.hostname === 'sc.hot108.com' && url.port === '4000') return 'https://live.powerhitz.com/hot108';
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function toRadio(station: {id: string; name: string; streamUrl?: string}, profile: Profile): MediaTrack {
  return {
    id: `${profile.id}:radio:${station.id}`,
    title: station.name,
    kind: 'radio',
    source: radioSource(station.streamUrl),
  };
}

export async function loadStorage(base: string): Promise<Storage | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`${base}/api/storage`, { signal: controller.signal });
    if (!res.ok) throw new Error('A Discoteca Web está indisponível.');
    const result = await res.json() as Storage;
    const sizes = [result.totalBytes, result.freeBytes, result.usedBytes];
    if (!sizes.every(size => Number.isFinite(size) && size >= 0) || result.totalBytes === 0) return null;
    const trackCount = Number.isInteger(result.trackCount) && (result.trackCount ?? -1) >= 0 ? result.trackCount : null;
    return { ...result, trackCount };
  } finally {
    clearTimeout(timeout);
  }
}

const networkHelp = 'Não foi possível conectar. Confira o endereço e se o Tailscale está conectado.';

export function friendlyError(error: unknown): string {
  return error instanceof Error && (error.message.startsWith('Confira o usuário')
    || error.message.startsWith('Servidor retornou HTTP') || error.message.startsWith('Resposta OpenSubsonic'))
    ? error.message
    : networkHelp;
}
