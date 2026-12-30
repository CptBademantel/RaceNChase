#!/usr/bin/env bash
# Sets up Race n Chase on Arch Linux or macOS: installs Docker if it is
# missing, then builds and starts the game. Safe to run again, for example
# after pulling a new version.
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nSetup stopped: %s\n' "$*" >&2; exit 1; }

as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}

DOCKER=(docker)

setup_arch() {
  local missing=() package
  for package in docker docker-compose docker-buildx; do
    pacman -T "$package" >/dev/null || missing+=("$package")
  done
  if [ ${#missing[@]} -gt 0 ]; then
    say "Installing ${missing[*]}"
    as_root pacman -S --needed "${missing[@]}" \
      || fail 'pacman could not install Docker. Update the system with "sudo pacman -Syu", then run this again.'
  fi
  if ! systemctl is-active --quiet docker.service; then
    say 'Starting Docker, now and at every boot'
    as_root systemctl enable --now docker.service \
      || fail 'Docker did not start. If the kernel was just updated, restart the computer and run this again.'
  fi
  # Joining the docker group gives an account full control of the machine, so
  # use sudo instead unless this account already has access.
  if ! docker info >/dev/null 2>&1; then DOCKER=(as_root docker); fi
}

setup_mac() {
  # Docker Desktop puts its command here before the first start adds it to the PATH.
  export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin"
  if ! command -v docker >/dev/null; then
    command -v brew >/dev/null \
      || fail 'Install Docker Desktop from https://docs.docker.com/desktop/setup/install/mac-install/, then run this again.'
    say 'Installing Docker Desktop'
    brew install --cask docker-desktop
  fi
  if ! docker info >/dev/null 2>&1; then
    [ -d /Applications/Docker.app ] || fail 'Docker is installed but not running. Start it, then run this again.'
    say 'Starting Docker Desktop. This can take a few minutes. Accept its terms if a window asks for it.'
    open -a Docker
    local tries=0
    until docker info >/dev/null 2>&1; do
      tries=$((tries + 1))
      [ "$tries" -le 100 ] || fail 'Docker Desktop is not ready yet. Finish its setup window, then run this again.'
      sleep 3
      echo "  Waiting for Docker Desktop, $((tries * 3)) seconds so far"
    done
  fi
}

network_address() {
  if [ "$(uname -s)" = Darwin ]; then
    local device
    device=$(route -n get default 2>/dev/null | awk '/interface:/ {print $2}') || return 0
    if [ -n "$device" ]; then ipconfig getifaddr "$device" || true; fi
  else
    ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true
  fi
}

case "$(uname -s)" in
  Darwin) setup_mac ;;
  Linux)
    if command -v pacman >/dev/null; then
      setup_arch
    elif ! docker info >/dev/null 2>&1; then
      fail 'This script installs Docker only on Arch and macOS. Install and start Docker yourself, then run this again.'
    fi
    ;;
  *) fail 'Use setup.bat on Windows.' ;;
esac

"${DOCKER[@]}" compose version >/dev/null 2>&1 || fail 'Docker Compose is missing. Install it, then run this again.'

say 'Building and starting the game. The first time takes a few minutes.'
version=$(git describe --tags --always 2>/dev/null || true)
{ "${DOCKER[@]}" compose build --build-arg VERSION="$version" && "${DOCKER[@]}" compose up -d --wait; } || fail 'The game did not start. The message above says why.'

port=$("${DOCKER[@]}" compose port game 3000 | sed -n '1s/.*://p')
address=$(network_address)
say 'Race n Chase is running'
echo "  On this machine:  http://localhost:$port"
if [ -n "$address" ]; then echo "  On your network:  http://$address:$port"; fi
echo '  To stop it, run "docker compose down" in this folder. Saved races are kept.'
