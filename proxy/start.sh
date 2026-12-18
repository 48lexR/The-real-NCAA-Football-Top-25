#!/bin/sh
# Picks the nginx configuration and starts nginx.
#
#   DOMAINS set   -> conf/https.conf: HTTPS with the certbot container's
#                    certificate; reloads nginx whenever that certificate
#                    changes (polling, so certbot needs no access to Docker).
#   DOMAINS empty -> conf/http.conf: plain HTTP for local development.
#
# COMPOSE_PROFILES containing "mastodon" also sends GoToSocial's public
# paths to the gotosocial container (conf/gotosocial.inc).

set -eu

if [ -n "${DOMAINS:-}" ]; then
  echo "[proxy] TLS on for $DOMAINS"
  cp /etc/nginx/site/https.conf /etc/nginx/conf.d/default.conf

  CERT=/etc/nginx/certs/fullchain.pem
  INTERVAL="${CERT_CHECK_INTERVAL:-60}"

  (
    last="$(sha256sum "$CERT" 2>/dev/null || true)"
    while :; do
      sleep "$INTERVAL"
      now="$(sha256sum "$CERT" 2>/dev/null || true)"
      if [ -n "$now" ] && [ "$now" != "$last" ]; then
        # Only reload a configuration that loads; otherwise keep serving the old one.
        if nginx -t -q; then
          nginx -s reload && echo "[proxy] certificate changed; nginx reloaded"
          last="$now"
        else
          echo "[proxy] certificate changed but nginx -t failed; not reloading" >&2
        fi
      fi
    done
  ) &
else
  echo "[proxy] DOMAINS is empty: TLS off, serving plain HTTP on port 80 (local development only)"
  cp /etc/nginx/site/http.conf /etc/nginx/conf.d/default.conf
fi

# GoToSocial's routes (the Mastodon bot) only when its Compose profile is on.
# Otherwise those paths stay with the static site and answer 404.
case ",${COMPOSE_PROFILES:-}," in
  *,mastodon,*)
    echo "[proxy] Mastodon bot on: forwarding fediverse paths to GoToSocial"
    cp /etc/nginx/site/gotosocial.inc /etc/nginx/gotosocial-active.inc ;;
  *)
    : > /etc/nginx/gotosocial-active.inc ;;
esac

# The image's own entrypoint, unchanged.
exec /docker-entrypoint.sh nginx -g 'daemon off;'
