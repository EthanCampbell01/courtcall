const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { bootServer, client, admin, registerUser, seedDraw } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

const future = () => new Date(Date.now() + 3 * 864e5).toISOString();

// ─── Authentication ──────────────────────────────────────────────────

test('register sets an httpOnly session cookie and stores a salted PIN hash', async () => {
  const { c, user } = await registerUser(ctx.base, 'alice');
  assert.ok(c.cookie.startsWith('cc_session='));
  const row = ctx.db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(user.id);
  assert.match(row.pin_hash, /^scrypt\$/);
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.id, user.id);
});

test('session cookie is HttpOnly and SameSite', async () => {
  const c = client(ctx.base);
  const res = await c.post('/api/auth/register', { username: 'cookiecheck', display_name: 'C', pin: '1234' });
  assert.match(res.setCookie, /HttpOnly/i);
  assert.match(res.setCookie, /SameSite=Lax/i);
});

test('legacy SHA-256 PINs still log in and are upgraded to scrypt', async () => {
  const legacy = crypto.createHash('sha256').update('4321').digest('hex');
  ctx.db.prepare("INSERT INTO users (id, username, display_name, pin_hash) VALUES ('legacy1', 'legacyuser', 'Legacy', ?)").run(legacy);
  const c = client(ctx.base);
  const res = await c.post('/api/auth/login', { username: 'legacyuser', pin: '4321' });
  assert.equal(res.status, 200);
  const row = ctx.db.prepare("SELECT pin_hash FROM users WHERE id = 'legacy1'").get();
  assert.match(row.pin_hash, /^scrypt\$/);
});

test('repeated wrong PINs are rate limited', async () => {
  await registerUser(ctx.base, 'target');
  const username = ctx.db.prepare("SELECT username FROM users WHERE display_name = 'target'").get().username;
  const c = client(ctx.base);
  let last;
  for (let i = 0; i < 11; i++) last = await c.post('/api/auth/login', { username, pin: '0000' });
  assert.equal(last.status, 429);
});

test('protected endpoints reject requests without a session', async () => {
  const c = client(ctx.base);
  assert.equal((await c.get('/api/auth/me')).status, 401);
  assert.equal((await c.post('/api/predictions', { match_id: 'x', predicted_winner: 'y' })).status, 401);
});

test('session check answers quietly whether or not you are signed in', async () => {
  const anon = await client(ctx.base).get('/api/auth/session');
  assert.equal(anon.status, 200);
  assert.equal(anon.body.user, null);
  const { c, user } = await registerUser(ctx.base, 'homescreen');
  const signedIn = await c.get('/api/auth/session');
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.body.user.id, user.id);
  assert.equal(signedIn.body.user.pin_hash, undefined);
  assert.equal(typeof signedIn.body.user.is_admin, 'boolean');
});

test('logout ends the session', async () => {
  const { c } = await registerUser(ctx.base, 'leaver');
  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/auth/me')).status, 401);
});

// ─── Admin access ────────────────────────────────────────────────────

test('a client-supplied user_id no longer grants admin', async () => {
  const firstUser = ctx.db.prepare('SELECT id FROM users ORDER BY created_at ASC LIMIT 1').get();
  const c = client(ctx.base);
  const res = await c.post('/api/admin/tournaments', { name: 'Hijack', club: 'X', dates: 'now', user_id: firstUser.id });
  assert.equal(res.status, 403);
});

test('the old default admin key is rejected', async () => {
  const c = client(ctx.base);
  const res = await c.get('/api/admin/users', { 'x-admin-key': 'courtcall-admin-2026' });
  assert.equal(res.status, 403);
});

test('a configured admin key works', async () => {
  const c = client(ctx.base);
  assert.equal((await c.get('/api/admin/users', admin)).status, 200);
});

test('/status shows counts only, with no usernames or IDs, unless authorised', async () => {
  const c = client(ctx.base);
  const pub = await c.get('/status');
  assert.equal(pub.status, 200);
  assert.ok(!pub.text.includes('alice_'), 'usernames leaked');
  const full = await c.get('/status', admin);
  assert.ok(full.text.includes('alice_'));
});

