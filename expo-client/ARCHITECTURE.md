# Discoteca móvel

A Discoteca usa Expo SDK 58, React Native e OpenSubsonic. No celular o app é um **player**: ouvir, buscar e baixar. O catálogo (o que falta baixar, discografias pendentes, lançamentos confirmados) fica só na web. Cada instalação aceita um servidor HTTPS e uma conta escolhidos pelo usuário. O app usa a rota de rede do aparelho, inclusive a conexão Tailscale quando ela estiver ativa.

## Evidência visual

A [galeria e o ambiente de demonstração](../docs/screenshots/README.md) mostram o cliente Web. As [capturas do app Android](docs/android-screens/README.md) vêm de um emulador com dados de demonstração. As do iOS estão pendentes.

## Build de desenvolvimento

```sh
npm ci
npm run typecheck
npm test
npm run android
npm run ios
```

O build local para iOS usa Xcode e CocoaPods. O de Android usa o Android SDK e um JDK 17 ou 21 (o Gradle atual não abre com JDKs mais novos). O Expo gera os projetos nativos a partir de `app.json`. Use o build de desenvolvimento para conferir áudio em segundo plano e controles do sistema. A orientação segue o aparelho. Em telas largas, a navegação vira uma barra lateral e o player mostra letra ou fila ao lado.

## Navegação

Três abas fixas e um mini player acima delas.

| Aba | Conteúdo |
| --- | --- |
| **Início** | Carrosséis de capas: tocados recentemente, adicionados recentemente, mais tocados, playlists e descubra (aleatório). "Ver tudo" abre a grade completa. Ajustes ficam na engrenagem do topo. |
| **Buscar** | `search3` com resultados agrupados em artistas, álbuns e músicas. Sem texto, atalhos para a Biblioteca. |
| **Biblioteca** | Artistas, Álbuns (grade de capas; A–Z, Artista, Recentes), Músicas (lista virtualizada), Playlists, Podcasts, Rádios e Downloads (funciona sem servidor). |

- **Álbum e playlist**: capa grande, **Tocar**, **Aleatório**, baixar tudo e faixas numeradas. Um toque numa faixa toca e enfileira o resto da lista.
- **Artista**: **Tocar**, **Aleatório** e os álbuns em ordem cronológica.
- **Toque longo** (ou o botão ⋯) em faixa, álbum ou playlist: Tocar a seguir, Adicionar à fila, Baixar, Ir para o álbum, Ir para o artista e Informações. Os metadados técnicos (formato, taxa de bits, tamanho…) aparecem só em Informações.
- **Mini player**: capa, título, play/pause e progresso fino. Toque ou deslize para cima abre o player em tela cheia; arrastar para baixo fecha.
- **Player em tela cheia**: capa grande, barra de progresso, anterior/play/próxima, aleatório/repetir, letra sincronizada e fila **A seguir** (tocar, subir, descer e remover).
- **Ajustes** (uma tela só): conexão e pareamento, endereço do servidor, **Avançado** recolhido (endereço, usuário e senha manuais), tema (sistema, escuro ou claro), forma de onda, arte decorativa e armazenamento do servidor.

A navegação é um estado simples em `src/nav`: uma pilha por aba. As telas empilhadas continuam montadas sob a do topo, então voltar mantém a rolagem e os dados.

## Dados

`src/data/catalog.ts` lê do servidor só o que a tela mostra, com cache em memória: `getAlbumList2`, `getArtists`, `getArtist`, `getAlbum`, `search3`, `getPlaylists`/`getPlaylist`, `getInternetRadioStations`, `getPodcasts`, `getLyricsBySongId` e `scrobble`. Listas longas (álbuns, músicas) carregam a próxima página quando a lista chega perto do fim; não há botão de paginar. As capas usam `expo-image` com cache em disco por id e tamanho da capa (o token do servidor muda a cada abertura e não entra na chave).

O cliente `opensubsonic.ts` e a camada de pareamento (`src/data/pairing.ts`) são os mesmos. A conexão salva fica no `expo-secure-store` com a chave `discoteca.connection.v1`.

### Podcasts fora da música

Episódios ficam em `<biblioteca>/Podcasts/<programa>/` dentro da pasta escaneada pelo Navidrome e aparecem como músicas comuns. `src/data/podcast-filter.ts` é a regra única que os tira de Início, Biblioteca, Busca, contagens e playlists: caminho começando em `Podcasts/`, gênero `Podcast`, `mediaType` ou `type` `podcast`. Playlists só de episódios (por exemplo `.m3u8` em `playlists/`) somem; playlists mistas perdem só os episódios. Álbuns não trazem caminho na API, então só os marcados com o gênero `Podcast` saem das grades de álbuns. Os podcasts aparecem apenas na seção Podcasts (e em Downloads, quando baixados). Rode `npm test` para validar a regra.

## Conectar uma biblioteca

Em **Ajustes**, use o pareamento (QR ou link do convite) ou abra **Avançado** e informe o endereço HTTPS do Navidrome e uma conta própria da biblioteca. O endereço opcional da Discoteca Web habilita o acervo de podcasts do homelab. Os endereços do seu homelab ficam na configuração do app, nunca no código.

O módulo `expo-secure-store` guarda as credenciais no Keychain ou no armazenamento protegido do Android. As requisições usam token e salt OpenSubsonic.

O player tenta tocar o arquivo original via `stream.view?format=raw`. Se a origem falhar, pode usar a transcodificação configurada no servidor. Os downloads usam `download.view` e ficam na área privada do app, junto com capa e letra quando disponíveis. Abra **Biblioteca → Downloads** para tocar ou remover arquivos sem rede. Um download interrompido pode ser reiniciado. O destaque de letra usa os horários do OpenSubsonic ou do LRC.

## Servidores e compartilhamento

O app interopera com o Navidrome do Homelab e com instâncias próprias de qualquer usuário. O [companion macOS](../mac-companion/) usa o mesmo protocolo e pode operar um Navidrome local com a pasta escolhida. O [companion Linux](../homelab-music/COMPANION.md) também usa o protocolo para consultar e baixar a biblioteca.

Para amigos, use uma conta individual do Navidrome e conceda ao destinatário somente a porta do serviço de música. Mantenha o importador, os arquivos do Homelab e a Discoteca Web administrativa fora da regra. Contas, convites e regras são administrados na Tailscale e no Navidrome.

- [Compartilhamento de dispositivos na Tailscale](https://tailscale.com/docs/features/sharing)
- [Regras de acesso por porta na Tailscale](https://tailscale.com/docs/reference/syntax/grants)
- [Protocolo OpenSubsonic](https://opensubsonic.netlify.app/docs/)
