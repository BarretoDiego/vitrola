# Discoteca para macOS

Companion nativo para macOS 14 ou posterior. A biblioteca pesquisa e toca faixas de servidores OpenSubsonic. O player usa AVPlayer, toca o arquivo original, mantém a fila durante a navegação e acompanha a linha atual quando o servidor disponibiliza letra sincronizada. Os downloads e suas letras ficam disponíveis offline no Mac.

## Evidência visual

A [galeria e o ambiente de demonstração](../docs/screenshots/README.md) mostram o cliente Web. A captura equivalente do player e da biblioteca no macOS está pendente.

## Abrir

~~~sh
cd mac-companion
./script/build_and_run.sh
~~~

O comando gera `dist/DiscotecaMac.app` com assinatura ad hoc para uso local. O bundle ainda precisa de uma identidade Developer ID e notarização para distribuição fora da máquina de desenvolvimento.

Abra **Conectar biblioteca**, cole o convite gerado pelo servidor e confira o código de seis dígitos. A conexão fica disponível após a aprovação. Se você usa uma conta Navidrome, abra **Avançado** e informe a URL HTTPS, o usuário e a senha. O cliente usa as rotas do Tailscale quando conectado e guarda a credencial no Keychain. Os downloads ficam em `~/Library/Application Support/Discoteca/Offline`. Use o menu de contexto do indicador **Disponível offline** para liberar espaço.

## Servir uma biblioteca deste Mac

1. Instale o Navidrome para macOS e disponibilize o FFmpeg e o Python 3.10 ou posterior. [Releases oficiais do Navidrome](https://github.com/navidrome/navidrome/releases)
2. Abra **Servidor local** e escolha a pasta de músicas. Se o executável do Navidrome estiver em outra pasta, indique a localização em **Avançado**.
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
