'use strict';

// Weekly Mastodon bot: posts the current top 10 (GET /api/v1/rankings?limit=10)
// from an account on the project's own GoToSocial server, linking to the site.
// Off by default; see the Mastodon bot section of README.md.
//
//   node index.js              run on SCHEDULE
//   node index.js --once       post now and exit
//   node index.js --dry-run    print the post without posting (implies --once)

const { Cron } = require('croner');
const { GoToSocial } = require('./gotosocial');
const { formatPost } = require('./post');

const config = {
  rankingsUrl: process.env.RANKINGS_URL || 'http://app:8080/api/v1/rankings?limit=10',
  siteUrl: process.env.SITE_URL || 'https://www.therealncaaft25.com/',
  // Monday 09:00 Eastern: three hours after the Elo updater's run.
  schedule: process.env.SCHEDULE || '0 9 * * 1',
  scheduleTz: process.env.SCHEDULE_TZ || 'America/New_York',
  avatar: process.env.AVATAR_FILE || require('node:path').join(__dirname, 'avatar.png'),
};

const gts = new GoToSocial({
  baseUrl: process.env.GOTOSOCIAL_URL || 'http://gotosocial:8080',
  email: process.env.MASTODON_BOT_EMAIL,
  password: process.env.MASTODON_BOT_PASSWORD,
  token: process.env.MASTODON_BOT_TOKEN,       // optional: skips signing in
  tokenFile: process.env.TOKEN_FILE || '/data/token.json',
});

async function fetchRankings() {
  const res = await fetch(config.rankingsUrl, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`GET ${config.rankingsUrl}: HTTP ${res.status}`);
  return res.json();
}

async function buildPost() {
  return formatPost(await fetchRankings(), { siteUrl: config.siteUrl });
}

async function postRankings() {
  try {
    const status = await buildPost();
    await gts.authenticate();
    const posted = await gts.post(status);
    console.log(`Posted the top 10: ${posted.url}`);
    return true;
  } catch (err) {
    console.error('Posting the top 10 failed:', err.message);
    return false;
  }
}

// Retries until GoToSocial answers: on a fresh start it may still be
// setting up its database.
async function setUp() {
  for (let delay = 5; ; delay = Math.min(delay * 2, 300)) {
    try {
      const account = await gts.authenticate();
      await gts.updateProfile({
        displayName: 'The Real NCAA Football Top 10',
        note: `Every week, the top 10 teams by Elo from ${config.siteUrl}`,
        siteUrl: config.siteUrl,
      });
      if (await gts.setAvatar(config.avatar)) console.log('Uploaded the profile picture');
      const accepted = await gts.acceptFollowRequests();
      if (accepted) console.log(`Accepted ${accepted} pending follow request(s)`);
      console.log(`Signed in as @${account.acct}`);
      return;
    } catch (err) {
      console.error(`GoToSocial isn't ready (${err.message}); retrying in ${delay}s`);
      await new Promise((r) => setTimeout(r, delay * 1000));
    }
  }
}

async function main() {
  if (process.argv.includes('--dry-run')) {
    console.log(await buildPost());
    return;
  }
  if (process.argv.includes('--once')) {
    await setUp();
    process.exit((await postRankings()) ? 0 : 1);
  }

  await setUp();
  // protect: skip a tick if the previous post is somehow still going.
  const cron = new Cron(config.schedule, { timezone: config.scheduleTz, protect: true }, postRankings);
  console.log(`Mastodon bot scheduled "${config.schedule}" (${config.scheduleTz}); next post ${cron.nextRun()?.toISOString()}`);

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => { cron.stop(); process.exit(0); });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
