const express = require('express');
const cors = require('cors');
const compression = require('compression');
const path = require('path');
const fs = require('fs');
const { getDb } = require('./db');
const { SCORING, scoreMatch, validatePredictedScore, setsInScore } = require('./scoring');
const { isLocked, isPredictable, parseLocalTime } = require('./locking');
const {
  hashPin, verifyPin, ensureSessionTable, createSession, destroySession,
  attachUser, requireUser, endOtherSessions, endAllSessions, requirePinChange, requireSelf, adminAuth, hasAdminKey, isAdminUser, configuredAdminKey,
  isRateLimited, recordFailure, clearFailures, isCommonPin,
} = require('./auth');
const { nanoid } = require('nanoid');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3001;
const IS_TEST = process.env.NODE_ENV === 'test';
const BUY_IN_ENABLED = process.env.ENABLE_BUY_IN === 'true';

app.set('trust proxy', 1); // Railway terminates TLS in front of us
app.disable('x-powered-by');
app.use(compression()); // gzip/brotli for HTML, JS, CSS and JSON

// Security headers on every response.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: https:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '));
  next();
});

// The Chrome extension calls the admin API from its own origin with x-admin-key.
// No cookies are ever sent cross-origin (credentials stay off), so this is safe.
app.use('/api', cors({ origin: true, credentials: false, allowedHeaders: ['Content-Type', 'x-admin-key'] }));
app.use(express.json({ limit: '1mb' }));

// Handle malformed JSON bodies — return JSON error not HTML
app.use((err, _req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON in request body' });
  }
  next(err);
});

// Vite fingerprints everything in /assets, so those files can be cached for a year.
// Everything else (index.html, sw.js, manifest) must be rechecked so updates land.
app.use(express.static(path.join(__dirname, '..', 'client', 'dist'), {
  index: false,
  setHeaders(res, filePath) {
    if (filePath.includes(`${path.sep}assets${path.sep}`)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));

// ─── Boot: init DB if missing, then migrate ───────────────────────────
(function boot() {
  const fs = require('fs');
  const { DB_PATH } = require('./db');
  if (!fs.existsSync(DB_PATH)) {
    console.log('No database found — running setup-db.js...');
    require('./setup-db');
  }
  try {
    const db = getDb();
    if (process.env.NODE_ENV !== 'test') require('./backup').bootBackup(db); // something to roll back to
    const cols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
    if (cols.length && !cols.includes('is_admin')) {
      db.exec("ALTER TABLE users ADD COLUMN is_admin INTEGER DEFAULT 0");
    }
    // When a pick's points last changed (for the "results are in" recap)
    const predCols = db.prepare("PRAGMA table_info(predictions)").all().map(c => c.name);
    if (predCols.length && !predCols.includes('scored_at')) {
      db.exec("ALTER TABLE predictions ADD COLUMN scored_at TEXT");
    }
    // Set when an admin resets a forgotten PIN: the next sign-in must choose a new one
    if (cols.length && !cols.includes('must_change_pin')) {
      db.exec("ALTER TABLE users ADD COLUMN must_change_pin INTEGER DEFAULT 0");
    }
    // A secret link for the league's clubhouse TV screen (no sign-in needed to view it)
    const leagueCols = db.prepare("PRAGMA table_info(leagues)").all().map(c => c.name);
    if (leagueCols.length && !leagueCols.includes('tv_token')) {
      db.exec("ALTER TABLE leagues ADD COLUMN tv_token TEXT");
    }
    if (leagueCols.length) db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_leagues_tv_token ON leagues(tv_token)");
    db.exec("CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status)");
    // League tables, weekly recaps and the TV board sum each member's scored points:
    // this index answers those sums without reading the pick rows themselves.
    if (predCols.length) {
      db.exec("CREATE INDEX IF NOT EXISTS idx_predictions_user_scored ON predictions(user_id, is_scored, scored_at, points_earned, match_id)");
    }
    db.exec(`CREATE TABLE IF NOT EXISTS discovered_tournaments (
      id TEXT PRIMARY KEY,
      guid TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      ti_url TEXT NOT NULL,
      location TEXT,
      suggested_circuit_id TEXT,
      discovered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      status TEXT DEFAULT 'pending'
    )`);
    try { db.exec('ALTER TABLE discovered_tournaments ADD COLUMN location TEXT'); } catch (e) { /* already exists */ }
    // Match format per event: 'best_of_3' (default) or 'one_set' (e.g. single sets to 10)
    try { db.exec("ALTER TABLE events ADD COLUMN format TEXT DEFAULT 'best_of_3'"); } catch (e) { /* already exists */ }
    // Underdog points: the payout for the correct winner, fixed when the pick is saved
    try { db.exec('ALTER TABLE predictions ADD COLUMN winner_points INTEGER'); } catch (e) { /* already exists */ }
    // Imported past seasons: kept for ratings and form, hidden from the Draws list
    try { db.exec('ALTER TABLE tournaments ADD COLUMN hidden INTEGER DEFAULT 0'); } catch (e) { /* already exists */ }
    try { db.exec('ALTER TABLE discovered_tournaments ADD COLUMN suggested_circuit_id TEXT'); } catch (e) { /* already exists */ }
    try { db.exec('ALTER TABLE discovered_tournaments ADD COLUMN start_date TEXT'); } catch (e) { /* already exists */ }

    // SQLite can't ALTER COLUMN — rebuild the table to make prediction_deadline nullable.
    // Disable FK during rebuild to avoid constraint errors while the table is being replaced.
    try {
      const roundCols = db.prepare("PRAGMA table_info(rounds)").all();
      const deadlineCol = roundCols.find(c => c.name === 'prediction_deadline');
      if (deadlineCol && deadlineCol.notnull === 1) {
        db.pragma('foreign_keys = OFF');
        db.exec(`
          CREATE TABLE rounds_new (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL REFERENCES events(id),
            name TEXT NOT NULL,
            round_order INTEGER NOT NULL,
            prediction_deadline DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );
          INSERT INTO rounds_new SELECT id, event_id, name, round_order, prediction_deadline, created_at FROM rounds;
          DROP TABLE rounds;
          ALTER TABLE rounds_new RENAME TO rounds;
          CREATE INDEX IF NOT EXISTS idx_rounds_event ON rounds(event_id);
        `);
        db.pragma('foreign_keys = ON');
        console.log('✅ Migrated rounds.prediction_deadline to nullable');
      }
    } catch (e) {
      db.pragma('foreign_keys = ON');
      console.error('rounds migration failed:', e.message);
    }

    // One-off removal of the old demo data (guarded so it never runs twice)
    require('./migrations').removeLegacySeedData(db);
    require('./migrations').pointBucsAtCurrentSeason(db);
  } catch (e) { console.error('Migration error:', e.message); }
})();

ensureSessionTable();
const notifications = require('./notifications');
notifications.ensureTables();

// Anything a live server still needs, in the start-up log (Admin Panel → Launch has the same list)
if (!IS_TEST) require('./readiness').logReadiness(getDb());

app.use(attachUser);
app.use(requirePinChange);

function generateInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[crypto.randomInt(chars.length)];
  return code;
}

const publicUser = (u) => ({ id: u.id, username: u.username, display_name: u.display_name, avatar: u.avatar, must_change_pin: !!u.must_change_pin });
const str = (v) => (typeof v === 'string' ? v : '');

// ─── AUTH ROUTES ──────────────────────────────────────────────────────

const WEAK_PIN = 'That PIN is too easy to guess (people try it first). Pick a less common one.';

app.post('/api/auth/register', (req, res) => {
  const username = str(req.body.username), display_name = str(req.body.display_name);
  const pin = str(req.body.pin), avatar = str(req.body.avatar);
  if (!username || !display_name || !/^\d{4,8}$/.test(pin)) {
    return res.status(400).json({ error: 'Username, display name, and a 4–8 digit PIN are required' });
  }
  if (isCommonPin(pin)) return res.status(400).json({ error: WEAK_PIN });

  const cleanUsername = username.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(cleanUsername)) {
    return res.status(400).json({ error: 'Username must be 3-20 characters, letters/numbers/underscores only' });
  }

  const cleanDisplayName = display_name.trim().slice(0, 30);
  if (cleanDisplayName.length < 1) {
    return res.status(400).json({ error: 'Display name is required' });
  }

  const db = getDb();
  const id = nanoid(12);
  const userAvatar = [...avatar].slice(0, 2).join('') || '🎾';
  try {
    db.prepare('INSERT INTO users (id, username, display_name, pin_hash, avatar) VALUES (?, ?, ?, ?, ?)')
      .run(id, cleanUsername, cleanDisplayName, hashPin(pin), userAvatar);
  } catch (err) {
    if (err.message?.includes('UNIQUE')) return res.status(409).json({ error: 'Username already taken' });
    throw err;
  }

  createSession(res, req, id);
  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.json({ ...publicUser(created), is_admin: isAdminUser(created) });
});

app.post('/api/auth/login', (req, res) => {
  const username = str(req.body.username).trim().toLowerCase(), pin = str(req.body.pin);
  if (!username || !pin) return res.status(400).json({ error: 'Username and PIN required' });
  if (isRateLimited(req, username)) {
    return res.status(429).json({ error: 'Too many attempts. Wait 15 minutes and try again.' });
  }

  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  const check = user ? verifyPin(pin, user.pin_hash) : { ok: false };
  if (!check.ok) {
    recordFailure(req, username);
    return res.status(401).json({ error: 'Invalid username or PIN' });
  }
  clearFailures(req, username);
  if (check.needsUpgrade) db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hashPin(pin), user.id);

  createSession(res, req, user.id);
  res.json({ ...publicUser(user), is_admin: isAdminUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  destroySession(req, res);
  res.json({ success: true });
});

// Change your PIN (also how a one-time PIN from an admin is replaced).
// Your other devices are signed out; this one stays signed in.
app.post('/api/auth/change-pin', requireUser, (req, res) => {
  const current = str(req.body.current_pin), next = str(req.body.new_pin);
  if (isRateLimited(req, req.user.username)) {
    return res.status(429).json({ error: 'Too many attempts. Wait 15 minutes and try again.' });
  }
  const db = getDb();
  const row = db.prepare('SELECT pin_hash FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPin(current, row.pin_hash).ok) {
    recordFailure(req, req.user.username);
    return res.status(401).json({ error: 'Your current PIN is wrong' });
  }
  if (!/^\d{4,8}$/.test(next)) return res.status(400).json({ error: 'New PIN must be 4 to 8 digits' });
  if (next === current) return res.status(400).json({ error: 'Pick a PIN that is different from the old one' });
  if (isCommonPin(next)) return res.status(400).json({ error: WEAK_PIN });
  clearFailures(req, req.user.username);
  db.prepare('UPDATE users SET pin_hash = ?, must_change_pin = 0 WHERE id = ?').run(hashPin(next), req.user.id);
  endOtherSessions(req, req.user.id);
  res.json({ success: true, must_change_pin: false });
});

app.get('/api/auth/me', requireUser, (req, res) => {
  res.json({ ...publicUser(req.user), is_admin: isAdminUser(req.user) });
});

// Same as /me, but "not signed in" is an answer rather than an error, so a
// fresh visit can check quietly (an iPhone Home Screen app starts with
// Safari's cookies, so it may already be signed in).
app.get('/api/auth/session', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ user: req.user ? { ...publicUser(req.user), is_admin: isAdminUser(req.user) } : null });
});

