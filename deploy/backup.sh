#!/usr/bin/env bash
# Archive the state folder into BIT4I_BACKUP_DIR and drop archives older than BIT4I_BACKUP_KEEP_DAYS.
# The server updates several files per map edit (history snapshot, map, history/log.json), each by atomic rename. An
# archive is kept only if the map matches the revision the log names (a finished commit) and no state file changed
# between the commit check and the end of tar; otherwise it retries.
# shortcut: perf.jsonl and weather.json are ignored by that check (append-only and a cache); upgrade if they matter.
set -euo pipefail

. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
data="${BIT4I_DATA:-/var/lib/bit4i}"
node="${BIT4I_NODE:-/usr/bin/node}"   # the installed service runs /usr/bin/node; BIT4I_NODE is for other machines (tests)
dest="${BIT4I_BACKUP_DIR:-$BACKUP_DIR_DEFAULT}"
keep_days="${BIT4I_BACKUP_KEEP_DAYS:-30}"
MAX_TRIES=5
TAR_FILE_CHANGED=1   # GNU tar: some file changed or vanished while it was read; 2 and up are real errors

[ -d "$data" ] || { echo "backup: data folder $data not found" >&2; exit 1; }
data="$(realpath "$data")"
dest="$(realpath -m "$dest")"
case "$dest/" in
  "$data"/*) echo "backup: BIT4I_BACKUP_DIR ($dest) is inside the state folder ($data); the archive would change what it copies" >&2; exit 1 ;;
esac
umask 077   # the archive holds sign-in state: owner only, the partial file included

fingerprint() {
  find "$data" -type f ! -name perf.jsonl ! -name weather.json -printf '%p %T@ %s\n' | sort | sha256sum
}
# True when map.json is the snapshot of the last revision in history/log.json. With no log it is true only when no
# snapshot exists either: the first commit writes its snapshot and the map before the log.
is_committed() {
  "$node" - "$data" <<'JS'
const { readFileSync, existsSync, readdirSync } = require('node:fs');
const history = process.argv[2] + '/history';
try {
  const log = existsSync(history + '/log.json') ? JSON.parse(readFileSync(history + '/log.json', 'utf8')) : [];
  if (!log.length) process.exit(existsSync(history) && readdirSync(history).some(name => /^\d+\.json$/.test(name)) ? 1 : 0);
  const snapshot = history + '/' + String(log.at(-1).rev).padStart(6, '0') + '.json';
  process.exit(existsSync(snapshot) && readFileSync(snapshot).equals(readFileSync(process.argv[2] + '/map.json')) ? 0 : 1);
} catch { process.exit(1); }
JS
}
mkdir -p "$dest"
name="bit4i-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
tmp="$dest/.$name.part"
trap 'rm -f "$tmp"' EXIT
for try in $(seq 1 "$MAX_TRIES"); do
  before="$(fingerprint)"
  if is_committed; then
    status=0
    tar -C "$data" -czf "$tmp" . || status=$?
    [ "$status" -le "$TAR_FILE_CHANGED" ] || { echo "backup: tar failed with status $status" >&2; exit 1; }
    [ "$status" -eq 0 ] && [ "$before" = "$(fingerprint)" ] && break
  fi
  [ "$try" -lt "$MAX_TRIES" ] || { echo "backup: state kept changing or was mid-commit, no consistent archive" >&2; exit 1; }
  sleep 2
done
mv "$tmp" "$dest/$name"
find "$dest" -maxdepth 1 -name 'bit4i-*.tar.gz' -mtime "+$keep_days" -delete
echo "backup: wrote $dest/$name"
