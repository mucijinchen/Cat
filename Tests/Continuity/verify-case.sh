#!/bin/bash
# Validate saved, unedited logs. Never launch applications or take new samples.
# bash Tests/Continuity/verify-case.sh spin+hold /path/to/logs
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
case "${1:-}" in
    reference+hold|spin+focus|spin+full|run+focus|run+full|spin+hold|run+hold) ;;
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
set -- --min-spaces "$spaces"
if [[ "$mode" != reference ]]; then set -- "$@" --app-log cat.log; fi
if [[ "$mode" == spin ]]; then set -- "$@" --require-layer; fi
python3 -B "$here/analyse_capture.py" main.log peer.log "$@" \
    --cues cues.log --max-action-gap-ms "${CONTINUITY_MAX_ACTION_GAP_MS:-40}" \
    --max-gap-ms 90 --split-ms 90 --max-hold-ms 90 --max-change-ms 90
