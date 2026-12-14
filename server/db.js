const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const LEGACY_DB_PATH = path.join(__dirname, 'courtcall.db');

/**
 * Where the database lives:
 *  1. DB_PATH if set explicitly
 *  2. On a Railway volume, if one is attached (RAILWAY_VOLUME_MOUNT_PATH)
 *  3. Otherwise next to the server code (fine locally, wiped on every redeploy)
 */
function resolveDbPath() {
  if (process.env.DB_PATH) return process.env.DB_PATH;
  if (process.env.RAILWAY_VOLUME_MOUNT_PATH) {
    return path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'courtcall.db');
  }
  return LEGACY_DB_PATH;
}

const DB_PATH = resolveDbPath();

const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });

// First boot on a new volume: carry the existing database across so nobody loses picks.
if (DB_PATH !== LEGACY_DB_PATH && !fs.existsSync(DB_PATH) && fs.existsSync(LEGACY_DB_PATH)) {
  try {
    const legacy = new Database(LEGACY_DB_PATH);
    legacy.pragma('wal_checkpoint(TRUNCATE)');
    legacy.close();
    fs.copyFileSync(LEGACY_DB_PATH, DB_PATH);
    console.log(`📦 Copied existing database onto volume: ${DB_PATH}`);
  } catch (e) {
    console.error('Could not copy legacy database onto volume:', e.message);
  }
}

// RESTORE_BACKUP=<backup file name>: swap that backup in before anything opens the database.
try {
  const r = require('./backup').restoreIfRequested({ dbPath: DB_PATH });
  if (r.restored) console.log(`♻️  Restored database from ${r.from} (previous copy kept beside it)`);
} catch (e) {
  console.error('❌ Restore failed, starting with the current database:', e.message);
}

let db;

function getDb() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    // Keep the query planner's statistics fresh (cheap; SQLite only re-analyses what changed).
    db.pragma('optimize=0x10002');
  }
  return db;
}

module.exports = { getDb, DB_PATH, resolveDbPath };
