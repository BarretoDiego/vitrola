/**
 * Cliente OpenSubsonic em TypeScript (zero dependencias externas) pronto para
 * apps Expo / React Native (iOS, Android e Web) conectados a um Navidrome (ou outro servidor OpenSubsonic).
 *
 * Recursos:
 * - Autenticação Subsonic 1.16.1 por token e salt sobre HTTPS
 * - Streaming Lossless (format=raw) ou adaptativo (Opus/AAC) para dados moveis
 * - URLs de download offline para cache local com expo-file-system
 * - Busca, albuns, artistas, playlists, letras sincronizadas (OpenSubsonic) e scrobble
 */

export interface OpenSubsonicConfig {
  /** Ex: "https://musica.exemplo.net:8470" */
  baseUrl: string;
  username: string;
  token: string;
  salt: string;
  apiKey?: string;
  clientName?: string;
}

export interface Song {
  id: string;
  parent?: string;
  title: string;
  album?: string;
  albumArtist?: string;
  displayAlbumArtist?: string;
  albumId?: string;
  artist?: string;
  artistId?: string;
  track?: number;
  discNumber?: number;
  year?: number;
  genre?: string;
  genres?: Array<{ name?: string }>;
  coverArt?: string;
  size?: number;
  contentType?: string;
  suffix?: string; // "flac", "alac", "mp3", etc.
  duration?: number;
  bitRate?: number;
  samplingRate?: number;
  bitDepth?: number;
  channelCount?: number;
  starred?: string;
  playCount?: number;
  path?: string;
  type?: string;
  mediaType?: string;
  isVideo?: boolean;
  displayArtist?: string;
}

export interface RadioStation {
  id: string;
  name: string;
  streamUrl?: string;
}

export interface PodcastChannel {
  id: string;
  title: string;
  coverArt?: string;
  episode?: Array<Song & { streamId?: string; status?: string }>;
}

export interface Album {
  id: string;
  name: string;
  artist?: string;
  artistId?: string;
  coverArt?: string;
  songCount?: number;
  duration?: number;
  year?: number;
  genre?: string;
  created?: string;
  playCount?: number;
  song?: Song[];
}

export interface Artist {
  id: string;
  name: string;
  coverArt?: string;
  albumCount?: number;
  album?: Album[];
}

export type AlbumListType =
  | "newest" | "recent" | "frequent" | "random" | "alphabeticalByName" | "alphabeticalByArtist" | "starred";

export interface Playlist {
  id: string;
  name: string;
  comment?: string;
  songCount?: number;
  duration?: number;
  coverArt?: string;
  entry?: Song[];
}

export interface StreamOptions {
  /** true = FLAC/ALAC bit-perfect sem transcodificacao (padrao) */
  lossless?: boolean;
  /** Usado apenas quando lossless === false (ex: 192 ou 256) */
  maxBitRate?: number;
  /** Formato de transcodificacao sob demanda quando lossless === false */
  format?: "opus" | "aac" | "mp3";
}

interface SubsonicEnvelope<T> {
  "subsonic-response": {
    status: "ok" | "failed";
    version: string;
    error?: { code: number; message: string };
  } & T;
}

export class OpenSubsonicClient {
  private readonly baseUrl: string;
  private readonly username: string;
  private readonly token: string;
  private readonly salt: string;
  private readonly apiKey?: string;
  private readonly clientName: string;

  constructor(config: OpenSubsonicConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.username = config.username;
    this.token = config.token;
    this.salt = config.salt;
    this.apiKey = config.apiKey;
    this.clientName = config.clientName ?? "Discoteca";
  }

  private buildAuthParams(): Record<string, string> {
    return {
      ...(this.apiKey ? {apiKey: this.apiKey} : {u: this.username, t: this.token, s: this.salt}),
      v: "1.16.1",
      c: this.clientName,
      f: "json",
    };
  }

