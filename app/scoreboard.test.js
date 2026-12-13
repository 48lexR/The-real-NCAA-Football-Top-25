'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseWeeks, parseStandings, upcomingGames, createUpstream, buildScoreboard, seasonFor,
} = require('./scoreboard');

// Shapes as ncaa-api returned them for 2026 (trimmed).
const SCHEDULE = {
  data: {
    schedules: {
      games: [
        { count: 99, contestDate: '08/29/2026-09/07/2026' },
        { count: 1, contestDate: '12/12/2026-12/12/2026' },
        { count: 11, contestDate: '12/15/2026-12/21/2026' },
        { count: 44, contestDate: '12/15/2026-01/02/2027' }, // whole bowl season
      ],
      today: { date: '2026/02', week: 2, season: 2026 },
    },
  },
};

const team = (short, seo, conf, extra = {}) => ({
  score: '', rank: '', names: { short, seo }, conferences: [{ conferenceName: '', conferenceSeo: conf }], ...extra,
});
const game = (id, state, away, home, epoch = 1797373800, startTime = '5:30 PM ET') => ({
  game: { gameID: id, gameState: state, away, home, startTimeEpoch: String(epoch), startTime, network: 'ESPN' },
});

// As /standings/football/fbs returns it (trimmed).
const STANDINGS = {
  data: [
    { conference: 'SEC', standings: [
      { School: 'A', 'Conference W': '7', 'Conference L': '1', 'Overall W': '11', 'Overall L': '1' },
      { School: 'B', 'Conference W': '3', 'Conference L': '5', 'Overall W': '6', 'Overall L': '6' },
    ] },
    { conference: 'FBS Independent', standings: [
      { School: 'Notre Dame', 'Conference W': '0', 'Conference L': '0', 'Overall W': '11', 'Overall L': '1' },
    ] },
  ],
};

test('standings give overall and conference records; independents have no conference record', () => {
  const records = parseStandings(STANDINGS);
  assert.deepEqual(records.get('A'), { record: { wins: 11, losses: 1 }, conferenceRecord: { wins: 7, losses: 1 } });
  assert.deepEqual(records.get('Notre Dame'), { record: { wins: 11, losses: 1 }, conferenceRecord: null });
  assert.equal(parseStandings({}).size, 0);
});

test('weeks are numbered from 1 and the combined bowl range is dropped', () => {
  const { weeks, currentWeek } = parseWeeks(SCHEDULE);
  assert.equal(currentWeek, 2);
  assert.deepEqual(weeks.map((w) => w.week), [1, 2, 3]);
  assert.deepEqual(weeks[2], { week: 3, start: '2026-12-15', end: '2026-12-21', count: 11 });
});

test('finished games are left out; rated sides get probabilities that sum to 1', () => {
  const body = {
    games: [
      game('2', 'pre', team('Kennesaw St.', 'kennesaw-st', 'cusa'), team('Tulsa', 'tulsa', 'american'), 1797380000),
      game('1', 'final', team('A', 'a', 'sec'), team('B', 'b', 'sec')),
      game('3', 'live', team('Army', 'army', 'american', { score: '7' }), team('Navy', 'navy', 'american', { score: '3' }), 1797370000, 'TBA'),
    ],
  };
  const elo = new Map([['Kennesaw St.', { elo: 650 }], ['Tulsa', { elo: 750 }], ['Army', { elo: 700 }]]);
  const games = upcomingGames(body, elo);

  assert.deepEqual(games.map((g) => g.id), ['3', '2']); // soonest first, final dropped
  const [live, pre] = games;

  assert.equal(pre.home.winProbability + pre.away.winProbability, 1);
  assert.ok(pre.home.winProbability > 0.5);
  // E(home) = 1 / (1 + 10^(-100/400)) = 0.6401
  assert.equal(pre.home.winProbability, 0.6401);
  assert.deepEqual(pre.home.eloChange, { win: 11.52, loss: -20.48 });
  assert.equal(pre.timeKnown, true);

  // Navy isn't rated: no prediction for either side.
  assert.equal(live.home.elo, null);
  assert.equal(live.away.winProbability, null);
  assert.equal(live.away.score, 7);
  assert.equal(live.timeKnown, false);
});

