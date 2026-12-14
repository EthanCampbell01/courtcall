// What brings a player back: picks still to make, and what happened since they last looked.
const { isPredictable, isLocked, lockTime } = require('./locking');
const { DRAW } = require('./ratings');

/**
 * Open matches this player hasn't picked yet, grouped by tournament, the
 * tournament with the soonest lock first. Within a tournament, in draw order
 * (event, round, match), which is the order the pick screen walks them.
 */
function toPick(db, userId, now = new Date()) {
  const rows = db.prepare(`
    SELECT m.*, r.prediction_deadline, t.id AS tid, t.name AS tname
    FROM matches m
    JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id
    JOIN tournaments t ON e.tournament_id = t.id
    WHERE m.status = 'upcoming' AND COALESCE(t.hidden, 0) = 0 AND t.status != 'completed'
      AND NOT EXISTS (SELECT 1 FROM predictions p WHERE p.match_id = m.id AND p.user_id = ?)
      -- Only circuits you follow (as on the Draws screen); tournaments outside any circuit count for everyone.
      AND (t.circuit_id IS NULL OR t.circuit_id IN (SELECT circuit_id FROM circuit_members WHERE user_id = ?))
    ORDER BY t.id, e.code, e.name, r.round_order, m.match_order, m.created_at
  `).all(userId, userId);

  const byTournament = new Map();
  for (const m of rows) {
    if (!isPredictable(m) || isLocked(m, now)) continue;
    if (!byTournament.has(m.tid)) byTournament.set(m.tid, { id: m.tid, name: m.tname, open: 0, match_ids: [], next_lock: null });
    const t = byTournament.get(m.tid);
    t.open++;
    t.match_ids.push(m.id);
    const lock = lockTime(m);
    if (lock && (!t.next_lock || lock < new Date(t.next_lock))) t.next_lock = lock.toISOString();
  }
  const tournaments = [...byTournament.values()]
    .map(t => ({ ...t, first_match_id: t.match_ids[0] }))
    .sort((a, b) => (a.next_lock || '9999').localeCompare(b.next_lock || '9999'));
  return { total: tournaments.reduce((s, t) => s + t.open, 0), tournaments };
}

/** Current run of right calls, counting back from the latest result. */
function streakFor(db, userId) {
  const scored = db.prepare(`
    SELECT p.predicted_winner, m.winner_name FROM predictions p JOIN matches m ON p.match_id = m.id
    WHERE p.user_id = ? AND p.is_scored = 1 AND m.winner_name IS NOT NULL
    ORDER BY p.scored_at DESC, p.rowid DESC
  `).all(userId);
  let streak = 0;
  for (const s of scored) { if (s.predicted_winner === s.winner_name) streak++; else break; }
  return streak;
}

function leagueStandings(db, userId) {
  const leagues = db.prepare(`
    SELECT l.id, l.name, l.tournament_id FROM leagues l JOIN league_members lm ON lm.league_id = l.id
    WHERE lm.user_id = ? ORDER BY l.name
  `).all(userId);
  return leagues.map(l => {
    const members = db.prepare(`
      SELECT u.id, COALESCE(SUM(p.points_earned), 0) AS total
      FROM league_members lm JOIN users u ON lm.user_id = u.id
      LEFT JOIN predictions p ON p.user_id = u.id AND p.is_scored = 1
        AND (? IS NULL OR p.match_id IN (SELECT m.id FROM matches m JOIN rounds r ON m.round_id = r.id
          JOIN events e ON r.event_id = e.id WHERE e.tournament_id = ?))
      WHERE lm.league_id = ? GROUP BY u.id ORDER BY total DESC
    `).all(l.tournament_id, l.tournament_id, l.id);
    const me = members.find(m => m.id === userId);
    const rank = 1 + members.filter(m => m.total > (me ? me.total : 0)).length; // ties share a rank
    return { id: l.id, name: l.name, rank, members: members.length, points: me ? me.total : 0 };
  });
}

/** Results scored since `since` (ISO time), newest first, with streak and league ranks. */
function recap(db, userId, since) {
  const results = db.prepare(`
    SELECT p.match_id, p.predicted_winner, p.predicted_score, p.points_earned, p.scored_at,
      m.player1_name, m.player2_name, m.winner_name, m.score AS actual_score,
      r.name AS round_name, t.id AS tournament_id, t.name AS tournament_name
    FROM predictions p
    JOIN matches m ON p.match_id = m.id
    JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id
    JOIN tournaments t ON e.tournament_id = t.id
    WHERE p.user_id = ? AND p.is_scored = 1 AND p.scored_at > ?
    ORDER BY p.scored_at DESC, p.rowid DESC
    LIMIT 50
  `).all(userId, since);
  return {
    since,
    results: results.map(r => ({ ...r, correct: r.predicted_winner === r.winner_name, draw: r.winner_name === DRAW })),
    correct: results.filter(r => r.predicted_winner === r.winner_name).length,
    points: results.reduce((s, r) => s + (r.points_earned || 0), 0),
    streak: streakFor(db, userId),
    leagues: leagueStandings(db, userId),
  };
}

module.exports = { toPick, recap, streakFor };
