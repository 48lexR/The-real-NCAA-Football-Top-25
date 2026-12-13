'use strict';

// Read-only REST API that serves the ELO data stored in MariaDB.
// ELO values are written by a separate weekly job; this API never writes.

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const mariadb = require('mariadb');
const { createUpstream, buildScoreboard } = require('./scoreboard');

const PORT = process.env.PORT || 8080;
const NCAA_API_URL = (process.env.NCAA_API_URL || 'http://ncaa-api:3000').replace(/\/+$/, '');
const ncaaApi = createUpstream(NCAA_API_URL);
const RATE_LIMIT_PER_SECOND = Number(process.env.RATE_LIMIT_PER_SECOND) || 4;

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------
const pool = mariadb.createPool({
  host: process.env.DB_HOST || 'database',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 5,
  bigIntAsNumber: true,
  decimalAsNumber: true,
  // Session runs in UTC. The driver parses DATETIMEs in Node's local zone, so
  // Node must also start with TZ=UTC (set in the Dockerfile and `npm start`).
  timezone: 'Z',
});

// Schema (see DESIGN.md and db/init/01-schema.sql):
//   teams(id, name, slug, year, conference, division, elo, updated)
const TEAM_COLUMNS = 'id, name, slug, year, conference, division, elo, updated';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function parseLimit(value, fallback, max) {
  if (value === undefined || value === '') return fallback; // ?limit= counts as not given
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw new HttpError(400, `limit must be an integer from 1 to ${max}`);
  }
  return n;
}

// ?year=2025, or the most recent season in the table when omitted.
async function resolveYear(value) {
  if (value !== undefined) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1869 || n > 9999) {
      throw new HttpError(400, 'year must be a four-digit season');
    }
    return n;
  }
  const [row] = await pool.query('SELECT MAX(year) AS year FROM teams');
  return row?.year ?? null;
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------
const app = express();
app.disable('x-powered-by');

// The app is only reachable through the nginx proxy, which adds the visitor's
// address to X-Forwarded-For. Trusting exactly one proxy makes req.ip that
// visitor rather than nginx, while ignoring any X-Forwarded-For a client sends
// itself (nginx appends to it; Express takes the entry nginx added).
app.set('trust proxy', 1);

// At most RATE_LIMIT_PER_SECOND requests per second from each visitor (by IP).
// Over the limit: 429 with a Retry-After header. Logos are served by nginx,
// not this API, so they don't count.
app.use(rateLimit({
  windowMs: 1000,
  limit: RATE_LIMIT_PER_SECOND,
  standardHeaders: 'draft-8', // RateLimit / RateLimit-Policy headers
  legacyHeaders: false,
  handler: (req, res, next, options) => {
    res.status(options.statusCode).json({ error: 'Too many requests; please slow down.' });
  },
}));

// Read-only: reject anything that isn't GET/HEAD/OPTIONS.
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  res.set('Allow', 'GET, HEAD, OPTIONS');
  res.status(405).json({ error: `${req.method} not allowed` });
});

const api = express.Router();

api.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'up' });
  } catch {
    res.status(503).json({ status: 'degraded', database: 'down' });
  }
});

// ?division=FBS or FCS (any case); omitted means both. Returns a SQL condition
// and its parameters, so it can be appended to a WHERE clause.
function divisionFilter(value) {
  if (value === undefined || value === '') return { sql: '', params: [] };
  const division = String(value).toUpperCase();
  if (division !== 'FBS' && division !== 'FCS') {
    throw new HttpError(400, 'division must be FBS or FCS');
  }
  return { sql: ' AND division = ?', params: [division] };
}

// GET /teams?year=2025&division=FBS: one season's teams, alphabetical
// (latest season and both divisions by default)
api.get('/teams', async (req, res) => {
  const division = divisionFilter(req.query.division);
  const year = await resolveYear(req.query.year);
  const rows = await pool.query(
    `SELECT ${TEAM_COLUMNS} FROM teams WHERE year = ?${division.sql} ORDER BY name`,
    [year, ...division.params],
  );
  res.json(rows);
});

// GET /teams/:id: one team
api.get('/teams/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'id must be a positive integer');

  const [team] = await pool.query(`SELECT ${TEAM_COLUMNS} FROM teams WHERE id = ?`, [id]);
  if (!team) throw new HttpError(404, `Team ${id} not found`);
  res.json(team);
});

// GET /rankings?year=2025&division=FBS&limit=25: one season ordered by stored
// Elo. Ranks count within the division when one is given.
api.get('/rankings', async (req, res) => {
  const limit = parseLimit(req.query.limit, 25, 500);
  const division = divisionFilter(req.query.division);
  const year = await resolveYear(req.query.year);
  const rows = await pool.query(
    `SELECT ${TEAM_COLUMNS} FROM teams WHERE year = ?${division.sql} ORDER BY elo DESC, name LIMIT ?`,
    [year, ...division.params, limit],
  );
  res.json(rows.map((team, i) => ({ rank: i + 1, ...team })));
});

// GET /scoreboard?division=FBS&week=16: the current season's games that
// haven't finished, each team with its Elo and its chance of winning. week is
// ncaa-api's week number; omitted, the first week from now with games to play.
// Responses list the season's weeks for a picker. Schedule data comes from
// ncaa-api (cached briefly in app/scoreboard.js), so this can answer 502.
api.get('/scoreboard', async (req, res) => {
  const division = divisionFilter(req.query.division).params[0] ?? 'FBS';
  let week = null;
  if (req.query.week !== undefined && req.query.week !== '') {
    week = Number(req.query.week);
    if (!Number.isInteger(week) || week < 1 || week > 99) {
      throw new HttpError(400, 'week must be an integer from 1 to 99');
    }
  }

  const loadElo = (season, names) => pool.query(
    'SELECT name, elo FROM teams WHERE year = ? AND name IN (?)',
    [season, names],
  );

  let board;
  try {
    board = await buildScoreboard({ get: ncaaApi, loadElo, division, week });
  } catch (err) {
    if (err instanceof HttpError || err.sqlState) throw err; // the database's own errors stay 500s
    console.error('Scoreboard: ncaa-api request failed:', err.message);
    throw new HttpError(502, 'The game schedule is unavailable right now.');
  }
  res.set('Cache-Control', 'public, max-age=60');
  res.json(board);
});

app.use('/api/v1', api);

// ---------------------------------------------------------------------------
// 404 + error handling
// ---------------------------------------------------------------------------
app.use((req, res) => {
  res.status(404).json({ error: `Cannot ${req.method} ${req.path}` });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Internal Server Error' : err.message });
});

// ---------------------------------------------------------------------------
// Start / shutdown
// ---------------------------------------------------------------------------
const server = app.listen(PORT, () => {
  console.log(`API listening on port ${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => pool.end().finally(() => process.exit(0)));
  });
}

module.exports = app;