test('the upstream cache shares a fetch and forgets failures', async () => {
  let calls = 0;
  let fail = true;
  const fetchImpl = async () => {
    calls++;
    if (fail) return { ok: false, status: 500 };
    return { ok: true, json: async () => ({ n: calls }) };
  };
  const get = createUpstream('http://x', { fetchImpl });

  await assert.rejects(get('/a', 1000));
  fail = false;
  const [a, b] = await Promise.all([get('/a', 1000), get('/a', 1000)]);
  assert.deepEqual(a, { n: 2 });
  assert.equal(a, b);
  assert.equal(calls, 2);
});

test('the default week is the first from the current one with games left', async () => {
  const fetched = [];
  const get = async (path) => {
    fetched.push(path);
    if (path.startsWith('/schedule-alt/')) return SCHEDULE;
    if (path === '/standings/football/fbs') return STANDINGS;
    if (path === '/standings/football/fcs') return { data: [] };
    if (path.includes('/02/')) return { games: [game('9', 'final', team('A', 'a', 'sec'), team('B', 'b', 'sec'))] };
    if (path.includes('/03/')) return { games: [game('8', 'pre', team('A', 'a', 'sec'), team('B', 'b', 'sec'))] };
    throw new Error(`unexpected ${path}`);
  };
  const loadElo = async (season, names) => names.map((name) => ({ name, elo: 1000 }));
  const board = await buildScoreboard({
    get, loadElo, division: 'FBS', week: null, now: new Date('2026-12-12T12:00:00Z'),
  });

  assert.equal(board.season, 2026);
  assert.equal(board.week, 3);
  assert.deepEqual(fetched, [
    '/schedule-alt/football/fbs/2026',
    '/scoreboard/football/fbs/2026/02/all-conf',
    '/scoreboard/football/fbs/2026/03/all-conf',
    '/standings/football/fbs',
    '/standings/football/fcs',
  ]);
  assert.equal(board.games[0].home.winProbability, 0.5);
  assert.deepEqual(board.games[0].away.record, { wins: 11, losses: 1 });
  assert.deepEqual(board.games[0].home.conferenceRecord, { wins: 3, losses: 5 });
});

test('the scoreboard still loads when standings are unavailable', async (t) => {
  t.mock.method(console, 'error', () => {}); // the expected failure is logged
  const get = async (path) => {
    if (path.startsWith('/schedule-alt/')) return SCHEDULE;
    if (path.startsWith('/standings/')) throw new Error('HTTP 500');
    return { games: [game('8', 'pre', team('A', 'a', 'sec'), team('B', 'b', 'sec'))] };
  };
  const board = await buildScoreboard({
    get, loadElo: async () => [], division: 'FBS', week: 3,
  });
  assert.equal(board.games.length, 1);
  assert.equal(board.games[0].home.record, null);
  assert.equal(board.games[0].home.conferenceRecord, null);
});

test('a week outside the schedule returns no games without fetching it', async () => {
  const get = async (path) => {
    if (path.startsWith('/schedule-alt/')) return SCHEDULE;
    throw new Error(`unexpected ${path}`);
  };
  const board = await buildScoreboard({ get, loadElo: async () => [], division: 'FCS', week: 40 });
  assert.deepEqual(board.games, []);
  assert.equal(board.week, 40);
});

test('January games belong to the previous season', () => {
  assert.equal(seasonFor(new Date('2027-01-02T00:00:00Z')), 2026);
  assert.equal(seasonFor(new Date('2026-08-30T00:00:00Z')), 2026);
});
