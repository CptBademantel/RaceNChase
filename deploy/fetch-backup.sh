#!/usr/bin/env bash
# Copies the newest backup from the server to this computer. Run it at home, not on the server:
# deploy/fetch-backup.sh root@play.example.com [FOLDER]
# Keeps the newest 14 in the folder. docs/backups.md shows how to run it every day.
set -euo pipefail

fail() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
server=${1:-}
folder=${2:-$HOME/race-n-chase-backups}
[ -n "$server" ] || fail 'Say which server, for example: deploy/fetch-backup.sh root@play.example.com'
[[ $server != -* ]] || fail 'The server comes first, for example root@play.example.com.'

# Sends one line with name, size and age in hours, and then the file. One connection asks for a password only once.
# shellcheck disable=SC2016 # The server fills these in.
send_newest='set -e
file=$(ls -t /var/backups/race-n-chase/*.dump | head -n 1)
echo "$(basename "$file") $(stat -c %s "$file") $(( ($(date +%s) - $(stat -c %Y "$file")) / 3600 ))"
cat "$file"'

umask 077
mkdir -p "$folder"
part=$(mktemp "$folder/.fetching-XXXXXX")
trap 'rm -f "$part" "$part.info"' EXIT
# shellcheck disable=SC2029
ssh "$server" "$send_newest" | { IFS= read -r info && printf '%s\n' "$info" > "$part.info" && cat > "$part"; } \
  || fail "No backup came from $server. Can this computer log in there with ssh, and has the server been set up with deploy/setup.sh?"
read -r name size hours < "$part.info"

[[ $name =~ ^[a-z0-9-]+\.dump$ ]] || fail "The server sent a file with an odd name: $name"
[ "$(wc -c < "$part" | tr -d ' ')" = "$size" ] && [ "$(head -c 5 "$part")" = PGDMP ] || fail 'The backup did not arrive whole. Nothing has been saved, so try again.'
mv "$part" "$folder/$name"

# The name ends with the time it was made, so the newest is the last one once the kind in front is cut off.
for old in "$folder"/*.dump; do
  base=${old##*/}
  printf '%s %s\n' "$(printf '%s' "$base" | grep -oE '[0-9]{4}(-[0-9]{2}){2}-[0-9]{6}\.dump$' || echo 0)" "$base"
done | sort -r | tail -n +15 | while read -r _ base; do rm -- "$folder/$base"; done

echo "Saved $folder/$name"
[ "$hours" -lt 48 ] || fail "The newest backup on the server is $((hours / 24)) days old, so the nightly backup no longer works. Run \"systemctl status race-n-chase-backup\" there."
