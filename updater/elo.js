'use strict';

// Elo math and team classification. Pure functions, no I/O (see DESIGN.md).

const K = 32;

// Starting Elo by tier. Ratings reset to these every season.
const START_ELO = {
  POWER: 1000, // Power Five through 2023, Power Four from 2024
  GROUP: 650,  // Group of Five through 2023, Group of Six from 2024
  FCS: 250,
};

// ncaa-api only reports the conference a team was in *that season* from 2021
// on. For 2020 and earlier it reports today's conference (e.g. UCF, Cincinnati,
// Houston and BYU show as Big 12 in 2019), which would put teams in the wrong
// tier, so earlier seasons are refused.
const FIRST_SUPPORTED_SEASON = 2021;

// The Pac-12 is a power conference through the 2023 season, its last before
// realignment; from 2024 it is part of the Group of Six.
const LAST_PAC12_POWER_SEASON = 2023;

const POWER_CONFERENCES = new Set(['acc', 'big-12', 'big-ten', 'sec']);

// FBS independents start in the group tier except these. Matched against the
// team's short name from ncaa-api.
const POWER_INDEPENDENTS = new Set(['Notre Dame']);

// Conference slugs as ncaa-api reports them (`conferenceSeo`), 2021 onward.
// Anything else (Division II/III, NAIA) is out of scope, and games against
// those teams are skipped.
const FBS_CONFERENCES = new Set([
  'acc', 'american', 'big-12', 'big-ten', 'cusa', 'fbs-independent',
  'mac', 'mountain-west', 'pac-12', 'sec', 'sun-belt',
]);
const FCS_CONFERENCES = new Set([
  'big-sky', 'caa', 'fcs-independent', 'ivy-league', 'meac', 'mvfc', 'nec',
  'ovc', 'patriot', 'pioneer', 'socon', 'southland', 'swac', 'uac',
  'uac-',            // ncaa-api's spelling for some UAC members (e.g. West Florida)
  'asun', 'big-south', // 2021-2022
  'big-south-ovc', 'united-athletic', // 2023 on
]);

/** 'FBS', 'FCS', or null for a team outside Division I. */
function divisionOf(conferenceSeo) {
  if (FBS_CONFERENCES.has(conferenceSeo)) return 'FBS';
  if (FCS_CONFERENCES.has(conferenceSeo)) return 'FCS';
  return null;
}

/** 'POWER', 'GROUP', 'FCS', or null for a team outside Division I. */
function tierOf({ name, conference }, season) {
  const division = divisionOf(conference);
  if (division !== 'FBS') return division;

  if (POWER_CONFERENCES.has(conference)) return 'POWER';
  if (conference === 'pac-12' && season <= LAST_PAC12_POWER_SEASON) return 'POWER';
  if (conference === 'fbs-independent' && POWER_INDEPENDENTS.has(name)) return 'POWER';
  return 'GROUP';
}

/** The Elo a team starts the given season with. */
function startingElo(team, season) {
  const tier = tierOf(team, season);
  if (!tier) throw new Error(`${team.name} (${team.conference}) is not in Division I`);
  return START_ELO[tier];
}

/** E(A) = 1 / (1 + 10^((R(B) - R(A)) / 400)) */
function expectedScore(ratingA, ratingB) {
  return 1 / (1 + 10 ** ((ratingB - ratingA) / 400));
}

/**
 * R'(A) = R(A) + K (S(A) - E(A)), applied to both teams at once.
 * scoreA is 1 for an A win, 0 for a loss, 0.5 for a tie.
 * Results are rounded to 2 places to match the DECIMAL(7,2) column, so the
 * in-memory value always equals what is stored.
 */
function rateGame(ratingA, ratingB, scoreA) {
  const delta = K * (scoreA - expectedScore(ratingA, ratingB));
  // B's change is exactly -delta, since S(B) = 1 - S(A) and E(B) = 1 - E(A).
  return [round2(ratingA + delta), round2(ratingB - delta)];
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

module.exports = {
  K,
  START_ELO,
  FIRST_SUPPORTED_SEASON,
  divisionOf,
  tierOf,
  startingElo,
  expectedScore,
  rateGame,
};
