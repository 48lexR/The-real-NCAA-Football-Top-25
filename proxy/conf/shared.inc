# http-level settings used by both https.conf and http.conf.

# Logo cache: up to 100 MB on disk, entries dropped after 30 days unused.
proxy_cache_path /var/cache/nginx/logos levels=1:2 keys_zone=logos:1m max_size=100m inactive=30d use_temp_path=off;

# Docker's built-in DNS. Looking upstreams up per request (via variables
# below) instead of once at startup means a rebuilt container, which gets a
# new IP, is found without restarting the proxy.
resolver 127.0.0.11 valid=10s ipv6=off;

# HSTS only over HTTPS. nginx leaves a header out when its value is empty, so
# plain-HTTP responses (local development) never carry it. A browser that saw
# HSTS for localhost would refuse http://localhost/ for a year.
map $scheme $hsts {
    https   "max-age=31536000";
    default "";
}
