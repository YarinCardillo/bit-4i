# Shared helpers, sourced by install.sh, funnel.sh and backup.sh. Reads systemd-style env files without running them.

# One default for the backup folder, so the installer, the timer and the script agree.
BACKUP_DIR_DEFAULT=/var/backups/bit4i

# env_value <file> <KEY>: the last KEY=value line, read the way systemd reads it: surrounding whitespace trimmed and one
# pair of wrapping quotes removed. Empty when unset. A backslash or an unbalanced quote is refused (status 1), because
# systemd would read those differently; the message names the key, never the value.
env_value() {
  local line value
  line="$(grep -E "^[[:space:]]*$2=" "$1" 2>/dev/null | tail -n1)" || true
  value="${line#*=}"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  case "$value" in
    *\\*) echo "$2 in $1 has a backslash, which this tool does not read like systemd" >&2; return 1 ;;
    \"*\"|\'*\') value="${value:1:${#value}-2}" ;;
    \"*|*\"|\'*|*\') echo "$2 in $1 has an unbalanced quote" >&2; return 1 ;;
  esac
  printf '%s' "$value"
}
