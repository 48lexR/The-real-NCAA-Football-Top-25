# The Real NCAA Football Top 25

This project is an attempt at reimagining American College Football rankings using an ELO system. This code is provided under the GPLv3 at absolutely no warranty. As long as you give proper credit, feel free to do anything with this code. The main branch of this code is hosted at [this url](https://therealncaaft25.com).

## Self-deployment/locally hosting

The following set of commands will clone the repository, set up the environment file, and run all containers.

``` sh
git clone https://github.com/48lexR/The-real-NCAA-Football-Top-25
cd The-real-NCAA-Football-Top-25
cp .env.example .env
docker compose up
```

Then you may view http://localhost/ in your browser of choice. To build the database for any given year, run the following command:

``` sh
docker compose run --rm -e SEASON=202{1..6} elo-updater --build --once
```

This repository contains a shell script (`setup.sh`) that will build a table for each season.

### TLS

TLS is off by default: with DOMAINS empty in `.env` (as in `.env.example`), the site is served over plain HTTP at http://localhost/ and no certificate is requested. This is the setup for local testing and tinkering.

To turn TLS on for a public deployment, set DOMAINS and LETSENCRYPT_EMAIL in `.env` and restart (`docker compose up -d`). The proxy then serves HTTPS with a Let's Encrypt certificate and redirects HTTP to HTTPS. Start with `LETSENCRYPT_STAGING=1`, and switch to 0 once it works. To turn TLS off again, empty DOMAINS and restart.

### Mastodon bot

The bot is off by default. When it is on, it posts the top 10 teams (from `/api/v1/rankings?limit=10`) every Monday at 09:00 Eastern, with a link to https://www.therealncaaft25.com/. It posts from an account on the project's own [GoToSocial](https://gotosocial.org/) server, which federates with Mastodon. The account is served from the site's own domain, so its handle is `@top25@<your domain>`, and anyone on Mastodon can follow it.

To turn it on, set these in `.env` and run `docker compose up -d`:

``` sh
COMPOSE_PROFILES=mastodon
SOCIAL_HOST=therealncaaft25.com      # the domain in the handle; one of DOMAINS
MASTODON_BOT_EMAIL=bot@example.com
MASTODON_BOT_PASSWORD=<a long random password>
```

The bot's account is created on first start, and the bot signs in with it. **SOCIAL_HOST can't be changed once the server has federated**, so choose it before turning the bot on for real. Federation needs TLS (see above). Without TLS, everything works on http://localhost/@top25 but other servers can't reach it.

To see the next post without posting it, or to post now:

``` sh
docker compose run --rm mastodon-bot node index.js --dry-run
docker compose run --rm mastodon-bot node index.js --once
```

To turn it off, empty COMPOSE_PROFILES and run `docker compose up -d --remove-orphans`. The account and its posts stay in the `gotosocial` volume.

## Contributing

Please fork this repository and create a new branch for the features you want to add. Pull requests targeting the main branch will not be reviewed. 

## Planned Features

The following planned features are listed in no particular order.

1. A head-to-head page that calculates the likelihood of one team beating another at any given time. 
2. Add a redis cache (to cache API calls)
3. A conference-by-conference visualization of Elo distribution.
4. A team selection page
5. A "biggest upsets" (by Elo) page

## Added features
* Add a scoreboard with Elos and likelihoods
  * Added: Dec 15, 2026
* Added a head-to-head page
  * Added: Dec. 27, 2026

## Known Issues

1. Seasons before 2021 not represented.

This is because ncaa-api does not track conference at the time of the season, only current conference. I may have to modify ncaa-api to update this, but for now, this remains a known issue. Aside from hand-crafting the state of the ncaa during each season from 1995, I haven't come up with a good solution for this problem. 
