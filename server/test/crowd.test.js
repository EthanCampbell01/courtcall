const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser, seedDraw } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

test('once a match locks, players see how everyone picked it; never before, and never from fewer than 3 picks', async () => {
  const d = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [
    { player1_name: 'Ann Able', player2_name: 'Bea Bold' },
    { player1_name: 'Cat Cole', player2_name: 'Dee Dunn' },
    { player1_name: 'Eve Egan', player2_name: 'Fay Ford' },
  ] });
  const [busy, quiet, open] = d.matches;
  const players = [];
  for (const n of ['p1', 'p2', 'p3', 'p4']) players.push((await registerUser(ctx.base, n)).c);
  const picks = ['Ann Able', 'Ann Able', 'Ann Able', 'Bea Bold'];
  for (const [i, c] of players.entries()) {
    await c.post('/api/predictions', { match_id: busy.id, predicted_winner: picks[i], predicted_sets: 2 });
    await c.post('/api/predictions', { match_id: open.id, predicted_winner: 'Eve Egan', predicted_sets: 2 });
  }
  await players[0].post('/api/predictions', { match_id: quiet.id, predicted_winner: 'Cat Cole', predicted_sets: 2 });

  // Lock the first two by starting them; the third still takes picks.
  ctx.db.prepare("UPDATE matches SET status = 'in_progress' WHERE id IN (?, ?)").run(busy.id, quiet.id);

  const viewer = players[3];
  let crowd = (await viewer.get(`/api/tournaments/${d.tournamentId}/crowd`)).body;
  assert.deepEqual(crowd[busy.id], { p1: 3, p2: 0 + 1, total: 4 });
  assert.equal(crowd[quiet.id], undefined, 'one pick would give away whose it was');
  assert.equal(crowd[open.id], undefined, 'still open: no peeking');

  await client(ctx.base).post('/api/admin/results', { match_id: busy.id, winner_name: 'Bea Bold', score: '3-6 4-6' }, admin);
  crowd = (await viewer.get(`/api/tournaments/${d.tournamentId}/crowd`)).body;
  assert.deepEqual(crowd[busy.id], { p1: 3, p2: 1, total: 4, called: 1 });

  assert.equal((await client(ctx.base).get(`/api/tournaments/${d.tournamentId}/crowd`)).status, 401);
});
