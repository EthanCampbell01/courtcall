// One-off data migrations. Each runs once and is recorded in app_settings, so
// it can never touch data created afterwards.

function ensureSettings(db) {
  db.exec('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
}

function runOnce(db, key, fn) {
  ensureSettings(db);
  if (db.prepare('SELECT 1 FROM app_settings WHERE key = ?').get(key)) return false;
  db.transaction(() => {
    fn();
    db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?)').run(key, new Date().toISOString());
  })();
  return true;
}

// The first builds seeded fake tournaments with fixed ids. Earlier code deleted
// anything with those ids on every boot, which would also delete a real
// tournament later created with the same name (ids come from names).
function removeLegacySeedData(db) {
  try {
    runOnce(db, 'migration:remove-legacy-seed-data', () => {
      const fakeTournamentIds = [
        'ballycastle-2026', 'ciyms-2026', 'cavehill-2026', 'bbc-2026',
        'bangor-2026', 'portadown-2026', 'windsor-2026', 'enniskillen-2026',
        'dl-belfast-2026', 'larne-ladies-2026', 'mt-pleasant-2026', 'casey-tiles-2026',
      ];
      const p = fakeTournamentIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM league_members WHERE league_id IN (SELECT id FROM leagues WHERE tournament_id IN (${p}))`).run(...fakeTournamentIds);
      db.prepare(`DELETE FROM leagues WHERE tournament_id IN (${p})`).run(...fakeTournamentIds);
      db.prepare(`DELETE FROM predictions WHERE match_id IN (
        SELECT m.id FROM matches m JOIN rounds r ON m.round_id=r.id JOIN events e ON r.event_id=e.id WHERE e.tournament_id IN (${p})
      )`).run(...fakeTournamentIds);
      db.prepare(`DELETE FROM matches WHERE round_id IN (
        SELECT r.id FROM rounds r JOIN events e ON r.event_id=e.id WHERE e.tournament_id IN (${p})
      )`).run(...fakeTournamentIds);
      db.prepare(`DELETE FROM rounds WHERE event_id IN (SELECT id FROM events WHERE tournament_id IN (${p}))`).run(...fakeTournamentIds);
      db.prepare(`DELETE FROM events WHERE tournament_id IN (${p})`).run(...fakeTournamentIds);
      db.prepare(`DELETE FROM tournaments WHERE id IN (${p})`).run(...fakeTournamentIds);
      db.prepare("DELETE FROM league_members WHERE league_id = 'demo-league'").run();
      db.prepare("DELETE FROM leagues WHERE id = 'demo-league'").run();
      db.prepare("DELETE FROM predictions WHERE user_id = 'demo-user-01'").run();
      db.prepare("DELETE FROM circuit_members WHERE user_id = 'demo-user-01'").run();
      db.prepare("DELETE FROM users WHERE id = 'demo-user-01'").run();
      console.log('✅ Fake seed data removed');
        });
  } catch (e) { console.error('Cleanup migration error:', e.message); }
}

// The BUCS circuit was seeded with last season's community and no id.
function pointBucsAtCurrentSeason(db) {
  runOnce(db, 'bucs:season-2026-27', () => {
    const row = db.prepare("SELECT data_source_config FROM circuits WHERE id = 'bucs-tennis'").get();
    if (!row) return;
    let cfg = {};
    try { cfg = JSON.parse(row.data_source_config || '{}'); } catch { /* replace it */ }
    if (cfg.communityId) return; // already set by someone
    db.prepare(`UPDATE circuits SET data_source_config = ?, description = ? WHERE id = 'bucs-tennis'`).run(
      JSON.stringify({ ...cfg, communitySlug: 'bucs-tennis-26-27', communityId: '93135rbx5l9uh' }),
      'British Universities & Colleges Sport tennis: university team leagues across the UK, Wednesdays from October to March.');
  });
}

module.exports = { runOnce, removeLegacySeedData, pointBucsAtCurrentSeason };
