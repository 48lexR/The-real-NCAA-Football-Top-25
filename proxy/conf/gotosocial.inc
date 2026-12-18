# GoToSocial's public paths, included by site.inc only when the "mastodon"
# Compose profile is on (start.sh decides). GoToSocial can't run under a
# subpath, so it shares the site's host: only the paths other fediverse
# servers and visitors need are sent to it. Its client API (/api/v1/...)
# would clash with the app's and is not exposed: the bot reaches GoToSocial
# over the internal network instead.
#
#   /.well-known/webfinger, host-meta, nodeinfo   finding @user@host
#   /nodeinfo/                                    server software and stats
#   /users/                                       ActivityPub actors, inboxes, posts
#   /@                                            profile and post web pages
#   /fileserver/                                  avatars and media
#   /assets/                                      CSS and images for those pages

location = /.well-known/webfinger { include /etc/nginx/site/gotosocial-proxy.inc; }
location = /.well-known/host-meta { include /etc/nginx/site/gotosocial-proxy.inc; }
location = /.well-known/nodeinfo  { include /etc/nginx/site/gotosocial-proxy.inc; }
location /nodeinfo/               { include /etc/nginx/site/gotosocial-proxy.inc; }
location /users/                  { include /etc/nginx/site/gotosocial-proxy.inc; }
location /@                       { include /etc/nginx/site/gotosocial-proxy.inc; }
location /fileserver/             { include /etc/nginx/site/gotosocial-proxy.inc; }
location /assets/                 { include /etc/nginx/site/gotosocial-proxy.inc; }
