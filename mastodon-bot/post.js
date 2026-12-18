'use strict';

// Builds the weekly post from /api/v1/rankings rows. Kept free of I/O so it
// can be tested on its own.

// GoToSocial's default limit is 5000 characters; ten teams fit easily.
function formatPost(teams, { siteUrl, date = new Date() } = {}) {
  if (!Array.isArray(teams) || teams.length === 0) {
    throw new Error('no rankings to post');
  }

  const season = teams[0].year;
  const day = date.toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York',
  });

  const lines = teams.map((t) => `${t.rank}. ${t.name} (${Math.round(t.elo)})`);

  return [
    `🏈 The Real NCAA Football Top ${teams.length}`,
    `${season} season, as of ${day}`,
    '',
    ...lines,
    '',
    `Full rankings: ${siteUrl}`,
    '',
    '#CollegeFootball #CFB',
  ].join('\n');
}

module.exports = { formatPost };
