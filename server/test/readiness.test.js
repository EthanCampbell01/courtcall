const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, registerUser } = require('./helpers');

// Loaded after the test server has chosen its throwaway database.
let ctx, readiness;
before(async () => { ctx = await bootServer(); ({ readiness } = require('../readiness')); });
after(() => ctx.server.close());

const state = (r, id) => r.checks.find(c => c.id === id)?.state;

test('a fresh Railway deploy without a volume or admin key is not ready, and says how to fix it', () => {
  const r = readiness(ctx.db, { env: { RAILWAY_ENVIRONMENT: 'production' }, dbPath: '/app/server/courtcall.db' });
  assert.equal(r.ready, false);
  assert.equal(state(r, 'storage'), 'todo');
  assert.equal(state(r, 'admin_key'), 'todo');
  assert.equal(state(r, 'push'), 'todo', 'generated push keys would be wiped with the database');
  for (const c of r.checks.filter(x => x.state === 'todo')) assert.ok(c.fix, `${c.id} says how to fix it`);
});

test('with a volume, a key and off-site backups configured, nothing blocks launch', () => {
  const env = {
    RAILWAY_ENVIRONMENT: 'production', RAILWAY_VOLUME_MOUNT_PATH: '/data', ADMIN_KEY: 'x'.repeat(48),
    BACKUP_S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com', BACKUP_S3_BUCKET: 'cc', BACKUP_S3_ACCESS_KEY_ID: 'id', BACKUP_S3_SECRET_ACCESS_KEY: 'secret',
    VAPID_SUBJECT: 'mailto:someone@example.com', ADMIN_USERS: 'ethan',
  };
  const r = readiness(ctx.db, { env, dbPath: '/data/courtcall.db' });
  assert.equal(r.ready, true);
  assert.equal(state(r, 'storage'), 'ok');
  assert.equal(state(r, 'offsite'), 'ok');
  assert.equal(state(r, 'admins'), 'ok');
  assert.equal(r.checks.find(c => c.id === 'push_contact'), undefined);
});

test('the old default admin key does not count', () => {
  const r = readiness(ctx.db, { env: { ADMIN_KEY: 'courtcall-admin-2026' } });
  assert.notEqual(state(r, 'admin_key'), 'ok');
});

test('the checklist is for admins only', async () => {
  await registerUser(ctx.base, 'founder'); // the first account is the admin
  const { c } = await registerUser(ctx.base, 'nosy');
  assert.equal((await c.get('/api/admin/readiness')).status, 403);
  const res = await client(ctx.base).get('/api/admin/readiness', admin);
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.checks));
  assert.ok(!JSON.stringify(res.body).includes(process.env.ADMIN_KEY), 'never echoes secrets');
});
