#!/bin/sh
# SPDX-FileCopyrightText: 2026 The Olvos Authors
# SPDX-License-Identifier: AGPL-3.0-only
# One-command Olvos install for a Linux server (any VPS: Hetzner, DigitalOcean, Linode, OVH, …) with
# your own domain and automatic HTTPS.
#
#   curl -fsSL https://raw.githubusercontent.com/olvos-app/olvos/main/deploy/install.sh | sh
#
# Before running: point your domain's DNS (an A record) at this server. The script installs Docker if
# needed, generates a password, writes ~/olvos and starts Olvos behind Caddy. Re-running it updates.
#
# Without a person to ask (cloud-init, a script): set OLVOS_DOMAIN. OLVOS_DIR chooses another folder.
set -eu

REPO_RAW="${OLVOS_REPO_RAW:-https://raw.githubusercontent.com/olvos-app/olvos/main}"
DIR="${OLVOS_DIR:-${HOME:-/root}/olvos}"

say() { printf '\n\033[1m%s\033[0m\n' "$1"; }

if ! command -v docker >/dev/null 2>&1; then
  say "Installing Docker…"
  curl -fsSL https://get.docker.com | sh
fi
COMPOSE="docker compose"
$COMPOSE version >/dev/null 2>&1 || { echo "Docker Compose v2 is required (docker compose)."; exit 1; }
[ "$(id -u)" = "0" ] || { docker info >/dev/null 2>&1 || COMPOSE="sudo docker compose"; }

mkdir -p "$DIR"
cd "$DIR"
curl -fsSL "$REPO_RAW/deploy/vps/docker-compose.yml" -o docker-compose.yml
curl -fsSL "$REPO_RAW/deploy/vps/Caddyfile" -o Caddyfile

if [ ! -f .env ]; then
  DOMAIN="${OLVOS_DOMAIN:-}"
  if [ -z "$DOMAIN" ]; then
    printf 'Domain for Olvos (e.g. olvos.example.com): '
    read -r DOMAIN </dev/tty || { echo; echo "Set OLVOS_DOMAIN to run this without a terminal."; exit 1; }
  fi
  case "$DOMAIN" in
    '' | *[!A-Za-z0-9.-]* | *example.com) echo "A domain of your own is required for HTTPS, such as olvos.your-domain.com."; exit 1 ;;
  esac
  PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | head -c 24)"
  umask 077
  printf 'OLVOS_DOMAIN=%s\nOLVOS_PASSWORD=%s\n' "$DOMAIN" "$PASSWORD" > .env
  # With nobody at a terminal the output goes to a log, where a password doesn't belong.
  if [ -n "${OLVOS_DOMAIN:-}" ]; then
    say "Your Olvos password is in $DIR/.env"
  else
    say "Your Olvos password (also saved in $DIR/.env): $PASSWORD"
  fi
fi

say "Starting Olvos…"
$COMPOSE pull
$COMPOSE up -d
DOMAIN="$(sed -n 's/^OLVOS_DOMAIN=//p' .env)"
say "Done. Open https://$DOMAIN (the first visit may take a minute while the certificate is issued)."
echo "Update later with: cd $DIR && $COMPOSE pull && $COMPOSE up -d"
