#!/usr/bin/env bash
# Sets up Race n Chase on a server with Ubuntu or Debian: deploy/setup.sh play.example.com
# Further addresses lead to the first: deploy/setup.sh example.com www.example.com
# Installs Docker, opens only the ports for the website and SSH, starts the game with https
# and saves the database every night. Safe to run again.
set -euo pipefail
. "$(dirname "$0")/common.sh"

# Without any, the ones from last time stay.
saved() { sed -n "s/^$1=//p" .env 2>/dev/null || true; }
if [ $# -eq 0 ]; then read -ra all <<< "$(saved DOMAIN) $(saved OTHER_DOMAINS | tr -d ',')"; else all=("${@,,}"); fi
require_root "${all[@]}"
[ ${#all[@]} -gt 0 ] || fail 'Say which address the game gets. For example: deploy/setup.sh play.example.com'
for name in "${all[@]}"; do
  [[ $name =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]] \
    || fail "\"$name\" is not an address like play.example.com. Leave out https:// and everything after the name."
done
domain=${all[0]}
others=("${all[@]:1}")

# shellcheck source=/dev/null
. /etc/os-release
case "${ID:-}" in
  ubuntu) codename=${UBUNTU_CODENAME:-$VERSION_CODENAME} ;;
  debian) codename=$VERSION_CODENAME ;;
  *) fail 'This script is for Ubuntu and Debian.' ;;
esac

install_packages() {
  export DEBIAN_FRONTEND=noninteractive
  say 'Installing what is needed'
  apt-get update -q
  apt-get install -qy ca-certificates curl git iproute2 openssl ufw unattended-upgrades
  # Installs security fixes for the system every day.
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades

  if ! docker compose version >/dev/null 2>&1; then
    # As described on https://docs.docker.com/engine/install/ubuntu/
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/$ID
Suites: $codename
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
    apt-get update -q
    apt-get install -qy docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  fi
  systemctl enable --now docker
}

# Building the game needs more memory for a moment than a small server has.
add_swap() {
  if [ -n "$(swapon --show --noheadings)" ] || [ "$(awk '/^MemTotal/ {print $2}' /proc/meminfo)" -gt 3500000 ]; then return; fi
  say 'Adding 2 GB of swap'
  if fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile; then
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  else
    rm -f /swapfile
    echo 'This server does not allow swap. Going on without it.'
  fi
}

set_firewall() {
  say 'Closing every port except SSH and the website'
  local port
  # Every port that SSH uses, and the one of this very login, so nobody is locked out.
  for port in 22 $(sshd -T 2>/dev/null | awk '$1 == "port" {print $2}') $(awk '{print $4}' <<< "${SSH_CONNECTION:-}"); do
    ufw allow "$port/tcp" > /dev/null
  done
  ufw allow 80/tcp > /dev/null
  ufw allow 443/tcp > /dev/null
  ufw --force enable
}

check_domain() {
  local domain=$1 here there
  there=$(getent ahosts "$domain" | awk '{print $1}' | sort -u) || true
  [ -n "$there" ] || fail "$domain does not lead anywhere yet. Add an A record with the address of this server where you got the domain, wait a few minutes and run this again."
  here=$(ip -o addr show scope global | awk '{sub("/.*", "", $4); print $4}')
  # One wrong address among them is enough, such as an AAAA record that still leads to the seller of the domain.
  if grep -qvxF "$here" <<< "$there"; then
    echo "Careful: $domain leads to $(xargs <<< "$there"), and this server has $(xargs <<< "$here")."
    echo 'That is fine if your provider translates addresses. Otherwise correct the A and AAAA records, or the certificate cannot be made.'
  fi
}

write_settings() {
  local password list invite_only
  # The web server wants a comma between them.
  list=$(printf ', %s' "${others[@]}")
  password=$(saved DB_PASSWORD)
  # Whoever has opened the server with deploy/visitors.sh wants it to stay open.
  invite_only=$(saved INVITE_ONLY)
  (umask 077 && cat > .env <<EOF
COMPOSE_FILE=compose.yaml:compose.server.yaml
DOMAIN=$domain
OTHER_DOMAINS=${list#, }
INVITE_ONLY=${invite_only:-yes}
DB_PASSWORD=${password:-$(openssl rand -hex 24)}
EOF
  )
}

save_every_night() {
  cat > /etc/systemd/system/race-n-chase-backup.service <<EOF
[Unit]
Description=Save the database of Race n Chase
Requires=docker.service
After=docker.service

[Service]
Type=oneshot
ExecStart="$PWD/deploy/backup.sh"
EOF
  cat > /etc/systemd/system/race-n-chase-backup.timer <<EOF
[Unit]
Description=Save the database of Race n Chase every night

[Timer]
OnCalendar=*-*-* 04:00
# Catches up after the server was off at that time.
Persistent=true

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable --now race-n-chase-backup.timer
}

wait_for_https() {
  local domain=$1 tries
  say "Waiting for the certificate of $domain"
  for tries in $(seq 40); do
    if curl -fsS -o /dev/null --max-time 5 "https://$domain" 2>/dev/null; then return; fi
    sleep 3
  done
  docker compose logs --tail 20 web
  fail "The game runs, but https://$domain does not answer after $((tries * 3)) seconds. The messages above say why. Often the A record is wrong, or the provider has a firewall of its own that must let ports 80 and 443 through. Then run this again."
}

install_packages
for name in "${all[@]}"; do check_domain "$name"; done
add_swap
set_firewall
write_settings
check_ports
say 'Building and starting the game. The first time takes a few minutes.'
{ build_game && docker compose up -d --wait; } || fail 'The game did not start. The messages above say why.'
save_every_night
deploy/backup.sh
wait_for_https "$domain"

say "Race n Chase is running at https://$domain"
if [ "$(in_database psql -U race -Atc 'SELECT count(*) FROM accounts WHERE admin')" = 0 ]; then
  docker compose exec -T game node server/admin.ts
fi
for name in "${others[@]}"; do wait_for_https "$name"; done
