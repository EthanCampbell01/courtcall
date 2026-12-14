/**
 * Database backups.
 *
 * Every pick and league lives in one SQLite file, so we keep copies:
 *  - before boot migrations on each deploy (if none in the last 6 hours)
 *  - once a day
 *  - on demand from the Admin Panel, which can also download any copy
 *
 * Copies are gzipped `VACUUM INTO` snapshots (consistent even while the app is
 * writing), kept in BACKUP_DIR (default: a "backups" folder next to the
 * database, so on Railway it's on the volume). The newest BACKUP_KEEP (14)
 * are kept.
 *
 * Those copies share the volume with the database, so they protect against
 * bad data or a bad migration, not against losing the volume. For that, set
 * the BACKUP_S3_* settings and each copy is also uploaded to S3-compatible
 * storage (Cloudflare R2, Backblaze B2, AWS S3).
 *
 * Restoring: set RESTORE_BACKUP to a backup's file name and redeploy. The
 * current database is kept aside as <db>.before-restore-<time>. It only
 * happens once per backup name, so leaving the setting in place is harmless,
 * but remove it afterwards. Locally: `npm run restore -- <file>`.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const http = require('http');
const https = require('https');
const aws4 = require('aws4');

const NAME_RE = /^courtcall-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-[a-z]+\.db(\.gz)?$/;
const DAY = 24 * 60 * 60 * 1000;

function backupDir(dbPath = require('./db').DB_PATH) {
  return process.env.BACKUP_DIR || path.join(path.dirname(dbPath), 'backups');
}

const keepCount = () => Math.max(1, parseInt(process.env.BACKUP_KEEP, 10) || 14);

function stamp(d = new Date()) {
  return d.toISOString().slice(0, 19).replace(/:/g, '-');
}

function createBackup(db, { dir = backupDir(), reason = 'manual' } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const name = `courtcall-${stamp()}-${reason}.db.gz`;
  const raw = path.join(dir, `.${name}.tmp`);
  try {
    db.prepare('VACUUM INTO ?').run(raw);
    const gz = zlib.gzipSync(fs.readFileSync(raw));
    const file = path.join(dir, name);
    fs.writeFileSync(file, gz);
    return { file, name, bytes: gz.length };
  } finally {
    fs.rmSync(raw, { force: true });
  }
}

function listBackups(dir = backupDir()) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => NAME_RE.test(f))
    .sort()
    .reverse()
    .map(name => {
      const st = fs.statSync(path.join(dir, name));
      return { name, bytes: st.size, created_at: st.mtime.toISOString() };
    });
}

function pruneBackups(dir = backupDir(), keep = keepCount()) {
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => NAME_RE.test(f)).sort() : [];
  for (const name of names.slice(0, Math.max(0, names.length - keep))) fs.rmSync(path.join(dir, name), { force: true });
}

function resolveBackup(dir, name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new Error('Not a valid backup name');
  return path.join(dir, name);
}

const offsiteConfigured = (env = process.env) =>
  !!(env.BACKUP_S3_ENDPOINT && env.BACKUP_S3_BUCKET && env.BACKUP_S3_ACCESS_KEY_ID && env.BACKUP_S3_SECRET_ACCESS_KEY);

// Path-style PUT (https://endpoint/bucket/key), signed with AWS Signature V4.
function uploadOffsite(file, env = process.env) {
  if (!offsiteConfigured(env)) return Promise.resolve({ ok: false, skipped: true });
  const endpoint = new URL(env.BACKUP_S3_ENDPOINT);
  const prefix = (env.BACKUP_S3_PREFIX || '').replace(/^\/+|\/+$/g, '');
  const key = [prefix, path.basename(file)].filter(Boolean).join('/');
  const body = fs.readFileSync(file);
  const opts = aws4.sign({
    host: endpoint.host,
    path: `/${env.BACKUP_S3_BUCKET}/${key}`,
    method: 'PUT',
    service: 's3',
    region: env.BACKUP_S3_REGION || 'auto',
    headers: { 'Content-Type': 'application/gzip', 'Content-Length': body.length, 'X-Amz-Content-Sha256': 'UNSIGNED-PAYLOAD' },
    body,
  }, { accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID, secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY });
  const lib = endpoint.protocol === 'http:' ? http : https;
  return new Promise((resolve) => {
    const req = lib.request({ ...opts, protocol: endpoint.protocol, hostname: endpoint.hostname, port: endpoint.port || undefined, timeout: 60_000 }, (res) => {
      let text = '';
      res.on('data', c => { text += c; });
      res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 300
        ? { ok: true, key }
        : { ok: false, error: `Storage answered ${res.statusCode}: ${text.slice(0, 200)}` }));
    });
    req.on('timeout', () => req.destroy(new Error('Upload timed out')));
    req.on('error', (e) => resolve({ ok: false, error: e.message }));
    req.end(body);
  });
}

// ─── Status (kept in app_settings so the Admin Panel can show it) ─────

function setStatus(db, patch) {
  try {
    const cur = getStatus(db);
    db.prepare("INSERT INTO app_settings (key, value) VALUES ('backup-status', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(JSON.stringify({ ...cur, ...patch }));
  } catch { /* app_settings missing in a bare test db */ }
}

