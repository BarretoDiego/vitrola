# Discoteca para macOS

Player nativo para macOS 14 ou posterior, no estilo do Apple Music. Lê a biblioteca de um servidor OpenSubsonic (Navidrome) sob demanda, toca o arquivo original com AVPlayer e mantém a fila durante a navegação. O catálogo (o que falta baixar, discografias pendentes, lançamentos) vive só na versão Web; o Mac é para ouvir.

## Navegação

- **Ouvir agora**: tocados e adicionados recentemente, mais tocados e uma seleção para redescobrir, em capas grandes.
- **Biblioteca**: Artistas, Álbuns (grade de capas; passar o mouse mostra o botão de tocar o álbum inteiro), Músicas (lista contínua, sem paginação) e as **Playlists** do servidor.
- **Podcasts e downloads**: os episódios do homelab ficam só em Podcasts; as faixas baixadas e as letras ficam em Downloads, disponíveis offline em `~/Library/Application Support/Discoteca/Offline`.
- **Busca global** na barra lateral (⌘F): resultados agrupados em artistas, álbuns e faixas.
- **Tocar**: clique duplo (ou Enter) numa faixa toca e enfileira o resto da lista; o número da faixa vira um botão de tocar ao passar o mouse. O menu de contexto de faixas e álbuns tem *Tocar a seguir*, *Adicionar à fila*, *Baixar para o Mac* e *Informações* (gravadora, ISRC, tamanho e formato só aparecem aí).
- **Barra do player**: capa, título e artista que levam ao álbum e ao artista, anterior/tocar/próxima, onda de progresso, volume, letras e o painel **A seguir** (fila).
- **Atalhos**: espaço toca/pausa, ⌘→ e ⌘← próxima/anterior, ⌘F busca, ⌘R atualiza, ⌘1–7 vão para cada seção.

Álbuns, artistas, playlists e a página inicial aparecem na hora a partir de um cache em disco (`~/Library/Caches/Discoteca`) e são atualizados em segundo plano; capas são decodificadas fora da thread principal e guardadas em memória e em disco. Cada tocada é registrada no servidor (`scrobble`).

Os podcasts indexados pelo Navidrome na mesma pasta da biblioteca são ignorados em toda a parte de música (listas, grades, busca, playlists e contagens) por `MusicFilter`, em `DiscotecaCore`: pasta `Podcasts`, gênero *Podcast*, `mediaType` de podcast ou álbum/artista já identificado como podcast.

## Ajustes (⌘,)

Tudo fica numa janela só: **Conexão** (pareamento e, em **Avançado**, conta Navidrome manual), **Servidor da Discoteca** (endereço usado pelos podcasts), **Aparência** e **Servidor local**.

## Abrir

~~~sh
cd mac-companion
./script/build_and_run.sh                       # build de depuração
CONFIGURATION=release ./script/build_and_run.sh # build otimizada
~~~

O comando gera `dist/DiscotecaMac.app` com assinatura ad hoc para uso local. O bundle ainda precisa de uma identidade Developer ID e notarização para distribuição fora da máquina de desenvolvimento. Como a assinatura ad hoc muda a cada build, o macOS pede de novo acesso ao item do Keychain com a conexão salva: escolha **Always Allow**.

Abra **Ajustes › Conexão**, cole o convite gerado pelo servidor e confira o código de seis dígitos. A conexão fica disponível após a aprovação. Se você usa uma conta Navidrome, abra **Avançado** e informe a URL HTTPS, o usuário e a senha. O cliente usa as rotas do Tailscale quando conectado e guarda a credencial no Keychain. Use o menu de contexto do indicador **Disponível offline** para liberar espaço.

## Servir uma biblioteca deste Mac

1. Instale o Navidrome para macOS e disponibilize o FFmpeg e o Python 3.10 ou posterior. [Releases oficiais do Navidrome](https://github.com/navidrome/navidrome/releases)
2. Abra **Ajustes › Servidor local** e escolha a pasta de músicas. Se o executável do Navidrome estiver em outra pasta, indique a localização em **Avançado**.
3. Clique em **Iniciar servidor**. O Navidrome roda no processo filho do companion, em `127.0.0.1:4534`. Seu banco de dados fica em `~/Library/Application Support/Discoteca/Servidor` e cada pasta tem sua própria base.
4. Abra **Configurar contas** para criar o administrador local. Use **Conectar Discoteca** para preencher o endereço local no cliente do Mac.
5. Ative o pareamento e publique a rota privada com o comando de **Avançado**. O Mac tenta localizar o endereço automaticamente. Em seguida, gere um convite e compare o código antes de aprovar o aparelho. [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)

~~~sh
tailscale serve --bg --https=4535 4535
~~~

O Navidrome continua executando enquanto o companion estiver aberto. **Encerrar servidor** interrompe a reprodução remota. Remova a rota de Serve com o mesmo comando seguido de `off` quando quiser desativar a publicação.

## Homelab e acesso para amigos

O Mac e o cliente Expo usam o mesmo protocolo do Navidrome existente no Homelab. Use o endereço HTTPS do serviço de música na porta 8470 na instalação documentada no projeto. Para rodar o serviço nativo em Linux, use a unidade systemd oficial. Configure `Address = "127.0.0.1"`, a pasta de músicas com acesso de leitura para a conta do serviço e um diretório de dados gravável. Publique apenas a porta do Navidrome via Tailscale Serve. [Instalação do Navidrome no Linux](https://www.navidrome.org/docs/installation/linux/)

Para distribuir acesso a amigos, use o compartilhamento de máquina ou as permissões de porta da sua tailnet e crie uma conta Navidrome sem administração para cada pessoa. Limite a biblioteca visível nas permissões do Navidrome. Revogue o compartilhamento Tailscale e a conta de música quando o acesso terminar. [Compartilhamento de máquinas](https://tailscale.com/docs/features/sharing) · [Bibliotecas no Navidrome](https://www.navidrome.org/docs/usage/features/multi-library/)

## Validação local

~~~sh
swift test
./script/build_and_run.sh --verify
~~~

O teste integrado opcional sobe um Navidrome temporário em loopback, com pasta e usuário descartáveis. Requer FFmpeg e um binário Navidrome local. Valida busca, letras, o stream e download do FLAC original e reprodução offline após encerrar o servidor.

~~~sh
DISCOTECA_MAC_NAVIDROME_TEST_BINARY=/caminho/para/navidrome swift test
~~~
