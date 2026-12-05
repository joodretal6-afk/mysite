#!/usr/bin/env bash
# Fetch assets, import, export Windows build -> build/HQ.exe
set -euo pipefail
cd "$(dirname "$0")/.."
GODOT="${GODOT:-/home/user/godot-tools/Godot_v4.3-stable_linux.x86_64}"
bash tools/fetch_assets.sh
"$GODOT" --headless --path . --import 2>&1 | tail -n 3 || true
bash tools/fetch_assets.sh >/dev/null    # re-run: applies post-import .import fixes
"$GODOT" --headless --path . --import 2>&1 | tail -n 3 || true
mkdir -p build
"$GODOT" --headless --path . --export-release "Windows Desktop" build/HQ.exe 2>&1 | grep -E "ERROR|error|savepack|Export" | tail -n 20 || true
ls -la build/
echo "HQ.exe size: $(du -h build/HQ.exe | cut -f1)"
