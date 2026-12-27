#!/bin/bash
# Validate saved, unedited logs. Never launch applications or take new samples.
# bash Tests/Continuity/verify-case.sh spin+hold /path/to/logs
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
case "${1:-}" in
    reference+hold|spin+focus|spin+full|run+focus|run+full|spin+hold|run+hold|walk+full) ;;
    *) echo "Expected an action and a stimulus, e.g. spin+hold" >&2; exit 2 ;;
esac
mode=${1%+*}
stimulus=${1#*+}
spaces=0
coverage=8800
if [[ "$stimulus" == hold ]]; then coverage=11150; fi
cd "${2:?Expected a directory of logs}"
bash "$here/verify-activation.sh" "$1"
if [[ "$stimulus" != focus ]]; then spaces=4; fi
# Reject blank buffers and streams shorter than the entire stimulus.
for log in main.log peer.log; do
    grep -qE '^[0-9.]+ end$' "$log" || { echo "Capture did not finish: $log" >&2; exit 1; }
    awk -v coverage="$coverage" '$2=="status" && $4==2 {blank++}
         $2=="frame" {if (!frames++) start=$3; end=$3}
         END {if (blank || end-start<coverage) {print "Blank or incomplete capture", FILENAME; exit 1}}' "$log"
done
if grep -q ' mode plate ' main.log; then
    # The synthetic target must be distinct from the matte throughout.
    # Reject truncated recordings, dropped frames or a mismatched count.
    awk '$2=="frame" {n++; serial=$5}
         $2=="total" {totals++; if ($3==n && $4=="different" && $5==serial && $5>=3 && $6=="dropped" && $7==0) seen=n}
         END {exit !(n>0 && totals==1 && n==seen)}' main.log || {
        echo "Missing or dropped display plate samples" >&2; exit 1
    }
elif [[ "${CONTINUITY_PLATE:-0}" == 1 ]]; then
    echo "Requested display plate evidence is missing" >&2; exit 1
fi
set -- --min-spaces "$spaces"
# New paired recordings also enforce the cold-start limit. Old logs
# without a pacing change still support their original full-run checks.
if grep -q ' mode plate ' main.log && { [[ "${CONTINUITY_PLATE:-0}" == 1 ]] || grep -q ' paired ' peer.log; }; then
    set -- "$@" --max-warmup-gap-ms 30
fi
if [[ "$mode" != reference ]]; then set -- "$@" --app-log cat.log --max-draw-gap-ms 40; fi
if [[ "$mode" == spin ]]; then set -- "$@" --require-layer; fi
python3 -B "$here/analyse_capture.py" main.log peer.log "$@" \
    --cues cues.log --max-action-gap-ms "${CONTINUITY_MAX_ACTION_GAP_MS:-40}" \
    --max-stream-gap-ms 40 --max-gap-ms 90 --split-ms 90 --max-hold-ms 90 --max-change-ms 90
