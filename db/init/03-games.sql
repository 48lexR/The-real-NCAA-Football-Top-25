-- Every game the Elo updater has applied. The primary key on the NCAA game id
-- is what makes the updater safe to re-run: a game can only be applied once.
-- The before/after columns are an audit trail for each rating change.

CREATE TABLE IF NOT EXISTS games (
  game_id          VARCHAR(20)       NOT NULL,     -- NCAA gameID
  year             SMALLINT UNSIGNED NOT NULL,     -- season
  played_at        DATETIME          NOT NULL,     -- kickoff, UTC
  home_team_id     INT UNSIGNED      NOT NULL,
  away_team_id     INT UNSIGNED      NOT NULL,
  home_score       SMALLINT UNSIGNED NOT NULL,
  away_score       SMALLINT UNSIGNED NOT NULL,
  home_elo_before  DECIMAL(7,2)      NOT NULL,
  home_elo_after   DECIMAL(7,2)      NOT NULL,
  away_elo_before  DECIMAL(7,2)      NOT NULL,
  away_elo_after   DECIMAL(7,2)      NOT NULL,
  processed        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (game_id),
  KEY idx_games_year_played (year, played_at),
  CONSTRAINT fk_games_home FOREIGN KEY (home_team_id) REFERENCES teams (id),
  CONSTRAINT fk_games_away FOREIGN KEY (away_team_id) REFERENCES teams (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
