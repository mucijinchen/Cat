#!/bin/bash
set -euo pipefail
source "$(dirname "$0")/tools.sh"
out="${OUTPUT_DIR:-$PWD/dist}"
mkdir -p "$out"
stage="$(mktemp -d "$PWD/.build/package.XXXXXX")"
app="$stage/Cat.app"
(cd Vendor/Original && shasum -a 256 -c SHA256.txt)
contents="$app/Contents"
bin="$contents/MacOS/Cat"
mkdir -p "$contents/MacOS" "$contents/Resources/CatCursor"
archs="arm64 x86_64"
if [[ "${1:-}" == "--native" ]]; then archs="$(uname -m)"; fi
slices=()
for arch in $archs; do
    echo "构建 $arch · macOS 14+"
    slice=".build/Cat-$arch"
    "$SWIFTC" "${flags[@]}" -target "$arch-apple-macosx14.0" -O -whole-module-optimization -module-name Cat Sources/*.swift -o "$slice"
    slices+=("$slice")
done
lipo -create "${slices[@]}" -output .build/Cat-universal
# Replace the executable atomically to keep a running instance intact.
cp .build/Cat-universal "$bin.next"
mv -f "$bin.next" "$bin"
cp Resources/Info.plist "$contents/"

cp Resources/{paws,bridge,desktopUI,spinPreview,play,classic,sheet,measure}.js Resources/Cat.icns "$contents/Resources/"
cmp Vendor/CatCursor/LICENSE Resources/CatCursor-LICENSE.txt
cp Resources/CatCursor-LICENSE.txt "$contents/Resources/"
cp -R Vendor/Original/{lib,animals,coats.js} "$contents/Resources/CatCursor/"
cp Resources/{index.html,desktop.js,mixer.js} Vendor/CatCursor/Resources/yarn.js "$contents/Resources/CatCursor/"
plutil -lint "$contents/Info.plist"
if [[ -n "${CAT_SIGN_ID:-}" ]]; then
    codesign --force --options runtime --timestamp --sign "$CAT_SIGN_ID" "$app"
    if [[ -n "${CAT_NOTARY_PROFILE:-}" ]]; then
        ditto -c -k --keepParent "$app" "$stage/submit.zip"
        xcrun notarytool submit "$stage/submit.zip" --keychain-profile "$CAT_NOTARY_PROFILE" --wait
        xcrun stapler staple "$app"
        xcrun stapler validate "$app"
    fi
else
    [[ -z "${CAT_NOTARY_PROFILE:-}" ]] || { echo "Missing CAT_SIGN_ID"; exit 1; }
    codesign --force --sign - --timestamp=none "$app"
fi
codesign --verify --deep --strict --verbose=2 "$app"
if [[ "${SKIP_OVERVIEW:-0}" != 1 ]]; then "$bin" --overview "$out/Cat.png"; fi
ditto -c -k --sequesterRsrc --keepParent "$app" "$out/Cat.zip"
verify="$(mktemp -d "$PWD/.build/verify.XXXXXX")"
ditto -x -k "$out/Cat.zip" "$verify"
codesign --verify --deep --strict --verbose=2 "$verify/Cat.app"
diff -r "$contents/Resources" "$verify/Cat.app/Contents/Resources"
manifest="$PWD/Vendor/Original/SHA256.txt"
(cd "$verify/Cat.app/Contents/Resources/CatCursor" && shasum -a 256 -c "$manifest")
file "$bin"
echo "$verify/Cat.app" > .build/unpacked-path
if [[ -d "$out/Cat.app" ]]; then mv "$out/Cat.app" "$stage/previous.app"; fi
mv "$app" "$out/Cat.app"
if [[ "$out" == "$PWD/dist" ]]; then
    shasum -a 256 dist/Cat.zip > dist/SHA256.txt
else
    shasum -a 256 "$out/Cat.zip" > "$out/SHA256.txt"
fi
echo "完成 $out/Cat.app"
