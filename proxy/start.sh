#!/bin/sh
# Starts nginx, and reloads it whenever the TLS certificate in /etc/nginx/certs
# changes (the certbot container replaces it after issuing or renewing).
# Polling instead of signals means certbot needs no access to Docker.

set -eu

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

# The image's own entrypoint, unchanged.
exec /docker-entrypoint.sh nginx -g 'daemon off;'