// ─── Predictions: identity and privacy ───────────────────────────────

test('predictions are saved for the signed-in user, never the user_id in the body', async () => {
  const { user: victim } = await registerUser(ctx.base, 'victim');
  const { c: attacker, user: att } = await registerUser(ctx.base, 'attacker');
  const { matches } = await seedDraw(ctx.base, { deadline: future(), matches: [{ player1_name: 'Ann', player2_name: 'Bea' }] });
  const res = await attacker.post('/api/predictions', { user_id: victim.id, match_id: matches[0].id, predicted_winner: 'Ann', predicted_sets: 2 });
  assert.equal(res.status, 200);
  const owners = ctx.db.prepare('SELECT user_id FROM predictions WHERE match_id = ?').all(matches[0].id).map(r => r.user_id);
  assert.deepEqual(owners, [att.id]);
});

test("you cannot read another user's predictions", async () => {
  const { user: other } = await registerUser(ctx.base, 'other');
  const { c } = await registerUser(ctx.base, 'snoop');
  assert.equal((await c.get(`/api/predictions/${other.id}`)).status, 403);
});

test('picks lock at the scheduled start time (Irish time) when the round has no deadline', async () => {
  const { c } = await registerUser(ctx.base, 'late');
  const { matches } = await seedDraw(ctx.base, { deadline: null, matches: [{ player1_name: 'Cat', player2_name: 'Dee' }] });
  const past = new Date(Date.now() - 2 * 3600e3);
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .format(past).replace(' ', 'T');
  ctx.db.prepare('UPDATE matches SET scheduled_time = ? WHERE id = ?').run(local, matches[0].id);
  const res = await c.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Cat', predicted_sets: 2 });
  assert.equal(res.status, 400);
});

test('TBD and Bye matches cannot be predicted', async () => {
  const { c } = await registerUser(ctx.base, 'byer');
  const { matches } = await seedDraw(ctx.base, { deadline: future(), matches: [{ player1_name: 'Eve', player2_name: 'Bye' }] });
  const res = await c.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Eve', predicted_sets: 2 });
  assert.equal(res.status, 400);
});

test('a predicted score must agree with the predicted winner and set count', async () => {
  const { c } = await registerUser(ctx.base, 'mathsy');
  const { matches } = await seedDraw(ctx.base, { deadline: future(), matches: [{ player1_name: 'Fay', player2_name: 'Gil' }] });
  const wrongWinner = await c.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Fay', predicted_sets: 2, predicted_score: '3-6 4-6' });
  assert.equal(wrongWinner.status, 400);
  const wrongSets = await c.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Fay', predicted_sets: 3, predicted_score: '6-3 6-4' });
  assert.equal(wrongSets.status, 400);
  const ok = await c.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Fay', predicted_sets: 3, predicted_score: '6-3 3-6 10-8' });
  assert.equal(ok.status, 200);
});

// ─── Leagues ─────────────────────────────────────────────────────────

test('league names need at least 3 characters and buy-in is off by default', async () => {
  const { c } = await registerUser(ctx.base, 'owner');
  assert.equal((await c.post('/api/leagues', { name: 'The' + '' })).status, 200);
  assert.equal((await c.post('/api/leagues', { name: 'Th' })).status, 400);
  const lg = await c.post('/api/leagues', { name: 'Club Night', buy_in: 20 });
  assert.equal(lg.body.buy_in, 0);
});

test('league detail and activity are members-only', async () => {
  const { c: owner } = await registerUser(ctx.base, 'boss');
  const lg = await owner.post('/api/leagues', { name: 'Private League' });
  const { c: outsider } = await registerUser(ctx.base, 'outsider');
  assert.equal((await outsider.get(`/api/leagues/${lg.body.id}`)).status, 403);
  assert.equal((await outsider.get(`/api/leagues/${lg.body.id}/activity`)).status, 403);
  assert.equal((await owner.get(`/api/leagues/${lg.body.id}`)).status, 200);
});

