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
  // Read newest first and stop at the first miss, rather than loading a whole season of picks.
  let streak = 0;
  for (const s of db.prepare(`
    SELECT p.predicted_winner, m.winner_name FROM predictions p JOIN matches m ON p.match_id = m.id
    WHERE p.user_id = ? AND p.is_scored = 1 AND m.winner_name IS NOT NULL
    ORDER BY p.scored_at DESC, p.rowid DESC
  `).iterate(userId)) {
    if (s.predicted_winner !== s.winner_name) break;
    streak++;
  }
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
    const level = members.filter(m => m.total === (me ? me.total : 0)).length - 1; // others on the same points
    return { id: l.id, name: l.name, rank, members: members.length, points: me ? me.total : 0, level };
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
    new_badges: require('./story').newBadges(db, userId, since),
  };
}

/**
 * A league's last seven days: player of the week (most points), call of the week (the best-paying
 * right pick) and the biggest climber up the table. Names only; nulls in a quiet week.
 */
function leagueWeek(db, league, now = new Date()) {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const scope = league.tournament_id
    ? `AND p.match_id IN (SELECT m.id FROM matches m JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id WHERE e.tournament_id = @tid)`
    : '';
  const params = { lid: league.id, since, tid: league.tournament_id };

  const rows = db.prepare(`
    SELECT u.id, u.display_name, u.avatar,
      COALESCE(SUM(p.points_earned), 0) AS now_pts,
      COALESCE(SUM(CASE WHEN p.scored_at IS NULL OR p.scored_at < @since THEN p.points_earned ELSE 0 END), 0) AS before_pts,
      COALESCE(SUM(CASE WHEN p.scored_at >= @since THEN p.points_earned ELSE 0 END), 0) AS week_pts
    FROM league_members lm JOIN users u ON u.id = lm.user_id
    LEFT JOIN predictions p ON p.user_id = u.id AND p.is_scored = 1 ${scope}
    WHERE lm.league_id = @lid
    GROUP BY u.id
  `).all(params);

  const results = db.prepare(`
    SELECT COUNT(DISTINCT p.match_id) AS n FROM predictions p JOIN league_members lm ON lm.user_id = p.user_id
    WHERE lm.league_id = @lid AND p.is_scored = 1 AND p.scored_at >= @since ${scope}
  `).get(params).n;
  if (!results) return { results: 0, moves: {}, ranks: {}, player: null, call: null, climber: null };

  // Rank with ties shared (two on 40 are both 1st, the next is 3rd).
  const rankBy = (key) => {
    const sorted = [...rows].sort((a, b) => b[key] - a[key]);
    const out = new Map();
    sorted.forEach((r, i) => out.set(r.id, i > 0 && sorted[i - 1][key] === r[key] ? out.get(sorted[i - 1].id) : i + 1));
    return out;
  };
  const before = rankBy('before_pts'), after = rankBy('now_pts');
  const byName = (a, b) => a.display_name.localeCompare(b.display_name);

  // Moves count only once there was a table a week ago: in a league's first week everyone would
  // "drop" from a tie at 0.
  const hadTable = rows.some(r => r.before_pts > 0);
  const top = [...rows].filter(r => r.week_pts > 0).sort((a, b) => b.week_pts - a.week_pts || byName(a, b))[0];
  const level = top ? rows.filter(r => r.week_pts === top.week_pts).length - 1 : 0;
  const climbers = !hadTable ? [] : rows.map(r => ({ r, up: before.get(r.id) - after.get(r.id) })).filter(x => x.up > 0)
    .sort((a, b) => b.up - a.up || b.r.week_pts - a.r.week_pts || byName(a.r, b.r));
  const call = db.prepare(`
    SELECT u.display_name, u.avatar, p.predicted_winner AS backed, p.points_earned AS points, p.winner_points,
      m.player1_name, m.player2_name
    FROM predictions p JOIN league_members lm ON lm.user_id = p.user_id AND lm.league_id = @lid
    JOIN users u ON u.id = p.user_id JOIN matches m ON m.id = p.match_id
    WHERE p.is_scored = 1 AND p.points_earned > 0 AND p.scored_at >= @since ${scope}
    ORDER BY p.points_earned DESC, p.scored_at DESC LIMIT 1
  `).get(params);

  // Places moved this week, for arrows on the table (members already see each other's ids).
  // Only once there was a table a week ago (see hadTable).
  const moves = {};
  if (hadTable) for (const r of rows) { const up = before.get(r.id) - after.get(r.id); if (up) moves[r.id] = up; }

  const ranks = Object.fromEntries(rows.map(r => [r.id, after.get(r.id)]));

  return {
    results,
    moves,
    ranks,
    player: top ? { display_name: top.display_name, avatar: top.avatar, points: top.week_pts, level_with: level } : null,
    call: call ? {
      display_name: call.display_name, avatar: call.avatar, backed: call.backed, points: call.points,
      against: call.backed === call.player1_name ? call.player2_name : call.player1_name,
      underdog: (call.winner_points || 0) >= 15,
    } : null,
    climber: climbers[0] ? {
      display_name: climbers[0].r.display_name, avatar: climbers[0].r.avatar,
      from: before.get(climbers[0].r.id), to: after.get(climbers[0].r.id),
    } : null,
  };
}

module.exports = { toPick, recap, streakFor, leagueWeek, leagueStandings };
