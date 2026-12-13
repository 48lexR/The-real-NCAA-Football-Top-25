'use strict';

const RANKINGS_URL = '/api/v1/rankings';
const FIRST_SEASON = 1995;
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 500; // the API's maximum
const DEFAULT_DIVISION = 'FBS';

// The current season: games before July belong to the previous year's season
// (same rule as the updater). Keeps the menu up to date without edits.
const currentSeason = () => {
  const now = new Date();
  return now.getMonth() < 6 ? now.getFullYear() - 1 : now.getFullYear();
};

const showMessage = (container, text) => {
  const p = document.createElement('p');
  p.className = 'message';
  p.textContent = text;
  container.replaceChildren(p);
};

const SLUG_PATTERN = /^[a-z0-9-]{1,100}$/; // what the proxy's /logos/ route accepts

// The team's logo, or an empty placeholder of the same size (no slug, or the
// logo fails to load) so names stay lined up. Logos come from nginx's cache of
// ncaa-api, not the rate-limited API. alt="" because the name is right beside it.
const teamLogo = (slug) => {
  const box = document.createElement('span');
  box.className = 'logo';
  if (!slug || !SLUG_PATTERN.test(slug)) return box;

  const picture = document.createElement('picture');
  const dark = document.createElement('source');
  dark.media = '(prefers-color-scheme: dark)';
  dark.srcset = `/logos/${slug}.svg?dark=true`;

  const img = document.createElement('img');
  img.src = `/logos/${slug}.svg`;
  img.alt = '';
  img.width = 24;
  img.height = 24;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.addEventListener('error', () => picture.remove(), { once: true });

  picture.append(dark, img);
  box.append(picture);
  return box;
};

// Each load gets a number; a response that arrives after a newer request
// was made is dropped, so fast clicks on "Go" can't show the wrong season.
let latestRequest = 0;

const loadRankings = async (season, limit, division) => {
  const request = ++latestRequest;
  const content = document.getElementById('content');
  showMessage(content, `Loading ${season} ${division} rankings…`);

  let teams;
  try {
    const query = new URLSearchParams({ year: season, division, limit });
    const res = await fetch(`${RANKINGS_URL}?${query}`);
    if (res.status === 429) {
      if (request === latestRequest) showMessage(content, 'Too many requests. Wait a moment, then press Go again.');
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    teams = await res.json();
  } catch (err) {
    if (request !== latestRequest) return;
    console.error('Failed to load rankings:', err);
    showMessage(content, 'Rankings are unavailable right now. Please try again later.');
    return;
  }
  if (request !== latestRequest) return;

  if (teams.length === 0) {
    showMessage(content, `No ${division} rankings are available for ${season}.`);
    return;
  }

  const list = document.createElement('ol');
  list.className = 'rankings';

  for (const team of teams) {
    const item = document.createElement('li');

    const rank = document.createElement('span');
    rank.className = 'rank';
    rank.textContent = team.rank;

    const name = document.createElement('span');
    name.className = 'team';
    name.textContent = team.name; // textContent, never innerHTML: names are external data

    const elo = document.createElement('span');
    elo.className = 'elo';
    elo.textContent = `Elo ${team.elo.toFixed(2)}`;

    item.append(rank, teamLogo(team.slug), name, elo);
    list.append(item);
  }

  // teams.length, not the requested number: a season may have fewer teams.
  const heading = document.createElement('h2');
  heading.textContent = `${season} ${division} Top ${teams.length}`;

  content.replaceChildren(heading, list);
};

// Empty or out-of-range input means the default.
const parseLimit = (value) => {
  const n = Number(value);
  return value !== '' && value !== null && Number.isInteger(n) && n >= 1 && n <= MAX_LIMIT ? n : DEFAULT_LIMIT;
};

// Anything other than FCS (any case) means the default, FBS.
const parseDivision = (value) => (String(value).toUpperCase() === 'FCS' ? 'FCS' : DEFAULT_DIVISION);

const init = () => {
  const form = document.getElementById('season-form');
  const select = document.getElementById('season');
  const limitInput = document.getElementById('limit');
  const divisionSelect = document.getElementById('division');
  const last = currentSeason();

  for (let year = last; year >= FIRST_SEASON; year--) {
    select.append(new Option(String(year), String(year)));
  }

  // The address bar holds the view (?year=2024&division=FCS&limit=50), so
  // links can be shared and back/forward move between views. Defaults
  // (FBS, 25) are left out of the URL.
  const fromUrl = () => {
    const params = new URLSearchParams(location.search);
    const year = Number(params.get('year'));
    const limitParam = params.get('limit');
    return {
      season: year >= FIRST_SEASON && year <= last ? year : last,
      division: parseDivision(params.get('division')),
      limit: parseLimit(limitParam),
      limitText: limitParam !== null && parseLimit(limitParam) === Number(limitParam) ? limitParam : '',
    };
  };

  const show = ({ season, division, limit, limitText }) => {
    select.value = String(season);
    divisionSelect.value = division;
    limitInput.value = limitText;
    loadRankings(season, limit, division);
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const season = Number(select.value);
    const division = parseDivision(divisionSelect.value);
    const limitText = limitInput.value.trim();
    const limit = parseLimit(limitText);

    const url = new URL(location.href);
    url.searchParams.set('year', season);
    if (division === DEFAULT_DIVISION) url.searchParams.delete('division');
    else url.searchParams.set('division', division);
    if (limitText === '') url.searchParams.delete('limit');
    else url.searchParams.set('limit', limit);
    history.pushState(null, '', url);

    loadRankings(season, limit, division);
  });

  window.addEventListener('popstate', () => show(fromUrl()));

  show(fromUrl());
};

