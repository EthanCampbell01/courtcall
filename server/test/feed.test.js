const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser, seedDraw } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

let n = 0;
async function league() {
  const { c: a, user: ua } = await registerUser(ctx.base, `feedowner${++n}`);
  const lg = (await a.post('/api/leagues', { name: 'Feed Club' })).body;
  const { c: b, user: ub } = await registerUser(ctx.base, `feedfriend${n}`);
  await b.post('/api/leagues/join', { invite_code: lg.invite_code });
  return { a, ua, b, ub, lg };
}

test('open picks make one card per round that says who picked, not who they backed', async () => {
  const { a, ua, b, ub, lg } = await league();
  const { roundId, matches } = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [
    { player1_name: 'Hal', player2_name: 'Ivy' }, { player1_name: 'Jo', player2_name: 'Kit' }, { player1_name: 'Lu', player2_name: 'Mo' },
  ] });
  for (const m of matches) await b.post('/api/predictions', { match_id: m.id, predicted_winner: m.player2_name, predicted_sets: 2 });
  await a.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Hal', predicted_sets: 2 });

  const feed = (await a.get(`/api/leagues/${lg.id}/activity`)).body;
  const cards = feed.filter(f => f.kind === 'picks' && f.id === `round:${roundId}`);
  assert.equal(cards.length, 1, 'one card for the round');
  assert.equal(cards[0].count, 4);
  assert.equal(cards[0].players.find(p => p.user_id === ub.id).count, 3);
  assert.ok(cards[0].players.some(p => p.user_id === ua.id));
  assert.equal(cards[0].is_hidden, true);
  assert.deepEqual(cards[0].backed, [], 'nobody sees who was backed before it locks');
  assert.ok(!/"(Ivy|Kit|Mo)"/.test(JSON.stringify(cards)), 'open picks stay secret');
});

test('a finished match is one card: who called it, who missed, and whether it was an upset', async () => {
  const { a, ua, b, ub, lg } = await league();
  const { matches } = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [{ player1_name: 'Nat', player2_name: 'Oz' }] });
  await b.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Oz', predicted_sets: 2 });
  await a.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Nat', predicted_sets: 2 });
  ctx.db.prepare('UPDATE predictions SET winner_points = 22 WHERE match_id = ? AND predicted_winner = ?').run(matches[0].id, 'Oz');
  await client(ctx.base).post('/api/admin/results', { match_id: matches[0].id, winner_name: 'Oz', score: '6-4 6-4' }, admin);

  const feed = (await a.get(`/api/leagues/${lg.id}/activity`)).body;
  const card = feed.find(f => f.kind === 'result' && f.match_id === matches[0].id);
  assert.equal(card.winner_name, 'Oz');
  assert.equal(card.loser_name, 'Nat');
  assert.equal(card.winner_is_p1, false, 'so share cards can put the winner\'s games first');
  assert.equal(card.upset, true, '22-point pick that came in is an upset call');
  assert.deepEqual(card.callers.map(c => [c.user_id, c.points, c.upset]), [[ub.id, 27, true]], '22 for the underdog plus 5 for the sets');
  assert.deepEqual(card.missed.map(c => c.user_id), [ua.id]);
  assert.equal(card.reaction_id, card.callers[0].prediction_id, 'reactions land on the headline call');
});

test('people joining back to back share a card, and the feed runs newest first', async () => {
  const { a, ua, ub, lg } = await league();
  const feed = (await a.get(`/api/leagues/${lg.id}/activity`)).body;
  const joined = feed.filter(f => f.kind === 'joined');
  assert.equal(joined.length, 1);
  assert.deepEqual(joined[0].players.map(p => p.user_id).sort(), [ua.id, ub.id].sort());
  assert.equal(joined[0].players.find(p => p.user_id === ua.id).is_owner, true);
  for (let i = 1; i < feed.length; i++) assert.ok(feed[i - 1].at >= feed[i].at, 'newest first');
});

test("a round card only reveals picks on matches that have started, not the round's later matches", async () => {
  const { a, b, lg } = await league();
  const { roundId, matches } = await seedDraw(ctx.base, { deadline: null, matches: [
    { player1_name: 'Early1', player2_name: 'Early2' }, { player1_name: 'Late1', player2_name: 'Late2' },
  ] });
  await b.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Early2', predicted_sets: 2 });
  await b.post('/api/predictions', { match_id: matches[1].id, predicted_winner: 'Late2', predicted_sets: 2 });
  // The first match has started; the second is still open for picks.
  const past = new Date(Date.now() - 2 * 3600e3);
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .format(past).replace(' ', 'T');
  ctx.db.prepare('UPDATE matches SET scheduled_time = ? WHERE id = ?').run(local, matches[0].id);
  ctx.db.prepare('UPDATE matches SET scheduled_time = ? WHERE id = ?').run('2099-01-01T10:00', matches[1].id);

  const feed = (await a.get(`/api/leagues/${lg.id}/activity`)).body;
  const card = feed.find(f => f.id === `round:${roundId}`);
  assert.ok(!JSON.stringify(card).includes('Late2'), 'a pick on an open match leaked');
  assert.deepEqual(card.backed.map(x => x.name), ['Early2'], 'started matches can be shown');
});

test('a drawn team tie reads as a draw, not as a player called "Draw"', async () => {
  const { a, b, lg } = await league();
  const { matches } = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [{ player1_name: 'Queens 1st', player2_name: 'Ulster 1st' }] });
  ctx.db.prepare("UPDATE events SET format = 'team_tie' WHERE id = (SELECT r.event_id FROM rounds r JOIN matches m ON m.round_id = r.id WHERE m.id = ?)").run(matches[0].id);
  assert.equal((await b.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Draw', predicted_score: '3-3' })).status, 200);
  await a.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Queens 1st', predicted_score: '4-2' });
  ctx.db.prepare("UPDATE matches SET winner_name = 'Draw', score = '3-3', status = 'completed' WHERE id = ?").run(matches[0].id);
  require('../scoring').scoreMatch(ctx.db, matches[0].id);

  const card = (await a.get(`/api/leagues/${lg.id}/activity`)).body.find(f => f.kind === 'result' && f.match_id === matches[0].id);
  assert.equal(card.draw, true);
  assert.deepEqual([card.player1_name, card.player2_name], ['Queens 1st', 'Ulster 1st']);
  assert.equal(card.callers.length, 1, 'the draw pick called it');
  assert.equal(card.missed.length, 1);
});
