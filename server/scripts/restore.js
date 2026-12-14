#!/usr/bin/env node
// Restore the database from a backup, with the server stopped.
//   npm run restore -- courtcall-2026-12-14T03-00-00-daily.db.gz
//   npm run restore -- /path/to/downloaded-backup.db.gz
// On Railway, set RESTORE_BACKUP=<file name> and redeploy instead (see backup.js).
const fs = require('fs');
const path = require('path');
const { resolveDbPath } = require('../db'); // only works out the path; doesn't open the database
const { backupDir, restoreIfRequested } = require('../backup');

const arg = process.argv[2];
if (!arg) {
  console.error('Usage: npm run restore -- <backup file name or path>');
  process.exit(1);
}
const dbPath = resolveDbPath();
let dir = backupDir(dbPath);
let name = arg;
if (arg.includes('/') || arg.includes('\\')) {
  // A downloaded file: copy it into the backups folder first.
  name = path.basename(arg);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(arg, path.join(dir, name));
}
try {
  const r = restoreIfRequested({ dbPath, dir, name });
  console.log(r.restored ? `Restored ${dbPath} from ${name}. The previous database is kept beside it.` : `Not restored: ${r.reason}`);
} catch (e) {
  console.error('Restore failed:', e.message);
  process.exit(1);
}
