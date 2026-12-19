# Design

## NCAA-API

Provided under the MIT license by henrygd on github. You can find it [here](https://github.com/henrygd/ncaa-api). Please support him and the work that he does.

## MariaDB database

The database stores metadata, including Elo, about a team. It has two tables:

teams( id, name, slug, year, conference, division, elo, updated )

games( game_id, year, played_at, home_team_id, away_team_id, home_score, away_score, home_elo_before, home_elo_after, away_elo_before, away_elo_after, processed )

teams holds one row per team per season. division is FBS or FCS, set by the background thread from the team's conference. slug is ncaa-api's URL name for the team (e.g. miami-fl), which names its logo. games records every game the background thread has applied, so no game is ever counted twice, and keeps each team's Elo before and after the game as an audit trail.

The schema is created by the scripts in db/init the first time the database starts. Changes to an existing database are in db/migrations and are run by hand, in order. The app connects with a read-only user; the background thread uses the read/write user.

## Background Thread

The background thread will update data, week by week, using the ncaa-api from henrygd. It runs every Monday at 06:00 Eastern, and once at startup to catch up on anything missed. Each run applies every final game of the season that is not yet in the games table, oldest first, in a single transaction.

Teams start each season at an Elo set by their tier in that season:

| Tier | Starting Elo | Through 2023 | From 2024 |
|---|---|---|---|
| Power | 1000 | Power Five: ACC, Big Ten, Big 12, SEC, Pac-12 | Power Four: ACC, Big Ten, Big 12, SEC |
| Group | 650 | Group of Five: American, C-USA, MAC, Mountain West, Sun Belt | Group of Six: the Group of Five plus the Pac-12 |
| FCS | 250 | All FCS conferences | All FCS conferences |

Notre Dame starts in the power tier; every other FBS independent starts in the group tier. Ratings do not carry over: every team starts each season at its tier's starting Elo.

A team's tier comes from its conference that season. Games against teams outside FBS and FCS (Division II and below) are ignored. Teams are identified by the short name ncaa-api reports.

Only seasons from 2021 on are supported. For 2020 and earlier, ncaa-api reports each team's current conference rather than the one it played in that season, which would put teams in the wrong tier.

After changing these rules, recalculate a season with `node index.js --once --rebuild` (set SEASON for a past season).

As a reminder, the Elo formulae are as such:

E(A) = 1/(1 + 10^((R(B)-R(A))/400)

R'(A) = R(A) + 32 (S(A) - E(A))

## App

The app returns data in a RESTFUL api. It is read-only and allows each visitor (by IP address) at most 4 requests per second; more get a 429 response.

The scoreboard (GET /api/v1/scoreboard?division=FBS&week=16) lists the current season's games that haven't finished. The app gets the season's weeks from ncaa-api's schedule-alt endpoint (entry N is week N; the combined bowl-season range is skipped) and a week's games from its scoreboard endpoint, then looks up each team's Elo in the teams table by name. Without a week, it shows the first week from the current one with a game left to play. Each team also gets its overall and conference record from ncaa-api's standings (FBS and FCS, since games cross divisions; independents have no conference record); if the standings can't be fetched, the scoreboard is shown without records. Each rated team gets its chance of winning, E(A) from the formula below (no home advantage, matching how ratings are updated), and the change to its Elo if it wins or loses. ncaa-api responses are cached in the app's memory (the week list and standings for an hour, a week's games for five minutes), so visitors don't add load on ncaa.com. The conference filter runs in the browser.

## Proxy

The proxy is nginx. It serves the static frontend in src (plain HTML, CSS and JavaScript) and forwards requests under /api/ to the app. It also serves team logos at /logos/<slug>.svg from ncaa-api, through a local cache; logos are not rate limited, since a page shows many at once. The site's own files (HTML, CSS, JavaScript) are sent with Cache-Control: no-cache, so browsers check for a newer version on every load rather than mixing old and new files after a deploy. With TLS on (see TLS below), the site is served over HTTPS only: port 80 answers Let's Encrypt's domain checks and redirects everything else to HTTPS, HTTPS responses tell browsers to stay on HTTPS (HSTS), and the proxy reloads itself when the certificate changes. With TLS off, for local development, it serves the same site over plain HTTP on port 80, with no redirect and no HSTS.

## TLS

TLS is on when DOMAINS is set in .env, and off when it is empty (local development). With TLS off, the proxy serves plain HTTP on port 80 (proxy/conf/http.conf, with no redirect and no HSTS), and the certbot container only reports healthy. The proxy's start.sh picks proxy/conf/https.conf or http.conf; both include the same site (proxy/conf/site.inc).

With TLS on, the certbot container gets the site's certificate from Let's Encrypt and hands it to the proxy. On startup it writes a temporary self-signed certificate if there is none yet, so the proxy can start; waits until the proxy serves its challenge files on port 80; then requests a certificate, or keeps the current one if it is not due. It checks for renewal every 12 hours, and renews when Let's Encrypt advises. It is configured by DOMAINS, LETSENCRYPT_EMAIL and LETSENCRYPT_STAGING in .env. Changing DOMAINS or switching staging off gets a new certificate on the next restart.

Only the proxy is reachable from outside (ports 80 and 443); every other service, including ncaa-api, is internal.

## Mastodon bot

Off by default: the gotosocial and mastodon-bot services are in the "mastodon" Compose profile, which is on when COMPOSE_PROFILES includes it.

GoToSocial is a small ActivityPub server, kept in SQLite in the gotosocial volume. Its host is SOCIAL_HOST (default: the first of DOMAINS, or localhost), and it uses https when TLS is on. gotosocial/start.sh works these out, starts the server, and creates and confirms the bot's account once the server answers. GoToSocial can't run under a subpath, so it shares the site's host. The proxy sends it only the paths other servers and visitors need: /.well-known/webfinger, host-meta and nodeinfo, /nodeinfo/, /users/, /@, /fileserver/ and /assets/ (proxy/conf/gotosocial.inc, included only when the profile is on). Its client API is not exposed, since /api/v1/ belongs to the app.

The bot (mastodon-bot) talks to GoToSocial over the internal network. GoToSocial has no command for issuing access tokens, so the bot gets one through the usual OAuth steps: it registers an app, signs in with the account's email and password, approves the app, and trades the code for a token. The token is kept in the mastodon-bot volume, and the bot only signs in again if it is rejected. On start it marks the account as a bot, unlocks it so follows are accepted without a request (GoToSocial locks new accounts), approves any follow requests left from before, and sets its profile. Its profile picture is mastodon-bot/avatar.png, a 400×400 PNG made from thumbnail.svg (GoToSocial doesn't take SVG avatars); the bot uploads it only when the file has changed, keeping its hash in the mastodon-bot volume. Every Monday at 09:00 Eastern, three hours after the Elo update, it fetches /api/v1/rankings?limit=10 from the app and posts the list publicly with a link to the site.