test('the league feed hides open picks even when the round has no deadline', async () => {
  const { c: a } = await registerUser(ctx.base, 'feedA');
  const lg = await a.post('/api/leagues', { name: 'Feed League' });
  const { c: b } = await registerUser(ctx.base, 'feedB');
  await b.post('/api/leagues/join', { invite_code: lg.body.invite_code });
  const { matches } = await seedDraw(ctx.base, { deadline: null, matches: [{ player1_name: 'Hal', player2_name: 'Ivy' }] });
  await b.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Ivy', predicted_sets: 2 });
  const feed = await a.get(`/api/leagues/${lg.body.id}/activity`);
  assert.equal(feed.status, 200);
  assert.ok(feed.body.length >= 1);
  assert.ok(feed.body.every(item => item.predicted_winner !== 'Ivy'), 'open pick leaked');
});

// ─── Results and scoring ─────────────────────────────────────────────

test('entering a result scores picks, matching exact scores either way round and ignoring tiebreak points', async () => {
  const { c, user } = await registerUser(ctx.base, 'scorer');
  const { matches } = await seedDraw(ctx.base, { deadline: future(), matches: [{ player1_name: 'Jo', player2_name: 'Kim' }] });
  await c.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Kim', predicted_sets: 2, predicted_score: '6-7(5) 4-6' });
  const res = await client(ctx.base).post('/api/admin/results', { match_id: matches[0].id, winner_name: 'Kim', score: '7-6 6-4' }, admin);
  assert.equal(res.status, 200);
  const p = ctx.db.prepare('SELECT points_earned FROM predictions WHERE user_id = ?').get(user.id);
  assert.equal(p.points_earned, 10 + 5 + 15 + 10);
});

test('clearing a result reopens the match and unscores its picks', async () => {
  const { c, user } = await registerUser(ctx.base, 'undoer');
  const { matches } = await seedDraw(ctx.base, { deadline: future(), matches: [{ player1_name: 'Lou', player2_name: 'Max' }] });
  await c.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Lou', predicted_sets: 2 });
  const adminClient = client(ctx.base);
  await adminClient.post('/api/admin/results', { match_id: matches[0].id, winner_name: 'Lou', score: '6-1 6-1' }, admin);
  const res = await adminClient.del(`/api/admin/results/${matches[0].id}`, {}, admin);
  assert.equal(res.status, 200);
  const m = ctx.db.prepare('SELECT status, winner_name FROM matches WHERE id = ?').get(matches[0].id);
  assert.deepEqual({ ...m }, { status: 'upcoming', winner_name: null });
  const p = ctx.db.prepare('SELECT is_scored, points_earned FROM predictions WHERE user_id = ?').get(user.id);
  assert.deepEqual({ ...p }, { is_scored: 0, points_earned: 0 });
});

test('a round deadline entered without a timezone is read as UK time', async () => {
  const { roundId } = await seedDraw(ctx.base, { deadline: future(), matches: [{ player1_name: 'Ned', player2_name: 'Ola' }] });
  const res = await client(ctx.base).patch(`/api/admin/rounds/${roundId}`, { prediction_deadline: '2027-07-05T10:00' }, admin);
  assert.equal(res.status, 200);
  const r = ctx.db.prepare('SELECT prediction_deadline d FROM rounds WHERE id = ?').get(roundId);
  assert.equal(r.d, '2027-07-05T09:00:00.000Z'); // 10:00 BST
});

test('clearing a round deadline is allowed', async () => {
  const { roundId } = await seedDraw(ctx.base, { deadline: future(), matches: [{ player1_name: 'Pia', player2_name: 'Quin' }] });
  await client(ctx.base).patch(`/api/admin/rounds/${roundId}`, { prediction_deadline: null }, admin);
  assert.equal(ctx.db.prepare('SELECT prediction_deadline d FROM rounds WHERE id = ?').get(roundId).d, null);
});

