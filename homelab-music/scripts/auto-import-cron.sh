#!/usr/bin/env bash
# =============================================================================
#  Auto-importa musicas novas em ~/Music/inbox:
#  - Extrai arquivos .zip de forma segura (Bandcamp, Qobuz Store, HDtracks etc.)
#  - Roda Beets (MusicBrainz + capa HD + letras + ReplayGain)
#  - Dispara rescan no Navidrome e grava log legivel para o Importer Web UI
# =============================================================================
set -euo pipefail

INBOX="$HOME/Music/inbox"
LOG_FILE="$INBOX/.import-status.log"
LOCK="/tmp/homelab-music-import.lock"

exec 9>"$LOCK"
flock -n 9 || exit 0

rm -f "$INBOX/.trigger-import"

# Extrai quaisquer .zip soltos na raiz da inbox
python3 - "$INBOX" <<'PY'
import os, pathlib, sys, zipfile

inbox = pathlib.Path(sys.argv[1]).resolve()
for zp in list(inbox.glob("*.zip")):
    if zp.name.startswith("."):
        continue
    dest = (inbox / zp.stem).resolve()
    dest.mkdir(parents=True, exist_ok=True)
    try:
        with zipfile.ZipFile(zp, "r") as zf:
            for member in zf.infolist():
                if member.is_dir():
                    continue
                target = (dest / member.filename).resolve()
                if not str(target).startswith(str(dest) + os.sep):
                    raise ValueError(f"Unsafe zip member: {member.filename}")
                target.parent.mkdir(parents=True, exist_ok=True)
                with zf.open(member, "r") as src, open(target, "wb") as out:
                    out.write(src.read())
        zp.unlink(missing_ok=True)
    except Exception as exc:
        print(f"Erro ao extrair {zp.name}: {exc}", file=sys.stderr)
PY

# So roda Beets se houver arquivos de audio reais na inbox (ignora dotfiles e .part)
HAS_FILES=$(find "$INBOX" -mindepth 1 -type f ! -name ".*" ! -name "*.part" ! -name "*.tmp" -print -quit 2>/dev/null || true)
if [[ -z "$HAS_FILES" ]]; then
  exit 0
fi

{
  echo "=== Importacao iniciada em $(date '+%Y-%m-%d %H:%M:%S') ==="
  docker exec beets beet import -q /inbox 2>&1 || true
  docker exec navidrome /app/navidrome scan 2>&1 || true
  # Limpa diretorios vazios na inbox
  find "$INBOX" -mindepth 1 -type d -empty -delete 2>/dev/null || true
  echo "=== Concluido em $(date '+%H:%M:%S') ==="
} | tail -n 80 > "$LOG_FILE"