app.get('/api/auth/is-admin', (req, res) => {
  res.json({ isAdmin: isAdminUser(req.user) || hasAdminKey(req) });
});

// ─── CIRCUIT ROUTES ──────────────────────────────────────────────────

app.get('/api/circuits', (_req, res) => {
  const db = getDb();
  const circuits = db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM circuit_members WHERE circuit_id = c.id) as member_count,
      (SELECT COUNT(*) FROM tournaments WHERE circuit_id = c.id AND COALESCE(hidden, 0) = 0) as tournament_count
    FROM circuits c
    WHERE c.is_public = 1
    ORDER BY member_count DESC
  `).all();
  res.json(circuits);
});

// MUST come before :slug route
app.get('/api/circuits/user/:userId', requireSelf(), (req, res) => {
  const db = getDb();
  const circuits = db.prepare(`
    SELECT c.*, cm.role,
      (SELECT COUNT(*) FROM circuit_members WHERE circuit_id = c.id) as member_count
    FROM circuits c
    JOIN circuit_members cm ON c.id = cm.circuit_id
    WHERE cm.user_id = ?
    ORDER BY cm.joined_at DESC
  `).all(req.user.id);
  res.json(circuits);
});

app.get('/api/circuits/:slug', (req, res) => {
  const db = getDb();
  const circuit = db.prepare('SELECT * FROM circuits WHERE slug = ? OR id = ?')
    .get(req.params.slug, req.params.slug);
  if (!circuit) return res.status(404).json({ error: 'Circuit not found' });

  circuit.member_count = db.prepare('SELECT COUNT(*) AS c FROM circuit_members WHERE circuit_id = ?').get(circuit.id).c;

  circuit.tournaments = db.prepare(`
    SELECT t.*,
      (SELECT COUNT(*) FROM matches m JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id WHERE e.tournament_id = t.id) as match_count
    FROM tournaments t WHERE t.circuit_id = ? AND COALESCE(t.hidden, 0) = 0
    ORDER BY COALESCE(t.start_date, t.dates) ASC
  `).all(circuit.id);

  res.json(circuit);
});

app.post('/api/circuits/join', requireUser, (req, res) => {
  const circuit_id = str(req.body.circuit_id);
  if (!circuit_id) return res.status(400).json({ error: 'circuit_id required' });

  const db = getDb();
  const circuit = db.prepare('SELECT * FROM circuits WHERE id = ? OR slug = ?').get(circuit_id, circuit_id);
  if (!circuit) return res.status(404).json({ error: 'Circuit not found' });

  const existing = db.prepare('SELECT 1 FROM circuit_members WHERE circuit_id = ? AND user_id = ?').get(circuit.id, req.user.id);
  if (existing) return res.json({ success: true, already_member: true });

  db.prepare('INSERT INTO circuit_members (id, circuit_id, user_id, role) VALUES (?, ?, ?, ?)')
    .run(nanoid(12), circuit.id, req.user.id, 'member');
  res.json({ success: true, circuit: { id: circuit.id, name: circuit.name } });
});

// Creating circuits is an admin job until clubs can self-serve.
app.post('/api/circuits', adminAuth, (req, res) => {
  const { name, slug, description, country, data_source, data_source_url } = req.body;
  if (!name || !slug) return res.status(400).json({ error: 'name and slug required' });

  const db = getDb();
  const cleanSlug = String(slug).toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30);
  const existing = db.prepare('SELECT id FROM circuits WHERE slug = ?').get(cleanSlug);
  if (existing) return res.status(409).json({ error: 'Circuit slug already taken' });

  const id = nanoid(12);
  db.prepare(`
    INSERT INTO circuits (id, name, slug, description, country, data_source, data_source_url, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, String(name).slice(0, 80), cleanSlug, description || '', country || 'GB', data_source || 'manual', data_source_url || null, req.user?.id || null);

  if (req.user) {
    db.prepare('INSERT INTO circuit_members (id, circuit_id, user_id, role) VALUES (?, ?, ?, ?)')
      .run(nanoid(12), id, req.user.id, 'admin');
  }
  res.json({ id, name, slug: cleanSlug });
});

// Season standings: every scored pick on the circuit's tournaments that season.
const standingsCache = new Map();

app.get('/api/circuits/:slug/standings', requireUser, (req, res) => {
  const db = getDb();
  const circuit = db.prepare('SELECT * FROM circuits WHERE slug = ? OR id = ?').get(req.params.slug, req.params.slug);
  if (!circuit) return res.status(404).json({ error: 'Circuit not found' });
  if (!db.prepare('SELECT 1 FROM circuit_members WHERE circuit_id = ? AND user_id = ?').get(circuit.id, req.user.id)) {
    return res.status(403).json({ error: 'Join this circuit to see its standings' });
  }
  const season = /^\d{4}$/.test(String(req.query.season || '')) ? String(req.query.season) : String(new Date().getFullYear());
  // A season table adds up every pick on the circuit, so it's built once per change in scores
  // (or every few minutes at most) and shared; only "you" is worked out per request.
  const { getScoresVersion } = require('./scoring');
  const cacheKey = `${circuit.id}|${season}`;
  const cached = standingsCache.get(cacheKey);
  const fresh = cached && cached.version === getScoresVersion() && Date.now() - cached.at < 5 * 60 * 1000;
  const rows = fresh ? cached.rows : db.prepare(`
    SELECT u.id, u.username, u.display_name, u.avatar,
      SUM(p.points_earned) AS points,
      COUNT(p.id) AS picks,
      SUM(CASE WHEN p.predicted_winner = m.winner_name THEN 1 ELSE 0 END) AS winners,
      COUNT(DISTINCT t.id) AS tournaments
    FROM predictions p
    JOIN users u ON u.id = p.user_id
    JOIN matches m ON m.id = p.match_id
    JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id JOIN tournaments t ON e.tournament_id = t.id
    WHERE t.circuit_id = ? AND p.is_scored = 1
      AND strftime('%Y', COALESCE(t.start_date, t.created_at)) = ?
    GROUP BY u.id
    ORDER BY points DESC, winners DESC, u.display_name ASC
  `).all(circuit.id, season);
  if (!fresh) {
    let rank = 0, prev = null;
    rows.forEach((r, i) => { if (r.points !== prev) { rank = i + 1; prev = r.points; } r.rank = rank; });
    standingsCache.set(cacheKey, { rows, version: getScoresVersion(), at: Date.now() });
  }
  const me = rows.find(r => r.id === req.user.id) || null;
  res.json({
    circuit: { id: circuit.id, name: circuit.name, slug: circuit.slug },
    season,
    standings: rows.slice(0, 100).map(({ id, ...r }) => ({ ...r, is_me: id === req.user.id })),
    me: me ? { rank: me.rank, points: me.points } : null,
  });
});

