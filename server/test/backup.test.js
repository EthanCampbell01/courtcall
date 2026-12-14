const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const Database = require('better-sqlite3');
const { bootServer, client, admin, registerUser } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

const backup = () => require('../backup');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cc-backup-'));

test('a backup is a complete, compressed copy of the database', async () => {
  await registerUser(ctx.base, 'backedup');
  const dir = tmpDir();
  const { file, name, bytes } = backup().createBackup(ctx.db, { dir, reason: 'manual' });
  assert.match(name, /^courtcall-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-manual\.db\.gz$/);
  assert.ok(bytes > 0);
  const raw = zlib.gunzipSync(fs.readFileSync(file));
  const copy = path.join(dir, 'check.db');
  fs.writeFileSync(copy, raw);
  const db = new Database(copy, { readonly: true });
  const n = db.prepare("SELECT COUNT(*) n FROM users WHERE display_name = 'backedup'").get().n;
  db.close();
  assert.equal(n, 1);
});

test('old backups are pruned, newest kept', () => {
  const dir = tmpDir();
  for (let i = 1; i <= 5; i++) fs.writeFileSync(path.join(dir, `courtcall-2026-01-0${i}T00-00-00-daily.db.gz`), 'x');
  fs.writeFileSync(path.join(dir, 'unrelated.txt'), 'keep me');
  backup().pruneBackups(dir, 3);
  assert.deepEqual(fs.readdirSync(dir).sort(), [
    'courtcall-2026-01-03T00-00-00-daily.db.gz',
    'courtcall-2026-01-04T00-00-00-daily.db.gz',
    'courtcall-2026-01-05T00-00-00-daily.db.gz',
    'unrelated.txt',
  ]);
});

test('off-site copy is a signed S3 PUT when storage is configured', async () => {
  const seen = [];
  const s3 = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => { seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) }); res.end(); });
  });
  await new Promise(r => s3.listen(0, r));
  const dir = tmpDir();
  const file = path.join(dir, 'courtcall-2026-01-01T00-00-00-daily.db.gz');
  fs.writeFileSync(file, 'backup-bytes');
  const env = {
    BACKUP_S3_ENDPOINT: `http://127.0.0.1:${s3.address().port}`,
    BACKUP_S3_BUCKET: 'cc-backups', BACKUP_S3_ACCESS_KEY_ID: 'AKIDEXAMPLE', BACKUP_S3_SECRET_ACCESS_KEY: 'secret',
  };
  try {
    const result = await backup().uploadOffsite(file, env);
    assert.equal(result.ok, true);
  } finally { s3.close(); }
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, 'PUT');
  assert.equal(seen[0].url, '/cc-backups/courtcall-2026-01-01T00-00-00-daily.db.gz');
  assert.match(seen[0].headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/auto\/s3\/aws4_request/);
  assert.equal(seen[0].body.toString(), 'backup-bytes');
});

test('without storage settings nothing is uploaded', async () => {
  const result = await backup().uploadOffsite('/nonexistent', {});
  assert.equal(result.ok, false);
  assert.equal(result.skipped, true);
});

test('a requested restore replaces the database once, keeping the old one aside', () => {
  const dir = tmpDir();
  const live = path.join(dir, 'live.db');
  const a = new Database(live); a.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('current')"); a.close();
  const src = path.join(dir, 'src.db');
  const b = new Database(src); b.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('restored')"); b.close();
  const backups = path.join(dir, 'backups'); fs.mkdirSync(backups);
  const name = 'courtcall-2026-01-01T00-00-00-manual.db.gz';
  fs.writeFileSync(path.join(backups, name), zlib.gzipSync(fs.readFileSync(src)));

  const first = backup().restoreIfRequested({ dbPath: live, dir: backups, name });
  assert.equal(first.restored, true);
  const check = new Database(live, { readonly: true });
  assert.equal(check.prepare('SELECT v FROM t').get().v, 'restored');
  check.close();
  assert.ok(fs.readdirSync(dir).some(f => f.startsWith('live.db.before-restore-')));
  // Restarting with the setting still in place doesn't restore again over new data.
  assert.equal(backup().restoreIfRequested({ dbPath: live, dir: backups, name }).restored, false);
});

test('restore refuses names outside the backups folder', () => {
  assert.throws(() => backup().restoreIfRequested({ dbPath: '/tmp/x.db', dir: tmpDir(), name: '../../etc/passwd' }), /backup name/i);
});

test('admins can list, make and download backups; players cannot', async () => {
  process.env.BACKUP_DIR = tmpDir();
  const c0 = client(ctx.base);
  const a = { get: (u) => c0.get(u, admin), post: (u, b) => c0.post(u, b, admin) };
  const made = await a.post('/api/admin/backups');
  assert.equal(made.status, 200);
  const list = await a.get('/api/admin/backups');
  assert.equal(list.status, 200);
  assert.ok(list.body.backups.some(b => b.name === made.body.name));
  assert.equal(list.body.offsite, false);
  const res = await fetch(`${ctx.base}/api/admin/backups/${made.body.name}`, { headers: admin });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /attachment/);
  assert.ok((await res.arrayBuffer()).byteLength > 0);

  const { c } = await registerUser(ctx.base, 'nosy');
  assert.equal((await c.get('/api/admin/backups')).status, 403);
  assert.equal((await a.get('/api/admin/backups/..%2F..%2Fetc%2Fpasswd')).status, 400);
});
