// Form guide: each player's record, recent results and head-to-head, from matches we hold.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, registerUser } = require('./helpers');

let ctx, c;
before(async () => {
  ctx = await bootServer();
  ({ c } = await registerUser(ctx.base, 'formfan'));
  const db = ctx.db;
  db.prepare("INSERT INTO tournaments (id, name, club, dates, start_date) VALUES ('ft1','Spring Open','Club A','May','2026-05-01'), ('ft2','Summer Open','Club B','July','2026-07-01')").run();
  db.prepare("INSERT INTO events (id, tournament_id, code, name) VALUES ('fe1','ft1','MS','MS'), ('fe2','ft2','MS','MS'), ('fe3','ft2','MD','MD')").run();
  db.prepare("INSERT INTO rounds (id, event_id, name, round_order) VALUES ('fr1','fe1','Semi final',1), ('fr2','fe1','Final',2), ('fr3','fe2','Quarter final',1), ('fr4','fe2','Semi final',2), ('fr5','fe3','Final',1)").run();
  const m = db.prepare("INSERT INTO matches (id, round_id, player1_name, player2_name, status, winner_name, score, scheduled_time, match_order) VALUES (?,?,?,?,?,?,?,?,1)");
  m.run('fm1', 'fr1', 'Ann Lee', 'Bea Moss', 'completed', 'Ann Lee', '6-2 6-3', '2026-05-02T10:00');
  m.run('fm2', 'fr2', 'Ann Lee [1]', 'Cara Nolan', 'completed', 'Cara Nolan', '4-6 6-7', '2026-05-03T10:00');
  m.run('fm3', 'fr3', 'Bea Moss', 'Ann Lee', 'completed', 'Ann Lee', 'W/O', '2026-07-02T10:00');
  m.run('fm4', 'fr4', 'Ann Lee', 'Bye', 'completed', 'Ann Lee', 'Bye', null);
  m.run('fm5', 'fr4', 'Ann Lee', 'Bea Moss', 'upcoming', null, null, '2027-07-03T10:00');
  m.run('fm6', 'fr5', 'Ann Lee / Dee Ross', 'Bea Moss / Eve Park', 'completed', 'Bea Moss / Eve Park', '6-4 6-4', '2026-07-04T10:00');
});
after(() => ctx.server.close());

test('form shows each player\'s record, ignoring byes, newest first', async () => {
  const res = await c.get('/api/matches/fm5/form');
  assert.equal(res.status, 200);
  const ann = res.body.player1;
  assert.equal(ann.played, 3);          // fm1, fm2, fm3 (fm4 is a bye; fm6 is doubles)
  assert.equal(ann.won, 2);
  assert.deepEqual(ann.recent.map(r => r.result), ['W', 'L', 'W']);
  assert.equal(ann.recent[0].walkover, true);
  assert.equal(ann.recent[1].opponent, 'Cara Nolan');
});

test('names match with or without seeds and capitals', async () => {
  const res = await c.get('/api/matches/fm5/form');
  assert.ok(res.body.player1.recent.some(r => r.tournament === 'Spring Open' && r.round === 'Final'));
});

test('head-to-head counts completed meetings between the two', async () => {
  const res = await c.get('/api/matches/fm5/form');
  assert.deepEqual(res.body.h2h.map(h => h.winner), ['Ann Lee', 'Ann Lee']);
});

test('doubles teams get their own record', async () => {
  ctx.db.prepare("INSERT INTO matches (id, round_id, player1_name, player2_name, status, match_order) VALUES ('fm7','fr5','Bea Moss / Eve Park','Ann Lee / Dee Ross','upcoming',2)").run();
  const res = await c.get('/api/matches/fm7/form');
  assert.equal(res.body.player1.played, 1);
  assert.equal(res.body.player1.won, 1);
});

test('form needs a signed-in user', async () => {
  const res = await fetch(`${ctx.base}/api/matches/fm5/form`);
  assert.equal(res.status, 401);
});
