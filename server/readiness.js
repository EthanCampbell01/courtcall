// The launch checklist: what a live server still needs, in the order to fix it.
// Shown in Admin Panel → Launch, and logged once at start-up.
const { LEGACY_DEFAULT_ADMIN_KEY } = require('./auth');

const HOUR = 60 * 60 * 1000;
const onRailway = (env) => !!(env.RAILWAY_ENVIRONMENT || env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_PROJECT_ID || env.RAILWAY_SERVICE_ID);
const ago = (iso, now) => (iso ? now - Date.parse(iso) : Infinity);

/**
 * @returns {{ ready: boolean, checks: Array<{ id, label, state: 'ok'|'todo'|'warn'|'info', detail, fix? }> }}
 *  - todo: must be fixed before players use it (picks could be lost, or admin is open)
 *  - warn: should be fixed soon
 */
function readiness(db, { env = process.env, now = Date.now(), dbPath = require('./db').DB_PATH } = {}) {
  const checks = [];
  const add = (id, label, state, detail, fix) => checks.push({ id, label, state, detail, ...(fix ? { fix } : {}) });

  // 1. Somewhere permanent for the database
  const railway = onRailway(env);
  const persistent = !!(env.DB_PATH || env.RAILWAY_VOLUME_MOUNT_PATH);
  if (railway && !persistent) {
    add('storage', 'Database on a volume', 'todo', 'The database is inside the app container, so every redeploy wipes every pick.',
      'Railway → the service → Settings → Volumes → add a volume (any mount path), then redeploy. The server moves the database onto it by itself.');
  } else {
    add('storage', 'Database on a volume', 'ok', railway ? `Stored at ${dbPath}` : `Running locally (${dbPath})`);
  }

  // 2. Admin key
  const key = String(env.ADMIN_KEY || '');
  if (key.length >= 16 && key !== LEGACY_DEFAULT_ADMIN_KEY) add('admin_key', 'Admin key', 'ok', 'ADMIN_KEY is set.');
  else {
    add('admin_key', 'Admin key', railway ? 'todo' : 'warn', 'ADMIN_KEY is missing, too short or the old default.',
      'Set ADMIN_KEY on Railway to the output of `openssl rand -hex 24`, and paste the same value into the Chrome extension\'s Settings.');
  }

  // 3. An admin account to run things from a phone. The first account ever made is an admin.
  const users = db.prepare("SELECT COUNT(*) AS n FROM users WHERE username != 'demo'").get().n;
  const named = String(env.ADMIN_USERS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (users > 0 || named.length) add('admins', 'Admin account', 'ok', named.length ? `ADMIN_USERS: ${named.join(', ')}` : 'The first account to sign up is the admin.');
  else {
    add('admins', 'Admin account', 'warn', 'No accounts yet, and the first account to sign up becomes the admin.',
      'Sign up yourself before sharing the link (or set ADMIN_USERS to your username on Railway).');
  }

  // 4. Backups, and a copy somewhere else
  const backup = require('./backup');
  const last = backup.getStatus(db).last_backup;
  const age = ago(last, now);
  if (age < 36 * HOUR) add('backup', 'Recent backup', 'ok', `Last backup ${Math.max(1, Math.round(age / HOUR))}h ago.`);
  else add('backup', 'Recent backup', 'warn', last ? `Last backup ${Math.round(age / (24 * HOUR))} days ago.` : 'No backup yet.', 'Admin Panel → Backups → Back up now. They also run daily by themselves.');
  if (backup.offsiteConfigured(env)) add('offsite', 'Off-site backups', 'ok', 'Each backup is also copied to S3-compatible storage.');
  else {
    add('offsite', 'Off-site backups', 'warn', 'Backups live on the same volume as the database: losing the volume loses both.',
      'Create a free Cloudflare R2 bucket and set BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY (see README → Backups).');
  }

  // 5. Push notifications: keys that survive a redeploy
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) add('push', 'Notification keys', 'ok', 'Set in the environment.');
  else if (railway && !persistent) {
    add('push', 'Notification keys', 'todo', 'Generated keys are kept in the database, which is wiped on redeploy: everyone\'s notifications would stop.', 'Fix the volume first.');
  } else add('push', 'Notification keys', 'ok', 'Generated once and kept in the database.');
  if (!env.VAPID_SUBJECT) {
    add('push_contact', 'Notification contact', 'warn', 'Push services are told to contact admin@courtcall.app, which isn\'t yours.',
      'Set VAPID_SUBJECT to mailto:your@email on Railway.');
  }

  // 6. Link previews
  if (env.PUBLIC_URL) add('public_url', 'Site address', 'ok', env.PUBLIC_URL);
  else add('public_url', 'Site address', 'info', 'Worked out from each request. Set PUBLIC_URL once you have a custom domain.');

  // 7. Data: history for ratings, BUCS, something to pick
  let history = {};
  try { history = require('./history').jobStatus(db); } catch { /* no table yet */ }
  if (history.status === 'done') add('history', 'Past results imported', 'ok', 'Ratings and the form guide have past seasons to go on.');
  else if (history.status === 'running') add('history', 'Past results imported', 'info', 'Importing past seasons now (about an hour).');
  else {
    add('history', 'Past results imported', env.HISTORY_IMPORT === 'off' ? 'info' : 'warn',
      'No past seasons yet, so everyone starts even and underdog points are flat.', 'Admin Panel → TI Scraper → Import past seasons (it also starts by itself on first deploy).');
  }
  const bucs = require('./bucs').getStatus(db);
  if (env.BUCS_IMPORT === 'off') add('bucs', 'BUCS import', 'info', 'Switched off (BUCS_IMPORT=off).');
  else if (bucs.state === 'failed') add('bucs', 'BUCS import', 'warn', `Last import failed: ${bucs.error}`, 'Admin Panel → BUCS → Import now.');
  else if (bucs.summary) add('bucs', 'BUCS import', 'ok', `${bucs.summary.ties} league ties and ${bucs.summary.cups || 0} cups.`);
  else add('bucs', 'BUCS import', 'info', 'Runs a few minutes after start-up.');

  const open = db.prepare(`
    SELECT COUNT(DISTINCT t.id) AS n FROM tournaments t
    JOIN events e ON e.tournament_id = t.id JOIN rounds r ON r.event_id = e.id JOIN matches m ON m.round_id = r.id
    WHERE COALESCE(t.hidden, 0) = 0 AND t.status != 'completed' AND m.status = 'upcoming'
  `).get().n;
  add('draws', 'Draws to pick', open ? 'ok' : 'info', open ? `${open} tournament${open === 1 ? '' : 's'} with open matches.` : 'Nothing open to pick yet.');

  return { ready: !checks.some(c => c.state === 'todo'), checks };
}

/** One line per problem in the start-up log, so a bad deploy shows up in Railway's logs. */
function logReadiness(db, opts) {
  try {
    const { checks } = readiness(db, opts);
    for (const c of checks.filter(x => x.state === 'todo' || x.state === 'warn')) {
      console.warn(`${c.state === 'todo' ? '⛔' : '⚠️ '} ${c.label}: ${c.detail}${c.fix ? ` → ${c.fix}` : ''}`);
    }
  } catch (e) { console.error('Launch checklist failed:', e.message); }
}

module.exports = { readiness, logReadiness, onRailway };