const NAV_LINKS = [
  { name: 'Home', href: 'index.html' },
  { name: 'What is this?', href: 'about.html' },
  { name: 'Contact Information', href: 'contact.html' },
    { name: 'Privacy Policy', href: 'privacy.html' },
    { name: 'Scoreboard', href: 'scoreboard.html' }
];

// Builds the same menu on every page, marking the page you're on.
const loadNavbar = () => {
  const navbar = document.getElementById('nav');
  if (!navbar) return;

  const page = location.pathname.split('/').pop() || 'index.html';
  const list = document.createElement('ul');

  for (const { name, href } of NAV_LINKS) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = href;
    link.textContent = name;
    if (href === page) link.setAttribute('aria-current', 'page');
    item.append(link);
    list.append(item);
  }

  navbar.replaceChildren(list);
};

// ---------------------------------------------------------------------------
// Scoreboard (scoreboard.html)
// ---------------------------------------------------------------------------
const SCOREBOARD_URL = '/api/v1/scoreboard';

// Display names for ncaa-api's conference slugs (the ones updater/elo.js
// knows). An unknown slug is shown as-is.
const CONFERENCE_NAMES = {
  acc: 'ACC', american: 'American', 'big-12': 'Big 12', 'big-ten': 'Big Ten', cusa: 'Conference USA',
  'fbs-independent': 'FBS Independents', mac: 'MAC', 'mountain-west': 'Mountain West', 'pac-12': 'Pac-12',
  sec: 'SEC', 'sun-belt': 'Sun Belt',
  'big-sky': 'Big Sky', caa: 'CAA', 'fcs-independent': 'FCS Independents', 'ivy-league': 'Ivy League',
  meac: 'MEAC', mvfc: 'Missouri Valley', nec: 'NEC', ovc: 'OVC', patriot: 'Patriot League',
  pioneer: 'Pioneer League', socon: 'SoCon', southland: 'Southland', swac: 'SWAC', uac: 'UAC', 'uac-': 'UAC',
  asun: 'ASUN', 'big-south': 'Big South', 'big-south-ovc': 'Big South-OVC', 'united-athletic': 'United Athletic',
};
const conferenceName = (slug) => CONFERENCE_NAMES[slug] ?? slug;

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
// Week dates are calendar dates ('2026-12-15'): format them in UTC so they
// don't shift a day in the visitor's time zone.
const weekDayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

const weekLabel = ({ week, start, end }) => {
  const from = weekDayFormat.format(new Date(start));
  const to = weekDayFormat.format(new Date(end));
  return `Week ${week} (${from === to ? from : `${from} – ${to}`})`;
};

