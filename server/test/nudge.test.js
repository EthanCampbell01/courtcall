const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, registerUser, seedDraw } = require('./helpers');

let ctx, notifications, sent;
const sub = (n) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/nudge-${n}`, keys: { p256dh: 'BPk'.padEnd(87, 'x'), auth: 'auth-secret-x' } });
const inHours = (h) => new Date(Date.now() + h * 3600e3).toISOString();

before(async () => {
  ctx = await bootServer();
  notifications = require('../notifications');
  sent = [];
  notifications.setSender(async (subscription, payload) => { sent.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) }); });
});
after(() => ctx.server.close());

let n = 0;
// A league of three on the Ulster circuit, with a round locking in a day (three matches)
// and another a fortnight away.
async function setup() {
  n++;
  const owner = await registerUser(ctx.base, `nowner${n}`);
  const keen = await registerUser(ctx.base, `nkeen${n}`);
  const slow = await registerUser(ctx.base, `nslow${n}`);
  const lg = (await owner.c.post('/api/leagues', { name: `Nudge Club ${n}` })).body;
  for (const p of [keen, slow]) await p.c.post('/api/leagues/join', { invite_code: lg.invite_code });
  for (const p of [owner, keen, slow]) await p.c.post('/api/circuits/join', { circuit_id: 'ti-ulster' });
  ctx.db.prepare("UPDATE matches SET status = 'completed', winner_name = player1_name").run(); // earlier tests' draws are over
  const soon = await seedDraw(ctx.base, { deadline: inHours(24), matches: [
    { player1_name: 'A1', player2_name: 'B1' }, { player1_name: 'A2', player2_name: 'B2' }, { player1_name: 'A3', player2_name: 'B3' },
  ] });
  const later = await seedDraw(ctx.base, { deadline: inHours(24 * 14), matches: [{ player1_name: 'C1', player2_name: 'D1' }] });
  ctx.db.prepare("UPDATE tournaments SET circuit_id = 'ti-ulster' WHERE id IN (?, ?)").run(soon.tournamentId, later.tournamentId);
  for (const m of soon.matches) await keen.c.post('/api/predictions', { match_id: m.id, predicted_winner: m.player1_name, predicted_sets: 2 });
  await slow.c.post('/api/predictions', { match_id: soon.matches[0].id, predicted_winner: 'A1', predicted_sets: 2 });
  return { owner, keen, slow, lg, soon };
}

test('a league shows who still has picks to make before the next lock', async () => {
  const { owner, keen, slow, lg } = await setup();
  const res = await owner.c.get(`/api/leagues/${lg.id}/waiting`);
  assert.equal(res.status, 200);
  const byId = Object.fromEntries(res.body.members.map(m => [m.user_id, m]));
  assert.equal(byId[slow.user.id].missing, 2, 'two of the three matches locking soon');
  assert.equal(byId[owner.user.id].missing, 3);
  assert.equal(byId[owner.user.id].is_me, true);
  assert.equal(byId[keen.user.id], undefined, 'all picked: not listed');
  assert.ok(res.body.lock, 'says when the next lock is');
  assert.equal(res.body.members[0].user_id, owner.user.id, 'most missing first');
});

test('nudging sends a push to someone with picks to make, once per half day', async () => {
  const { owner, slow, lg } = await setup();
  await slow.c.post('/api/push/subscribe', sub(n));
  sent.length = 0;
  const res = await owner.c.post(`/api/leagues/${lg.id}/nudge`, { user_id: slow.user.id });
  assert.equal(res.status, 200);
  assert.equal(res.body.sent, true);
  await notifications.flush();
  assert.equal(sent.length, 1);
  assert.match(sent[0].title, /nudged you/);
  assert.match(sent[0].body, /2 picks/);
  const again = await owner.c.post(`/api/leagues/${lg.id}/nudge`, { user_id: slow.user.id });
  assert.equal(again.status, 429, 'not twice in a row');
  const listed = (await owner.c.get(`/api/leagues/${lg.id}/waiting`)).body.members.find(m => m.user_id === slow.user.id);
  assert.equal(listed.can_nudge, false, 'the button shows it was nudged');
});

test("you can't nudge yourself, someone who's all picked, or a stranger's league", async () => {
  const { owner, keen, slow, lg } = await setup();
  assert.equal((await owner.c.post(`/api/leagues/${lg.id}/nudge`, { user_id: owner.user.id })).status, 400);
  assert.equal((await owner.c.post(`/api/leagues/${lg.id}/nudge`, { user_id: keen.user.id })).status, 400);
  const stranger = await registerUser(ctx.base, `nstranger${n}`);
  assert.equal((await stranger.c.post(`/api/leagues/${lg.id}/nudge`, { user_id: slow.user.id })).status, 403);
  assert.equal((await stranger.c.get(`/api/leagues/${lg.id}/waiting`)).status, 403);
});

test("nudging someone with notifications off says so rather than pretending", async () => {
  const { owner, slow, lg } = await setup();
  const res = await owner.c.post(`/api/leagues/${lg.id}/nudge`, { user_id: slow.user.id });
  assert.equal(res.status, 200);
  assert.equal(res.body.sent, false);
});

test('a tournament outside any circuit counts for everyone, as it does in Picks to make', async () => {
  const { owner, slow, lg, soon } = await setup();
  ctx.db.prepare('UPDATE tournaments SET circuit_id = NULL WHERE id = ?').run(soon.tournamentId);
  const members = (await owner.c.get(`/api/leagues/${lg.id}/waiting`)).body.members;
  assert.equal(members.find(m => m.user_id === slow.user.id)?.missing, 2);
});
