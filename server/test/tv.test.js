const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser, seedDraw } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

async function leagueFor(c, name = 'Clubhouse League') {
  return (await c.post('/api/leagues', { name })).body;
}

test('only the league owner can switch the TV screen on, change its link or switch it off', async () => {
  const { c: owner } = await registerUser(ctx.base, 'owner');
  const { c: member } = await registerUser(ctx.base, 'member');
  const league = await leagueFor(owner);
  await member.post('/api/leagues/join', { invite_code: league.invite_code });

  assert.equal((await member.post(`/api/leagues/${league.id}/tv`)).status, 403);
  const on = await owner.post(`/api/leagues/${league.id}/tv`);
  assert.equal(on.status, 200);
  assert.ok(on.body.tv_token.length >= 20);

  assert.equal((await owner.get(`/api/leagues/${league.id}`)).body.tv_token, on.body.tv_token);
  assert.equal((await member.get(`/api/leagues/${league.id}`)).body.tv_token, undefined, 'members do not see the TV link');

  const again = await owner.post(`/api/leagues/${league.id}/tv`);
  assert.notEqual(again.body.tv_token, on.body.tv_token, 'a new link replaces the old one');
  assert.equal((await client(ctx.base).get(`/api/tv/${on.body.tv_token}`)).status, 404);

  assert.equal((await owner.del(`/api/leagues/${league.id}/tv`)).status, 200);
  assert.equal((await client(ctx.base).get(`/api/tv/${again.body.tv_token}`)).status, 404);
});

test('the TV board needs no sign-in and shows the table, what is on, results and the big calls', async () => {
  const { c: owner, user: ownerUser } = await registerUser(ctx.base, 'Ollie');
  const { c: mate } = await registerUser(ctx.base, 'Mags');
  const league = await leagueFor(owner, 'Ballycastle Crew');
  await mate.post('/api/leagues/join', { invite_code: league.invite_code });

  const draw = await seedDraw(ctx.base, { deadline: '2099-06-01T12:00', matches: [
    { player1_name: 'Ann Able', player2_name: 'Bea Bold' },
    { player1_name: 'Cat Cole', player2_name: 'Dee Dunn' },
    { player1_name: 'Eve Egan', player2_name: 'Fay Ford' },
  ] });
  const [m1, m2, m3] = draw.matches;
  await owner.post('/api/predictions', { match_id: m1.id, predicted_winner: 'Bea Bold', predicted_sets: 2 });
  await mate.post('/api/predictions', { match_id: m1.id, predicted_winner: 'Ann Able', predicted_sets: 2 });
  await mate.post('/api/predictions', { match_id: m2.id, predicted_winner: 'Cat Cole', predicted_sets: 2 });
  await owner.post('/api/predictions', { match_id: m2.id, predicted_winner: 'Dee Dunn', predicted_sets: 2 });

  const anon = client(ctx.base);
  const { tv_token } = (await owner.post(`/api/leagues/${league.id}/tv`)).body;

  // Before anything is locked, nobody's picks show: not even as a split.
  let board = (await anon.get(`/api/tv/${tv_token}`)).body;
  const open = board.up_next.find(m => m.id === m2.id);
  assert.ok(open, 'open matches are listed as up next');
  assert.equal(open.split, undefined);

  await anon.post('/api/admin/results', { match_id: m1.id, winner_name: 'Bea Bold', score: '6-3 6-4' }, admin);

  board = (await anon.get(`/api/tv/${tv_token}`)).body;
  assert.equal(board.league.name, 'Ballycastle Crew');
  assert.equal(board.join_code, league.invite_code);
  assert.deepEqual(board.leaderboard.map(r => r.display_name), ['Ollie', 'Mags']);
  assert.equal(board.leaderboard[0].rank, 1);
  assert.equal(board.leaderboard[0].streak, 1);
  assert.ok(board.leaderboard[0].total_points > 0);
  assert.equal(board.leaderboard[0].id, undefined, 'no user ids on a public screen');

  const result = board.results.find(m => m.id === m1.id);
  assert.equal(result.winner_name, 'Bea Bold');
  assert.equal(result.score, '6-3 6-4');
  assert.deepEqual(result.split, { p1: 1, p2: 1 });
  assert.equal(result.called, 1);

  const call = board.big_calls[0];
  assert.equal(call.display_name, 'Ollie');
  assert.equal(call.backed, 'Bea Bold');
  assert.ok(call.points > 0);

  assert.ok(!board.up_next.some(m => m.id === m1.id), 'finished matches leave up next');
  assert.ok(board.up_next.some(m => m.id === m3.id));
  assert.ok(!JSON.stringify(board).includes(ownerUser.id), 'no user ids anywhere on the board');
});

test('a league tied to one tournament only shows that tournament on the TV', async () => {
  const other = await seedDraw(ctx.base, { deadline: '2099-06-01T12:00', matches: [{ player1_name: 'Gus Gray', player2_name: 'Hal Hart' }] });
  const mine = await seedDraw(ctx.base, { deadline: '2099-06-01T12:00', matches: [{ player1_name: 'Ida Ivy', player2_name: 'Jo Jay' }] });
  const { c: owner } = await registerUser(ctx.base, 'focus');
  const league = (await owner.post('/api/leagues', { name: 'One Event League', tournament_id: mine.tournamentId })).body;
  const { tv_token } = (await owner.post(`/api/leagues/${league.id}/tv`)).body;
  const board = (await client(ctx.base).get(`/api/tv/${tv_token}`)).body;
  const ids = board.up_next.map(m => m.id);
  assert.ok(ids.includes(mine.matches[0].id));
  assert.ok(!ids.includes(other.matches[0].id));
});
