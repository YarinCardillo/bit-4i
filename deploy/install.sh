#!/usr/bin/env bash
# Install or update bit-4i on an Ubuntu Server LTS machine. Run as root; safe to run again.
#   deploy/install.sh --bundle <dir>  install a release bundle made by deploy/release.sh (recommended; no git needed)
#   deploy/install.sh                 install the current checkout
#   deploy/install.sh <git-ref>       fetch and install that ref of the current checkout's repository
# Does not run `tailscale up`: log in by hand afterwards.
set -euo pipefail

NODE_MAJOR=22
APP_DIR=/opt/bit4i
DATA_DIR=/var/lib/bit4i
ENV_DIR=/etc/bit4i
READY_SECONDS=30
# What a release must carry to be installable; checked before the running release is touched.
REQUIRED_FILES=(server/server.js deploy/bit4i.service deploy/bit4i-backup.service deploy/bit4i-backup.timer deploy/backup.sh deploy/lib.sh)

[ "$(id -u)" -eq 0 ] || { echo "install.sh must run as root" >&2; exit 1; }
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
src="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bundle=""
if [ "${1:-}" = "--bundle" ]; then
  bundle="${2:?--bundle needs a directory}"
  [ -f "$bundle/VERSION" ] && [ -d "$bundle/dist" ] || { echo "not a release bundle: $bundle" >&2; exit 1; }
  shift 2
fi
ref="${1:-}"
export DEBIAN_FRONTEND=noninteractive

apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg openssl rsync tar >/dev/null
[ -n "$bundle" ] || apt-get install -y -qq git >/dev/null

# Node 22 at /usr/bin/node: that exact path is what bit4i.service runs, so it is the one checked and provisioned.
node_ok() { [ -x /usr/bin/node ] && [ "$(/usr/bin/node -p 'process.versions.node.split(".")[0]')" -ge "$NODE_MAJOR" ]; }
if ! node_ok; then
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs >/dev/null
fi
node_ok || { echo "Node $NODE_MAJOR or newer is required at /usr/bin/node (the path bit4i.service runs)" >&2; exit 1; }
export PATH="/usr/bin:$PATH"

# Tailscale, from the official repo. Left logged out on purpose.
if ! command -v tailscale >/dev/null; then
  . /etc/os-release
  curl -fsSL "https://pkgs.tailscale.com/stable/ubuntu/${VERSION_CODENAME}.noarmor.gpg" -o /usr/share/keyrings/tailscale-archive-keyring.gpg
  curl -fsSL "https://pkgs.tailscale.com/stable/ubuntu/${VERSION_CODENAME}.tailscale-keyring.list" -o /etc/apt/sources.list.d/tailscale.list
  apt-get update -qq
  apt-get install -y -qq tailscale >/dev/null
fi

# Service user and folders.
id bit4i >/dev/null 2>&1 || useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin bit4i
install -d -o bit4i -g bit4i -m 0750 "$DATA_DIR"
install -d -o root -g bit4i -m 0750 "$ENV_DIR"
if [ ! -e "$ENV_DIR/bit4i.env" ]; then
  install -o root -g bit4i -m 0640 "$src/deploy/bit4i.env.example" "$ENV_DIR/bit4i.env"
fi
# Fill in what the env file lacks, so nobody has to edit it by hand. A value that is already set is never changed.
env_file="$ENV_DIR/bit4i.env"
add_env() { printf '%s=%s\n' "$1" "$2" >> "$env_file"; }
chown root:root "$env_file"; chmod 600 "$env_file"   # systemd reads it as root; it holds the admin token
# Each value is read into a variable first: a value that cannot be parsed stops the install instead of looking unset.
admin_token="$(env_value "$env_file" BIT4I_ADMIN_TOKEN)"
instance_setting="$(env_value "$env_file" BIT4I_INSTANCE)"
public_url="$(env_value "$env_file" BIT4I_PUBLIC_URL)"
if [ -z "$admin_token" ]; then
  add_env BIT4I_ADMIN_TOKEN "$(openssl rand -hex 32)"
  echo "Generated BIT4I_ADMIN_TOKEN and stored it in $env_file (readable by root only)."
fi
if [ -z "$instance_setting" ]; then
  # Minimal instance file: defaults for everything, plus the stable secret the sign-in code requires. Invite-only access
  # needs nothing else; mail sign-in (sendLink) and allowed email domains are optional additions.
  instance_file="$ENV_DIR/instance.mjs"
  if [ ! -e "$instance_file" ]; then
    install -o root -g bit4i -m 0640 /dev/null "$instance_file"
    printf "export const secret = '%s';\nexport const instance = {};\n" "$(openssl rand -hex 32)" > "$instance_file"
  fi
  add_env BIT4I_INSTANCE "$instance_file"
fi
if [ -z "$public_url" ]; then
  dns_name="$(tailscale status --json 2>/dev/null | /usr/bin/node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{try{console.log(JSON.parse(d).Self.DNSName||"")}catch{}})' || true)"
  dns_name="${dns_name%.}"
  if [ -n "$dns_name" ]; then
    add_env BIT4I_PUBLIC_URL "https://$dns_name"
  else
    echo "BIT4I_PUBLIC_URL is not set: Tailscale is not up yet. Run 'sudo tailscale up --ssh', then run this install again." >&2
  fi
fi

