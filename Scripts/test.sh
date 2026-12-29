#!/bin/bash
set -euo pipefail
source "$(dirname "$0")/tools.sh"
node Tests/upstream.js
node Tests/audio-ready.js
node Tests/parity.js
node Tests/viewport.js
node Tests/settings-controls.cjs Tests/trial-state.js
python3 -B Tests/Continuity/test_analyse_capture.py
if [[ -d Windows ]]; then
    node Windows/test.cjs
    node Windows/audio-test.cjs
    node Windows/studio-test.cjs
    if [[ -f Windows/reliability-test.cjs ]]; then node Windows/reliability-test.cjs; fi
fi
for src in Resources/*.js; do node --check "$src"; done
sources=()
for s in Sources/*.swift; do
    [[ "$s" == "Sources/main.swift" ]] || sources+=("$s")
done
"$SWIFTC" "${flags[@]}" -target "$(uname -m)-apple-macosx14.0" -O -whole-module-optimization -module-name MuciTests "${sources[@]}" Tests/*.swift -o .build/MuciTests
.build/MuciTests | tee .build/results.txt
# Fail if the real Swift classifier disagrees with the reference trace.
export CAT_GESTURE_BIN="$PWD/.build/MuciTests"
node Tests/compare-overlay.js
node Tests/adapter-regression.cjs
node Tests/display-regression.cjs
