#!/bin/bash
set -euo pipefail
source "$(dirname "$0")/tools.sh"
out="${OUTPUT_DIR:-$PWD/dist}"
mkdir -p "$out"
stage="$(mktemp -d "$PWD/.build/package.XXXXXX")"
app="$stage/MuciCat.app"
(cd Vendor/Original && shasum -a 256 -c SHA256.txt)
contents="$app/Contents"
bin="$contents/MacOS/MuciCat"
mkdir -p "$contents/MacOS" "$contents/Resources/CatCursor"
archs="arm64 x86_64"
if [[ "${1:-}" == "--native" ]]; then archs="$(uname -m)"; fi
slices=()
for arch in $archs; do
    echo "构建 $arch · macOS 14+"
    slice=".build/MuciCat-$arch"
    "$SWIFTC" "${flags[@]}" -target "$arch-apple-macosx14.0" -O -whole-module-optimization -module-name MuciCat Sources/*.swift -o "$slice"
    slices+=("$slice")
done
lipo -create "${slices[@]}" -output .build/MuciCat-universal
# Replace the executable atomically to keep a running instance intact.
cp .build/MuciCat-universal "$bin.next"
mv -f "$bin.next" "$bin"
cp Resources/Info.plist "$contents/"

cp Resources/{bridge,desktopUI,play,sheet,measure}.js Resources/MuciCat.icns "$contents/Resources/"
cmp Vendor/CatCursor/LICENSE Resources/CatCursor-LICENSE.txt
cp Resources/CatCursor-LICENSE.txt "$contents/Resources/"
cp -R Vendor/Original/{lib,animals,coats.js} "$contents/Resources/CatCursor/"
cp Resources/{index.html,desktop.js,mixer.js} Vendor/CatCursor/Resources/yarn.js "$contents/Resources/CatCursor/"
plutil -lint "$contents/Info.plist"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict --verbose=2 "$app"
if [[ "${SKIP_OVERVIEW:-0}" != 1 ]]; then "$bin" --overview "$out/MuciCat.png"; fi
ditto -c -k --sequesterRsrc --keepParent "$app" "$out/MuciCat.zip"
verify="$(mktemp -d "$PWD/.build/verify.XXXXXX")"
ditto -x -k "$out/MuciCat.zip" "$verify"
codesign --verify --deep --strict --verbose=2 "$verify/MuciCat.app"
diff -r "$contents/Resources" "$verify/MuciCat.app/Contents/Resources"
manifest="$PWD/Vendor/Original/SHA256.txt"
(cd "$verify/MuciCat.app/Contents/Resources/CatCursor" && shasum -a 256 -c "$manifest")
file "$bin"
echo "$verify/MuciCat.app" > .build/unpacked-path
if [[ -d "$out/MuciCat.app" ]]; then mv "$out/MuciCat.app" "$stage/previous.app"; fi
mv "$app" "$out/MuciCat.app"
if [[ "$out" == "$PWD/dist" ]]; then
    shasum -a 256 dist/MuciCat.zip > dist/SHA256.txt
else
    shasum -a 256 "$out/MuciCat.zip" > "$out/SHA256.txt"
fi
echo "完成 $out/MuciCat.app"
