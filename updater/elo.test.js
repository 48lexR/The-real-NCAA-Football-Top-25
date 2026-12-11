'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { expectedScore, rateGame, divisionOf, tierOf, startingElo } = require('./elo');
const { parseGame } = require('./update');

test('equal ratings expect 0.5 and move 16 points', () => {
  assert.equal(expectedScore(1000, 1000), 0.5);
  assert.deepEqual(rateGame(1000, 1000, 1), [1016, 984]);
  assert.deepEqual(rateGame(1000, 1000, 0.5), [1000, 1000]);
});

test('matches the DESIGN.md formula for an FBS vs FCS upset', () => {
  // E(FCS) = 1 / (1 + 10^((1000 - 250) / 400)) ≈ 0.0134
  const e = 1 / (1 + 10 ** ((1000 - 250) / 400));
  const [fbs, fcs] = rateGame(1000, 250, 0);
  assert.equal(fcs, Math.round((250 + 32 * (1 - e)) * 100) / 100);
  assert.equal(fbs, Math.round((1000 + 32 * (0 - (1 - e))) * 100) / 100);
});

test('rating changes are zero-sum', () => {
  for (const [a, b, s] of [[1234.56, 987.65, 1], [250, 1100, 0], [800, 810, 0.5]]) {
    const [a2, b2] = rateGame(a, b, s);
    assert.ok(Math.abs(a2 + b2 - (a + b)) < 0.011);
  }
});

test('divisions come from conference', () => {
  assert.equal(divisionOf('sec'), 'FBS');
  assert.equal(divisionOf('big-sky'), 'FCS');
  assert.equal(divisionOf('siac'), null); // Division II
  assert.equal(divisionOf(''), null);
});

test('power conferences start at 1000 in every season', () => {
  for (const conference of ['acc', 'big-12', 'big-ten', 'sec']) {
    for (const season of [2021, 2023, 2024, 2026]) {
      assert.equal(startingElo({ name: 'X', conference }, season), 1000);
    }
  }
});

test('Pac-12 is power through 2023 and group from 2024', () => {
  assert.equal(tierOf({ name: 'Oregon', conference: 'pac-12' }, 2022), 'POWER');
  assert.equal(tierOf({ name: 'Oregon', conference: 'pac-12' }, 2023), 'POWER');
  assert.equal(tierOf({ name: 'Oregon St.', conference: 'pac-12' }, 2024), 'GROUP');
  assert.equal(startingElo({ name: 'Boise St.', conference: 'pac-12' }, 2026), 650);
});

test('group conferences start at 650', () => {
  for (const conference of ['american', 'cusa', 'mac', 'mountain-west', 'sun-belt']) {
    assert.equal(startingElo({ name: 'UTSA', conference }, 2023), 650);
    assert.equal(startingElo({ name: 'UTSA', conference }, 2026), 650);
  }
});

test('Notre Dame is the only power independent', () => {
  assert.equal(startingElo({ name: 'Notre Dame', conference: 'fbs-independent' }, 2026), 1000);
  assert.equal(startingElo({ name: 'UConn', conference: 'fbs-independent' }, 2026), 650);
  assert.equal(startingElo({ name: 'BYU', conference: 'fbs-independent' }, 2022), 650);
});

test('FCS starts at 250, including conferences renamed since 2021', () => {
  for (const conference of ['big-sky', 'asun', 'big-south', 'big-south-ovc', 'united-athletic']) {
    assert.equal(startingElo({ name: 'X', conference }, 2023), 250);
  }
  assert.equal(tierOf({ name: 'Edward Waters', conference: 'siac' }, 2026), null);
  assert.throws(() => startingElo({ name: 'Edward Waters', conference: 'siac' }, 2026));
});

test('parseGame skips non-final and non-D1 games', () => {
  const team = (short, conf, score) => ({ names: { short }, score, conferences: [{ conferenceSeo: conf }] });
  const base = { gameID: '1', startTimeEpoch: '1788019200', gameState: 'final' };

  const ok = parseGame({ ...base, home: team('TCU', 'big-12', '10'), away: team('North Carolina', 'acc', '15') });
  assert.equal(ok.home.score, 10);
  assert.equal(ok.away.division, 'FBS');

  assert.equal(parseGame({ ...base, gameState: 'pre', home: team('A', 'sec', ''), away: team('B', 'sec', '') }), null);
  assert.equal(parseGame({ ...base, home: team('Mercer', 'socon', '40'), away: team('Edward Waters', 'siac', '3') }), null);
});
