# Discoteca em uso

Capturas do cliente web executando o código do commit `67cc22ef41567af658db96f1d5c01ed27fe0bc6b`, com tela de 1440 × 960 no preview do T3 Code. Os PNGs são as exportações originais. A biblioteca e o programa são fictícios. O FLAC e o MP3 vêm de osciladores sintetizados localmente. As capas usam as artes decorativas do próprio projeto e o arquivo LRC contém marcações de demonstração.

### Catálogo

![Tela inicial com três artistas e o álbum Horizonte de Sal em destaque](web-catalogo.png)

A página inicial organiza o acervo de demonstração por álbum e artista.

### Biblioteca de faixas

![Tabela do Homelab com nove faixas, artistas, álbuns, duração e tamanho](web-biblioteca-faixas.png)

A aba Músicas lista as nove faixas recebidas do servidor OpenSubsonic de demonstração.

### Detalhes FLAC

![Janela de Primeira Luz com formato FLAC, 16 bits, 44.100 Hz e dois canais](web-detalhes-flac.png)

A Discoteca exibe os metadados da faixa e as ações de reprodução, cópia offline e playlist.

### Player e letra sincronizada

![Player maximizado reproduz Primeira Luz e destaca a linha atual no painel de letra](web-player-letra-sincronizada.png)

O player toca o FLAC de demonstração e destaca a linha do arquivo LRC conforme a posição do áudio.

### Podcasts

![Programa Estúdio de Som com dois episódios, um em reprodução no player inferior](web-podcasts-episodios.png)

O episódio já disponível toca pelo servidor local e pode ser salvo no navegador.

### Playlists

![Editor aberto na playlist Rota Noturna com nome e descrição preenchidos](web-editar-playlist.png)

A tela permite editar o nome e a descrição de uma playlist de demonstração.

### Reprodução offline

![Dois arquivos locais na aba Offline e Primeira Luz tocando no player inferior](web-reproducao-offline.png)

A faixa toca da cópia do navegador após o encerramento do servidor de demonstração.

### Aparência e forma de onda

![Ajustes com o tema escuro, arte Aurora Polar e forma de onda Animada selecionada](web-ajustes-aparencia.png)

A tela aplica a arte de fundo e permite escolher a aparência e o modo de forma de onda.

## Como reproduzir

1. Na raiz da Discoteca, execute `python3 docs/screenshots/demo.py` com Python 3.10+, FFmpeg e ImageMagick no PATH. Abra a URL impressa em uma janela privativa. O script inicia a interface e o servidor OpenSubsonic de teste em portas livres de loopback. Os dados ficam numa pasta temporária e são removidos ao encerrar com Ctrl+C.
2. Em **Início**, veja o álbum em destaque. Entre em **Músicas → No Homelab** e abra **Primeira Luz** para ver os metadados, ouvir e salvar offline.
3. Em **Playlists**, abra **Rota Noturna** e use **Editar**. Em **Podcasts**, abra **Estúdio de Som**, toque **Como nasce um som** e salve uma cópia.
4. Para a letra, exporte **Primeira Luz** pela aba **Offline**. Abra o player, maximize e use **Abrir arquivo** para selecionar o FLAC exportado. Use **Carregar .lrc** com [primeira-luz.lrc](primeira-luz.lrc) e reproduza a faixa. As linhas são marcações de arranjo para o áudio instrumental.
5. Em **Ajustes**, selecione **Escuro**, **Aurora Polar** e a forma de onda **Animada**. Por fim, abra **Offline**, encerre o servidor de teste e reproduza **Primeira Luz** pela cópia local.

O [manifesto](manifest.json) é a fonte da galeria da Discoteca no Portal da Suite. A pasta fica em `apps/discoteca/docs/screenshots/` a partir da raiz da Suite.

## Telas pendentes

- **Web:** rádio ao vivo, instalação do PWA pelo navegador, fila finalizada de download de podcast no homelab e sincronização administrativa com Lidarr. O episódio fotografado usa um arquivo sintético previamente preparado.
- **Android, iOS e macOS:** biblioteca, player, downloads e ajustes em ambiente de demonstração nativo.
- **Pareamento e servidor:** convite, confirmação e gerenciamento de aparelhos em ambiente isolado com HTTPS. O fixture usa HTTP em loopback.
- **Linux:** sessão de terminal de pareamento e download. As imagens desta entrega são do cliente Web.
