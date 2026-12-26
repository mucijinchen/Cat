#!/bin/bash
# Check real foreground activity, not submitted activation requests.
set -euo pipefail
mode=${1%+*}
stimulus=${1#*+}
grep -q "sample continuity active $mode" cat.log
if [[ "$stimulus" != focus ]]; then
    if [[ "$stimulus" == hold ]]; then
        # Check elapsed time between the two requests, including the extended dwell.
        awk '$2=="enter" {t=$1}
             $2=="exit" && t && $1-t>=7000 {held=1}
             END {exit !held}' cues.log || { echo "Insufficient full-screen dwell" >&2; exit 1; }
    fi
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
    changes=$(awk '/^[0-9]+ [AB] true$/ && $2 != last {last=$2; n++} END {print n+0}' cues.log)
    edges=$(awk '/sample continuity edge$/ {n++} END {print n+0}' cat.log)
    echo "Activations=$changes Cat notifications=$edges"
    (( changes >= 6 && edges >= 6 )) || { echo "Insufficient focus changes" >&2; exit 1; }
fi
# A running process alone is insufficient. Check the actual app received a
# transition and delivered a full batch after the final edge. The
# independent hardware timing test still requires real image samples.
if [[ "$mode" != reference ]]; then
    awk '/sample continuity edge$/ {edge=1; resumed=0}
         edge && /sample continuity draws / && NF>=16 {resumed=1}
         END {exit !resumed}' cat.log || {
        echo "No Cat drawing after an observed transition" >&2
        exit 1
    }
fi
if [[ "$1" == spin+focus ]]; then
    [[ $(grep -c 'sample continuity delay' cat.log || true) -ge 2 ]]
fi
