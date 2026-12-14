const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser, seedDraw } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

const setScoredAt = (matchId, iso) => ctx.db.prepare('UPDATE predictions SET scored_at = ? WHERE match_id = ?').run(iso, matchId);

test("a league's week: player of the week, call of the week and the biggest climber", async () => {
  const { c: ann } = await registerUser(ctx.base, 'Ann');
  const { c: bob } = await registerUser(ctx.base, 'Bob');
  const { c: cat } = await registerUser(ctx.base, 'Cat');
  const league = (await ann.post('/api/leagues', { name: 'Week League' })).body;
  for (const c of [bob, cat]) await c.post('/api/leagues/join', { invite_code: league.invite_code });

  const d = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [
    { player1_name: 'Old One', player2_name: 'Old Two' },
    { player1_name: 'Fav Player', player2_name: 'Long Shot' },
  ] });
  const [old, upset] = d.matches;
  // Last month: Ann and Bob called it, Cat didn't.
  await ann.post('/api/predictions', { match_id: old.id, predicted_winner: 'Old One', predicted_sets: 2 });
  await bob.post('/api/predictions', { match_id: old.id, predicted_winner: 'Old One', predicted_sets: 2 });
  await cat.post('/api/predictions', { match_id: old.id, predicted_winner: 'Old Two', predicted_sets: 2 });
  // This week: only Cat backs the long shot.
  await ann.post('/api/predictions', { match_id: upset.id, predicted_winner: 'Fav Player', predicted_sets: 2 });
  await cat.post('/api/predictions', { match_id: upset.id, predicted_winner: 'Long Shot', predicted_sets: 2 });

  const anon = client(ctx.base);
  await anon.post('/api/admin/results', { match_id: old.id, winner_name: 'Old One', score: '6-1 6-1' }, admin);
  setScoredAt(old.id, new Date(Date.now() - 30 * 864e5).toISOString());
  await anon.post('/api/admin/results', { match_id: upset.id, winner_name: 'Long Shot', score: '4-6 2-6' }, admin);

  const week = (await bob.get(`/api/leagues/${league.id}/week`)).body;
  assert.equal(week.player.display_name, 'Cat');
  assert.ok(week.player.points > 0);
  assert.equal(week.call.display_name, 'Cat');
  assert.equal(week.call.backed, 'Long Shot');
  assert.equal(week.call.against, 'Fav Player');
  assert.equal(week.climber.display_name, 'Cat');
  assert.equal(week.climber.from, 3);
  assert.equal(week.climber.to, 1);
  assert.equal(week.player.level_with, 0);

  // The Leagues list shows where you stand in each.
  const mine = (await cat.get('/api/leagues/user/' + (await cat.get('/api/auth/me')).body.id)).body.find(l => l.id === league.id);
  assert.equal(mine.my_rank, 1);
  assert.ok(mine.my_points > 0);
  assert.equal(mine.my_move, 2);
  assert.equal(mine.leader.points, mine.my_points, 'level at the top with Ann');
  assert.equal(mine.my_level_with, 1);
  assert.equal(mine.tv_token, undefined);
  assert.equal(week.results, 1, 'one result in the league this week');
  const { body: detail } = await bob.get(`/api/leagues/${league.id}`);
  const catId = detail.members.find(m => m.display_name === 'Cat').id;
  assert.equal(week.moves[catId], 2, 'Cat up two places, for the arrows on the table');
  assert.equal(JSON.stringify({ ...week, moves: undefined }).includes('"id"'), false, 'names only, apart from the table arrows');
});

test("in a league's first week nobody 'drops' places, and a shared top score says so", async () => {
  const { c: a } = await registerUser(ctx.base, 'Dee');
  const { c: b } = await registerUser(ctx.base, 'Eve');
  const league = (await a.post('/api/leagues', { name: 'New League' })).body;
  await b.post('/api/leagues/join', { invite_code: league.invite_code });
  const d = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [{ player1_name: 'New One', player2_name: 'New Two' }] });
  for (const c of [a, b]) await c.post('/api/predictions', { match_id: d.matches[0].id, predicted_winner: 'New One', predicted_sets: 2 });
  await client(ctx.base).post('/api/admin/results', { match_id: d.matches[0].id, winner_name: 'New One', score: '6-2 6-2' }, admin);
  const week = (await a.get(`/api/leagues/${league.id}/week`)).body;
  assert.deepEqual(week.moves, {});
  assert.equal(week.climber, null);
  assert.equal(week.player.level_with, 1, 'Dee and Eve are level');
});

test('a quiet week has nothing to show, and only members can see it', async () => {
  const { c: owner } = await registerUser(ctx.base, 'quiet');
  const league = (await owner.post('/api/leagues', { name: 'Quiet League' })).body;
  const week = (await owner.get(`/api/leagues/${league.id}/week`)).body;
  assert.deepEqual(week, { results: 0, moves: {}, ranks: {}, player: null, call: null, climber: null });
  const { c: stranger } = await registerUser(ctx.base, 'stranger');
  assert.equal((await stranger.get(`/api/leagues/${league.id}/week`)).status, 403);
});