const signed = (n) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(1)}`;

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // never innerHTML: names are external data
  return node;
};

const recordText = (r) => `${r.wins}-${r.losses}`;

// One team's column at the edge of the card: big logo, its name and record,
// then its conference and conference record.
const teamColumn = (side, isHome, favorite) => {
  const column = el('div', `sb-team ${isHome ? 'home' : 'away'}${favorite ? ' favorite' : ''}`);
  const name = el('span', 'sb-name');
  if (side.rank) name.append(el('span', 'poll-rank', `#${side.rank}`), ' ');
  name.append(side.name || 'TBD');
  if (side.record) name.append(' ', el('span', 'sb-record', recordText(side.record)));
  column.append(teamLogo(side.slug), name);

  if (side.conference) {
    const conf = el('span', 'sb-conference', conferenceName(side.conference));
    if (side.conferenceRecord) conf.append(' ', el('span', 'sb-record', recordText(side.conferenceRecord)));
    column.append(conf);
  }
  column.append(el('span', `tag${isHome ? '' : ' tag-quiet'}`, isHome ? 'Home' : 'Away'));
  return column;
};

// The numbers in the middle: one row per stat, away | label | home.
const statRow = (label, awayText, homeText, className = '') => {
  const row = el('div', `sb-row ${className}`.trim());
  row.append(el('span', 'sb-away', awayText), el('span', 'sb-label', label), el('span', 'sb-home', homeText));
  return row;
};

const gameCard = (game) => {
  const card = el('article', 'game');
  const live = game.state === 'live';
  const { away, home } = game;
  const rated = away.winProbability !== null && home.winProbability !== null;
  // Home's percentage is what away's leaves, so the two always add up to 100%.
  const awayPct = rated ? Math.round(away.winProbability * 100) : null;

  const meta = [];
  if (game.startTime) {
    const start = new Date(game.startTime);
    meta.push(dayFormat.format(start));
    meta.push(game.timeKnown ? timeFormat.format(start) : 'Time TBA');
  }
  if (game.network) meta.push(game.network);
  const header = el('p', 'game-meta', meta.join(' · '));
  if (live) header.prepend(el('span', 'tag live', 'Live'), ' ');

  const center = el('div', 'sb-center');
  center.append(header);

  if (live && away.score !== null && home.score !== null) {
    center.append(statRow('Score', String(away.score), String(home.score), 'sb-score'));
  }

  if (rated) {
    const chance = statRow('To win', `${awayPct}%`, `${100 - awayPct}%`, 'sb-chance');
    if (awayPct !== 50) chance.classList.add(awayPct > 50 ? 'away-favored' : 'home-favored');
    center.append(chance);
  }

  const eloText = (side) => (side.elo === null ? 'Unrated' : side.elo.toFixed(0));
  center.append(statRow('Elo', eloText(away), eloText(home)));
  if (rated) {
    center.append(
      statRow('If they win', signed(away.eloChange.win), signed(home.eloChange.win), 'sb-stakes'),
      statRow('If they lose', signed(away.eloChange.loss), signed(home.eloChange.loss), 'sb-stakes'),
    );
  }

  card.append(
    teamColumn(away, false, rated && away.winProbability > home.winProbability),
    center,
    teamColumn(home, true, rated && home.winProbability > away.winProbability),
  );
  return card;
};

