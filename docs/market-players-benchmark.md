# Vitrola — Benchmark Competitivo & Síntese Estratégica "Best of All Worlds"

> **Status:** Especificação Estratégica & Arquitetura de Produto (Fase 1 — Benchmark de Mercado)  
> **Documento complementar a:** [`apple-music-parity.md`](apple-music-parity.md) *(paridade núcleo Apple Music, avaliações/curtidas, direção visual "Vidro Acústico & Vinil" e fases P0–P3)*  
> **Escopo:** Clientes `mac-companion/` (SwiftUI, Swift 6, macOS 14+) e `expo-client/` (Expo SDK 58, React Native 0.88, iOS/Android), operando sobre **OpenSubsonic / Navidrome** (`homelab-music/`, porta `:8470`) com extensões opcionais leves em `:8475` e integrações da suite **SelfStream Hub**.  
> **Princípio-guia:** Construir um player lossless self-hosted **superior aos comerciais** em experiência, controle, transparência audiófila e privacidade — sem virar um "Frankenstein" cheio de bloat.

---

## Sumário

1. [Raio-X Competitivo por Player (Panorama 2025–2026)](#1-raio-x-competitivo-por-player-panorama-20252026)
2. [Matriz Comparativa "Best of All Worlds" (Vitrola vs. Mercado)](#2-matriz-comparativa-best-of-all-worlds-vitrola-vs-mercado)
3. [Arquitetura de Experiência Unificada ("Sem Frankenstein")](#3-arquitetura-de-experiência-unificada-sem-frankenstein)
4. [Especificação Técnica dos Top 8 Diferenciais Combinados](#4-especificação-técnica-dos-top-8-diferenciais-combinados)
5. [O que NÃO fazer (Anti-Roadmap)](#5-o-que-não-fazer-anti-roadmap)

---

## 1. Raio-X Competitivo por Player (Panorama 2025–2026)

A análise abaixo sintetiza o estado real de mercado em **2025–2026**, separando o que cada player faz melhor que todos os demais daquilo que o **Vitrola** deve rejeitar ativamente.

### 1.1 Apple Music *(iOS 26 / macOS Tahoe)*
- **O que faz melhor que todo mundo:**
  1. **Liquid Glass & integração nativa ao SO:** superfícies translúcidas dinâmicas (`GlassEffectContainer`, `.glassEffect`) que refratam a paleta da capa, somadas a integração impecável com Central de Controle, teclas de mídia, AirPlay, Spotlight e gestos nativos.
  2. **AutoMix (transições estilo DJ):** evolução do crossfade tradicional que analisa tempo (BPM), tom e estrutura da faixa para cortar silêncios mortos e mixar transições suaves automaticamente.
  3. **Apple Music Sing & Letras Cinematográficas:** letras sincronizadas palavra-a-palavra/sílaba-a-sílaba com desfoque progressivo nas linhas inativas, tradução em tempo real, guia de pronúncia fonética e atenuador vocal.
  4. **Biblioteca estruturada + Pins & Smart Playlists:** respeito à coleção pessoal (álbuns, colunas no Mac, Smart Playlists, pastas de playlists e **Pins** fixados no topo da biblioteca em iOS 26/macOS 26).
  5. **Motion Artwork:** capas vivas em tela cheia e na tela bloqueada que elevam o ritual de escuta.
- **Pontos fracos & anti-patterns a EVITAR:**
  - **Zero sincronização de fila entre aparelhos:** ouvir no Mac e continuar exatamente de onde parou no iPhone simplesmente não existe.
  - **Falta de transparência e controle audiófilo no macOS:** não alterna automaticamente a taxa de amostragem do DAC (exige abrir *Configuração de Áudio e MIDI* manualmente), não tem Exclusive Mode, não exibe *Signal Path* e **desativa AutoMix em Hi-Res Lossless**.
  - **Sem EQ paramétrico (PEQ) nem perfis de fone (AutoEq):** limitado a presets genéricos no iOS e EQ gráfico simples de 10 bandas no Mac.
  - **Ecossistema fechado:** sincronização presa ao iCloud Music Library, sem controle real sobre os arquivos FLAC originais.

### 1.2 Spotify *(2025–2026: Lossless, Mix, AI DJ & Jam)*
- **O que faz melhor que todo mundo:**
  1. **Spotify Connect:** padrão-ouro absoluto de controle remoto e *handoff* instantâneo entre celular, desktop, caixas e TVs — o aparelho vira um controle remoto sem latência de qualquer outro nó.
  2. **Escuta colaborativa e dinâmica (Jam, Daylist, Smart Shuffle):** *Jam* permite fila compartilhada em tempo real entre amigos; *Daylist* gera mixes contextuais por horário/dia; *Smart Shuffle* injeta descobertas sem destruir a playlist original.
  3. **Mix (transições customizáveis em playlists):** lançado em 2025/2026, expõe curvas de volume/EQ, BPM, tom Camelot e presets (*Fade*, *Rise*, *Auto*) para mixar playlists como DJ.
  4. **Agilidade extrema de fila e filtros nas curtidas:** gesto *swipe-to-queue* instantâneo em qualquer faixa e filtros de humor/gênero no topo das *Músicas Curtidas*.
  5. **Lossless incluso sem tier extra (2025):** finalmente trouxe FLAC até 24-bit/44.1 kHz direto no Premium e integração nativa com softwares de DJ (*rekordbox, Serato, djay*).
- **Pontos fracos & anti-patterns a EVITAR:**
  - **Home sequestrada por bloat comercial:** mistura agressiva de música, podcasts, audiobooks, vídeos curtos estilo TikTok e recomendações pagas (*Discovery Mode*).
  - **Desrespeito ao conceito de biblioteca/álbum:** gestão pobre de coleções grandes, sem edição de tags, sem colunas ricas e com limite de lossless travado em 24-bit/44.1 kHz (desligado por padrão).
  - **Canvas repetitivo e distrativo:** loops de 8 segundos que substituem a capa do álbum e drenam bateria/dados sem acrescentar informação musical.
  - **Dark patterns e instabilidade de UI:** reposicionamento constante de botões (como o `+` substituindo o coração) e empurrão contínuo de recursos de IA falantes.

### 1.3 YouTube Music *(YouTube Premium)*
- **O que faz melhor que todo mundo:**
  1. **Painel unificado "A seguir / Letras / Relacionadas" no player:** reduz cliques a quase zero — sem sair do *Now Playing*, o usuário gerencia a fila, lê a letra ou explora similares/álbuns do artista.
  2. **Chips de ajuste da fila em tempo real (*Queue Tuning*):** pílulas no topo de **A seguir** (*Todos / Familiar / Descoberta / Profundo [Deep Cuts] / Popular / Animado / Relax*) que re-curam instantaneamente as próximas faixas sem reiniciar a sessão.
  3. **Music Tuner:** construtor explícito de rádio combinando múltiplos artistas + seletor de familiaridade (*Familiar / Equilibrado / Descoberta*) + filtros de humor/energia — devolve o controle do algoritmo ao ouvinte.
  4. **Alternância instantânea Áudio ↔ Vídeo:** um toque alterna entre a faixa de estúdio e o clipe/show ao vivo preservando o ponto de reprodução.
  5. **Smart Downloads:** manutenção automática em segundo plano (via Wi-Fi) de um cache rotativo dos álbuns/faixas mais ouvidos e mixes recentes, garantindo música offline sem microgerenciamento.
- **Pontos fracos & anti-patterns a EVITAR:**
  - **Sem áudio lossless:** teto em AAC/Opus 256 kbps — inaceitável para um acervo FLAC/Hi-Res.
  - **Contaminação YouTube ↔ Música:** curtidas, inscrições e histórico de vídeos comuns vazam para a experiência musical (e vice-versa).
  - **Aba Samples (TikTok musical):** consome espaço de navegação nobre empurrando vídeos verticais fragmentados.
  - **Sem app desktop nativo:** depende de PWA/navegador, com ergonomia fraca no macOS.

### 1.4 TIDAL *(2025–2026: Pós-MQA, Hi-Res FLAC)*
- **O que faz melhor que todo mundo:**
  1. **Transparência audiófila nativa:** abandonou o MQA proprietário em favor de **Hi-Res FLAC até 24-bit/192 kHz**, exibindo badge claro de formato, bit depth, sample rate e bitrate no player.
  2. **Exclusive Mode no Desktop:** bloqueia o DAC no macOS (CoreAudio) e Windows (WASAPI) para entrega **bit-perfect** com troca automática de sample rate sem passar pelo mixer do SO.
  3. **Créditos ricos e clicáveis:** ficha técnica completa na tela da faixa (produtor, compositor, engenheiro de mix/master, músicos por instrumento, selo) com navegação direta para outras obras daquela pessoa.
  4. **Foco editorial em álbuns e Live Sessions:** valoriza discografias, versões *deluxe*, sessões ao vivo gravadas em alta fidelidade e curadoria humana.
- **Pontos fracos & anti-patterns a EVITAR:**
  - **TIDAL Connect irregular:** menos confiável e menos ubíquo que Spotify Connect na troca rápida entre dispositivos pessoais.
  - **Busca intolerante e letras básicas:** tolerância ruim a acentos/typos; experiência de letras muito atrás de Apple Music e Deezer.
  - **Sem DSP/EQ embutido:** audiófilos que precisam corrigir fones ou equalizar precisam de apps externos (*SoundSource*, *Wavelet*, *eqMac*).

### 1.5 Deezer *(2025–2026: Flow, Shaker & Compartilhamento)*
- **O que faz melhor que todo mundo:**
  1. **Flow & Flow Moods:** rádio infinita em 1 toque que equilibra favoritos da biblioteca com descobertas, modulada por uma roda de humores (*Relax, Foco, Motivação, Festa, Melancolia, A Dois*) e controle explícito sobre o peso de descobertas no algoritmo.
  2. **Tradução de letras & Share Cards visuais:** seleção direta de trechos da letra para gerar cards elegantes com a capa e os versos destacados, além de links universais de compartilhamento.
  3. **Shaker (afinidade musical entre amigos):** cria playlists conjuntas medindo índice de compatibilidade musical e estatísticas divertidas do grupo.
  4. **Leveza de interface + HiFi FLAC:** fluxo limpo, direto ao ponto, com áudio FLAC lossless e suporte crescente a Hi-Res sem sufocar a tela.
- **Pontos fracos & anti-patterns a EVITAR:**
  - **Profundidade limitada de créditos e biblioteca:** sem filtros facetados avançados nem grafo rico de engenharia/selos.
  - **Sem Exclusive Mode / bit-perfect no desktop** nem ferramentas audiófilas (Signal Path, PEQ).
  - **Gestão de fila menos flexível:** menor agilidade que Spotify/YouTube Music para moldar filas longas.

### 1.6 Roon *(Referência Audiófila & Curatorial)*
- **O que faz melhor que todo mundo:**
  1. **Signal Path visual clicável:** ponto luminoso ao lado da faixa que abre o diagrama completo do caminho digital (arquivo FLAC → ReplayGain → MUSE PEQ → CoreAudio Exclusive → DAC), classificando em *Lossless*, *Enhanced* ou *Low Quality*.
  2. **Focus (filtros facetados + filtros negativos "NOT" + Bookmarks vivos):** combina múltiplos critérios simultâneos (*Gênero, Década, Formato/Bit Depth, Selo, Produtor, Nunca Tocado*), inverte qualquer filtro com um segundo clique (`+` vira `- NOT`) e salva a consulta como um **Bookmark dinâmico**.
  3. **MUSE DSP (PEQ paramétrico + AutoEq):** equalizador paramétrico preciso com importação direta de perfis de compensação por modelo de fone (base *AutoEq* / Oratory1990 / Crinacle) + crossfeed e headroom anti-clipping.
  4. **Grafo de créditos, selos e biografias:** tudo é hiperlink — clicar no baterista, produtor ou gravadora (*Blue Note, Som Livre, Warp*) abre imediatamente tudo que existe na sua biblioteca ligado àquele nome.
  5. **Zonas Multi-Room (RAAT):** controle centralizado de múltiplos endpoints sincronizados na casa.
- **Pontos fracos & anti-patterns a EVITAR:**
  - **Custo alto e software fechado:** assinatura cara e Core pesado em RAM/CPU.
  - **Sobrecarga cognitiva inicial:** interface densa e intimidadora para uso cotidiano; expõe dezenas de controles de estúdio sem *progressive disclosure*.
  - **Mobilidade frágil (Roon ARC):** depende de abertura de porta/UPnP/túnel proprietário que quebra com frequência em CGNAT — dor que o **Vitrola elimina de raiz com Tailscale / Headscale**.

### 1.7 Plexamp *(Referência Self-Hosted Moderna)*
- **O que faz melhor que todo mundo:**
  1. **Sweet Fades:** usa análise real de loudness e silêncio no início/fim de cada faixa para calcular o ponto exato de transição — infinitamente mais musical que um crossfade fixo de 5 segundos.
  2. **Waveform real no scrubber:** mostra a dinâmica real da faixa (introduções suaves, crescendos, quedas) diretamente na barra de progresso.
  3. **Guest DJs modulares na fila:** modificadores combináveis de fila (*DJ Twofer* = duas do mesmo artista; *DJ Contempo* = mesma época; *DJ Stretch* = ponte sonora entre faixas; *DJ Freeze* = trava no clima atual; *DJ Gemini* = faixa mais similar).
  4. **UltraBlur & visualizadores elegantes:** estética fluida que banha toda a interface nas cores da capa, somada a pré-cache inteligente das próximas N faixas da fila para zero engasgo no 4G/túnel.
- **Pontos fracos & anti-patterns a EVITAR:**
  - **Análise sônica proprietária atrás de paywall (Plex Pass):** o motor *Sonic Analysis* é fechado, pesado e exige servidor Plex (cada vez mais inchado com VOD ad-supported).
  - **Ergonomia desktop sacrificada:** mesmo no macOS, mantém layout estreito de "app mobile esticado", sem tabelas de colunas, atalhos ricos de biblioteca ou inspector lateral nativo.

### 1.8 Qobuz *(Referência Editorial & Purismo Hi-Res)*
- **O que faz melhor que todo mundo:**
  1. **Qobuz Connect (lançado em 2025, 100+ parceiros em 2026):** streaming direto em Hi-Res FLAC até 24-bit/192 kHz e DSD com *handoff* limpo entre celular, desktop e streamers Hi-Fi.
  2. **Encartes digitais (PDF Booklets) & Liner Notes:** preserva o prazer de folhear o encarte original do álbum (ensaios, fotos, letras, ficha técnica de gravação) dentro do próprio player.
  3. **Purismo Hi-Res & cultura do álbum:** zero compressão oculta, sem MQA, redesign 2026 focado no álbum completo com letras sincronizadas e leitura editorial limpa.
- **Pontos fracos & anti-patterns a EVITAR:**
  - **Descoberta e rádio fracas:** algoritmos de similares e mixes muito atrás de Spotify, Deezer e YouTube Music.
  - **Sem EQ/PEQ nativo** e gestão de filas/playlists pouco ágil.

### 1.9 Poweramp / Swinsian / foobar2000 *(Tríade de Engenharia Local)*
- **O que fazem melhor que todo mundo:**
  1. **Performance instantânea em grandes bibliotecas (Swinsian & foobar2000):** abertura imediata, busca em milissegundos e rolagem a 120 fps em bibliotecas de 50.000–200.000+ faixas com baixo uso de RAM, colunas configuráveis e Smart Playlists rápidas.
  2. **Gestos táteis fluidos na capa (Poweramp):** deslizar na capa troca faixa/álbum, gestos verticais navegam entre player e biblioteca sem caçar botões minúsculos.
  3. **DSP & PEQ móveis de referência (Poweramp):** EQ paramétrico de alta precisão com presets *AutoEq* embutidos por modelo de fone, pré-amp, DVC (*Direct Volume Control*) e saída Hi-Res nativa no Android.
  4. **Rigor de metadados e ReplayGain (foobar2000 & Swinsian):** tratamento impecável de tags múltiplas, *Album Artist*, múltiplos discos, *gapless* verdadeiro e normalização não-destrutiva.
- **Pontos fracos & anti-patterns a EVITAR:**
  - **Estética utilitária/datada (foobar2000 e partes do Poweramp/Swinsian):** cara de ferramenta técnica de 2010, sem polimento emocional nem hierarquia visual contemporânea.
  - **Isolamento local:** sem *handoff*, sem nuvem privada, sem compartilhamento com amigos.
  - **Excesso de opções expostas:** menus labirínticos de configuração sem curadoria de padrões inteligentes.

---

## 2. Matriz Comparativa "Best of All Worlds" (Vitrola vs. Mercado)

> **Alinhamento com [`apple-music-parity.md`](apple-music-parity.md):**  
> - **Onda 1 / P0–P1** = Fundações de paridade + diferenciais de alto impacto e baixo atrito que se encaixam direto nos ciclos P0 e P1 já definidos.  
> - **Onda 2 / Diferenciais** = Superpoderes exclusivos do Vitrola que o colocam acima dos players comerciais (mapeia para **P2**).  
> - **Onda 3 / Moonshots** = Recursos avançados de ecossistema, hardware e IA local (mapeia para **P3**).

| # | Capacidade-Chave | Inspiração Principal | Decisão para o Vitrola | Viabilidade Técnica no Vitrola | Ponte com a Suite SelfStream Hub | Onda / Prioridade |
|---:|---|---|---|---|---|---|
| 1 | **Controle Remoto & Handoff entre Dispositivos (*Vitrola Connect*)** | Spotify Connect / Qobuz Connect | **Adotar** — diferencial nº 1 que falta no Apple Music; transforma Mac, iPhone, Android e Web num único sistema contínuo. | **Camada 1 (imediata):** `savePlayQueueByIndex` / `getPlayQueueByIndex` (OpenSubsonic/Navidrome nativo). **Camada 2 (tempo real):** relay leve SSE+POST ou WS opcional em `homelab-music` (`:8475`) + clientes Swift/Expo. | **Lobby (`:8510`)** descobre os nós/aparelhos da Tailnet (Tailscale Easy e Headscale+Caddy); SSO garante identidade única. | **Onda 1 / P1** *(sync fila)* → **Onda 2 / Diferenciais** *(controle remoto live)* |
| 2 | **Fila Inteligente & Chips de Ajuste em Tempo Real** (*Todos / Familiar / Descoberta / Profundo / Animado / Relax*) | YouTube Music | **Adotar** — jeito mais limpo do mercado de dirigir o *Autoplay* sem sair do player e sem poluir a tela principal. | **100% OpenSubsonic + Client-side:** combina `getSimilarSongs2`, `getTopSongs`, `getSongsByGenre`, `getRandomSongs`, filtrados por `playCount`, `starred`, `userRating`, `bpm` e `moods`. | **Dita Keyboard (`:8460`)** pode acionar modos por voz via deep link (`vitrola://flow?mood=relax`). | **Onda 1 / P1** *(Autoplay `∞`)* → **Onda 2 / Diferenciais** *(chips dinâmicos)* |
| 3 | **Flow & Music Tuner Sintonizável** *(multi-artista + familiaridade + humor)* | Deezer Flow / YouTube Music Tuner | **Adotar** — entrega descoberta personalizada 100% privada sobre a biblioteca própria, sem caixa-preta comercial. | **100% OpenSubsonic + Client-side:** motor `FlowEngine` em `DiscotecaCore`/TS combinando `getStarred2`, `getSimilarSongs2`, `getTopSongs`, `getSongsByGenre`, `moods`, `bpm`, `year` e exclusão `userRating == 1`. | **Lobby** permite importar gostos de amigos na biblioteca compartilhada para um "Flow da Casa". | **Onda 2 / Diferenciais** |
| 4 | **Guest DJs Modulares na Fila** (*Twofer, Contempo, Stretch, Freeze*) | Plexamp | **Adaptar** — incluir apenas 3–4 modificadores compreensíveis em 1 clique no menu da fila (*Dose Dupla / Mesma Época / Mesmo Clima / Exploração*), sem jargão críptico. | **Client-side + OpenSubsonic:** *Dose Dupla* (`getArtist` + `getAlbum`), *Mesma Época* (`year ± 3` no índice local), *Mesmo Clima/Exploração* (`getSimilarSongs2` + `moods`/`genres`). Não exige Sonic Analysis proprietário. | Nenhuma (recurso puro do player). | **Onda 2 / Diferenciais** |
| 5 | **Transições Inteligentes: Gapless, Crossfade, Sweet Fades & AutoMix** | Plexamp (*Sweet Fades*) / Apple Music (*AutoMix*) / Spotify (*Mix*) | **Adaptar** — Gapless perfeito sempre ativo em álbuns; **Sweet Fades** (detecção de silêncio/fade-out) para playlists/shuffle; descartar time-stretching artificial de BPM que estraga áudio hi-res. | **Gapless:** `AVQueuePlayer` (Mac, P1) e `AudioPlaylist` (Expo, já pronto). **Sweet Fades:** pontos `fadeInMs`/`fadeOutMs` calculados via `ffmpeg` opcional no `homelab-music` (ou análise leve client-side em arquivos offline) + rampas equal-power no `AVAudioEngine` (Mac) / dual-player (Expo). | Nenhuma (mantém pureza lossless no `homelab-music` sem reencodar arquivos). | **Onda 1 / P1** *(Gapless Mac)* → **Onda 2 / Diferenciais** *(Sweet Fades & Crossfade)* |
| 6 | **Signal Path Visual Clicável & Badge Audiófilo** | Roon / TIDAL | **Adotar** — eleva a confiança de que o FLAC 24/96 realmente chegou sem perda, mantendo a tela limpa (1 pílula discreta que expande sob demanda). | **100% Client-side + OpenSubsonic:** `Song` já lê `suffix`, `bitRate`, `bitDepth`, `samplingRate`, `channelCount`; cliente combina com estado real de rede (`Offline` / `Raw FLAC` / `Opus Adaptativo`), `ReplayGain`, `PEQ` e taxa nominal do dispositivo CoreAudio/OS. | **Engine Room** (opcional/passivo) valida saúde do storage lossless; sem acoplamento no player. | **Onda 1 / P1** *(Badge + Popover básico)* → **Onda 2 / Diferenciais** *(Signal Path completo com DAC/DSP)* |
| 7 | **Exclusive Mode (Hog Mode) & Auto Sample-Rate Switching** | TIDAL / Roon | **Adotar (macOS)** — faz do Vitrola Mac um player audiófilo de nível Roon/Audirvana sem pagar assinatura. Descartar hacks instáveis no iOS (onde o SO gerencia DAC USB nativamente). | **Client-side Swift (CoreAudio HAL):** `kAudioDevicePropertyHogMode` + `kAudioDevicePropertyNominalSampleRate` sobre `AudioDeviceID` + `AVAudioEngine` em modo manual ou IOProc CoreAudio dedicado no `mac-companion`. | Nenhuma (exclusivo de hardware/áudio do Mac). | **Onda 2 / Diferenciais** |
| 8 | **Créditos Ricos, Clicáveis & Grafo de Conexões** *(produtor, compositor, engenheiro, músicos, selo)* | Roon / TIDAL | **Adotar** — transforma a biblioteca pessoal numa enciclopédia viva; clicar em "Quincy Jones" ou "Blue Note" revela toda sua coleção ligada àquele nome. | **OpenSubsonic nativo (`contributors`, `displayComposer`, `recordLabels`, `musicBrainzId`, `getArtistInfo2`, `getAlbumInfo2`):** Navidrome já ativa `ND_SUBSONICARTISTPARTICIPATIONS=true` no `docker-compose.yml`! Falta decodificar os campos em `DiscotecaCore`/`opensubsonic.ts` e indexar reversamente no cliente. | **Nota Bene (`:8530`)** permite abrir/criar nota biográfica ou de pesquisa sobre um produtor/álbum com link `vitrola://`. | **Onda 1 / P1** *(decodificar & exibir)* → **Onda 2 / Diferenciais** *(grafo clicável completo)* |
| 9 | **Alternância Instantânea Áudio ↔ Vídeo / Clipe / Show** | YouTube Music | **Adaptar (via Suite)** — não embutir scraper do YouTube nem bloat de vídeo no player de música; oferecer botão sutil **"Ver vídeo/show"** *somente* quando existir item correlacionado na sua biblioteca local. | **Zero bloat no player:** vínculo por metadado (`musicBrainzId` / artista+título) ou `isVideo` OpenSubsonic, abrindo o player de vídeo dedicado da suite no timestamp correspondente. | **Matinê (`:8490`)** para shows/filmes musicais e trilhas (OST) bidirecionais; **Folio (`:8540`)** para clipes/shows arquivados offline via `yt-dlp`. | **Onda 3 / Moonshots** |
| 10 | **Encartes Digitais (PDF Booklets) & Liner Notes** | Qobuz | **Adotar** — coleções lossless (Bandcamp, Qobuz Store, CD rips) frequentemente já têm `booklet.pdf` na pasta do álbum; hoje ficam invisíveis no Navidrome! | **Extensão leve opcional no `homelab-music` (`:8475`):** detectar `*.pdf` / `liner-notes.md` na pasta do álbum em `/music:ro` e servir via `GET /api/album-booklet?albumId=...`; clientes abrem com `PDFKit` nativo (Mac) e viewer PDF nativo (Expo). | **Lume Books (`:8500`)** ou **Baú Drive (`:8520`)** como opção "Abrir/arquivar encarte em…"; **Nota Bene (`:8530`)** para notas de escuta do álbum. | **Onda 2 / Diferenciais** |
| 11 | **PEQ Paramétrico & Perfis AutoEq por Modelo de Fone** | Roon MUSE / Poweramp | **Adotar** — melhoria audível real e imediata para qualquer fone (AirPods, Sony XM5, Sennheiser HD600, IEMs), com troca automática ao conectar o fone Bluetooth/USB! | **Client-side:** catálogo compacto AutoEq embutido/baixável sob demanda (JSON 10 bandas biquad + preamp). **Mac:** `AVAudioEngine` + `AVAudioUnitEQ(numberOfBands: 10)` + detecção de saída CoreAudio. **Android:** `DynamicsProcessing` (10 bandas biquad) no módulo nativo. **iOS:** presets/PEQ via `AVAudioUnitEQ` quando pipeline suportar. | Sincronização opcional dos perfis salvos do usuário via JSON leve no `homelab-music` (ou iCloud/Lobby). | **Onda 2 / Diferenciais** *(Mac + Android)* → **Onda 3** *(iOS PEQ completo)* |
| 12 | **Waveform Real da Faixa no Scrubber** | Plexamp | **Adotar** — hoje `PlayerWaveform.swift` e `waveform.tsx` exibem um vetor decorativo fixo de 48 barras! Trocar pelo perfil real de amplitude da faixa torna o scrubber útil de verdade (achar refrão, solo, silêncio). | **Extensão leve no `homelab-music` (`:8475`) + cache local:** endpoint `GET /api/waveform/<songId>` gera e cacheia em SQLite/JSON 128–200 picos `uint8` (≈ 200 bytes/faixa!) via `ffmpeg` sob demanda; cliente faz fallback elegante para o contorno atual ou analisa localmente arquivos já baixados offline. | Nenhuma (usa o volume `/music:ro` já montado em `homelab-music`). | **Onda 2 / Diferenciais** |
| 13 | **Smart Downloads Automáticos no Mobile** | YouTube Music | **Adotar** — resolve a dor de ficar sem sinal em voo/estrada mantendo um limite configurável (ex.: 2 GB / 5 GB / 10 GB) só em Wi-Fi, sem lotar o celular com FLACs manuais. | **100% Client-side Expo (`OfflineDownloads` + OpenSubsonic):** política configurável (Favoritas + últimos N álbuns tocados + próximas da fila), controle de cota com evicção LRU (nunca apaga downloads fixados manualmente), opção "lossless no Wi-Fi ou Opus 256k no cache inteligente". | **Engine Room** monitora espaço no homelab; no celular o orçamento de disco é totalmente local e transparente. | **Onda 1 / P1** *(auto-download de curtidas)* → **Onda 2 / Diferenciais** *(cache rotativo inteligente com cota)* |
| 14 | **Letras Sílaba-a-Sílaba, Tradução, Sing & Share Cards** | Apple Music / Deezer | **Adaptar** — **Adotar** palavra-a-palavra (`enhanced=true`), tradução (quando existir camada/idioma na letra) e **Share Card** visual em PNG. **Descartar (Onda 1/2)** remoção vocal em tempo real por IA pesada (alto custo de CPU/modelo vs. uso raro). | **OpenSubsonic `songLyrics` v2 (`enhanced=true`)** para palavra-a-palavra + múltiplos idiomas (`lang`); renderização de **Share Card** 100% client-side (SwiftUI `ImageRenderer` no Mac; Skia/`ViewShot` no Expo) gerando PNG com capa, versos e paleta da faixa. | **Dita Keyboard (`:8460`)** pode receber o Share Card direto para colar/enviar como figurinha/imagem em qualquer mensageiro. | **Onda 1 / P1** *(seek + blur)* → **Onda 2 / Diferenciais** *(palavra-a-palavra + Share Card + camadas de tradução)* |
| 15 | **Jam / Sessão Colaborativa em Tempo Real na Tailnet** | Spotify Jam / Deezer Shaker | **Adotar** — escuta sincronizada com amigos convidados via **Lobby** (cada amigo ouve em lossless pela própria Tailnet, com fila colaborativa e índice de afinidade da sessão estilo *Shaker*). | **Extensão leve opcional no `homelab-music`:** WebSocket de sala (`/v1/jam/:roomId`) replicando o padrão já validado no **Watch Party do Matinê** (compensação de RTT + drift > 300 ms), autenticado por conta Navidrome ou convite do Lobby. | **Lobby (`:8510`)** emite convites + Tailscale Grants / Headscale ACLs restritos às portas de cliente; reusa protocolo de sincronia de tempo do **Matinê**. | **Onda 3 / Moonshots** |
| 16 | **Focus (Filtros Facetados + Filtros Negativos "NOT" + Bookmarks)** | Roon | **Adotar** — arma secreta para bibliotecas de 5k–50k+ faixas: filtrar *"Jazz + Anos 60 + 24-bit + NOT Ao Vivo"* em 3 cliques e salvar como Bookmark dinâmico na sidebar. | **100% Client-side sobre índice cacheado OpenSubsonic:** opera sobre o índice local em disco já previsto em `apple-music-parity.md` P0.3 (`genres`, `year`/década, `suffix`/`bitDepth`, `recordLabels`, `starred`, `userRating`, `playCount`, `isOffline`, `contributors`) com estado ternário (`neutro` / `+ incluir` / `- excluir`). | Bookmarks podem ser sincronizados entre aparelhos via perfil JSON ou exportados como `.nsp` (Smart Playlist do Navidrome) no futuro. | **Onda 2 / Diferenciais** |
| 17 | **Estética "Vidro Acústico & Vinil" (Liquid Glass, UltraBlur/Mesh & Capa 3D)** | Apple Music / Plexamp | **Adotar (identidade original)** — combina refração Liquid Glass + fundo Mesh/UltraBlur derivado da capa + capa 3D com parallax e **Modo Vinil 33⅓ RPM** + espectro FFT real já existente. | **Client-side nativo:** detalhado em `apple-music-parity.md` §4 (`MeshGradient`/Metal no Mac; `expo-glass-effect`, `expo-sensors`, Reanimated e Skia no Expo). | Identidade visual coesa com a suite SelfStream Hub respeitando `ReduceMotion` e `ReduceTransparency`. | **Onda 1 / P0–P1** |
| 18 | **Performance Instantânea em Grandes Bibliotecas & Colunas Configuráveis** | Swinsian / foobar2000 | **Adotar** — busca instantânea, virtualização real, cache de índice em disco e colunas configuráveis no Mac (*Ano, Plays, Adição, Formato, Avaliação, Curtida*). | **Client-side:** índice local persistido em disco (`BrowseDisk` / SQLite leve) + ordenação e filtro rápido (`⌥⌘F`) em < 16 ms; opcionalmente detectar API nativa Navidrome para coleções > 50k faixas. | **Engine Room** pode reportar estatísticas de indexação/disco do homelab. | **Onda 1 / P0–P1** |
| 19 | **Gestos Fluidos na Capa & Swipe-to-Queue / Swipe-to-Remove** | Poweramp / Spotify | **Adotar** — no mobile, swipe lateral na capa muda faixa, swipe horizontal em linhas da lista enfileira ("Tocar a seguir") ou remove da fila, com háptica precisa (`expo-haptics`). | **Client-side Expo:** `react-native-gesture-handler` + `react-native-reanimated` (já planejados em `apple-music-parity.md` P0). Sempre mantendo ações equivalentes acessíveis via menu/VoiceOver. | Nenhuma. | **Onda 1 / P0–P1** |
| 20 | **Smart Shuffle (Intercalação ✨) & Mixes por Horário (*Daylist* Local)** | Spotify | **Adaptar** — **Adotar** Smart Shuffle opt-in (1 sugestão ✨ a cada 3 faixas) e prateleira *Clima do Momento* gerada localmente pelo histórico de horários (`played` + `genres`/`moods`), sem rótulos caricatos. | **Client-side + OpenSubsonic:** `SmartShuffleEngine` + log local leve de escuta por faixa horária (manhã/tarde/noite/madrugada) cruzado com `getSimilarSongs2` e `getStarred2`. | Nenhuma (100% privado no dispositivo/homelab). | **Onda 2 / Diferenciais** |
| 21 | **Pins na Biblioteca & Organização Rápida** | Apple Music (iOS/macOS 26) | **Adotar** — fixar até 6–8 álbuns, artistas, playlists ou Bookmarks *Focus* no topo da Sidebar (Mac) e de Início/Biblioteca (Expo). | **100% Client-side:** lista leve de referências `{ kind, id, pinnedAt }` persistida no estado local (e sincronizável via perfil opcional). | Nenhuma. | **Onda 1 / P1** |
| 22 | **Motion Artwork / Canvas (Loops de Vídeo de Gravadoras)** | Apple Music / Spotify | **Descartar (como vídeo remoto)** — depende de catálogo proprietário de gravadoras, quebra offline e gera ruído visual. **Substituído** pela Capa 3D + Modo Vinil + Mesh animado, que funcionam em **100% dos álbuns locais**. | N/A — substituído por GPU local em `Onda 1`. | Nenhuma. | **Descartado** *(substituído por #17)* |
| 23 | **Conversational AI DJ / "Ask Music" / *Sonic Sage*** | Spotify AI DJ / YouTube Music / Plexamp | **Adaptar (somente modo texto/curadoria local em Onda 3)** — **Descartar** locutor com voz sintética interrompendo músicas; **Adaptar** busca/playlist em linguagem natural (*"MPB acústica dos anos 70 com menos de 4 minutos"*) traduzida para query **Focus** via **Ollama** local. | **Opcional via Ollama no homelab:** LLM local converte prompt em JSON de filtros `FocusQuery` (gênero, década, humor, duração, `NOT`) executado sobre o catálogo local — zero dados enviados à OpenAI/nuvem! | **Nota Bene / Homelab Ollama (`:8531` / Ollama local)** reutilizando a mesma infraestrutura local de LLM da suite; **Dita Keyboard** para ditar o prompt. | **Onda 3 / Moonshots** |
| 24 | **Feed Vertical de Vídeos Curtos (*Samples* / TikTok-style)** | YouTube Music / Spotify | **Descartar** — incompatível com escuta atenta, privacidade e foco em biblioteca lossless; gera vício de rolagem e polui a navegação. | N/A. | Nenhuma. | **Descartado** |

> **Ponte adicional de aquisição lossless (já prevista na suite):** **Enxame (`:8640`)** — somente para o perfil `owner` (nunca para amigos), permite enviar URL/magnet/`.torrent` de um álbum lossless para o destino `suite_inbox: "vitrola"` (`<SUITE_DATA_ROOT>/discoteca/inbox`), onde o Beets faz autotag + capas + letras + ReplayGain e o Navidrome indexa automaticamente.

---

## 3. Arquitetura de Experiência Unificada ("Sem Frankenstein")

Juntar o melhor de 9 players sem criar uma interface caótica exige uma regra rígida de desenho: **cada recurso novo deve entrar em um "encaixe" arquitetural único e respeitar um orçamento cognitivo estrito**. O Vitrola deve parecer **tão calmo quanto o Apple Music** à primeira vista, **tão ágil quanto o Spotify/YouTube Music** no uso diário e **tão profundo quanto o Roon/Poweramp** no segundo toque.

### 3.1 Lei do Orçamento Cognitivo (3 Camadas de *Progressive Disclosure*)

| Camada | Regra de Ouro | O que fica aqui | O que é PROIBIDO aqui |
|---|---|---|---|
| **Camada 0 — Sempre Visível** *(superfície calma)* | Máximo de **5 ações primárias** por zona; foco na capa, tipografia limpa e música tocando. | Capa, Título/Artista/Álbum, Coração (curtir), Transporte (Anterior / Play-Pause / Próxima), Scrubber (com waveform real), 1 pílula compacta de qualidade (`FLAC 24/96`), botões de Fila / Letra / Dispositivo (Connect/AirPlay). | Sliders de EQ, botões de Hog Mode, filtros booleanos abertos por padrão, checkboxes de debug, contadores técnicos espalhados nas linhas da lista. |
| **Camada 1 — 1 Toque / 1 Clique** *(profundidade imediata)* | Revela inteligência e contexto sem tirar o usuário do fluxo de escuta. | • Clique na pílula `FLAC 24/96` → popover **Signal Path**.<br>• Aba **A seguir** → chips de ajuste da fila (*Familiar / Descoberta / Profundo / Animado / Relax*) + toggle `∞` + menu *Guest DJ*.<br>• Aba **Letras** → clique para seek, tradução, botão **Criar Share Card**.<br>• Aba **Créditos & Relacionadas** → créditos clicáveis, selo, encarte **PDF Booklet**, similares e link de vídeo (Matinê/Folio).<br>• Botão **Focus (`⌥⌘F`)** na barra da biblioteca → painel recolhível de facetas (`+` / `- NOT`) e Bookmarks.<br>• Ícone **Dispositivo** → seletor **Vitrola Connect** + AirPlay + iniciar/entrar em **Jam**. | Formulários extensos, URLs de servidor, parâmetros numéricos de biquad (Q/Fc) misturados com controles de reprodução. |
| **Camada 2 — Avançado / Ajustes** *(poder de especialista)* | Controle cirúrgico que você configura uma vez e esquece — preservando o princípio do `AGENTS.md`. | • **Áudio & DSP:** Exclusive Mode (Hog Mode CoreAudio), política de ReplayGain, PEQ 10 bandas + busca de perfil **AutoEq** por fone (com vínculo automático por dispositivo), Sweet Fades / Crossfade.<br>• **Offline:** cota e regras do **Smart Downloads**.<br>• **Biblioteca:** colunas visíveis, avaliações 1–5★ opcionais, Smart Shuffle vs. Aleatório puro.<br>• **Rede (recolhido em *Avançado*):** URL manual, porta, token, TLS, proxy. | Nada obrigatório para o primeiro uso (pareamento QR via Lobby/Vitrola já entrega tudo pronto). |

### 3.2 Blueprint Unificado — `mac-companion` (SwiftUI macOS 14–26)

Evolui a estrutura já existente em `ContentView.swift` (`NavigationSplitView` + `.inspector` + `PlayerBar`), mantendo 100% de ergonomia macOS nativa (estilo Apple Music + Swinsian) e acrescentando as superfícies de profundidade sob demanda:

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ ● ● ●   Vitrola   [ ‹ › ]  Álbuns                  [ ⌘F Buscar ]  [ Focus ⌥⌘F ]  [ ↻ ] │
├──────────────────┬───────────────────────────────────────────────┬─────────────────────┤
│ SIDEBAR          │ ÁREA PRINCIPAL (Grade / Tabela Swinsian-fast) │ INSPECTOR LATERAL   │
│                  │ ┌───────────────────────────────────────────┐ │ [Fila|Letra|Info*]  │
│ ★ FIXADOS (Pins) │ │ Focus (recolhível): [+ Jazz] [- Ao Vivo]  │ │ ─────────────────── │
│  • Kind of Blue  │ │ [+ 24-bit] [+ 1950s]     [Salvar Bookmark]│ │ Chips da Fila (∞):  │
│  • Favoritas     │ └───────────────────────────────────────────┘ │ [Todos][Familiar]   │
│                  │                                               │ [Descoberta][Relax] │
│ DESCOBRIR        │ Capa | Título     | Artista | ♥ | Duração     │ ─────────────────── │
│  • Ouvir Agora   │  ▸   | So What    | Miles D.| ♥ | 09:22       │ Tocando Agora       │
│  • Flow / Tuner  │      | Freddie... | Miles D.|   | 09:46       │  ▸ So What          │
│  • Rádios        │      | Blue in G. | Miles D.| ♥ | 05:37       │                     │
│                  │                                               │ A Seguir (14) [Limpar]
│ BIBLIOTECA       │  (Colunas ordenáveis e configuráveis;         │  :: Freddie Freel.. │
│  • Artistas      │   clique em qualquer crédito/selo navega      │  :: Blue in Green   │
│  • Álbuns        │   para todas as faixas ligadas a ele)         │  :: [DJ Contempo]   │
│  • Músicas       │                                               │                     │
│  • Favoritas     │                                               │ *Aba Info exibe:    │
│  • Playlists     │                                               │  Créditos clicáveis,│
│  • Bookmarks     │                                               │  Encarte PDF,       │
│  • Downloads     │                                               │  Relacionadas       │
│  • Podcasts      │                                               │                     │
├──────────────────┴───────────────────────────────────────────────┴─────────────────────┤
│ PLAYER BAR (Liquid Glass GlassEffectContainer no macOS 26 / .ultraThinMaterial 14–15)  │
│ [Capa↗] So What · Miles Davis [♥] │ [⇄] [⏮] [▶] [⏭] [↻] │ 02:14 ▁▃▆█▅▂▁ 09:22         │
│  [✦ FLAC 24/96 ▾] (popover Signal Path)                  │ [Connect/AirPlay][PEQ][🔊]  │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Dois modos complementares de foco (alinhados a `apple-music-parity.md`):**
  1. **Tela Cheia Imersiva (`⇧⌘F` ou clique na capa):** fundo `MeshGradient`/UltraBlur derivado da capa + Capa 3D com hover parallax (ou **Modo Vinil 33⅓ RPM**) à esquerda + painel translúcido alternável à direita (**A seguir + Chips / Letras com blur / Créditos & Encarte PDF**).
  2. **MiniPlayer Flutuante (`⌥⌘M`):** janela compacta opcionalmente sempre no topo, mostrando apenas capa, transporte, coração, mini-waveform e acesso rápido ao popover **Vitrola Connect**.

### 3.3 Blueprint Unificado — `expo-client` (iOS & Android)

Evolui `src/ui/player.tsx` (que hoje alterna entre `playback`, `lyrics` e `queue`) para o modelo **Now Playing + 3 abas no rodapé** inspirado no YouTube Music, enriquecido com os gestos do Poweramp, o badge Signal Path do Roon/TIDAL e o seletor Connect do Spotify:

```text
┌────────────────────────────────────┐      ┌────────────────────────────────────┐
│  ⌄      Tocando de Kind of Blue  ⋯ │      │  ⌄   [Capa mini] So What     [▶] ♥ │
│                                    │      ├────────────────────────────────────┤
│   ┌────────────────────────────┐   │      │  [A SEGUIR]   LETRAS   CRÉDITOS*   │
│   │                            │   │      ├────────────────────────────────────┤
│   │   CAPA 3D (Giroscópio)     │   │      │  Chips de ajuste (quando ∞/Flow):  │
│   │   ou Modo Vinil 33⅓ RPM    │   │      │  (Todos) (Familiar) (Descoberta)   │
│   │   ‹ Swipe = Faixa ›        │   │      │  (Profundo) (Animado) (Relax)      │
│   │   2× Toque = Curtir ♥      │   │      ├────────────────────────────────────┤
│   │                            │   │      │  HISTÓRICO (recolhido)          ⌄  │
│   └────────────────────────────┘   │      │  A SEGUIR · 12 faixas  [DJ] [∞] ✕  │
│                                    │      │  ≡  Freddie Freeloader    09:46    │
│  So What                      [♥]  │      │  ≡  Blue in Green         05:37    │
│  Miles Davis                       │      │  ≡  All Blues             11:33    │
│  [✦ FLAC 24-bit/96kHz · Offline]   │      │     (swipe → Tocar a seguir /      │
│   ↳ toque abre sheet Signal Path   │      │      swipe ← Remover da fila)      │
│                                    │      ├────────────────────────────────────┤
│  ▁▂▅█▇▄▂▃▆█▅▃▂▁▂▄▆▇▅▂▁ (Waveform) │      │  *Aba CRÉDITOS & RELACIONADAS:     │
│  02:14                       09:22 │      │   • Encarte PDF (se houver)        │
│                                    │      │   • Ver Show no Matinê (se houver) │
│   [⇄]    [⏮]   ( ▶ )   [⏭]    [↻]  │      │   • Créditos clicáveis (Produtor,  │
│                                    │      │     Músicos, Compositor, Selo)     │
│  [Connect/Saída] [PEQ/Timer] [Jam] │      │   • Faixas e Álbuns Relacionados   │
├────────────────────────────────────┤      │  *Aba LETRAS:                      │
│   A SEGUIR    LETRAS    CRÉDITOS   │      │   • Sync + Seek + Tradução +       │
│  (puxar para cima abre as 3 abas)  │      │     Botão "Compartilhar Trecho"    │
└────────────────────────────────────┘      └────────────────────────────────────┘
```

- **Navegação principal intacta (3 abas fixas + cápsula `MiniPlayer`):** `Início` (com atalho **Flow / Sintonizar** no topo + carrosséis + Pins), `Buscar` (busca instantânea + entrada para **Focus**) e `Biblioteca` (com barra **Focus** recolhível). Podcasts permanecem rigorosamente isolados na seção **Podcasts** (regra `podcast-filter.ts` / `MusicFilter.swift`).
- **Coerência visual "Vidro Acústico & Vinil":** o badge Signal Path usa um pequeno ponto colorido semântico (estilo Roon adaptado à `DiscotecaPalette`):
  - **Lavanda/Esmeralda brilhante (`Lossless Bit-Perfect`):** FLAC/ALAC original sem DSP nem resampling.
  - **Lavanda suave (`Enhanced`):** FLAC original com ReplayGain e/ou PEQ AutoEq ativo (melhoria intencional).
  - **Âmbar discreto (`Adaptativo`):** transcodificação Opus/AAC em dados móveis.

---

## 4. Especificação Técnica dos Top 8 Diferenciais Combinados

Cada especificação abaixo define **contratos exatos**, **impacto real** nos módulos existentes (`DiscotecaCore`, `DiscotecaMac`, `expo-client`) e a **estratégia opcional de `homelab-music`** com garantia de funcionamento em qualquer servidor OpenSubsonic padrão.

---

### Diferencial 1 — **Vitrola Connect** *(Handoff & Controle Remoto na Tailnet)*

- **Inspiração & Valor:** Combina a instantaneidade do **Spotify Connect / Qobuz Connect** com a rede mesh privada do SelfStream Hub. Permite (a) retomar a sessão em outro aparelho em 1 toque e (b) usar o celular como controle remoto em tempo real do Mac conectado ao DAC/caixas (ou vice-versa).
- **Arquitetura em 2 Camadas (Degradação Elegante):**
  - **Camada A — Handoff Assíncrono (100% OpenSubsonic — Onda 1 / P1):** usa `getOpenSubsonicExtensions` → `indexBasedQueue` (`savePlayQueueByIndex` / `getPlayQueueByIndex`, fallback `savePlayQueue` / `getPlayQueue`) já especificado em `apple-music-parity.md` §6.3. Funciona em qualquer Navidrome puro.
  - **Camada B — Controle Remoto & Transferência Live (Extensão leve em `homelab-music` — Onda 2):**
    - Protocolo leve **SSE (`GET /v1/connect/events`) + HTTP POST (`POST /v1/connect/devices/heartbeat`, `POST /v1/connect/command`)** (ou WebSocket opcional `/v1/connect/ws`) — **compatível com Python 3.12 stdlib zero-deps** em `homelab-music/discoteca/server.py` (mesmo padrão SSE já usado em `apps/enxame` e `apps/nota-bene`!), autenticado pelo mesmo token pareado de `pairing.py`.
    - Descoberta declarada em `/.well-known/suite-service.json` via capability `"vitrola-connect-v1"`.
- **Contratos & Payloads Exatos:**
  ```json
  // Evento SSE "device_state" emitido pelo relay Connect
  {
    "deviceId": "macbook-pro-diego",
    "deviceName": "MacBook Pro (Mesa)",
    "platform": "macos",
    "role": "player",
    "capabilities": ["lossless", "exclusive-mode", "peq"],
    "state": {
      "isPlaying": true,
      "songId": "s-49201",
      "queueIndex": 3,
      "positionMs": 134200,
      "volume": 0.78,
      "shuffle": false,
      "repeat": "off",
      "updatedAtMs": 1795572634000
    }
  }
  ```
  ```json
  // POST /v1/connect/command
  {
    "targetDeviceId": "macbook-pro-diego",
    "command": "play | pause | seek | next | previous | setVolume | transferHere | loadQueue",
    "payload": { "positionMs": 134200, "songIds": ["..."], "startIndex": 3 }
  }
  ```
- **Impacto em `DiscotecaCore` / `mac-companion` (Swift 6):**
  - `DiscotecaCore/SubsonicClient.swift`: adicionar `getOpenSubsonicExtensions()`, `getPlayQueueByIndex()`, `savePlayQueueByIndex(...)` (e fallback `getPlayQueue`/`savePlayQueue`).
  - Novo `DiscotecaCore/ConnectClient.swift`: cliente SSE (`URLSession.bytes`) + envio de comandos + modelo `ConnectDevice` / `RemotePlaybackState`.
  - `DiscotecaMac/Stores/LibraryStore.swift`: alternar entre `outputTarget: .local` e `.remote(deviceId)`; quando `.remote`, a `PlayerBar` espelha o estado do outro aparelho e encaminha play/pause/seek/volume/fila para o destino!
  - `DiscotecaMac/Views/ConnectPopover.swift`: seletor de dispositivos na `PlayerBar` (integrando AirPlay + dispositivos Vitrola Connect).
- **Impacto em `expo-client` (TS):**
  - `opensubsonic.ts`: adicionar `getOpenSubsonicExtensions()`, `getPlayQueueByIndex()`, `savePlayQueueByIndex()`.
  - Novo `src/data/connect.ts`: hook `useConnectDevices()` com SSE/long-poll reconectável, heartbeat apenas em foreground e controller remoto que faz proxy sobre `MediaController`.
  - `src/ui/player.tsx`: botão de dispositivo no rodapé do *Now Playing* abrindo bottom sheet **Reproduzir em…** (Este aparelho / Mac / Web / AirPlay).
- **Impacto opcional em `homelab-music`:** novo módulo `discoteca/connect_hub.py` (~180 linhas stdlib Python, estado em memória por usuário autenticado, expiração automática de dispositivos sem heartbeat após 45 s). **Sem `homelab-music`:** oculta controle remoto live e mantém 100% do Handoff OpenSubsonic.
- **Ponte com a Suite & Testes:** Lobby (`:8510`) fornece nomes amigáveis dos nós da Tailnet; testes unitários de serialização de comandos, reconciliação de clock e fallback OpenSubsonic em `ConnectTests.swift` e `connect.test.ts`.

---

### Diferencial 2 — **Signal Path + Badge Audiófilo + Exclusive Mode (CoreAudio macOS)**

- **Inspiração & Valor:** Combina o **Signal Path** do **Roon** com o **Exclusive Mode** do **TIDAL** e a transparência do **Qobuz**, provando visualmente que o áudio bit-perfect não foi degradado pelo SO — mantendo a interface limpa com apenas uma pílula clicável no player.
- **Contratos & Dados Utilizados:**
  - **OpenSubsonic `Child` (já servido pelo Navidrome):** `suffix` (`flac`, `alac`, `wav`, `opus`), `bitRate`, `bitDepth` (`16`, `24`), `samplingRate` (`44100`, `48000`, `96000`, `192000`), `channelCount` (`2`), `replayGain` (`trackGain`, `albumGain`, `trackPeak`, `albumPeak`).
  - **Modelo de Grafo `SignalPath` (Client-side, `DiscotecaCore` + TS):**
    ```swift
    public enum SignalQualityTier: String, Codable, Sendable { case bitPerfect, enhanced, adaptive }
    public struct SignalNode: Identifiable, Hashable, Sendable {
        public let id: String
        public let stage: Stage   // .source, .transport, .decoder, .dsp, .output
        public let title: String  // ex.: "FLAC 24-bit / 96 kHz", "ReplayGain (-6.4 dB)", "CoreAudio Exclusive"
        public let detail: String // ex.: "Direct Play (raw)", "DAC USB-C @ 96.0 kHz (Hog Mode)"
        public let tier: SignalQualityTier
    }
    ```
- **Impacto em `DiscotecaCore` / `mac-companion` (Swift 6):**
  - `DiscotecaCore/SubsonicClient.swift`: completar `Song` com `channelCount: Int?` e `replayGain: ReplayGain?` (`bitDepth` e `samplingRate` já existem nas linhas 21–22!).
  - Novo `DiscotecaCore/SignalPathBuilder.swift`: função pura que monta os 4–5 nós do sinal e calcula o `SignalQualityTier` resultante (rebaixando para `.enhanced` se ReplayGain/PEQ estiver ativo, ou alertando se a taxa nominal do DAC divergir do arquivo).
  - Novo `DiscotecaMac/Services/CoreAudioOutputController.swift` (**Onda 2 — Exclusive Mode**):
    - Consulta e lista dispositivos de saída via `kAudioHardwarePropertyDevices` + `kAudioHardwarePropertyDefaultOutputDevice`.
    - Lê taxa de amostragem atual (`kAudioDevicePropertyNominalSampleRate`) e taxas suportadas (`kAudioDevicePropertyAvailableNominalSampleRates`).
    - Quando **Modo Exclusivo (Bit-Perfect)** está ligado (opt-in em Ajustes › Áudio, recomendado para DAC externo): adquire `kAudioDevicePropertyHogMode` (`pid = getpid()`, liberando com `-1` ao pausar após timeout ou encerrar), ajusta `kAudioDevicePropertyNominalSampleRate` para casar com `song.samplingRate` e alimenta o `AudioDeviceIOProc` a partir do pipeline `AVAudioEngine` em **Manual Rendering Mode** (`AVAudioEngineManualRenderingMode.realtime`) — evitando o resample forçado do `coreaudiod`!
    - **Segurança UX:** se o Exclusive Mode estiver ativo e `PEQ` ou `ReplayGain` desligados, exibe selo **Bit-Perfect**; se algum DSP estiver ligado, exibe claramente **Enhanced (64-bit float → DAC 96 kHz)** (como o Roon faz).
  - `DiscotecaMac/Views/SignalPathPopover.swift`: popover elegante em Liquid Glass aberto pelo clique na pílula `✦ FLAC 24/96` na `PlayerBar` e na tela cheia.
- **Impacto em `expo-client` (TS):**
  - `src/media/types.ts`: já possui `codec`, `bitRate`, `bitDepth`, `samplingRate`, `channelCount`, `isOfflinePlayback`, `isAdaptivePlayback`; acrescentar `replayGain`, `activePeqProfileName` e `outputRouteName`.
  - Novo `src/media/signal-path.ts`: função pura `buildSignalPath(track, playbackState)` espelhando `SignalPathBuilder.swift`.
  - `src/ui/player.tsx`: pílula discreta abaixo do artista que abre um bottom sheet **Caminho do Sinal** com explicação legível em português (e atalho direto para Ajustes de Qualidade / PEQ).
- **Impacto em `homelab-music`:** **Zero** (100% OpenSubsonic nativo + APIs CoreAudio/OS).
- **Testes:** `SignalPathTests.swift` e `signal-path.test.ts` validando todos os estados (FLAC raw vs. offline vs. Opus adaptativo vs. ReplayGain/PEQ ativo vs. sample rate mismatch).

---

### Diferencial 3 — **Player com Abas (Fila + Chips de Mood / Letras + Share Card / Créditos Clicáveis & Relacionadas)**

- **Inspiração & Valor:** Unifica a ergonomia do **YouTube Music** (3 abas no *Now Playing* + chips de humor na fila), os **Créditos Clicáveis** do **TIDAL / Roon**, as **Letras + Share Cards** do **Apple Music / Deezer** e os **Encartes PDF** do **Qobuz** num único painel previsível.
- **Contratos & Endpoints Exatos:**
  - **OpenSubsonic padrão:**
    - `getSong` / `getAlbum` / `search3`: decodificar `contributors: [{ role, subRole, artist: { id, name } }]`, `displayArtist`, `displayComposer`, `genres: [{ name }]`, `moods: [String]`, `recordLabels: [{ name }]`, `musicBrainzId`, `bpm`. *(Navidrome já tem `ND_SUBSONICARTISTPARTICIPATIONS: "true"` no `docker-compose.yml`!)*
    - `getLyricsBySongId?id=<id>&enhanced=true`: múltiplas faixas de `structuredLyrics` (suportando idiomas/tradução via `lang` e marcações palavra-a-palavra `cueLine`/`cue`).
    - `getArtistInfo2?id=<artistId>&count=12` e `getAlbumInfo2?id=<albumId>`: biografia, notas do álbum e artistas similares.
    - `getSimilarSongs2?id=<id>&count=40` + `getTopSongs?artist=<name>&count=20` + `getSongsByGenre`: motor para a aba **Relacionadas** e para os **Chips da Fila**.
  - **Extensão leve opcional (`homelab-music`, `:8475`):**
    - `GET /api/album-booklet?albumId=<id>` (ou `GET /api/album-extras?albumId=<id>`): verifica na pasta do álbum em `/music:ro` a existência de `*.pdf` (encartes) ou `liner-notes.txt`/`.md` e retorna metadados + URL de streaming do PDF.
- **Comportamento dos 6 Chips da Fila em Tempo Real (aba *A seguir*):**
  - Exibidos apenas quando a fila está em modo **Autoplay (`∞`)**, **Flow** ou **Rádio** (nunca atrapalham quem está ouvindo um álbum fechado do começo ao fim!):
    1. **Todos** *(equilíbrio padrão)*
    2. **Familiar** *(prioriza `starred == true`, `userRating >= 4` ou `playCount >= 5`)*
    3. **Descoberta** *(prioriza `playCount == 0..1`, artistas similares pouco ouvidos)*
    4. **Profundo (Deep Cuts)** *(faixas de álbuns dos artistas da fila fora do Top 5 de `getTopSongs` / menor `playCount`)*
    5. **Animado** *(prioriza `bpm >= 115` ou `moods` energéticos / gêneros de alta energia)*
    6. **Relax** *(prioriza `bpm <= 95` ou `moods` calmos/acústicos/ambient)*
  - Clicar num chip substitui **apenas os itens de autoplay futuros** (`isManualInsertion == false && index > currentIndex`), preservando intactas a faixa tocando e quaisquer faixas inseridas manualmente via *"Tocar a seguir"*.
- **Impacto em `DiscotecaCore` / `mac-companion` (Swift 6):**
  - `DiscotecaCore/SubsonicClient.swift` & `LibraryModels.swift`: estender `Song` e `Album` com `Contributor`, `moods`, `genres`, `displayComposer`, `musicBrainzId`; adicionar `artistInfo2(_:)`, `albumInfo2(_:)`, `similarSongs2(_:count:)`, `topSongs(artist:count:)`, `songsByGenre(_:count:offset:)`.
  - Novo `DiscotecaCore/QueueMoodTuner.swift`: filtro/ranqueador determinístico dos 6 chips sobre o pool de candidatas.
  - `DiscotecaMac/Stores/Navigation.swift`: expandir `SidePanel` de `{ .queue, .lyrics }` para `{ .queue, .lyrics, .credits }` (3 abas no `.inspector`).
  - Novos `DiscotecaMac/Views/CreditsAndRelatedView.swift` (créditos clicáveis filtrando o `LibraryBrowser` por pessoa/selo + botão **Ver Encarte PDF** usando `PDFKit` + similares) e `DiscotecaMac/Views/LyricShareCardSheet.swift` (`ImageRenderer` gera PNG 1080×1350 ou 1080×1080 com paleta da capa e 1–4 versos selecionados).
- **Impacto em `expo-client` (TS):**
  - `opensubsonic.ts`: adicionar `Contributor`, `moods`, `bpm`, `displayComposer`, `musicBrainzId`, `recordLabels` em `Album`, e métodos `getSimilarSongs2`, `getTopSongs`, `getSongsByGenre`, `getArtistInfo2`, `getAlbumInfo2`.
  - Novo `src/media/queue-tuner.ts`: espelho de `QueueMoodTuner.swift`.
  - `src/ui/player.tsx`: evoluir `Pane` para `'playback' | 'queue' | 'lyrics' | 'credits'` com barra inferior fixa de 3 abas no *Now Playing* (**A seguir / Letras / Créditos**), chips horizontais no topo de `Queue`, seleção de linhas na aba `Lyrics` para gerar **Share Card** (`@shopify/react-native-skia` `makeImageSnapshot` → `Share` nativo / Dita Keyboard) e tela de créditos clicáveis na aba `Credits`.
- **Impacto opcional em `homelab-music`:** apenas `GET /api/album-extras?albumId=<id>` para encartes PDF; todo o resto (chips, créditos, letras, share cards, relacionadas) funciona **100% em OpenSubsonic puro**.

---

### Diferencial 4 — **Flow & Music Tuner Local + Focus Facetado**

- **Inspiração & Valor:** Une o **Flow / Flow Moods** do **Deezer**, o **Music Tuner** do **YouTube Music** e o **Focus** (filtros facetados + `NOT` + Bookmarks) do **Roon** num único motor local-first de curadoria sobre o acervo do usuário — sem caixa-preta na nuvem.
- **Contratos & Estruturas de Dados:**
  - Opera sobre o **índice de biblioteca em disco** (`LibraryIndex` em `DiscotecaCore` / `src/data/library-index.ts`, alimentado de forma incremental por `search3` paginado + `getAlbumList2` + `getStarred2` já previstos no P0.3 de `apple-music-parity.md`).
  - **Modelo `FocusQuery` (compartilhado em Swift e TS):**
    ```ts
    export type FacetState = 'include' | 'exclude'; // '+' (roxo) vs '- NOT' (coral/vermelho)
    export interface FocusQuery {
      id?: string;
      name?: string;                         // se salvo como Bookmark dinâmico
      genres: Record<string, FacetState>;
      moods: Record<string, FacetState>;
      decades: Record<number, FacetState>;   // ex.: 1970, 1990, 2020
      labels: Record<string, FacetState>;    // recordLabels (ex.: "Blue Note")
      formats: Record<string, FacetState>;   // "hi-res" (>=24-bit ou >48kHz), "cd-lossless", "lossy"
      contributors: Record<string, FacetState>;
      starredOnly?: boolean;
      minRating?: number;                    // 0..5 (auto-exclui rating == 1 por padrão)
      unplayedOnly?: boolean;
      offlineOnly?: boolean;
      bpmRange?: [number, number];
    }
    ```
  - **Modelo `MusicTunerRecipe` (construtor de Flow / Rádio):**
    ```ts
    export interface MusicTunerRecipe {
      seedArtistIds: string[];               // 1..5 artistas (ou vazio = toda a biblioteca = "Flow")
      familiarity: 'familiar' | 'balanced' | 'discover';
      mood: 'any' | 'chill' | 'focus' | 'energize' | 'melancholy' | 'party';
      includeFocus?: FocusQuery;             // opcional: restringe Flow a um Bookmark!
    }
    ```
- **Algoritmo do `FlowEngine` (100% determinístico e testável):**
  1. **Coleta de candidatas:** para cada `seedArtistId`, consulta `getSimilarSongs2` + `getTopSongs` + faixas do artista no índice local (se sem seeds, puxa `getStarred2` + faixas da biblioteca filtradas por `mood`/gênero).
  2. **Exclusões obrigatórias:** remove `MusicFilter` (podcasts), `userRating == 1` ("Sugerir menos") e últimas 30 faixas do histórico.
  3. **Pontuação por `familiarity`:**
     - `familiar`: `65%` curtidas / `playCount >= 5` + `35%` similares próximas.
     - `balanced`: `40%` conhecidas + `40%` faixas de álbuns pouco tocadas + `20%` descobertas.
     - `discover`: `75%` `playCount <= 1` ou similares externas aos seeds + `25%` âncoras familiares.
  4. **Intercalação anti-fadiga:** aplica janela anti-artista consecutivo (`k = 3`) e variação suave de BPM quando disponível.
- **Impacto em `DiscotecaCore` / `mac-companion` (Swift 6):**
  - Novos `DiscotecaCore/FocusEngine.swift` (avaliação booleana `+` / `- NOT` + contagem dinâmica de facetas em < 15 ms para 20k faixas) e `DiscotecaCore/FlowEngine.swift`.
  - `DiscotecaMac/Views/FocusBarView.swift`: barra recolhível (`⌥⌘F`) em Álbuns e Músicas; clique inclui (`+`), segundo clique exclui (`- NOT`), terceiro clique limpa; botão **Salvar Bookmark** fixa na sidebar.
  - `DiscotecaMac/Views/FlowTunerView.swift`: tela leve acessível pela sidebar (**Flow**) com roda de humores em 1 clique + expansível **Sintonizar (Tuner)** para escolher múltiplos artistas e nível de descoberta.
- **Impacto em `expo-client` (TS):**
  - Novos `src/data/focus-engine.ts` e `src/data/flow-engine.ts` (puros, testados via `node --test`).
  - `src/ui/screens/home.tsx`: card hero discreto **"Seu Flow"** com chips de humor em 1 toque e botão **Sintonizar**.
  - `src/ui/screens/library.tsx`: botão **Focus** abrindo bottom sheet de facetas (`+` / `- NOT`) e Bookmarks salvos.
- **Impacto em `homelab-music`:** **Zero obrigatório** (100% OpenSubsonic + índice local). Opcionalmente (Onda 3), converter um Bookmark `FocusQuery` em arquivo `.nsp` do Navidrome via `POST /api/smart-playlist`.

---

### Diferencial 5 — **Sweet Fades / Crossfade Inteligente + Waveform Real no Scrubber**

- **Inspiração & Valor:** Combina os **Sweet Fades** e a **Waveform real** do **Plexamp** com o respeito ao álbum contínuo do **Apple Music**. Resolve uma lacuna concreta observada no código atual: tanto `PlayerWaveform.swift:24` quanto `expo-client/src/ui/waveform.tsx:70` renderizam um array decorativo estático de 48 alturas quando em modo fixo!
- **Contratos & Endpoints Exatos:**
  - **Extensão leve opcional (`homelab-music`, `:8475`) — `GET /api/audio-profile/<songId>`:**
    - Calcula sob demanda (via `ffmpeg` / `ebur128` + `silencedetect`, ou em batch no `import-inbox.sh` após o Beets!) e cacheia em SQLite (`/data/audio_profiles.sqlite3`, ~300 bytes por faixa!):
      ```json
      {
        "songId": "s-49201",
        "durationMs": 562400,
        "peaks": "AQID...base64(160 uint8 0..255)...",
        "leadingSilenceMs": 420,
        "trailingSilenceMs": 3850,
        "sweetFadeOutStartMs": 556900,
        "sweetFadeInEndMs": 1200,
        "integratedLufs": -14.8,
        "truePeakDb": -1.2
      }
      ```
  - **Fallback sem `homelab-music`:**
    1. Para faixas baixadas offline, o próprio cliente calcula os 160 picos em background (`AVAssetReader` no Mac; decoder nativo no mobile) e salva ao lado de `song.json` no cache offline.
    2. Para streams remotos em servidores OpenSubsonic puros sem `:8475`, degrada suavemente para o contorno atual ou crossfade configurável por segundos (1–12 s).
- **Regras Musicais dos Sweet Fades (crítico para audiófilos):**
  - **Nunca ativar em álbuns consecutivos:** se `current.albumId == next.albumId` e `next.track == current.track + 1` e `!shuffle`, o motor usa **Gapless puro (0 ms de sobreposição)** — preservando álbuns ao vivo, *Dark Side of the Moon*, música clássica e transições intencionais do disco.
  - **Ativo em Playlists, Shuffle, Flow e Rádio:** inicia o pré-carregamento da próxima faixa em `sweetFadeOutStartMs`, corta `leadingSilenceMs` da próxima (se > 300 ms) e aplica curva *equal-power* (`cos(t * π/2)` / `sin(t * π/2)`) de duração adaptativa (`min(6s, duração do decaimento)`).
- **Impacto em `DiscotecaCore` / `mac-companion` (Swift 6):**
  - Novo `DiscotecaCore/AudioProfile.swift`: decodificação de `peaks` (`[UInt8]` → `[Float]` normalizado) e cálculo de pontos de transição `SweetFadePlan`.
  - `DiscotecaMac/Views/PlayerWaveform.swift`: aceitar `peaks: [Float]?`; quando presente, interpolar os 160 picos reais no `Canvas` substituindo `Self.contour` (mantendo o modo reativo FFT `PlaybackSpectrum` como opção separada *Espectro*!).
  - `DiscotecaMac/Services/DualDeckAudioEngine.swift` *(Onda 2, junto com PEQ)*: dois `AVAudioPlayerNode` (Deck A / Deck B) sobre o mesmo `AVAudioEngine`, permitindo Sweet Fades/Crossfade sem clicks nem engasgos.
- **Impacto em `expo-client` (TS):**
  - `src/ui/waveform.tsx`: aceitar `peaks?: Uint8Array` em `ProgressWave`, substituindo o array estático `heights` pela forma de onda real da faixa (renderizada em `<Canvas>` Skia em P1/Onda 2 para zero jank).
  - `src/media/audio-profile.ts`: fetch + cache em disco dos perfis (`/api/audio-profile/<id>`) com fallback gracioso.
  - `src/media/playback.ts`: expor `sweetFadesEnabled` / `crossfadeSeconds` (aplicado com dois `AudioPlayer` coordenados apenas quando `sweetFadesEnabled == true` em playlists/shuffle, mantendo `AudioPlaylist` gapless nativo para álbuns).

---

### Diferencial 6 — **Smart Downloads Automáticos no Mobile**

- **Inspiração & Valor:** Inspirado nos **Smart Downloads** do **YouTube Music** e no pré-cache do **Plexamp**, adaptado à realidade lossless do Vitrola (onde um álbum FLAC 24/96 pode pesar 1,2 GB!).
- **Política de Orçamento & Qualidade (transparente para o usuário):**
  - **Configuração (1 tela em Ajustes › Downloads Inteligentes):**
    - Toggle principal: **Ativar Downloads Inteligentes** (desligado por padrão para respeitar espaço do usuário).
    - **Cota máxima dedicada:** `1 GB` / `2 GB` / `5 GB` / `10 GB` / `20 GB` (separada dos downloads fixados manualmente pelo usuário!).
    - **Qualidade do cache inteligente:**
      - *Opus 256 kbps* (padrão recomendado para cota ≤ 5 GB — cabem ~2.500 músicas em 5 GB com transparência perceptiva excelente via `stream.view?format=opus&maxBitRate=256`);
      - *Lossless original (`raw`)* (recomendado para cota ≥ 10 GB / quem tem 256 GB+ no celular).
    - **Condições de disparo:** somente Wi-Fi (obrigatório por padrão) + bateria > 25% (ou carregando).
    - **Fontes selecionáveis:** Favoritas (`getStarred2`), Álbuns ouvidos recentemente (`getAlbumList2?type=recent`), Próximas 10 faixas da fila atual (pré-cache anti-túnel).
- **Algoritmo de Rotação & Evicção (LRU seguro):**
  1. Classifica cada faixa no banco offline com `origin: 'manual' | 'smart'`.
  2. **Invariante absoluto:** o Smart Downloads **nunca apaga** um item `origin === 'manual'`.
  3. Ao atingir a cota (`smartBytesUsed >= quotaBytes`), remove itens `origin === 'smart'` ordenados pelo menor score `(lastPlayedAt, isStarred ? +30d : 0)` até liberar 15% de margem.
  4. Sempre baixa junto a capa em cache e a letra (`getLyricsBySongId`) para experiência offline completa.
- **Impacto em `expo-client` (TS):**
  - `src/media/offline-storage.ts` & `src/media/downloads.ts`: adicionar metadado `origin: 'manual' | 'smart'`, `lastPlayedAt`, `encoding: 'raw' | 'opus-256'` em `OfflineEntry`; adicionar método `downloadTrack(track, { origin, transcode })` usando `client.getStreamUrl(id, { lossless: false, format: 'opus', maxBitRate: 256 })` quando em modo econômico.
  - Novo `src/media/smart-downloads.ts`: agendador leve executado no foreground (ao conectar em Wi-Fi) e via `expo-background-task` (quando disponível), respeitando limite de concorrência = 1 para não disputar banda com o streaming atual.
  - `src/ui/settings.tsx` & `src/ui/screens/library.tsx`: barra visual de uso de disco (*Fixados manualmente* vs. *Cache Inteligente* vs. *Livre*) e botão **Limpar cache inteligente**.
- **Impacto em `DiscotecaCore` / `mac-companion`:** no Mac o valor principal é o pré-cache temporário das próximas 3 faixas da fila + toggle simples *"Baixar curtidas automaticamente"* (`OfflineLibrary.swift`), sem precisar de cota complexa de transcodificação Opus.
- **Impacto em `homelab-music`:** **Zero** — usa `stream.view` (com transcodificação Opus nativa do Navidrome já configurada em `ND_DEFAULTDOWNSAMPLINGFORMAT: opus` no `docker-compose.yml`!), `download.view`, `getStarred2` e `getAlbumList2`.

---

### Diferencial 7 — **PEQ Paramétrico + Perfis AutoEq por Modelo de Fone**

- **Inspiração & Valor:** Traz o **MUSE PEQ + AutoEq** do **Roon** e a precisão do **Poweramp** direto para o Vitrola — transformando qualquer fone de ouvido em referência tonal neutra (alvo Harman / personalizado) com **troca automática ao conectar o fone**.
- **Contrato de Dados `PeqProfile` (compatível com o projeto open-source Jaakko Pasanen AutoEq):**
  ```json
  {
    "id": "autoeq-sennheiser-hd600-oratory1990",
    "name": "Sennheiser HD 600",
    "source": "oratory1990",
    "targetCurve": "Harman over-ear 2018",
    "preampDb": -6.3,
    "boundDeviceNames": ["HD 600", "Fiio K7"],
    "bands": [
      { "type": "lowShelf", "frequency": 105.0, "gainDb": 5.5, "q": 0.71 },
      { "type": "peaking",  "frequency": 240.0, "gainDb": -1.4, "q": 1.4 },
      { "type": "highShelf","frequency": 10000.0,"gainDb": 1.2, "q": 0.71 }
    ]
  }
  ```
  - **Catálogo AutoEq:** índice compacto de ~4.000 fones (apenas nomes + 10 bandas quantizadas = ~1,2 MB comprimido em gzip/JSON bundled ou baixado sob demanda de pacote estático open-source), mais importação direta de arquivos `ParametricEQ.txt` (Equalizer APO / `autoeq.app`).
  - **Preamp anti-clipping automático:** sempre aplica `preampDb` (ou `-max(0, maxPositiveGainDb)`) antes da cadeia biquad, somado ao ReplayGain quando ambos estão ativos, e reporta exatamente o ganho total no popover **Signal Path**.
- **Impacto em `DiscotecaCore` / `mac-companion` (Swift 6):**
  - Novo `DiscotecaCore/ParametricEQ.swift`: modelo `PeqProfile`, parser de `ParametricEQ.txt` (AutoEq / Equalizer APO), cálculo de curva de resposta em frequência (`magnitudeDb(at:)`) para desenhar o gráfico vetorial em SwiftUI, e tabela de vínculo `outputDeviceUID → profileId`.
  - `DiscotecaMac/Services/AudioEnginePipeline.swift` *(Onda 2)*: `AVAudioEngine` com nó `AVAudioUnitEQ(numberOfBands: 10)` mapeando `.lowShelf`, `.parametric`, `.highShelf` (convertendo `Q` → `bandwidth` em oitavas: `bw = (2 / ln(2)) * asinh(1 / (2 * Q))`!) + nó de ganho para `preampDb` + `ReplayGain`.
  - Observa `kAudioHardwarePropertyDefaultOutputDevice` no CoreAudio: ao plugar o DAC ou conectar AirPods/Bluetooth, troca automaticamente o perfil PEQ associado (e exibe toast discreto *"PEQ: AirPods Pro 2 ativado"*).
  - `DiscotecaMac/Views/EqualizerPopover.swift`: gráfico interativo da curva + busca instantânea de fones AutoEq + toggle Bypass instantâneo (para teste A/B com compensação de volume!).
- **Impacto em `expo-client` (TS + nativo):**
  - Novo `src/media/peq.ts`: espelho do modelo `PeqProfile`, parser `ParametricEQ.txt`, cálculo de curva para gráfico Skia e gerenciamento de vínculo por rota de saída.
  - **Android (Onda 2):** módulo nativo leve expondo `android.media.audiofx.DynamicsProcessing` (10 bandas biquad + inputGain para preamp) acoplado ao `audioSessionId` do ExoPlayer no `expo-audio`, reagindo a `AudioManager.ACTION_AUDIO_BECOMING_NOISY` / `AudioDeviceCallback` para auto-troca por fone Bluetooth/USB-C!
  - **iOS:** fase inicial (Onda 2) exibe presets/gerenciamento sincronizado e aplica quando conectado a um destino Mac via Vitrola Connect; aplicação nativa iOS via `AVAudioEngine` + `AVAudioUnitEQ` em Onda 3.
- **Impacto em `homelab-music`:** **Zero obrigatório**; opcionalmente `GET/PUT /api/user-peq-profiles` para sincronizar seus perfis de fone entre Mac e Android.

---

### Diferencial 8 — **Jam na Tailnet** *(Escuta Colaborativa com Amigos via Lobby)*

- **Inspiração & Valor:** Combina o **Spotify Jam** (fila colaborativa sincronizada em tempo real) com a **afinidade musical do Deezer Shaker**, rodando 100% na sua rede privada Tailscale/Headscale com áudio **lossless** para cada participante — sem precisar que todos paguem o mesmo plano comercial.
- **Arquitetura de Segurança & Rede (estritamente conforme `AGENTS.md` e `docs/architecture.md`):**
  - Amigos convidados pelo **Lobby (`:8510`)** recebem:
    1. Conta própria no Navidrome (`:8470`, porta de cliente liberada nos Grants) — nunca acesso a Lidarr/FileBrowser/Importer.
    2. Permissão de sala de **Jam** no relay cliente (`:8475` em rota isolada `/v1/jam/*` com token de convite escopado à sala, ou futuro endpoint dedicado de cliente).
- **Contratos & Protocolo de Sincronia (reutilizando padrão validado do Watch Party do Matinê):**
  - `POST /v1/jam/rooms` → cria sala `{ roomId, hostUser, inviteCode, policy: 'open_queue' | 'host_only' }`.
  - `WS /v1/jam/rooms/:roomId` (ou SSE + POST):
    - **Handshake de clock:** `ping { clientTimeMs }` → `pong { clientTimeMs, serverTimeMs }` (3 amostras para calcular `clockOffsetMs` e `rttMs`).
    - **Estado da sala (`room_state`):**
      ```json
      {
        "roomId": "jam-7f2a",
        "participants": [
          { "userId": "diego", "name": "Diego", "device": "MacBook Pro" },
          { "userId": "ana", "name": "Ana", "device": "Galaxy S24" }
        ],
        "playback": {
          "songId": "s-49201",
          "isPlaying": true,
          "anchorPositionMs": 84200,
          "anchorServerTimeMs": 1795572900000
        },
        "queue": [
          { "entryId": "q1", "songId": "s-49201", "addedBy": "diego" },
          { "entryId": "q2", "songId": "s-99102", "addedBy": "ana" }
        ],
        "affinity": {
          "scorePercent": 78,
          "sharedArtists": ["Chico Buarque", "Daft Punk", "Miles Davis"]
        }
      }
      ```
    - **Compensação de drift:** cada cliente calcula `expectedPos = anchorPositionMs + (nowServerMs - anchorServerTimeMs)`; se `|localPos - expectedPos| > 350 ms`, faz seek suave; entre `80–350 ms`, ajusta sutilmente `playbackRate` (`0.98x` / `1.02x`) por 2 s até convergir sem estalo!
    - **Afinidade estilo *Shaker*:** calculada na criação/entrada da sala cruzando `getStarred2` das contas Navidrome participantes (apenas artistas/faixas em comum dentro da biblioteca compartilhada), exibindo um cartão discreto no cabeçalho da Jam e oferecendo o botão **"Preencher fila com gostos em comum"**.
- **Impacto em `DiscotecaCore` / `mac-companion` & `expo-client`:**
  - Novo `DiscotecaCore/JamSession.swift` e `expo-client/src/data/jam.ts`: máquina de estados da sala, sincronizador de clock/drift e reconciliação de fila colaborativa (cada item da fila mostra o avatar/iniciais de quem adicionou).
  - UI contida dentro do seletor **Vitrola Connect / Jam** (1 clique) + banner fino no topo da aba **A seguir** quando uma Jam está ativa (*"Jam com Ana · 78% afinidade · Sair"*). Zero poluição quando nenhuma Jam está em curso.
- **Impacto opcional em `homelab-music`:** serviço leve `discoteca/jam_hub.py` (ou sub-serviço integrado ao relay de Connect), ativo apenas quando habilitado; clientes escondem a opção Jam automaticamente se `/.well-known/suite-service.json` não anunciar `"vitrola-jam-v1"`.

---

## 5. O que NÃO fazer (Anti-Roadmap)

A disciplina de dizer **não** é o que separa um player memorável de um Frankenstein inchado. Os 10 itens abaixo estão **explicitamente banidos** do escopo do Vitrola (salvo revisão arquitetural formal):

1. **Misturar podcasts, audiobooks ou feeds de vídeo na Home de música:** o Vitrola já acertou isolando podcasts (`MusicFilter.swift` e `podcast-filter.ts`). Jamais imitar a Home poluída do Spotify empurrando formatos não musicais sobre os álbuns.
2. **Feed vertical estilo TikTok (*Samples* / Shorts):** navegação de descoberta rápida fragmentada em clips de 15 s vai na contramão da escuta atenta de álbuns e cria ruído permanente na barra de abas.
3. **Dark patterns, badges de plano pago ou upsells:** software livre (AGPL-3.0) e self-hosted não esconde lossless, letras, downloads ou EQ atrás de planos nem empurra banners promocionais.
4. **Síndrome de "cockpit de avião" no MiniPlayer e na `PlayerBar`:** nunca empilhar PEQ, Hog Mode, BPM, ReplayGain, botões de 5 estrelas, Connect, Jam, Lyrics, Queue e AirPlay todos visíveis ao mesmo tempo na barra inferior. Tudo fora da Camada 0 vai para popovers/abas/Ajustes.
5. **Canvas de vídeo proprietário ou scrape de vídeos de gravadoras:** além de quebrar offline e depender de APIs instáveis de terceiros, substitui a arte original do álbum por loops genéricos. A direção **"Vidro Acústico & Vinil"** (capa 3D + vinil + Mesh dinâmico) resolve o apelo visual localmente em 100% da biblioteca.
6. **AI DJ falante interrompendo a reprodução:** locução sintética entre faixas quebra o fluxo musical e envelhece rápido. Se houver IA no futuro (Onda 3), será **silenciosa, opt-in e local via Ollama** (traduzindo texto em consultas *Focus*).
7. **Trazer gestão administrativa (Lidarr, upload de ZIPs, edição de filesystem) para dentro dos players Mac/Mobile:** manter a fronteira limpa já estabelecida em `expo-client/ARCHITECTURE.md` — administração pesada pertence à Vitrola Web (`:8475`) e ao fluxo de inbox do Enxame/Beets.
8. **Quebrar compatibilidade com OpenSubsonic puro ou fazer hardcode de `*.ts.net`:** qualquer funcionalidade dependente de `homelab-music` (Connect live, Waveform server-side, Encartes PDF, Jam) **deve** ser anunciada por capability discovery e degradar com elegância em um Navidrome padrão, funcionando tanto em **Tailscale (Easy)** quanto em **Headscale + Caddy (Full Self-Hosted)**.
9. **Motor aberto de skins arbitrárias / plugins de UI (armadilha do foobar2000/Winamp):** skins comunitárias quebram acessibilidade (`VoiceOver`, `Dynamic Type`, `ReduceMotion`, `ReduceTransparency`) e multiplicam bugs. Oferecer poucos modos curados e impecáveis (*Palco, Vinil, Minimalista, Espectro*).
10. **Sequestro silencioso de reprodução entre aparelhos:** no Vitrola Connect ou na sincronização de fila (`getPlayQueueByIndex`), abrir o app no celular nunca pode interromper abruptamente o que toca no Mac sem ação explícita do usuário ("Retomar aqui" ou "Transferir reprodução").
