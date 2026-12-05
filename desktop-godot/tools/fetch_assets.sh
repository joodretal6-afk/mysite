#!/usr/bin/env bash
# Fetch all assets for the desktop HQ (idempotent).
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
# 1) owner's assets
mkdir -p assets/owner
if [ -d ../public/hq-assets ]; then
  cp -ru ../public/hq-assets/. assets/owner/
  echo "owner assets: $(ls assets/owner | wc -l) files"
fi
# 2) fonts (IBM Plex Sans Arabic, OFL)
mkdir -p fonts
for w in Regular Medium Bold SemiBold Light; do
  f="fonts/IBMPlexSansArabic-$w.ttf"
  [ -s "$f" ] || curl -fsSL -o "$f" "https://raw.githubusercontent.com/google/fonts/main/ofl/ibmplexsansarabic/IBMPlexSansArabic-$w.ttf" \
    || curl -fsSL -o "$f" "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/ibmplexsansarabic/IBMPlexSansArabic-$w.ttf" || echo "font $w failed" >&2
done
[ -s fonts/OFL.txt ] || curl -fsSL -o fonts/OFL.txt https://raw.githubusercontent.com/google/fonts/main/ofl/ibmplexsansarabic/OFL.txt || true
# 3) Poly Haven CC0 assets
python3 -I "$ROOT/tools/ph_fetch.py"
# 4) GLBs whose embedded texture names exceed filesystem limits: keep images embedded (uncompressed)
for imp in assets/owner/*.glb.import; do
  [ -f "$imp" ] || continue
  base="$(basename "$imp" .glb.import)"
  if [ ${#base} -ge 30 ] && grep -q "gltf/embedded_image_handling=1" "$imp"; then
    sed -i 's#gltf/embedded_image_handling=1#gltf/embedded_image_handling=3#' "$imp"
    rm -f assets/owner/"$base"_*.png assets/owner/"$base"_*.png.import
    echo "embedded images kept for $base.glb"
  fi
done
