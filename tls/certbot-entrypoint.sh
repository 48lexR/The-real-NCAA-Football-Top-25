#!/bin/sh
# Obtains and renews the site's Let's Encrypt certificate, and publishes it to
# the proxy as /certs/fullchain.pem and /certs/privkey.pem.
#
#   1. If /certs has no certificate yet, write a temporary self-signed one so
#      nginx can start (it can't serve HTTPS without one, and Let's Encrypt
#      can't validate the domain until nginx is answering on port 80).
#   2. Wait until the proxy serves the ACME challenge directory on port 80.
#   3. Ask Let's Encrypt for a certificate, or keep the existing one if it is
#      not due for renewal. Copy it into /certs.
#   4. Check for renewal every RENEW_INTERVAL seconds, forever.
#
# The proxy watches /certs and reloads nginx when the files change, so this
# container never needs access to the Docker socket.
#
# With DOMAINS empty, TLS is off (local development): this container does
# nothing but report healthy, and the proxy serves plain HTTP.
#
# Settings (environment):
#   DOMAINS             optional  comma-separated; the first names the certificate.
#                                 Empty = TLS off.
#   LETSENCRYPT_EMAIL   required with DOMAINS  expiry and account notices
#   LETSENCRYPT_STAGING optional  1 = untrusted test certificates (no rate limits)
#   ACME_SERVER         optional  a different ACME directory URL (used for testing)
#   PROXY_URL           optional  how to reach the proxy's port 80 (default http://proxy)
#   RENEW_INTERVAL      optional  seconds between renewal checks (default 43200 = 12h)

set -eu

DOMAINS="${DOMAINS:-}"
LETSENCRYPT_EMAIL="${LETSENCRYPT_EMAIL:-}"
STAGING="${LETSENCRYPT_STAGING:-0}"
PROXY_URL="${PROXY_URL:-http://proxy}"
RENEW_INTERVAL="${RENEW_INTERVAL:-43200}"