function getStatus(db) {
  try {
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'backup-status'").get();
    return row ? JSON.parse(row.value) : {};
  } catch { return {}; }
}

async function runBackup(db, reason) {
  const made = createBackup(db, { reason });
  pruneBackups();
  setStatus(db, { last_backup: new Date().toISOString(), last_name: made.name });
  if (offsiteConfigured()) {
    const up = await uploadOffsite(made.file);
    setStatus(db, up.ok
      ? { last_upload: new Date().toISOString(), last_upload_error: null }
      : { last_upload_error: up.error });
    if (!up.ok) console.error('⚠️  Off-site backup failed:', up.error);
  }
  return made;
}

// Before boot migrations: a copy to roll back to if a deploy goes wrong.
function bootBackup(db) {
  try {
    const hasData = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table' AND name = 'users'").get().n > 0;
    if (!hasData) return null;
    const newest = listBackups()[0];
    if (newest && Date.now() - new Date(newest.created_at).getTime() < 6 * 60 * 60 * 1000) return null;
    const made = createBackup(db, { reason: 'boot' });
    pruneBackups();
    console.log(`💾 Backup before migrations: ${made.name}`);
    return made;
  } catch (e) {
    console.error('Boot backup failed:', e.message);
    return null;
  }
}

function startBackupSchedule(db) {
  const check = () => {
    const last = getStatus(db).last_backup;
    if (last && Date.now() - new Date(last).getTime() < DAY - 30 * 60 * 1000) return;
    runBackup(db, 'daily').catch(e => console.error('Daily backup failed:', e.message));
  };
  setTimeout(check, 5 * 60 * 1000).unref();
  setInterval(check, 60 * 60 * 1000).unref();
}

// ─── Restore (runs before the database is opened) ─────────────────────

function restoreIfRequested({ dbPath, dir = backupDir(dbPath), name = process.env.RESTORE_BACKUP } = {}) {
  if (!name) return { restored: false };
  const src = resolveBackup(dir, name);
  const marker = `${dbPath}.restored-${name}`;
  if (fs.existsSync(marker)) return { restored: false, reason: 'already restored' };
  if (!fs.existsSync(src)) throw new Error(`Backup not found: ${name}`);
  const data = name.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(src)) : fs.readFileSync(src);
  if (data.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw new Error(`${name} is not a SQLite database`);
  if (fs.existsSync(dbPath)) fs.renameSync(dbPath, `${dbPath}.before-restore-${stamp()}`);
  for (const ext of ['-wal', '-shm']) fs.rmSync(dbPath + ext, { force: true });
  fs.writeFileSync(dbPath, data);
  fs.writeFileSync(marker, new Date().toISOString());
  return { restored: true, from: name };
}

module.exports = {
  backupDir, createBackup, listBackups, pruneBackups, resolveBackup,
  offsiteConfigured, uploadOffsite, runBackup, bootBackup, startBackupSchedule,
  getStatus, restoreIfRequested,
};
