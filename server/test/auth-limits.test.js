const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

const from = (ip) => ({ 'X-Forwarded-For': ip });

test('sign-up refuses the PINs everyone guesses first', async () => {
  const c = client(ctx.base);
  const weak = await c.post('/api/auth/register', { username: 'weakpin', display_name: 'Weak', pin: '1234' }, from('10.0.0.1'));
  assert.equal(weak.status, 400);
  assert.match(weak.body.error, /easy to guess/);
  const ok = await c.post('/api/auth/register', { username: 'strongpin', display_name: 'Strong', pin: '8352' }, from('10.0.0.1'));
  assert.equal(ok.status, 200);
  const change = await c.post('/api/auth/change-pin', { current_pin: '8352', new_pin: '0000' }, from('10.0.0.1'));
  assert.equal(change.status, 400, 'changing to a common PIN is refused too');
});

test('one address trying a PIN across many accounts gets stopped', async () => {
  for (let i = 0; i < 16; i++) {
    await client(ctx.base).post('/api/auth/register', { username: `spray${i}`, display_name: `S${i}`, pin: '8352' }, from(`10.1.0.${i}`));
  }
  const attacker = client(ctx.base);
  const codes = [];
  for (let i = 0; i < 16; i++) {
    for (const pin of ['1111', '2222']) codes.push((await attacker.post('/api/auth/login', { username: `spray${i}`, pin }, from('10.9.9.9'))).status);
  }
  assert.ok(codes.slice(0, 30).every(s => s === 401), 'the first 30 wrong guesses are just wrong');
  assert.ok(codes.slice(30).every(s => s === 429), 'then that address is told to wait');
  const neighbour = await client(ctx.base).post('/api/auth/login', { username: 'spray15', pin: '8352' }, from('10.2.2.2'));
  assert.equal(neighbour.status, 200, 'other addresses are unaffected');
});

test('one account guessed at from many addresses gets stopped', async () => {
  await client(ctx.base).post('/api/auth/register', { username: 'target', display_name: 'Target', pin: '8352' }, from('10.3.0.1'));
  let last;
  for (let i = 0; i < 101; i++) {
    last = await client(ctx.base).post('/api/auth/login', { username: 'target', pin: String(1000 + i) }, from(`10.4.${i >> 8}.${i & 255}`));
  }
  assert.equal(last.status, 429);
});
