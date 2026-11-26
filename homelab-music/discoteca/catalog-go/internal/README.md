# Código compartilhado do SelfStream Hub

Snapshot AGPL-3.0-or-later de `packages/kit-go` do workspace SelfStream Hub,
revisão `29c39ba350e32d951086d3d17fe468f08568fc57`. Copyright (c) 2026 Diego Barreto.
A cópia permite compilar o catálogo num checkout independente enquanto o
módulo compartilhado não estiver publicado.

- `discovery/manifest.go` vem de `discovery/manifest.go`.
- `pairingv2/` contém as partes de `pairing/` para o armazenamento JSON.
- `suitehttp/handler.go` vem de `server/handler.go`, com imports locais e segredo de polling somente no cabeçalho.
