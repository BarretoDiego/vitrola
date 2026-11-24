# Discoteca no Homelab

O Navidrome da stack fornece a biblioteca, o streaming e os arquivos originais para o app Expo, o companion macOS e outros clientes OpenSubsonic. O companion de terminal consulta essas mesmas faixas e inspeciona a publicação HTTPS do servidor. Funciona com Python 3.10 ou superior e usa a validação de certificados do sistema. [OpenSubsonic](https://opensubsonic.github.io/docs/opensubsonic-api/)

## Evidência visual

A [galeria e o ambiente de demonstração](../docs/screenshots/README.md) mostram o cliente Web. A captura de uma sessão equivalente no terminal Linux está pendente.

## Verificar o servidor

No host Linux, com acesso ao Docker e ao cliente Tailscale, rode o diagnóstico dentro da pasta da stack.

```sh
python3 scripts/discoteca-companion.py server-status
```

O diagnóstico confirma a publicação do contêiner em `127.0.0.1` e a rota HTTPS do Navidrome na porta `8470`. Verifica se essa rota tem apenas o proxy da biblioteca e se o Funnel está desativado nela. Para outro checkout ou porta, use `--project-directory` e `--https-port`. [Referência do Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve)

## Parear um aparelho

Conecte o servidor e o aparelho ao Tailscale. No host Linux, rode:

```sh
python3 scripts/discoteca-companion.py server-pair
```

Leia o QR pelo app de câmera ou copie o convite e cole em **Conectar biblioteca** no Mac ou em **Ajustes** no celular. No cliente Linux, rode `python3 scripts/discoteca-companion.py pair-connect` e cole o convite. Compare o código de seis dígitos e aprove o pedido no servidor. O convite vale dez minutos e permite um pareamento.

O terminal exibe o QR quando encontra `qrencode`. Use `server-devices` para consultar os aparelhos e `server-revoke ID` para revogar um deles. O pareamento permite ler, ouvir e baixar a biblioteca. A conexão manual em **Avançado** dá acesso aos recursos pessoais da sua conta Navidrome, como edição de playlists.

No cliente Linux, `ping`, `list`, `search` e `download` usam a conexão pareada automaticamente. O arquivo de conexão fica em `${XDG_CONFIG_HOME:-~/.config}/discoteca/connection.json` com acesso restrito ao usuário. Para selecionar a biblioteca compartilhada, configure uma conta Navidrome dedicada em `DISCOTECA_PAIR_USER` e `DISCOTECA_PAIR_PASSWORD` no ambiente do serviço Discoteca. Por padrão, o serviço consulta a biblioteca com a conta Navidrome já configurada no servidor.

## Conexão manual em Avançado

Em um dispositivo conectado à tailnet, use o endereço HTTPS do Navidrome e a sua conta da biblioteca. Cada comando solicita a senha em um terminal protegido. Os resultados saem em JSON.

```sh
SERVER='https://homelab.sua-tailnet.ts.net:8470'
MUSIC_USER='seu-usuario'
python3 scripts/discoteca-companion.py ping --server "$SERVER" --user "$MUSIC_USER"
python3 scripts/discoteca-companion.py list --server "$SERVER" --user "$MUSIC_USER" --limit 50 --offset 0
python3 scripts/discoteca-companion.py search --server "$SERVER" --user "$MUSIC_USER" "Linkin Park"
```

Use o `id` e a extensão `suffix` da faixa para baixar o arquivo original. O diretório de destino deve existir. Em caso de falha o download descarta o arquivo parcial. Um arquivo já existente é preservado.

```sh
mkdir -p "$HOME/Music/Discoteca"
python3 scripts/discoteca-companion.py download --server "$SERVER" --user "$MUSIC_USER" \
  'ID_DA_FAIXA' "$HOME/Music/Discoteca/faixa.flac"
```

A listagem mostra os arquivos da biblioteca Navidrome que a conta pode acessar. As discografias da curadoria web descrevem os lançamentos. Para o streaming ou download, importe primeiro os arquivos para a biblioteca. [Busca por faixa](https://opensubsonic.github.io/docs/endpoints/search3/) · [Download original](https://opensubsonic.github.io/docs/endpoints/download/)

## Compartilhar só a biblioteca

1. No Navidrome, crie uma conta individual comum para cada convidado e atribua as bibliotecas correspondentes em **Configurações → Usuários**. [Bibliotecas por conta](https://www.navidrome.org/docs/usage/features/multi-library/)
2. No Tailscale, compartilhe o nó com a conta do convidado e confira os grants e ACLs existentes. Limite o acesso efetivo ao nó à porta de pareamento `tcp:8475` ou à porta `tcp:8470` para quem usa uma conta Navidrome própria. Permissões mais amplas já configuradas também se aplicam. [Compartilhamento de dispositivos](https://tailscale.com/docs/features/sharing) · [Grants](https://tailscale.com/docs/reference/syntax/grants)
3. O convidado aceita o compartilhamento, ativa o Tailscale no dispositivo e usa o convite de pareamento ou a conta individual em **Avançado**. Confira o acesso à biblioteca e a ausência de acesso às portas de administração com a identidade do convidado.

Use o mesmo fluxo com um endereço HTTPS e uma conta da própria rede para hospedar outra biblioteca.
