#!/usr/bin/env bash
# Decides who can play on this server:
#   deploy/visitors.sh everyone   opens it for everybody. Asks for the imprint first, if there is none yet.
#   deploy/visitors.sh invited    lets in only people with an account, and new accounts need an invite again.
#   deploy/visitors.sh imprint    asks for the imprint again and changes nothing else.
# Everything stays as it is until the end, and nothing that players have saved is lost.
set -euo pipefail
. "$(dirname "$0")/common.sh"
require_root "$@"
require_setup

# On the server only, since everybody can read the repository. Git ignores it.
imprint=operator.env

ask() {
  local answer
  read -rp "$1: " answer || true
  # Spaces around it are typing errors.
  sed 's/^[[:space:]]*//; s/[[:space:]]*$//' <<< "$answer"
}

write_imprint() {
  local name address email hoster
  echo 'The imprint shows who runs this server. Every visitor can read it.'
  name=$(ask 'Your full name')
  address=$(ask 'Your address, with commas between the lines, as in "Musterweg 1, 12345 Musterstadt"')
  email=$(ask 'Your email address')
  hoster=$(ask 'The company this server is rented from, or nothing if it is your own machine')
  [ -n "$name" ] && [ -n "$address" ] || fail 'The imprint needs a name and an address.'
  [[ $email =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]] || fail "\"$email\" is not an email address."
  (umask 077 && cat > "$imprint" <<EOF
OPERATOR_NAME=$name
OPERATOR_ADDRESS=$address
OPERATOR_EMAIL=$email
OPERATOR_HOSTER=$hoster
EOF
  )
}

let_in() {
  sed -i '/^INVITE_ONLY=/d' .env
  echo "INVITE_ONLY=$1" >> .env
}

restart_game() {
  say 'Starting the game with it. Races go on where they were.'
  docker compose up -d --wait game || fail 'The game does not start. "docker compose logs game" says why.'
}

address="https://$(sed -n 's/^DOMAIN=//p' .env)"
case "${1:-}" in
  everyone)
    [ -f "$imprint" ] || write_imprint
    let_in no
    restart_game
    say "Everybody can play at $address now. Read $address/imprint and $address/privacy, and correct them if something is wrong."
    ;;
  invited)
    let_in yes
    restart_game
    say "Only people with an account get in at $address now."
    ;;
  imprint)
    write_imprint
    restart_game
    say "The imprint is at $address/imprint"
    ;;
  *) fail 'Say who can play: deploy/visitors.sh everyone, or deploy/visitors.sh invited. To change the imprint: deploy/visitors.sh imprint' ;;
esac
