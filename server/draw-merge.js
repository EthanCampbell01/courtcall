// Merge a freshly scraped draw into the database without losing anyone's picks.
//
// The old importers deleted every event, round, match and prediction for a
// tournament and re-inserted the draw, on every scrape. This upserts instead:
//  - events, rounds and matches are updated in place by their stable ids
//  - a round's deadline is only set when the round is first created
//  - picks follow a player whose scraped name changes (e.g. "Mo Mac [1]" → "Mo Mac")
//  - matches that vanish from the draw are removed only if nobody picked them
//  - newly completed matches are scored straight away
const { scoreMatch } = require('./scoring');

const nameKey = (n) => String(n || '').replace(/[\[(]\d+[\])]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * @param {import('better-sqlite3').Database} db
 * @param {{ tournamentId, eventId, eventName, eventCode?, drawSize?, rounds: Array<{
 *   id, name, order, deadline?, matches: Array<{ id, player1_name, player2_name,
 *   player1_seed?, player2_seed?, status?, winner_name?, score?, sets_played?,
 *   order?, scheduled_time? }> }> }} draw
 */
function mergeEventDraw(db, draw) {
  const stats = { inserted: 0, updated: 0, removed: 0, renamedPicks: 0, scored: 0 };
  const toScore = [];

  db.transaction(() => {
    db.prepare(`
      INSERT INTO events (id, tournament_id, code, name, draw_size, format) VALUES (?, ?, ?, ?, ?, COALESCE(?, 'best_of_3'))
      ON CONFLICT(id) DO UPDATE SET code = excluded.code, name = excluded.name,
        format = COALESCE(?, events.format)
    `).run(draw.eventId, draw.tournamentId, draw.eventCode || draw.eventName, draw.eventName, draw.drawSize || 8,
      draw.format || null, draw.format || null);

    const seenMatchIds = new Set();

    for (const round of draw.rounds) {
      db.prepare(`
        INSERT INTO rounds (id, event_id, name, round_order, prediction_deadline) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, round_order = excluded.round_order
      `).run(round.id, draw.eventId, round.name, round.order, round.deadline || null);

      round.matches.forEach((m, i) => {
        seenMatchIds.add(m.id);
        const existing = db.prepare('SELECT * FROM matches WHERE id = ?').get(m.id);
        const status = m.status || 'upcoming';
        const row = [
          m.player1_name, m.player1_seed || null, m.player2_name, m.player2_seed || null,
          status, m.winner_name || null, m.score || null, m.sets_played || null, m.order || i + 1,
        ];

        if (!existing) {
          db.prepare(`
            INSERT INTO matches (round_id, player1_name, player1_seed, player2_name, player2_seed,
              status, winner_name, score, sets_played, match_order, scheduled_time, id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(round.id, ...row, m.scheduled_time || null, m.id);
          stats.inserted++;
        } else {
          // Never un-complete a match an admin already resulted by hand.
          if (existing.status === 'completed' && status !== 'completed') {
            row[4] = existing.status; row[5] = existing.winner_name; row[6] = existing.score; row[7] = existing.sets_played;
          }
          db.prepare(`
            UPDATE matches SET round_id = ?, player1_name = ?, player1_seed = ?, player2_name = ?, player2_seed = ?,
              status = ?, winner_name = ?, score = ?, sets_played = ?, match_order = ?,
              scheduled_time = COALESCE(?, scheduled_time)
            WHERE id = ?
          `).run(round.id, ...row, m.scheduled_time || null, m.id);
          stats.updated++;
          stats.renamedPicks += remapPicks(db, existing, m);
        }

        const after = db.prepare('SELECT status, winner_name, score FROM matches WHERE id = ?').get(m.id);
        const resultChanged = !existing || existing.status !== after.status
          || existing.winner_name !== after.winner_name || existing.score !== after.score;
        const hasUnscored = db.prepare('SELECT 1 FROM predictions WHERE match_id = ? AND is_scored = 0 LIMIT 1').get(m.id);
        if (after.status === 'completed' && (resultChanged || hasUnscored)) toScore.push(m.id);
      });
    }

    // Drop matches that are no longer in this event's draw, unless someone picked them.
    const current = db.prepare(`
      SELECT m.id FROM matches m JOIN rounds r ON m.round_id = r.id WHERE r.event_id = ?
    `).all(draw.eventId);
    for (const { id } of current) {
      if (seenMatchIds.has(id)) continue;
      const picked = db.prepare('SELECT 1 FROM predictions WHERE match_id = ? LIMIT 1').get(id);
      if (!picked) {
        db.prepare('DELETE FROM matches WHERE id = ?').run(id);
        stats.removed++;
      }
    }
  })();

  for (const id of toScore) if (scoreMatch(db, id).length) stats.scored++;
  return stats;
}

// If a player's name changed between scrapes, point existing picks at the new name.
function remapPicks(db, before, after) {
  let n = 0;
  for (const [oldName, newName] of [[before.player1_name, after.player1_name], [before.player2_name, after.player2_name]]) {
    if (oldName === newName || nameKey(oldName) !== nameKey(newName)) continue;
    n += db.prepare('UPDATE predictions SET predicted_winner = ? WHERE match_id = ? AND predicted_winner = ?')
      .run(newName, before.id, oldName).changes;
  }
  return n;
}

module.exports = { mergeEventDraw, nameKey };
