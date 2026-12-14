const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

const asAdmin = () => { const c = client(ctx.base); return { post: (u, b) => c.post(u, b, admin), get: (u) => c.get(u, admin) }; };

test('admin reset gives a one-time PIN, signs the player out everywhere and forces a new PIN', async () => {
  const { c: phone, user } = await registerUser(ctx.base, 'forgetful');
  const reset = await asAdmin().post(`/api/admin/users/${user.id}/reset-pin`);
  assert.equal(reset.status, 200);
  assert.match(reset.body.temp_pin, /^\d{6}$/);

  // The old session no longer works.
  assert.equal((await phone.get('/api/auth/me')).status, 401);

  // Signing in with the one-time PIN works, but only to choose a new one.
  const c = client(ctx.base);
  const login = await c.post('/api/auth/login', { username: user.username, pin: reset.body.temp_pin });
  assert.equal(login.status, 200);
  assert.equal(login.body.must_change_pin, true);
  const blocked = await c.get(`/api/predictions/${user.id}`);
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.must_change_pin, true);

  const changed = await c.post('/api/auth/change-pin', { current_pin: reset.body.temp_pin, new_pin: '2468' });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.must_change_pin, false);
  assert.equal((await c.get(`/api/predictions/${user.id}`)).status, 200);

  // The one-time PIN is now dead; the new one works.
  assert.equal((await client(ctx.base).post('/api/auth/login', { username: user.username, pin: reset.body.temp_pin })).status, 401);
  assert.equal((await client(ctx.base).post('/api/auth/login', { username: user.username, pin: '2468' })).status, 200);
});

test('players can change their own PIN, which signs out their other devices', async () => {
  const { c: phone, user } = await registerUser(ctx.base, 'tidy');
  const laptop = client(ctx.base);
  await laptop.post('/api/auth/login', { username: user.username, pin: '1234' });
  assert.equal((await phone.post('/api/auth/change-pin', { current_pin: '0000', new_pin: '5678' })).status, 401);
  assert.equal((await phone.post('/api/auth/change-pin', { current_pin: '1234', new_pin: '12' })).status, 400);
  assert.equal((await phone.post('/api/auth/change-pin', { current_pin: '1234', new_pin: '5678' })).status, 200);
  assert.equal((await phone.get('/api/auth/me')).status, 200);
  assert.equal((await laptop.get('/api/auth/me')).status, 401);
});

test('only admins can reset PINs', async () => {
  const { user } = await registerUser(ctx.base, 'target2');
  const { c: player } = await registerUser(ctx.base, 'mischief');
  assert.equal((await player.post(`/api/admin/users/${user.id}/reset-pin`)).status, 403);
  assert.equal((await asAdmin().post('/api/admin/users/nobody/reset-pin')).status, 404);
});
