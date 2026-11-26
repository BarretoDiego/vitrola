#!/usr/bin/env bash
# =============================================================================
#  Auto-importa musicas novas em ${MUSIC_ROOT}/inbox:
#  - Extrai arquivos .zip de forma segura (Bandcamp, Qobuz Store, HDtracks etc.)
#  - Roda Beets (MusicBrainz + capa HD + letras + ReplayGain)
#  - Dispara rescan no Navidrome e grava log legivel para o Importer Web UI
# =============================================================================
set -euo pipefail

STACK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# MUSIC_ROOT vem do ambiente ou do .env da stack (mesma fonte do docker compose).
if [[ -z "${MUSIC_ROOT:-}" && -f "$STACK_DIR/.env" ]]; then
  MUSIC_ROOT="$(sed -n 's/^[[:space:]]*MUSIC_ROOT[[:space:]]*=[[:space:]]*//p' "$STACK_DIR/.env" | tail -n 1 | tr -d "\"'")"
fi
MUSIC_ROOT="${MUSIC_ROOT:-$HOME/Music}"
INBOX="$MUSIC_ROOT/inbox"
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

# So roda Beets se houver arquivos de audio reais na inbox (ignora dotfiles, .part, .pulados e _w*)
HAS_FILES=$(find "$INBOX" -mindepth 1 -type f ! -name ".*" ! -name "*.part" ! -name "*.tmp" \
  ! -path "$INBOX/.*" ! -path "$INBOX/_w*" ! -path "*/.*/*" \
  \( -iname "*.flac" -o -iname "*.mp3" -o -iname "*.m4a" -o -iname "*.alac" -o -iname "*.wav" -o -iname "*.ogg" -o -iname "*.opus" -o -iname "*.aac" -o -iname "*.ape" -o -iname "*.wma" -o -iname "*.aif" -o -iname "*.aiff" \) \
  -print -quit 2>/dev/null || true)
if [[ -z "$HAS_FILES" ]]; then
  exit 0
fi

{
  echo "=== Importacao iniciada em $(date '+%Y-%m-%d %H:%M:%S') ==="
  mapfile -t TARGETS < <(find "$INBOX" -mindepth 1 -maxdepth 1 ! -name ".*" ! -name "_w*" -printf '/inbox/%f\n')
  if [[ ${#TARGETS[@]} -gt 0 ]]; then
    docker exec beets beet import -q "${TARGETS[@]}" 2>&1 || true
    # Garante permissao de leitura para o Navidrome (uid 1000) em arquivos/capas criados pelo Beets
    docker exec beets sh -c 'find /music -user root -exec chown 1000:1000 {} + && find /music -type f ! -perm -o=r -exec chmod 644 {} + && find /music -type d ! -perm -o=rx -exec chmod 755 {} +' 2>&1 || true
  fi
  docker exec navidrome /app/navidrome scan 2>&1 || true
  curl -sf -X POST http://127.0.0.1:8475/api/scan >/dev/null 2>&1 || true
  # Limpa diretorios vazios na inbox
  find "$INBOX" -mindepth 1 -depth -type d -empty ! -path "$INBOX/.*" ! -path "$INBOX/_w*" -delete 2>/dev/null || true
  echo "=== Concluido em $(date '+%H:%M:%S') ==="
} | tail -n 80 > "$LOG_FILE"