test('JSON responses are compressed for clients that accept it', async () => {
  const { matches } = await seedDraw(ctx.base, { deadline: future(), matches: Array.from({ length: 30 }, (_, i) => ({ player1_name: `Long Player Name ${i}a`, player2_name: `Long Player Name ${i}b` })) });
  const tid = ctx.db.prepare('SELECT e.tournament_id t FROM matches m JOIN rounds r ON m.round_id=r.id JOIN events e ON r.event_id=e.id WHERE m.id = ?').get(matches[0].id).t;
  const res = await fetch(`${ctx.base}/api/tournaments/${tid}`, { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(res.headers.get('content-encoding'), 'gzip');
});

test('security headers allow only same-origin fonts, scripts and workers', async () => {
  const res = await fetch(`${ctx.base}/api/health`);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /font-src 'self'/);
  assert.match(csp, /worker-src 'self'/);
  assert.doesNotMatch(csp, /googleapis/);
});

test('one-set events take a single-set pick with no set count', async () => {
  const { c } = await registerUser(ctx.base, 'oneset');
  const { matches } = await seedDraw(ctx.base, { deadline: future(), matches: [{ player1_name: 'Rae', player2_name: 'Sol' }] });
  const ev = ctx.db.prepare('SELECT r.event_id e FROM matches m JOIN rounds r ON m.round_id = r.id WHERE m.id = ?').get(matches[0].id).e;
  ctx.db.prepare("UPDATE events SET format = 'one_set' WHERE id = ?").run(ev);
  const ok = await c.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Sol', predicted_score: '6-10' });
  assert.equal(ok.status, 200);
  const t = await c.get(`/api/tournaments/${ctx.db.prepare('SELECT tournament_id t FROM events WHERE id = ?').get(ev).t}`);
  assert.equal(t.body.events[0].format, 'one_set');
});

test('an admin can set an event format, and a re-scrape with no results keeps it', async () => {
  const { matches } = await seedDraw(ctx.base, { deadline: future(), matches: [{ player1_name: 'Tia', player2_name: 'Uma' }] });
  const ev = ctx.db.prepare('SELECT r.event_id e FROM matches m JOIN rounds r ON m.round_id = r.id WHERE m.id = ?').get(matches[0].id).e;
  const res = await client(ctx.base).patch(`/api/admin/events/${ev}`, { format: 'one_set' }, admin);
  assert.equal(res.status, 200);
  const { mergeEventDraw } = require('../draw-merge');
  const { inferFormat } = require('../scraper');
  const ev2 = ctx.db.prepare('SELECT * FROM events WHERE id = ?').get(ev);
  mergeEventDraw(ctx.db, { tournamentId: ev2.tournament_id, eventId: ev, eventName: ev2.name, rounds: [], format: inferFormat([]) });
  assert.equal(ctx.db.prepare('SELECT format FROM events WHERE id = ?').get(ev).format, 'one_set');
  assert.equal((await client(ctx.base).patch(`/api/admin/events/${ev}`, { format: 'best_of_5' }, admin)).status, 400);
});

test('underdog payouts: shown before picking, fixed at save, paid when right', async () => {
  const { c, user } = await registerUser(ctx.base, 'underdog');
  const { matches } = await seedDraw(ctx.base, { deadline: future(), matches: [{ player1_name: 'Top Seed', player1_seed: 1, player2_name: 'Outsider' }] });
  const odds = await c.get(`/api/matches/${matches[0].id}/odds`);
  assert.equal(odds.status, 200);
  assert.ok(odds.body.player2.points > odds.body.player1.points);
  await c.post('/api/predictions', { match_id: matches[0].id, predicted_winner: 'Outsider', predicted_sets: 2 });
  const stored = ctx.db.prepare('SELECT winner_points FROM predictions WHERE user_id = ?').get(user.id);
  assert.equal(stored.winner_points, odds.body.player2.points);
  await client(ctx.base).post('/api/admin/results', { match_id: matches[0].id, winner_name: 'Outsider', score: '6-4 6-4' }, admin);
  const p = ctx.db.prepare('SELECT points_earned FROM predictions WHERE user_id = ?').get(user.id);
  assert.equal(p.points_earned, odds.body.player2.points + 5); // winner (underdog payout) + sets; no separate upset bonus
});
