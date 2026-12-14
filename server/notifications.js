// Web push notifications: "your pick won" after results, and a reminder before
// a round locks for players with picks still to make.
const webpush = require('web-push');
const { getDb } = require('./db');
const { lockTime, isPredictable } = require('./locking');

// Only real browser push services. Stops anyone registering an arbitrary URL for
// the server to POST to.
const PUSH_HOSTS = [
  'fcm.googleapis.com', 'android.googleapis.com', // Chrome, Edge on Android
  'updates.push.services.mozilla.com',             // Firefox
  'web.push.apple.com',                            // Safari, iOS home-screen apps
  'notify.windows.com',                            // Edge on Windows (*.notify.windows.com)
];
const REMIND_BEFORE_MS = 2 * 60 * 60 * 1000;

function ensureTables(db = getDb()) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
    CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_log (key TEXT PRIMARY KEY, sent_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  `);
}

// VAPID keys identify this server to push services. Use env vars if set,
// otherwise generate once and keep them in the database.
let vapid = null;
function vapidKeys(db = getDb()) {
  if (vapid) return vapid;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    ensureTables(db);
    const row = db.prepare("SELECT value FROM app_settings WHERE key = 'vapid'").get();
    if (row) vapid = JSON.parse(row.value);
    else {
      vapid = webpush.generateVAPIDKeys();
      db.prepare("INSERT INTO app_settings (key, value) VALUES ('vapid', ?)").run(JSON.stringify(vapid));
    }
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@courtcall.app', vapid.publicKey, vapid.privateKey);
  return vapid;
}

function isAllowedEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.some(h => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch { return false; }
}

let sender = (subscription, payload) => { vapidKeys(); return webpush.sendNotification(subscription, payload, { TTL: 6 * 3600 }); };
function setSender(fn) { sender = fn; }

const pending = new Set();
const track = (p) => { pending.add(p); p.finally(() => pending.delete(p)); return p; };
async function flush() { await Promise.allSettled([...pending]); }

async function sendToUser(db, userId, message) {
  const subs = db.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').all(userId);
  const payload = JSON.stringify({ title: message.title, body: message.body, url: message.url || '/', tag: message.tag });
  await Promise.all(subs.map(async (s) => {
    try {
      await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
    } catch (err) {
      // 404/410: the browser dropped this subscription
      if (err.statusCode === 404 || err.statusCode === 410) {
        db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(s.endpoint);
      } else {
        console.error('push failed:', err.statusCode || '', err.message);
      }
    }
  }));
}

// Send at most once per key (e.g. one reminder per round per player).
function once(db, key) {
  return db.prepare('INSERT OR IGNORE INTO notification_log (key) VALUES (?)').run(key).changes === 1;
}

function notifyMatchResult(db, matchId) {
  ensureTables(db);
  const m = db.prepare(`
    SELECT m.*, t.id AS tournament_id FROM matches m
    JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id JOIN tournaments t ON e.tournament_id = t.id
    WHERE m.id = ?
  `).get(matchId);
  if (!m || m.status !== 'completed' || !m.winner_name || /^bye$/i.test(m.score || '')) return;
  const preds = db.prepare(`
    SELECT p.user_id, p.predicted_winner, p.points_earned FROM predictions p
    WHERE p.match_id = ? AND p.is_scored = 1 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.user_id)
  `).all(matchId);
  const winner = m.winner_name.replace(/\s*\[\d+\]/g, '');
  for (const p of preds) {
    if (!once(db, `result:${matchId}:${p.user_id}:${m.winner_name}:${m.score}`)) continue;
    const right = p.predicted_winner === m.winner_name;
    track(sendToUser(db, p.user_id, {
      title: `${right ? '✅' : '❌'} ${winner} won${m.score && !/w\/o/i.test(m.score) ? ` ${m.score}` : ''}`,
      body: right ? `You called it · +${p.points_earned} pts` : `Your pick: ${p.predicted_winner.replace(/\s*\[\d+\]/g, '')} · 0 pts`,
      url: `/tournament/${m.tournament_id}`,
      tag: `result-${matchId}`,
    }));
  }
}

// Remind circuit members who still have picks to make in a round that locks soon.
async function sendDeadlineReminders(db = getDb(), now = new Date()) {
  ensureTables(db);
  const open = db.prepare(`
    SELECT m.id, m.player1_name, m.player2_name, m.scheduled_time, m.status, r.id AS round_id, r.name AS round_name,
           r.prediction_deadline, e.name AS event_name, t.id AS tournament_id, t.name AS tournament_name, t.circuit_id
    FROM matches m JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id JOIN tournaments t ON e.tournament_id = t.id
    WHERE m.status = 'upcoming' AND t.circuit_id IS NOT NULL
  `).all().filter(isPredictable);

  const rounds = new Map();
  for (const m of open) {
    const lock = lockTime(m);
    if (!lock || lock <= now || lock - now > REMIND_BEFORE_MS) continue;
    const r = rounds.get(m.round_id) || { ...m, lock, matchIds: [] };
    if (lock < r.lock) r.lock = lock;
    r.matchIds.push(m.id);
    rounds.set(m.round_id, r);
  }

  for (const r of rounds.values()) {
    const users = db.prepare(`
      SELECT DISTINCT cm.user_id FROM circuit_members cm
      WHERE cm.circuit_id = ? AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = cm.user_id)
    `).all(r.circuit_id);
    const placeholders = r.matchIds.map(() => '?').join(',');
    for (const { user_id } of users) {
      const picked = db.prepare(`SELECT COUNT(*) c FROM predictions WHERE user_id = ? AND match_id IN (${placeholders})`).get(user_id, ...r.matchIds).c;
      const left = r.matchIds.length - picked;
      if (left <= 0 || !once(db, `remind:${r.round_id}:${user_id}`)) continue;
      const mins = Math.max(1, Math.round((r.lock - now) / 60000));
      const when = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins} min`;
      track(sendToUser(db, user_id, {
        title: `⏰ ${r.tournament_name}: picks lock in ${when}`,
        body: `${r.event_name}, ${r.round_name}: ${left} ${left === 1 ? 'pick' : 'picks'} left`,
        url: `/tournament/${r.tournament_id}`,
        tag: `remind-${r.round_id}`,
      }));
    }
  }
  await flush();
}

