#!/usr/bin/env bash
# Gera miniaturas JPEG (192/384/640 px) das capas da Discoteca.
# O container so tem a stdlib do Python, entao o redimensionamento roda aqui no host.
# Idempotente: so refaz o que esta faltando ou desatualizado. Rodar de tempos em tempos (timer/cron).
set -euo pipefail
DATA="${DISCOTECA_DATA:-$HOME/homelab/music/data/discoteca}"
OUT="$DATA/thumbs"
WIDTHS=(192 384 640)

make_one() {  # origem largura destino
  local src="$1" width="$2" dest="$3"
  mkdir -p "$(dirname "$dest")"
  if [[ -f "$dest" && "$dest" -nt "$src" ]]; then return 0; fi
  nice -n 19 convert "$src" -auto-orient -resize "${width}x${width}>" -strip -interlace JPEG \
    -sampling-factor 4:2:0 -quality 76 "$dest.tmp.jpg" && mv -f "$dest.tmp.jpg" "$dest"
}
export -f make_one

emit() {  # kind dir
  local kind="$1" dir="$2"
  [[ -d "$dir" ]] || return 0
  for src in "$dir"/*.jpg; do
    [[ -e "$src" ]] || continue
    for w in "${WIDTHS[@]}"; do
      printf '%s\0%s\0%s\0' "$src" "$w" "$OUT/$w/$kind/$(basename "$src")"
    done
  done
}

{ emit covers "$DATA/covers"; emit album "$DATA/album_covers"; } | xargs -0 -n 3 -P 3 bash -c 'make_one "$@"' _
find "$OUT" -name '*.tmp.jpg' -delete 2>/dev/null || true
