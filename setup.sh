#!/usr/bin/env sh
# Backfill Elo ratings for every supported season (2021 is the first).
set -eu

# Build the updater image once, rather than on every run.
docker compose build elo-updater

for season in $(seq 2021 2026); do
    echo "==> Season $season"
    docker compose run --rm -e SEASON="$season" elo-updater node index.js --once
done
