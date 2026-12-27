#!/bin/bash
# Manual macOS test. Changes focus and, in full cases, enters and exits full screen.
# CONTINUITY_CASE=spin+full bash Tests/Continuity/run-continuity.sh
# CONTINUITY_CASE=walk+full uses Reduce Motion without changing system settings.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/../../Scripts/tools.sh"
# CI exercises the same AppKit transitions on a hosted desktop without
# requesting recording access. It must never report image continuity.
activation=0
warmup=0
stall=0
wait_desktop=0
if [[ "${1:-}" == --activation ]]; then
    activation=1
    echo "AppKit activation test only. No screen or window timing measurements."
elif [[ "$#" == 1 && "$1" == --warmup ]]; then
    warmup=1
    echo "Cold capture only. Silent test pet in the upper right, no focus or Space changes."
elif [[ "$#" == 1 && "$1" == --stall-spin ]]; then
    warmup=1
    stall=1
    echo "Deliberate spin stalls on the corner plate. No focus or Space changes."
elif [[ "$#" == 1 && "$1" == --wait-desktop ]]; then
    wait_desktop=1
elif (( $# )); then
    echo "Expected no arguments, --warmup, --stall-spin, --wait-desktop or --activation" >&2; exit 2
fi
archive="$PWD/dist/Cat.zip"
[[ -f "$archive" ]] || { echo "Build dist/Cat.zip first" >&2; exit 2; }
plate=${CONTINUITY_PLATE:-0}
peer=${CONTINUITY_PEER:-window}
action_limit=${CONTINUITY_MAX_ACTION_GAP_MS:-40}
case "$peer" in
    live|window) ;;
    *) echo "CONTINUITY_PEER must be live or window" >&2; exit 2 ;;
esac
cases=(spin+focus spin+full run+focus run+full spin+hold run+hold)
if (( activation )); then cases=(spin+focus run+focus spin+full run+hold); fi
case "${CONTINUITY_CASE:-}" in
    '') ;;
    comparison) cases=(reference+hold spin+hold run+hold) ;;
    reference+hold) cases=(reference+hold) ;;
    focus) cases=(spin+focus run+focus) ;;
    held) cases=(spin+hold run+hold) ;;
    spin+focus|spin+full|run+focus|run+full|spin+hold|run+hold|walk+full) cases=("$CONTINUITY_CASE") ;;
    *) echo "Expected one of ${cases[*]} walk+full" >&2; exit 2 ;;
esac

if (( warmup )); then
    [[ "$peer" == window && -z "${CONTINUITY_CASE:-}" ]] || {
        echo "Use --warmup with the default cases and window peer" >&2; exit 2
    }
    cases=(run+warmup spin+warmup)
    if (( stall )); then cases=(spin+stall); fi
fi
if (( stall || wait_desktop )) && [[ "$plate" != 1 || "$peer" != window ]]; then
    echo "These tests require CONTINUITY_PLATE=1 and the window peer" >&2; exit 2
fi
if [[ "$activation" == 1 && "${cases[0]}" == reference+hold ]]; then
    echo "Reference requires screen samples" >&2; exit 2
fi
case "$plate" in
    0) ;;
    1)
        [[ "$activation" == 0 && "$peer" == window && "${cases[0]}" != reference+hold ]] || {
            echo "The plate needs a scripted Cat test and independent window stream" >&2; exit 2
        }
        echo "Local display test: measuring only inside a visible opaque panel. Keep other windows clear."
        ;;
    *) echo "CONTINUITY_PLATE must be 0 or 1" >&2; exit 2 ;;
esac
work=$(mktemp -d "${TMPDIR:-/tmp}/Cat-continuity.XXXXXXXX")
echo "Continuity test files: $work"
cp "$here/WindowMain.swift" "$work/main.swift"
"$SWIFTC" "${flags[@]}" -O "$work/main.swift" "$here/Sampler.swift" -o "$work/SamplerA"
"$work/SamplerA" --check-reader
cp "$work/SamplerA" "$work/SamplerB"
if [[ "$plate" == 1 || "$activation" == 1 ]]; then
    mkdir "$work/plate-src"
    cp "$here/Plate.swift" "$work/plate-src/main.swift"
    "$SWIFTC" "${flags[@]}" -O "$work/plate-src/main.swift" "$here/Sampler.swift" "$here/../../Sources/OverlaySpace.swift" -o "$work/Plate"
    "$work/Plate" --check
