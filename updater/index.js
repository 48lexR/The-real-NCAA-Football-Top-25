'use strict';

// Weekly Elo updater. Runs on a cron schedule by default, or once with --once:
//   docker-compose run --rm elo-updater node index.js --once
//   docker-compose run --rm -e SEASON=2025 elo-updater node index.js --once
// Add --rebuild to recalculate the whole season from scratch (after changing
// the rating rules):
//   docker-compose run --rm elo-updater node index.js --once --rebuild

const { Cron } = require('croner');
const mariadb = require('mariadb');
const { runUpdate, seasonFor } = require('./update');

const config = {
  apiUrl: (process.env.NCAA_API_URL || 'http://ncaa-api:3000').replace(/\/+$/, ''),
  // Monday 06:00 Eastern: after the weekend's games are final.
  schedule: process.env.SCHEDULE || '0 6 * * 1',
  scheduleTz: process.env.SCHEDULE_TZ || 'America/New_York',
  runOnStart: process.env.RUN_ON_START === 'true',
  season: process.env.SEASON ? Number(process.env.SEASON) : null,
};

const pool = mariadb.createPool({
  host: process.env.DB_HOST || 'database',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: 2,
  bigIntAsNumber: true,
  decimalAsNumber: true,
  // Session in UTC. The driver parses DATETIMEs in Node's local zone, so the
  // process must also start with TZ=UTC (set in the Dockerfile).
  timezone: 'Z',
});

async function job({ rebuild = false } = {}) {
  const season = config.season ?? seasonFor();
  const started = Date.now();
  try {
    await runUpdate({ pool, apiUrl: config.apiUrl, season, rebuild });
    console.log(`Finished in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    return true;
  } catch (err) {
    console.error(`Elo update for ${season} failed; no changes were saved.`, err);
    return false;
  }
}

async function main() {
  const rebuild = process.argv.includes('--rebuild');
  if (rebuild && !process.argv.includes('--once')) {
    console.error('--rebuild only works together with --once');
    process.exit(2);
  }

  if (process.argv.includes('--once')) {
    const ok = await job({ rebuild });
    await pool.end();
    process.exit(ok ? 0 : 1);
  }

  // protect: skip a tick if the previous run is somehow still going.
  const cron = new Cron(config.schedule, { timezone: config.scheduleTz, protect: true }, () => job());
  console.log(`Elo updater scheduled "${config.schedule}" (${config.scheduleTz}); next run ${cron.nextRun()?.toISOString()}`);

  if (config.runOnStart) await job();

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      cron.stop();
      pool.end().finally(() => process.exit(0));
    });
  }
}

main();
