# shellcheck shell=bash
# Shared by the scripts in this folder.
cd "$(dirname "${BASH_SOURCE[0]}")/.."

BACKUPS=/var/backups/race-n-chase

say() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
require_root() { [ "$(id -u)" -eq 0 ] || fail "Run this as root: sudo $0 $*"; }
require_setup() { [ -f .env ] || fail 'Run deploy/setup.sh first.'; }

# The website needs both ports for itself, also when the other program takes them on one address only.
check_ports() {
  local taken programs
  taken=$(ss -Hltnp '( sport = :80 or sport = :443 )')
  # Its own web server may be running already.
  if [ -n "$(docker compose ps -q --status running web)" ]; then taken=$(grep -v '(("caddy",' <<< "$taken" || true); fi
  [ -n "$taken" ] || return 0
  programs=$(grep -oP '\(\("\K[^"]+' <<< "$taken" | sort -u | paste -sd ' ')
  fail "Another program already uses port 80 or 443, which the website needs: ${programs:-unknown}
$(awk '{print "  " $4 "  " $6}' <<< "$taken")
Stop or remove it, then run this again. For nginx or Apache that is \"apt remove nginx apache2\". \"docker-proxy\" means another container, which \"docker ps\" shows."
}

# Which version this is goes into the game: the release, or the last release and the changes since then.
build_game() { docker compose build --build-arg VERSION="${1:-$(git describe --tags --always)}" --pull; }

in_database() { docker compose exec -T database "$@"; }
