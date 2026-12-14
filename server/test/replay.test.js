const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser, seedDraw } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

const future = '2099-06-01T12:00';

test('to-pick lists the open matches you have not picked yet, first to lock first', async () => {
  const { c } = await registerUser(ctx.base, 'keen');
  const open = await seedDraw(ctx.base, { deadline: future, matches: [
    { player1_name: 'Ann Able', player2_name: 'Bea Bold' },
    { player1_name: 'Cat Cole', player2_name: 'Dee Dunn' },
    { player1_name: 'Eve Egan', player2_name: 'TBD' },
  ] });
  await seedDraw(ctx.base, { deadline: '2000-01-01T12:00', matches: [{ player1_name: 'Old One', player2_name: 'Old Two' }] });

  const before = (await c.get('/api/me/to-pick')).body;
  const t = before.tournaments.find(x => x.id === open.tournamentId);
  assert.equal(t.open, 2); // the TBD match can't be picked, the old draw is locked
  assert.equal(t.first_match_id, open.matches[0].id);
  assert.equal(before.total, before.tournaments.reduce((a, x) => a + x.open, 0));
  assert.ok(!before.tournaments.some(x => x.name.includes('Old')));

  await c.post('/api/predictions', { match_id: open.matches[0].id, predicted_winner: 'Ann Able', predicted_sets: 2 });
  const after = (await c.get('/api/me/to-pick')).body.tournaments.find(x => x.id === open.tournamentId);
  assert.equal(after.open, 1);
  assert.equal(after.first_match_id, open.matches[1].id);
  assert.deepEqual(after.match_ids, [open.matches[1].id]);
});

test('to-pick leaves out circuits you have not joined', async () => {
  const { c } = await registerUser(ctx.base, 'focused');
  const { importBucsSeason } = require('../bucs');
  const fs = require('fs'), path = require('path');
  const fx = (n) => fs.readFileSync(path.join(__dirname, 'fixtures', n), 'utf8');
  await importBucsSeason(ctx.db, { community: { slug: 'bucs-tennis-26-27', id: '93135rbx5l9uh' }, pause: 0,
    post: async (url, form) => (url.includes('whatson') ? fx('bucs-competitions.html')
      : form['request[CompetitionIds][]'] === 'Leagues/pjphunszo7q3' ? fx('bucs-scottish-tier1.html') : '') });
  const ids = () => c.get('/api/me/to-pick').then(r => r.body.tournaments.map(t => t.id));
  assert.ok(!(await ids()).includes('bucs-2627-scottish'));
  await c.post('/api/circuits/join', { circuit_id: 'bucs-tennis' });
  assert.ok((await ids()).includes('bucs-2627-scottish'));
});

