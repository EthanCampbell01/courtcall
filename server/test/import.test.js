// End-to-end import of a real tournament (Ballycastle Senior 2026, two draws),
// parsed from tournamentsoftware and stored as compact JSON in fixtures/.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer } = require('./helpers');

let ctx, importParsedEvents;
const rows = require('./fixtures/ballycastle-2026-parsed.json');
const toMatches = (list) => list.map(([tiMatchId, roundName, p1, s1, p2, s2, w, score, time]) => ({
  tiMatchId, roundName, player1_name: p1, player1_seed: s1, player2_name: p2, player2_seed: s2,
  winner_name: w === 1 ? p1 : w === 2 ? p2 : null, score, sets_played: score ? score.split(' ').length : null,
  scheduled_time: time, status: w ? 'completed' : 'upcoming',
}));

before(async () => {
  ctx = await bootServer();
  ({ importParsedEvents } = require('../scraper'));
  ctx.db.prepare("INSERT INTO tournaments (id, name, club, dates) VALUES ('bally26','Ballycastle Senior 2026','Ballycastle TC','8-15 Aug')").run();
  importParsedEvents(ctx.db, 'bally26', Object.entries(rows).map(([name, list], i) => ({
    event: { name, drawId: String(i + 1) }, eventId: `bally26-${i + 1}`, matches: toMatches(list),
  })));
});
after(() => ctx.server.close());

test('main and consolation draws become separate events', () => {
  const names = ctx.db.prepare("SELECT name FROM events WHERE tournament_id = 'bally26' ORDER BY name").all().map(e => e.name);
  assert.deepEqual(names, ['Mens Singles A', 'Mens Singles A (Consolation)', 'Mixed Doubles A', 'Mixed Doubles A (Consolation)']);
});

test('Ballycastle events are detected as one set', () => {
  const formats = ctx.db.prepare("SELECT DISTINCT format FROM events WHERE tournament_id = 'bally26'").all().map(e => e.format);
  assert.deepEqual(formats, ['one_set']);
});

test('rounds run from first round to final', () => {
  const rounds = ctx.db.prepare("SELECT name FROM rounds WHERE event_id = 'bally26-1' ORDER BY round_order").all().map(r => r.name);
  assert.deepEqual(rounds, ['Round of 16', 'Quarter final', 'Semi final', 'Final']);
});

test('a finished match with no score is recorded as a walkover', () => {
  const m = ctx.db.prepare("SELECT score FROM matches WHERE id = 'bally26-1-ti310'").get();
  assert.equal(m.score, 'W/O');
});

test('seeds are stored, so the upset bonus works (unseeded Guzhar beat top seed Moore)', () => {
  const m = ctx.db.prepare("SELECT player1_seed, winner_name FROM matches WHERE id = 'bally26-1-ti309'").get();
  assert.equal(m.player1_seed, 1);
  assert.equal(m.winner_name, 'Peter Guzhar');
});
