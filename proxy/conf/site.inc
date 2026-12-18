# The site itself, included by the server block of https.conf and http.conf:
# the static site from /usr/share/nginx/html, /api/ forwarded to the app,
# team logos from ncaa-api through a local cache, and GoToSocial's public
# paths when the Mastodon bot is on.

# Browsers remember to use HTTPS for this site for a year, even if someone
# types or follows an http:// link. Empty (so not sent) over plain HTTP.
add_header Strict-Transport-Security $hsts always;

root /usr/share/nginx/html;
index index.html;

location /api/ {
    set $app_upstream http://app:8080;
    proxy_pass $app_upstream;     # no URI part: the full /api/v1/... path is passed through
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}

# /logos/miami-fl.svg -> ncaa-api /logo/miami-fl.svg (?dark=true is passed
# through for the dark-mode variant). Only slug-shaped names match, so this
# can't be used to reach ncaa-api's other endpoints. Not rate limited: a
# page shows dozens of logos at once.
# Named capture: a later regex (like rewrite's) would overwrite $1.
location ~ "^/logos/(?<logo_slug>[a-z0-9-]{1,100})\.svg$" {
    set $ncaa_upstream http://ncaa-api:3000;
    rewrite ^ /logo/$logo_slug.svg break;
    proxy_pass $ncaa_upstream;

    proxy_cache logos;
    proxy_cache_key "$logo_slug:$arg_dark";  # one entry per logo and variant
    proxy_cache_valid 200 30d;
    proxy_cache_valid 404 1d;     # teams without a logo don't hit ncaa.com every time
    proxy_cache_use_stale error timeout updating http_500 http_502 http_503 http_504;
    proxy_cache_lock on;          # one upstream fetch per logo, even with many viewers
    proxy_ignore_headers Set-Cookie;
    proxy_hide_header Set-Cookie;

    expires 7d;                   # let browsers cache too
    add_header X-Cache-Status $upstream_cache_status always;
    # add_header in a location replaces the server's, so repeat HSTS here.
    add_header Strict-Transport-Security $hsts always;
}

# GoToSocial (the Mastodon bot's server) when the "mastodon" profile is on;
# an empty file otherwise. Written by start.sh from gotosocial.inc.
include /etc/nginx/gotosocial-active.inc;

# Any other /logos/ path is not a logo.
location /logos/ {
    return 404;
}

location / {
    try_files $uri $uri/ =404;

    # The site's HTML, CSS and JavaScript: browsers may keep a copy, but must
    # check it is current (a cheap 304) before using it. Without this they
    # guess a lifetime from Last-Modified and can pair new HTML/JS with a
    # stale stylesheet after a deploy.
    add_header Cache-Control "no-cache" always;
    # add_header in a location replaces the server's, so repeat HSTS here.
    add_header Strict-Transport-Security $hsts always;
}
