#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="${OUTPUT_DIR:-dist}"
test -f "$out/MuciCat.zip"
shasum -a 256 -c "$out/SHA256.txt"
mkdir -p .build/ui
tmp="$(mktemp -d "$PWD/.build/verify.XXXXXX")"
ditto -x -k "$out/MuciCat.zip" "$tmp"
app="$tmp/MuciCat.app"
codesign --verify --deep --strict --verbose=2 "$app"
(cd "$app/Contents/Resources/CatCursor" && shasum -a 256 -c "$OLDPWD/Vendor/Original/SHA256.txt")
"$app/Contents/MacOS/MuciCat" --self-check --views .build/ui | tee .build/desktop-test.txt
