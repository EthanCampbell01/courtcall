// Sessions, PIN hashing, admin checks and login rate limiting.
const crypto = require('crypto');
const { getDb } = require('./db');

const SESSION_COOKIE = 'cc_session';
const SESSION_DAYS = 30;
const LEGACY_DEFAULT_ADMIN_KEY = 'courtcall-admin-2026';

// ─── PIN hashing ──────────────────────────────────────────────────────
// scrypt with a per-user salt. Stored as "scrypt$<salt hex>$<hash hex>".
// Old accounts used unsalted SHA-256; those verify once and are upgraded.

function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pin), salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPin(pin, stored) {
  if (!stored) return { ok: false };
  if (stored.startsWith('scrypt$')) {
    const [, saltHex, hashHex] = stored.split('$');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(String(pin), Buffer.from(saltHex, 'hex'), expected.length);
    return { ok: crypto.timingSafeEqual(actual, expected) };
  }
  const legacy = crypto.createHash('sha256').update(String(pin)).digest();
  const storedBuf = Buffer.from(stored, 'hex');
  const ok = storedBuf.length === legacy.length && crypto.timingSafeEqual(legacy, storedBuf);
  return { ok, needsUpgrade: ok };
}

// ─── Sessions ─────────────────────────────────────────────────────────
// The browser holds a random token in an httpOnly cookie; we store only its SHA-256.

function ensureSessionTable(db = getDb()) {
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)');
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(res, req, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  getDb().prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(sha256(token), userId, expires.toISOString());
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie',
    `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`);
}

function destroySession(req, res) {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

// After a PIN change: every session for this user ends except the one making the change.
function endOtherSessions(req, userId) {
  const token = readCookie(req, SESSION_COOKIE);
  getDb().prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, token ? sha256(token) : '');
}

function endAllSessions(userId) {
  getDb().prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

// Someone signed in with a one-time PIN from an admin may only choose a new PIN.
const PIN_CHANGE_ALLOWED = new Set(['/api/auth/change-pin', '/api/auth/logout', '/api/auth/me', '/api/auth/session']);
function requirePinChange(req, res, next) {
  if (req.user?.must_change_pin && req.path.startsWith('/api/') && !PIN_CHANGE_ALLOWED.has(req.path)) {
    return res.status(403).json({ error: 'Choose a new PIN first.', must_change_pin: true });
  }
  next();
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// Attaches req.user when a valid session cookie is present.
function attachUser(req, _res, next) {
  req.user = null;
  const token = readCookie(req, SESSION_COOKIE);
  if (token) {
    const row = getDb().prepare(`
      SELECT u.id, u.username, u.display_name, u.avatar, u.is_admin, u.created_at, u.must_change_pin
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `).get(sha256(token), new Date().toISOString());
    if (row) req.user = row;
  }
  next();
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in again.' });
  next();
}

// For routes shaped /:userId — you may only read your own data.
function requireSelf(param = 'userId') {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Please sign in again.' });
    if (req.params[param] !== req.user.id) return res.status(403).json({ error: 'You can only view your own data.' });
    next();
  };
}

// ─── Admin ────────────────────────────────────────────────────────────

function configuredAdminKey() {
  const key = process.env.ADMIN_KEY || '';
  if (key.length < 16 || key === LEGACY_DEFAULT_ADMIN_KEY) return null;
  return key;
}

function hasAdminKey(req) {
  const key = configuredAdminKey();
  const given = req.headers['x-admin-key'] || '';
  if (!key || !given) return false;
  const a = Buffer.from(sha256(String(given)));
  const b = Buffer.from(sha256(key));
  return crypto.timingSafeEqual(a, b);
}

const adminUsernames = () =>
  (process.env.ADMIN_USERS || '').split(',').map(u => u.trim().toLowerCase()).filter(Boolean);

function firstRealUserId(db = getDb()) {
  return db.prepare("SELECT id FROM users WHERE username != 'demo' ORDER BY created_at ASC, rowid ASC LIMIT 1").get()?.id;
}

function isAdminUser(user) {
  if (!user) return false;
  if (user.is_admin) return true;
  if (adminUsernames().includes(String(user.username).toLowerCase())) return true;
  return firstRealUserId() === user.id;
}

function adminAuth(req, res, next) {
  if (hasAdminKey(req) || isAdminUser(req.user)) return next();
  return res.status(403).json({ error: 'Admin access required.' });
}

// ─── Login rate limiting ──────────────────────────────────────────────
// 10 failed attempts per username+IP per 15 minutes. In-memory is fine while
// CourtCall runs as a single Railway instance; move to SQLite if it ever scales out.

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const failures = new Map();

function limiterKey(req, username) {
  return `${req.ip}|${String(username || '').toLowerCase()}`;
}

function isRateLimited(req, username) {
  const entry = failures.get(limiterKey(req, username));
  if (!entry) return false;
  if (Date.now() - entry.first > WINDOW_MS) { failures.delete(limiterKey(req, username)); return false; }
  return entry.count >= MAX_FAILURES;
}

function recordFailure(req, username) {
  const key = limiterKey(req, username);
  const entry = failures.get(key);
  if (!entry || Date.now() - entry.first > WINDOW_MS) failures.set(key, { first: Date.now(), count: 1 });
  else entry.count++;
}

function clearFailures(req, username) {
  failures.delete(limiterKey(req, username));
}

module.exports = {
  endOtherSessions, endAllSessions, requirePinChange,
  hashPin, verifyPin,
  ensureSessionTable, createSession, destroySession, attachUser, requireUser, requireSelf,
  adminAuth, hasAdminKey, isAdminUser, configuredAdminKey, LEGACY_DEFAULT_ADMIN_KEY,
  isRateLimited, recordFailure, clearFailures,
};
