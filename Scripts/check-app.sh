#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="${OUTPUT_DIR:-dist}"
test -f "$out/Cat.zip"
shasum -a 256 -c "$out/SHA256.txt"
mkdir -p .build/ui
tmp="$(mktemp -d "$PWD/.build/verify.XXXXXX")"
ditto -x -k "$out/Cat.zip" "$tmp"
app="$tmp/Cat.app"
codesign --verify --deep --strict --verbose=2 "$app"
(cd "$app/Contents/Resources/CatCursor" && shasum -a 256 -c "$OLDPWD/Vendor/Original/SHA256.txt")
"$app/Contents/MacOS/Cat" --self-check --views .build/ui | tee .build/desktop-test.txt
