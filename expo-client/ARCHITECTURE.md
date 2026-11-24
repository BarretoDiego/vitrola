# Discoteca móvel

A Discoteca usa Expo SDK 58, React Native e OpenSubsonic. Cada instalação aceita um servidor HTTPS e uma conta escolhidos pelo usuário. O app usa a rota de rede do aparelho, inclusive a conexão Tailscale quando ela estiver ativa.

## Evidência visual

A [galeria e o ambiente de demonstração](../docs/screenshots/README.md) mostram o cliente Web. As capturas dos fluxos nativos em Android e iOS estão pendentes.

## Build de desenvolvimento

```sh
npm ci
npm run typecheck
npm run android
npm run ios
```

O build local para iOS usa Xcode e CocoaPods. O de Android usa JDK e Android SDK. O Expo gera os projetos nativos a partir de `app.json`. Use o build de desenvolvimento para conferir áudio em segundo plano e controles do sistema. A orientação segue o aparelho. Em telas largas, o player pode mostrar a letra ao lado.

## Conectar uma biblioteca

Em **Ajustes**, informe o endereço HTTPS do Navidrome e uma conta própria da biblioteca. No Homelab os serviços verificados ficam nestes endereços.

| Campo | Endereço |
| --- | --- |
| Servidor OpenSubsonic | `https://homelab.sua-tailnet.ts.net:8470` |
| Discoteca Web, opcional | `https://homelab.sua-tailnet.ts.net:8475` |

O módulo `expo-secure-store` guarda as credenciais no Keychain ou no armazenamento protegido do Android. As requisições usam token e salt OpenSubsonic. O endereço opcional da Discoteca lê a curadoria e suas playlists, sem receber as credenciais do Navidrome. Faixas da curadoria que coincidirem com arquivos da conta tornam-se reproduzíveis; as outras aparecem como metadados.

O player tenta tocar o arquivo original via `stream.view?format=raw`. Se a origem falhar, pode usar a transcodificação configurada no servidor. Os downloads usam `download.view` e ficam na área privada do app, junto com capa e letra quando disponíveis. Abra **Downloads** para tocar ou remover arquivos sem rede. Um download interrompido pode ser reiniciado. O destaque de letra usa os horários do OpenSubsonic ou do LRC.

## Servidores e compartilhamento

O app interopera com o Navidrome do Homelab e com instâncias próprias de qualquer usuário. O [companion macOS](../mac-companion/) usa o mesmo protocolo e pode operar um Navidrome local com a pasta escolhida. O [companion Linux](../homelab-music/COMPANION.md) também usa o protocolo para consultar e baixar a biblioteca.

Em **Ajustes → Compartilhar endereço**, o app gera um link com nome e endereço HTTPS do servidor. Abrir o link preenche esses campos. Cada pessoa informa a própria conta.

Para amigos, use uma conta individual do Navidrome e conceda ao destinatário somente a porta do serviço de música. Mantenha o importador, os arquivos do Homelab e a Discoteca Web administrativa fora da regra. Contas, convites e regras são administrados na Tailscale e no Navidrome.

- [Compartilhamento de dispositivos na Tailscale](https://tailscale.com/docs/features/sharing)
- [Regras de acesso por porta na Tailscale](https://tailscale.com/docs/reference/syntax/grants)
- [Protocolo OpenSubsonic](https://opensubsonic.netlify.app/docs/)