// Public profile for signed-in players: totals and picks on finished matches only.
app.get('/api/users/:username', requireUser, (req, res) => {
  const db = getDb();
  const user = db.prepare('SELECT id, username, display_name, avatar, created_at FROM users WHERE username = ?').get(String(req.params.username).toLowerCase());
  if (!user) return res.status(404).json({ error: 'Player not found' });
  const revealed = `
    FROM predictions p JOIN matches m ON m.id = p.match_id
    JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id JOIN tournaments t ON e.tournament_id = t.id
    WHERE p.user_id = ? AND m.status = 'completed' AND p.is_scored = 1`;
  const totals = db.prepare(`
    SELECT COALESCE(SUM(p.points_earned), 0) AS points, COUNT(p.id) AS picks,
      COALESCE(SUM(CASE WHEN p.predicted_winner = m.winner_name THEN 1 ELSE 0 END), 0) AS winners,
      COUNT(DISTINCT t.id) AS tournaments ${revealed}
  `).get(user.id);
  const cols = `p.id, p.predicted_winner, p.predicted_score, p.points_earned, m.player1_name, m.player2_name,
    m.winner_name, m.score, m.status AS match_status, r.name AS round_name, e.code AS event_code, t.name AS tournament_name, t.id AS tournament_id`;
  const recent = db.prepare(`SELECT ${cols} ${revealed} ORDER BY COALESCE(p.scored_at, m.scheduled_time, p.updated_at) DESC LIMIT 10`).all(user.id);
  const best = db.prepare(`SELECT ${cols} ${revealed} AND p.points_earned > 0 AND p.predicted_winner = m.winner_name ORDER BY p.points_earned DESC, m.scheduled_time DESC LIMIT 3`).all(user.id);
  res.json({ ...user, id: undefined, is_me: user.id === req.user.id, totals, recent, best, ...require('./story').playerStory(db, user.id),
    rivalry: user.id === req.user.id ? null : require('./story').rivalry(db, req.user.id, user.id) });
});


// ─── TOURNAMENT ROUTES ────────────────────────────────────────────────

app.get('/api/tournaments', (req, res) => {
  const db = getDb();
  const circuitId = req.query.circuit;

  let query = `
    SELECT t.*,
      (SELECT COUNT(*) FROM events WHERE tournament_id = t.id) as event_count,
      (SELECT COUNT(*) FROM matches m
        JOIN rounds r ON m.round_id = r.id
        JOIN events e ON r.event_id = e.id
        WHERE e.tournament_id = t.id) as match_count,
      (SELECT MIN(r.prediction_deadline) FROM rounds r
        JOIN events e ON r.event_id = e.id
        WHERE e.tournament_id = t.id AND r.prediction_deadline > ?
      ) as next_deadline,
      c.name as circuit_name, c.slug as circuit_slug
    FROM tournaments t
    LEFT JOIN circuits c ON t.circuit_id = c.id
  `;

  const params = [new Date().toISOString()];
  query += ' WHERE COALESCE(t.hidden, 0) = 0';
  if (circuitId) {
    query += ' AND t.circuit_id = ?';
    params.push(String(circuitId));
  }
  query += ' ORDER BY COALESCE(t.start_date, t.dates) ASC';

  res.json(db.prepare(query).all(...params));
});

// Single tournament with its full draw. Each match says whether picks are still open.
app.get('/api/tournaments/:id', (req, res) => {
  const db = getDb();
  const tournament = db.prepare('SELECT * FROM tournaments WHERE id = ?').get(req.params.id);
  if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

  const now = new Date();
  const events = db.prepare('SELECT * FROM events WHERE tournament_id = ? ORDER BY code, name').all(tournament.id);
  for (const event of events) {
    event.rounds = db.prepare('SELECT * FROM rounds WHERE event_id = ? ORDER BY round_order').all(event.id);
    for (const round of event.rounds) {
      round.matches = db.prepare('SELECT * FROM matches WHERE round_id = ? ORDER BY match_order, created_at').all(round.id)
        .map(m => {
          const full = { ...m, prediction_deadline: round.prediction_deadline };
          const predictable = isPredictable(m);
          const locked = isLocked(full, now);
          const out = { ...m, is_locked: locked, is_predictable: predictable };
          if (predictable && !locked) {
            const o = require('./ratings').matchOdds(db, { ...m, format: event.format });
            out.odds = { player1: o.player1.points, player2: o.player2.points, basis: o.basis };
            if (o.draw) out.odds.draw = o.draw.points;
          }
          return out;
        });
    }
  }

  tournament.events = events;
  res.json(tournament);
});

// ─── PREDICTION ROUTES ────────────────────────────────────────────────

app.post('/api/predictions', requireUser, (req, res) => {
  const match_id = str(req.body.match_id), predicted_winner = str(req.body.predicted_winner);
  const predicted_sets = req.body.predicted_sets == null ? null : Number(req.body.predicted_sets);
  const predicted_score = str(req.body.predicted_score).trim() || null;
  if (!match_id || !predicted_winner) {
    return res.status(400).json({ error: 'match_id and predicted_winner required' });
  }
  if (predicted_sets != null && ![2, 3].includes(predicted_sets)) {
    return res.status(400).json({ error: 'Pick 2 or 3 sets' });
  }

  const db = getDb();
  const match = db.prepare(`
    SELECT m.*, r.prediction_deadline, e.format FROM matches m
    JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id WHERE m.id = ?
  `).get(match_id);

  if (!match) return res.status(404).json({ error: 'Match not found' });
  if (!isPredictable(match)) return res.status(400).json({ error: "This match doesn't have two players yet" });
  if (isLocked(match)) return res.status(400).json({ error: 'Picks for this match are locked' });
  const teamTie = match.format === 'team_tie';
  const cupTie = match.format === 'team_ko';
  const { DRAW } = require('./ratings');
  const isDraw = teamTie && predicted_winner === DRAW;
  if (!isDraw && predicted_winner !== match.player1_name && predicted_winner !== match.player2_name) {
    return res.status(400).json({ error: teamTie ? 'Pick one of the teams, or a draw' : cupTie ? 'Pick the team that goes through' : 'Predicted winner must be one of the match players' });
  }
  // One-set events and team ties have no set count; a league tie needs its rubber score, a cup tie just the winner.
  const noSets = match.format === 'one_set' || teamTie || cupTie;
  if (!noSets && predicted_sets == null) return res.status(400).json({ error: 'Pick 2 or 3 sets' });
  if (teamTie && !predicted_score) return res.status(400).json({ error: 'Pick the rubber score, like 4-2' });
  if (predicted_score) {
    const problem = validatePredictedScore(predicted_score, {
      winnerIsPlayer1: predicted_winner === match.player1_name,
      pick: isDraw ? 'draw' : predicted_winner === match.player1_name ? 'home' : 'away',
      sets: predicted_sets,
      format: match.format,
    });
    if (problem) return res.status(400).json({ error: problem });
  }

  // The payout is fixed now, so later results can't change what this pick was promised.
  const odds = require('./ratings').matchOdds(db, match);
  const winner_points = isDraw ? odds.draw.points : predicted_winner === match.player1_name ? odds.player1.points : odds.player2.points;

  db.prepare(`
    INSERT INTO predictions (id, user_id, match_id, predicted_winner, predicted_sets, predicted_score, winner_points, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, match_id) DO UPDATE SET
      predicted_winner = excluded.predicted_winner,
      predicted_sets = excluded.predicted_sets,
      predicted_score = excluded.predicted_score,
      winner_points = excluded.winner_points,
      updated_at = CURRENT_TIMESTAMP
  `).run(nanoid(12), req.user.id, match_id, predicted_winner, noSets ? null : predicted_sets, predicted_score, winner_points);

  res.json({ success: true, winner_points });
});

