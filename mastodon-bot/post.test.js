'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { formatPost } = require('./post');

const teams = [
  { rank: 1, name: 'Indiana', year: 2026, elo: 1612.4 },
  { rank: 2, name: 'Ohio St.', year: 2026, elo: 1580.6 },
];

test('lists each team in rank order with its rounded Elo', () => {
  const post = formatPost(teams, {
    siteUrl: 'https://www.therealncaaft25.com/',
    date: new Date('2026-12-14T14:00:00Z'),
  });
  assert.match(post, /^🏈 The Real NCAA Football Top 2\n2026 season, as of December 14, 2026\n/);
  assert.match(post, /\n1\. Indiana \(1612\)\n2\. Ohio St\. \(1581\)\n/);
  assert.match(post, /Full rankings: https:\/\/www\.therealncaaft25\.com\//);
});

test('refuses to post an empty ranking', () => {
  assert.throws(() => formatPost([], { siteUrl: 'x' }), /no rankings/);
});
