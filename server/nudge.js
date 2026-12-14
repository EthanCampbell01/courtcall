// Nudges: who in a league still has picks to make before the next lock, and a push to hurry them up.
const { isLocked, isPredictable, lockTime } = require('./locking');
const notifications = require('./notifications');

const WINDOW_MS = 72 * 3600e3;          // only matches locking in the next three days count
const NUDGE_EVERY_MS = 12 * 3600e3;     // each player can be nudged once per half day per league

// Open matches each member can see (their circuits, tournaments outside any circuit, or the
// league's own tournament) that lock soon.
function openSoon(db, league, now) {
  const rows = db.prepare(`
    SELECT m.id, m.player1_name, m.player2_name, m.status, m.scheduled_time, r.prediction_deadline,
      t.id AS tournament_id, t.name AS tournament_name, t.circuit_id
    FROM matches m JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id JOIN tournaments t ON e.tournament_id = t.id
    WHERE m.status = 'upcoming' ${league.tournament_id ? 'AND t.id = @tid' : `AND (t.circuit_id IS NULL OR t.circuit_id IN (
      SELECT cm.circuit_id FROM circuit_members cm JOIN league_members lm ON lm.user_id = cm.user_id WHERE lm.league_id = @lid))`}
  `).all({ lid: league.id, tid: league.tournament_id });
  return rows.filter(m => {
    if (!isPredictable(m) || isLocked(m, now)) return false;
    const lock = lockTime(m);
    return lock && lock - now <= WINDOW_MS;
  });
}

const bucket = (now) => Math.floor(now.getTime() / NUDGE_EVERY_MS);
const nudgeKey = (league, userId, now) => `nudge:${league.id}:${userId}:${bucket(now)}`;

/** Members with picks still to make before the next lock, most missing first. */
function waiting(db, league, viewerId, now = new Date()) {
  notifications.ensureTables(db);
  const matches = openSoon(db, league, now);
  if (!matches.length) return { lock: null, tournament_name: null, members: [] };
  const members = db.prepare(`
    SELECT u.id, u.display_name, u.username, u.avatar FROM league_members lm JOIN users u ON u.id = lm.user_id WHERE lm.league_id = ?
  `).all(league.id);
  const follows = db.prepare('SELECT 1 FROM circuit_members WHERE user_id = ? AND circuit_id = ?');
  const picked = db.prepare(`SELECT match_id FROM predictions WHERE user_id = ? AND match_id IN (${matches.map(() => '?').join(',')})`);
  const nudged = db.prepare('SELECT 1 FROM notification_log WHERE key = ?');

  const out = [];
  for (const u of members) {
    // Same rule as Picks to make: tournaments outside any circuit are for everyone.
    const theirs = league.tournament_id ? matches : matches.filter(m => !m.circuit_id || follows.get(u.id, m.circuit_id));
    if (!theirs.length) continue;
    const done = new Set(picked.all(u.id, ...matches.map(m => m.id)).map(r => r.match_id));
    const missing = theirs.filter(m => !done.has(m.id));
    if (!missing.length) continue;
    const lock = new Date(Math.min(...missing.map(m => lockTime(m).getTime())));
    out.push({
      user_id: u.id, display_name: u.display_name, username: u.username, avatar: u.avatar,
      missing: missing.length, lock: lock.toISOString(), is_me: u.id === viewerId,
      can_nudge: u.id !== viewerId && !nudged.get(nudgeKey(league, u.id, now)),
    });
  }
  out.sort((a, b) => b.missing - a.missing || a.display_name.localeCompare(b.display_name));
  const soonest = matches.reduce((a, m) => (lockTime(m) < lockTime(a) ? m : a));
  return { lock: lockTime(soonest).toISOString(), tournament_name: soonest.tournament_name, tournament_id: soonest.tournament_id, members: out };
}

const lockLabel = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/**
 * Nudge one member. Returns { status, body } for the route: 400 if they've nothing to pick or it's you,
 * 429 if they were nudged in the last half day, else whether a push actually went out.
 */
async function nudge(db, league, from, targetId, now = new Date()) {
  if (!targetId || targetId === from.id) return { status: 400, body: { error: "You can't nudge yourself." } };
  const target = waiting(db, league, from.id, now).members.find(m => m.user_id === targetId);
  if (!target) return { status: 400, body: { error: 'They have nothing to pick right now.' } };
  if (!target.can_nudge) return { status: 429, body: { error: `${target.display_name} was nudged recently. Give them a little while.` } };
  const hasPush = !!db.prepare('SELECT 1 FROM push_subscriptions WHERE user_id = ? LIMIT 1').get(targetId);
  if (!hasPush) return { status: 200, body: { sent: false } };
  if (!notifications.once(db, nudgeKey(league, targetId, now))) return { status: 429, body: { error: 'Nudged already.' } };
  await notifications.sendToUser(db, targetId, {
    title: `👋 ${from.display_name} nudged you`,
    body: `${target.missing} ${target.missing === 1 ? 'pick' : 'picks'} to make before ${lockLabel(target.lock)} · ${league.name}`,
    url: '/',
    tag: `nudge-${league.id}`,
  });
  return { status: 200, body: { sent: true } };
}

module.exports = { waiting, nudge };
