# Vitrola — Roadmap Mestre Unificado ("Best of All Worlds")

> **Fonte única de verdade para a Fase 2 (Implementação)** — consolida:
> - [`apple-music-parity.md`](apple-music-parity.md) *(inventário de código, paridade Apple Music, avaliações/likes, direção visual "Vidro Acústico & Vinil")*
> - [`market-players-benchmark.md`](market-players-benchmark.md) *(benchmark de 9 players: Apple Music, Spotify, YouTube Music, TIDAL, Deezer, Roon, Plexamp, Qobuz, Poweramp/Swinsian/foobar2000 + arquitetura "Sem Frankenstein" em 3 camadas + Top 8 diferenciais + Anti-Roadmap)*
> - **Sistema Unificado de Letras** *(auditoria real + pipeline multi-fonte consistente + referências visuais Apple Music / Spotify / Musixmatch)*

---

## 1. Sistema Unificado de Letras (Diagnóstico Real + Especificação)

### 1.1 Por que as letras falham de forma inconsistente hoje
1. **Fontes divergentes entre clientes:**
   - **Web** (`homelab-music/discoteca/static/app.js:2863`) consulta apenas `https://lrclib.net/api/get` (match exato, sem fallback `/api/search` e sem consultar o Navidrome).
   - **Mac** (`SubsonicClient.swift:295`) e **Expo** (`opensubsonic.ts:270`) consultam apenas `getLyricsBySongId` do Navidrome — qualquer faixa sem `.lrc` embutido/sidecar no servidor aparece como *"Letra indisponível"* no Mac e celular mesmo existindo no LRCLIB.
2. **Bugs de estado e cache no Expo:**
   - `src/ui/player.tsx:372-395` não limpa `loaded` nem `offsets.current` ao trocar de faixa com a aba de Letras aberta.
   - `src/data/index.tsx:176-181` engole erros com `.catch(() => undefined)` (impedindo o estado `'error'` / *"Tentar novamente"*) e grava `undefined` no `lyricCache` pela sessão inteira.
   - `src/media/lyrics.ts:22` descarta timestamps palavra-a-palavra `<mm:ss.xx>`.
3. **Lacunas no Mac:**
   - `SubsonicClient.swift:42-45` não decodifica `offset` (ms) nem `lang` do OpenSubsonic `structuredLyrics`, causando dessincronização em arquivos LRC com offset.
   - `LyricsView.swift` não permite clicar na linha para dar seek, não aplica blur/destaque progressivo nas linhas inativas e não oferece fallback LRCLIB nem ajuste fino de tempo.

### 1.2 Arquitetura Alvo (Consistente em Mac e Mobile)
- **Cascata unificada (`LyricsResolver` em `DiscotecaCore` / `src/media/lyrics-resolver.ts`):**
  1. Cache local da faixa (offline `lyrics.json` / cache em disco de letras por `songId` com TTL de 30 dias).
  2. OpenSubsonic `getLyricsBySongId(id)` — decodificando **todas** as faixas `structuredLyrics` (`synced`, `offset`, `lang`, `displayArtist`, `displayTitle`, `line`), priorizando sincronizada, aplicando `offset` em ms no tempo das linhas e preservando faixas em outros idiomas para tradução.
  3. Fallback Subsonic legado `getLyrics(artist, title)` (texto simples).
  4. **Fallback automático LRCLIB** (`https://lrclib.net/api/get?track_name=&artist_name=&album_name=&duration=` → em 404, fallback `https://lrclib.net/api/search?track_name=&artist_name=` com normalização de título removendo `(Remastered)`, `(Deluxe Edition)`, `(feat. ...)`, `[Live]` e validação de duração `±3 s` para aceitar sync; caso contrário usa `plainLyrics`).
  5. **Política de cache segura:** nunca cachear erro de rede; permitir retry manual e botão *"Recarregar letra"*; salvar ajuste fino de offset manual por faixa (`±0.5 s`, persistido localmente).
- **Experiência Visual & Recursos de Letras:**
  - **P0:** Pipeline multi-fonte (Navidrome + LRCLIB + cache em disco), correção dos bugs de reset/cache no Expo, decodificação de `offset` e clique-para-seek no Mac, badge discreto da fonte (*Biblioteca* / *LRCLIB*) e layout cinematográfico na tela cheia (Mac lado-a-lado estilo Apple Music iPad com blur progressivo nas linhas inativas que some ao rolar manualmente; Expo tela cheia com tipografia grande sobre o fundo da capa).
  - **P1:** **Share Card de Letras** (selecionar 1–5 linhas → gerar PNG estilizado com capa, paleta da capa e selo Vitrola via `ImageRenderer` no Mac e Skia/ViewShot no Expo, estilo Spotify/Deezer) + **Tradução linha-a-linha** (botão `A文` + sheet de idiomas estilo Musixmatch: usa faixas `lang` extras do OpenSubsonic quando disponíveis e, como fallback opcional, traduz sob demanda via **Ollama** local do homelab ou endpoint configurável pelo usuário, com cache local por `(songId, lang)`).
  - **P2:** Letras palavra-a-palavra (`getLyricsBySongId?enhanced=true` + preservação de `<mm:ss.xx>`).

