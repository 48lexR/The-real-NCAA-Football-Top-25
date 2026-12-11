-- Schema for The Real NCAA Football Top 25 (see DESIGN.md).
-- Runs automatically the first time the MariaDB container starts with an
-- empty data volume. The database itself is created from MARIADB_DATABASE.
-- Changes to an existing database go in db/migrations/ instead.

CREATE TABLE IF NOT EXISTS teams (
  id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  name        VARCHAR(100)  NOT NULL,
  slug        VARCHAR(100)  NULL,                  -- ncaa-api's URL name, e.g. 'miami-fl'; names the logo
  year       SMALLINT UNSIGNED NOT NULL,          -- season, e.g. 2025
  conference  VARCHAR(100)  NULL,
  division    ENUM('FBS','FCS') NOT NULL,          -- set by the updater from the conference
  -- The updater sets the starting value on insert (power 1000, group 650,
  -- FCS 250; see DESIGN.md). 1000 is only a fallback.
  elo         DECIMAL(7,2)  NOT NULL DEFAULT 1000.00,
  updated     TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP
                            ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  UNIQUE KEY uq_teams_name_year (name, year),       -- one row per team per season
  KEY idx_teams_year_elo (year, elo),               -- rankings by season
  KEY idx_teams_year_division_elo (year, division, elo) -- rankings by season and division
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
