#!/bin/sh
# Starts GoToSocial, the ActivityPub server the Mastodon bot posts from. Only
# runs when the "mastodon" Compose profile is on (see .env.example).
#
#   1. Works out the server's host and protocol:
#        host     SOCIAL_HOST, else the first entry of DOMAINS, else localhost
#        protocol https when DOMAINS is set (TLS on), http otherwise
#   2. Starts the server.
#   3. Once it answers, creates and confirms the bot's account if it doesn't
#      exist yet (GoToSocial can only create accounts after its first start).
#      Needs MASTODON_BOT_EMAIL and MASTODON_BOT_PASSWORD.
#
# The host becomes part of every account and post ID that other servers
# store, so it can't be changed once the server has federated. Set
# SOCIAL_HOST explicitly before turning this on for real.

set -eu

GTS=/gotosocial/gotosocial
log() { echo "[gotosocial] $*"; }

primary="${DOMAINS:-}"
primary="${primary%%,*}"
GTS_HOST="${SOCIAL_HOST:-${primary:-localhost}}"
if [ -n "${DOMAINS:-}" ]; then GTS_PROTOCOL=https; else GTS_PROTOCOL=http; fi
export GTS_HOST GTS_PROTOCOL
log "host $GTS_HOST, protocol $GTS_PROTOCOL"

"$GTS" server start &
server=$!
trap 'kill -TERM "$server" 2>/dev/null' TERM INT

create_account() {
  username="${MASTODON_BOT_USERNAME:-top25}"
  if [ -z "${MASTODON_BOT_EMAIL:-}" ] || [ -z "${MASTODON_BOT_PASSWORD:-}" ]; then
    log "MASTODON_BOT_EMAIL or MASTODON_BOT_PASSWORD is empty; not creating the bot's account"
    return 0
  fi

  until wget -q -O /dev/null "http://127.0.0.1:${GTS_PORT:-8080}/nodeinfo/2.0"; do
    kill -0 "$server" 2>/dev/null || return 0   # the server exited; nothing to do
    sleep 2
  done

  # The list prints a table with the username in the first column.
  if "$GTS" admin account list 2>/dev/null | awk '{print $1}' | grep -qx "$username"; then
    log "account @$username exists"
  elif out=$("$GTS" admin account create --username "$username" \
               --email "$MASTODON_BOT_EMAIL" --password "$MASTODON_BOT_PASSWORD" 2>&1) \
       && out=$("$GTS" admin account confirm --username "$username" 2>&1); then
    log "created account @$username"
  else
    # GoToSocial's own reason, minus its startup noise.
    printf '%s\n' "$out" | grep -iE 'error|fail|insecure|password|email' | tail -n 5 | while IFS= read -r line; do log "  $line"; done
    log "ERROR: creating @$username failed (reason above). Is MASTODON_BOT_PASSWORD long enough? Try by hand:"
    log "  docker compose exec gotosocial /gotosocial/gotosocial admin account create --username $username --email ... --password ..."
  fi
}

create_account

# Wait for the server; a signal interrupts wait, so wait again for it to exit.
status=0
wait "$server" || status=$?
if kill -0 "$server" 2>/dev/null; then wait "$server" || status=$?; fi
exit "$status"