fi
if (( !warmup )); then
    "$SWIFTC" "${flags[@]}" -O "$here/Stimulus.swift" -o "$work/Stimulus"
    # Use two distinct test application identities so the activation manager
    # can coordinate focus rather than grouping identical command-line tools.
    for side in A B; do
        helper="$work/Desktop$side.app/Contents"
        mkdir -p "$helper/MacOS"
        cp "$work/Stimulus" "$helper/MacOS/Stimulus"
        cat > "$helper/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.march.CatDesktop$side</string>
<key>CFBundleExecutable</key><string>Stimulus</string>
<key>CFBundleName</key><string>Cat Desktop $side</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
</dict></plist>
PLIST
        codesign --force --sign - --timestamp=none "$work/Desktop$side.app"
    done
fi
if [[ "${cases[0]}" == reference+hold ]]; then
    ref="$work/Reference.app/Contents"
    mkdir -p "$ref/MacOS"
    cat > "$ref/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.march.CatReference</string>
<key>CFBundleExecutable</key><string>Reference</string>
<key>CFBundleName</key><string>CatReference</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
    cp "$here/Reference.swift" "$work/main.swift"
    "$SWIFTC" "${flags[@]}" -O "$work/main.swift" "$here/../../Sources/OverlaySpace.swift" -o "$ref/MacOS/Reference"
    codesign --force --sign - --timestamp=none "$work/Reference.app"
fi

wait_for() {
    local i
    for i in {1..160}; do
        if grep -q "$2" "$1"; then return 0; fi
        kill -0 "$3" 2>/dev/null || break
        sleep 0.05
    done
    echo "Missing $2 in $1" >&2
    tail -n 5 "$1" >&2
    return 1
}