// Your own picks for one tournament.
// How everyone picked each match, once it no longer takes picks. Hidden below 3 picks,
// where a split would give away whose pick was whose.
const CROWD_MIN = 3;
app.get('/api/tournaments/:id/crowd', requireUser, (req, res) => {
  const db = getDb();
  const now = new Date();
  const rows = db.prepare(`
    SELECT m.id, m.status, m.scheduled_time, m.player1_name, m.player2_name, m.winner_name, r.prediction_deadline,
      SUM(CASE WHEN p.predicted_winner = m.player1_name THEN 1 ELSE 0 END) AS p1,
      SUM(CASE WHEN p.predicted_winner = m.player2_name THEN 1 ELSE 0 END) AS p2,
      SUM(CASE WHEN p.predicted_winner = 'Draw' THEN 1 ELSE 0 END) AS draw,
      SUM(CASE WHEN m.status = 'completed' AND p.predicted_winner = COALESCE(m.winner_name, '') THEN 1 ELSE 0 END) AS called,
      COUNT(p.id) AS total
    FROM matches m
    JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id
    JOIN predictions p ON p.match_id = m.id
    WHERE e.tournament_id = ?
    GROUP BY m.id
    HAVING COUNT(p.id) >= ?
  `).all(str(req.params.id), CROWD_MIN);
  const out = {};
  for (const r of rows) {
    if (r.status === 'upcoming' && !isLocked(r, now)) continue;
    out[r.id] = { p1: r.p1, p2: r.p2, total: r.total };
    if (r.draw) out[r.id].draw = r.draw;
    if (r.status === 'completed') out[r.id].called = r.called;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json(out);
});

app.get('/api/predictions/:userId/:tournamentId', requireSelf(), (req, res) => {
  const predictions = getDb().prepare(`
    SELECT p.*, m.player1_name, m.player2_name, m.player1_seed, m.player2_seed,
           m.winner_name, m.score as actual_score, m.sets_played, m.status as match_status,
           r.name as round_name, r.prediction_deadline, e.code as event_code
    FROM predictions p
    JOIN matches m ON p.match_id = m.id
    JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id
    WHERE p.user_id = ? AND e.tournament_id = ?
    ORDER BY r.round_order, m.match_order
  `).all(req.user.id, req.params.tournamentId);
  res.json(predictions);
});

// All your own picks.
// The Picks tab: open picks, the latest results and season totals (rather than every pick ever).
app.get('/api/me/picks', requireUser, (req, res) => {
  const db = getDb();
  const recentN = Math.max(1, Math.min(500, Number(req.query.recent) || 50));
  const cols = `p.*, m.player1_name, m.player2_name, m.player1_seed, m.player2_seed,
    m.winner_name, m.score as actual_score, m.sets_played, m.status as match_status, m.scheduled_time,
    r.name as round_name, r.prediction_deadline, e.code as event_code, e.format,
    t.name as tournament_name, t.id as tournament_id
    FROM predictions p JOIN matches m ON p.match_id = m.id JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id JOIN tournaments t ON e.tournament_id = t.id`;
  const now = new Date();
  const open = db.prepare(`SELECT ${cols} WHERE p.user_id = ? AND p.is_scored = 0 ORDER BY m.scheduled_time, p.created_at`).all(req.user.id)
    .map(p => ({ ...p, is_locked: p.match_status !== 'upcoming' || isLocked(p, now) }));
  const recent = db.prepare(`SELECT ${cols} WHERE p.user_id = ? AND p.is_scored = 1 ORDER BY p.scored_at DESC, p.rowid DESC LIMIT ?`)
    .all(req.user.id, recentN).map(p => ({ ...p, is_locked: true }));
  const totals = db.prepare(`
    SELECT COUNT(*) AS scored, COALESCE(SUM(p.points_earned), 0) AS points,
      COALESCE(SUM(CASE WHEN p.predicted_winner = m.winner_name THEN 1 ELSE 0 END), 0) AS right
    FROM predictions p JOIN matches m ON p.match_id = m.id WHERE p.user_id = ? AND p.is_scored = 1
  `).get(req.user.id);
  res.set('Cache-Control', 'no-store');
  res.json({
    open, recent,
    summary: { ...totals, streak: require('./play').streakFor(db, req.user.id), older: Math.max(0, totals.scored - recent.length) },
  });
});

app.get('/api/predictions/:userId', requireSelf(), (req, res) => {
  const predictions = getDb().prepare(`
    SELECT p.*, m.player1_name, m.player2_name, m.player1_seed, m.player2_seed,
           m.winner_name, m.score as actual_score, m.sets_played, m.status as match_status, m.scheduled_time,
           r.name as round_name, r.prediction_deadline, e.code as event_code, e.format,
           t.name as tournament_name, t.id as tournament_id
    FROM predictions p
    JOIN matches m ON p.match_id = m.id
    JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id
    JOIN tournaments t ON e.tournament_id = t.id
    WHERE p.user_id = ?
    ORDER BY p.created_at DESC
  `).all(req.user.id);
  // Whether the pick can still be changed (so the app can offer "Change").
  const now = new Date();
  res.json(predictions.map(p => ({ ...p, is_locked: p.match_status !== 'upcoming' || isLocked(p, now) })));
});

// ─── PUSH NOTIFICATIONS ───────────────────────────────────────────────
app.get('/api/push/public-key', (_req, res) => {
  res.json({ key: notifications.vapidKeys().publicKey });
});

app.post('/api/push/subscribe', requireUser, (req, res) => {
  const endpoint = str(req.body.endpoint);
  const p256dh = str(req.body.keys?.p256dh), auth = str(req.body.keys?.auth);
  if (!notifications.isAllowedEndpoint(endpoint) || !p256dh || !auth || endpoint.length > 1000 || p256dh.length > 200 || auth.length > 100) {
    return res.status(400).json({ error: 'Not a valid push subscription' });
  }
  getDb().prepare(`
    INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth
  `).run(endpoint, req.user.id, p256dh, auth);
  res.json({ success: true });
});

app.post('/api/push/unsubscribe', requireUser, (req, res) => {
  getDb().prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(str(req.body.endpoint), req.user.id);
  res.json({ success: true });
});

// ─── UNDERDOG ODDS ────────────────────────────────────────────────────
app.get('/api/matches/:id/odds', requireUser, (req, res) => {
  const db = getDb();
  const match = db.prepare(`SELECT m.*, e.format FROM matches m JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id WHERE m.id = ?`).get(req.params.id);
  if (!match) return res.status(404).json({ error: 'Match not found' });
  res.json(require('./ratings').matchOdds(db, match));
});

// ─── PLAY LOOP: what to pick next, and what happened since you looked ──
app.get('/api/me/to-pick', requireUser, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(require('./play').toPick(getDb(), req.user.id));
});

app.get('/api/me/recap', requireUser, (req, res) => {
  const since = new Date(String(req.query.since || ''));
  const from = isNaN(since) ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) : since;
  res.set('Cache-Control', 'no-store');
  res.json(require('./play').recap(getDb(), req.user.id, from.toISOString()));
});

// ─── FORM GUIDE ───────────────────────────────────────────────────────
app.get('/api/matches/:id/form', requireUser, (req, res) => {
  const form = require('./form').matchForm(getDb(), req.params.id);
  if (!form) return res.status(404).json({ error: 'Match not found' });
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.json(form);
});

// ─── LEAGUE ROUTES ────────────────────────────────────────────────────

const isLeagueMember = (db, leagueId, userId) =>
  !!db.prepare('SELECT 1 FROM league_members WHERE league_id = ? AND user_id = ?').get(leagueId, userId);

function requireLeagueMember(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in again.' });
  const db = getDb();
  const league = db.prepare('SELECT * FROM leagues WHERE id = ?').get(req.params.id);
  if (!league) return res.status(404).json({ error: 'League not found' });
  if (!isLeagueMember(db, league.id, req.user.id)) {
    return res.status(403).json({ error: 'Join this league with its invite code to see it.' });
  }
  req.league = league;
  next();
}

