#!/usr/bin/env bash
# Close the server to everything but the tailnet:
#   ufw: deny incoming, allow outgoing, allow everything in on the Tailscale interface,
#        and the Tailscale UDP port so peers can connect directly instead of through a relay;
#   sshd: no root login (keys stay the only way in, and SSH is then reachable only from the tailnet).
# Run as root on the server, from a session over the tailnet; keep it open and test a new login before closing it.
# Idempotent.
set -euo pipefail

TAILSCALE_IF="${BIT4I_TAILSCALE_IF:-tailscale0}"
TAILSCALE_UDP_PORT=41641
SSHD_DROPIN="${BIT4I_SSHD_DROPIN:-/etc/ssh/sshd_config.d/10-bit4i.conf}"

fail() { echo "harden: $1" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail "run as root"
ip link show "$TAILSCALE_IF" > /dev/null 2>&1 || fail "no $TAILSCALE_IF interface: bring Tailscale up first, or the firewall would lock you out"

# sshd keeps the first value it reads, and sshd_config includes sshd_config.d/*.conf first, in name order.
printf "PermitRootLogin no\n" > "$SSHD_DROPIN"
chmod 644 "$SSHD_DROPIN"
sshd -t || fail "sshd refuses its configuration"
sshd -T | grep -x "permitrootlogin no" > /dev/null || fail "PermitRootLogin is not no after the change"
systemctl reload ssh

ufw default deny incoming
ufw default allow outgoing
ufw allow in on "$TAILSCALE_IF"
ufw allow "$TAILSCALE_UDP_PORT/udp"
ufw --force enable
ufw status verbose
