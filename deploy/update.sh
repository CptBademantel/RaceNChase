#!/usr/bin/env bash
# Gets the newest version of the game and starts it. All data stays.
# If the new version does not start, the old one comes back.
set -euo pipefail

# In a function, so that Bash has read all of it before the update replaces this file.
main() {
  . "$(dirname "$0")/common.sh"
  require_root "$@"
  require_setup

  check_ports
  local code image
  code=$(git rev-parse HEAD)
  image=$(docker compose ps -q game | xargs -r docker inspect -f '{{.Image}}')
  deploy/backup.sh before-update
  say 'Getting the newest version'
  git pull --ff-only
  # The old version goes on running while this builds. --pull also brings security fixes for what the game runs on.
  if ! { docker compose build --pull && docker compose pull --quiet web database && say 'Starting it' && docker compose up -d --wait --remove-orphans; }; then
    docker compose logs --tail 30 game
    [ -n "$image" ] || fail 'The game does not start. The messages above say why.'
    say 'The new version does not work, so the old one comes back'
    git reset --quiet --keep "$code"
    docker tag "$image" race-n-chase
    docker compose up -d --wait
    fail 'The old version runs again. The messages above say what went wrong.'
  fi
  # Remakes it, since a changed Caddyfile alone would not be noticed.
  docker compose up -d --force-recreate --no-deps web
  docker image prune -f > /dev/null
  say "Done. This version is from $(git log -1 --format=%cd --date=format:'%d %B %Y, %H:%M')."
}
main "$@"
exit