app.post('/api/leagues', requireUser, (req, res) => {
  const name = str(req.body.name).trim();
  if (name.length < 3 || name.length > 40) {
    return res.status(400).json({ error: 'League name must be 3–40 characters' });
  }
  const tournament_id = str(req.body.tournament_id) || null;
  // Cash buy-ins stay off unless explicitly enabled: paid prediction games are regulated.
  const buy_in = BUY_IN_ENABLED ? Math.max(0, Math.min(1000, Number(req.body.buy_in) || 0)) : 0;

  const db = getDb();
  if (tournament_id && !db.prepare('SELECT 1 FROM tournaments WHERE id = ?').get(tournament_id)) {
    return res.status(404).json({ error: 'Tournament not found' });
  }

  let invite_code;
  for (let attempt = 0; attempt < 10; attempt++) {
    invite_code = generateInviteCode();
    if (!db.prepare('SELECT 1 FROM leagues WHERE invite_code = ?').get(invite_code)) break;
    if (attempt === 9) return res.status(500).json({ error: 'Failed to generate unique invite code. Try again.' });
  }

  const id = nanoid(12);
  db.transaction(() => {
    db.prepare('INSERT INTO leagues (id, name, invite_code, buy_in, tournament_id, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, name, invite_code, buy_in, tournament_id, req.user.id);
    db.prepare('INSERT INTO league_members (id, league_id, user_id) VALUES (?, ?, ?)').run(nanoid(12), id, req.user.id);
  })();

  res.json({ id, name, invite_code, buy_in, tournament_id });
});

// Before signing up, an invite link shows which league it's for (the link preview already does).
app.get('/api/leagues/invite/:code', (req, res) => {
  const code = str(req.params.code).trim().toUpperCase();
  const league = /^[A-Z0-9]{4,12}$/.test(code)
    ? getDb().prepare(`SELECT l.name, (SELECT COUNT(*) FROM league_members m WHERE m.league_id = l.id) AS members
        FROM leagues l WHERE l.invite_code = ?`).get(code)
    : null;
  if (!league) return res.status(404).json({ error: 'No league has that code.' });
  // The circuits it plays in, so a new player can be set up in one tap: its tournament's,
  // else the ones its members follow, most followed first.
  const db = getDb();
  const full = db.prepare('SELECT id, tournament_id FROM leagues WHERE invite_code = ?').get(code);
  let circuits = [];
  if (full.tournament_id) {
    const t = db.prepare('SELECT circuit_id FROM tournaments WHERE id = ?').get(full.tournament_id);
    if (t && t.circuit_id) circuits = [t.circuit_id];
  } else {
    circuits = db.prepare(`
      SELECT cm.circuit_id, COUNT(*) AS n FROM circuit_members cm
      JOIN league_members lm ON lm.user_id = cm.user_id WHERE lm.league_id = ?
      GROUP BY cm.circuit_id ORDER BY n DESC, cm.circuit_id LIMIT 3
    `).all(full.id).map(r => r.circuit_id);
  }
  res.json({ name: league.name, members: league.members, circuits });
});

app.post('/api/leagues/join', requireUser, (req, res) => {
  const invite_code = str(req.body.invite_code).trim().toUpperCase();
  if (!invite_code) return res.status(400).json({ error: 'Invite code required' });

  const db = getDb();
  const league = db.prepare('SELECT * FROM leagues WHERE invite_code = ?').get(invite_code);
  if (!league) return res.status(404).json({ error: 'League not found. Check the invite code.' });
  if (isLeagueMember(db, league.id, req.user.id)) {
    return res.status(409).json({ error: "You're already in this league!", league: { id: league.id, name: league.name } });
  }

  db.prepare('INSERT INTO league_members (id, league_id, user_id) VALUES (?, ?, ?)').run(nanoid(12), league.id, req.user.id);
  res.json({ success: true, league: { id: league.id, name: league.name } });
});

app.post('/api/leagues/leave', requireUser, (req, res) => {
  const league_id = str(req.body.league_id);
  if (!league_id) return res.status(400).json({ error: 'league_id required' });

  const db = getDb();
  const league = db.prepare('SELECT * FROM leagues WHERE id = ?').get(league_id);
  if (!league) return res.status(404).json({ error: 'League not found' });
  if (league.created_by === req.user.id) {
    return res.status(400).json({ error: "You can't leave a league you created." });
  }
  db.prepare('DELETE FROM league_members WHERE league_id = ? AND user_id = ?').run(league_id, req.user.id);
  res.json({ success: true });
});

app.get('/api/leagues/user/:userId', requireSelf(), (req, res) => {
  const leagues = getDb().prepare(`
    SELECT l.*,
      (SELECT COUNT(*) FROM league_members WHERE league_id = l.id) as member_count,
      t.name as tournament_name
    FROM leagues l
    JOIN league_members lm ON l.id = lm.league_id
    LEFT JOIN tournaments t ON l.tournament_id = t.id
    WHERE lm.user_id = ?
    ORDER BY l.created_at DESC
  `).all(req.user.id);
  // Where you stand in each, for the Leagues list: your place and points, who leads, this week's move.
  const db = getDb();
  const { leagueWeek } = require('./play');
  const leaderOf = db.prepare(`
    SELECT u.display_name, COALESCE(SUM(p.points_earned), 0) AS total
    FROM league_members lm JOIN users u ON u.id = lm.user_id
    LEFT JOIN predictions p ON p.user_id = u.id AND p.is_scored = 1
      AND (@tid IS NULL OR p.match_id IN (SELECT m.id FROM matches m JOIN rounds r ON m.round_id = r.id
        JOIN events e ON r.event_id = e.id WHERE e.tournament_id = @tid))
    WHERE lm.league_id = @lid GROUP BY u.id ORDER BY total DESC, u.display_name LIMIT 1
  `);
  const standings = new Map(require('./play').leagueStandings(db, req.user.id).map(s => [s.id, s]));
  res.json(leagues.map(l => {
    const s = standings.get(l.id);
    const leader = leaderOf.get({ tid: l.tournament_id, lid: l.id });
    return {
      ...l,
      tv_token: undefined,
      my_rank: s ? s.rank : null,
      my_points: s ? s.points : 0,
      my_level_with: s ? s.level : 0,
      leader: leader && leader.total > 0 ? { display_name: leader.display_name, points: leader.total } : null,
      my_move: leagueWeek(db, l).moves[req.user.id] || 0,
    };
  }));
});

// League detail with leaderboard. Tied totals share a rank.
app.get('/api/leagues/:id', requireLeagueMember, (req, res) => {
  const db = getDb();
  const league = db.prepare(`
    SELECT l.*, t.name as tournament_name FROM leagues l
    LEFT JOIN tournaments t ON l.tournament_id = t.id WHERE l.id = ?
  `).get(req.league.id);

  const members = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.avatar,
      COALESCE(SUM(p.points_earned), 0) as total_points,
      COUNT(p.id) as predictions_made
    FROM league_members lm
    JOIN users u ON lm.user_id = u.id
    LEFT JOIN predictions p ON p.user_id = u.id AND p.is_scored = 1
      AND (? IS NULL OR p.match_id IN (
        SELECT m.id FROM matches m
        JOIN rounds r ON m.round_id = r.id
        JOIN events e ON r.event_id = e.id
        WHERE e.tournament_id = ?
      ))
    WHERE lm.league_id = ?
    GROUP BY u.id
    ORDER BY total_points DESC, u.display_name ASC
  `).all(league.tournament_id, league.tournament_id, league.id);

  let rank = 0, prev = null;
  members.forEach((m, i) => {
    if (m.total_points !== prev) { rank = i + 1; prev = m.total_points; }
    m.rank = rank;
  });

  league.members = members;
  league.is_owner = league.created_by === req.user.id;
  if (!league.is_owner) delete league.tv_token; // the TV link is the owner's to hand out
  res.json(league);
});

// The league's week in review (league page)
app.get('/api/leagues/:id/week', requireLeagueMember, (req, res) => {
  res.json(require('./play').leagueWeek(getDb(), req.league));
});

// ─── CLUBHOUSE TV ─────────────────────────────────────────────────────
// The owner switches on a secret link; anyone with it sees the league's board, no sign-in.
function requireLeagueOwner(req, res, next) {
  if (req.league.created_by !== req.user.id) return res.status(403).json({ error: 'Only the league owner can do that.' });
  next();
}

app.post('/api/leagues/:id/tv', requireLeagueMember, requireLeagueOwner, (req, res) => {
  const tv_token = nanoid(24);
  getDb().prepare('UPDATE leagues SET tv_token = ? WHERE id = ?').run(tv_token, req.league.id);
  res.json({ tv_token });
});

app.delete('/api/leagues/:id/tv', requireLeagueMember, requireLeagueOwner, (req, res) => {
  getDb().prepare('UPDATE leagues SET tv_token = NULL WHERE id = ?').run(req.league.id);
  res.json({ success: true });
});

app.get('/api/tv/:token', (req, res) => {
  const token = str(req.params.token);
  const db = getDb();
  const league = token.length >= 20 ? db.prepare('SELECT * FROM leagues WHERE tv_token = ?').get(token) : null;
  if (!league) return res.status(404).json({ error: 'This TV link has been switched off. Ask the league owner for a new one.' });
  res.setHeader('Cache-Control', 'no-store');
  res.json(require('./tv').board(db, league));
});

// ─── ADMIN ROUTES ─────────────────────────────────────────────────────

// The launch checklist (Admin Panel → Launch)
app.get('/api/admin/readiness', adminAuth, (_req, res) => {
  res.json(require('./readiness').readiness(getDb()));
});

app.get('/api/admin/users', adminAuth, (_req, res) => {
  const db = getDb();
  const users = db.prepare('SELECT id, username, display_name, avatar, created_at, is_admin FROM users ORDER BY created_at ASC').all();
  const envAdmins = (process.env.ADMIN_USERS || '').split(',').map(u => u.trim().toLowerCase()).filter(Boolean);
  res.json(users.map(u => {
    const effective = isAdminUser(u);
    return { ...u, is_admin: effective, is_env_admin: effective && !u.is_admin || envAdmins.includes(u.username) };
  }));
});

// ─── BUCS (university team tennis from BUCS Play) ─────────────────────
app.get('/api/admin/bucs', adminAuth, (_req, res) => {
  const bucs = require('./bucs');
  const db = getDb();
  const community = bucs.configuredCommunity(db);
  res.json({
    community, url: `https://bucs.playwaze.com/${community.slug}/${community.id}/community-details`,
    status: bucs.getStatus(db),
    tournaments: db.prepare("SELECT id, name, status FROM tournaments WHERE circuit_id = 'bucs-tennis' ORDER BY name").all(),
  });
});

// Import now; optionally switch season first (paste any BUCS tennis page address from it).
app.post('/api/admin/bucs/import', adminAuth, (req, res) => {
  const bucs = require('./bucs');
  const db = getDb();
  if (req.body && req.body.season_url) {
    const community = bucs.parseCommunityUrl(str(req.body.season_url));
    if (!community) return res.status(400).json({ error: 'Paste the address of a BUCS tennis page, like https://bucs.playwaze.com/bucs-tennis-26-27/93135rbx5l9uh/…' });
    bucs.setCommunity(db, community);
  }
  bucs.startImport(db);
  res.status(202).json({ started: true, community: bucs.configuredCommunity(db) });
});

// ─── Backups ──────────────────────────────────────────────────────────
app.get('/api/admin/backups', adminAuth, (_req, res) => {
  const backup = require('./backup');
  res.json({ backups: backup.listBackups(), offsite: backup.offsiteConfigured(), status: backup.getStatus(getDb()) });
});

app.post('/api/admin/backups', adminAuth, async (_req, res, next) => {
  try {
    const made = await require('./backup').runBackup(getDb(), 'manual');
    res.json({ name: made.name, bytes: made.bytes });
  } catch (e) { next(e); }
});

app.get('/api/admin/backups/:name', adminAuth, (req, res) => {
  const backup = require('./backup');
  let file;
  try { file = backup.resolveBackup(backup.backupDir(), req.params.name); }
  catch { return res.status(400).json({ error: 'Not a valid backup name' }); }
  if (!require('fs').existsSync(file)) return res.status(404).json({ error: 'Backup not found' });
  res.download(file, req.params.name);
});

// Forgotten PIN: a one-time 6-digit PIN for the admin to pass on. The player is
// signed out everywhere and must choose a new PIN when they next sign in.
app.post('/api/admin/users/:id/reset-pin', adminAuth, (req, res) => {
  const db = getDb();
  const user = db.prepare('SELECT id, username FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Player not found' });
  const temp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  db.prepare('UPDATE users SET pin_hash = ?, must_change_pin = 1 WHERE id = ?').run(hashPin(temp), user.id);
  endAllSessions(user.id);
  console.log(`🔑 PIN reset for ${user.username} by ${req.user ? req.user.username : 'admin key'}`);
  res.json({ username: user.username, temp_pin: temp });
});

app.post('/api/admin/users/:id/set-admin', adminAuth, (req, res) => {
  getDb().prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(req.body.admin ? 1 : 0, req.params.id);
  res.json({ success: true });
});

