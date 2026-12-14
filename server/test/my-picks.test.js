const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser, seedDraw } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

test('the Picks tab gets open picks, the latest results and season totals, not every pick ever', async () => {
  const { c } = await registerUser(ctx.base, 'picker');
  const n = 7;
  const { matches } = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: Array.from({ length: n }, (_, i) => ({ player1_name: `P${i}`, player2_name: `Q${i}` })) });
  for (const m of matches) await c.post('/api/predictions', { match_id: m.id, predicted_winner: m.player1_name, predicted_sets: 2 });
  const adm = client(ctx.base);
  // Five results: a miss, then four right in a row. Two matches stay open.
  for (let i = 0; i < 5; i++) {
    await adm.post('/api/admin/results', { match_id: matches[i].id, winner_name: i === 0 ? 'Q0' : `P${i}`, score: '6-2 6-2' }, admin);
    ctx.db.prepare('UPDATE predictions SET scored_at = ? WHERE match_id = ?').run(new Date(Date.UTC(2026, 10, 1 + i)).toISOString(), matches[i].id);
  }

  const res = await c.get('/api/me/picks?recent=3');
  assert.equal(res.status, 200);
  assert.equal(res.body.open.length, 2);
  assert.equal(res.body.recent.length, 3, 'only the latest three results');
  assert.equal(res.body.recent[0].match_id, matches[4].id, 'latest first');
  assert.equal(res.body.summary.scored, 5);
  assert.equal(res.body.summary.right, 4);
  assert.equal(res.body.summary.streak, 4);
  assert.equal(res.body.summary.older, 2, 'two older results not sent');
  assert.ok(res.body.summary.points > 0);
  assert.ok(res.body.open.every(p => 'is_locked' in p));
});

test('the Picks tab needs you signed in', async () => {
  assert.equal((await client(ctx.base).get('/api/me/picks')).status, 401);
});
