#!/bin/bash
# Test the packaged renderer in the corner without changing focus or Spaces.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
handoff=false
case "$*" in
    '') delayed=false ;;
    --delay) delayed=true ;;
    --handoff) delayed=true; handoff=true ;;
    *) echo "Use --handoff, --delay or no arguments" >&2; exit 2 ;;
esac
archive="$PWD/dist/Cat.zip"
work=$(mktemp -d "${TMPDIR:-/tmp}/Cat-drawing.XXXXXXXX")
pid=
cleanup() {
    if [[ -n "$pid" ]]; then kill -TERM "$pid" 2>/dev/null || true; wait "$pid" || true; fi
    rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
cd "$work"
failed=0
for mode in micro spin; do
    mkdir "$mode"
    cd "$mode"
    ditto -x -k "$archive" .
    codesign --verify --deep --strict Cat.app
    {
        printf '\n;window.drawingMode="%s";window.injectDrawingDelay=%s;window.injectHandoff=%s;\n' "$mode" "$delayed" "$handoff"
        cat "$here/drawing.js"
    } >> Cat.app/Contents/Resources/measure.js
    codesign --force --sign - --timestamp=none Cat.app
    codesign --verify --deep --strict Cat.app
    ./Cat.app/Contents/MacOS/Cat --measure --measure-layer -OpenedStudio.v1 YES -AutoUpdateCheck NO \
        -MuciCat.Settings.v1 test > cat.log 2>&1 & pid=$!
    for _ in {1..120}; do
        grep -q ' sample drawing result ' cat.log && break
        kill -0 "$pid" || break
        sleep .1
    done
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" || true
    pid=
    python3 -B - "$mode" "$delayed" "$handoff" <<'PY' || failed=1
import json,sys
from pathlib import Path
mode,delayed,handoff=sys.argv[1:]
log=Path('cat.log').read_text().splitlines()
result=[s.split(' sample drawing result ')[1] for s in log if ' sample drawing result ' in s]
if len(result)!=1: sys.exit('Incomplete drawing test '+mode)
r=json.loads(result[0])
draws=r['draws']
gaps=[b-a for a,b in zip(draws,draws[1:])]
probes=[next(t-mark for t in draws if t>mark) for mark in r['delays']]
limit=40
source='worker' if handoff=='true' else 'native'
covered=[any(0<t-mark<limit for t in r[source]) for mark in r['delays']]
poses={i.split('/')[1] for row in log if row.startswith('sample spin-layer ') for i in row.split()[2:]}
print(mode,'draws',len(draws),'max-ms',max(gaps),'over40',sum(g>40 for g in gaps),
      'moves',r['moves'],'poses',len(poses),'delayed-ms',probes,source,covered)
if not (draws[0]==0 and draws[-1]>=3850 and len(draws)>180 and min(gaps)>=0
        and max(gaps)<limit and len(probes)==(3 if delayed=='true' else 0) and all(covered)
        and (len(poses)>120 if mode=='spin' else r['moves']==48)):
    sys.exit('Failed drawing continuity in '+mode)
PY
    cd ..
done
exit "$failed"
