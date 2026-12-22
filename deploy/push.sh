#!/usr/bin/env bash
# Build a release and install it on a server over ssh. The target is an argument and is never stored in the repo.
#   deploy/push.sh <ssh-target> [git-ref]     e.g. deploy/push.sh myserver main
# The ssh user needs sudo (a password prompt works: the install runs in a terminal). Run it again with a newer ref to update.
set -euo pipefail

target="${1:?usage: push.sh <ssh-target> [git-ref]}"
ref="${2:-HEAD}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# rsync must exist on both ends; install it on the server first if missing, before spending time on a build.
ssh "$target" 'command -v rsync >/dev/null' || ssh -t "$target" 'sudo apt-get update -qq && sudo apt-get install -y rsync'

bundle="$("$here/release.sh" "$ref")"
remote="/var/tmp/$(basename "$bundle")"
rsync -az --delete -e ssh "$bundle/" "$target:$remote/"
ssh -t "$target" "sudo $remote/deploy/install.sh --bundle $remote && rm -rf $remote"