const initScoreboard = () => {
  const divisionSelect = document.getElementById('sb-division');
  const weekSelect = document.getElementById('sb-week');
  const conferenceSelect = document.getElementById('sb-conference');
  const content = document.getElementById('scoreboard');

  let board = null;    // the last response
  let conference = ''; // '' = all conferences
  let urlWeek = null;  // the week asked for; null = the default week
  let latest = 0;      // drops responses that arrive after a newer request

  // The address bar holds the view (?division=FCS&week=16&conference=sec).
  // FBS, the default week and all conferences are left out of it.
  const fromUrl = () => {
    const params = new URLSearchParams(location.search);
    const week = Number(params.get('week'));
    return {
      division: parseDivision(params.get('division')),
      week: Number.isInteger(week) && week > 0 ? week : null,
      conference: params.get('conference') ?? '',
    };
  };

  const pushUrl = (division, week, conf) => {
    const url = new URL(location.href);
    const set = (key, value) => (value ? url.searchParams.set(key, value) : url.searchParams.delete(key));
    set('division', division === DEFAULT_DIVISION ? '' : division);
    set('week', week ?? '');
    set('conference', conf);
    history.pushState(null, '', url);
  };

  const fillWeeks = () => {
    // Weeks from the current one on, plus the shown one if it is earlier.
    const from = Math.min(board.currentWeek ?? 1, board.week ?? Infinity);
    weekSelect.replaceChildren(...board.weeks
      .filter((w) => w.week >= from && w.count > 0)
      .map((w) => new Option(weekLabel(w), String(w.week))));
    if (board.week !== null && !board.weeks.some((w) => w.week === board.week)) {
      weekSelect.append(new Option(`Week ${board.week}`, String(board.week)));
    }
    weekSelect.value = board.week === null ? '' : String(board.week);
  };

  // Conferences of the teams playing this week, alphabetically; the chosen
  // one stays listed even when none of its teams play.
  const fillConferences = () => {
    const slugs = new Set();
    for (const g of board.games) for (const s of [g.away, g.home]) if (s.conference) slugs.add(s.conference);
    if (conference) slugs.add(conference);
    const options = [...slugs]
      .map((slug) => [conferenceName(slug), slug])
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, slug]) => new Option(label, slug));
    conferenceSelect.replaceChildren(new Option('All', ''), ...options);
    conferenceSelect.value = conference;
  };

  const render = () => {
    fillConferences();
    // A game is in a conference if either team is.
    const games = board.games.filter((g) => !conference || g.away.conference === conference || g.home.conference === conference);

    if (board.week === null) {
      showMessage(content, `No ${board.division} games are left this season.`);
      return;
    }
    if (games.length === 0) {
      const where = conference ? ` for ${conferenceName(conference)}` : '';
      showMessage(content, `No upcoming ${board.division} games${where} in week ${board.week}.`);
      return;
    }
    const list = el('div', 'games');
    list.append(...games.map(gameCard));
    const count = el('p', 'message', `${games.length} upcoming game${games.length === 1 ? '' : 's'}`);
    content.replaceChildren(count, list);
  };

  const load = async (division, week) => {
    const request = ++latest;
    urlWeek = week;
    showMessage(content, `Loading ${division} games…`);
    try {
      const query = new URLSearchParams({ division });
      if (week !== null) query.set('week', week);
      const res = await fetch(`${SCOREBOARD_URL}?${query}`);
      if (request !== latest) return;
      if (res.status === 429) {
        showMessage(content, 'Too many requests. Wait a moment, then try again.');
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (request !== latest) return;
      board = data;
    } catch (err) {
      if (request !== latest) return;
      console.error('Failed to load the scoreboard:', err);
      showMessage(content, 'The scoreboard is unavailable right now. Please try again later.');
      return;
    }
    fillWeeks();
    render();
  };

  const show = (view) => {
    divisionSelect.value = view.division;
    conference = view.conference;
    load(view.division, view.week);
  };

  // League and week need new data; the conference filter doesn't.
  divisionSelect.addEventListener('change', () => {
    const division = parseDivision(divisionSelect.value);
    conference = ''; // conferences differ between FBS and FCS
    pushUrl(division, null, conference);
    load(division, null);
  });
  weekSelect.addEventListener('change', () => {
    const week = Number(weekSelect.value);
    pushUrl(parseDivision(divisionSelect.value), week, conference);
    load(parseDivision(divisionSelect.value), week);
  });
  conferenceSelect.addEventListener('change', () => {
    conference = conferenceSelect.value;
    pushUrl(parseDivision(divisionSelect.value), urlWeek, conference);
    if (board) render();
  });
  document.getElementById('scoreboard-form').addEventListener('submit', (event) => event.preventDefault());

  window.addEventListener('popstate', () => show(fromUrl()));
  show(fromUrl());
};

loadNavbar();
// Only the home page has the rankings form.
if (document.getElementById('season-form')) init();
// Only the scoreboard page has the scoreboard.
if (document.getElementById('scoreboard-form')) initScoreboard();