app.post('/api/admin/tournaments', adminAuth, (req, res) => {
  const { name, club, province, dates, surface, ti_url, circuit_id, start_date } = req.body;
  if (!name || !club || !dates) return res.status(400).json({ error: 'Name, club, and dates required' });
  if (ti_url) {
    try { require('./scraper').assertAllowedUrl(ti_url); }
    catch { return res.status(400).json({ error: 'Tournament link must be on tournamentsoftware.com' }); }
  }

  const db = getDb();
  const base = String(name).toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  let id = base || nanoid(8);
  for (let i = 2; db.prepare('SELECT 1 FROM tournaments WHERE id = ?').get(id); i++) id = `${base}-${i}`;

  db.prepare(`
    INSERT INTO tournaments (id, name, club, province, dates, start_date, surface, ti_url, circuit_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, name, club, province || 'Ulster', dates, start_date || null, surface || 'Hard', ti_url || null, circuit_id || null);

  res.json({ id, name });
});

app.post('/api/admin/events', adminAuth, (req, res) => {
  const { tournament_id, code, name, draw_size } = req.body;
  const format = req.body.format === 'one_set' ? 'one_set' : 'best_of_3';
  if (!tournament_id || !code) return res.status(400).json({ error: 'tournament_id and code required' });

  const db = getDb();
  if (!db.prepare('SELECT 1 FROM tournaments WHERE id = ?').get(tournament_id)) {
    return res.status(404).json({ error: 'Tournament not found' });
  }
  const id = `${tournament_id}-${code}`.toLowerCase().replace(/[^a-z0-9-]/g, '');
  // Upsert rather than INSERT OR REPLACE: REPLACE deletes the row, and cascades would orphan rounds.
  db.prepare(`
    INSERT INTO events (id, tournament_id, code, name, draw_size, format) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET code = excluded.code, name = excluded.name, draw_size = excluded.draw_size, format = excluded.format
  `).run(id, tournament_id, code, name || code, draw_size || 8, format);
  res.json({ id });
});

// Set an event's match format (scraping detects it only once results exist).
app.patch('/api/admin/events/:eventId', adminAuth, (req, res) => {
  const { format } = req.body;
  if (!['best_of_3', 'one_set'].includes(format)) return res.status(400).json({ error: "Format must be 'best_of_3' or 'one_set'" });
  const r = getDb().prepare('UPDATE events SET format = ? WHERE id = ?').run(format, req.params.eventId);
  if (!r.changes) return res.status(404).json({ error: 'Event not found' });
  res.json({ success: true });
});

app.post('/api/admin/rounds', adminAuth, (req, res) => {
  const { event_id, name, round_order, prediction_deadline } = req.body;
  if (!event_id || !name) return res.status(400).json({ error: 'event_id and name required' });

  const db = getDb();
  if (!db.prepare('SELECT 1 FROM events WHERE id = ?').get(event_id)) return res.status(404).json({ error: 'Event not found' });

  let deadline = null;
  if (prediction_deadline) {
    const d = parseLocalTime(prediction_deadline);
    if (!d) return res.status(400).json({ error: 'Deadline must be a date and time' });
    deadline = d.toISOString();
  }

  const id = nanoid(12);
  db.prepare('INSERT INTO rounds (id, event_id, name, round_order, prediction_deadline) VALUES (?, ?, ?, ?, ?)')
    .run(id, event_id, name, round_order || 1, deadline);
  res.json({ id });
});

app.patch('/api/admin/rounds/:roundId', adminAuth, (req, res) => {
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM rounds WHERE id = ?').get(req.params.roundId)) return res.status(404).json({ error: 'Round not found' });
  const value = req.body.prediction_deadline;
  const d = value ? parseLocalTime(value) : null;
  if (value && !d) return res.status(400).json({ error: 'Deadline must be a date and time' });
  db.prepare('UPDATE rounds SET prediction_deadline = ? WHERE id = ?').run(d ? d.toISOString() : null, req.params.roundId);
  res.json({ success: true });
});

app.post('/api/admin/matches', adminAuth, (req, res) => {
  const { round_id, matches } = req.body;
  if (!round_id || !Array.isArray(matches) || !matches.length) {
    return res.status(400).json({ error: 'round_id and matches array required' });
  }
  if (matches.some(m => !str(m.player1_name).trim() || !str(m.player2_name).trim())) {
    return res.status(400).json({ error: 'Every match needs two player names (use TBD or Bye if unknown)' });
  }

  const db = getDb();
  if (!db.prepare('SELECT 1 FROM rounds WHERE id = ?').get(round_id)) return res.status(404).json({ error: 'Round not found' });
  const start = db.prepare('SELECT COALESCE(MAX(match_order), 0) AS n FROM matches WHERE round_id = ?').get(round_id).n;
  const insert = db.prepare(`
    INSERT INTO matches (id, round_id, player1_name, player1_seed, player2_name, player2_seed, match_order, scheduled_time, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'upcoming')
  `);
  db.transaction(() => {
    matches.forEach((m, i) => insert.run(nanoid(12), round_id, m.player1_name.trim(), m.player1_seed || null,
      m.player2_name.trim(), m.player2_seed || null, start + i + 1, m.scheduled_time || null));
  })();
  res.json({ success: true, count: matches.length });
});

app.patch('/api/admin/matches/:matchId', adminAuth, (req, res) => {
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM matches WHERE id = ?').get(req.params.matchId)) return res.status(404).json({ error: 'Match not found' });
  db.prepare('UPDATE matches SET scheduled_time = ? WHERE id = ?').run(req.body.scheduled_time || null, req.params.matchId);
  res.json({ success: true });
});

// Enter (or correct) a result and score every pick for that match.
// result_type: 'normal' (default), 'walkover', 'retirement', 'bye'
app.post('/api/admin/results', adminAuth, (req, res) => {
  const { match_id, winner_name, score, result_type } = req.body;
  if (!match_id || !winner_name) return res.status(400).json({ error: 'match_id and winner_name required' });

  const db = getDb();
  const type = result_type || 'normal';
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(match_id);
  if (!match) return res.status(404).json({ error: 'Match not found' });
  if (winner_name !== match.player1_name && winner_name !== match.player2_name) {
    return res.status(400).json({ error: `Winner must be "${match.player1_name}" or "${match.player2_name}"` });
  }

  let displayScore = str(score).trim() || null;
  if (type === 'walkover') displayScore = 'W/O';
  if (type === 'retirement') displayScore = displayScore ? `${displayScore} ret.` : 'ret.';
  if (type === 'bye') displayScore = 'Bye';
  if (type === 'normal' && !displayScore) return res.status(400).json({ error: 'Score required (e.g. 6-3 6-4)' });

  const sets_played = req.body.sets_played ? Number(req.body.sets_played) : (type === 'normal' ? setsInScore(displayScore) : null);
  if (type === 'normal' && !sets_played) return res.status(400).json({ error: 'Score must look like 6-3 6-4 or 7-6(5) 3-6 10-8' });

  db.prepare("UPDATE matches SET winner_name = ?, score = ?, sets_played = ?, status = 'completed' WHERE id = ?")
    .run(winner_name, displayScore, sets_played, match_id);

  const results = scoreMatch(db, match_id);
  require('./tournament-status').refreshTournamentStatuses(db); // the last result finishes the tournament
  res.json({
    success: true,
    scored: results.length,
    results: results.map(r => ({ userId: r.userId, points: r.points, breakdown: r.breakdown })),
  });
});

// Undo a result entered by mistake: the match reopens and its picks are unscored.
app.delete('/api/admin/results/:matchId', adminAuth, (req, res) => {
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM matches WHERE id = ?').get(req.params.matchId)) return res.status(404).json({ error: 'Match not found' });
  db.transaction(() => {
    db.prepare("UPDATE matches SET winner_name = NULL, score = NULL, sets_played = NULL, status = 'upcoming' WHERE id = ?").run(req.params.matchId);
    db.prepare('UPDATE predictions SET points_earned = 0, is_scored = 0 WHERE match_id = ?').run(req.params.matchId);
    require('./scoring').bumpScores();
  })();
  require('./ratings').invalidate();
  res.json({ success: true });
});

// ─── HISTORY IMPORT ───────────────────────────────────────────────────
app.get('/api/admin/import-history', adminAuth, (_req, res) => {
  res.json(require('./history').jobStatus());
});

app.post('/api/admin/import-history', adminAuth, (req, res) => {
  const year = new Date().getFullYear();
  const seasons = Array.isArray(req.body.seasons) ? req.body.seasons.map(Number) : [year - 2, year - 1, year];
  if (!seasons.length || seasons.some(y => !Number.isInteger(y) || y < 2015 || y > year)) {
    return res.status(400).json({ error: `Seasons must be years from 2015 to ${year}` });
  }
  const circuitId = str(req.body.circuit_id) || 'ti-ulster';
  if (!getDb().prepare('SELECT 1 FROM circuits WHERE id = ?').get(circuitId)) return res.status(404).json({ error: 'Circuit not found' });
  if (!require('./history').startJob({ circuitId, seasons })) return res.status(409).json({ error: 'An import is already running' });
  res.status(202).json({ started: true, circuitId, seasons });
});

// ─── SCORING INFO ─────────────────────────────────────────────────────
app.get('/api/scoring', (_req, res) => res.json(SCORING));

// ─── REACTIONS ────────────────────────────────────────────────────────

const REACTIONS = ['😂', '🔥', '💀', '👏', '🤡', '😤', '💪', '🧠'];

// You can react to a pick only once it's revealed, and only if you share a league with its owner.
function canSeePrediction(db, viewerId, predictionId) {
  const p = db.prepare(`
    SELECT p.user_id, m.status, m.scheduled_time, r.prediction_deadline
    FROM predictions p JOIN matches m ON p.match_id = m.id JOIN rounds r ON m.round_id = r.id
    WHERE p.id = ?
  `).get(predictionId);
  if (!p) return false;
  if (p.user_id === viewerId) return true;
  if (!isLocked(p)) return false;
  return !!db.prepare(`
    SELECT 1 FROM league_members a JOIN league_members b ON a.league_id = b.league_id
    WHERE a.user_id = ? AND b.user_id = ? LIMIT 1
  `).get(viewerId, p.user_id);
}

app.post('/api/reactions', requireUser, (req, res) => {
  const prediction_id = str(req.body.prediction_id), emoji = str(req.body.emoji);
  if (!prediction_id || !emoji) return res.status(400).json({ error: 'prediction_id and emoji required' });
  if (!REACTIONS.includes(emoji)) return res.status(400).json({ error: 'Invalid emoji' });

  const db = getDb();
  if (!canSeePrediction(db, req.user.id, prediction_id)) return res.status(403).json({ error: "You can't react to that pick yet" });
  db.prepare(`
    INSERT INTO reactions (id, prediction_id, user_id, emoji) VALUES (?, ?, ?, ?)
    ON CONFLICT(prediction_id, user_id) DO UPDATE SET emoji = excluded.emoji
  `).run(nanoid(12), prediction_id, req.user.id, emoji);
  res.json({ success: true });
});

app.delete('/api/reactions', requireUser, (req, res) => {
  const prediction_id = str(req.body.prediction_id);
  if (!prediction_id) return res.status(400).json({ error: 'prediction_id required' });
  getDb().prepare('DELETE FROM reactions WHERE prediction_id = ? AND user_id = ?').run(prediction_id, req.user.id);
  res.json({ success: true });
});

app.get('/api/reactions/:predictionIds', requireUser, (req, res) => {
  const db = getDb();
  const ids = req.params.predictionIds.split(',').filter(Boolean).slice(0, 100)
    .filter(id => canSeePrediction(db, req.user.id, id));
  if (ids.length === 0) return res.json({});

  const placeholders = ids.map(() => '?').join(',');
  const reactions = db.prepare(`
    SELECT r.prediction_id, r.user_id, r.emoji, u.display_name, u.avatar as user_avatar
    FROM reactions r JOIN users u ON r.user_id = u.id
    WHERE r.prediction_id IN (${placeholders})
  `).all(...ids);

  const grouped = {};
  for (const r of reactions) (grouped[r.prediction_id] ||= []).push(r);
  res.json(grouped);
});

// ─── HEAD-TO-HEAD ─────────────────────────────────────────────────────
// You can compare yourself with anyone you share a league with, on completed matches only.
app.get('/api/h2h/:userId1/:userId2', requireUser, (req, res) => {
  const db = getDb();
  const { userId1, userId2 } = req.params;
  if (userId1 !== req.user.id) return res.status(403).json({ error: 'You can only compare yourself with others' });
  const shareLeague = db.prepare(`
    SELECT 1 FROM league_members a JOIN league_members b ON a.league_id = b.league_id
    WHERE a.user_id = ? AND b.user_id = ? LIMIT 1
  `).get(userId1, userId2);
  if (!shareLeague) return res.status(403).json({ error: 'You can only compare with people in your leagues' });

  const tournamentId = req.query.tournament || null;
  let query = `
    SELECT p1.match_id,
      p1.predicted_winner as user1_pick, p1.points_earned as user1_points,
      p2.predicted_winner as user2_pick, p2.points_earned as user2_points,
      m.player1_name, m.player2_name, m.winner_name, m.score, m.status as match_status,
      r.name as round_name, e.code as event_code, t.name as tournament_name
    FROM predictions p1
    JOIN predictions p2 ON p1.match_id = p2.match_id
    JOIN matches m ON p1.match_id = m.id
    JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id
    JOIN tournaments t ON e.tournament_id = t.id
    WHERE p1.user_id = ? AND p2.user_id = ? AND m.status = 'completed'
  `;
  const params = [userId1, userId2];
  if (tournamentId) { query += ' AND e.tournament_id = ?'; params.push(tournamentId); }
  query += ' ORDER BY m.created_at DESC';

  const scored = db.prepare(query).all(...params);
  const user1Total = scored.reduce((a, m) => a + (m.user1_points || 0), 0);
  const user2Total = scored.reduce((a, m) => a + (m.user2_points || 0), 0);
  const u1 = db.prepare('SELECT display_name, avatar FROM users WHERE id = ?').get(userId1);
  const u2 = db.prepare('SELECT display_name, avatar FROM users WHERE id = ?').get(userId2);

  res.json({
    user1: { id: userId1, ...u1, totalPoints: user1Total, matchesWon: scored.filter(m => m.user1_points > m.user2_points).length },
    user2: { id: userId2, ...u2, totalPoints: user2Total, matchesWon: scored.filter(m => m.user2_points > m.user1_points).length },
    draws: scored.filter(m => m.user1_points === m.user2_points).length,
    totalMatches: scored.length,
    matches: scored.slice(0, 20),
  });
});

// ─── NUDGES ───────────────────────────────────────────────────────────
// Who still has picks to make before the next lock, and a push to hurry them along.
app.get('/api/leagues/:id/waiting', requireLeagueMember, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(require('./nudge').waiting(getDb(), req.league, req.user.id));
});

app.post('/api/leagues/:id/nudge', requireLeagueMember, async (req, res) => {
  const out = await require('./nudge').nudge(getDb(), req.league, req.user, str(req.body.user_id));
  res.status(out.status).json(out.body);
});

// ─── LEAGUE ACTIVITY FEED ─────────────────────────────────────────────
// Joins, picks (who they backed stays hidden until it locks) and settled results.
app.get('/api/leagues/:id/activity', requireLeagueMember, (req, res) => {
  const { leagueFeed } = require('./feed');
  res.json(leagueFeed(getDb(), req.league, req.user.id));
});

// ─── TOURNAMENT DISCOVERY ─────────────────────────────────────────────

app.get('/api/admin/discovered', adminAuth, (_req, res) => {
  const db = getDb();
  const { inferCircuitFromLocation } = require('./scraper');
  const items = db.prepare(
    "SELECT * FROM discovered_tournaments WHERE status = 'pending' ORDER BY start_date ASC NULLS LAST, discovered_at DESC"
  ).all();
  res.json(items.map(item => {
    if (item.suggested_circuit_id) return item;
    const inferred = inferCircuitFromLocation(item.location);
    if (!inferred) return item;
    db.prepare('UPDATE discovered_tournaments SET suggested_circuit_id = ? WHERE id = ?').run(inferred, item.id);
    return { ...item, suggested_circuit_id: inferred };
  }));
});

app.post('/api/admin/discover', adminAuth, async (_req, res) => {
  // Discovery only ever queries tournamentsoftware.com; a caller-supplied URL is
  // reduced to its year/month, so it can't point the server anywhere else.
  try {
    const { discoverNewTournaments } = require('./scraper');
    const { url } = _req.body;
    const result = await discoverNewTournaments(typeof url === 'string' ? url : undefined);
    res.json({ success: true, ...result });
  } catch (err) {
    console.error('discover failed:', err.message);
    res.status(500).json({ error: 'Discovery failed. Check the server logs.' });
  }
});

app.post('/api/admin/discovered/:id/approve', adminAuth, async (req, res) => {
  const db = getDb();
  const { circuit_id, surface, province } = req.body;
  const disc = db.prepare('SELECT * FROM discovered_tournaments WHERE id = ?').get(req.params.id);
  if (!disc) return res.status(404).json({ error: 'Not found' });

  const tournId = nanoid(12);
  db.prepare(`
    INSERT INTO tournaments (id, name, club, province, dates, start_date, surface, status, ti_url, circuit_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'upcoming', ?, ?)
  `).run(tournId, disc.name, 'TBC', province || 'Ulster', 'TBC', disc.start_date || null, surface || 'Hard', disc.ti_url, circuit_id || disc.suggested_circuit_id || null);
  db.prepare("UPDATE discovered_tournaments SET status = 'approved' WHERE id = ?").run(disc.id);

  const guidMatch = disc.ti_url && disc.ti_url.match(/([A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12})/i);
  if (guidMatch) {
    const { scrapeTournamentDraws } = require('./scraper');
    scrapeTournamentDraws(guidMatch[1], tournId).catch(err =>
      console.error(`Auto-scrape after approve failed for ${disc.name}: ${err.message}`));
  }
  res.json({ success: true, tournament_id: tournId });
});

app.post('/api/admin/discovered/:id/dismiss', adminAuth, (req, res) => {
  getDb().prepare("UPDATE discovered_tournaments SET status = 'dismissed' WHERE id = ?").run(req.params.id);
  res.json({ success: true });
});

// ─── SCRAPER INTEGRATION ──────────────────────────────────────────────
const { addScraperRoutes, startScheduledScraper } = require('./scraper');
addScraperRoutes(app, adminAuth);
if (!IS_TEST && process.env.DISABLE_SCRAPER !== 'true') startScheduledScraper();
if (!IS_TEST) notifications.startReminderLoop();
if (!IS_TEST) require('./backup').startBackupSchedule(getDb());
if (!IS_TEST && process.env.DISABLE_SCRAPER !== 'true') require('./bucs').startBucsSchedule(getDb());
// Finished tournaments move to "Past tournaments" by themselves (hourly)
if (!IS_TEST) require('./tournament-status').startStatusSchedule(getDb());
// First deploy: quietly import the last three seasons so ratings have history
if (!IS_TEST && process.env.DISABLE_SCRAPER !== 'true') require('./history').scheduleFirstRunImport();

try {
  const { addAutoScraperRoutes } = require('./scraper-auto');
  addAutoScraperRoutes(app, adminAuth);
  if (!IS_TEST) console.log('  ✅ Puppeteer auto-scraper loaded');
} catch (e) {
  if (!IS_TEST) console.log('  ℹ️  Puppeteer not installed — auto-scraper disabled');
}

// ─── HEALTH ───────────────────────────────────────────────────────────
app.get('/api/health', (_req, res) => {
  try {
    getDb().prepare('SELECT 1').get();
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

// ─── STATUS PAGE ──────────────────────────────────────────────────────
// Public: counts only. Full tables need an admin session, the x-admin-key header or ?key=.
app.get('/status', (req, res) => {
  const db = getDb();
  const key = configuredAdminKey();
  const queryKeyOk = !!key && typeof req.query.key === 'string'
    && crypto.timingSafeEqual(crypto.createHash('sha256').update(req.query.key).digest(), crypto.createHash('sha256').update(key).digest());
  const full = queryKeyOk || hasAdminKey(req) || isAdminUser(req.user);

  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const count = (sql) => db.prepare(sql).get().c;
  const counts = [
    [count('SELECT COUNT(*) c FROM circuits'), 'Circuits'],
    [count("SELECT COUNT(*) c FROM users WHERE username != 'demo'"), 'Users'],
    [count('SELECT COUNT(*) c FROM tournaments'), 'Tournaments'],
    [count('SELECT COUNT(*) c FROM matches'), 'Matches'],
    [count("SELECT COUNT(*) c FROM matches WHERE status = 'completed'"), 'Completed'],
    [count('SELECT COUNT(*) c FROM predictions'), 'Predictions'],
    [count('SELECT COUNT(*) c FROM leagues'), 'Leagues'],
  ];

  const table = (headers, rows) => `
    <table>
      <thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.length ? rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${headers.length}" class="empty">none</td></tr>`}</tbody>
    </table>`;
  const section = (title, content) => `<section><h2>${esc(title)}</h2>${content}</section>`;

  let detail = '';
  if (full) {
    const users = db.prepare("SELECT id, username, display_name, is_admin, created_at FROM users WHERE username != 'demo'").all();
    const tournaments = db.prepare('SELECT id, name, status, circuit_id FROM tournaments ORDER BY status, name').all();
    const matches = db.prepare(`
      SELECT m.player1_name, m.player2_name, m.status, m.winner_name, m.score, r.name as round_name, e.tournament_id
      FROM matches m JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id
      ORDER BY e.tournament_id, r.round_order, m.match_order
    `).all();
    const predictions = db.prepare(`
      SELECT u.username, m.player1_name, m.player2_name, p.predicted_winner, p.points_earned, p.is_scored
      FROM predictions p JOIN users u ON p.user_id = u.id JOIN matches m ON p.match_id = m.id
      ORDER BY p.created_at DESC LIMIT 100
    `).all();
    const leagues = db.prepare('SELECT id, name, invite_code FROM leagues').all();
    detail = [
      section(`Users (${users.length})`, table(['ID', 'Username', 'Display Name', 'Admin', 'Joined'], users.map(u => [u.id, u.username, u.display_name, u.is_admin ? '✓' : '', u.created_at]))),
      section(`Tournaments (${tournaments.length})`, table(['ID', 'Name', 'Status', 'Circuit'], tournaments.map(t => [t.id, t.name, t.status, t.circuit_id || '']))),
      section(`Matches (${matches.length})`, table(['Tournament', 'Round', 'Player 1', 'Player 2', 'Status', 'Winner', 'Score'], matches.map(m => [m.tournament_id, m.round_name, m.player1_name, m.player2_name, m.status, m.winner_name || '', m.score || '']))),
      section(`Leagues (${leagues.length})`, table(['ID', 'Name', 'Invite Code'], leagues.map(l => [l.id, l.name, l.invite_code]))),
      section('Recent Predictions (last 100)', table(['User', 'Match', 'Predicted', 'Points', 'Scored'], predictions.map(p => [p.username, `${p.player1_name} v ${p.player2_name}`, p.predicted_winner, p.points_earned ?? '', p.is_scored ? 'yes' : 'no']))),
    ].join('\n');
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>CourtCall Status</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0d1117; color: #c9d1d9; padding: 24px; }
  h1 { color: #00e87b; font-size: 22px; margin-bottom: 4px; }
  .meta { color: #6e7681; font-size: 13px; margin-bottom: 28px; }
  section { margin-bottom: 32px; }
  h2 { color: #58a6ff; font-size: 15px; font-weight: 600; margin-bottom: 10px; padding-bottom: 6px; border-bottom: 1px solid #21262d; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { background: #161b22; color: #8b949e; text-align: left; padding: 6px 10px; font-weight: 500; }
  td { padding: 5px 10px; border-bottom: 1px solid #21262d; color: #c9d1d9; white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
  tr:hover td { background: #161b22; }
  td.empty { color: #6e7681; font-style: italic; text-align: center; }
  .badge { display: inline-block; padding: 1px 7px; border-radius: 4px; font-size: 11px; font-weight: 600; }
  .badge-active { background: rgba(0,232,123,0.15); color: #00e87b; }
  .badge-upcoming { background: rgba(88,166,255,0.15); color: #58a6ff; }
  .badge-completed { background: rgba(110,118,129,0.15); color: #8b949e; }
  .counts { display: flex; gap: 20px; flex-wrap: wrap; margin-bottom: 28px; }
  .count-card { background: #161b22; border: 1px solid #21262d; border-radius: 8px; padding: 12px 18px; }
  .count-card .n { font-size: 26px; font-weight: 700; color: #00e87b; line-height: 1; }
  .count-card .l { font-size: 12px; color: #6e7681; margin-top: 2px; }
</style>
</head>
<body>
<h1>CourtCall Status</h1>
<div class="meta">Generated ${esc(new Date().toUTCString())}${full ? '' : ' · counts only'}</div>
<div class="counts">
  ${counts.map(([n, l]) => `<div class="count-card"><div class="n">${esc(n)}</div><div class="l">${esc(l)}</div></div>`).join('')}
</div>
${detail}
</body>
</html>`);
});

