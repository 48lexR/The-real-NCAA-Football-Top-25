'use strict';

// One update run: fetch the season's results from ncaa-api, apply every final
// game not yet in the `games` table, and commit it all in one transaction.

const { FIRST_SUPPORTED_SEASON, divisionOf, startingElo, rateGame } = require('./elo');

// ncaa-api week slugs. Regular season is 00-16; postseason games show up in
// later numbered weeks (the 2025 title game was week 21) and in 'P'. Weeks
// overlap and FBS-vs-FCS games appear on both boards, so games are
// de-duplicated by gameID. Empty weeks just return no games.
const WEEKS = [...Array.from({ length: 23 }, (_, i) => String(i).padStart(2, '0')), 'P'];
const DIVISIONS = ['fbs', 'fcs'];
const REQUEST_DELAY_MS = 250; // be polite to ncaa.com behind ncaa-api
const MAX_ATTEMPTS = 3;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The season a date falls in: games before July belong to last year's season. */
function seasonFor(date = new Date()) {
  return date.getUTCMonth() < 6 ? date.getUTCFullYear() - 1 : date.getUTCFullYear();
}

async function fetchJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS) throw new Error(`GET ${url} failed: ${err.message}`);
      await sleep(2_000 * attempt);
    }
  }
}

async function fetchSeasonGames(apiUrl, season) {
  const games = new Map();
  for (const division of DIVISIONS) {
    for (const week of WEEKS) {
      const body = await fetchJson(`${apiUrl}/scoreboard/football/${division}/${season}/${week}/all-conf`);
      for (const { game } of body.games ?? []) games.set(game.gameID, game);
      await sleep(REQUEST_DELAY_MS);
    }
  }
  return [...games.values()];
}

/**
 * Turns an ncaa-api game into what the updater needs, or null if it should be
 * skipped (not final, missing scores, or an opponent outside Division I).
 */
function parseGame(game) {
  if (game.gameState !== 'final') return null;

  const side = (t) => {
    const conference = t.conferences?.[0]?.conferenceSeo ?? '';
    return {
      name: t.names?.short,
      slug: t.names?.seo || null, // e.g. 'miami-fl'; names the team's logo
      conference,
      division: divisionOf(conference),
      score: Number.parseInt(t.score, 10),
    };
  };
  const home = side(game.home);
  const away = side(game.away);

  for (const t of [home, away]) {
    if (!t.name || !t.division || !Number.isInteger(t.score)) return null;
  }
  return {
    id: String(game.gameID),
    playedAt: new Date(Number(game.startTimeEpoch) * 1000),
    home,
    away,
  };
}

/**
 * Applies all new final games for `season`. Returns a summary of the run.
 * Safe to run repeatedly: already-applied games are skipped, and the games
 * table's primary key rejects a game applied by a concurrent run.
 *
 * With `rebuild`, the season is recalculated from scratch: its games are
 * cleared and every team is reset to its starting Elo before all games are
 * re-applied. Team rows (and their ids) are kept. Use this after changing the
 * rating rules. It all happens in the same transaction, so a failed rebuild
 * leaves the old ratings in place.
 */
async function runUpdate({ pool, apiUrl, season, rebuild = false, log = console.log }) {
  if (!Number.isInteger(season) || season < FIRST_SUPPORTED_SEASON) {
    throw new Error(
      `Season ${season} is not supported: ncaa-api only reports historically accurate ` +
      `conferences from ${FIRST_SUPPORTED_SEASON} on, and tiers depend on conference.`,
    );
  }

  const fetched = await fetchSeasonGames(apiUrl, season);
  const parsed = fetched.map(parseGame).filter(Boolean);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (rebuild) {
      await conn.query('DELETE FROM games WHERE year = ?', [season]);
      const rows = await conn.query('SELECT id, name, conference FROM teams WHERE year = ? FOR UPDATE', [season]);
      for (const row of rows) {
        await conn.query('UPDATE teams SET elo = ? WHERE id = ?', [startingElo(row, season), row.id]);
      }
      log(`Rebuilding ${season}: cleared games and reset ${rows.length} teams to their starting Elo`);
    }

    const applied = new Set(
      (await conn.query('SELECT game_id FROM games WHERE year = ?', [season])).map((r) => r.game_id),
    );
    const pending = parsed
      .filter((g) => !applied.has(g.id))
      .sort((a, b) => a.playedAt - b.playedAt || a.id.localeCompare(b.id));

    // Lock this season's teams so a concurrent writer can't interleave.
    const teams = new Map();
    for (const row of await conn.query(
      'SELECT id, name, slug, conference, elo FROM teams WHERE year = ? FOR UPDATE',
      [season],
    )) {
      teams.set(row.name, row);
    }

    // Keep every known team's slug current from all of this season's games,
    // not just new ones. This also fills in slugs for teams stored before the
    // column existed, on the next ordinary run.
    let slugsUpdated = 0;
    const latestSlug = new Map();
    for (const g of parsed) {
      for (const t of [g.home, g.away]) if (t.slug) latestSlug.set(t.name, t.slug);
    }
    for (const team of teams.values()) {
      const slug = latestSlug.get(team.name);
      if (slug && slug !== team.slug) {
        await conn.query('UPDATE teams SET slug = ? WHERE id = ?', [slug, team.id]);
        team.slug = slug;
        slugsUpdated++;
      }
    }

    let created = 0;
    const getTeam = async ({ name, slug, conference, division }) => {
      let team = teams.get(name);
      if (!team) {
        const elo = startingElo({ name, conference }, season);
        const res = await conn.query(
          'INSERT INTO teams (name, slug, year, conference, division, elo) VALUES (?, ?, ?, ?, ?, ?)',
          [name, slug, season, conference, division, elo],
        );
        team = { id: Number(res.insertId), name, slug, conference, division, elo };
        teams.set(name, team);
        created++;
      }
      // Keep current if a team switched mid-data.
      team.conference = conference;
      team.division = division;
      return team;
    };

    const changed = new Set();
    for (const g of pending) {
      const home = await getTeam(g.home);
      const away = await getTeam(g.away);

      const homeResult = g.home.score > g.away.score ? 1 : g.home.score < g.away.score ? 0 : 0.5;
      const [homeAfter, awayAfter] = rateGame(home.elo, away.elo, homeResult);

      await conn.query(
        `INSERT INTO games (game_id, year, played_at, home_team_id, away_team_id,
           home_score, away_score, home_elo_before, home_elo_after, away_elo_before, away_elo_after)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [g.id, season, g.playedAt, home.id, away.id, g.home.score, g.away.score,
          home.elo, homeAfter, away.elo, awayAfter],
      );

      home.elo = homeAfter;
      away.elo = awayAfter;
      changed.add(home).add(away);
    }

    for (const team of changed) {
      await conn.query(
        'UPDATE teams SET elo = ?, conference = ?, division = ? WHERE id = ?',
        [team.elo, team.conference, team.division, team.id],
      );
    }

    await conn.commit();

    const summary = {
      season,
      rebuild,
      slugsUpdated,
      fetched: fetched.length,
      final: parsed.length,
      applied: pending.length,
      teamsCreated: created,
      teamsUpdated: changed.size,
    };
    log(`Elo update for ${season}: ${JSON.stringify(summary)}`);
    return summary;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { runUpdate, seasonFor, parseGame, WEEKS };
