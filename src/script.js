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

loadNavbar();
// Only the home page has the rankings form.
if (document.getElementById('season-form')) init();
