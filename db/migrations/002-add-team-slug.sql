-- Adds teams.slug: ncaa-api's URL name for a team (e.g. 'miami-fl'), used to
-- show its logo. Fresh databases get it from db/init/01-schema.sql already.
-- The updater fills it in for existing teams on its next run of each season.
-- Safe to run more than once. Run with the read/write user, e.g.:
--   docker exec -i database sh -c 'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
--     < db/migrations/002-add-team-slug.sql

ALTER TABLE teams ADD COLUMN IF NOT EXISTS slug VARCHAR(100) NULL AFTER name;
