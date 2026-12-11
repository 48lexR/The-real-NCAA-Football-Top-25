-- Adds teams.division (FBS/FCS) to a database created before the column
-- existed. Fresh databases get it from db/init/01-schema.sql already.
-- Safe to run more than once. Run with the read/write user, e.g.:
--   docker exec -i database sh -c 'mariadb -u"$MARIADB_USER" -p"$MARIADB_PASSWORD" "$MARIADB_DATABASE"' \
--     < db/migrations/001-add-team-division.sql

ALTER TABLE teams ADD COLUMN IF NOT EXISTS division ENUM('FBS','FCS') NULL AFTER conference;

-- Backfill from the conference. Must match FBS_CONFERENCES in updater/elo.js;
-- only FBS and FCS teams are ever stored, so everything else is FCS.
UPDATE teams
SET division = IF(conference IN ('acc', 'american', 'big-12', 'big-ten', 'cusa', 'fbs-independent',
                                 'mac', 'mountain-west', 'pac-12', 'sec', 'sun-belt'), 'FBS', 'FCS')
WHERE division IS NULL;

ALTER TABLE teams MODIFY division ENUM('FBS','FCS') NOT NULL;

CREATE INDEX IF NOT EXISTS idx_teams_year_division_elo ON teams (year, division, elo);
