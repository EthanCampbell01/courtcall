const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer } = require('./helpers');

let ctx, mergeEventDraw;
before(async () => {
  ctx = await bootServer();
  ({ mergeEventDraw } = require('../draw-merge'));
  ctx.db.prepare("INSERT INTO users (id, username, display_name, pin_hash) VALUES ('u1','u1','U1','x'), ('u2','u2','U2','x')").run();
  ctx.db.prepare("INSERT INTO tournaments (id, name, club, dates) VALUES ('t1','Merge Open','Club','July')").run();
});
after(() => ctx.server.close());

function draw(overrides = {}) {
  return {
    tournamentId: 't1', eventId: 't1-ms', eventName: "Men's Singles", eventCode: 'MS',
    rounds: [{
      id: 't1-ms-r1', name: 'Round 1', order: 1, deadline: '2030-01-01T10:00:00.000Z',
      matches: [
        { id: 'm1', player1_name: 'Mo Mac [1]', player2_name: 'Ned Nolan', status: 'upcoming', order: 1 },
        { id: 'm2', player1_name: 'Oli Orr', player2_name: 'Pat Price', status: 'upcoming', order: 2 },
      ],
      ...overrides.round,
    }],
  };
}

test('re-importing a draw keeps existing predictions', () => {
  mergeEventDraw(ctx.db, draw());
  ctx.db.prepare("INSERT INTO predictions (id, user_id, match_id, predicted_winner, predicted_sets) VALUES ('p1','u1','m1','Mo Mac [1]',2), ('p2','u2','m2','Pat Price',2)").run();
  mergeEventDraw(ctx.db, draw());
  assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM predictions').get().c, 2);
});

test('a pick follows the player when the scraped name changes', () => {
  const d = draw();
  d.rounds[0].matches[0].player1_name = 'Mo Mac';
  mergeEventDraw(ctx.db, d);
  assert.equal(ctx.db.prepare("SELECT predicted_winner w FROM predictions WHERE id='p1'").get().w, 'Mo Mac');
});

test('a re-import does not move an existing round deadline', () => {
  const d = draw();
  d.rounds[0].matches[0].player1_name = 'Mo Mac';
  d.rounds[0].deadline = '2031-05-05T00:00:00.000Z';
  mergeEventDraw(ctx.db, d);
  assert.equal(ctx.db.prepare("SELECT prediction_deadline d FROM rounds WHERE id='t1-ms-r1'").get().d, '2030-01-01T10:00:00.000Z');
});

test('scraped results are scored as soon as they appear', () => {
  const d = draw();
  d.rounds[0].matches[0].player1_name = 'Mo Mac';
  Object.assign(d.rounds[0].matches[1], { status: 'completed', winner_name: 'Pat Price', score: '6-2 6-1', sets_played: 2 });
  const stats = mergeEventDraw(ctx.db, d);
  assert.equal(stats.scored, 1);
  const p = ctx.db.prepare("SELECT points_earned, is_scored FROM predictions WHERE id='p2'").get();
  assert.equal(p.is_scored, 1);
  assert.equal(p.points_earned, 15);
});

test('matches that drop out of the draw are removed only if nobody picked them', () => {
  const d = draw();
  d.rounds[0].matches = [{ id: 'm2', player1_name: 'Oli Orr', player2_name: 'Pat Price', status: 'completed', winner_name: 'Pat Price', score: '6-2 6-1', order: 1 }];
  mergeEventDraw(ctx.db, d);
  assert.ok(ctx.db.prepare("SELECT id FROM matches WHERE id='m1'").get(), 'picked match was deleted');
});

test('an event keeps the format the scraper detected', () => {
  const d = draw();
  d.format = 'one_set';
  mergeEventDraw(ctx.db, d);
  assert.equal(ctx.db.prepare("SELECT format FROM events WHERE id='t1-ms'").get().format, 'one_set');
});

test('seeds from the draw are stored on the match', () => {
  const d = draw();
  d.rounds[0].matches[0].player1_name = 'Mo Mac';
  d.rounds[0].matches[0].player1_seed = 1;
  mergeEventDraw(ctx.db, d);
  assert.equal(ctx.db.prepare("SELECT player1_seed s FROM matches WHERE id='m1'").get().s, 1);
});
