#!/bin/sh
# SPDX-FileCopyrightText: 2026 The Olvos Authors
# SPDX-License-Identifier: AGPL-3.0-only
# One-command Olvos install on a machine of your own: a computer, a home server, a NAS or a VPS.
#
#   curl -fsSL https://raw.githubusercontent.com/olvos-app/olvos/main/deploy/install.sh | sh
#
# It asks how you want to open Olvos, writes ~/olvos with a generated password, and starts it. Run it again to update.
#
# Without a person to ask (cloud-init, a script), set OLVOS_SETUP to one of:
#   computer    only this computer
#   network     every device on your home network
#   tailscale   your own devices anywhere, through Tailscale (TS_AUTHKEY signs in without a link)
#   cloudflare  your domain through a Cloudflare Tunnel (OLVOS_DOMAIN and CLOUDFLARE_TUNNEL_TOKEN)
#   server      your domain pointed at this server, with automatic HTTPS (OLVOS_DOMAIN; the default when it is set)
# OLVOS_DIR chooses another folder.
set -eu

REPO_RAW="${OLVOS_REPO_RAW:-https://raw.githubusercontent.com/olvos-app/olvos/main}"
DIR="${OLVOS_DIR:-${HOME:-/root}/olvos}"
ASKED=''

say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
stop() {
  echo "$1" >&2
  exit 1
}
# ask <question> <what to set instead>: the answer lands in $REPLY.
ask() {
  printf '%s' "$1"
  read -r REPLY </dev/tty || stop "
Set $2 to run this without a terminal."
  ASKED=yes
}
fetch() { curl -fsSL "$REPO_RAW/$1" -o "$2"; }
setting() { [ ! -f .env ] || sed -n "s/^$1=//p" .env | tail -1; }
# put <name> <value>: replaces the line in .env, keeping every other setting.
put() {
  { grep -v "^$1=" .env || true; printf '%s=%s\n' "$1" "$2"; } > .env.new
  mv .env.new .env
}

if ! command -v docker >/dev/null 2>&1; then
  [ "$(uname -s)" = Linux ] || stop 'Install Docker Desktop first (https://docs.docker.com/get-started/get-docker/), start it, and run this again.'
  say 'Installing Docker…'
  curl -fsSL https://get.docker.com | sh
fi
COMPOSE='docker compose'
$COMPOSE version >/dev/null 2>&1 || stop 'Docker Compose v2 is required (docker compose).'
[ "$(id -u)" = 0 ] || docker info >/dev/null 2>&1 || {
  [ "$(uname -s)" = Linux ] || stop 'Docker is installed but not running. Start it and run this again.'
  COMPOSE='sudo docker compose'
}

mkdir -p "$DIR"
cd "$DIR"
umask 077

SETUP="${OLVOS_SETUP:-$(setting OLVOS_SETUP)}"
if [ -z "$SETUP" ] && [ -n "${OLVOS_DOMAIN:-$(setting OLVOS_DOMAIN)}" ]; then SETUP=server; fi
if [ -z "$SETUP" ]; then
  cat <<'MENU'

Where do you want to open Olvos?
  1  On this computer only
  2  On every device at home
  3  On my own devices, anywhere (Tailscale: free, private, no domain)
  4  At my own domain, from home (Cloudflare Tunnel)
  5  At my own domain, on this server (automatic HTTPS)
MENU
  ask 'Choose 1 to 5: ' OLVOS_SETUP
  case "$REPLY" in
    1) SETUP=computer ;;
    2) SETUP=network ;;
    3) SETUP=tailscale ;;
    4) SETUP=cloudflare ;;
    5) SETUP=server ;;
    *) stop 'Run it again and choose a number from 1 to 5.' ;;
  esac
fi

case "$SETUP" in
  computer | network) FILE=docker-compose.yml ;;
  tailscale) FILE=deploy/tailscale/docker-compose.yml ;;
  cloudflare) FILE=deploy/cloudflare-tunnel/docker-compose.yml ;;
  server) FILE=deploy/vps/docker-compose.yml ;;
  *) stop "OLVOS_SETUP is '$SETUP'. Use computer, network, tailscale, cloudflare or server." ;;
esac

[ -f .env ] || : > .env

# A domain of the person's own, from OLVOS_DOMAIN or by asking, into $DOMAIN.
own_domain() {
  DOMAIN="${OLVOS_DOMAIN:-$(setting OLVOS_DOMAIN)}"
  if [ -z "$DOMAIN" ]; then
    ask 'Domain for Olvos (e.g. olvos.example.com): ' OLVOS_DOMAIN
    DOMAIN="$REPLY"
  fi
  case "$DOMAIN" in
    '' | *[!A-Za-z0-9.-]* | *example.com) stop 'A domain of your own is required for HTTPS, such as olvos.your-domain.com.' ;;
  esac
}

NEW_PASSWORD=''
if [ "$SETUP" != computer ] && [ -z "$(setting OLVOS_PASSWORD)" ]; then
  NEW_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | head -c 24)"
  put OLVOS_PASSWORD "$NEW_PASSWORD"