---

## 2. Consolidação das Ondas de Implementação

> **Regra de ouro:** não modificar arquivos não commitados em `homelab-music/` durante P0/P1. Todo código novo em `mac-companion` e `expo-client` deve ser 100% compatível com OpenSubsonic puro, sem hardcode de `*.ts.net`, com testes automatizados em `DiscotecaCoreTests` e `node --test`.

### Onda P0 — Fundação, Paridade Core, Likes, Letras Consistentes & Player Imersivo
| Frente | `mac-companion` (SwiftUI / Swift 6) | `expo-client` (Expo SDK 58 / RN 0.88) |
|---|---|---|
| **P0.1 Motor de Fila & Modos** | `DiscotecaCore/PlaybackQueue.swift` (UUID por entrada, Shuffle preserva atual e restaura ordem + edições, Repeat `off/all/one` com skip manual, `previous` >3s volta a 0s, Play Next/Last em músicas/álbuns/playlists/artistas, arrastar na fila `.onMove`, Limpar fila) + `PlaybackQueueTests.swift` | `src/media/queue-engine.ts` (espelho puro testável) + corrigir `setShuffle` in-place na `AudioPlaylist` sem corte de áudio + botão **Limpar** + swipe/reorder na fila + `queue-engine.test.ts` |
| **P0.2 Curtir ("Likes")** | Campos `starred`, `userRating`, `playCount`, `created`, `played`, `replayGain`, `bpm`, `channelCount`, `contributors` em `Song`; `star`/`unstar`/`setRating`/`getStarred2` em `SubsonicClient`; `AnnotationState.swift` otimista com rollback; coluna coração `32 pt` (hover + fixo coral) em `TrackRow`, botão coração na `PlayerBar`/Tela cheia e menu `SongMenu`/`AlbumMenu` + atalho `⇧⌘L` | `setRating`/`getStarred2`/campos em `opensubsonic.ts` e `MediaTrack`; `src/data/annotations.ts` otimista com rollback + reconciliação; coração no `NowPlaying`, `TrackRow` (indicador), `MiniPlayer` (telas largas) e `ActionsProvider` + `annotations.test.ts` |
| **P0.3 Ordenação & Persistência** | `DiscotecaCore/TrackSorting.swift` + cabeçalhos clicáveis ordenáveis em `TrackRow`/`SongsView`/`DownloadsView`/`PlaylistPage` (Título, Artista, Álbum, Curtida, Duração) com carga paginada em background para `Músicas` + `PlaybackPersistence.swift` (fila, índice, elapsed, shuffle, repeat, volume, ordenação por tela) | `src/data/track-sorting.ts` + seletor de ordenação em `SongsSection`, `DownloadsSection` e `PlaylistScreen` + `src/media/persistence.ts` em `expo-file-system` (fila, índice, posição, shuffle, repeat, volume, ordenações) |
| **P0.4 Now Playing & Atalhos (Mac)** | `NowPlayingService.swift` (`MPNowPlayingInfoCenter` + `MPRemoteCommandCenter` com play/pause/next/prev/seek/shuffle/repeat/like) + atalhos `⌘S` (Shuffle), `⌘R` (Repeat), `⇧⌘R` (Atualizar biblioteca), `⌘L` (Ir para faixa atual), `⇧⌘L` (Curtir), `⌘I` (Info), `⌘↑`/`⌘↓` (Volume), `⇧⌘F` (Tela cheia), `⌥⌘L` (Letras) | Gestos rápidos no player e na fila (`expo-haptics` em ações táteis) |
| **P0.5 Letras Unificadas** | `DiscotecaCore/LyricsResolver.swift` (cache → `getLyricsBySongId` com `offset`/`lang` → `getLyrics` → LRCLIB `/api/get` + `/api/search`) + `LyricsView.swift` com clique-para-seek, fonte, ajuste de offset `±0.5 s` e blur progressivo | `src/media/lyrics-resolver.ts` (mesma cascata + cache em disco) + correção do reset/offsets/error-retry em `player.tsx` e `src/data/index.tsx` + layout tipográfico limpo |
| **P0.6 Experiência Visual P0 ("Vidro Acústico")** | `ArtworkPalette.swift` (cores dominantes da capa com contraste WCAG AA), `VitrolaGlass.swift` (`#if compiler(>=6.2)` + `#available(macOS 26, *)` `.glassEffect`/`GlassEffectContainer` + fallback `.ultraThinMaterial` + `ReduceTransparency`), `AmbientCoverBackdrop.swift` (`MeshGradient` macOS 15+ / `Canvas` 14), `FullScreenPlayerView.swift` (layout lado-a-lado capa + letras/fila com `matchedGeometryEffect`, coração com partículas/mola, badge clicável `FLAC 24/96` → popover **Signal Path** básico), pausa de animações com janela oculta | Instalar `expo-haptics`, `expo-blur`, `expo-glass-effect` (e `react-native-reanimated`/`react-native-gesture-handler` se compatíveis com Expo 58 sem quebrar build); `src/ui/glass.tsx`, `src/ui/artwork-palette.ts`, `src/media/signal-path.ts`, redesenho do `FullScreen` com fundo da capa + 3 abas no rodapé (**A seguir / Letras / Créditos & Relacionadas**), `MiniPlayer` cápsula flutuante glass + coração animado |

