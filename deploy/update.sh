#!/usr/bin/env bash
# Gets the newest version of the game and starts it. All data stays.
# With a release, as in "deploy/update.sh v1.2.0", it gets that one instead. GitHub does this for every new release.
# If the new version does not start, or the web server in front of it, the old one comes back.
set -euo pipefail

# Starts everything and waits until it works. The web server is always remade, since a changed Caddyfile alone would
# not be noticed. With "&&", since Bash does not stop at errors where the caller looks at the result.
start_all() {
  docker compose up -d --wait --remove-orphans && docker compose up -d --wait --force-recreate --no-deps web
}

# In a function, so that Bash has read all of it before the update replaces this file.
main() {
  . "$(dirname "$0")/common.sh"
  require_root "$@"
  require_setup

  check_ports
  local code image web web_name target='@{upstream}'
  say 'Looking for the new version'
  git fetch --quiet --tags origin
  if [ $# -gt 0 ]; then
    [[ $1 =~ ^(v\.?)?[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'The tag of a release must look like 1.2.0 or v1.2.0.'
    target=refs/tags/$1
    git rev-parse --quiet --verify "$target^{commit}" > /dev/null || fail "There is no release $1."
    # Going back is refused, since an older version may not know what a newer one has saved.
    git merge-base --is-ancestor HEAD "$target" || fail "This server already has changes that are not in $1. Only a newer version can be put on it."
  fi
  code=$(git rev-parse HEAD)
  image=$(docker compose ps -q game | xargs -r docker inspect -f '{{.Image}}')
  # Docker forgets an image without a name as soon as the new one is built, even while it runs.
  if [ -n "$image" ]; then docker tag "$image" race-n-chase:before-update || image=; fi
  read -r web web_name <<< "$(docker compose ps -q web | xargs -r docker inspect -f '{{.Image}} {{.Config.Image}}')"
  if [ -n "$web" ]; then docker tag "$web" race-n-chase-web:before-update || web=; fi
  deploy/backup.sh before-update
  git merge --ff-only "$target"
  # The old version goes on running while this builds. --pull also brings security fixes for what the game runs on.
  if ! { build_game "$@" && docker compose pull --quiet web database && say 'Starting it' && start_all; }; then
    docker compose logs --tail 30 game web
    [ -n "$image" ] || fail 'The game does not start. The messages above say why.'
    say 'The new version does not work, so the old one comes back'
    git reset --quiet --keep "$code"
    docker tag race-n-chase:before-update race-n-chase
    if [ -n "$web" ]; then docker tag race-n-chase-web:before-update "$web_name"; fi
    start_all || fail 'The old version does not start either. The messages above say why.'
    fail 'The old version runs again. The messages above say what went wrong.'
  fi
  docker image prune -f > /dev/null
  say "Done. This is ${1:-$(git describe --tags --always)}, from $(git log -1 --format=%cd --date=format:'%d %B %Y, %H:%M')."
}
main "$@"
exit
