#!/usr/bin/env bash
# Saves the whole database to a file. Runs every night, and before every update.
# Keeps the newest 14 of each kind.
set -euo pipefail
. "$(dirname "$0")/common.sh"
require_root "$@"
require_setup

kind=${1:-daily}
[[ $kind =~ ^[a-z-]+$ ]] || fail 'The kind of backup can only have small letters.'
file="$BACKUPS/$kind-$(date +%Y-%m-%d-%H%M%S).dump"
install -d -m 700 "$BACKUPS"
umask 077
trap 'rm -f "$file.part"' EXIT
in_database pg_dump -U race -Fc race > "$file.part"
# Reads the table of contents, which fails for a file that was cut off early.
in_database pg_restore --list < "$file.part" > /dev/null
mv "$file.part" "$file"

find "$BACKUPS" -name "$kind-*.dump" | sort -r | tail -n +15 | xargs -r rm --
echo "Saved $file ($(du -h "$file" | cut -f1))"
