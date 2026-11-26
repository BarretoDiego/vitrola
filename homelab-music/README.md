# Spotify Pessoal Lossless no Homelab

Stack self-hosted rodando em `~/homelab/music` no servidor, exposta apenas na sua tailnet via **Tailscale Serve** com HTTPS valido automatico.

## Enderecos (Tailnet Only)

Troque `homelab.exemplo.org` pelo DNS real da instância. Em instalações remotas,
defina `NAVIDROME_PUBLIC` no `.env` privado com a URL do Navidrome que o navegador
consegue abrir. Ao atualizar uma instalação existente, mantenha nesse campo a
URL usada antes da troca. Sem esse valor, o Compose aponta os links para
`http://127.0.0.1` na porta local definida por `NAVIDROME_PORT`.

| Servico | URL HTTPS (Tailscale) | Porta Local | Funcao |
|---|---|---|---|
| **Navidrome** | `https://homelab.exemplo.org:8470` | `127.0.0.1:4533` | Streaming Lossless (FLAC/ALAC/Hi-Res) + API OpenSubsonic + Web Player |
| **Lidarr** | `https://homelab.exemplo.org:8471` | `127.0.0.1:8686` | Gerenciador de artistas, discografias e perfis de qualidade Lossless |
| **Beets Web** | `https://homelab.exemplo.org:8472` | `127.0.0.1:8337` | Consulta de biblioteca e autotagger MusicBrainz + Capas + Letras + ReplayGain |
| **FileBrowser** | `https://homelab.exemplo.org:8473` | `127.0.0.1:8088` | Upload direto pelo celular/Mac para `/inbox` (importado automaticamente em ate 2 min) |
| **Music Importer** | `https://homelab.exemplo.org:8474` | `127.0.0.1:8474` | Busca/download FLAC no Internet Archive + download de links diretos/ZIP (Bandcamp, Qobuz Store, HDtracks) + upload mobile |
| **Discoteca Web** | `https://homelab.exemplo.org:8475` | `127.0.0.1:8475` | Catalogo curado estilo "Minha biblioteca": capas reais, metadados, selecao persistente, status de download, deteccao real de arquivos FLAC e sync com Lidarr |

## Curadoria musical

A curadoria exclui sertanejo universitário de qualquer época e lançamentos sertanejos posteriores a 2010.

## Discoteca Web e offline

![Dois arquivos locais na aba Offline e Primeira Luz tocando no player inferior](../docs/screenshots/web-reproducao-offline.png)

A reprodução usa a cópia do navegador após o encerramento do servidor de demonstração. Veja a [galeria e o passo a passo](../docs/screenshots/README.md).

Abra a Discoteca Web pelo endereço HTTPS do homelab. Quando o navegador oferece instalação direta, a Discoteca mostra um convite ao entrar. Se você escolher **Agora não**, o convite volta a ficar disponível depois de sete dias. **Ajustes → Instalar Discoteca** permite instalar a qualquer momento ou ver o caminho no menu do navegador. A primeira abertura precisa de conexão para preparar a interface offline.

**Salvar offline** guarda episódios e faixas disponíveis no homelab no armazenamento do navegador. Em **Offline**, é possível ouvir, buscar, exportar e remover as cópias ou importar arquivos de áudio já baixados. Os arquivos ficam nas cópias locais daquele navegador e endereço da Discoteca.

Ao publicar mudanças na interface, mantenha a versão das URLs de JavaScript e CSS do HTML alinhada com a lista de ativos e a versão do cache em `discoteca/static/sw.js`. A atualização desse cache mantém as cópias de áudio.

## Podcasts no homelab

A aba Podcasts lista o histórico público de NerdCast, NerdTech, Caneca de Mamicas, Desce a Letra Show e Matando Robôs Gigantes (MRG). O recorte do Jovem Nerd inclui NerdCast RPG e especiais e é feito por programa, independente de quem participa. Use a busca por título ou número. **Baixar no homelab** coloca o áudio na fila. Quando o episódio estiver pronto, use **Ouvir** para streaming pelo homelab ou **Salvar offline** na web para guardar uma cópia na Discoteca. **Exportar** salva um arquivo fora do aplicativo. No Android, a cópia offline aparece em **Downloads**.