test('the recap shows results scored since you last looked, with your streak and league rank', async () => {
  const { c, user } = await registerUser(ctx.base, 'regular');
  const { c: mate } = await registerUser(ctx.base, 'mate');
  const league = (await c.post('/api/leagues', { name: 'Recap Crew' })).body;
  await mate.post('/api/leagues/join', { invite_code: league.invite_code });

  const d = await seedDraw(ctx.base, { deadline: future, matches: [
    { player1_name: 'Fay Fox', player2_name: 'Gil Gray' },
    { player1_name: 'Hal Hart', player2_name: 'Ivy Ince' },
    { player1_name: 'Jo Judd', player2_name: 'Kim Kerr' },
  ] });
  const [m1, m2, m3] = d.matches;
  await c.post('/api/predictions', { match_id: m1.id, predicted_winner: 'Fay Fox', predicted_sets: 2, predicted_score: '6-3 6-4' });
  await c.post('/api/predictions', { match_id: m2.id, predicted_winner: 'Hal Hart', predicted_sets: 2 });
  await c.post('/api/predictions', { match_id: m3.id, predicted_winner: 'Jo Judd', predicted_sets: 2 });
  await mate.post('/api/predictions', { match_id: m1.id, predicted_winner: 'Gil Gray', predicted_sets: 2 });

  const since = new Date(Date.now() - 1000).toISOString();
  const a = client(ctx.base);
  await a.post(`/api/admin/results`, { match_id: m3.id, winner_name: 'Kim Kerr', score: '6-2 6-2' }, admin);
  await a.post(`/api/admin/results`, { match_id: m1.id, winner_name: 'Fay Fox', score: '6-3 6-4' }, admin);
  await a.post(`/api/admin/results`, { match_id: m2.id, winner_name: 'Hal Hart', score: '7-5 6-4' }, admin);

  const recap = (await c.get(`/api/me/recap?since=${encodeURIComponent(since)}`)).body;
  assert.equal(recap.results.length, 3);
  assert.equal(recap.correct, 2);
  assert.equal(recap.points, recap.results.reduce((s, r) => s + r.points_earned, 0));
  assert.ok(recap.points > 0);
  // Two right in a row since the miss (m3 was scored first).
  assert.equal(recap.streak, 2);
  const lg = recap.leagues.find(l => l.id === league.id);
  assert.deepEqual([lg.rank, lg.members], [1, 2]);
  assert.equal(recap.results[0].match_id, m2.id); // newest first
  assert.ok(recap.results.every(r => r.user_id === undefined || r.user_id === user.id));

  // Nothing new since now.
  const later = (await c.get(`/api/me/recap?since=${encodeURIComponent(new Date(Date.now() + 1000).toISOString())}`)).body;
  assert.equal(later.results.length, 0);
});

test('correcting a result moves it back into the recap; re-saving the same result does not', async () => {
  const { c } = await registerUser(ctx.base, 'watcher');
  const d = await seedDraw(ctx.base, { deadline: future, matches: [{ player1_name: 'Lou Lane', player2_name: 'Max Moss' }] });
  await c.post('/api/predictions', { match_id: d.matches[0].id, predicted_winner: 'Lou Lane', predicted_sets: 2 });
  const a = client(ctx.base);
  await a.post('/api/admin/results', { match_id: d.matches[0].id, winner_name: 'Max Moss', score: '6-1 6-1' }, admin);
  await new Promise(r => setTimeout(r, 1100));
  const mark = new Date().toISOString();
  await a.post('/api/admin/results', { match_id: d.matches[0].id, winner_name: 'Max Moss', score: '6-1 6-1' }, admin);
  assert.equal((await c.get(`/api/me/recap?since=${encodeURIComponent(mark)}`)).body.results.length, 0);
  await a.post('/api/admin/results', { match_id: d.matches[0].id, winner_name: 'Lou Lane', score: '6-1 6-1' }, admin);
  assert.equal((await c.get(`/api/me/recap?since=${encodeURIComponent(mark)}`)).body.results.length, 1);
});

test('to-pick and recap need you to be signed in', async () => {
  assert.equal((await client(ctx.base).get('/api/me/to-pick')).status, 401);
  assert.equal((await client(ctx.base).get('/api/me/recap')).status, 401);
});

test('your picks say whether each match is still open to change', async () => {
  const { c, user } = await registerUser(ctx.base, 'tinkerer');
  const d = await seedDraw(ctx.base, { deadline: future, matches: [{ player1_name: 'Nia Nash', player2_name: 'Ola Orr' }] });
  await c.post('/api/predictions', { match_id: d.matches[0].id, predicted_winner: 'Nia Nash', predicted_sets: 2 });
  const mine = (await c.get(`/api/predictions/${user.id}`)).body.find(p => p.match_id === d.matches[0].id);
  assert.equal(mine.is_locked, false);
  ctx.db.prepare("UPDATE rounds SET prediction_deadline = '2000-01-01T12:00' WHERE id = ?").run(d.roundId);
  const locked = (await c.get(`/api/predictions/${user.id}`)).body.find(p => p.match_id === d.matches[0].id);
  assert.equal(locked.is_locked, true);
});
