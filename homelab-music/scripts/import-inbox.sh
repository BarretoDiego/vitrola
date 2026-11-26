#!/usr/bin/env bash
# =============================================================================
#  Importa todos os albuns/faixas colocados em ${MUSIC_ROOT}/inbox usando Beets:
#  - Identifica metadados via MusicBrainz
#  - Baixa e embute capa em alta resolucao
#  - Busca letras (sincronizadas quando disponivel)
#  - Calcula tags ReplayGain (volume consistente, sem alterar o audio lossless)
#  - Move para ${MUSIC_ROOT}/library no padrao Artista/Album (Ano)/01 - Faixa.flac
#
#  Uso:
#    ./scripts/import-inbox.sh          # interativo (permite confirmar matches)
#    ./scripts/import-inbox.sh --auto   # automatico (quiet mode)
# =============================================================================
set -euo pipefail

MODE="interactive"
if [[ "${1:-}" == "--auto" ]]; then
  MODE="auto"
fi

echo "==> Importando musicas de /inbox via Beets (modo: ${MODE})..."
if [[ "$MODE" == "auto" ]]; then
  docker exec beets beet import -q /inbox
else
  docker exec -it beets beet import /inbox
fi

echo "==> Disparo de rescan rapido no Navidrome..."
docker exec navidrome /app/navidrome scan 2>/dev/null || echo "Navidrome fara o scan automatico em ate 5 min."
echo "==> Concluido!"
