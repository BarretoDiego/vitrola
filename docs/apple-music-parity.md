# Vitrola (ex-Discoteca) — Especificação de Paridade com o Apple Music, Avaliações e Experiência do Player

> **Status:** Especificação de Produto & Arquitetura (Fase 1 — Pesquisa)  
> **Escopo:** Clientes `mac-companion/` (SwiftUI, Swift 6, macOS 14+) e `expo-client/` (Expo SDK 58, React Native 0.88, iOS/Android) sobre servidor Navidrome / OpenSubsonic (`homelab-music/`).  
> **Referências da suite:** `AGENTS.md`, `docs/architecture.md`, `docs/ports-and-routes.md`, `packages/suite-kit/` (`@selfstream/kit`).  
> **Nota de escopo:** Este documento não altera código nem arquivos em `homelab-music/`; serve como contrato técnico para os implementadores da Fase 2.

---

## Sumário

1. [Inventário do que existe hoje (`mac-companion` e `expo-client`)](#1-inventário-do-que-existe-hoje-mac-companion-e-expo-client)
2. [Matriz de Paridade com o Apple Music (macOS e iOS)](#2-matriz-de-paridade-com-o-apple-music-macos-e-ios)
3. [Avaliação por "Likes", "Não curti" e Estrelas (1–5)](#3-avaliação-por-likes-não-curti-e-estrelas-15)
4. [Direção Visual & Experiência do Player ("Vidro Acústico & Vinil")](#4-direção-visual--experiência-do-player-vidro-acústico--vinil)
5. [Diferenciais Além do Apple Music e Integrações com o SelfStream Hub](#5-diferenciais-além-do-apple-music-e-integrações-com-o-selfstream-hub)
6. [Plano de Implementação Priorizado (Fases P0, P1, P2, P3)](#6-plano-de-implementação-priorizado-fases-p0-p1-p2-p3)
7. [Riscos e Decisões em Aberto](#7-riscos-e-decisões-em-aberto)

---

## 1. Inventário do que existe hoje (`mac-companion` e `expo-client`)

### 1.1 Cliente macOS (`mac-companion/`)

Projeto Swift Package (`swift-tools-version: 6.0`, plataforma mínima `.macOS(.v14)` em `mac-companion/Package.swift`), dividido em três alvos: `DiscotecaCore` (lógica pura/rede), `DiscotecaMac` (UI SwiftUI/AppKit) e `DiscotecaCoreTests` (Swift Testing).

| Camada | Arquivo | Principais tipos e funções | Estado atual / lacunas observadas |
|---|---|---|---|
| **API OpenSubsonic** | `Sources/DiscotecaCore/SubsonicClient.swift` | `Song`, `LyricLine`, `Lyrics`, `SubsonicClient` (`ping`, `songs`, `songsPage`, `search`, `albums`, `albums(genre:)`, `genres`, `artists`, `artist`, `album`, `playlists`, `playlistSongs`, `scrobble`, `lyrics`, `stream`, `artwork`, `download`) | Autentica via `apiKey` (pareado) ou `u`/`t`/`s` (MD5). `Song` **não decodifica** `starred`, `userRating`, `playCount`, `created`, `played`, `replayGain`, `bpm`, `displayArtist`. Faltam endpoints: `getOpenSubsonicExtensions`, `star`/`unstar`, `setRating`, `getStarred2`, `getSimilarSongs2`, `getTopSongs`, `getRandomSongs`, `getSongsByGenre`, `createPlaylist`/`updatePlaylist`/`deletePlaylist`, `savePlayQueue`/`getPlayQueue`, `savePlayQueueByIndex`/`getPlayQueueByIndex`, `getInternetRadioStations`. `lyrics(_:)` não envia `enhanced=true`. |
| **Modelos & Filtro** | `Sources/DiscotecaCore/LibraryModels.swift`, `MusicFilter.swift` | `AlbumListType` (`recent`, `newest`, `frequent`, `random`, `alphabeticalByName`, `alphabeticalByArtist`), `Album`, `Artist`, `Playlist`, `SearchResults`, `MusicFilter` | `AlbumListType` não inclui `starred` nem `highest`. `MusicFilter` remove episódios de podcast de todas as listas musicais. |
| **Áudio & Espectro** | `Sources/DiscotecaCore/PlaybackSpectrum.swift` | `PlaybackSpectrum` (`MTAudioProcessingTap` pre-effects + `vDSP` FFT 2048 pts, 32 bandas logarítmicas 40 Hz–16 kHz, lock-free com `OSAllocatedUnfairLock`) | **Já faz captura PCM real em tempo real** sem alterar o áudio. Hoje alimenta apenas `PlayerWaveform`. Não aplica ganho (ReplayGain) nem EQ. |
| **Player & Fila** | `Sources/DiscotecaMac/Stores/LibraryStore.swift` | `LibraryStore` (`AVPlayer` simples, `QueueItem(id: UUID, song: Song)`, `queue`, `queueIndex`, `upNext`, `play(_:in:)`, `play(_:shuffled:)`, `playNext`, `enqueue`, `jump`, `removeFromQueue`, `previous`, `next`, `togglePlayback`, `seek`, `seekRelative`, `scrobbleIfListened`, `download`, `removeDownload`) | **Lacunas críticas:** (1) não existe estado `shuffle` persistente/alternável (só embaralhamento one-shot em `play(_:shuffled:)`); (2) não existe `repeat` (`off`/`all`/`one`); (3) `previous()` não volta a `0:00` quando `elapsed > 3s`; (4) não há reordenação (`move`) nem `clearQueue`, nem histórico; (5) usa `AVPlayer` com `replaceCurrentItem` no `didPlayToEndTimeNotification` (não é gapless); (6) **zero integração com `MPNowPlayingInfoCenter` / `MPRemoteCommandCenter`** (teclas de mídia e Central de Controle do macOS não funcionam); (7) não persiste fila/posição/volume/modos entre sessões. |
| **Navegação & Cache** | `Sources/DiscotecaMac/Stores/LibraryBrowser.swift`, `Navigation.swift` | `AlbumSort` (`title`, `artist`, `added`), `LibraryBrowser` (cache em `~/Library/Caches/Discoteca/Browse/<identity>.json`, paginação sob demanda `albumPage=60`, `songPage=150`), `Navigator` (`SidebarItem`, `Page`, `InfoItem`, `SidePanel`) | `albumSort` não persiste entre sessões. `songs` carrega em páginas de `search3(query: "")` sem ordenação configurável. Não há seção/atalho de Favoritas nem Rádios. |
| **Barra & Painéis do Player** | `Sources/DiscotecaMac/Views/PlayerBar.swift`, `QueueView.swift`, `LyricsView.swift`, `PlayerWaveform.swift` | `PlayerBar`, `QueueView`, `LyricsView`, `PlayerWaveform` (`WaveformMode`: `fixed` / `animated`) | `PlayerBar` tem capa, título/artista clicáveis, anterior/play-pause/próxima (ou ±15s em podcast), waveform + slider, letra, fila (`⌥⌘U`) e volume. **Faltam:** botões de curtir, shuffle, repeat, AirPlay, botão expandir tela cheia/mini player. `QueueView` só lista `Tocando agora` + `A seguir` com remover e clique duplo (sem arrastar, sem limpar, sem histórico, sem autoplay). `LyricsView` destaca e rola automaticamente, mas **linhas não são clicáveis para seek** e não suporta palavra-a-palavra. |
| **Listas & Tabelas** | `Sources/DiscotecaMac/Views/SongsView.swift`, `TrackRow.swift`, `AlbumViews.swift`, `ArtistViews.swift`, `ListenNowView.swift`, `SearchView.swift` | `SongsView`, `DownloadsView`, `PlaylistsView`, `PlaylistPage`, `TrackList` (`album`/`cover`/`table`), `TrackRow`, `AlbumCard`, `AlbumPage`, `ArtistPage` | `TrackList.columnHeader` exibe 4 colunas fixas (**Título**, **Artista**, **Álbum**, **Duração**) como `Text` estáticos com `.accessibilityHidden(true)` — **sem clique para ordenar**, sem redimensionar/configurar colunas e sem coluna de curtida/avaliação. `PlaylistsView` é somente leitura (sem criar/editar/excluir). |
| **Menus, Atalhos & Visual** | `Sources/DiscotecaMac/App/DiscotecaMacApp.swift`, `Views/ContentView.swift`, `Views/Menus.swift`, `Views/DiscotecaVisuals.swift`, `Views/AppearanceSettingsView.swift`, `Views/InfoSheet.swift` | `SongMenu`, `AlbumMenu`, `DiscotecaPalette` (paleta roxa `#c3abff` / coral `#ff9d93` sobre fundo índigo `#151627`), `DiscotecaPressStyle`, `SceneryArt` (8 artes decorativas) | Atalhos atuais: `Space` (play/pause), `⌘←`/`⌘→` (anterior/próxima), `⌘F` (busca), `⌥⌘U` (fila), `⌘1–7` (seções), **`⌘R` (Atualizar biblioteca em `ContentView.swift:53` — conflito direto com quem espera `⌘R` para Repeat)**. Não há `⌘I` (Info), `⌘L` (ir para faixa atual), `⌘↑`/`⌘↓` (volume), nem menu de playlist/artista completo. |
| **Offline & Podcasts** | `Sources/DiscotecaMac/Services/OfflineLibrary.swift`, `Stores/PodcastStore.swift`, `Sources/DiscotecaCore/PodcastClient.swift` | `OfflineLibrary` (`~/Library/Application Support/Discoteca/Offline/<identity>/<sha256>/`, salva áudio + `song.json` + `lyrics.json`), `PodcastStore` | Downloads funcionam offline com letras cacheadas; podcasts vêm do endpoint `/api/podcasts` da Vitrola Web (`:8475`). |
| **Testes** | `Tests/DiscotecaCoreTests/` | `LibraryBrowseTests`, `MusicFilterTests`, `PairingTests`, `PodcastClientTests`, `CompanionTests`, `NativeLibraryTests` | Boa base com `URLProtocol` stubado e teste opcional contra Navidrome real, mas **nenhum teste de motor de fila, shuffle, repeat, ordenação ou avaliação**. |

---

### 1.2 Cliente Mobile (`expo-client/`)

Projeto Expo SDK 58 / React Native 0.88 (`expo-client/package.json`), TypeScript 6, sem dependência de roteador externo (pilhas simples por aba em `src/nav/index.tsx`).

**Dependências já instaladas relevantes para este plano:**
- `expo-audio@58.0.12` (com patch nativo `patches/expo-audio+58.0.12.patch` que adiciona captura PCM via `TeeAudioProcessor` no Android e `MTAudioProcessingTap` no iOS emitindo evento `playlistSignal`),
- `expo-sensors@~58.0.5` (**instalado no `package.json`, mas atualmente não utilizado em nenhum arquivo** — pronto para giroscópio/parallax 3D!),
- `expo-linear-gradient`, `expo-image`, `expo-symbols`, `expo-secure-store`, `expo-file-system`, `expo-crypto`, `@react-native-community/slider`.
- **Não instaladas hoje:** `expo-glass-effect`, `expo-blur`, `expo-haptics`, `react-native-reanimated`, `react-native-gesture-handler`, `@shopify/react-native-skia`.

| Camada | Arquivo | Principais tipos e funções | Estado atual / lacunas observadas |
|---|---|---|---|
| **API OpenSubsonic** | `opensubsonic.ts` | `OpenSubsonicClient` (`ping`, `getAlbumList`, `getAlbum`, `getArtists`, `getArtist`, `getPlaylists`, `getPlaylist`, `createPlaylist`, `getRadioStations`, `getPodcasts`, `getSongsPage`, `search`, `toggleStar`, `scrobble`, `getLyricsBySongId`, `getStreamUrl`, `getDownloadUrl`, `getCoverArtUrl`) | `Song` já declara `starred?: string`, `playCount?: number`, `displayArtist`, `genres`, mas **faltam** `userRating`, `created`, `played`, `replayGain`, `bpm`. `toggleStar` e `createPlaylist` **já existem no cliente HTTP, mas não são chamados em nenhuma tela da UI**. Faltam `setRating`, `getStarred2`, `getSimilarSongs2`, `getTopSongs`, `updatePlaylist`, `deletePlaylist`, `savePlayQueueByIndex`/`getPlayQueueByIndex`, `getOpenSubsonicExtensions`. |
| **Catálogo & Mapeamento** | `src/data/catalog.ts`, `src/data/library.ts`, `src/data/index.tsx`, `src/data/podcast-filter.ts` | `useQuery`, `usePaged`, `useAlbumShelf`, `useAlbumPages`, `useSongPages`, `useArtists`, `useAlbum`, `useArtist`, `useSearch`, `usePlaylists`, `usePlaylist`, `useRadios`, `toTrack` | `toTrack()` **descarta** `starred` e `playCount` ao converter `Song` → `MediaTrack`! `useSongPages` usa `search3(query: "")` sem ordenação. Cache é apenas em memória (`Map`, TTL 3 min) — sem snapshot em disco para abertura instantânea offline do catálogo. |
| **Player & Fila** | `src/media/playback.ts`, `src/media/provider.tsx`, `src/media/types.ts` | `AudioPlayback` (sobre `expo-audio` `AudioPlaylist` — gapless nativo), `play`, `toggle`, `seek`, `next`, `previous` (volta a `0s` se `position > 3`), `clearQueue`, `playNext`, `addToQueue`, `jumpTo`, `moveUpcoming`, `removeUpcoming`, `setVolume`, `setShuffle`, `setRepeat`, `showOnLockScreen`, `reportListening`, fallback lossless → adaptativo MP3 | **Já tem shuffle, repeat (`off`/`all`/`one`), Play Next/Add to Queue, mover/remover da fila, lock screen e gapless nativo.** **Porém tem 5 lacunas/bugs críticos:** (1) `setShuffle()` chama `this.load(...)`, **destruindo e recriando toda a `AudioPlaylist`**, causando engasgo/rebuffer perceptível ao alternar aleatório; (2) `syncOriginalOrder()` retorna cedo quando `shuffle === true`, perdendo edições manuais de remoção/reordenação ao desligar shuffle; (3) `orderedQueue()` localiza a faixa atual via `findIndex` por `track.id` (quebra com duplicatas na fila); (4) **não persiste** fila, posição, `shuffle` ou `repeat` entre reinícios; (5) não tem histórico, autoplay, `playbackRate` exposto (mesmo `AudioPlaylist.playbackRate` já existindo no `expo-audio`!), sleep timer ou sync de fila. |
| **Letras & Espectro** | `src/media/lyrics.ts`, `src/media/spectrum.ts`, `src/ui/waveform.tsx` | `getLyricsLines`, `getActiveLyricIndex`, `SignalSpectrum` (FFT JS 1024 pts, 32 bandas), `ProgressWave`, `LiveWave`, `useReducedMotion` | `getLyricsLines` faz parse de LRC + OpenSubsonic estruturado, **mas descarta ativamente marcações palavra-a-palavra** (`line.replace(wordTimestamp, '')` na linha 22). `ProgressWave` usa `Animated.Value` por barra (32 views) — funcional, mas limitado frente a Skia/GPU. |
| **UI do Player** | `src/ui/player.tsx`, `src/ui/actions.tsx`, `src/ui/primitives.tsx` | `PlayerSheetProvider` (`PanResponder` + `Animated`), `MiniPlayer`, `Player` (responsivo retrato/paisagem/tablet), `NowPlaying`, `Controls`, `Lyrics` (toque na linha faz seek!), `Queue` (botões ↑/↓/✕, sem drag-and-drop e sem botão Limpar), `ActionsProvider` (bottom sheet + `Details`) | `Player` usa gradiente estático `theme.hero` (não deriva cores da capa). Não há botão de curtir/coração, nem seletor AirPlay/saída, nem timer/velocidade. Em `Controls`, podcasts pulam ±5s (vs ±15s no Mac). `primitives.tsx` não mapeia ícones de coração (`heart`/`heart.fill`) nem estrela (`star`). |
| **Telas & Navegação** | `src/nav/index.tsx`, `src/ui/screens/*.tsx`, `src/ui/settings.tsx` | 3 abas (`Início`, `Buscar`, `Biblioteca`), chips de seção (`Artistas`, `Álbuns`, `Músicas`, `Playlists`, `Podcasts`, `Rádios`, `Downloads`), ordenação de Álbuns (`A–Z`, `Artista`, `Recentes` não persistida) | `SongsSection` não tem ordenação nem filtro rápido. `PlaylistsSection` é somente leitura. `app.json` ainda usa `br.com.discoteca.mobile` / `discoteca://` (ver Riscos: migração para `org.selfstream.vitrola` / `vitrola://` definida em `AGENTS.md`). |
| **Testes** | `src/data/podcast-filter.test.ts` | Apenas 1 arquivo de teste (`node --test`) | Nenhum teste unitário para fila, shuffle, repeat, ordenação, letras ou avaliações. |

---

## 2. Matriz de Paridade com o Apple Music (macOS e iOS)

Legenda de status: **Sim** (completo), **Parcial** (existe com lacunas relevantes), **Não** (ausente).  
Especificação validada contra **OpenSubsonic** (`opensubsonic.netlify.app`), **Navidrome** e **Apple Music** (macOS/iOS 2025–2026).

| # | Recurso | Apple Music (macOS / iOS) | Vitrola Mac | Vitrola Expo | Suporte OpenSubsonic / Navidrome (endpoint / extensão / campo) | Fase |
|---:|---|---|---|---|---|---|
| 1 | **Modo aleatório (Shuffle)** | Sim (preserva faixa atual, restaura ordem ao desligar) | **Parcial** (só one-shot em botão "Aleatório", sem toggle na barra) | **Parcial** (toggle existe, mas recria `AudioPlaylist` com corte de áudio e perde edições) | Cliente puro (estado local; opcionalmente combinado com `getRandomSongs` para biblioteca inteira) | **P0** |
| 2 | **Repetição (`off` / `all` / `one`)** | Sim (3 estados; "próxima" manual em `one` pula de faixa) | **Não** | **Parcial** (3 estados funcionam, mas `next()` em fila de 1 faixa com `one` não reinicia e estado não persiste) | Cliente puro | **P0** |
| 3 | **Tocar a seguir / Tocar por último** | Sim (*Play Next* / *Play Later* — iOS também tem *Add to Queue*) | **Sim** (`playNext` / `enqueue` em `SongMenu` e `AlbumMenu`; falta em `Artist`/playlist) | **Sim** (`playNext` / `addToQueue` em faixa/álbum/playlist; falta em artista) | Cliente puro | **P0** |
| 4 | **Fila editável (arrastar, remover, limpar) & Autoplay (`∞`)** | Sim (drag-to-reorder, remover, limpar fila, botão `∞` Continuar Tocando) | **Parcial** (remover e pular existem; faltam arrastar, limpar e `∞` Autoplay) | **Parcial** (↑/↓ e remover existem; faltam drag-and-drop, swipe-to-remove, limpar e `∞` Autoplay) | Autoplay via `getSimilarSongs2` (`id` do artista/faixa, `count`), fallback `getSongsByGenre` / `getRandomSongs` | **P0** (editar/limpar) / **P1** (Autoplay `∞`) |
| 5 | **Histórico de reprodução** | Sim (acima/abaixo da fila "A seguir", com replay e Limpar) | **Não** | **Não** | Local por sessão + sincronizável com `getAlbumList2?type=recent` e campo `Child.played` | **P1** |
| 6 | **Ordenação e filtros da lista** (título, artista, álbum, duração, adição, plays, ano, avaliação/curtida) | Sim (cabeçalhos clicáveis no Mac; menu ordenar/filtrar no iOS) | **Parcial** (só Álbuns: título/artista/adição; Músicas/Playlists/Downloads sem ordenação nem filtro) | **Parcial** (só Álbuns: A–Z/artista/recentes; Músicas/Playlists/Downloads sem ordenação nem filtro) | `Child` retorna `title`, `artist`, `album`, `duration`, `created`, `playCount`, `year`, `starred`, `userRating`. **Atenção:** `search3` não aceita parâmetro `sort`; ordenação de Músicas exige índice local incremental ou paginação completa em cache (ver §6.2 e §7) | **P0** (colunas core + persistência) / **P1** (filtros + métricas extras) |
| 7 | **Colunas configuráveis (macOS)** | Sim (clique direito no cabeçalho para mostrar/ocultar e redimensionar colunas) | **Não** (4 colunas fixas em `TrackRow.swift`) | N/A (mobile usa sublinhas/badges) | Dados disponíveis no objeto `Child` OpenSubsonic (`year`, `playCount`, `created`, `userRating`, `starred`, `genre`, `bitRate`, `suffix`) | **P1** |
| 8 | **Busca na biblioteca + filtro rápido na tela** | Sim (busca global `⌘F` + barra de filtro local `⌥⌘F` em listas/playlists) | **Parcial** (busca global `search3` com `⌘F`; sem filtro instantâneo dentro de Músicas/Playlist/Downloads) | **Parcial** (aba Buscar com `search3`; sem filtro dentro de Playlist/Downloads/Músicas) | `search3` (`query`, `artistCount`, `albumCount`, `songCount`, offsets) + filtro client-side em listas carregadas | **P1** |
| 9 | **Playlists (criar, editar, reordenar, deletar) & Smart Playlists** | Sim (CRUD completo + Smart Playlists no Mac) | **Parcial** (somente leitura via `getPlaylists`/`getPlaylist`) | **Parcial** (somente leitura na UI; `createPlaylist` existe em `opensubsonic.ts` sem UI) | `createPlaylist`, `updatePlaylist` (`playlistId`, `name`, `comment`, `public`, `songIdToAdd`, `songIndexToRemove`), `deletePlaylist`. **Smart Playlists:** OpenSubsonic expõe `.nsp` do Navidrome como playlists somente leitura; CRUD de regras dinâmicas só via arquivos `.nsp` ou API nativa Navidrome (ver §7) | **P1** (CRUD estáticas) / **P2** (Smart Playlists) |
| 10 | **Favoritos ("Likes"), "Sugerir menos" & Avaliações 1–5 estrelas** | Sim (estrela/coração na linha no hover e fixo quando favoritado + player; *Suggest Less*; 1–5 estrelas opcional no Mac) | **Não** | **Não** (`toggleStar` existe em `opensubsonic.ts`, sem UI nem modelo `MediaTrack`) | `star` / `unstar` (`id`, `albumId`, `artistId`), `setRating` (`id`, `rating` `0`–`5`), `getStarred2`, `getAlbumList2?type=starred`, `Child.starred` e `Child.userRating` | **P0** (Likes + menu + atalho) / **P1** (Não curti + 1–5★) |
| 11 | **Crossfade (e AutoMix)** | Sim (Crossfade 1–12 s; AutoMix por BPM/tom no iOS/macOS 26 em Lossless padrão) | **Não** | **Não** (`expo-audio` `AudioPlaylist` não tem crossfade nativo) | Cliente puro (`Child.bpm` disponível no OpenSubsonic para futuro crossfade inteligente/AutoMix básico) | **P2** |
| 12 | **Reprodução Gapless** | Sim (nativo) | **Não** (`AVPlayer` troca item no fim da faixa, gerando pausa perceptível em álbuns ao vivo/contínuos) | **Sim** (`expo-audio` `AudioPlaylist` faz pré-carregamento e transição gapless nativa) | Streaming HTTP padrão (`stream.view?format=raw`) + `AVQueuePlayer` (Mac) / `AudioPlaylist` (Expo) | **P1** (Mac) |
| 13 | **Normalização de volume (Sound Check / ReplayGain)** | Sim (*Sound Check* nativo em macOS/iOS) | **Não** | **Não** | **OpenSubsonic `Child.replayGain`:** `trackGain`, `albumGain`, `trackPeak`, `albumPeak`, `baseGain`, `fallbackGain` (suportado pelo Navidrome) | **P1** |
| 14 | **Equalizador (EQ)** | Sim (EQ 10 bandas + presets no Mac `⌥⌘E`; presets no iOS) | **Não** | **Não** | Cliente puro (`AVAudioUnitEQ` no Mac; AudioEffect `Equalizer` / `AVAudioEngine` no mobile) | **P2** |
| 15 | **Timer de sono (Sleep Timer)** | Parcial (iOS via Relógio "Parar Reprodução"; nativo em Podcasts) | **Não** | **Não** | Cliente puro (15/30/45/60 min ou "Fim da faixa atual", com fade-out de 5 s) | **P1** |
| 16 | **Velocidade de reprodução** | Parcial (nativo em Apple Podcasts `0.5x–2x`; não em música) | **Não** (`AVPlayer.rate` não exposto) | **Não** (`AudioPlaylist.playbackRate` existe no `expo-audio`, mas não está exposto) | Cliente puro (essencial para Podcasts; opcional para música) | **P1** |
| 17 | **Letras sincronizadas (linha e palavra-a-palavra)** | Sim (sincronizadas linha e palavra-a-palavra, blur em linhas inativas, tradução, Sing, clique para seek) | **Parcial** (sincronizadas por linha + auto-scroll; sem clique para seek, sem palavra-a-palavra, sem blur) | **Parcial** (sincronizadas por linha + toque para seek; descarta timestamps `<mm:ss.xx>` de palavra; sem blur) | **OpenSubsonic `songLyrics` v2:** `getLyricsBySongId?id=...&enhanced=true` retorna `structuredLyrics` com `cueLine` / `cue` (`start`, `end`, `byteStart`, `byteEnd`) e camadas (`kind`: `main`/tradução) | **P1** (seek no Mac + blur) / **P2** (palavra-a-palavra `enhanced`) |
| 18 | **Miniplayer / Janela flutuante & Tela cheia "Tocando agora"** | Sim (MiniPlayer `⌥⌘M`/`⇧⌘M`, Tela Cheia `⇧⌘F` no Mac; mini bar + sheet full-screen no iOS) | **Parcial** (barra inferior fixa; **não tem tela cheia "Tocando agora" nem janela MiniPlayer flutuante**) | **Sim** (MiniPlayer + sheet full-screen; falta visual rico derivado da capa/glass) | Cliente puro | **P0** (Tela cheia Mac + visual) / **P1** (MiniPlayer flutuante Mac) |
| 19 | **Now Playing / Media Keys / Control Center / Lock Screen** | Sim (nativo completo) | **Não** (`MPNowPlayingInfoCenter` e `MPRemoteCommandCenter` ausentes!) | **Sim** (`setActiveForLockScreen` no `expo-audio`, com metadados, capa e comandos) | Cliente puro (`MediaPlayer` framework no Mac) | **P0** (Mac) |
| 20 | **AirPlay / Seletor de saída de áudio** | Sim (botão AirPlay na barra do Mac e no player iOS) | **Não** | **Não** | Cliente puro (`AVRoutePickerView` via `NSViewRepresentable` no Mac e `UIViewRepresentable`/módulo Expo no iOS; Cast opcional no Android) | **P1** |
| 21 | **Atalhos de teclado** | Sim (extenso no Mac e iPadOS com teclado físico) | **Parcial** (`Space`, `⌘←`/`⌘→`, `⌘F`, `⌥⌘U`, `⌘1–7`, `⌘R`=refresh) | **Não** (sem suporte a teclado físico em iPadOS/Android tablets) | Cliente puro (ver tabela de atalhos em §6.2) | **P0** |
| 22 | **Menus de contexto** | Sim (faixa, álbum, artista, playlist, fila — com curtir, playlist, fila, ir para, info) | **Parcial** (`SongMenu`, `AlbumMenu` e básico em `Artist`; faltam curtir, playlists, rádio/similares, menu na playlist e na barra do player) | **Parcial** (sheet em faixa/álbum/playlist; faltam curtir, playlists, rádio/similares, menu em artista) | Integra com `star`, `setRating`, `updatePlaylist`, `getSimilarSongs2` | **P0** (curtir + fila) / **P1** (playlists + rádio) |
| 23 | **Scrobbling** | Parcial (interno Apple; Last.fm exige app terceiro) | **Sim** (`scrobble` `submission=false` ao iniciar e `true` após `min(dur/2, 240s)`) | **Sim** (`reportListening` com mesma regra de 50% / 4 min) | `scrobble` (`id`, `submission`, `time`); Navidrome encaminha automaticamente para Last.fm / ListenBrainz | Mantido (+ fila offline de scrobbles em **P2**) |
| 24 | **Estatísticas / "Replay"** | Sim (Apple Music Replay mensal e anual) | **Não** (só prateleira "Mais tocados" por álbum) | **Não** (só prateleira "Mais tocados" por álbum) | `getAlbumList2?type=frequent`, `Child.playCount`, `Child.played`, `getStarred2` + log local leve de sessões para estatísticas mensais/anuais sem backend extra | **P2** |
| 25 | **Rádio de artista / música (Estações)** | Sim ("Criar Estação" a partir de qualquer faixa/artista + rádios ao vivo) | **Não** (nem rádios internet nem estações de similares) | **Parcial** (tem Rádios Internet `getInternetRadioStations`; não tem rádio de artista/faixa) | `getSimilarSongs2` (`id`, `count`), `getTopSongs` (`artist` ou `id` via extensão `topSongsByArtistId`), `getInternetRadioStations` | **P1** |
| 26 | **Downloads offline** | Sim (faixa, álbum, playlist, auto-download de favoritos) | **Sim** (`OfflineLibrary` faixa e álbum + letras; falta baixar playlist e auto-download de curtidas) | **Sim** (`OfflineDownloads` faixa, álbum, playlist + letras + barra de progresso; falta auto-download de curtidas) | `download.view` + `getLyricsBySongId` + `getCoverArt` | **P1** (playlist no Mac + auto-download opcional de curtidas) |

---

## 3. Avaliação por "Likes", "Não curti" e Estrelas (1–5)

### 3.1 Experiência de Interface (Lista, Player e Menus)

1. **Coluna dedicada de Curtida (Coração) nas listas (macOS — P0):**
   - Posicionada imediatamente antes da coluna **Duração** (ou à direita de Título, seguindo clareza visual; recomenda-se **antes de Duração**, como no Apple Music/Spotify, largura fixa `32 pt`, cabeçalho com ícone `heart` clicável para ordenar curtidas primeiro).
   - **Comportamento de visibilidade (paridade Apple Music):**
     - Faixa **curtida (`isStarred == true`)**: ícone `heart.fill` sempre visível em `palette.coral` (`#ff9d93` escuro / `#ff9188` claro — já existente em `DiscotecaPalette`!).
     - Faixa **não curtida**: oculto em repouso para não poluir a tabela; aparece suavemente (`heart` outline) ao passar o mouse na linha (`hovered`) ou quando a linha está selecionada pelo teclado/VoiceOver.
   - **Mobile (Expo — P0):**
     - Nas linhas (`TrackRow`), exibir um discreto indicador `heart.fill` (14 pt, `theme.coral`) quando curtida, botão rápido de curtir no **MiniPlayer** (opcional em telas largas) e destaque principal no **Player em tela cheia** (ao lado do título/artista) + primeira ação no menu de toque longo (`ActionsProvider`).
2. **Player (Barra inferior, Tela cheia e MiniPlayer — P0):**
   - Botão de coração sempre acessível em um clique/toque ao lado do bloco `nowPlaying` na `PlayerBar` (Mac), no cabeçalho/rodapé de controles da tela cheia (Mac e Expo) e no MiniPlayer flutuante.
   - Desabilitado para itens `isPodcast` e `kind == 'radio'`.
3. **"Sugerir menos" / Não curti (P1):**
   - Nunca ocupa coluna fixa nem polui a barra principal; vive no **menu de contexto** da faixa (`hand.thumbsdown` — "Sugerir menos") e no botão `⋯` do player.
   - Quando marcada como "Não curti", a faixa ganha discreta opacidade reduzida (`0.6`) em listas de recomendação/rádio e um indicador sutil no menu ("Remover ‘Sugerir menos’").
4. **Avaliação de 1–5 estrelas como coluna opcional (P1):**
   - Desativada por padrão (assim como no Apple Music, que esconde *Star ratings* atrás de *Ajustes › Geral*).
   - Ativável em **Ajustes › Biblioteca › Mostrar avaliações por estrelas (1–5)** e via menu de clique direito no cabeçalho de colunas no Mac.
   - Na lista: 5 estrelas interativas (clique na estrela `N` define `rating = N`; clicar novamente na mesma estrela ou no ponto `×` à esquerda zera para `0`). Também disponível no `InfoSheet` / `Details` e submenu "Avaliação" do menu de contexto.

### 3.2 Mapeamento para OpenSubsonic e Decisão para "Não curti"

| Ação do Usuário | Endpoint OpenSubsonic | Parâmetros | Campo no `Child` / `Album` / `Artist` | Efeito no Navidrome |
|---|---|---|---|---|
| **Curtir** (faixa / álbum / artista) | `GET /rest/star.view` | `id=<songId>` (ou `albumId` / `artistId`) | `starred: "2026-11-24T..."` | Marca `starred = true` (`loved` em Smart Playlists `.nsp`) |
| **Descurtir** | `GET /rest/unstar.view` | `id=<songId>` (ou `albumId` / `artistId`) | `starred: nil` | Remove `starred` |
| **Avaliar 1–5 estrelas** | `GET /rest/setRating.view` | `id=<songId>&rating=1..5` | `userRating: 1..5` | Atualiza `rating` no banco do Navidrome |
| **Remover avaliação** | `GET /rest/setRating.view` | `id=<songId>&rating=0` | `userRating: nil` (ou `0`) | Zera `rating` |
| **Listar favoritos** | `GET /rest/getStarred2.view` | (opcional `musicFolderId`) | `starred2.{song,album,artist}` | Retorna todos os itens curtidos do usuário |

**Decisão arquitetural para "Sugerir menos" / Não curti:**
> **Decisão recomendada:** mapear **"Sugerir menos" para `setRating(id, 1)`** (com exclusão mútua automática contra `star`: clicar "Sugerir menos" em uma faixa curtida chama `unstar(id)` + `setRating(id, 1)`; clicar "Curtir" em uma faixa com `rating == 1` chama `star(id)` + `setRating(id, 0)`).

- **Por quê `rating = 1` em vez de armazenamento puramente local?**
  1. **Sincronização imediata sem backend customizado:** Mac, iPhone, Android e Vitrola Web enxergam o mesmo `userRating == 1` via OpenSubsonic padrão.
  2. **Integração nativa com Smart Playlists `.nsp` do Navidrome:** permite regras como `{"isNot": {"rating": 1}}` em playlists automáticas sem depender do cliente estar aberto.
  3. **Semântica compatível com 1–5 estrelas:** quem ativa estrelas de 1–5 já atribui 1 estrela exatamente às faixas que não quer ouvir no aleatório/rádio.
- **Mitigação de risco:** se o usuário ativar "Avaliações por estrelas (1–5)", o app exibe uma nota clara nos Ajustes explicando que faixas com 1 estrela são tratadas como "Sugerir menos" pelo shuffle inteligente e pelo autoplay (com toggle opcional para desvincular se o usuário quiser).

### 3.3 Como Curtidas e Avaliações Alimentam o Ecossistema do Player

1. **Shuffle Inteligente (P1):**
   - Faixas com `userRating == 1` ("Sugerir menos"): **excluídas** do shuffle de biblioteca/rádio (e movidas para o fim com peso `0.05` quando o usuário embaralha explicitamente um álbum/playlist específico).
   - Faixas curtidas (`isStarred`) ou `userRating >= 4`: recebem **peso `1.6x–2.0x`** na amostragem ponderada (sem quebrar a regra anti-repetição de artista consecutivo).
2. **Smart Playlists no Navidrome (`.nsp`):**
   - O repositório **já possui** `homelab-music/playlists/09 - Favoritas Lossless.nsp` usando `{"is": {"loved": true}}` ordenado por `dateLoved desc` — ou seja, assim que o botão de coração chamar `star.view`, a playlist **Favoritas Lossless** passa a funcionar automaticamente!
   - Presets `.nsp` adicionais sugeridos (documentados para fase posterior no servidor, sem alterar `homelab-music/` agora):
     - *Mais Tocadas Curtidas* (`loved == true` AND `playCount > 0`, sort `playCount desc`)
     - *Descobertas Sem Rejeitadas* (`playCount == 0` AND `rating != 1` AND `genre != Podcast`, sort `random`)
     - *5 Estrelas* (`rating == 5`, sort `lastPlayed asc`)
   - Além disso, adicionar na seção **Biblioteca** (ou no topo de **Playlists**) uma entrada nativa **"Favoritas"** alimentada por `getStarred2` para acesso instantâneo mesmo em servidores sem arquivos `.nsp`.
3. **Autoplay de Similares (`∞`) e Rádio de Faixa/Artista (P1):**
   - Ao receber candidatas de `getSimilarSongs2` ou `getSongsByGenre`: filtrar fora `userRating == 1`, remover faixas presentes no histórico recente (últimas 25 faixas), priorizar faixas curtidas ou `userRating >= 4` em ~30% dos slots para sensação de familiaridade + 70% de descoberta.

### 3.4 Atualização Otimista, Sincronização e Atalho de Teclado

- **Atualização otimista com rollback (P0):**
  1. Manter um **repositório reativo central de anotações por `songId`** (`AnnotationStore` em `LibraryStore` no Mac; `useAnnotations` no `DataProvider` do Expo) indexado por `mediaId` (`starred: Bool`, `rating: Int`). Todas as telas (`SongsView`, `AlbumPage`, `PlaylistPage`, `SearchView`, `QueueView`, `PlayerBar`, `FullScreenPlayer`) leem esse overlay em cima do objeto `Song`/`MediaTrack`, garantindo consistência instantânea sem recarregar listas inteiras.
  2. Ao clicar no coração: inverter o estado local imediatamente (latência 0 ms), disparar animação/partículas e chamar `star`/`unstar` em background.
  3. **Em caso de erro HTTP/rede ou timeout:** reverter o estado anterior, exibir aviso não-intrusivo (`playerMessage` / `ToastPill`: *"Não foi possível salvar a curtida. Confira a conexão."*).
  4. **Offline:** se `isOnline == false`, bloquear com aviso curto (P0) ou enfileirar mutação pendente para replay ao reconectar (P2, junto com fila offline de scrobbles).
  5. **Sincronização entre Mac, celular e web:** ao abrir o app, voltar do background (`AppState` / `didBecomeActiveNotification`) ou puxar para atualizar, chamar `getStarred2` leve em background e reconciliar o `AnnotationStore` (last-write-wins do servidor, preservando mutações em voo).

- **Confirmação do atalho de teclado no Apple Music (verificado na documentação Apple Support):**
  - No **Apple Music para macOS**, **`⌘L` NÃO é "Curtir"** — `⌘L` é **"Ir para a faixa atual"** (*Show Current Song in Library*). O Apple Music não possui atalho nativo padrão para *Favorite/Love* nem para *Shuffle* ou *Repeat*.
  - **Recomendação para o Vitrola macOS (sem colisões):**
    - **`⌘L`** → **Mostrar faixa atual na lista** (paridade fiel com Apple Music).
    - **`⇧⌘L`** → **Curtir / Descurtir faixa atual** (ou faixa selecionada na lista quando o foco estiver na tabela).
    - Ver tabela completa de atalhos e resolução do conflito de `⌘R` em [§6.2](#62-plano-detalhado-p0-núcleo--experiência-do-player).

---

## 4. Direção Visual & Experiência do Player ("Vidro Acústico & Vinil")

### 4.1 Conceito Original (identidade própria do Vitrola, não cópia do Apple Music)

O Apple Music privilegia uma estética editorial minimalista branca/vermelha com foco em catálogo de streaming. O **Vitrola** é um tocador pessoal lossless com alma de equipamento hi-fi e coleção física de discos — e já possui uma identidade cromática reconhecível (`DiscotecaPalette`: índigo profundo `#151627`, lavanda `#c3abff`, coral `#ff9d93`, e os 8 cenários ilustrados de `SceneryArt`).

A direção visual proposta — **"Vidro Acústico & Vinil"** — combina três pilares:
1. **Atmosfera viva da capa:** a capa do álbum não é um quadrado estático; suas 4 cores dominantes tingem um fundo orgânico em movimento lento (`MeshGradient`), enquanto o vidro translúcido refrata essas cores atrás dos controles.
2. **Objeto tátil em 3D:** no modo "Tocando agora", a capa responde com profundidade física real (inclinação parallax pelo mouse no Mac e giroscópio no celular, reflexo especular suave na borda) e oferece um **modo "Vinil"** opcional em que um disco preto fosco com micro-ranhuras e selo central (usando a própria capa) desliza parcialmente para fora da capa e gira suavemente a 33⅓ RPM enquanto a música toca.
3. **Som visível com precisão:** evolução do espectro FFT real que **já existe** em ambos os clientes (`PlaybackSpectrum.swift` e `SignalSpectrum` + `PlaylistSignal`), passando de barras simples para um visualizador GPU fluído (halo/aura reativo a subgraves atrás da capa + onda espectral contínua) que respira com a música sem competir com a legibilidade.

### 4.2 Superfícies & Liquid Glass (macOS 26 / iOS 26 + Fallbacks)

Confirmado na documentação Apple SwiftUI (macOS 26 / iOS 26):
- **macOS 26+ (SwiftUI nativo):**
  - Agrupar controles flutuantes (cápsula de transporte, barra do player em modo tela cheia, pílula de ações rápidas, abas Fila/Letra) dentro de `GlassEffectContainer(spacing: 14)` para permitir fusão óptica (*morphing*) quando elementos se aproximam ou mudam de estado.
  - Aplicar `.glassEffect(.regular.interactive(), in: Capsule())` em botões/pílulas de controle e `.glassEffect(.regular.tint(dominantAccent.opacity(0.18)), in: RoundedRectangle(cornerRadius: 22, style: .continuous))` nos painéis flutuantes (MiniPlayer, dock do player).
  - Usar `.glassEffectID(_:in: namespace)` combinado com `matchedGeometryEffect` para morphing contínuo entre **barra inferior → controles da tela cheia → mini player flutuante**.
- **Fallback macOS 14 / 15 (`#available(macOS 26, *)`):**
  - Encapsular em um `ViewModifier` único `VitrolaGlassModifier`:
    - `macOS 26+`: `.glassEffect(...)`
    - `macOS 14–15`: `.background(.ultraThinMaterial, in: shape)` + borda especular `LinearGradient` (`white.opacity(0.28)` no topo → `white.opacity(0.05)` na base, `0.75 pt`) + sombra difusa suave.
    - Quando `accessibilityReduceTransparency == true`: superfície opaca `palette.surface` com borda `palette.border` de alto contraste (1 pt), desativando `.glassEffect` e materiais translúcidos.
- **iOS 26+ / Expo (`expo-client`):**
  - Usar `expo-glass-effect` (`GlassView`, `isLiquidGlassAvailable()`) envolvendo o MiniPlayer flutuante (cápsula acima da tab bar), pílulas de modo na tela cheia e controles de ação. **Atenção técnica confirmada:** evitar animar `opacity` no pai de um `GlassView` (causa downgrade da refração nativa no iOS 26); animar apenas `transform` (`translateY`, `scale`).
  - **Fallback iOS < 26 / Android:** `expo-blur` (`BlurView` com `intensity={55}`) no iOS < 26; no Android, superfície semitransparente tingida (`surface` 86% + borda especular) em P0 e shader Skia/AGSL de refração suave opcional em P2.

### 4.3 Componentes Visuais Principais

| Componente | macOS (`mac-companion`) | Mobile (`expo-client`) | Detalhes de comportamento |
|---|---|---|---|
| **Fundo Mesh derivado da capa** | Extração de 4–6 cores dominantes da capa (`CGImage` downscaled 24×24 em `Task.detached`, k-means leve + ajuste de luminância para contraste WCAG AA ≥ 4.5:1). **macOS 15+:** `MeshGradient(width: 3, height: 3, points:, colors:)` com drift senoidal lento (ciclo ~18s, modulado sutilmente pela energia de graves do `PlaybackSpectrum`). **macOS 14:** `Canvas` com 4 gradientes radiais suaves sobrepostos. | Extrator leve de paleta a partir de miniatura 32×32 (ou cores de fallback da `Palette`) alimentando `LinearGradient` em camadas (P0) e **RuntimeShader Skia** (mesh 3×3 GPU, P1) com crossfade de 600 ms na troca de faixa. | Ao pausar, o drift desacelera até parar suavemente (ease-out 1.2s). Com `ReduceMotion`, exibe gradiente estático derivado da capa. |
| **Capa em 3D + Vinil opcional** | `rotation3DEffect` nos eixos X/Y (±8°) dirigido por `onContinuousHover` normalizado com mola (`spring(response: 0.35, dampingFraction: 0.78)`), camada de brilho especular (`LinearGradient` diagonal que acompanha o ângulo), sombra dinâmica que desloca oposta à inclinação. **Modo Vinil (toggle discreto no canto ou Ajustes):** disco SVG/Canvas + gradiente cônico metálico de micro-ranhuras + rótulo central com a capa, deslocando 38% para a direita e girando a 33⅓ RPM (`TimelineView`) enquanto `isPlaying`. | **Reaproveita `expo-sensors` (`DeviceMotion`) já instalado!** Leituras a 30 Hz suavizadas em worklet Reanimated (`useDerivedValue` + `withSpring`) inclinam a capa ±7° (`perspective: 900`, `rotateX`, `rotateY`) com camada especular. No modo Vinil (Skia/Reanimated), o disco desliza para cima ou para a direita em paisagem e gira a 33⅓ RPM. | Ao pausar: capa reduz escala para `0.92` (como sensação física de repouso) e o vinil recolhe parcialmente para dentro da capa. Com `ReduceMotion`: capa plana sem rotação nem giroscópio. |
| **Visualizador reativo ao áudio** | Evolui `PlaybackSpectrum.swift` (já existente, `MTAudioProcessingTap` + `vDSP` FFT 32 bandas) para expor também `bassEnergy` (40–150 Hz) e `midEnergy` (150–2000 Hz). Três modos em Ajustes/Player: **Fixa**, **Espectro Fluido** (curva Catmull-Rom preenchida com shader Metal `ShaderLibrary.vitrolaWave` via `.layerEffect`/`.colorEffect`), e **Aura** (halo suave atrás da capa pulsando com `bassEnergy`). | Evolui `SignalSpectrum` (`src/media/spectrum.ts`) + patch nativo `PlaylistSignal` (já existente!) para alimentar um `<Canvas>` Skia (P1) em vez de 32 `Animated.View` individuais, reduzindo trabalho da bridge/UI. | Pausa automaticamente o tap PCM quando o modo está em `Fixa`, música pausada, janela oculta ou app em background. |
| **Transições coreografadas** | `Namespace` compartilhado com `matchedGeometryEffect` na capa + `.glassEffectID` na cápsula de controles: clique na capa da `PlayerBar` expande a capa até o centro da tela cheia **"Tocando agora"** (overlay sobre a janela ou modo palco dedicado), mantendo fila/letra deslizando lateralmente com vidro. | `PlayerSheetProvider` migrado para **Reanimated + Gesture Handler** (arrastar para abrir/fechar a 60–120 fps no thread nativo) com morph suave da capa do MiniPlayer flutuante até a capa central da tela cheia. | Sem "pulos" de layout; com `ReduceMotion`, usa crossfade de 180 ms. |
| **Letras sincronizadas cinematográficas** | **P0/P1:** linhas clicáveis para `seek(line.start / 1000)`, escala e peso maiores na linha ativa, desfoque progressivo `.blur(radius: min(3.5, distance * 1.1))` e opacidade escalonada nas linhas distantes (blur some imediatamente quando o usuário rola manualmente para ler!). **P2:** suporte a `getLyricsBySongId?enhanced=true` (`cueLine`/`cue`) + LRC `<mm:ss.xx>` com preenchimento gradual palavra-a-palavra via máscara/shader. | **P1:** blur/opacidade progressiva por distância da linha ativa (com Skia ou opacidade+escala nativa sem custo de blur excessivo no Android), mantendo toque para seek já existente. **P2:** parser `src/media/lyrics.ts` preservando `wordTimestamp` (`<mm:ss.xx>`) e `cueLine` do OpenSubsonic `enhanced=true` para destaque palavra-a-palavra. | Mantém botão "Acompanhar" quando o usuário rola manualmente; auto-retoma após 6s de inatividade (opcional). |
| **Microinterações & Háptica** | Botão de curtir com 6–8 partículas radiais em `palette.coral` + mola elástica (`.spring(bounce: 0.45)`) + `NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)` em Trackpads Force Touch. Botões de transporte com feedback elástico. | Animação de coração com anel expansivo + partículas leves em Reanimated/Skia + **`expo-haptics`** (`ImpactFeedbackStyle.Light` em play/pause/skip, `NotificationFeedbackType.Success` em curtir, `Selection` ao arrastar item na fila). | Todas as partículas e molas desligadas quando `ReduceMotion` está ativo (troca imediata de estado). |

### 4.4 Visões e Estados do Player

1. **Barra inferior integrada (macOS):** evoluída com visual flutuante sutil (margem 8–10 pt ou estilo `.bar` com `.glassEffect` no macOS 26), exibindo: Capa (clicável para abrir Tela Cheia "Tocando agora" com badge de expansão no hover) + Título/Artista + **Coração (curtir)** | **Shuffle** + Anterior + Play/Pause + Próxima + **Repeat** | Waveform + Slider + tempo | **AirPlay** + Letra + Fila + Volume + **Botão MiniPlayer**.
2. **Tela cheia "Tocando agora" (macOS novo em P0; Expo redesenhado em P0):**
   - **macOS:** camada imersiva dentro da janela (atalho `⇧⌘F` ou clique na capa na barra), fundo `MeshGradient` da capa, à esquerda Capa 3D (ou Vinil) + título/artista/álbum + coração + controles completos + timeline; à direita painel opcional alternável entre **Letra**, **Fila / Histórico** ou oculto (modo capa centralizada).
   - **Expo:** tela cheia com fundo dinâmico da capa, capa 3D central, pílulas glass para Letra / Fila / Histórico / AirPlay / Mais opções (Timer, Velocidade), controles de transporte com Shuffle/Repeat e botão Coração destacado.
3. **MiniPlayer flutuante (macOS — P1; Expo — P0 refinado):**
   - **macOS (`⌥⌘M` / `⇧⌘M`):** `Window` SwiftUI dedicada (`id: "miniplayer"`, ~`320×112 pt` compacta ou `320×380 pt` expandida com capa grande e fila recolhível, opção "Sempre no topo" via `NSWindow.Level.floating`), usando `GlassEffectContainer` no macOS 26.
   - **Expo:** MiniPlayer em cápsula flutuante com cantos contínuos (`borderRadius: 18`, margem horizontal 10 pt acima da barra de abas), fundo `GlassView` / `BlurView`, capa, título/artista, botão **Curtir** (em telas largas) + Play/Pause + barra de progresso fina integrada na base; gesto de deslizar horizontalmente para próxima/anterior faixa e para cima para abrir a tela cheia.
4. **Matriz de estados visuais (Mac e Expo):**
   - **Tocando (`playing`):** capa em escala `1.0`, vinil girando (se ativo), mesh em drift lento, visualizador reativo ativo, indicador `waveform` animado na linha da lista.
   - **Pausado (`paused`):** capa suavemente retraída (`0.93`, sombra mais próxima), vinil recolhido e parado, mesh congelado suavemente, visualizador em repouso.
   - **Carregando / Buffering (`loading` / `buffering`):** anel sutil ao redor do botão play/pause (sem substituir o layout), brilho *shimmer* discreto na timeline, texto "Carregando áudio…".
   - **Sem rede / Offline (`!isOnline`):** badge compacto `wifi.slash` ("Offline") próximo à qualidade do áudio; faixas não baixadas ficam atenuadas nas listas; faixas baixadas tocam normalmente com capa/letra do cache offline e selo "Offline"; botões de rede (similares, curtir) exibem estado claro sem travar a UI.
   - **Erro de reprodução (`error`):** faixa de aviso compacta em vidro tingido `danger`/`coral` com botão "Tentar novamente" e fallback automático para stream adaptativo (Expo já tem; replicar fallback de retry no Mac).

### 4.5 Orçamento de Desempenho e Políticas de Economia de Energia

| Métrica / Regra | Orçamento Alvo | Mecanismo de Garantia |
|---|---|---|
| **Taxa de quadros** | 60 fps estáveis (120 fps em ProMotion para gestos, molas e shaders) | Animações 100% em GPU/UI thread (SwiftUI `TimelineView`/Metal; Reanimated worklets/Skia). Zero `setState` React a 60 Hz! |
| **CPU do visualizador & FFT** | < 4% CPU no Mac (M-series) / < 6% no mobile | FFT a **30 Hz** (intervalo `33 ms`), interpolação visual a 60/120 Hz. `PlaybackSpectrum` já usa `vDSP` + lock-free; no Expo, evitar criar arrays JS por frame (reusar `Float32Array` compartilhado com Skia). |
| **GPU (Mesh & Blur)** | < 8% GPU | Renderizar `MeshGradient`/shader de fundo em escala baixa (`0.25x–0.5x` da resolução) com upscaling bilinear suave — visualmente idêntico e 4–16× mais leve. |
| **Pausa em segundo plano / janela oculta** | 0% de animação/FFT | **Mac:** observar `NSWindow.didChangeOcclusionStateNotification` (`.visible`), `NSApplication.didResignActiveNotification`, `ProcessInfo.processInfo.isLowPowerModeEnabled` → pausar `TimelineView`, shaders e `setReactiveWaveform(false)`. **Expo:** `AppState !== 'active'` já pausa `setWaveformForeground(false)`; estender para pausar `DeviceMotion` (`expo-sensors`), mesh e partículas. |
| **Acessibilidade** | 100% respeitado | `accessibilityReduceMotion` / `isReduceMotionEnabled` (desliga 3D, vinil, partículas, mesh animado, espectro); `accessibilityReduceTransparency` / `isReduceTransparencyEnabled` (substitui vidro por cores sólidas de alto contraste). |

### 4.6 Bibliotecas e APIs Concretas por Plataforma (Auditoria do que já existe vs. novas dependências)

| Plataforma | Já existe / Nativo do SO (custo zero de dep) | Nova dependência proposta (fase e justificativa) | Explicitamente **evitar** |
|---|---|---|---|
| **macOS (`mac-companion`)** | SwiftUI (`matchedGeometryEffect`, `rotation3DEffect`, `TimelineView`, `Canvas`), `MeshGradient` (macOS 15+), `.glassEffect` / `GlassEffectContainer` / `.glassEffectID` (macOS 26+), **Metal Shaders** (`ShaderLibrary`, `.colorEffect`, `.layerEffect`, macOS 14+), **AVFoundation** (`AVQueuePlayer`, `MTAudioProcessingTap` já em `PlaybackSpectrum.swift`, `AVAudioEngine`/`AVAudioUnitEQ` para P2), **AVKit** (`AVRoutePickerView`), **MediaPlayer** (`MPNowPlayingInfoCenter`, `MPRemoteCommandCenter`), **AppKit** (`NSHapticFeedbackManager`), **Accelerate** (`vDSP`). | **Nenhuma dependência externa de terceiros necessária!** Tudo resolvido com frameworks nativos da Apple + Swift 6. | **RealityKit / SceneKit** (peso desnecessário para capa 3D e disco de vinil — `rotation3DEffect` + Metal entregam 120 fps com fração de memória). |
| **Mobile (`expo-client`)** | `expo-audio@58.0.12` (com patch nativo PCM + `AudioPlaylist.playbackRate`), **`expo-sensors@~58.0.5` (já instalado e pronto para giroscópio 3D!)**, `expo-linear-gradient`, `expo-image`, `expo-symbols`, `expo-secure-store`, `expo-file-system`. | **P0:** `expo-haptics` (feedback tátil), `expo-blur` (fallback vidro iOS < 26), `expo-glass-effect` (Liquid Glass nativo iOS 26+ com `isLiquidGlassAvailable()`), `react-native-reanimated` + `react-native-gesture-handler` (sheet 120 fps, swipe-to-remove, drag-to-reorder da fila, 3D tilt no UI thread). **P1/P2:** `@shopify/react-native-skia` (mesh shader GPU, visualizador reativo GPU substituindo 32 views, vinil/reflexos, fallback vidro Android AGSL). | **`expo-gl` + `three`** (bundle pesado, cold start alto e consumo de bateria excessivo para capa 3D/vinil — Reanimated + Skia resolvem com 1/10 do footprint). |

---

## 5. Diferenciais Além do Apple Music e Integrações com o SelfStream Hub

### 5.1 Diferenciais de Produto (além do Apple Music)

1. **Fila sincronizada em tempo real entre Mac, celular e web (`savePlayQueueByIndex` / `getPlayQueueByIndex`):**
   - O Apple Music **não sincroniza a fila nem a posição exata** entre Mac e iPhone. Com a extensão OpenSubsonic `indexBasedQueue` (suportada nativamente pelo Navidrome, com fallback automático para `savePlayQueue`/`getPlayQueue` quando ausente em `getOpenSubsonicExtensions`), o Vitrola salva a fila, o índice atual (`currentIndex`, suportando faixas duplicadas) e a posição em milissegundos (`position`) ao pausar, trocar de faixa (com debounce de 3s) ou ir para background.
   - **UX sem surpresas ("Continuar ouvindo"):** ao abrir o outro aparelho e detectar `remote.changed > local.changed` de outro `changedBy`, mostrar um banner discreto e não intrusivo (*"Continuar de [Nome da Faixa] (02:14) no Mac?"* com botão **Retomar** / **Ignorar**), evitando sobrescrever silenciosamente a fila local.
2. **Shuffle Inteligente (Anti-repetição + Ponderado por Gosto):**
   - Algoritmo determinístico e testável (em `DiscotecaCore` e módulo puro TS) que:
     - Evita dois artistas iguais consecutivos (janela mínima configurável, padrão `k = 2` faixas entre o mesmo `artistId`, relaxando automaticamente se a fila for de um único artista);
     - Exclui `userRating == 1` ("Sugerir menos") em modos de descoberta/biblioteca;
     - Dá leve prioridade ponderada (`1.6x`) a curtidas e faixas pouco tocadas recentemente (`played` antigo), evitando o "viés de aglomeração" do Fisher-Yates puro.
   - Mantém opção **"Aleatório puro"** em Ajustes para puristas.
3. **"Smart Shuffle" (Intercalação de Descobertas):**
   - Além do Shuffle normal, um 3º estado opcional (ou toggle dentro da fila) intercala 1 faixa recomendada (`getSimilarSongs2` baseada na faixa/artista atual, filtrando `rating == 1` e duplicatas) a cada 3 faixas da fila, com badge visual ✨ *"Sugestão"* e botões rápidos **Curtir** / **Descartar**.
4. **Ordenação e preferências persistidas por tela:**
   - Diferente de players que resetam a ordenação ao trocar de seção, o Vitrola persiste ordenação + direção separadamente para **Músicas**, **Álbuns**, **Playlists** (por playlist ou padrão global) e **Downloads**.
5. **Handoff explícito entre aparelhos da Tailnet:**
   - Combinando `savePlayQueueByIndex` com o catálogo de aparelhos do usuário na rede mesh, oferecer um botão **"Transferir reprodução"** (salva fila + posição imediata e notifica/abre o outro cliente pronto para 1 clique em "Retomar aqui").
6. **Transparência audiófila sob demanda:**
   - Preservar a filosofia limpa já existente no Vitrola (sem poluir listas com poluição técnica), mas adicionar um badge sutil clicável no player tela cheia (`FLAC · 24-bit / 96 kHz` ou `Offline` / `ReplayGain -6.2 dB`) que abre o `InfoSheet` técnico.

### 5.2 Integrações Críticas com a Suite SelfStream Hub

Avaliação rigorosa seguindo `AGENTS.md`, `docs/architecture.md` e `packages/suite-kit/` — propondo **apenas** integrações com valor real ao ouvinte e citando o contrato exato:

| App da Suite | Veredito | Valor Real para o Usuário | Contrato `@selfstream/kit` / API Usada | Fase |
|---|---|---|---|---|
| **Lobby** (`lobby`, `:8510`) | **Alta prioridade (essencial)** | Pareamento Único (SSO v2) sem redigitar credenciais do Navidrome; descoberta automática do Vitrola na Tailnet (Tailscale Easy e Headscale + Caddy, sem hardcode `*.ts.net`); convites de amigos com escopo restrito à porta `8470`. | `@selfstream/kit/pairing` (`PairingV2Client`, `vitrola://pair?v=2...`, vetor `625877`, `tls.ts`), `@selfstream/kit/discovery` (`TailnetDiscoveryClient`, `SUITE_MANIFEST_PATH = /.well-known/suite-service.json`, `resolveSuiteAppId("vitrola")`). | P1 |
| **Enxame** (`enxame`, `:8640`) | **Alto valor (somente perfil `owner`, nunca `friend`)** | Enviar links diretos / `.torrent` / magnets de discografias lossless para o Enxame entregar direto no inbox do importador do Vitrola (`<SUITE_DATA_ROOT>/discoteca/inbox`) — **já mapeado em `apps/enxame/internal/domain/suite_inbox.go`!** Acompanhar progresso do download e ver a discografia aparecer no Navidrome após o import. | Descoberta via `/.well-known/suite-service.json` (`app: "enxame"`) + API do controlador `POST /v1/jobs` (destino `suite_inbox: "vitrola"`) e `GET /v1/events/stream` (SSE). Fica na camada web/admin ou seção opcional "Importar via Enxame" oculta para amigos. | P2 |
| **Matinê** (`matine`, `:8490`) | **Valor real e baixo acoplamento** | Ao assistir ou explorar um filme no Matinê, botão *"Ouvir trilha sonora no Vitrola"* abre diretamente o álbum ou busca no Vitrola (previsto em `docs/architecture.md`). | Deep link padronizado `vitrola://album/<id>` e `vitrola://search?q=<termo>` (registrado no `Info.plist` do Mac e `app.json` do Expo, mantendo alias legado `discoteca://`) + descoberta via `/.well-known/suite-service.json`. | P1 |
| **Nota Bene** (`nota-bene`, `:8530`) | **Valor real para curadores/audiófilos (opcional)** | No menu de álbum ou faixa, ação *"Criar nota no Nota Bene"* cria uma nota Markdown com capa/metadados, `#musica`, link `vitrola://album/<id>` e timestamp opcional — ideal para diário de escuta, resenhas e ideias de playlists. | Descoberta via `/.well-known/suite-service.json` (`app: "nota-bene"`, porta `8530`) + `POST /v1/notes` (ou `POST /v1/capture/quick` com token pareado via Lobby). Exibido apenas se `nota-bene` for descoberto na tailnet. | P2 |
| **Dita Keyboard** (`dita`, `:8460`) | **Valor real no Android (baixo acoplamento)** | Ditado por voz no celular para buscar/tocar música na biblioteca sem digitar (previsto em `docs/architecture.md`). | Deep link `vitrola://search?q=<texto>&autoplay=1` acionado pelo atalho de busca do Dita; zero dependência de código do Dita dentro do Vitrola. | P2 |
| **Engine Room** (`engine-room`) | **Passivo (infraestrutura)** | Monitoramento de saúde do Navidrome/Vitrola Web e uso de disco de `<SUITE_DATA_ROOT>/discoteca`. | Expor `GET /healthz` + `GET /.well-known/suite-service.json` conforme `packages/suite-kit/discovery/manifest.ts` no servidor (nenhuma tela extra nos players). | Contínuo |
| **Almanaque** (`almanaque`, `:8550`) | **Não integrar nos players (Mac/Expo)** | **Crítica:** os clientes player (Mac/Expo) não são catálogos de pré-lançamentos; adicionar UI de calendário no player gera ruído sem fonte confiável de datas futuras. Se desejado no futuro, essa ponte pertence exclusivamente à **Vitrola Web** (catálogo de lançamentos confirmados) exportando feed `.ics` opcional para o Almanaque. | N/A nos clientes player. | Fora de escopo dos players |

---

## 6. Plano de Implementação Priorizado (Fases P0, P1, P2, P3)

### 6.1 Visão Geral das Duas Trilhas

| Fase | Trilha A — Core & Paridade de Biblioteca/Reprodução | Trilha B — Experiência do Player (Visual & Tátil) |
|---|---|---|
| **P0** *(Fundação essencial — próximo sprint)* | • Motor de Fila compartilhado/testável (`PlaybackQueueEngine` em `DiscotecaCore` e `queue-engine.ts` no Expo)<br>• **Shuffle** (toggle sem corte de áudio, preserva atual, restaura ordem + edições)<br>• **Repeat** (`off`/`all`/`one` com regra de skip manual)<br>• **Tocar a seguir / Tocar por último** completo + **Fila editável** (arrastar/reordenar, remover, limpar)<br>• **Curtir ("Likes")** na lista (coluna hover/fixo), player, menu de contexto, `star`/`unstar` otimista com rollback e sync<br>• **Ordenação por coluna** na lista de Músicas (Título, Artista, Álbum, Duração, Curtida) + **persistência** de ordenação, fila, posição, volume, shuffle e repeat<br>• **Now Playing / Media Keys / Control Center** no macOS (`MPNowPlayingInfoCenter` + `MPRemoteCommandCenter`)<br>• **Atalhos de teclado** macOS completos sem colisões (`Space`, `⌘←`/`⌘→`, `⌘↑`/`⌘↓`, `⇧⌘L`, `⌘L`, `⌘I`, `⌥⌘U`, `⌘S`/`⌥⌘R` ou reatribuição limpa de Refresh) | • **Botão Coração** com microinteração de mola + partículas (Mac) e `expo-haptics` (Expo)<br>• **Tela cheia "Tocando agora"** no macOS (`⇧⌘F` ou clique na capa) e redesenho do full-screen no Expo<br>• **Fundo derivado das cores dominantes da capa** (`MeshGradient` no macOS 15+ / Canvas macOS 14; gradiente dinâmico no Expo)<br>• **Superfícies Liquid Glass** (`#available(macOS 26, *)` `.glassEffect`/`GlassEffectContainer` + fallback `.ultraThinMaterial` macOS 14/15; `expo-glass-effect` + `expo-blur` no Expo)<br>• **Transições suaves** (`matchedGeometryEffect` no Mac; Reanimated + Gesture Handler no Expo) + MiniPlayer flutuante refinado no Expo<br>• **Respeito estrito** a `ReduceMotion`, `ReduceTransparency` e pausa em background |
| **P1** *(Paridade avançada & diferenciais)* | • **Fila sincronizada** entre Mac/Expo/Web (`savePlayQueueByIndex`/`getPlayQueueByIndex` + banner "Retomar")<br>• **Autoplay de similares (`∞`)** + **Rádio de faixa/artista** (`getSimilarSongs2`, `getTopSongs`) + Rádios Internet no Mac<br>• **Histórico de reprodução** na fila (com replay e Limpar)<br>• **Gapless** no macOS (`AVQueuePlayer`)<br>• **Normalização ReplayGain** (`Child.replayGain` track/album gain + peak limiter)<br>• **Playlists CRUD** (criar, renomear, adicionar/remover faixas, reordenar, deletar) + visão **Favoritas** (`getStarred2`)<br>• **"Sugerir menos"** (`setRating = 1`) + **Coluna opcional de 1–5 estrelas** + **Colunas configuráveis** no Mac (Ano, Plays, Adição, Avaliação) + **Filtro rápido na lista** (`⌥⌘F`)<br>• **Shuffle Inteligente** (anti-artista repetido + peso curtidas/rejeitadas)<br>• **Timer de sono**, **Velocidade de reprodução** (podcasts/faixas), **AirPlay** (`AVRoutePickerView`), **Downloads de playlist** no Mac, **Deep links** `vitrola://` & SSO **Lobby** | • **Capa em 3D com parallax** (mouse hover no Mac; giroscópio `expo-sensors` no Expo) + reflexo especular + sombra dinâmica<br>• **Modo Vinil opcional** (disco girando a 33⅓ RPM saindo da capa ao tocar, recolhendo ao pausar)<br>• **Visualizador reativo GPU**: shader Metal (`ShaderLibrary`) no Mac e `<Canvas>` Skia no Expo alimentados pelos taps PCM já existentes + modo Aura<br>• **MiniPlayer flutuante dedicado** no macOS (`⌥⌘M`/`⇧⌘M`, janela `floating` opcional)<br>• **Letras sincronizadas aprimoradas**: clique-para-seek no Mac + blur/escala progressiva por distância da linha ativa |
| **P2** *(Polimento audiófilo & ecossistema)* | • **Crossfade** (1–12 s) e modo **Smart Shuffle** (intercalar sugestões ✨)<br>• **Equalizador (EQ)** 10 bandas (`AVAudioUnitEQ` no Mac; nativo no mobile)<br>• **Estatísticas / "Replay Vitrola"** (mensal/anual combinando `playCount` + log local)<br>• **Fila offline de mutações** (scrobbles e curtidas feitos sem rede enviados ao reconectar) + auto-download de curtidas<br>• **Integrações opcionais da suite:** Enxame (`suite_inbox: "vitrola"`), Nota Bene (`POST /v1/notes`), Dita Keyboard (busca por voz)<br>• **Smart Playlists** (edição de regras `.nsp` se/quando usar API nativa Navidrome) | • **Letras palavra-a-palavra (karaoke)** via OpenSubsonic `getLyricsBySongId?enhanced=true` (`cueLine`/`cue`) + parser LRC `<mm:ss.xx>` (reabilitando `wordTimestamp` em `lyrics.ts`)<br>• **Fallback de refração líquida Skia/AGSL** no Android<br>• **Customização de presets visuais** do player (Palco, Vinil, Minimalista, Espectro) |
| **P3** *(Futuro)* | • CarPlay / Android Auto, Widgets macOS/iOS, Handoff automático via presença Tailnet, migração definitiva de Bundle IDs para `org.selfstream.vitrola` (com plano de migração de Keychain/SecureStore) | • Temas adaptativos de cena (`SceneryArt` + capa fundidos em shader), Modo Festa / TV |

---

### 6.2 Plano Detalhado — P0 (Núcleo + Experiência do Player)

#### P0.1 — Motor de Fila, Shuffle, Repeat, Play Next/Last e Fila Editável

**Arquitetura compartilhada e testável (sem UI nem AVPlayer/expo-audio):**
- **macOS (`DiscotecaCore`):** novo arquivo `Sources/DiscotecaCore/PlaybackQueue.swift` (`public struct PlaybackQueue: Sendable, Codable`).
- **Expo (módulo puro TS):** novo arquivo `expo-client/src/media/queue-engine.ts` (sem imports de `react-native` ou `expo-audio`, 100% testável via `node --test`).

**Modelo de dados (espelhado em Swift e TypeScript):**
```swift
public enum RepeatMode: String, Codable, CaseIterable, Sendable { case off, all, one }

public struct QueueEntry: Identifiable, Codable, Hashable, Sendable {
    public let id: UUID           // identidade única na fila (permite músicas duplicadas!)
    public let song: Song
    public let isManualInsertion: Bool // true para Play Next / Play Later explícitos
}

public struct PlaybackQueueState: Codable, Sendable {
    public var entries: [QueueEntry] = []          // ordem ativa de reprodução
    public var originalOrder: [QueueEntry] = []    // ordem não embaralhada de referência
    public var currentIndex: Int? = nil
    public var shuffle: Bool = false
    public var repeatMode: RepeatMode = .off
    public var history: [QueueEntry] = []          // cap 100 últimas faixas (preparado para P1)
}
```
> **Por que `QueueEntry.id` (UUID) em vez de `song.id`?** Resolve imediatamente o bug atual do Expo onde `findIndex(item => item.id === track.id)` falha quando a mesma faixa aparece duas vezes numa playlist ou foi inserida via "Tocar a seguir".

**Comportamento exato (regras obrigatórias):**
1. **Iniciar reprodução (`play(at: index, in: songs)`):**
   - Cria `QueueEntry` com UUIDs novos para cada faixa.
   - Se `shuffle == false`: `entries = originalOrder`, `currentIndex = index`.
   - Se `shuffle == true`: fixa a faixa clicada no índice `0` (`entries = [clicked] + shuffle(rest)`), mantém `originalOrder` completo intacto, `currentIndex = 0`.
2. **Alternar Shuffle (`setShuffle(enabled)`):**
   - **OFF → ON:** preserva a `QueueEntry` atual no topo (ou mantém o histórico anterior ao `currentIndex` intocado e embaralha somente `entries[(currentIndex+1)...]` — **decisão recomendada:** manter `entries[0...currentIndex]` intactos e embaralhar `upcoming` + itens anteriores não tocados? **Padrão Apple Music:** a faixa atual fica na posição `0` da nova fila embaralhada e todas as demais faixas de `originalOrder` (exceto a atual) são embaralhadas após ela, preservando a **reprodução contínua sem corte nem re-seek**!).
     - **CRÍTICO no Expo (`src/media/playback.ts`):** corrigir `setShuffle` para **NÃO chamar `this.load(...)`**! Em vez disso, mutar a `AudioPlaylist` existente in-place removendo índices != `currentIndex` e inserindo a nova ordem ao redor da faixa em execução (ou removendo `index > currentIndex` e reinserindo), mantendo o áudio tocando sem nenhuma interrupção!
   - **ON → OFF:** restaura `originalOrder` mantendo a `QueueEntry` atual tocando sem interrupção; `currentIndex` passa a ser o índice da `QueueEntry.id` atual dentro de `originalOrder`.
3. **Interação Shuffle + Edições manuais (`playNext`, `enqueue`, `moveUpcoming`, `removeUpcoming`):**
   - `playNext(songs)`: insere imediatamente em `currentIndex + 1` em `entries` (com `isManualInsertion = true`) e após `currentEntry.id` em `originalOrder`. **Mesmo se Shuffle estiver ligado**, itens inseridos por "Tocar a seguir" permanecem logo após a faixa atual (não são re-embaralhados ao inseri-los).
   - `enqueue(songs)` ("Tocar por último"): anexa ao final de `entries` e ao final de `originalOrder`.
   - `moveUpcoming(fromOffsets, toOffset)` / `moveUpcoming(from, to)`: reordena em `entries`; se `!shuffle`, atualiza `originalOrder` na mesma posição; se `shuffle`, mantém a ordem manual em `entries` sem corromper `originalOrder`.
   - `removeUpcoming(ids/indices)`: remove de `entries` **e** remove as mesmas `QueueEntry.id` de `originalOrder` (corrige o bug atual de `syncOriginalOrder` no Expo!).
   - `clearUpcoming()`: remove todos os itens com `index > currentIndex` (preservando a faixa atual tocando — comportamento Apple Music "Limpar fila"), diferente de `stopAndClear()` que zera tudo.
4. **Regras de `next(manual:)` / `previous(elapsed:)` / fim natural com `RepeatMode`:**
   - **Fim natural da faixa (`handleTrackEnded()`):**
     - `repeatMode == .one` → reinicia a faixa atual em `0:00` e continua tocando (não altera `currentIndex`, dispara novo `scrobble` após 50%/4min).
     - `repeatMode == .all` → se `currentIndex + 1 < entries.count`, avança para `currentIndex + 1`; senão faz wrap para `0` (e se `shuffle == true`, re-embaralha `entries` garantindo que a primeira faixa da nova volta ≠ última faixa da volta anterior quando `entries.count > 1`).
     - `repeatMode == .off` → se `currentIndex + 1 < entries.count`, avança; senão para (`isPlaying = false`, `ended = true`, posiciona no fim).
   - **Clique manual em "Próxima" (`next(manual: true)`):**
     - **Mesmo em `repeatMode == .one`**, pula para a próxima faixa (comportamento Apple Music)! Se estiver na última faixa: em `.all` faz wrap para `0`; em `.one` com 1 única faixa na fila, reinicia em `0:00`; em `.off` ou `.one` na última de N faixas, fica desabilitado / no-op.
   - **Clique manual em "Anterior" (`previous(elapsed:)`):**
     - Se `elapsed > 3.0` (e não é rádio ao vivo) → faz `seek(0)` na faixa atual (padroniza Mac com o que o Expo já faz!).
     - Se `elapsed <= 3.0`: se `currentIndex > 0`, vai para `currentIndex - 1`; senão se `repeatMode == .all`, faz wrap para `entries.count - 1`; senão faz `seek(0)`.
   - **`hasNext` / `hasPrevious`:**
     - `hasNext`: `current != nil && (index + 1 < count || repeatMode == .all || (repeatMode == .one && count == 1))`
     - `hasPrevious`: `current != nil && (index > 0 || repeatMode == .all || elapsed > 3.0)` (no Mac, manter botão Anterior habilitado sempre que houver faixa tocando para permitir reiniciar a faixa!).

**Arquivos a tocar:**
- **Mac:** criar `Sources/DiscotecaCore/PlaybackQueue.swift`; editar `Sources/DiscotecaMac/Stores/LibraryStore.swift` (integrar `PlaybackQueue`, expor `shuffle`, `repeatMode`, `toggleShuffle()`, `cycleRepeatMode()`, `moveUpcoming(fromOffsets:toOffset:)`, `clearUpcoming()`), `Views/PlayerBar.swift` (botões Shuffle e Repeat + estado `hasPrevious`/`hasNext`), `Views/QueueView.swift` (`.onMove` para arrastar na seção `A seguir`, botão **Limpar** no cabeçalho de `A seguir`, contador de faixas), `Views/Menus.swift` (adicionar "Tocar a seguir" / "Tocar por último" em playlists e artistas).
- **Expo:** criar `src/media/queue-engine.ts`; refatorar `src/media/playback.ts` para delegar toda lógica pura a `queue-engine.ts` e aplicar mutação in-place na `AudioPlaylist` no `setShuffle`; editar `src/media/types.ts` e `src/media/provider.tsx` (`clearUpcoming`, `queueEntryIds`); editar `src/ui/player.tsx` (botão **Limpar** em `Queue`, suporte a drag-and-drop com `react-native-gesture-handler` + `react-native-reanimated` e swipe-to-remove mantendo acessibilidade dos botões ↑/↓ como ações de acessibilidade).

**Casos de borda:** fila com 0 ou 1 faixa; duplicatas da mesma música na fila; remover faixa enquanto embaralhado e desligar shuffle; podcast ativo (desabilita shuffle/repeat/playNext ou encerra modo podcast ao enfileirar música); trocar de servidor limpa fila persistida da conta anterior.

**Testes obrigatórios:**
- Swift: `Tests/DiscotecaCoreTests/PlaybackQueueTests.swift` (mínimo 15 casos cobrindo shuffle on/off com preservação da faixa atual, duplicatas, playNext com shuffle ativo, remoção com shuffle ativo, repeat off/all/one em fim natural vs skip manual, `previous` antes e depois de 3s, wrap sem repetir última faixa).
- Expo: `src/media/queue-engine.test.ts` executável via `npm test` (`node --test`) cobrindo exatamente a mesma matriz de invariantes.

---

#### P0.2 — Avaliação por "Likes" (Coração) na Lista, Player e Menus

**Arquitetura & Modelo de Dados:**
- **macOS (`DiscotecaCore`):**
  - Em `SubsonicClient.swift`: adicionar campos opcionais em `Song` (`starred: String?`, `userRating: Int?`, `playCount: Int?`, `created: String?`, `played: String?`, `replayGain: ReplayGain?`, `bpm: Int?`) e em `Album`/`Artist` (`starred: String?`, `userRating: Int?`).
  - Adicionar em `SubsonicClient`: `star(songIDs:albumIDs:artistIDs:)`, `unstar(...)`, `setRating(id:rating:)`, `starred() -> StarredItems` (`getStarred2`).
  - Criar `Sources/DiscotecaCore/AnnotationState.swift` (lógica pura de overlay otimista + rollback + exclusão mútua `starred` ↔ `rating == 1`).
- **Expo:**
  - Em `opensubsonic.ts`: adicionar `userRating?: number`, `created?: string`, `played?: string`, `replayGain?: ReplayGain`, `bpm?: number` em `Song`; adicionar `setRating(id, rating)` e `getStarred2()`; atualizar `toggleStar` para aceitar `{ id?, albumId?, artistId? }`.
  - Em `src/data/library.ts` (`toTrack`) e `src/media/types.ts` (`MediaTrack`): propagar `starred?: string`, `userRating?: number`, `playCount?: number`, `created?: string`, `replayGain?: ReplayGain`.
  - Criar `src/data/annotations.ts` (overlay otimista + rollback testável com `node --test`) integrado no `DataProvider` (`src/data/index.tsx`).

**Arquivos a tocar:**
- **Mac:** `SubsonicClient.swift`, `LibraryModels.swift`, novo `AnnotationState.swift`, `LibraryStore.swift` (expor `isStarred(_:)`, `toggleStar(_:)` com rollback + reconciliação via `getStarred2`), `TrackRow.swift` (nova coluna fixa `32 pt` de coração: hover-reveal + fixo em `palette.coral` quando curtido), `PlayerBar.swift` (botão coração ao lado de `nowPlaying`), `Menus.swift` ("Curtir" / "Remover curtida" em `SongMenu` e `AlbumMenu`), `DiscotecaMacApp.swift` (comando de menu `⇧⌘L`).
- **Expo:** `opensubsonic.ts`, `src/media/types.ts`, `src/data/library.ts`, `src/data/index.tsx`, novo `src/data/annotations.ts`, `src/ui/primitives.tsx` (adicionar ícones `heart: ['heart', 'favorite_border']`, `heartFill: ['heart.fill', 'favorite']`, `star`, `starFill`, `thumbsDown`), `src/ui/components.tsx` (`TrackRow` com indicador/botão coração), `src/ui/player.tsx` (botão coração no `NowPlaying` e `MiniPlayer` em telas largas), `src/ui/actions.tsx` (primeira ação do bottom sheet: "Curtir" / "Remover curtida").

**Casos de borda:** cliques duplos rápidos (serializar/coalescer requisição por `songId` — último estado vence, evitando race condition); rollback se servidor retornar HTTP 500/offline; múltiplas faixas selecionadas no `SongMenu` do Mac ("Curtir N faixas" se alguma não estiver curtida, senão "Remover curtida de N faixas"); podcasts e rádios não mostram botão de curtir.

**Testes obrigatórios:**
- Swift: `Tests/DiscotecaCoreTests/AnnotationTests.swift` (update otimista, rollback em falha, coalescing de cliques rápidos, decodificação de `starred`/`userRating`/`replayGain` e chamadas `star.view`/`unstar.view`/`setRating.view`/`getStarred2.view` via `StubProtocol`).
- Expo: `src/data/annotations.test.ts` (mesmos cenários em TS puro).

---

#### P0.3 — Ordenação por Coluna e Persistência de Estado

**Desafio arquitetural importante em `Músicas` (identificado na leitura do código):**
Hoje tanto `mac-companion` (`LibraryBrowser.loadMoreSongs`) quanto `expo-client` (`useSongPages`) buscam músicas via `search3(query: "", songOffset: ..., songCount: ...)` sob demanda. O protocolo OpenSubsonic **não possui parâmetro de ordenação em `search3`**.
- **Solução pragmática para P0 (100% OpenSubsonic, sem quebrar bibliotecas grandes):**
  1. Criar motor puro de ordenação e comparação sensível a idioma (`pt-BR` / `localizedStandardCompare`, tratando artigos/acentos e `nil` sempre no fim):
     - **Mac:** `Sources/DiscotecaCore/TrackSorting.swift` (`SongSortField`: `.defaultOrder`, `.title`, `.artist`, `.album`, `.duration`, `.starred`, `.year`, `.playCount`, `.added`, `.rating`; `SortDirection`: `.ascending`, `.descending`; `SongSorter.sort(_:by:)`).
     - **Expo:** `src/data/track-sorting.ts` (espelho puro em TS, testável via `node --test`).
  2. **Comportamento por tela:**
     - **Playlists, Downloads, Busca, Álbum (opcional):** listas já completas em memória → ordenação instantânea 100% client-side.
     - **Músicas (biblioteca inteira):**
       - Se o usuário escolher qualquer ordenação diferente da ordem do servidor e `!songsDone`: (a) ordenar imediatamente o que já está carregado para feedback instantâneo; (b) disparar carga completa em background paginada (`batch 500`, cancelável) com indicador discreto *"Indexando N músicas para ordenação completa…"* no subtítulo da janela, cacheando o índice no `BrowseDisk` por `identity` (expirando no refresh manual). Para bibliotecas típicas de homelab (1.000–15.000 faixas), 20–30 chamadas `search3` de 500 faixas levam ~1–2 s na tailnet e ficam em cache em disco!
       - **Regra de clique no cabeçalho (Mac — paridade Apple Music):** clique em coluna inativa ativa ordenação padrão da coluna (`asc` para Título/Artista/Álbum; `desc` para Duração/Curtidas/Plays/Adição/Ano/Avaliação); segundo clique inverte a direção; mostrar chevron `chevron.up`/`chevron.down` acessível (`accessibilitySortDirection`).
       - **Regra no Expo:** adicionar barra compacta de ordenação no topo de `SongsSection`, `DownloadsSection` e `PlaylistScreen` (menu/chips: *Padrão*, *Título*, *Artista*, *Álbum*, *Duração*, *Curtidas* + toggle ↑/↓).
  3. **Quando o usuário clica numa faixa numa lista ordenada:** a fila gerada por `play(song, in: displayedSongs)` respeita exatamente a **ordem visível ordenada** (paridade Apple Music).

**Persistência de Estado (P0 — Mac e Expo):**
- **macOS (`UserDefaults` / JSON em `~/Library/Application Support/Discoteca/state-<identity>.json`):**
  - Preferências de reprodução: `volume`, `shuffle`, `repeatMode`, `waveformMode`, `vinylMode`.
  - Estado da sessão de reprodução (por `connection.identity`): `queue` (cap de 500 entradas para evitar arquivo gigante), `originalOrder`, `currentIndex`, `elapsed` (salvo em debounce de 5s + ao pausar + em `applicationWillTerminate`). Ao reabrir o app, restaura o estado **pausado** na faixa e posição exatas!
  - Preferências de ordenação por tela: `albumSort`, `songsSort`, `downloadsSort`, `playlistDefaultSort`.
- **Expo (`expo-file-system` JSON em `Paths.document/discoteca-state-<profileId>.json` — NÃO colocar fila inteira no `expo-secure-store`, que tem limite de 2 KB no iOS/Android!):**
  - Salvar fila + `originalOrder` + `currentIndex` + `position` + `shuffle` + `repeat` + `volume` + ordenações por seção (`albumSort`, `songsSort`, `downloadsSort`).
  - Restaurar ao abrir o app (pausado, pronto para 1 toque em Play).

**Arquivos a tocar:**
- **Mac:** novo `Sources/DiscotecaCore/TrackSorting.swift`, novo `Sources/DiscotecaMac/Services/PlaybackPersistence.swift`, `LibraryBrowser.swift` (ordenação + carga completa sob demanda + persistência `albumSort`/`songsSort`), `LibraryStore.swift` (restaurar/salvar sessão), `TrackRow.swift` (`columnHeader` clicável + indicador de direção + acessibilidade), `SongsView.swift`, `DiscotecaMacApp.swift` (flush no `applicationWillTerminate`).
- **Expo:** novo `src/data/track-sorting.ts`, novo `src/media/persistence.ts`, `src/media/playback.ts` (hydrate/persist), `src/nav/index.tsx` (persistir `albumSort` e adicionar `songsSort`/`downloadsSort`), `src/ui/screens/library.tsx` e `collection.tsx` (seletor de ordenação).

**Testes obrigatórios:** `TrackSortingTests.swift` e `track-sorting.test.ts` (acentos pt-BR, campos `nil` no fim, empate determinístico por disco/faixa/título, direção asc/desc, persistência/round-trip JSON).

---

#### P0.4 — Now Playing, Teclas de Mídia e Atalhos de Teclado (macOS)

**Integração nativa macOS (`MPNowPlayingInfoCenter` + `MPRemoteCommandCenter`):**
- Criar `Sources/DiscotecaMac/Services/NowPlayingService.swift` (injetado no `LibraryStore`).
- Registrar handlers em `MPRemoteCommandCenter.shared()`:
  - `playCommand`, `pauseCommand`, `togglePlayPauseCommand`
  - `nextTrackCommand`, `previousTrackCommand`
  - `changePlaybackPositionCommand` (scrub direto na Central de Controle!)
  - `changeShuffleModeCommand`, `changeRepeatModeCommand`
  - `likeCommand` (mapeia para `toggleStar` na Central de Controle / fones compatíveis!)
  - `skipForwardCommand` / `skipBackwardCommand` (±15s quando `isPodcast == true`, desabilitado em música)
- Atualizar `MPNowPlayingInfoCenter.default().nowPlayingInfo` na troca de faixa, play/pause, seek e chegada da capa (`MPMediaItemArtwork`), incluindo `MPNowPlayingInfoPropertyPlaybackRate` (`0.0` pausado / `1.0` tocando) e `MPNowPlayingInfoCenter.default().playbackState`.

**Mapa definitivo de atalhos de teclado (macOS — reconciliando Apple Music + Vitrola):**

| Atalho | Ação no Vitrola | Referência Apple Music macOS | Notas / Resolução de conflito |
|---|---|---|---|
| `Space` | Reproduzir / Pausar | Igual (`Space`) | Desabilitado quando campo de texto tem foco |
| `Return` | Tocar faixa selecionada | Igual (`Return`) | Já existe em `TrackList` |
| `⌘→` / `⌘←` | Próxima / Faixa anterior | `→`/`←` (e `⌘→`/`⌘←`) | Mantém compatibilidade atual do Vitrola |
| `⌘↑` / `⌘↓` | Aumentar / Diminuir volume (±5%) | Igual (`⌘↑` / `⌘↓`) | Novo em P0 |
| `⌘S` | Alternar Aleatório (Shuffle) | Sem padrão no Apple Music | Convenção desktop intuitiva; não conflita no Vitrola (sem "Salvar arquivo") |
| `⌘R` *(decisão)* | **Alternar Repetição (Off → Tudo → Uma)** | Sem padrão no Apple Music | **Conflito atual:** `ContentView.swift:53` usa `⌘R` para *Atualizar biblioteca*. **Mover Atualizar biblioteca para `⇧⌘R`** (ou manter `⌘R` = Atualizar e usar `⌥⌘R` = Repetição — ver §7; recomendamos `⌘R` = Repetir e `⇧⌘R` = Atualizar para paridade com `⌘S`/`⌘R` pedidos pelo usuário!) |
| `⌘L` | Mostrar faixa atual na lista | Igual (`⌘L`) | **Confirmado na doc Apple:** `⌘L` mostra faixa atual |
| `⇧⌘L` | Curtir / Descurtir faixa atual | Sem padrão no Apple Music | Evita colisão com `⌘L` |
| `⌥⌘U` | Mostrar / Ocultar Fila | Igual (`⌥⌘U`) | Já existe em `PlayerBar.swift:71` |
| `⌥⌘L` | Mostrar / Ocultar Letras | Sem padrão no Apple Music | Consistente com `⌥⌘U` (painéis laterais) |
| `⇧⌘F` | Abrir / Fechar Tela cheia "Tocando agora" | Igual (`⇧⌘F`) | Novo em P0 |
| `⌥⌘M` | Abrir / Fechar MiniPlayer flutuante | Igual (`⌥⌘M`) | Novo em P1 |
| `⌘I` | Informações da faixa/álbum selecionado (ou atual) | Igual (`⌘I`) | Novo em P0 |
| `⌘F` / `⌥⌘F` | Busca global / Filtro rápido na lista atual | Igual (`⌘F` / `⌥⌘F`) | `⌘F` já existe; `⌥⌘F` em P1 |
| `⌘1–7` | Navegar seções da sidebar | Próprio do Vitrola | Já existe em `DiscotecaMacApp.swift` |

---

#### P0.5 — Trilha "Experiência do Player" (P0 Visual)

**Escopo P0 da trilha visual:**
1. **Extrator de cores da capa:**
   - **Mac:** `Sources/DiscotecaMac/Services/ArtworkPalette.swift` — extrai 4 cores harmonizadas (base escura, primária vibrante, secundária quente/fria, destaque) em `Task.detached` a partir do `CGImage` decodificado, com cache em memória por `coverArt` e fallback para `DiscotecaPalette.hero`.
   - **Expo:** `src/ui/artwork-palette.ts` — extrai/deriva paleta da capa (ou cor determinística de fallback enquanto carrega) com transição suave.
2. **Fundo dinâmico + Superfícies Glass:**
   - **Mac:** `Sources/DiscotecaMac/Views/VitrolaGlass.swift` (`VitrolaGlassModifier` com `#available(macOS 26, *)` → `.glassEffect` / `GlassEffectContainer`, fallback macOS 14/15 `.ultraThinMaterial`, fallback `ReduceTransparency` sólido) e `AmbientCoverBackdrop.swift` (`#available(macOS 15, *)` → `MeshGradient` 3×3 animado; fallback macOS 14 `Canvas` radial).
   - **Expo:** instalar `expo-glass-effect`, `expo-blur`, `expo-haptics`, `react-native-reanimated`, `react-native-gesture-handler`; criar `src/ui/glass.tsx` encapsulando `GlassView` (`isLiquidGlassAvailable()`) → `BlurView` (iOS < 26) → superfície tingida (Android / ReduceTransparency).
3. **Tela cheia "Tocando agora" (Mac) & Redesenho Full-Screen / MiniPlayer (Expo):**
   - **Mac:** novo `Sources/DiscotecaMac/Views/FullScreenPlayerView.swift` aberto via clique na capa da `PlayerBar` ou `⇧⌘F`, com `Namespace` + `matchedGeometryEffect` da capa e `.glassEffectID` nos controles, painel lateral de Letra/Fila translúcido e controle completo (curtir, shuffle, repeat, volume, timeline/waveform).
   - **Expo:** atualizar `src/ui/player.tsx` com fundo dinâmico da capa, `MiniPlayer` em cápsula flutuante com `GlassSurface` + gesto horizontal de skip, `PlayerSheetProvider` em Reanimated 60–120 fps, botão coração com animação de mola + partículas leves + `expo-haptics`.
4. **Microinteração do Coração (Mac e Expo):**
   - Componente `FavoriteHeartButton` dedicado com mola (`spring`), anel de pulso + 6 partículas radiais (suprimidos quando `ReduceMotion` está ativo).

**Critérios de aceite visuais (P0):**
- [ ] Ao clicar na capa na `PlayerBar` do Mac (ou `⇧⌘F`), a capa transita continuamente (`matchedGeometryEffect`) para a tela cheia "Tocando agora" em ≤ 350 ms sem "pulo" de layout.
- [ ] O fundo da tela cheia adapta-se às cores da capa atual com contraste de texto ≥ 4.5:1 (WCAG AA) testado em capas muito claras (brancas), muito escuras (pretas) e muito saturadas.
- [ ] Em macOS 26 e iOS 26, controles flutuantes usam Liquid Glass nativo; em macOS 14/15, iOS < 26 e Android degradam visualmente sem artefatos ou texto ilegível.
- [ ] Ativar *Reduzir Movimento* para 100% das animações de fundo, molas exageradas e partículas; ativar *Reduzir Transparência* torna todas as superfícies opacas com contraste nítido.
- [ ] Ocultar a janela do Mac ou enviar o app Expo para segundo plano zera o consumo de animações (`TimelineView` pausado, `AppState` inativo).
- [ ] Clicar no coração na lista, na barra ou na tela cheia responde em < 16 ms (otimista) e sincroniza entre lista e player instantaneamente.

---

### 6.3 Plano Detalhado — P1 (Paridade Avançada & Experiência 3D/GPU)

#### P1.1 — Sincronização de Fila Multi-Dispositivo (`savePlayQueueByIndex` / `getPlayQueueByIndex`)
- **Arquivos:** `SubsonicClient.swift` (`getOpenSubsonicExtensions`, `getPlayQueueByIndex`, `savePlayQueueByIndex`, fallback `getPlayQueue`/`savePlayQueue`), `opensubsonic.ts` (mesmos métodos), `QueueSyncService` em ambos os clientes.
- **Modelo:** `{ entries: [Song], currentIndex: Int, positionMs: Int64, changed: Date, changedBy: String }`.
- **Comportamento:** identifica suporte via `getOpenSubsonicExtensions` (`indexBasedQueue`) uma vez por sessão. Salva com debounce de 3s após mudanças de fila/faixa e imediatamente ao pausar ou entrar em background. Ao voltar ao foreground/iniciar, consulta `getPlayQueueByIndex`; se `changed > localChanged` e `changedBy != thisDeviceName`, exibe banner **"Retomar sessão de `<device>`?"** (nunca sequestra o áudio tocando).
- **Testes:** `QueueSyncTests` (decodificação `playQueueByIndex`, fallback para `playQueue` quando extensão ausente, resolução de conflito de timestamp e `changedBy`).

#### P1.2 — Autoplay de Similares (`∞`), Histórico e Rádio de Faixa/Artista
- **Arquivos:** `SubsonicClient.swift` / `opensubsonic.ts` (`getSimilarSongs2`, `getTopSongs`, `getRandomSongs`, `getSongsByGenre`, `getInternetRadioStations`), `PlaybackQueue.swift` / `queue-engine.ts` (`autoplayEnabled`, `history`, `appendAutoplay(_:)`), `QueueView.swift` / `player.tsx` (seção expansível **Histórico** acima de "Tocando agora" + botão `∞` no cabeçalho de "A seguir"), `Menus.swift` / `actions.tsx` ("Criar rádio a partir desta faixa/artista").
- **Comportamento:** quando `autoplayEnabled == true` e `repeatMode == .off`, assim que restarem ≤ 2 faixas em `upNext`, busca 15 similares via `getSimilarSongs2(id: lastSong.artistId ?? lastSong.id, count: 25)`, remove duplicatas da fila + últimas 25 do histórico + faixas com `userRating == 1`, aplica `MusicFilter` (sem podcasts) e anexa 10 faixas com flag `isAutoplay = true`. Se `getSimilarSongs2` retornar vazio (servidor sem Last.fm), faz fallback para `getSongsByGenre(genre:)` e depois `getRandomSongs`.

#### P1.3 — Gapless (macOS) & ReplayGain (Mac e Expo)
- **Gapless no macOS:** migrar `LibraryStore.swift` de `AVPlayer` para `AVQueuePlayer`, pré-enfileirando sempre o próximo item (`current + 1`) com base em `PlaybackQueue.peekNext()` (re-sincronizando o próximo item sempre que a fila, shuffle ou repeat mudarem). Manter fallback seguro para streams remotos que falhem no pré-carregamento.
- **ReplayGain (Mac e Expo):**
  - Ler `song.replayGain` (`trackGain`, `albumGain`, `trackPeak`, `albumPeak`, `baseGain`, `fallbackGain`).
  - Modo em Ajustes: **Desligado**, **Faixa** (padrão quando em shuffle/playlist), **Álbum** (padrão ao ouvir álbum em ordem), **Automático** (usa `albumGain` em álbum sequencial e `trackGain` em shuffle/playlist — comportamento superior ao Sound Check!).
  - Cálculo linear testável (`ReplayGainCalculator` em `DiscotecaCore` e `src/media/replay-gain.ts`): `gainLinear = min(pow(10, (gainDb + preampDb) / 20), peak > 0 ? 1.0 / peak : 1.0)` (anti-clipping).
  - Aplicação: no Mac, multiplicar no `AVMutableAudioMixInputParameters.setVolume(...)` (compatível com o `MTAudioProcessingTap` existente!) ou no próprio tap; no Expo, aplicar ganho relativo sobre `playlist.volume` (limitando `<= 1.0` com headroom de `-4 dB` opcional).

#### P1.4 — Playlists CRUD, "Sugerir Menos", 1–5 Estrelas, Colunas Configuráveis, Filtro Rápido, Timer, Velocidade e AirPlay
- **Playlists CRUD:** `createPlaylist`, `updatePlaylist` (`name`, `comment`, `songIdToAdd`, `songIndexToRemove`), `deletePlaylist` + UI "Nova playlist", "Adicionar à playlist ›" no menu de faixa/álbum, remover faixa da playlist, renomear/excluir. (Nota: playlists `.nsp` do Navidrome retornam `readonly` ou erro ao editar — detectar e desabilitar edição com badge "Inteligente").
- **Favoritas na biblioteca:** seção/atalho rápido `Favoritas` alimentado por `getStarred2`.
- **"Sugerir menos" + 1–5 Estrelas + Shuffle Inteligente:** implementar `SmartShuffleEngine` em `DiscotecaCore` / `queue-engine.ts` (janela anti-artista `k=2`, exclusão `rating==1`, boost `starred`/`rating>=4`) + coluna opcional de estrelas e colunas configuráveis no Mac (`TableColumnsConfig` persistido: Artista, Álbum, Ano, Gênero, Reproduções, Adicionado em, Avaliação, Curtida, Duração).
- **Filtro rápido local (`⌥⌘F` Mac / barra recolhível Expo):** filtra instantaneamente a lista atual (Músicas, Playlist, Downloads) sem sair da tela.
- **Timer de sono:** `SleepTimer` (15/30/45/60 min ou "Fim da faixa atual", fade-out suave nos últimos 5s antes de pausar).
- **Velocidade de reprodução:** `0.5x`, `0.75x`, `1.0x`, `1.25x`, `1.5x`, `1.75x`, `2.0x` (usando `player.rate` no Mac com `audioTimePitchAlgorithm = .timeDomain` em podcasts / `.spectral` em música; `playlist.playbackRate` já nativo no `expo-audio`).
- **AirPlay:** `RoutePickerView` (`AVRoutePickerView` via `NSViewRepresentable`) na `PlayerBar` e tela cheia do Mac; botão de rota nativa no iOS.
- **Deep links `vitrola://` & SSO Lobby:** registrar esquema `vitrola://` mantendo `discoteca://` como alias legado; suportar `vitrola://pair?v=2...` (conforme `@selfstream/kit/pairing`), `vitrola://album/<id>`, `vitrola://artist/<id>`, `vitrola://search?q=...`.

#### P1.5 — Trilha "Experiência do Player" (P1 Visual: 3D, Vinil, Shaders GPU, MiniPlayer Mac, Letras com Blur)
- **Arquivos Mac:**
  - `Views/Cover3DView.swift` (`rotation3DEffect` por hover + reflexo especular + sombra dinâmica + modo Vinil 33⅓ RPM com selo da capa).
  - `Resources/Shaders/VitrolaShaders.metal` (shaders `[[stitchable]]` para espectro fluido, aura de capa reativa a graves e shimmer de carregamento).
  - `Views/MiniPlayerWindow.swift` (`Window("MiniPlayer", id: "miniplayer")`, atalho `⌥⌘M`/`⇧⌘M`, toggle "Manter sobre outras janelas").
  - `Views/LyricsView.swift` (clique na linha chama `library.seek(start / 1000)`, desfoque progressivo nas linhas fora de foco removido durante rolagem manual).
- **Arquivos Expo:**
  - Adicionar `@shopify/react-native-skia`.
  - `src/ui/cover-3d.tsx` (giroscópio via `expo-sensors` `DeviceMotion` já instalado + worklets Reanimated + reflexo especular + modo Vinil Skia).
  - `src/ui/visualizer-skia.tsx` (visualizador GPU Skia consumindo `usePlaybackSignal`, substituindo as 32 `Animated.View` quando modo animado está ativo).
  - `src/ui/player.tsx` (blur/opacidade progressiva em `Lyrics`, integração de `Cover3D` e `VisualizerSkia`).
- **Critérios de aceite visuais (P1):**
  - [ ] Inclinação 3D da capa responde ao mouse (Mac) e ao giroscópio (celular) a 60–120 fps sem travar rolagem; estabiliza suavemente no centro quando sem movimento e desliga totalmente em `ReduceMotion`.
  - [ ] Modo Vinil gira a 33⅓ RPM (~1.8s/volta) sincronizado com `isPlaying`, recolhe suavemente ao pausar e nunca corta/clipeia em janelas estreitas.
  - [ ] Visualizador GPU (Metal/Skia) consome < 8% CPU e pausa imediatamente quando a janela é ocultada ou app vai para background.
  - [ ] Clicar em qualquer linha sincronizada da letra no Mac faz seek preciso e retoma o destaque; rolar manualmente remove o blur das linhas para leitura confortável.
  - [ ] MiniPlayer flutuante no Mac (`⌥⌘M`) abre/fecha sem interromper a reprodução e sincroniza estado instantaneamente com a janela principal.

---

### 6.4 Resumo de P2 (Polimento Audiófilo & Ecossistema)

- **Crossfade (1–12 s):** no Mac, migrar ou adicionar motor dual-player (`AVPlayer` A/B ou `AVAudioEngine` com 2 `AVAudioPlayerNode`) com rampas de ganho equal-power (desabilitado automaticamente em álbuns consecutivos quando "Manter gapless em álbuns" está ativo, como faz o Apple Music); no Expo, exigir dois `AudioPlayer` coordenados (avaliar custo vs benefício dado que `AudioPlaylist` não oferece crossfade nativo).
- **Equalizador 10 bandas:** no Mac, evoluir pipeline para `AVAudioEngine` + `AVAudioUnitEQ(numberOfBands: 10)` (unificando EQ + ReplayGain + FFT + Crossfade no mesmo grafo!); no Android, usar `android.media.audiofx.Equalizer` vinculado ao `audioSessionId` do ExoPlayer no patch `expo-audio`; no iOS, `AVAudioEngine` customizado ou manter presets limitados.
- **Letras palavra-a-palavra (`enhanced=true`):** solicitar `getLyricsBySongId?id=...&enhanced=true`, estender `Lyrics` em `DiscotecaCore` e `src/media/lyrics.ts` (parando de descartar `wordTimestamp` `<mm:ss.xx>`) para renderizar preenchimento silábico/por palavra.
- **Estatísticas / "Replay Vitrola":** agregação local (SQLite/JSON leve de sessões concluídas) + `playCount`/`getAlbumList2?type=frequent` exibindo cartões mensais/anuais (minutos ouvidos, top artistas/álbuns/faixas/gêneros).
- **Smart Shuffle & Integrações da Suite:** intercalação de sugestões ✨ na fila; ponte Enxame (`suite_inbox: "vitrola"`), Nota Bene (`POST /v1/notes`) e Dita Keyboard (busca por voz).

---

## 7. Riscos e Decisões em Aberto

| # | Risco / Decisão | Impacto | Análise & Recomendação |
|---|---|---|---|
| 1 | **Ordenação de `Músicas` sem `sort` no OpenSubsonic `search3`** | Alto (P0) | `search3` não ordena no servidor. Em bibliotecas de 1k–15k faixas, carregar páginas de 500 em background + cache em disco funciona bem (1–2s na tailnet). Em bibliotecas muito grandes (50k+ faixas), memória e tempo sobem. **Decisão:** adotar carga paginada cacheada em P0 (compatível com qualquer servidor OpenSubsonic) e avaliar, como otimização futura (P2), detecção opcional da API nativa do Navidrome (`/api/song?_sort=...`) quando conectada diretamente sem proxy restritivo. |
| 2 | **Conflito de atalho `⌘R` no macOS (`ContentView.swift:53`)** | Médio (P0) | Hoje `⌘R` atualiza a biblioteca; usuários esperando atalhos `⌘S`/`⌘R` para Shuffle/Repeat sofrerão colisão. **Decisão recomendada:** mover *Atualizar biblioteca* para `⇧⌘R` e atribuir `⌘R` a *Alternar repetição* (e `⌘S` a *Alternar aleatório*), documentando no menu *Reprodução* e *Biblioteca*. Confirmar com o dono do produto antes da Fase 2. |
| 3 | **Semântica de "Sugerir menos" = `setRating(1)`** | Médio (P1) | Vantagem: sync automático via OpenSubsonic + compatibilidade nativa com Smart Playlists `.nsp` do Navidrome. Risco: usuários que usam 1–5 estrelas podem querer dar 1 estrela sem que a faixa desapareça do shuffle. **Decisão:** vincular por padrão e oferecer toggle em Ajustes (*"Tratar 1 estrela como ‘Sugerir menos’"*). |
| 4 | **Evolução do pipeline de áudio no macOS (`AVPlayer` → `AVQueuePlayer` → `AVAudioEngine`)** | Alto (P1/P2) | Hoje `LibraryStore` usa `AVPlayer` + `MTAudioProcessingTap` (`PlaybackSpectrum`). `AVQueuePlayer` resolve **gapless (P1)** mantendo `MTAudioProcessingTap` + streaming HTTP nativo com baixo risco. Porém **EQ 10 bandas e Crossfade (P2)** exigem `AVAudioEngine` (que não lê HTTP streaming diretamente sem streamer/buffer próprio). **Recomendação:** ficar em `AVQueuePlayer` + `AVAudioMix` (ReplayGain + `PlaybackSpectrum`) em P0/P1, e só investir em `AVAudioEngine` + decoder streaming em P2. |
| 5 | **Manutenção do patch local em `expo-audio@58.0.12`** | Médio (P1/P2) | `patches/expo-audio+58.0.12.patch` já customiza Android (`PlaylistSignal.kt`) e iOS (`PlaylistSignalTap.swift`). Adicionar crossfade ou EQ exigiria ampliar ainda mais esse patch nativo, aumentando custo de upgrade de SDK Expo. **Recomendação:** priorizar em P0/P1 recursos que usam APIs oficiais do `expo-audio` (`AudioPlaylist.insert`/`remove`/`playbackRate`) + patch PCM atual sem expandi-lo; deixar EQ/Crossfade mobile para P2 após avaliar suporte upstream. |
| 6 | **Condicional de compilação para Liquid Glass (macOS 26 / iOS 26)** | Médio (P0) | `mac-companion/Package.swift` tem `.macOS(.v14)`. O código usando `.glassEffect` e `GlassEffectContainer` exige Xcode/SDK 26 para compilar (guardado com `#if compiler(>=6.2)` + `if #available(macOS 26, *)`, garantindo compilação limpa em Xcode 16 / macOS 15 e execução nativa em macOS 26). No Expo, `expo-glass-effect` já abstrai runtime via `isLiquidGlassAvailable()`. |
| 7 | **Renomeação de identificadores (`discoteca` → `vitrola`)** | Médio (P1/P3) | `AGENTS.md` exige `org.selfstream.vitrola` e esquema `vitrola://`, mas `expo-client/app.json` ainda usa `br.com.discoteca.mobile` / `discoteca://`, e `Keychain`/`SecureStore` usam chaves `discoteca.*`. **Recomendação:** adicionar `vitrola://` como esquema principal **mantendo `discoteca://` como alias** e não migrar o `bundleIdentifier` nem o `Keychain` service name sem plano explícito de migração de credenciais salvas. |
| 8 | **Conflito na sincronização de fila (`savePlayQueueByIndex`)** | Baixo (P1) | Se dois dispositivos tocarem simultaneamente, gravações automáticas sobrescrevem a fila no servidor. **Decisão:** nunca sobrescrever fila local silenciosamente ao ler do servidor; exibir banner opt-in *"Retomar sessão de [Aparelho]"* e só chamar `savePlayQueueByIndex` quando o usuário interagir ativamente (play/pause/skip/edit) naquele aparelho. |
| 9 | **Performance de Blur + Skia em Android intermediário** | Médio (P1) | Efeitos de blur em tempo real em listas (como blur por linha nas letras) e shaders AGSL podem cair abaixo de 60 fps em GPUs móveis modestas. **Decisão:** em Android, usar fallback de opacidade + escala nas letras (sem blur nativo por item) e permitir um seletor *"Qualidade visual do player: Completa / Equilibrada / Reduzida"* nos Ajustes, ativando *Reduzida* automaticamente em modo economia de bateria. |
| 10 | **Smart Playlists dinâmicas fora do Navidrome** | Baixo (P2) | OpenSubsonic não padroniza criação de Smart Playlists por regras; apenas lê resultados compilados. **Decisão:** na UI dos clientes, consumir as `.nsp` existentes + oferecer visões nativas locais (*Favoritas*, *Adicionadas recentemente*, *Mais tocadas*) sem acoplar P0/P1 à API proprietária do Navidrome. |
