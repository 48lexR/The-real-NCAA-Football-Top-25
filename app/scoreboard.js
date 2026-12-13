'use strict';

// Upcoming games for the scoreboard: the schedule and games come from
// ncaa-api, the Elo ratings from the database (see DESIGN.md).
//
//   schedule-alt/football/<division>/<season>  the season's weeks; entry N is week N
//   scoreboard/football/<division>/<season>/<WW>/all-conf  one week's games
//   standings/football/<division>  every team's overall and conference record
//                                  (current season only; there is no year)

const K = 32; // must match updater/elo.js

const SCHEDULE_TTL_MS = 60 * 60 * 1000; // the week list rarely changes
const GAMES_TTL_MS = 5 * 60 * 1000;     // kickoff times, TV networks, live state
const STANDINGS_TTL_MS = 60 * 60 * 1000; // ncaa.com updates standings about daily
const FETCH_TIMEOUT_MS = 15_000;

/** The season a date falls in: games before July belong to last year's season. */
function seasonFor(date = new Date()) {
  return date.getUTCMonth() < 6 ? date.getUTCFullYear() - 1 : date.getUTCFullYear();
}

/** E(A) = 1 / (1 + 10^((R(B) - R(A)) / 400)) */
function expectedScore(ratingA, ratingB) {
  return 1 / (1 + 10 ** ((ratingB - ratingA) / 400));
}

const round2 = (n) => Math.round(n * 100) / 100;

// '12/15/2026' -> '2026-12-15'
function isoDate(mmddyyyy) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(mmddyyyy ?? '');
  return m ? `${m[3]}-${m[1]}-${m[2]}` : null;
}

/**
 * The season's weeks from a schedule-alt response, as
 * { week, start, end, count } with ISO dates. Entry N (from 1) is scoreboard
 * week N. ncaa-api also lists a combined range for the whole bowl season,
 * which overlaps the weeks before it and has no scoreboard week of its own;
 * it is left out.
 */
function parseWeeks(body) {
  const entries = body?.data?.schedules?.games ?? [];
  const weeks = [];
  let lastEnd = '';
  entries.forEach((entry, i) => {
    const [from, to] = String(entry.contestDate ?? '').split('-');
    const start = isoDate(from);
    const end = isoDate(to);
    if (!start || !end || start <= lastEnd) return;
    weeks.push({ week: i + 1, start, end, count: Number(entry.count) || 0 });
    lastEnd = end;
  });
  const today = Number(body?.data?.schedules?.today?.week);
  return { weeks, currentWeek: Number.isInteger(today) ? today : null };
}

/**
 * Records from a standings response: team short name ->
 * { record: { wins, losses }, conferenceRecord: { wins, losses } | null }.
 * Independents report 0-0 in conference; they get null instead.
 */
function parseStandings(body) {
  const records = new Map();
  const count = (value) => (/^\d+$/.test(value ?? '') ? Number(value) : null);
  for (const { conference, standings } of body?.data ?? []) {
    const independent = /independent/i.test(conference ?? '');
    for (const row of standings ?? []) {
      const wins = count(row['Overall W']);
      const losses = count(row['Overall L']);
      if (!row.School || wins === null || losses === null) continue;
      const confWins = count(row['Conference W']);
      const confLosses = count(row['Conference L']);
      records.set(row.School, {
        record: { wins, losses },
        conferenceRecord: independent || confWins === null || confLosses === null
          ? null
          : { wins: confWins, losses: confLosses },
      });
    }
  }
  return records;
}

/**
 * One side of a matchup, rated against the other. elo is null for a team the
 * database doesn't have (e.g. outside Division I); then nothing is predicted.
 */
function rateSide(team, own, other, records) {
  const name = team.names?.short ?? '';
  const side = {
    name,
    slug: team.names?.seo || null,
    conference: team.conferences?.[0]?.conferenceSeo || null,
    rank: Number.parseInt(team.rank, 10) || null, // the poll rank ncaa.com shows
    score: Number.isInteger(Number.parseInt(team.score, 10)) ? Number.parseInt(team.score, 10) : null,
    record: records.get(name)?.record ?? null,                     // { wins, losses }
    conferenceRecord: records.get(name)?.conferenceRecord ?? null, // null for independents
    elo: own?.elo ?? null,
    winProbability: null,
    eloChange: null,
  };
  if (own && other) {
    const e = expectedScore(own.elo, other.elo);
    side.winProbability = Math.round(e * 10000) / 10000; // 0..1
    // R' = R + K(S - E): what this game would move the rating by.
    side.eloChange = { win: round2(K * (1 - e)), loss: round2(-K * e) };
  }
  return side;
}

/**
 * The games in a scoreboard response that haven't finished, rated with
 * `eloByName` (team short name -> { elo }), soonest first.
 */