run_case() (
    set -e
    local scenario="$1"
    local mode=${1%+*} stimulus=${1#*+} a= b= catpid= first= second=
    # Walk follows the same path and uses the same crop as run. Its
    # success marker must come from the actual reduced-motion gait.
    local action="$mode"
    if [[ "$action" == walk ]]; then mode=run; fi
    local duration=13
    if [[ "$stimulus" == hold ]]; then duration=16; fi
    if (( warmup )); then duration=3; fi
    if (( stall )); then duration=9; fi
    cleanup() {
        local pid
        for pid in "$b" "$first" "$second" "$catpid" "$a"; do
            [[ -n "$pid" ]] || continue
            kill -TERM "$pid" 2>/dev/null || true
            wait "$pid" 2>/dev/null || true
        done
        # Export timing only. Never copy the disposable app, any images
        # or arbitrary application / system diagnostics into CI artifacts.
        if [[ -n "${CONTINUITY_REPORT:-}" ]]; then
            local dest="$CONTINUITY_REPORT/$scenario" log
            mkdir -p "$dest"
            for log in main peer cues; do
                if [[ -f "$log.log" ]]; then cp "$log.log" "$dest/"; fi
            done
            if [[ -f cat.log ]]; then
                grep -E '(^sample spin-layer |^sample continuity window-clock | sample continuity )' cat.log > "$dest/cat.log" || true
            fi
        fi
    }
    drain_observers() {
        if [[ -n "$second" ]]; then wait "$second"; second=; fi
        if [[ -n "$first" ]]; then wait "$first"; first=; fi
    }
    trap cleanup EXIT
    trap 'exit 130' INT TERM
    if (( stall )); then echo "Checking the pet during two deliberate stall sequences"
    elif (( warmup )); then echo "Checking cold start $mode (plate=$plate)"
    elif (( activation )); then echo "Checking AppKit activation $1"
    else echo "Testing $1 (peer=$peer, action image gap limit=${action_limit}ms)"; fi
    mkdir "$work/$1"
    cd "$work/$1"
    if [[ "$mode" != reference ]]; then
        ditto -x -k "$archive" .
        codesign --verify --strict --deep Cat.app
        {
            printf '\n;window.continuityMode="%s";\n' "$mode"
            if [[ "$action" == walk ]]; then echo 'window.continuityReduced = true;'; fi
            if [[ "$scenario" == spin+focus ]]; then echo 'window.delaySurface = true;'; fi
            if (( warmup )); then echo 'window.continuityCorner = true;'; fi
            if (( stall )); then cat "$here/stall-spin.js"; fi
            cat "$here/exercise.js"
        } >> Cat.app/Contents/Resources/measure.js
        codesign --force --sign - --timestamp=none Cat.app
        codesign --verify --strict --deep Cat.app
    fi
    if (( !warmup )); then
        local helper="$work/DesktopA.app/Contents/MacOS/Stimulus"
        if [[ "$plate" == 1 && ( "$stimulus" == full || "$stimulus" == hold ) ]]; then
            "$helper" --settle-current > stationary.log 2>&1 & a=$!
            wait_for stationary.log "Desktop A settled before capture" "$a"
            grep -F "Desktop A settled before capture" stationary.log
        else
            "$helper" > stationary.log 2>&1 & a=$!
        fi
    fi
    if [[ "$mode" == reference ]]; then
        "$work/Reference.app/Contents/MacOS/Reference" > cat.log 2>&1 & catpid=$!
    else
        set -- --measure --measure-layer
        if [[ "$plate" == 1 ]]; then
            local clock="$mode"
            if (( warmup )); then clock=corner; fi
            set -- "$@" --measure-window-clock "$clock"
        fi
        ./Cat.app/Contents/MacOS/Cat "$@" -OpenedStudio.v1 YES -AutoUpdateCheck NO \
            -MuciCat.Settings.v1 test > cat.log 2>&1 & catpid=$!
    fi
    wait_for cat.log "sample continuity active $action" "$catpid"
    local alpha=0
    if (( !activation )) && [[ "$mode" != reference && "$peer" == window ]]; then
        # Overlap the old launch allowance with registration of the
        # independent filter. Never delay the stimulus to retry a sample.
        wait_for cat.log "sample continuity draws " "$catpid"
        alpha=1
    else
        sleep 0.7
    fi
    if (( activation )); then
        if [[ "$stimulus" == focus ]]; then "$work/Stimulus" --check-focus; fi
        "$work/DesktopB.app/Contents/MacOS/Stimulus" "$stimulus" "$a" > cues.log 2>&1 & b=$!
        if ! wait "$b"; then
            b=
            grep -E '^[0-9]+ (A |B |activation-failed|focus-timeout|focus-latency-ms)' cues.log >&2 || true
            exit 1
        fi
        b=
        if [[ "$stimulus" == focus ]]; then
            awk '$2=="focus-latency-ms" {n++; if ($3>max) max=$3}
                 END {print "Confirmed handoffs=" n+0 " longest observation (ms)=" max+0; exit n!=11}' cues.log
        fi
        # The activation-only runner has no trailing capture to wait for.
        # Allow the closing window's focus notification to reach Cat.
        sleep 1
        bash "$here/verify-activation.sh" "$scenario" --await-draws
        kill -0 "$catpid"
        echo "AppKit transitions verified (no screen metrics)"
        exit 0
    fi
    if (( !warmup )); then
        "$work/DesktopB.app/Contents/MacOS/Stimulus" "$stimulus" "$a" --armed > cues.log 2>&1 & b=$!
        wait_for cues.log "armed" "$b"
    fi
    local observer
    if [[ "$plate" == 1 ]]; then
        # Discover only the target ID. A single client owns the two
        # independent streams. Only the plate process calls startCapture.
        local target
        wait_for cat.log "sample continuity window-clock $clock" "$catpid"
        target=$("$work/SamplerB" window "$catpid" "$duration" "$mode" --discover)
        [[ "$target" =~ ^[0-9]+$ ]] || exit 1
        set -- "$mode" "$duration" "$catpid" "$target"
        if (( warmup )); then set -- "$@" --corner; fi
        CONTINUITY_ARM_PLATE=1 "$work/Plate" "$@" > main.log 3> peer.log 2>&1 & first=$!
        observer=$first
        wait_for main.log 'plate armed' "$first"
    else
        set -- "$peer" "$catpid" "$((duration+2))" "$mode"
        if (( warmup )); then set -- "$@" --solo
        elif (( alpha )); then set -- "$@" --check-alpha
        fi
        "$work/SamplerB" "$@" > peer.log 2>&1 & second=$!
        observer=$second
    fi
    if (( alpha )); then wait_for peer.log 'corner-verified' "$observer"; fi
    wait_for peer.log 'pixels ready' "$observer"
    wait_for peer.log ' started ' "$observer"
    sleep 0.12
    if [[ "$plate" == 1 ]]; then
        grep -q " plate registered" peer.log
        grep -q " started $target " peer.log
        kill -USR1 "$first"
        wait_for main.log 'pixels ready' "$first"
        kill -USR2 "$first"
        wait_for peer.log 'paired interval-ms=0$' "$first"
    elif (( !warmup )); then
        "$work/SamplerA" live "$catpid" "$duration" "$mode" > main.log 2>&1 & first=$!
        wait_for main.log 'pixels ready' "$first"
    fi
    if (( warmup )); then
        drain_observers
        set -- peer.log
        if [[ "$plate" == 1 ]]; then set -- main.log peer.log; fi
        kill -0 "$catpid"
        local log
        for log in "$@"; do
            grep -qE '^[0-9.]+ end$' "$log"
            awk '$2=="frame" {if (!frames++) start=$3; end=$3}
                 END {exit end-start<2500}' "$log"
        done
        if (( stall )); then
            grep -q ' total [1-9].* dropped 0$' main.log
            # The renderer is intentionally blocked. Check both real
            # image streams and require the long stalls to have occurred.
            python3 -B "$here/analyse_capture.py" "$@" --app-log cat.log --spin-stalls \
                --max-warmup-gap-ms 30 --max-stream-gap-ms 40 --max-change-ms 90 --max-hold-ms 90
            exit 0
        fi
        python3 -B "$here/analyse_capture.py" "$@" --app-log cat.log --max-draw-gap-ms 40 \
            --max-warmup-gap-ms 30 --max-stream-gap-ms 30 --max-change-ms 90
        exit 0
    fi
    # Protect the first activation against cold WebKit, signing and
    # capture start-up. This wait is outside the stimulus. Both streams
    # still have to bracket all actions including the final window exit.
    sleep 1.25
    local pid
    for pid in "$first" "$second" "$catpid"; do [[ -z "$pid" ]] || kill -0 "$pid"; done
    kill -USR1 "$b"
    if [[ "$plate" == 1 ]]; then
        # Terminate the stimulus if the panel is ever obscured or the
        # paired stream stops. Do not continue switching without evidence.
        while kill -0 "$b" 2>/dev/null; do
            for pid in "$first" "$second" "$catpid"; do [[ -z "$pid" ]] || kill -0 "$pid" 2>/dev/null || exit 1; done
            sleep 0.25
        done
    fi
    wait "$b"; b=
    for pid in "$first" "$second" "$catpid"; do
        [[ -z "$pid" ]] || kill -0 "$pid" || { echo "Capture ended early" >&2; exit 1; }
    done
    drain_observers

    bash "$here/verify-case.sh" "$scenario" "$PWD"
)

# Keep results from every scenario, including failures. The inner subshell
# is fail-fast, while the driver returns non-zero if any case failed.
if (( !warmup )); then "$work/Stimulus" --check-settle; fi
if (( wait_desktop )); then
    # Build and validate the probes before asking for a fresh desktop.
    # The capture process and the foreground apps have not started yet.
    "$work/Stimulus" --wait-desktop
fi
failed=0
for scenario in "${cases[@]}"; do
    set +e
    run_case "$scenario"
    result=$?
    set -e
    if (( result )); then
        echo "FAILED $scenario (exit $result)" >&2
        failed=1
        if [[ "$plate" == 1 ]] && { ! grep -q ' total [1-9].* dropped 0$' "$work/$scenario/main.log" 2>/dev/null ||
                                    grep -q ' STOP ' "$work/$scenario/main.log"; }; then
            echo "Display panel unavailable. Stopping further activations." >&2
            break
        fi
    fi
done
if (( failed )); then exit 1; fi
if [[ "${CONTINUITY_KEEP:-0}" != 1 ]]; then rm -rf -- "$work"; fi
