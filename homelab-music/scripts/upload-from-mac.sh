#!/usr/bin/env bash
# =============================================================================
#  Envia uma pasta local de musicas (FLAC/ALAC/WAV/MP3) do Mac para a inbox
#  do homelab via Tailscale e dispara o import automatico no Beets + Navidrome.
#
#  Uso (no Mac):
#    ./upload-from-mac.sh ~/Downloads/Meu-Album-FLAC
#    ./upload-from-mac.sh ~/Downloads/Meu-Album-FLAC --interactive
# =============================================================================
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Uso: $0 <pasta-ou-arquivo-local> [--interactive]"
  exit 1
fi

SRC="$1"
INTERACTIVE="${2:-}"
HOST="${HOMELAB_SSH_HOST:-homelab}"
# Inbox remota: defina HOMELAB_MUSIC_INBOX (ex.: <MUSIC_ROOT>/inbox/) quando a
# biblioteca estiver num disco de dados; o padrão mantém ~/Music/inbox/.
REMOTE_INBOX="${HOMELAB_MUSIC_INBOX:-~/Music/inbox/}"
REMOTE_STACK="${HOMELAB_MUSIC_STACK:-~/homelab/music}"

if [[ ! -e "$SRC" ]]; then
  echo "Erro: caminho nao encontrado: $SRC" >&2
  exit 1
fi

echo "==> Enviando '$SRC' para ${HOST}:${REMOTE_INBOX} ..."
rsync -avh --progress "$SRC" "${HOST}:${REMOTE_INBOX}"

if [[ "$INTERACTIVE" == "--interactive" ]]; then
  echo "==> Abrindo import interativo do Beets no homelab..."
  ssh -t "$HOST" "${REMOTE_STACK}/scripts/import-inbox.sh"
else
  echo "==> Rodando import automatico (Beets + Navidrome) no homelab..."
  ssh "$HOST" "${REMOTE_STACK}/scripts/import-inbox.sh --auto"
fi
