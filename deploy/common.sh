# shellcheck shell=bash
# Shared by the scripts in this folder.
cd "$(dirname "${BASH_SOURCE[0]}")/.."

BACKUPS=/var/backups/race-n-chase

say() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
require_root() { [ "$(id -u)" -eq 0 ] || fail "Run this as root: sudo $0 $*"; }
require_setup() { [ -f .env ] || fail 'Run deploy/setup.sh first.'; }
in_database() { docker compose exec -T database "$@"; }