log() { echo "[certbot] $(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }

# Idles until stopped. Exiting would make Docker restart this container.
idle() {
  trap 'exit 0' TERM INT
  while :; do sleep 3600 & wait $!; done
}

if [ -z "$DOMAINS" ]; then
  log "DOMAINS is empty: TLS is off, nothing to do"
  touch /tmp/ready  # healthcheck: the proxy may start now
  idle
fi

WEBROOT=/var/www/certbot
CERTS=/certs
CONFIGURED=1
if [ -z "$LETSENCRYPT_EMAIL" ]; then
  # Don't crash-loop: the proxy waits for this container, so the whole site
  # would stay down. Serve the temporary certificate and say what's missing.
  CONFIGURED=0
fi
PRIMARY="${DOMAINS%%,*}"
LIVE="/etc/letsencrypt/live/$PRIMARY"
REQUEST_FILE=/etc/letsencrypt/.requested   # what the current certificate was requested with

# Copies the certificate into /certs. Writes to temporary names and renames,
# so the proxy never sees a half-written pair. The key goes in last-but-one
# and fullchain.pem last: the proxy watches fullchain.pem.
publish() {
  cp -L "$LIVE/privkey.pem" "$CERTS/.privkey.pem.new"
  cp -L "$LIVE/fullchain.pem" "$CERTS/.fullchain.pem.new"
  chmod 600 "$CERTS/.privkey.pem.new"
  mv -f "$CERTS/.privkey.pem.new" "$CERTS/privkey.pem"
  mv -f "$CERTS/.fullchain.pem.new" "$CERTS/fullchain.pem"
  log "published certificate for $DOMAINS: $(openssl x509 -in "$CERTS/fullchain.pem" -noout -issuer -enddate | tr '\n' ' ')"
}

# --- 1. temporary certificate --------------------------------------------------
mkdir -p "$WEBROOT/.well-known/acme-challenge" "$CERTS"
if [ ! -s "$CERTS/fullchain.pem" ] || [ ! -s "$CERTS/privkey.pem" ]; then
  if [ -s "$LIVE/fullchain.pem" ]; then
    publish  # the certs volume was recreated but Let's Encrypt state survived
  else
    log "no certificate yet; writing a temporary self-signed one for $PRIMARY"
    openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj "/CN=$PRIMARY" \
      -keyout "$CERTS/.privkey.pem.new" -out "$CERTS/.fullchain.pem.new" 2>/dev/null
    chmod 600 "$CERTS/.privkey.pem.new"
    mv -f "$CERTS/.privkey.pem.new" "$CERTS/privkey.pem"
    mv -f "$CERTS/.fullchain.pem.new" "$CERTS/fullchain.pem"
  fi
fi
touch /tmp/ready  # healthcheck: the proxy may start now

if [ "$CONFIGURED" = 0 ]; then
  log "ERROR: DOMAINS is set but LETSENCRYPT_EMAIL is not (see .env.example)."
  log "Serving a temporary self-signed certificate until it is; then restart this container."
  idle
fi

# --- 2. wait for the proxy ----------------------------------------------------
# A file written here must come back through the proxy on port 80, or Let's
# Encrypt's validation would fail too (and count against the rate limits).
probe="probe-$$"
echo "$probe" > "$WEBROOT/.well-known/acme-challenge/$probe"
until [ "$(wget -qO- -T 5 "$PROXY_URL/.well-known/acme-challenge/$probe" 2>/dev/null)" = "$probe" ]; do
  log "waiting for the proxy to serve $PROXY_URL/.well-known/acme-challenge/ ..."
  sleep 5
done
rm -f "$WEBROOT/.well-known/acme-challenge/$probe"
log "proxy is serving the challenge directory"

# --- 3. obtain or keep --------------------------------------------------------
set --
[ "$STAGING" = "1" ] && set -- "$@" --staging
[ -n "${ACME_SERVER:-}" ] && set -- "$@" --server "$ACME_SERVER"
for d in $(echo "$DOMAINS" | tr ',' ' '); do set -- "$@" -d "$d"; done

# If the domains or the server (staging vs. production) changed since the
# current certificate was requested, get a new one now instead of waiting
# for it to come due.
wanted="domains=$DOMAINS staging=$STAGING server=${ACME_SERVER:-default}"
force=""
if [ -s "$LIVE/fullchain.pem" ] && [ "$(cat "$REQUEST_FILE" 2>/dev/null)" != "$wanted" ]; then
  log "settings changed since the last certificate ($(cat "$REQUEST_FILE" 2>/dev/null || echo unknown)); requesting a new one"
  force="--force-renewal"
fi

obtain() {
  # --keep-until-expiring: an existing certificate is reused until it is due
  # (within 30 days of expiry), so restarts don't use up rate limits.
  certbot certonly --webroot -w "$WEBROOT" --cert-name "$PRIMARY" \
    --email "$LETSENCRYPT_EMAIL" --agree-tos --no-eff-email --non-interactive \
    --keep-until-expiring $force "$@"
}

# Failures (DNS not pointing here yet, port 80 blocked, rate limits) are
# retried with backoff; the temporary certificate keeps HTTPS up meanwhile.
delay=60
until obtain "$@"; do
  log "certificate request failed; retrying in ${delay}s"
  sleep "$delay"
  delay=$(( delay * 2 > 3600 ? 3600 : delay * 2 ))
done
echo "$wanted" > "$REQUEST_FILE"
publish

# --- 4. renew -----------------------------------------------------------------
trap 'log "stopping"; exit 0' TERM INT
while :; do
  sleep "$RENEW_INTERVAL" & wait $!
  log "checking for renewal"
  # The deploy hook only runs when a certificate was actually renewed.
  certbot renew --webroot -w "$WEBROOT" --non-interactive \
    --deploy-hook "touch /tmp/renewed" || log "renewal check failed; will retry"
  if [ -e /tmp/renewed ]; then rm -f /tmp/renewed; publish; fi
done
