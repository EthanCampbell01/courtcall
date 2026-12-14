const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, registerUser } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

test('someone who scans an invite before signing up sees which league it is for', async () => {
  const { c: owner } = await registerUser(ctx.base, 'host');
  const league = (await owner.post('/api/leagues', { name: 'Ballycastle Bar Crew' })).body;
  const { c: mate } = await registerUser(ctx.base, 'mate');
  await mate.post('/api/leagues/join', { invite_code: league.invite_code });
  await owner.post('/api/circuits/join', { circuit_id: 'ti-ulster' });
  await mate.post('/api/circuits/join', { circuit_id: 'ti-ulster' });
  await mate.post('/api/circuits/join', { circuit_id: 'bucs-tennis' });

  const anon = client(ctx.base);
  const res = await anon.get(`/api/leagues/invite/${league.invite_code.toLowerCase()}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { name: 'Ballycastle Bar Crew', members: 2, circuits: ['ti-ulster', 'bucs-tennis'] },
    'the name, its size and the circuits its players follow (most first): no ids, no member names');
  assert.equal((await anon.get('/api/leagues/invite/ZZZZZZ')).status, 404);
  assert.equal((await anon.get('/api/leagues/invite/a')).status, 404);
});
