const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser, seedDraw } = require('./helpers');

let ctx, notifications, sent;
const sub = (n) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/test-${n}`, keys: { p256dh: 'BPk'.padEnd(87, 'x'), auth: 'auth-secret-x' } });

before(async () => {
  ctx = await bootServer();
  notifications = require('../notifications');
  sent = [];
  notifications.setSender(async (subscription, payload) => { sent.push({ endpoint: subscription.endpoint, ...JSON.parse(payload) }); });
});
after(() => ctx.server.close());

test('the public VAPID key is served and stays the same across requests', async () => {
  const a = await client(ctx.base).get('/api/push/public-key');
  const b = await client(ctx.base).get('/api/push/public-key');
  assert.equal(a.status, 200);
  assert.ok(a.body.key.length > 40);
  assert.equal(a.body.key, b.body.key);
});

test('subscribing needs a session and a real push service address', async () => {
  assert.equal((await client(ctx.base).post('/api/push/subscribe', sub(0))).status, 401);
  const { c } = await registerUser(ctx.base, 'pushbad');
  const evil = await c.post('/api/push/subscribe', { endpoint: 'https://169.254.169.254/latest', keys: sub(0).keys });
  assert.equal(evil.status, 400);
  const ok = await c.post('/api/push/subscribe', sub(1));
  assert.equal(ok.status, 200);
});

test('when a picked match is resulted, the picker gets a notification with their points', async () => {
  const { c } = await registerUser(ctx.base, 'pushwin');
  await c.post('/api/push/subscribe', sub(2));
  const { matches } = await seedDraw(ctx.base, { deadline: new Date(Date.now() + 864e5).toISOString(), matches: [{ player1_name: 'Vic', player2_name: 'Wes' }] });
  await c.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Vic', predicted_sets: 2, predicted_score: '6-1 6-1' });
  sent.length = 0;
  await client(ctx.base).post('/api/admin/results', { match_id: matches[0].id, winner_name: 'Vic', score: '6-1 6-1' }, admin);
  await notifications.flush();
  const mine = sent.filter(s => s.endpoint.endsWith('test-2'));
  assert.equal(mine.length, 1);
  assert.match(mine[0].title, /Vic won/);
  assert.match(mine[0].body, /\+40 pts/);
});

test('players with open picks get one reminder before a round locks', async () => {
  const { c, user } = await registerUser(ctx.base, 'pushlate');
  await c.post('/api/circuits/join', { circuit_id: 'ti-ulster' });
  await c.post('/api/push/subscribe', sub(3));
  const t = await seedDraw(ctx.base, { deadline: new Date(Date.now() + 90 * 60e3).toISOString(), matches: [{ player1_name: 'Xan', player2_name: 'Yul' }, { player1_name: 'Zed', player2_name: 'Abe' }] });
  ctx.db.prepare("UPDATE tournaments SET circuit_id = 'ti-ulster' WHERE id = ?").run(t.tournamentId);
  await c.post('/api/predictions', { match_id: t.matches[0].id, predicted_winner: 'Xan', predicted_sets: 2 });
  sent.length = 0;
  await notifications.sendDeadlineReminders(ctx.db);
  await notifications.sendDeadlineReminders(ctx.db); // second run must not repeat
  await notifications.flush();
  const mine = sent.filter(s => s.endpoint.endsWith('test-3'));
  assert.equal(mine.length, 1);
  assert.match(mine[0].body, /1 pick left/);
  assert.ok(user.id);
});

test('expired subscriptions are removed when the push service says they are gone', async () => {
  const { c, user } = await registerUser(ctx.base, 'pushgone');
  await c.post('/api/push/subscribe', sub(4));
  notifications.setSender(async () => { const e = new Error('gone'); e.statusCode = 410; throw e; });
  await notifications.sendToUser(ctx.db, user.id, { title: 't', body: 'b' });
  assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM push_subscriptions WHERE user_id = ?').get(user.id).c, 0);
});