data_dir="$(env_value "$ENV_DIR/bit4i.env" BIT4I_DATA)"; data_dir="$(realpath -m "${data_dir:-$DATA_DIR}")"
case "$data_dir/" in
  "$APP_DIR"/*|"$APP_DIR".*) echo "BIT4I_DATA ($data_dir) must be outside $APP_DIR: updates replace that folder" >&2; exit 1 ;;
esac
# The path goes into a systemd unit, where whitespace separates paths.
[[ "$data_dir" =~ ^/[A-Za-z0-9._/@+-]+$ ]] || { echo "BIT4I_DATA ($data_dir) may only contain letters, digits and ._/@+-" >&2; exit 1; }
install -d -o bit4i -g bit4i -m 0750 "$data_dir"
backup_dir="$(env_value "$ENV_DIR/bit4i.env" BIT4I_BACKUP_DIR)"
install -d -o bit4i -g bit4i -m 0750 "${backup_dir:-$BACKUP_DIR_DEFAULT}"

# Prepare the whole release next to the running one; the switch happens only after everything succeeded.
stage="$APP_DIR.new"
rm -rf "$stage" && mkdir "$stage"
trap 'rm -rf "$stage"' EXIT
if [ -n "$bundle" ]; then
  rsync -a --exclude node_modules "$bundle/" "$stage/"
elif [ -n "$ref" ]; then
  if ! git -C "$src" fetch --quiet --tags origin; then
    cat >&2 <<MSG
Cannot fetch from the repository: check the network and the remote address.
MSG
    exit 1
  fi
  # A branch name means the freshly fetched origin copy, not a stale local branch.
  rev="$(git -C "$src" rev-parse --verify --quiet "origin/$ref^{commit}" || git -C "$src" rev-parse --verify --quiet "$ref^{commit}")" \
    || { echo "unknown git ref: $ref" >&2; exit 1; }
  git -C "$src" archive "$rev" | tar -x -C "$stage"
else
  rsync -a --exclude /.git --exclude node_modules --exclude /dist --exclude /data "$src/" "$stage/"
fi
for file in "${REQUIRED_FILES[@]}"; do
  [ -f "$stage/$file" ] || { echo "this release has no $file; it is not a deployable bit-4i release. The running release is untouched." >&2; exit 1; }
done
chown -R root:root "$stage"
chmod -R go-w "$stage"
(
  cd "$stage"
  if [ -n "$bundle" ]; then
    npm ci --omit=dev --no-audit --no-fund
  else
    npm ci --no-audit --no-fund
    npm run build
    # The pictures show the office that the service will serve; one inside the running release is read from the new one.
    office="$(env_value "$ENV_DIR/bit4i.env" BIT4I_OFFICE)"
    if [ -n "$office" ]; then export BIT4I_OFFICE="${office/#"$APP_DIR/"/$stage/}"; fi
    if [[ -f scripts/render-widget-office.mjs ]]; then
      node scripts/render-widget-office.mjs
      node --test test/release/mcp-widget-office.test.js
    fi
  fi
)

# The server stays up when the page is unreadable (the API keeps working), so the install must catch it here.
runuser -u bit4i -- test -r "$stage/dist/index.html" \
  || { echo "The built page $stage/dist/index.html is missing or not readable by the bit4i user; the running release is untouched." >&2; exit 1; }
if [[ -f "$stage/scripts/render-widget-office.mjs" ]]; then
  runuser -u bit4i -- test -r "$stage/server/widget/office.json" \
    || { echo "The MCP office image is missing or not readable by the bit4i user; the running release is untouched." >&2; exit 1; }
fi

# Switch: the previous release stays as $APP_DIR.prev for a manual rollback.
was_running=0
if systemctl is-active --quiet bit4i.service; then was_running=1; fi
rm -rf "$APP_DIR.prev"
[ ! -e "$APP_DIR" ] || mv "$APP_DIR" "$APP_DIR.prev"
mv "$stage" "$APP_DIR"
cd "$APP_DIR"

# systemd units.
install -m 0644 deploy/bit4i.service deploy/bit4i-backup.service deploy/bit4i-backup.timer /etc/systemd/system/
# The service may write only its state folder; keep that in step with BIT4I_DATA (the shipped unit says /var/lib/bit4i).
install -d -m 0755 /etc/systemd/system/bit4i.service.d
printf '[Service]\nReadWritePaths=\nReadWritePaths=%s\n' "$data_dir" > /etc/systemd/system/bit4i.service.d/data.conf
systemctl daemon-reload
systemctl enable bit4i.service bit4i-backup.timer
systemctl restart bit4i.service
systemctl start bit4i-backup.timer

# An update must come back up; a first install may legitimately wait for BIT4I_INSTANCE and BIT4I_PUBLIC_URL.
port="$(env_value "$env_file" BIT4I_PORT)"; port="${port:-8080}"
host="$(env_value "$env_file" BIT4I_HOST)"; host="${host:-127.0.0.1}"; case "$host" in 0.0.0.0) host=127.0.0.1 ;; ::) host=::1 ;; esac
case "$host" in *:*) probe_host="[$host]" ;; *) probe_host="$host" ;; esac
is_ready() { systemctl is-active --quiet bit4i.service && curl -gs -o /dev/null --max-time 2 "http://$probe_host:$port/"; }
wait_ready() { local _; for _ in $(seq 1 "$READY_SECONDS"); do is_ready && return 0; sleep 1; done; return 1; }
if [ "$was_running" -eq 1 ]; then
  wait_ready || { echo "bit4i.service did not answer on $host:$port after the update; see: journalctl -u bit4i. The previous release is in $APP_DIR.prev (swap it back and restart to roll back)." >&2; exit 1; }
else
  sleep 3
  systemctl is-active --quiet bit4i.service || echo "WARNING: bit4i.service is not running; see: journalctl -u bit4i (invite-only needs BIT4I_INSTANCE and BIT4I_PUBLIC_URL in $ENV_DIR/bit4i.env)" >&2
fi
echo "bit-4i installed. Edit $ENV_DIR/bit4i.env if needed, then: systemctl restart bit4i"
echo "Next by hand: tailscale up, enable Funnel in the Tailscale admin console, then deploy/funnel.sh"