### Onda P1 — Paridade Avançada, 3D/Vinil, GPU, Sync de Fila & Diferenciais Rápidos
- **Fila sincronizada multi-dispositivo** (`savePlayQueueByIndex`/`getPlayQueueByIndex` + banner *"Retomar de [Aparelho]"*), **Autoplay (`∞`)** + **Rádio de faixa/artista**, **Histórico** na fila.
- **Gapless no Mac (`AVQueuePlayer`)** + **ReplayGain** (Automático Álbum/Faixa + anti-clipping) + **Timer de sono** + **Velocidade** (`0.5x–2x`) + **AirPlay** (`AVRoutePickerView`).
- **Playlists CRUD**, **Favoritas** (`getStarred2`), **Pins na biblioteca**, **"Sugerir menos"** (`setRating=1`), **1–5★ opcional**, **colunas configuráveis** no Mac, **Shuffle Inteligente** (anti-artista + peso curtidas) e **filtro rápido (`⌥⌘F`)**.
- **Player 3D & GPU:** Capa 3D com parallax (hover no Mac; giroscópio via `expo-sensors` no Expo) + **Modo Vinil 33⅓ RPM** + visualizador GPU (Metal `ShaderLibrary` / Skia `<Canvas>`) + **MiniPlayer flutuante no Mac (`⌥⌘M`)**.
- **Letras avançadas:** **Share Card PNG** (selecionar 1–5 linhas) + **Tradução linha-a-linha** (camadas `lang` OpenSubsonic + Ollama opcional).
- **Suite:** deep links `vitrola://` (mantendo `discoteca://`) + pareamento SSO v2 com **Lobby**.

### Onda P2 — Superpoderes Acima dos Players Comerciais
- **Vitrola Connect live** (controle remoto + transferência em tempo real via SSE/POST opcional em `homelab-music`).
- **Exclusive Mode (CoreAudio Hog Mode + Auto Sample-Rate)** no Mac + **Signal Path completo até o DAC** + **PEQ 10 bandas & perfis AutoEq** com auto-troca por fone (Mac + Android).
- **Chips dinâmicos na fila** (*Todos / Familiar / Descoberta / Profundo / Animado / Relax*), **Flow & Music Tuner local**, **Guest DJs**, **Focus facetado (`+` / `- NOT` + Bookmarks)** e **Grafo de Créditos Clicáveis**.
- **Sweet Fades + Waveform real no scrubber** (`/api/audio-profile/<songId>` opcional em `homelab-music` + fallback offline), **Smart Downloads com cota/LRU** no mobile, **Encartes PDF** (`PDFKit`/viewer), **Letras palavra-a-palavra (`enhanced=true`)** e **Replay Vitrola**.
- **Pontes Suite:** Enxame (`suite_inbox: "vitrola"`, somente owner), Nota Bene (`POST /v1/notes`), Dita Keyboard (busca por voz + envio de Share Card).

### Onda P3 — Moonshots & Ecossistema
- **Jam na Tailnet** (escuta colaborativa lossless com amigos via Lobby + afinidade estilo Shaker + sync RTT estilo Matinê).
- **Ponte Áudio ↔ Vídeo** sob demanda com Matinê/Folio, **PEQ nativo iOS**, busca em linguagem natural **Focus via Ollama** local (silencioso), CarPlay/Android Auto e Widgets.

---

## 3. Decisões Padrão Adotadas para P0 (ajustáveis a qualquer momento)
1. **Atalhos no Mac:** `⌘S` = Aleatório, `⌘R` = Repetição, `⇧⌘R` = Atualizar biblioteca (evita conflito com o antigo `⌘R`), `⌘L` = Ir para faixa atual (igual Apple Music), `⇧⌘L` = Curtir/Descurtir, `⇧⌘F` = Tela cheia "Tocando agora", `⌥⌘L` = Letras, `⌥⌘U` = Fila, `⌘I` = Informações.
2. **"Sugerir menos" = `setRating(1)`** (em P1, com exclusão mútua contra `star` e toggle em Ajustes para desvincular se o usuário ativar 1–5★).
3. **Respeito ao escopo:** `homelab-music/` permanece intocado em P0/P1; toda a fundação P0/P1 roda 100% nos clientes (`mac-companion` + `expo-client`) sobre OpenSubsonic + LRCLIB.
