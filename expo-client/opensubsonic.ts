/**
 * Cliente OpenSubsonic em TypeScript (zero dependencias externas) pronto para
 * apps Expo / React Native (iOS, Android e Web) conectados a um Navidrome (ou outro servidor OpenSubsonic).
 *
 * Recursos:
 * - Autenticação Subsonic 1.16.1 por token e salt sobre HTTPS
 * - Streaming Lossless (format=raw) ou adaptativo (Opus/AAC) para dados moveis
 * - URLs de download offline para cache local com expo-file-system
 * - Busca, albuns, artistas, playlists, curtidas, avaliacoes, letras sincronizadas (OpenSubsonic) e scrobble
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

export interface ReplayGain {
  trackGain?: number;
  albumGain?: number;
  trackPeak?: number;
  albumPeak?: number;
  baseGain?: number;
  fallbackGain?: number;
}

export interface Contributor {
  role?: string;
  subRole?: string;
  artist?: {
    id?: string;
    name?: string;
  };
}

export interface RecordLabel {
  name?: string;
}

export interface StructuredLyrics {
  synced: boolean;
  offset?: number;
  lang?: string;
  displayArtist?: string;
  displayTitle?: string;
  line: Array<{ start?: number; value: string }>;
}

export type StarTarget =
  | string
  | {
      id?: string | string[];
      albumId?: string | string[];
      artistId?: string | string[];
    };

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
  userRating?: number;
  playCount?: number;
  created?: string;
  played?: string;
  replayGain?: ReplayGain;
  bpm?: number;
  displayComposer?: string;
  contributors?: Contributor[];
  moods?: string[];
  musicBrainzId?: string;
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
  starred?: string;
  userRating?: number;
  recordLabels?: RecordLabel[];
  song?: Song[];
}

export interface Artist {
  id: string;
  name: string;
  coverArt?: string;
  albumCount?: number;
  starred?: string;
  userRating?: number;
  album?: Album[];
}

export interface Genre {
  value: string;
  albumCount?: number;
  songCount?: number;
}

export type AlbumListType =
  | "newest" | "recent" | "frequent" | "random" | "alphabeticalByName" | "alphabeticalByArtist" | "starred";

export interface Playlist {
  id: string;
  name: string;
  comment?: string;
  owner?: string;
  public?: boolean;
  readonly?: boolean;
  changed?: string;
  songCount?: number;
  duration?: number;
  coverArt?: string;
  entry?: Song[];
}

export interface OpenSubsonicExtension {
  name: string;
  versions: number[];
}

export interface PlayQueueResponse {
  entry?: Song[];
  currentIndex?: number;
  current?: string | number;
  position?: number;
  changed?: string | number;
  changedBy?: string;
  username?: string;
}

export interface UpdatePlaylistParams {
  playlistId: string;
  name?: string;
  comment?: string;
  public?: boolean;
  songIdToAdd?: string | string[];
  songIndexToRemove?: number | number[];
}

export interface ArtistInfo2 {
  biography?: string;
  musicBrainzId?: string;
  lastFmUrl?: string;
  smallImageUrl?: string;
  mediumImageUrl?: string;
  largeImageUrl?: string;
  similarArtist?: Artist[];
}

export interface AlbumInfo2 {
  notes?: string;
  musicBrainzId?: string;
  lastFmUrl?: string;
  smallImageUrl?: string;
  mediumImageUrl?: string;
  largeImageUrl?: string;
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
      ...(this.apiKey ? { apiKey: this.apiKey } : { u: this.username, t: this.token, s: this.salt }),
      v: "1.16.1",
      c: this.clientName,
      f: "json",
    };
  }

  private buildUrl(endpoint: string, params: Record<string, string | number | boolean | string[] | number[] | undefined> = {}): string {
    const query = new URLSearchParams(this.buildAuthParams());
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) {
        value.forEach((item) => query.append(key, String(item)));
      } else if (value !== undefined) {
        query.set(key, String(value));
      }
    }
    return `${this.baseUrl}/rest/${endpoint}.view?${query.toString()}`;
  }

  private async request<T>(
    endpoint: string,
    params: Record<string, string | number | boolean | string[] | number[] | undefined> = {},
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
    type: AlbumListType | 'byGenre' = "newest",
    size = 30,
    offset = 0,
    genre?: string,
  ): Promise<Album[]> {
    const res = await this.request<{ albumList2?: { album?: Album[] } }>("getAlbumList2", {
      type,
      size,
      offset,
      genre,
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

  async getGenres(): Promise<Genre[]> {
    const res = await this.request<{ genres?: { genre?: Genre[] } }>("getGenres");
    return res.genres?.genre ?? [];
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

  async createPlaylist(name: string, songIds: string[] = []): Promise<Playlist | undefined> {
    const res = await this.request<{ playlist?: Playlist }>("createPlaylist", {
      name,
      songId: songIds.length ? songIds : undefined,
    });
    return res.playlist;
  }

  async updatePlaylist(params: UpdatePlaylistParams): Promise<void> {
    await this.request("updatePlaylist", {
      playlistId: params.playlistId,
      name: params.name,
      comment: params.comment,
      public: params.public,
      songIdToAdd: params.songIdToAdd,
      songIndexToRemove: params.songIndexToRemove,
    });
  }

  async deletePlaylist(id: string): Promise<void> {
    await this.request("deletePlaylist", { id });
  }

  async getOpenSubsonicExtensions(): Promise<OpenSubsonicExtension[]> {
    const res = await this.request<{ openSubsonicExtensions?: OpenSubsonicExtension[] }>("getOpenSubsonicExtensions");
    return res.openSubsonicExtensions ?? [];
  }

  async getPlayQueueByIndex(): Promise<PlayQueueResponse | null> {
    const res = await this.request<{ playQueueByIndex?: PlayQueueResponse }>("getPlayQueueByIndex");
    return res.playQueueByIndex ?? null;
  }

  async savePlayQueueByIndex(params: { id: string[]; currentIndex?: number; position?: number }): Promise<void> {
    await this.request("savePlayQueueByIndex", {
      id: params.id,
      currentIndex: params.currentIndex,
      position: params.position !== undefined ? Math.max(0, Math.round(params.position)) : undefined,
    });
  }

  async getPlayQueue(): Promise<PlayQueueResponse | null> {
    const res = await this.request<{ playQueue?: PlayQueueResponse }>("getPlayQueue");
    return res.playQueue ?? null;
  }

  async savePlayQueue(params: { id: string[]; current?: string; position?: number }): Promise<void> {
    await this.request("savePlayQueue", {
      id: params.id,
      current: params.current,
      position: params.position !== undefined ? Math.max(0, Math.round(params.position)) : undefined,
    });
  }

  async getSimilarSongs2(id: string, count = 25): Promise<Song[]> {
    const res = await this.request<{ similarSongs2?: { song?: Song[] } }>("getSimilarSongs2", { id, count });
    return res.similarSongs2?.song ?? [];
  }

  async getTopSongs(artist: string, count = 20): Promise<Song[]> {
    const res = await this.request<{ topSongs?: { song?: Song[] } }>("getTopSongs", { artist, count });
    return res.topSongs?.song ?? [];
  }

  async getRandomSongs(count = 20, genre?: string): Promise<Song[]> {
    const res = await this.request<{ randomSongs?: { song?: Song[] } }>("getRandomSongs", {
      size: count,
      genre: genre?.trim() || undefined,
    });
    return res.randomSongs?.song ?? [];
  }

  async getSongsByGenre(genre: string, count = 25, offset = 0): Promise<Song[]> {
    const res = await this.request<{ songsByGenre?: { song?: Song[] } }>("getSongsByGenre", {
      genre,
      count,
      offset,
    });
    return res.songsByGenre?.song ?? [];
  }

  async getArtistInfo2(id: string, count = 12): Promise<ArtistInfo2> {
    const res = await this.request<{ artistInfo2?: ArtistInfo2 }>("getArtistInfo2", { id, count });
    return res.artistInfo2 ?? {};
  }

  async getAlbumInfo2(id: string): Promise<AlbumInfo2> {
    const res = await this.request<{ albumInfo?: AlbumInfo2 }>("getAlbumInfo2", { id });
    return res.albumInfo ?? {};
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

  async toggleStar(target: StarTarget, starred: boolean): Promise<void> {
    const params = typeof target === "string"
      ? { id: target }
      : { id: target.id, albumId: target.albumId, artistId: target.artistId };
    await this.request(starred ? "star" : "unstar", params);
  }

  async setRating(id: string, rating: number): Promise<void> {
    const clamped = Math.max(0, Math.min(5, Math.round(rating)));
    await this.request("setRating", { id, rating: clamped });
  }

  async getStarred2(): Promise<{ songs: Song[]; albums: Album[]; artists: Artist[] }> {
    const res = await this.request<{
      starred2?: { song?: Song[]; album?: Album[]; artist?: Artist[] };
    }>("getStarred2");
    return {
      songs: res.starred2?.song ?? [],
      albums: res.starred2?.album ?? [],
      artists: res.starred2?.artist ?? [],
    };
  }

  async scrobble(id: string, submission = true): Promise<void> {
    await this.request("scrobble", { id, submission, time: Date.now() });
  }

  async getLyricsBySongId(id: string): Promise<StructuredLyrics[]> {
    const res = await this.request<{
      lyricsList?: {
        structuredLyrics?: StructuredLyrics[];
      };
    }>("getLyricsBySongId", { id });
    return res.lyricsList?.structuredLyrics ?? [];
  }

  async getLyrics(artist?: string, title?: string): Promise<string | undefined> {
    const res = await this.request<{ lyrics?: { value?: string } }>("getLyrics", {
      artist: artist?.trim() || undefined,
      title: title?.trim() || undefined,
    });
    const text = res.lyrics?.value?.trim();
    return text ? text : undefined;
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