O worker usa os feeds oficiais do Jovem Nerd e do MRG e prioriza o YouTube oficial para o Desce a Letra Show, com o feed de áudio como alternativa quando disponível. O timer `homelab-podcast-sync.timer` atualiza o índice a cada duas horas e pré-baixa até 15 episódios recentes de cada programa. Os arquivos já salvos permanecem na biblioteca e o Navidrome indexa os novos downloads.

O serviço do catálogo web lê `data/discoteca/podcast-catalog.json` e grava as solicitações em `data/discoteca/podcast-downloads`. O `homelab-podcast-download.path` aciona o worker do host ao receber solicitações. O timer correspondente retoma a fila após interrupções. Para instalar as unidades no host com o projeto em `~/homelab/music`:

~~~sh
install -D -t ~/.config/systemd/user config/systemd/homelab-podcast-download.*
systemctl --user daemon-reload
systemctl --user enable --now homelab-podcast-download.path homelab-podcast-download.timer
~~~

No Android e no Mac, configure o endereço HTTPS da Discoteca na rede Tailscale para abrir este catálogo.

## Radios Configuradas (Rap, Hip-Hop, Black Music e Brasil)

14 estacoes verificadas cadastradas diretamente no Navidrome (`scripts/seed-radios.py`), disponiveis na aba **Radio** do Tempo (S24+) e no Feishin (Mac).

## Bandcamp Sync (Opcional)

Para sincronizar automaticamente todas as compras da sua conta Bandcamp em FLAC:
1. Adicione `BANDCAMP_IDENTITY=<cookie_identity>` no `~/homelab/music/.env`.
2. Rode `docker compose --profile bandcamp up -d`.

## Pastas no Host

A raiz da biblioteca é definida por `MUSIC_ROOT` no `.env` da stack (obrigatória; veja [`.env.example`](.env.example)). O `docker compose`, o `scripts/auto-import-cron.sh` e o `scripts/sync-podcasts.py` leem o mesmo valor: primeiro do ambiente, depois do `.env` da stack.

```text
${MUSIC_ROOT}/
├── library/      # Biblioteca final organizada (montada :ro no Navidrome)
│   ├── playlists/# Playlists .m3u/.m3u8 importadas automaticamente
│   └── Podcasts/ # Episódios baixados pelo sync de podcasts
├── inbox/        # Jogue albuns novos aqui e rode ./scripts/import-inbox.sh
│   └── bandcamp/ # Destino do perfil opcional "bandcamp"
└── downloads/    # Area de trabalho do Lidarr
```

**Recomendado:** use um disco de dados dedicado e siga a convenção da suite (`docs/storage-layout.md` no workspace): `MUSIC_ROOT=<SUITE_DATA_ROOT>/discoteca`, por exemplo `MUSIC_ROOT=/srv/suite-data/discoteca`. Para migrar uma biblioteca existente, pare a stack, copie com `rsync -aHAX --info=progress2 <antigo>/ <novo>/`, ajuste `MUSIC_ROOT` e recrie os contêineres (`docker compose up -d --force-recreate`). Para o envio pelo Mac, defina `HOMELAB_MUSIC_INBOX=<MUSIC_ROOT>/inbox/` ao usar `scripts/upload-from-mac.sh`.

## Comandos do Dia a Dia

```bash
cd ~/homelab/music

# Subir / atualizar
docker compose up -d --build

# Ver status e logs
docker compose ps
docker compose logs -f navidrome

# Importar albuns novos colocados em ${MUSIC_ROOT}/inbox (tags + capa HD + letras + ReplayGain)
./scripts/import-inbox.sh         # interativo
./scripts/import-inbox.sh --auto  # automatico
```

### Pareamento v2 da suíte no catálogo Go

A descoberta usa `GET /.well-known/suite-service.json` e `GET /healthz`.
Para emitir convites v2, configure no `.env` privado o `DISCOTECA_PAIR_ADMIN_TOKEN`
e informe em `DISCOTECA_PAIR_URLS` as origens HTTPS do catálogo (porta 8475 por
padrão), em ordem de preferência e separadas por vírgulas. Para uma rota LAN
ou IP que exige pinagem, configure `DISCOTECA_PAIR_TLS_FP` com o SHA-256 do
certificado. Para Tailnet ou Headscale com TLS válido, use o nome DNS da
instância. A configuração atua no catálogo e independe da URL do Navidrome.
Com `DISCOTECA_PAIR_URLS` vazio, a API de pareamento fica disponível e a emissão
de segredo fica sem `uri` para o QR.

