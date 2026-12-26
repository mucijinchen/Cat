#!/bin/bash
# Manual macOS test. Changes focus and, in full cases, enters and exits full screen.
# CONTINUITY_CASE=spin+full bash Tests/Continuity/run-continuity.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source "$here/../../Scripts/tools.sh"
archive="$PWD/dist/Cat.zip"
[[ -f "$archive" ]] || { echo "Build dist/Cat.zip first" >&2; exit 2; }
peer=${CONTINUITY_PEER:-window}
action_limit=${CONTINUITY_MAX_ACTION_GAP_MS:-40}
case "$peer" in
    live|window) ;;
    *) echo "CONTINUITY_PEER must be live or window" >&2; exit 2 ;;
esac
cases=(spin+focus spin+full run+focus run+full)
case "${CONTINUITY_CASE:-}" in
    '') ;;
    spin+focus|spin+full|run+focus|run+full) cases=("$CONTINUITY_CASE") ;;
    *) echo "Expected one of ${cases[*]}" >&2; exit 2 ;;
esac

work=$(mktemp -d "${TMPDIR:-/tmp}/Cat-continuity.XXXXXXXX")
echo "Continuity test files: $work"
"$SWIFTC" "${flags[@]}" -O "$here/Stimulus.swift" -o "$work/Stimulus"
for side in A B; do
    "$SWIFTC" "${flags[@]}" -O "$here/Sampler.swift" -o "$work/Sampler$side"
done

wait_for() {
    local i
    for i in {1..80}; do
        if grep -q "$2" "$1"; then return 0; fi
        kill -0 "$3" 2>/dev/null || break
        sleep 0.1
    done
    echo "Missing $2 in $1" >&2
    tail -n 5 "$1" >&2
    return 1
}

run_case() (
    set -e
    local mode=${1%+*} stimulus=${1#*+} a= b= catpid= first= second= spaces=0
    cleanup() {
        local pid
        for pid in "$b" "$first" "$second" "$catpid" "$a"; do
            [[ -n "$pid" ]] || continue
            kill -TERM "$pid" 2>/dev/null || true
            wait "$pid" 2>/dev/null || true
        done
    }
    trap cleanup EXIT
    trap 'exit 130' INT TERM
    echo "Testing $1 (peer=$peer, action image gap limit=${action_limit}ms)"
    mkdir "$work/$1"
    cd "$work/$1"
    ditto -x -k "$archive" .
    codesign --verify --strict --deep Cat.app
    {
        printf '\n;window.continuityMode="%s";\n' "$mode"
        if [[ "$1" == spin+focus ]]; then echo 'window.delaySurface = true;'; fi
        cat "$here/exercise.js"
    } >> Cat.app/Contents/Resources/measure.js
    codesign --force --sign - --timestamp=none Cat.app
    codesign --verify --strict --deep Cat.app

    "$work/Stimulus" > stationary.log 2>&1 & a=$!
    ./Cat.app/Contents/MacOS/Cat --measure --measure-layer -OpenedStudio.v1 YES -AutoUpdateCheck NO \
        -MuciCat.Settings.v1 test > cat.log 2>&1 & catpid=$!
    wait_for cat.log "sample continuity active $mode" "$catpid"
    sleep 0.7
    # Avoid negotiating two capture sessions in lockstep. Each uses
    # the actual sample clock, not this launch offset, for alignment.
    "$work/SamplerB" "$peer" "$catpid" 13 > peer.log 2>&1 & second=$!
    sleep 0.12
    "$work/SamplerA" live "$catpid" 13 > main.log 2>&1 & first=$!
    wait_for main.log ' started ' "$first"
    wait_for peer.log ' started ' "$second"
    # Exercise only once both streams have attached.
    sleep 0.8
    "$work/Stimulus" "$stimulus" "$a" > cues.log 2>&1 & b=$!
    wait "$b"; b=
    local pid
    for pid in "$first" "$second" "$catpid"; do
        kill -0 "$pid" || { echo "Capture ended early" >&2; exit 1; }
    done
    wait "$first"; first=
    wait "$second"; second=

    if [[ "$stimulus" == full ]]; then
        spaces=4
        # A submitted request does not establish that a transition occurred.
        awk '$2=="entered" {entered=1}
             entered && $2=="full-active" && $3=="false" {left=1}
             left && $2=="full-active" && $3=="true" {returned=1}
             returned && $2=="exited" {exited=1}
             END { exit !exited }' cues.log || {
            echo "ERROR incomplete full-screen sequence" >&2
            cat cues.log >&2
            exit 1
        }
    else
        # Check actual alternating test-window activations and Cat's notification path.
        local changes edges
        changes=$(awk '/^[0-9]+ [AB] true$/ && $2 != last {last=$2; n++} END {print n+0}' cues.log)
        edges=$(awk '/sample continuity edge$/ {n++} END {print n+0}' cat.log)
        echo "Activations=$changes Cat notifications=$edges"
        (( changes >= 6 && edges >= 6 )) || { echo "Insufficient focus changes" >&2; exit 1; }
    fi
    if [[ "$1" == spin+focus ]]; then
        [[ $(grep -c 'sample continuity delay' cat.log || true) -ge 2 ]]
    fi
    # Reject blank buffers and streams shorter than the 8.8-second stimulus.
    local log
    for log in main.log peer.log; do
        awk '$2=="status" && $4==2 {blank++}
             $2=="frame" {if (!frames++) start=$3; end=$3}
             END {if (blank || end-start<8800) {print "Blank or incomplete capture", FILENAME; exit 1}}' "$log"
    done
    local layer_flag=""
    if [[ "$mode" == spin ]]; then layer_flag=--require-layer; fi
    python3 -B "$here/analyse_capture.py" main.log peer.log $layer_flag --app-log cat.log --min-spaces "$spaces" \
        --cues cues.log --max-action-gap-ms "$action_limit" \
        --max-gap-ms 90 --split-ms 90 --max-hold-ms 90 --max-change-ms 90
)

# Keep results from every scenario, including failures. The inner subshell
# is fail-fast, while the driver returns non-zero if any case failed.
failed=0
for scenario in "${cases[@]}"; do
    set +e
    run_case "$scenario"
    result=$?
    set -e
    if (( result )); then
        echo "FAILED $scenario (exit $result)" >&2
        failed=1
    fi
done
if (( failed )); then exit 1; fi
if [[ "${CONTINUITY_KEEP:-0}" != 1 ]]; then rm -rf -- "$work"; fi
