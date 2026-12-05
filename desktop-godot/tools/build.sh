#!/usr/bin/env bash
# Fetch assets, import, export Windows build -> build/HQ.exe + build/HQ.pck, zipped to build/HQ-Windows.zip
set -euo pipefail
cd "$(dirname "$0")/.."
GODOT="${GODOT:-/home/user/godot-tools/Godot_v4.3-stable_linux.x86_64}"
bash tools/fetch_assets.sh
"$GODOT" --headless --path . --import 2>&1 | tail -n 3 || true
bash tools/fetch_assets.sh >/dev/null    # re-run: applies post-import .import fixes
"$GODOT" --headless --path . --import 2>&1 | tail -n 3 || true
mkdir -p build
rm -f build/HQ.exe build/HQ.pck build/HQ-Windows.zip
"$GODOT" --headless --path . --export-release "Windows Desktop" build/HQ.exe 2>&1 | grep -E "ERROR|error|savepack|Export" | tail -n 20 || true
for f in build/HQ.exe build/HQ.pck; do
  [ -s "$f" ] || { echo "missing $f" >&2; exit 1; }
done
# HQ.exe and HQ.pck must stay side by side (embed_pck=false)
( cd build && python3 - <<'EOF'
import zipfile
with zipfile.ZipFile("HQ-Windows.zip", "w", zipfile.ZIP_DEFLATED, allowZip64=True) as z:
    z.write("HQ.exe", "HQ/HQ.exe")
    z.write("HQ.pck", "HQ/HQ.pck", compress_type=zipfile.ZIP_STORED)
EOF
)
ls -la build/
echo "HQ.exe: $(du -h build/HQ.exe | cut -f1)  HQ.pck: $(du -h build/HQ.pck | cut -f1)  zip: $(du -h build/HQ-Windows.zip | cut -f1)"
