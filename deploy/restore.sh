#!/usr/bin/env bash
# Puts a backup back: deploy/restore.sh /var/backups/race-n-chase/daily-....dump
# What is in the game now is saved first.
set -euo pipefail
file=$([ $# -eq 1 ] && realpath -- "$1" || true)
. "$(dirname "$0")/common.sh"
require_root "$@"
require_setup
if [ -z "$file" ]; then
  echo 'Which backup? Give the name of one of these files:'
  find "$BACKUPS" -name '*.dump' 2>/dev/null | sort
  exit 1
fi
[ -f "$file" ] || fail "There is no file $file."

on_server() { in_database psql -q -U race -d postgres -v ON_ERROR_STOP=1 "$@"; }

# Fills a second database first. If the file is broken, the game goes on as it was.
say 'Reading the backup'
on_server -c 'DROP DATABASE IF EXISTS restored' -c 'CREATE DATABASE restored'
in_database pg_restore -U race -d restored --no-owner --exit-on-error < "$file" \
  || { on_server -c 'DROP DATABASE restored'; fail 'This backup cannot be read. Nothing has changed.'; }

say 'Saving what is there now'
docker compose stop game
trap 'docker compose up -d --wait' EXIT
deploy/backup.sh before-restore
say 'Switching over'
on_server -c 'DROP DATABASE race WITH (FORCE)' -c 'ALTER DATABASE restored RENAME TO race'
trap - EXIT
docker compose up -d --wait
say 'Done. The game runs with the data from the backup.'
