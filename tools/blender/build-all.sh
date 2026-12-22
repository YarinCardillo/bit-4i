#!/usr/bin/env bash
# Build every organic asset into $OUT_DIR (glb files plus stats.json), one Blender job at a time.
# Needs BLENDER (the executable), OUT_DIR, and QUATERNIUS_DIR for the character.
# Optional: LOCK_FILE makes each job wait on flock; JOB_TIMEOUT is the per-job limit in seconds.
set -euo pipefail
: "${BLENDER:?path to the blender executable}"
: "${OUT_DIR:?output directory}"
: "${QUATERNIUS_DIR:?folder with the extracted ubc/ and ual/ packs}"
HERE="$(cd "$(dirname "$0")" && pwd)"
JOB_TIMEOUT="${JOB_TIMEOUT:-300}"

run() {
  local script="$1"; shift
  local cmd=(nice -n 19 timeout "$JOB_TIMEOUT" "$BLENDER" -b --factory-startup --python "$HERE/$script" -- --out "$OUT_DIR" "$@")
  if [ -n "${LOCK_FILE:-}" ]; then flock "$LOCK_FILE" "${cmd[@]}" < /dev/null; else "${cmd[@]}" < /dev/null; fi
}

mkdir -p "$OUT_DIR"
rm -f "$OUT_DIR/stats.json"
for script in furniture.py rocks.py ruin.py trees.py characters.py people.py storage.py seating.py green.py brazier.py creatures.py roof_props.py chess.py shrine.py; do
  run "$script" 2>&1 | grep -E "^EXPORT|Traceback|Error" | grep -v "Missing image" || true
done