const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || 'th'}`;

/**
 * Monday morning (UK time), once per league per player: the league's week in one notification.
 * Only for leagues that had results that week.
 */
async function sendWeeklyRecaps(db = getDb(), now = new Date()) {
  ensureTables(db);
  const uk = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(now);
  const weekday = uk.find(p => p.type === 'weekday').value;
  const hour = Number(uk.find(p => p.type === 'hour').value);
  if (weekday !== 'Mon' || hour < 9 || hour >= 12) return;
  const weekKey = now.toLocaleDateString('en-CA', { timeZone: 'Europe/London' }); // the Monday's date

  const { leagueWeek } = require('./play');
  const leagues = db.prepare(`
    SELECT DISTINCT l.* FROM leagues l JOIN league_members lm ON lm.league_id = l.id
    WHERE EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = lm.user_id)
  `).all();
  for (const league of leagues) {
    const week = leagueWeek(db, league, now);
    if (!week.results || !week.player) continue;
    const members = db.prepare(`
      SELECT lm.user_id FROM league_members lm
      WHERE lm.league_id = ? AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = lm.user_id)
    `).all(league.id);
    for (const { user_id } of members) {
      if (!once(db, `week:${league.id}:${user_id}:${weekKey}`)) continue;
      const rank = week.ranks[user_id];
      const move = week.moves[user_id];
      const where = rank ? `You're ${ordinal(rank)}${move > 0 ? ` (up ${move})` : move < 0 ? ` (down ${-move})` : ''}.` : '';
      const top = week.player.display_name;
      track(sendToUser(db, user_id, {
        title: `🏆 Your week in ${league.name}`,
        body: `${top} top scored with +${week.player.points}${week.player.level_with ? ' (shared)' : ''}. ${where}`.trim(),
        url: `/leagues/${league.id}`,
        tag: `week-${league.id}`,
      }));
    }
  }
  await flush();
}

function startReminderLoop() {
  const run = () => Promise.all([sendDeadlineReminders(), sendWeeklyRecaps()])
    .catch(err => console.error('reminders failed:', err.message));
  setTimeout(run, 60 * 1000);
  setInterval(run, 10 * 60 * 1000);
}

module.exports = {
  ensureTables, vapidKeys, isAllowedEndpoint, setSender, sendToUser, notifyMatchResult, once,
  sendDeadlineReminders, sendWeeklyRecaps, startReminderLoop, flush,
};
