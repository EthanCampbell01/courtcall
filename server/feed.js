// League activity feed: what's happened in a league, newest first, one card per event.
//   joined — who joined (people joining one after another share a card)
//   picks  — who made picks in a round; who they backed stays hidden until it locks,
//            then the card shows how the league split
//   result — a finished match: who called it (and whether it was an upset) and who missed
const { isLocked } = require('./locking');
const { DRAW } = require('./ratings');

const LIMIT = 30;
const UPSET_POINTS = 10; // a saved payout above this means they backed the outsider

// SQLite's CURRENT_TIMESTAMP has no T or Z; make every time sortable ISO.
function iso(t) {
  if (!t) return null;
  const s = String(t);
  return s.includes('T') ? s : `${s.replace(' ', 'T')}Z`;
}
const later = (a, b) => (!a || (b && b > a) ? b : a);

function leagueFeed(db, league, viewerId, now = new Date()) {
  // Find the newest settled and open picks by league members first (cheap, index-ordered),
  // then join match and player details for just those.
  const scope = league.tournament_id
    ? `AND p.match_id IN (SELECT m.id FROM matches m JOIN rounds r ON m.round_id = r.id
         JOIN events e ON r.event_id = e.id WHERE e.tournament_id = @tid)`
    : '';
  const newest = (settled, order, limit) => `
    SELECT p.id FROM predictions p
    WHERE p.is_scored = ${settled} AND p.user_id IN (SELECT user_id FROM league_members WHERE league_id = @lid) ${scope}
    ORDER BY ${order} DESC LIMIT ${limit}`;
  const rows = db.prepare(`
    SELECT p.id, p.user_id, p.match_id, p.predicted_winner, p.points_earned, p.winner_points, p.is_scored,
      p.scored_at, p.updated_at,
      u.display_name, u.username, u.avatar,
      m.player1_name, m.player2_name, m.winner_name, m.score, m.status AS match_status, m.scheduled_time,
      r.id AS round_id, r.name AS round_name, r.prediction_deadline, e.code AS event_code, e.name AS event_name,
      t.name AS tournament_name, t.id AS tournament_id
    FROM predictions p
    JOIN users u ON p.user_id = u.id
    JOIN matches m ON p.match_id = m.id
    JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id
    JOIN tournaments t ON e.tournament_id = t.id
    WHERE p.id IN (SELECT id FROM (${newest(1, 'p.scored_at', 300)}) UNION ALL SELECT id FROM (${newest(0, 'p.updated_at', 200)}))
    ORDER BY COALESCE(p.scored_at, p.updated_at) DESC
  `).all({ lid: league.id, tid: league.tournament_id });

  const results = new Map();
  const rounds = new Map();
  for (const r of rows) {
    const who = { user_id: r.user_id, display_name: r.display_name, username: r.username, avatar: r.avatar };
    const where = { round_name: r.round_name, event_code: r.event_code, event_name: r.event_name, tournament_name: r.tournament_name, tournament_id: r.tournament_id };

    if (r.is_scored && r.winner_name) {
      let g = results.get(r.match_id);
      if (!g) {
        g = {
          kind: 'result', id: `match:${r.match_id}`, match_id: r.match_id, ...where, at: null,
          winner_name: r.winner_name,
          loser_name: r.winner_name === r.player1_name ? r.player2_name : r.player1_name,
          winner_is_p1: r.winner_name === r.player1_name,
          draw: r.winner_name === DRAW, player1_name: r.player1_name, player2_name: r.player2_name,
          score: r.score, callers: [], missed: [], upset: false, reaction_id: null,
        };
        results.set(r.match_id, g);
      }
      g.at = later(g.at, iso(r.scored_at || r.updated_at));
      const points = r.points_earned || 0;
      if (r.predicted_winner === r.winner_name) {
        const upset = r.winner_points != null && Number(r.winner_points) > UPSET_POINTS;
        g.callers.push({ ...who, prediction_id: r.id, points, upset });
        g.upset = g.upset || upset;
      } else {
        g.missed.push({ ...who, prediction_id: r.id, points });
      }
      continue;
    }

    // Picks not settled yet: one card per round. Matches in a round can start at different
    // times, so each pick is revealed only once its own match has locked.
    let g = rounds.get(r.round_id);
    if (!g) {
      g = { kind: 'picks', id: `round:${r.round_id}`, ...where, at: null, count: 0, players: [], is_hidden: true, tally: {} };
      rounds.set(r.round_id, g);
    }
    const locked = isLocked({ status: r.match_status, prediction_deadline: r.prediction_deadline, scheduled_time: r.scheduled_time }, now);
    g.at = later(g.at, iso(r.updated_at));
    g.count++;
    let p = g.players.find(x => x.user_id === r.user_id);
    if (!p) { p = { ...who, count: 0 }; g.players.push(p); }
    p.count++;
    if (locked) {
      g.is_hidden = false;
      g.tally[r.predicted_winner] = (g.tally[r.predicted_winner] || 0) + 1;
    } else {
      g.open = (g.open || 0) + 1;
    }
  }

  for (const g of results.values()) {
    g.callers.sort((a, b) => b.points - a.points);
    g.missed.sort((a, b) => b.points - a.points);
    g.reaction_id = (g.callers[0] || g.missed[0]).prediction_id; // reactions land on the headline call
  }
  for (const g of rounds.values()) {
    g.backed = Object.entries(g.tally).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name, n]) => ({ name, n }));
    delete g.tally;
  }

  const joins = db.prepare(`
    SELECT lm.user_id, lm.joined_at, u.display_name, u.username, u.avatar
    FROM league_members lm JOIN users u ON u.id = lm.user_id
    WHERE lm.league_id = ? ORDER BY lm.joined_at DESC LIMIT 50
  `).all(league.id).map(j => ({
    kind: 'joined', id: `joined:${j.user_id}`, at: iso(j.joined_at),
    players: [{ user_id: j.user_id, display_name: j.display_name, username: j.username, avatar: j.avatar, is_owner: j.user_id === league.created_by }],
  }));

  const sorted = [...results.values(), ...rounds.values(), ...joins]
    .filter(i => i.at)
    .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0));

  // People joining back to back share one card.
  const items = [];
  for (const item of sorted) {
    const prev = items[items.length - 1];
    if (item.kind === 'joined' && prev && prev.kind === 'joined') prev.players.push(...item.players);
    else items.push(item);
  }
  return items.slice(0, LIMIT);
}

module.exports = { leagueFeed, iso };