  private buildUrl(endpoint: string, params: Record<string, string | number | boolean | string[] | undefined> = {}): string {
    const query = new URLSearchParams(this.buildAuthParams());
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) {
        value.forEach((item) => query.append(key, item));
      } else if (value !== undefined) {
        query.set(key, String(value));
      }
    }
    return `${this.baseUrl}/rest/${endpoint}.view?${query.toString()}`;
  }

  private async request<T>(
    endpoint: string,
    params: Record<string, string | number | boolean | string[] | undefined> = {},
  ): Promise<T> {
    const url = this.buildUrl(endpoint, params);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`Servidor retornou HTTP ${response.status}.`);
      const data = (await response.json()) as SubsonicEnvelope<T>;
      const payload = data["subsonic-response"];
      if (payload?.status !== "ok") {
        const code = payload?.error?.code;
        if (code === 40 || code === 41 || code === 50) {
          throw new Error("Confira o usuário, a senha e o acesso à biblioteca.");
        }
        throw new Error(`Resposta OpenSubsonic inválida (${code ?? "sem código"}).`);
      }
      return payload;
    } finally {
      clearTimeout(timeout);
    }
  }

  async ping(): Promise<boolean> {
    await this.request("ping");
    return true;
  }

  async getAlbumList(
    type: AlbumListType = "newest",
    size = 30,
    offset = 0,
  ): Promise<Album[]> {
    const res = await this.request<{ albumList2?: { album?: Album[] } }>("getAlbumList2", {
      type,
      size,
      offset,
    });
    return res.albumList2?.album ?? [];
  }

  async getAlbum(id: string): Promise<Album> {
    const res = await this.request<{ album: Album }>("getAlbum", { id });
    return res.album;
  }

  async getArtists(): Promise<Artist[]> {
    const res = await this.request<{ artists?: { index?: Array<{ artist?: Artist[] }> } }>("getArtists");
    return (res.artists?.index ?? []).flatMap((group) => group.artist ?? []);
  }

  async getArtist(id: string): Promise<Artist> {
    const res = await this.request<{ artist: Artist }>("getArtist", { id });
    return res.artist;
  }

  async getPlaylists(): Promise<Playlist[]> {
    const res = await this.request<{ playlists?: { playlist?: Playlist[] } }>("getPlaylists");
    return res.playlists?.playlist ?? [];
  }

  async getPlaylist(id: string): Promise<Playlist> {
    const res = await this.request<{ playlist: Playlist }>("getPlaylist", { id });
    return res.playlist;
  }

  async createPlaylist(name: string, songIds: string[]): Promise<void> {
    await this.request("createPlaylist", { name, songId: songIds });
  }

  async getRadioStations(): Promise<RadioStation[]> {
    const res = await this.request<{ internetRadioStations?: { internetRadioStation?: RadioStation[] } }>("getInternetRadioStations");
    return res.internetRadioStations?.internetRadioStation ?? [];
  }

  async getPodcasts(): Promise<PodcastChannel[]> {
    const res = await this.request<{ podcasts?: { channel?: PodcastChannel[] } }>("getPodcasts", { includeEpisodes: true });
    return res.podcasts?.channel ?? [];
  }

  async getSongsPage(offset: number, count: number): Promise<Song[]> {
    const res = await this.request<{ searchResult3?: { song?: Song[] } }>("search3", {
      query: "", artistCount: 0, albumCount: 0, songCount: count, songOffset: offset,
    });
    return res.searchResult3?.song ?? [];
  }

  async search(query: string, counts = { artistCount: 10, albumCount: 15, songCount: 30 }) {
    const res = await this.request<{
      searchResult3?: { artist?: Artist[]; album?: Album[]; song?: Song[] };
    }>("search3", {
      query,
      ...counts,
    });
    return {
      artists: res.searchResult3?.artist ?? [],
      albums: res.searchResult3?.album ?? [],
      songs: res.searchResult3?.song ?? [],
    };
  }

  async toggleStar(id: string, starred: boolean): Promise<void> {
    await this.request(starred ? "star" : "unstar", { id });
  }

  async scrobble(id: string, submission = true): Promise<void> {
    await this.request("scrobble", { id, submission, time: Date.now() });
  }

  async getLyricsBySongId(id: string) {
    const res = await this.request<{
      lyricsList?: {
        structuredLyrics?: Array<{
          synced: boolean;
          lang?: string;
          line: Array<{ start?: number; value: string }>;
        }>;
      };
    }>("getLyricsBySongId", { id });
    return res.lyricsList?.structuredLyrics ?? [];
  }

  /**
   * URL para o player nativo.
   * Com lossless=true, entrega o FLAC/ALAC original sem recompressao (format=raw).
   */
  getStreamUrl(songId: string, options: StreamOptions = { lossless: true }): string {
    if (options.lossless !== false) {
      return this.buildUrl("stream", { id: songId, format: "raw" });
    }
    return this.buildUrl("stream", {
      id: songId,
      format: options.format ?? "opus",
      maxBitRate: options.maxBitRate ?? 192,
    });
  }

  /** URL para baixar o arquivo lossless original para cache offline no aparelho. */
  getDownloadUrl(songId: string): string {
    return this.buildUrl("download", { id: songId });
  }

  /** URL da capa em alta resolucao (ex: size=600 para lista, 1000 para player/CarPlay). */
  getCoverArtUrl(coverArtId: string, size = 800): string {
    return this.buildUrl("getCoverArt", { id: coverArtId, size });
  }
}