Emita um convite em `POST /v1/admin/pair/secret` e use o `uri` retornado como
conteúdo do QR. Compare o código em `GET /v1/admin/pair/pending` e aprove em
`POST /v1/admin/pair/approve/<requestId>`. As rotas administrativas aceitam
um token de aparelho `owner`, uma chamada direta de loopback ou o
`DISCOTECA_PAIR_ADMIN_TOKEN` configurado para inicialização (64 caracteres
hexadecimais, gerados localmente). Use o token no cabeçalho `Authorization: Bearer`.

Após a aprovação, o cliente confirma o vínculo em `GET /v1/pair` e acessa a
biblioteca por `/paired/rest/*.view` com o Bearer do aparelho. Para um perfil
`friend`, inclua o escopo `library:read` em `user.scopes` na aprovação quando o
convidado puder ouvir a biblioteca. Os aparelhos v2 ficam em `devices.json`
no volume de dados, com tokens armazenados como hashes. O pareamento v1 e
a administração via `pairing.py` continuam disponíveis para os clientes existentes.

### Troca do Catálogo e Importer para Go

Suspenda novos uploads e downloads antes de recriar os contêineres. Aguarde
até que `GET /api/jobs` do catálogo e `GET /api/status` do Importer estejam sem
tarefas em execução e confirme que os uploads em andamento terminaram. As filas
dessas transferências ficam em memória. Salve o Compose, o `.env`, as referências
das imagens antigas e os volumes de dados, incluindo a inbox e o pareamento.
Depois da troca, confira o catálogo e o Importer pelas rotas que os clientes
usam. Em caso de regressão, restaure o Compose, o `.env` e as imagens anteriores
com os mesmos volumes. Guarde os backups até concluir a validação.

### Enviar albuns do Mac direto para o homelab

```bash
./scripts/upload-from-mac.sh ~/Downloads/Album-FLAC
```

## Primeiro Acesso

1. Abra **`https://homelab.exemplo.org:8470`** (com o Tailscale ativo no Mac ou celular) e crie sua conta de administrador do Navidrome.
2. Abra **`https://homelab.exemplo.org:8471`** (Lidarr), configure autenticacao (Forms) em **Settings -> General**, defina o Root Folder `/music` e o Quality Profile como **Lossless** (FLAC / FLAC 24bit).
3. Conecte os apps usando a URL `https://homelab.exemplo.org:8470` + usuario e senha criados no Navidrome.

## Melhores Apps Prontos (Lossless + Offline + Carro)

Todos sincronizam a mesma biblioteca, favoritos, playlists e historico via **OpenSubsonic**:

- **Mac**: **Feishin** (`brew install --cask feishin`) — interface desktop nativa muito parecida com o Spotify, suporte a FLAC lossless, letras sincronizadas e MPV/Web audio.
- **iPhone + Apple CarPlay**: **Amperfy** (open-source, gratuito, CarPlay, cache offline lossless) ou **Arpeggi** (interface iOS moderna, CarPlay, lossless).
- **Android + Android Auto**: **Symfonium** (melhor cliente Android: FLAC bit-perfect, cache offline inteligente, Android Auto, DSP/EQ, Cast) ou **Tempo** (gratuito e open-source, Android Auto).
- **Qualquer navegador**: propria Web UI do Navidrome em `https://homelab.exemplo.org:8470`.

## Configuracao Recomendada de Qualidade Lossless nos Apps

- **Wi-Fi / Mac / Downloads Offline**: `Original / Raw / Sem transcodificacao` (FLAC bit-perfect, 16-bit/44.1kHz ate 24-bit/192kHz).
- **Dados Moveis (4G/5G na estrada)**: `Original` quando tiver 5G bom, ou `Opus 192 kbps` para economizar franquia sem travar (o Navidrome faz transcodificacao on-the-fly com cache).
- **Normalizacao de volume**: ative `ReplayGain` (Track ou Album) no app — o Beets ja grava as tags ReplayGain em todas as faixas importadas.
