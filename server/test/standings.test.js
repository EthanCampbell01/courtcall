const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser, seedDraw } = require('./helpers');

let ctx, a, b, outsider, t1, t2;
const soon = () => new Date(Date.now() + 864e5).toISOString();

before(async () => {
  ctx = await bootServer();
  a = await registerUser(ctx.base, 'sa');
  b = await registerUser(ctx.base, 'sb');
  outsider = await registerUser(ctx.base, 'so');
  for (const p of [a, b]) await p.c.post('/api/circuits/join', { circuit_id: 'ti-ulster' });
  t1 = await seedDraw(ctx.base, { deadline: soon(), matches: [{ player1_name: 'Al', player2_name: 'Bo' }] });
  t2 = await seedDraw(ctx.base, { deadline: soon(), matches: [{ player1_name: 'Cy', player2_name: 'Di' }, { player1_name: 'Ed', player2_name: 'Fi' }] });
  ctx.db.prepare("UPDATE tournaments SET circuit_id = 'ti-ulster', start_date = '2027-07-01' WHERE id IN (?, ?)").run(t1.tournamentId, t2.tournamentId);
  await a.c.post('/api/predictions', { match_id: t1.matches[0].id, predicted_winner: 'Al', predicted_sets: 2, predicted_score: '6-0 6-0' });
  await a.c.post('/api/predictions', { match_id: t2.matches[0].id, predicted_winner: 'Di', predicted_sets: 2 });
  await b.c.post('/api/predictions', { match_id: t1.matches[0].id, predicted_winner: 'Bo', predicted_sets: 2 });
  await b.c.post('/api/predictions', { match_id: t2.matches[1].id, predicted_winner: 'Ed', predicted_sets: 2 }); // stays unresulted
  const adm = client(ctx.base);
  await adm.post('/api/admin/results', { match_id: t1.matches[0].id, winner_name: 'Al', score: '6-0 6-0' }, admin);
  await adm.post('/api/admin/results', { match_id: t2.matches[0].id, winner_name: 'Cy', score: '6-3 6-3' }, admin);
});
after(() => ctx.server.close());

test('season standings add up points across every tournament in the circuit', async () => {
  const res = await a.c.get('/api/circuits/ulster/standings?season=2027');
  assert.equal(res.status, 200);
  const [first, second] = res.body.standings;
  assert.equal(first.username, a.user.username);
  assert.equal(first.points, 45); // 40 for the perfect call + 5 for the right set count on the miss
  assert.equal(first.picks, 2);
  assert.equal(first.winners, 1);
  assert.equal(first.tournaments, 2);
  assert.equal(second.username, b.user.username);
  assert.equal(second.points, 5); // right set count, wrong winner
  assert.equal(res.body.me.rank, 1);
});

test('standings are for circuit members only', async () => {
  assert.equal((await outsider.c.get('/api/circuits/ulster/standings')).status, 403);
});

test('a profile shows totals and only revealed picks', async () => {
  const res = await b.c.get(`/api/users/${a.user.username}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.display_name, 'sa');
  assert.equal(res.body.totals.points, 45);
  assert.equal(res.body.recent.length, 2);
  assert.ok(res.body.recent.every(p => p.match_status === 'completed'));
  const bProfile = await a.c.get(`/api/users/${b.user.username}`);
  assert.ok(!bProfile.body.recent.some(p => p.predicted_winner === 'Ed'), 'an open pick leaked');
  assert.equal(res.body.best[0].points_earned, 40);
});

test('unknown profiles are a 404', async () => {
  assert.equal((await a.c.get('/api/users/nobody_here')).status, 404);
});

test('the season table updates as soon as a new result or a correction comes in', async () => {
  const pts = async () => (await b.c.get('/api/circuits/ulster/standings?season=2027')).body.standings.find(s => s.username === b.user.username).points;
  const before = await pts(); // builds the shared table
  const adm = client(ctx.base);
  await adm.post('/api/admin/results', { match_id: t2.matches[1].id, winner_name: 'Ed', score: '6-2 6-2' }, admin);
  const after = await pts();
  assert.ok(after > before, `Ed's win should count straight away (${before} → ${after})`);
  await adm.del(`/api/admin/results/${t2.matches[1].id}`, {}, admin);
  assert.equal(await pts(), before, 'clearing the result takes the points off again');
});
