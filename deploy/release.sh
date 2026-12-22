#!/usr/bin/env bash
# Build a release bundle from a git ref, on a machine that has the repository and Node.
#   BIT4I_OFFICE=<office folder> deploy/release.sh [git-ref]   (default HEAD; a relative folder is the release's own)
# Writes <out>/bit4i-<sha>/ (the code, the production build in dist/, a VERSION file, no .git, no node_modules;
# the target runs `npm ci --omit=dev` from the lockfile) and <out>/bit4i-<sha>.tar.gz. Prints the bundle directory.
# <out> is BIT4I_RELEASE_OUT, default ./release-out (git-ignored).
set -euo pipefail

: "${BIT4I_OFFICE:?names the office whose pictures go into the release, the same as on the server (offices/demo is the invented one)}"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ref="${1:-HEAD}"
sha="$(git -C "$root" rev-parse --verify --short=12 "$ref^{commit}")"
out="${BIT4I_RELEASE_OUT:-$root/release-out}"
dir="$out/bit4i-$sha"

mkdir -p "$out"
(
  # The receiving service runs as a different user, even when the builder has a private umask.
  umask 022
  rm -rf "$dir"
  mkdir "$dir"
  git -C "$root" archive "$ref" | tar -x -C "$dir"
  cd "$dir"
  npm ci --no-audit --no-fund >&2
  # CI checks each pull request, not the main they end up in together: the released commit is tested here.
  # The unit tests know the office in the code, whatever folder the pictures below are drawn from.
  env -u BIT4I_OFFICE node --test --test-concurrency=2 'test/unit/*.test.js' 'offices/*/tests/*.test.js' >&2
  npm run build >&2
  # Older refs still produce their original release layout.
  if [[ -f scripts/render-widget-office.mjs ]]; then
    node scripts/render-widget-office.mjs >&2
    node --test test/release/mcp-widget-office.test.js >&2
  fi
  # TV mode's office, prerendered into dist/tv-office with the Mac's GPU (the TV draws the live scene without it).
  if [[ -f scripts/render-tv-office.mjs ]]; then
    node scripts/render-tv-office.mjs >&2
  fi
  rm -rf node_modules
  echo "$sha" > VERSION
)
# A Mac otherwise packs its file attributes as extra ._ files.
COPYFILE_DISABLE=1 tar -C "$out" -czf "$dir.tar.gz" "bit4i-$sha"
echo "$dir"