fi

case "$SETUP" in
  computer)
    put OLVOS_URL http://127.0.0.1:5173
    put OLVOS_LISTEN 127.0.0.1
    ;;
  network)
    ADDRESS="${OLVOS_ADDRESS:-$(setting OLVOS_ADDRESS)}"
    if [ -z "$ADDRESS" ]; then
      ADDRESS="$( (hostname -I 2>/dev/null || ipconfig getifaddr en0 2>/dev/null || true) | awk '{print $1}')"
    fi
    [ -n "$ADDRESS" ] || stop "This machine's address on your network could not be read. Set OLVOS_ADDRESS, such as 192.168.1.10."
    # An address chosen by hand is kept for the next run, which updates Olvos.
    [ -z "${OLVOS_ADDRESS:-}" ] || put OLVOS_ADDRESS "$OLVOS_ADDRESS"
    put OLVOS_URL "http://$ADDRESS:5173"
    put OLVOS_LISTEN 0.0.0.0
    ;;
  cloudflare)
    own_domain
    TOKEN="${CLOUDFLARE_TUNNEL_TOKEN:-$(setting CLOUDFLARE_TUNNEL_TOKEN)}"
    if [ -z "$TOKEN" ]; then
      echo 'In Cloudflare: Zero Trust → Networks → Tunnels → Create a tunnel. Give it the public hostname'
      echo "$DOMAIN with the service http://olvos:5173, then copy its token."
      ask 'Tunnel token: ' CLOUDFLARE_TUNNEL_TOKEN
      TOKEN="$REPLY"
    fi
    case "$TOKEN" in '' | *[!A-Za-z0-9+/=_-]*) stop "That doesn't look like a tunnel token: it is one long word." ;; esac
    put OLVOS_DOMAIN "$DOMAIN"
    put OLVOS_URL "https://$DOMAIN"
    put CLOUDFLARE_TUNNEL_TOKEN "$TOKEN"
    ;;
  server)
    own_domain
    put OLVOS_DOMAIN "$DOMAIN"
    fetch deploy/vps/Caddyfile Caddyfile
    ;;
  tailscale)
    [ -z "${TS_AUTHKEY:-}" ] || put TS_AUTHKEY "$TS_AUTHKEY"
    # The compose file asks for an address before Tailscale has given one.
    [ -n "$(setting OLVOS_URL)" ] || put OLVOS_URL https://olvos.invalid
    ;;
esac
put OLVOS_SETUP "$SETUP"
fetch "$FILE" docker-compose.yml

say 'Starting Olvos…'
$COMPOSE pull

if [ "$SETUP" = tailscale ]; then
  $COMPOSE up -d tailscale
  status() { $COMPOSE exec -T tailscale tailscale status --json --peers=false 2>/dev/null || true; }
  SHOWN='' NAME='' TRIES=0
  while [ -z "$NAME" ]; do
    STATUS="$(status)"
    if printf '%s' "$STATUS" | grep -q '"BackendState": "Running"'; then
      NAME="$(printf '%s\n' "$STATUS" | sed -n 's/.*"DNSName": "\(.*\)\.".*/\1/p' | head -1)"
    else
      LINK="$(printf '%s\n' "$STATUS" | sed -n 's/.*"AuthURL": "\(https:[^"]*\)".*/\1/p' | head -1)"
      if [ -n "$LINK" ] && [ "$LINK" != "$SHOWN" ]; then
        say "Open this link and sign in to Tailscale (a free account is enough): $LINK"
        SHOWN="$LINK"
      fi
    fi
    [ -z "$NAME" ] || break
    TRIES=$((TRIES + 1))
    [ "$TRIES" -lt "${OLVOS_WAIT:-300}" ] || stop 'Tailscale is not signed in yet. Run this again to get a new link.'
    sleep 2
  done
  put OLVOS_URL "https://$NAME"
  if ! printf '%s\n' "$STATUS" | grep -A1 '"CertDomains": \[' | grep -q '\.ts\.net'; then
    say 'One switch to turn on: at https://console.tailscale.com/admin/dns, under HTTPS Certificates, choose Enable HTTPS.'
  fi
fi

$COMPOSE up -d --remove-orphans

ADDRESS="$(setting OLVOS_URL)"
[ "$SETUP" != server ] || ADDRESS="https://$DOMAIN"
if [ -n "$NEW_PASSWORD" ]; then
  # With nobody at a terminal the output goes to a log, where a password doesn't belong.
  if [ -n "$ASKED" ]; then
    say "Your Olvos password (also saved in $DIR/.env): $NEW_PASSWORD"
  else
    say "Your Olvos password is in $DIR/.env"
  fi
fi
say "Done. Open $ADDRESS"
case "$SETUP" in
  server) echo 'The first visit may take a minute while the certificate is issued.' ;;
  tailscale) echo 'Install Tailscale on your phone too, with the same account. The first visit may take a minute.' ;;
esac
echo "Update later by running this again, or with: cd $DIR && $COMPOSE pull && $COMPOSE up -d"