function upcomingGames(body, eloByName, records = new Map()) {
  const games = [];
  for (const { game } of body?.games ?? []) {
    if (!game || (game.gameState !== 'pre' && game.gameState !== 'live')) continue;
    const homeRow = eloByName.get(game.home?.names?.short);
    const awayRow = eloByName.get(game.away?.names?.short);
    const epoch = Number(game.startTimeEpoch);
    games.push({
      id: String(game.gameID),
      state: game.gameState,
      startTime: epoch > 0 ? new Date(epoch * 1000).toISOString() : null,
      // 'TBA' and the like: the date is known, the kickoff time isn't.
      timeKnown: /\d{1,2}:\d{2}/.test(game.startTime ?? ''),
      network: game.network || null,
      away: rateSide(game.away ?? {}, awayRow, homeRow, records),
      home: rateSide(game.home ?? {}, homeRow, awayRow, records),
    });
  }
  return games.sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? '') || a.id.localeCompare(b.id));
}

/** Team short names that appear in a scoreboard response. */
function teamNames(body) {
  const names = new Set();
  for (const { game } of body?.games ?? []) {
    for (const t of [game?.home, game?.away]) if (t?.names?.short) names.add(t.names.short);
  }
  return [...names];
}

/**
 * Fetches JSON from ncaa-api with a small in-memory cache. Concurrent requests
 * for the same URL share one upstream fetch; failures aren't cached.
 */
function createUpstream(apiUrl, { fetchImpl = fetch, now = Date.now } = {}) {
  const cache = new Map(); // url -> { expires, promise }

  return function get(path, ttlMs) {
    const url = `${apiUrl}${path}`;
    const hit = cache.get(url);
    if (hit && hit.expires > now()) return hit.promise;

    const promise = (async () => {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
      return res.json();
    })();
    cache.set(url, { expires: now() + ttlMs, promise });
    promise.catch(() => { if (cache.get(url)?.promise === promise) cache.delete(url); });
    return promise;
  };
}

/**
 * Records for every FBS and FCS team (both, since games cross divisions).
 * Records are extra: if standings can't be fetched, the scoreboard is shown
 * without them rather than not at all.
 */
async function loadRecords(get) {
  const records = new Map();
  const results = await Promise.allSettled(
    ['fbs', 'fcs'].map((d) => get(`/standings/football/${d}`, STANDINGS_TTL_MS)),
  );
  for (const result of results) {
    if (result.status === 'fulfilled') {
      for (const [name, r] of parseStandings(result.value)) records.set(name, r);
    } else {
      console.error('Scoreboard: standings unavailable:', result.reason?.message);
    }
  }
  return records;
}

/**
 * Builds the scoreboard for a division (FBS or FCS). `week` is a scoreboard
 * week number, or null for the first week from the current one on that still
 * has games to play.
 *
 * `loadElo(season, names)` returns database rows { name, elo } for those teams.
 */
async function buildScoreboard({ get, loadElo, division, week, now = new Date() }) {
  const season = seasonFor(now);
  const slug = division.toLowerCase();
  const { weeks, currentWeek } = parseWeeks(
    await get(`/schedule-alt/football/${slug}/${season}`, SCHEDULE_TTL_MS),
  );

  const fetchWeek = (w) =>
    get(`/scoreboard/football/${slug}/${season}/${String(w).padStart(2, '0')}/all-conf`, GAMES_TTL_MS);

  let chosen = week;
  let body;
  if (chosen === null) {
    // Default: from the current week on, the first one with an unplayed game.
    const today = now.toISOString().slice(0, 10);
    const from = currentWeek ?? weeks.find((w) => w.end >= today)?.week ?? Infinity;
    for (const w of weeks.filter((x) => x.week >= from && x.count > 0)) {
      const candidate = await fetchWeek(w.week);
      if ((candidate.games ?? []).some(({ game }) => game?.gameState !== 'final')) {
        chosen = w.week;
        body = candidate;
        break;
      }
    }
  } else if (weeks.some((w) => w.week === chosen)) {
    body = await fetchWeek(chosen);
  }

  const names = body ? teamNames(body) : [];
  const rows = names.length ? await loadElo(season, names) : [];
  const eloByName = new Map(rows.map((r) => [r.name, r]));
  const records = body ? await loadRecords(get) : new Map();

  return {
    season,
    division,
    week: chosen,
    currentWeek,
    weeks,
    games: body ? upcomingGames(body, eloByName, records) : [],
  };
}

module.exports = {
  seasonFor,
  expectedScore,
  parseWeeks,
  parseStandings,
  upcomingGames,
  teamNames,
  createUpstream,
  buildScoreboard,
};
