#!/bin/bash
set -euo pipefail
source "$(dirname "$0")/tools.sh"
node Tests/upstream.js
node Tests/audio-ready.js
node Tests/parity.js
node Tests/compare-overlay.js
node Tests/viewport.js
python3 -B Tests/Continuity/test_analyse_capture.py
for src in Resources/*.js; do node --check "$src"; done
sources=()
for s in Sources/*.swift; do
    [[ "$s" == "Sources/main.swift" ]] || sources+=("$s")
done
"$SWIFTC" "${flags[@]}" -target "$(uname -m)-apple-macosx14.0" -O -whole-module-optimization -module-name MuciTests "${sources[@]}" Tests/*.swift -o .build/MuciTests
.build/MuciTests | tee .build/results.txt