// ─── API 404 handler (must come before SPA fallback) ──────────────────
app.all('/api/*', (_req, res) => res.status(404).json({ error: 'API endpoint not found' }));

// ─── SPA FALLBACK ─────────────────────────────────────────────────────
// Link previews: WhatsApp, iMessage and the rest read these tags without
// running any JavaScript, so the server writes them into the page. An invite
// link previews as "Join <league> on CourtCall", a draw link as the tournament.
const htmlEscape = (v) => String(v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
let indexCache = { file: null, mtime: 0, html: '' };
function readIndexHtml() {
  const file = path.join(process.env.CLIENT_DIST || path.join(__dirname, '..', 'client', 'dist'), 'index.html');
  const mtime = fs.statSync(file).mtimeMs; // throws if the client isn't built
  if (indexCache.file !== file || indexCache.mtime !== mtime) indexCache = { file, mtime, html: fs.readFileSync(file, 'utf8') };
  return indexCache.html;
}

function previewFor(req) {
  const fallback = {
    title: 'CourtCall: tennis predictions',
    description: 'Call the results of Irish and UK club tennis tournaments. Underdogs pay more. Beat your mates.',
  };
  try {
    const db = getDb();
    if (req.path === '/leagues/join' && typeof req.query.code === 'string') {
      const league = db.prepare(`SELECT l.name, (SELECT COUNT(*) FROM league_members m WHERE m.league_id = l.id) AS players
        FROM leagues l WHERE l.invite_code = ?`).get(req.query.code.toUpperCase().slice(0, 12));
      if (league) return {
        title: `Join ${league.name} on CourtCall`,
        description: `${league.players} ${league.players === 1 ? 'player is' : 'players are'} calling the tennis. Make your picks, back the underdogs and top the table.`,
      };
    }
    const t = req.path.match(/^\/tournament\/([^/]+)$/);
    if (t) {
      const row = db.prepare('SELECT name, club, dates FROM tournaments WHERE id = ?').get(t[1]);
      if (row) return {
        title: `${row.name} on CourtCall`,
        description: `${[row.club, row.dates].filter(Boolean).join(' · ')}. Pick the winners: underdogs pay more.`,
      };
    }
  } catch { /* fall back to the default preview */ }
  return fallback;
}

app.get('*', (req, res) => {
  let html;
  try { html = readIndexHtml(); } catch { return res.status(404).send('Client not built. Run npm run build.'); }
  const origin = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const p = previewFor(req);
  const tags = [
    ['property', 'og:site_name', 'CourtCall'],
    ['property', 'og:type', 'website'],
    ['property', 'og:title', p.title],
    ['property', 'og:description', p.description],
    ['property', 'og:url', origin + req.originalUrl],
    ['property', 'og:image', `${origin}/og-image.png`],
    ['property', 'og:image:width', '1200'],
    ['property', 'og:image:height', '630'],
    ['name', 'twitter:card', 'summary_large_image'],
  ].map(([attr, key, value]) => `<meta ${attr}="${key}" content="${htmlEscape(value)}" />`).join('\n  ');
  res.setHeader('Cache-Control', 'no-cache');
  if (req.path.startsWith('/tv/')) res.setHeader('X-Robots-Tag', 'noindex'); // secret TV links stay out of search
  res.type('html').send(html.replace('</head>', `  ${tags}\n</head>`));
});

// ─── GLOBAL ERROR HANDLER ─────────────────────────────────────────────
app.use((err, _req, res, _next) => {
  console.error('Unhandled error:', err.stack || err.message);
  res.status(500).json({ error: 'Something went wrong on our side' });
});

if (require.main === module) {
  process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));
  app.listen(PORT, () => {
    console.log(`\n🎾 CourtCall server running on http://localhost:${PORT}`);
  });
}

module.exports = { app };
