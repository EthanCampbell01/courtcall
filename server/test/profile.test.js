const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser, seedDraw } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

test("a profile shows form, how often they back underdogs, their best run and the badges they've earned", async () => {
  const { c: me } = await registerUser(ctx.base, 'viewer');
  const { c, user } = await registerUser(ctx.base, 'hunter');
  const d = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [
    { player1_name: 'A1', player2_name: 'B1' }, { player1_name: 'A2', player2_name: 'B2' },
    { player1_name: 'A3', player2_name: 'B3' }, { player1_name: 'A4', player2_name: 'B4' },
    { player1_name: 'A5', player2_name: 'B5' }, { player1_name: 'A6', player2_name: 'B6' },
  ] });
  const ms = d.matches;
  // Five right in a row, the third one a long shot with the exact score, then a wrong one.
  for (const [i, m] of ms.entries()) {
    await c.post('/api/predictions', { match_id: m.id, predicted_winner: `A${i + 1}`, predicted_sets: 2, ...(i === 2 ? { predicted_score: '6-3 6-4' } : {}) });
  }
  ctx.db.prepare('UPDATE predictions SET winner_points = 25 WHERE match_id = ?').run(ms[2].id);
  const anon = client(ctx.base);
  for (const [i, m] of ms.entries()) {
    await anon.post('/api/admin/results', { match_id: m.id, winner_name: i === 5 ? 'B6' : `A${i + 1}`, score: i === 5 ? '1-6 1-6' : '6-3 6-4' }, admin);
    ctx.db.prepare('UPDATE predictions SET scored_at = ? WHERE match_id = ?').run(new Date(Date.UTC(2026, 10, 1 + i)).toISOString(), m.id);
  }

  const p = (await me.get(`/api/users/${user.username}`)).body;
  assert.deepEqual(p.form, [false, true, true, true, true, true], 'latest first: the miss, then five right');
  assert.equal(p.best_streak, 5);
  assert.equal(p.underdog_share, 17, '1 of 6 picks backed the outsider');
  const ids = p.badges.map(b => b.id);
  assert.ok(ids.includes('long_shot'), 'called a long shot');
  assert.ok(ids.includes('exact'), 'called an exact score');
  assert.ok(ids.includes('streak5'), 'five in a row');
  assert.ok(!ids.includes('streak10'));
  assert.equal(p.recent[0].winner_name, 'B6', 'recent results run latest first, like the form strip');
  assert.ok(p.best.every(b => b.predicted_winner === b.winner_name), 'best calls are right calls, not set points on a miss');
});

test('a new player has no form, no badges and nothing to divide by', async () => {
  const { c: me } = await registerUser(ctx.base, 'looker');
  const { user } = await registerUser(ctx.base, 'newbie');
  const p = (await me.get(`/api/users/${user.username}`)).body;
  assert.deepEqual(p.form, []);
  assert.deepEqual(p.badges, []);
  assert.equal(p.best_streak, 0);
  assert.equal(p.underdog_share, null);
});

test("a rival's profile shows your head-to-head on the matches you both picked", async () => {
  const { c: me, user: mine } = await registerUser(ctx.base, 'rivalme');
  const { c: them, user: theirs } = await registerUser(ctx.base, 'rivalthem');
  const lg = (await me.post('/api/leagues', { name: 'Rivals' })).body;
  await them.post('/api/leagues/join', { invite_code: lg.invite_code });
  const { matches: ms } = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [
    { player1_name: 'R1', player2_name: 'S1' }, { player1_name: 'R2', player2_name: 'S2' }, { player1_name: 'R3', player2_name: 'S3' },
  ] });
  // Match 1: I'm right, they're wrong. Match 2: both right, same pick. Match 3: only I picked.
  await me.post('/api/predictions', { match_id: ms[0].id, predicted_winner: 'R1', predicted_sets: 2 });
  await them.post('/api/predictions', { match_id: ms[0].id, predicted_winner: 'S1', predicted_sets: 3 });
  await me.post('/api/predictions', { match_id: ms[1].id, predicted_winner: 'R2', predicted_sets: 2 });
  await them.post('/api/predictions', { match_id: ms[1].id, predicted_winner: 'R2', predicted_sets: 2 });
  await me.post('/api/predictions', { match_id: ms[2].id, predicted_winner: 'R3', predicted_sets: 2 });
  const anon = client(ctx.base);
  for (const m of ms) await anon.post('/api/admin/results', { match_id: m.id, winner_name: m.player1_name, score: '6-1 6-1' }, admin);

  const p = (await me.get(`/api/users/${theirs.username}`)).body;
  assert.equal(p.rivalry.shared, 2);
  assert.equal(p.rivalry.you_won, 1);
  assert.equal(p.rivalry.they_won, 0);
  assert.equal(p.rivalry.level, 1);
  assert.equal(p.rivalry.agree, 50, 'same pick on 1 of 2');
  assert.ok(p.rivalry.you_points > p.rivalry.their_points);

  const mineSelf = (await me.get(`/api/users/${mine.username}`)).body;
  assert.equal(mineSelf.rivalry, null, 'no rivalry with yourself');
});

test('the recap names badges earned since the last visit', async () => {
  const { c, user } = await registerUser(ctx.base, 'badgefresh');
  const { matches: ms } = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [{ player1_name: 'T1', player2_name: 'U1' }] });
  await c.post('/api/predictions', { match_id: ms[0].id, predicted_winner: 'T1', predicted_sets: 2 });
  const since = new Date(Date.now() - 1000).toISOString();
  await client(ctx.base).post('/api/admin/results', { match_id: ms[0].id, winner_name: 'T1', score: '6-1 6-1' }, admin);
  const r = (await c.get(`/api/me/recap?since=${encodeURIComponent(since)}`)).body;
  assert.deepEqual(r.new_badges.map(b => b.id), ['first_win']);
  assert.ok(user.id);
  const later = (await c.get(`/api/me/recap?since=${encodeURIComponent(new Date().toISOString())}`)).body;
  assert.deepEqual(later.new_badges, [], 'already earned before this visit');
});
