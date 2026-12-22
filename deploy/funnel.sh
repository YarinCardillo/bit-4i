#!/usr/bin/env bash
# Publish bit-4i with Tailscale and print the URLs:
#   public: the main port, on the internet through Funnel (https, port 443)
#   admin:  the admin port, on your tailnet only through Serve (https, port 8443); only if the server has one
# Refuses to open Funnel unless invite-only access is configured and supported by the installed server.
# Needs: `tailscale up` done by hand, and Funnel enabled for this machine in the Tailscale admin console.
set -euo pipefail

ADMIN_HTTPS_PORT=8443
APP_DIR="${BIT4I_APP_DIR:-/opt/bit4i}"
env_file="${BIT4I_ENV_FILE:-/etc/bit4i/bit4i.env}"
. "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

get() { env_value "$env_file" "$1"; }
fail() { echo "funnel: $1" >&2; exit 1; }

[ -r "$env_file" ] || fail "cannot read $env_file"
port="$(get BIT4I_PORT)"; port="${port:-8080}"
admin_port="$(get BIT4I_ADMIN_PORT)"
[[ "$port" =~ ^[0-9]+$ ]] || fail "BIT4I_PORT is not a number"

[ "$(get BIT4I_REQUIRE_INVITE)" = 1 ] && [ -n "$(get BIT4I_INSTANCE)" ] && [ -n "$(get BIT4I_PUBLIC_URL)" ] \
  || fail "refusing to open Funnel: set BIT4I_REQUIRE_INVITE=1, BIT4I_INSTANCE and BIT4I_PUBLIC_URL in $env_file first"
grep -q BIT4I_REQUIRE_INVITE "$APP_DIR/server/server.js" \
  || fail "refusing to open Funnel: the installed server has no invite-only mode, so the site would be public"

tailscale funnel --bg "$port"
public="$(tailscale funnel status | grep -Eo 'https://[^ ]+' | head -n1)"
echo "public: $public"

if [ -n "$admin_port" ] && grep -q BIT4I_ADMIN_PORT "$APP_DIR/server/server.js"; then
  [[ "$admin_port" =~ ^[0-9]+$ ]] || fail "BIT4I_ADMIN_PORT is not a number"
  tailscale serve --bg --https="$ADMIN_HTTPS_PORT" "http://127.0.0.1:$admin_port"
  host="${public#https://}"; host="${host%%/*}"
  echo "admin (tailnet only): https://$host:$ADMIN_HTTPS_PORT/admin"
else
  echo "admin: not published (the installed server has no admin listener, or BIT4I_ADMIN_PORT is unset)"
fi
