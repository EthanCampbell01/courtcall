// Form guide: a player's record, recent results and head-to-head, built from every
// completed match we've imported. Players are matched by name (seeds and case ignored);
// a doubles team is its own "player" ("A / B").

const playerKey = (name) => String(name || '').replace(/\[\d+\]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const isPlaceholder = (name) => /^(bye|tbd|tbc|)$/.test(playerKey(name));

function matchesFor(db, name) {
  const key = playerKey(name);
  if (!key || isPlaceholder(name)) return [];
  const like = `%${key}%`;
  return db.prepare(`
    SELECT m.id, m.player1_name, m.player2_name, m.winner_name, m.score, m.scheduled_time, m.created_at,
           r.name AS round, t.name AS tournament, t.id AS tournament_id, e.code AS event_code
    FROM matches m
    JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id
    JOIN tournaments t ON e.tournament_id = t.id
    WHERE m.status = 'completed' AND m.winner_name IS NOT NULL
      AND (lower(m.player1_name) LIKE ? OR lower(m.player2_name) LIKE ?)
    ORDER BY COALESCE(m.scheduled_time, t.start_date, m.created_at) DESC
    LIMIT 200
  `).all(like, like)
    .filter(m => playerKey(m.player1_name) === key || playerKey(m.player2_name) === key)
    .filter(m => !isPlaceholder(m.player1_name) && !isPlaceholder(m.player2_name) && !/^bye$/i.test(m.score || ''));
}

function formFor(db, name, excludeMatchId) {
  const key = playerKey(name);
  const rows = matchesFor(db, name).filter(m => m.id !== excludeMatchId);
  const recent = rows.map(m => {
    const isP1 = playerKey(m.player1_name) === key;
    const won = playerKey(m.winner_name) === key;
    const drawn = m.winner_name === 'Draw'; // BUCS team ties can finish 3-3
    return {
      match_id: m.id,
      result: drawn ? 'D' : won ? 'W' : 'L',
      opponent: (isP1 ? m.player2_name : m.player1_name).replace(/\s*\[\d+\]/g, ''),
      score: m.score,
      walkover: /w\/o/i.test(m.score || ''),
      tournament: m.tournament,
      round: m.round,
      date: m.scheduled_time,
    };
  });
  const won = recent.filter(r => r.result === 'W').length;
  const drawn = recent.filter(r => r.result === 'D').length;
  return { name: String(name).replace(/\s*\[\d+\]/g, ''), played: recent.length, won, drawn, lost: recent.length - won - drawn, recent: recent.slice(0, 5) };
}

function matchForm(db, matchId) {
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!match) return null;
  const p1 = formFor(db, match.player1_name, match.id);
  const p2 = formFor(db, match.player2_name, match.id);
  const k1 = playerKey(match.player1_name), k2 = playerKey(match.player2_name);
  const h2h = matchesFor(db, match.player1_name)
    .filter(m => m.id !== match.id)
    .filter(m => [playerKey(m.player1_name), playerKey(m.player2_name)].sort().join('|') === [k1, k2].sort().join('|'))
    .map(m => ({ winner: m.winner_name.replace(/\s*\[\d+\]/g, ''), score: m.score, tournament: m.tournament, round: m.round, date: m.scheduled_time }));
  return { player1: p1, player2: p2, h2h };
}

module.exports = { matchForm, formFor, playerKey };
