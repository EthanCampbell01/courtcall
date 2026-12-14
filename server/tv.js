// The clubhouse TV board: a league's table, what's on court, the latest results and the best calls.
// It is served without a sign-in (to a link only the league owner hands out), so it carries
// display names and points only: no user ids, and picks only as a split once a match is locked.
const { isLocked, isPredictable } = require('./locking');
const { streakFor } = require('./play');

const DAY = 24 * 60 * 60 * 1000;

/** Tournaments the board covers: the league's own tournament, or what its members follow. */
function scopeSql(league) {
  if (league.tournament_id) return { where: 't.id = ?', params: [league.tournament_id] };
  return {
    where: `COALESCE(t.hidden, 0) = 0 AND t.status != 'completed' AND (t.circuit_id IS NULL OR t.circuit_id IN (
      SELECT cm.circuit_id FROM circuit_members cm JOIN league_members lm ON lm.user_id = cm.user_id WHERE lm.league_id = ?))`,
    params: [league.id],
  };
}

function leaderboard(db, league) {
  const rows = db.prepare(`
    SELECT u.id, u.display_name, u.avatar,
      COALESCE(SUM(p.points_earned), 0) AS total_points,
      COUNT(p.id) AS picks_scored,
      COALESCE(SUM(CASE WHEN p.points_earned > 0 THEN 1 ELSE 0 END), 0) AS correct
    FROM league_members lm
    JOIN users u ON lm.user_id = u.id
    LEFT JOIN predictions p ON p.user_id = u.id AND p.is_scored = 1
      AND (? IS NULL OR p.match_id IN (
        SELECT m.id FROM matches m JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id
        WHERE e.tournament_id = ?))
    WHERE lm.league_id = ?
    GROUP BY u.id
    ORDER BY total_points DESC, u.display_name ASC
  `).all(league.tournament_id, league.tournament_id, league.id);
  let rank = 0, prev = null;
  return rows.map((r, i) => {
    if (r.total_points !== prev) { rank = i + 1; prev = r.total_points; }
    return {
      rank, display_name: r.display_name, avatar: r.avatar,
      total_points: r.total_points, picks_scored: r.picks_scored, correct: r.correct,
      streak: streakFor(db, r.id),
    };
  });
}

/** How the league's members split on a match: only for matches that no longer take picks. */
function splitFor(db, league, m) {
  const picks = db.prepare(`
    SELECT p.predicted_winner FROM predictions p JOIN league_members lm ON lm.user_id = p.user_id
    WHERE lm.league_id = ? AND p.match_id = ?
  `).all(league.id, m.id);
  const split = { p1: 0, p2: 0 };
  let called = 0;
  for (const p of picks) {
    if (p.predicted_winner === m.player1_name) split.p1++;
    else if (p.predicted_winner === m.player2_name) split.p2++;
    else split.draw = (split.draw || 0) + 1;
    if (m.status === 'completed' && p.predicted_winner === (m.winner_name || 'Draw')) called++;
  }
  return { split, called };
}

function matchView(m) {
  return {
    id: m.id, tournament: m.tname, event: m.ename, round: m.rname, format: m.format || 'best_of_3',
    player1_name: m.player1_name, player1_seed: m.player1_seed,
    player2_name: m.player2_name, player2_seed: m.player2_seed,
    status: m.status, winner_name: m.winner_name, score: m.score, scheduled_time: m.scheduled_time,
  };
}

function board(db, league, now = new Date()) {
  const scope = scopeSql(league);
  const base = `
    FROM matches m
    JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id
    JOIN tournaments t ON e.tournament_id = t.id
    WHERE ${scope.where}`;
  const cols = 'm.*, r.prediction_deadline, r.name AS rname, r.round_order, e.name AS ename, e.format, t.name AS tname';

  // On court first, then by start time, then draw order.
  const upNext = db.prepare(`
    SELECT ${cols} ${base} AND m.status != 'completed'
    ORDER BY CASE WHEN m.status = 'in_progress' THEN 0 ELSE 1 END,
      CASE WHEN m.scheduled_time IS NULL THEN 1 ELSE 0 END, m.scheduled_time,
      r.round_order, e.code, m.match_order, m.created_at
    LIMIT 60
  `).all(...scope.params)
    .filter(isPredictable)
    .slice(0, 8)
    .map(m => {
      const view = matchView(m);
      if (isLocked(m, now)) view.split = splitFor(db, league, m).split;
      return view;
    });

  // Latest first: when the result came in (the picks' scoring time), else start time.
  const results = db.prepare(`
    SELECT ${cols}, (SELECT MAX(p.scored_at) FROM predictions p WHERE p.match_id = m.id) AS last_scored
    ${base} AND m.status = 'completed' AND m.winner_name IS NOT NULL
    ORDER BY CASE WHEN last_scored IS NULL THEN 1 ELSE 0 END, last_scored DESC,
      m.scheduled_time DESC, r.round_order DESC, m.match_order DESC
    LIMIT 6
  `).all(...scope.params).map(m => ({ ...matchView(m), ...splitFor(db, league, m) }));

  const since = new Date(now.getTime() - 7 * DAY).toISOString();
  const bigCalls = db.prepare(`
    SELECT u.display_name, u.avatar, p.predicted_winner AS backed, p.points_earned AS points, p.winner_points,
      m.player1_name, m.player2_name, m.score, e.name AS ename, r.name AS rname
    FROM predictions p
    JOIN league_members lm ON lm.user_id = p.user_id AND lm.league_id = ?
    JOIN users u ON u.id = p.user_id
    JOIN matches m ON m.id = p.match_id
    JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id
    JOIN tournaments t ON e.tournament_id = t.id
    WHERE p.is_scored = 1 AND p.points_earned > 0 AND p.scored_at >= ?
      AND (? IS NULL OR t.id = ?)
    ORDER BY p.points_earned DESC, p.scored_at DESC
    LIMIT 5
  `).all(league.id, since, league.tournament_id, league.tournament_id).map(c => ({
    display_name: c.display_name, avatar: c.avatar, backed: c.backed, points: c.points,
    against: c.backed === c.player1_name ? c.player2_name : c.player1_name,
    underdog: (c.winner_points || 0) >= 15, score: c.score, event: c.ename, round: c.rname,
  }));

  const tournaments = [...new Set([...upNext, ...results].map(m => m.tournament))];
  return {
    league: { name: league.name },
    join_code: league.invite_code,
    tournaments,
    leaderboard: leaderboard(db, league).slice(0, 12),
    up_next: upNext,
    results,
    big_calls: bigCalls,
    updated_at: now.toISOString(),
  };
}

module.exports = { board };
