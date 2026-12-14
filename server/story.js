// A player's story from their finished picks: form, best run, picking style and badges,
// plus their head-to-head with another player.
const { scorePrediction } = require('./scoring');

// Form, best run, how often they back the outsider, and badges, from their finished picks.
const BADGES = [
  { id: 'first_win', icon: '🎾', label: 'First right call' },
  { id: 'long_shot', icon: '🐶', label: 'Called a long shot' },
  { id: 'upset5', icon: '💥', label: 'Five upsets called' },
  { id: 'exact', icon: '🔢', label: 'Exact score' },
  { id: 'perfect', icon: '⭐', label: 'Perfect match' },
  { id: 'streak5', icon: '🔥', label: 'Five in a row' },
  { id: 'streak10', icon: '☄️', label: 'Ten in a row' },
];
function playerStory(db, userId, until = null) {
  const picks = db.prepare(`
    SELECT p.predicted_winner, p.predicted_sets, p.predicted_score, p.winner_points, p.points_earned,
      m.winner_name, m.score, m.sets_played, e.format
    FROM predictions p JOIN matches m ON m.id = p.match_id
    JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id
    WHERE p.user_id = ? AND p.is_scored = 1 AND m.status = 'completed' AND m.winner_name IS NOT NULL
      AND (? IS NULL OR p.scored_at IS NULL OR p.scored_at <= ?)
    ORDER BY COALESCE(p.scored_at, m.scheduled_time, p.updated_at) DESC
  `).all(userId, until, until);
  const right = picks.map(p => p.predicted_winner === p.winner_name);

  let best = 0, run = 0;
  for (const r of [...right].reverse()) { run = r ? run + 1 : 0; best = Math.max(best, run); }
  const priced = picks.filter(p => p.winner_points != null);
  const outsider = (p) => Number(p.winner_points) > 10; // under a 50% chance when saved
  const upsets = picks.filter((p, i) => right[i] && p.winner_points != null && outsider(p)).length;
  const breakdowns = picks.map(p => scorePrediction(p, p).breakdown);

  const earned = new Set();
  if (right.some(Boolean)) earned.add('first_win');
  if (picks.some((p, i) => right[i] && Number(p.winner_points) >= 20)) earned.add('long_shot');
  if (upsets >= 5) earned.add('upset5');
  if (breakdowns.some(b => b.score > 0)) earned.add('exact');
  if (breakdowns.some(b => b.perfect > 0)) earned.add('perfect');
  if (best >= 5) earned.add('streak5');
  if (best >= 10) earned.add('streak10');

  return {
    form: right.slice(0, 10),
    best_streak: best,
    underdog_share: priced.length ? Math.round((priced.filter(outsider).length / priced.length) * 100) : null,
    upsets_called: upsets,
    badges: BADGES.filter(b => earned.has(b.id)),
    badges_all: BADGES,
  };
}

// Badges earned since a time (for the home recap).
function newBadges(db, userId, since) {
  const before = new Set(playerStory(db, userId, since).badges.map(b => b.id));
  return playerStory(db, userId).badges.filter(b => !before.has(b.id));
}

// Head-to-head on finished matches both players picked: who scored more on each,
// and how often they backed the same player. Null if they share no league or no matches.
function rivalry(db, meId, themId) {
  const shareLeague = db.prepare(`
    SELECT 1 FROM league_members a JOIN league_members b ON a.league_id = b.league_id
    WHERE a.user_id = ? AND b.user_id = ? LIMIT 1
  `).get(meId, themId);
  if (!shareLeague) return null;
  const rows = db.prepare(`
    SELECT a.predicted_winner AS mine, a.points_earned AS my_pts, b.predicted_winner AS theirs, b.points_earned AS their_pts
    FROM predictions a JOIN predictions b ON a.match_id = b.match_id
    JOIN matches m ON m.id = a.match_id
    WHERE a.user_id = ? AND b.user_id = ? AND a.is_scored = 1 AND b.is_scored = 1 AND m.status = 'completed'
  `).all(meId, themId);
  if (!rows.length) return { shared: 0, you_won: 0, they_won: 0, level: 0, you_points: 0, their_points: 0, agree: null };
  return {
    shared: rows.length,
    you_won: rows.filter(r => (r.my_pts || 0) > (r.their_pts || 0)).length,
    they_won: rows.filter(r => (r.their_pts || 0) > (r.my_pts || 0)).length,
    level: rows.filter(r => (r.my_pts || 0) === (r.their_pts || 0)).length,
    you_points: rows.reduce((s, r) => s + (r.my_pts || 0), 0),
    their_points: rows.reduce((s, r) => s + (r.their_pts || 0), 0),
    agree: Math.round((rows.filter(r => r.mine === r.theirs).length / rows.length) * 100),
  };
}

module.exports = { BADGES, playerStory, newBadges, rivalry };
