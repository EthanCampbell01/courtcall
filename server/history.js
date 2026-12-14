// History importer: pulls past seasons from tournamentsoftware so CourtCall
// ratings and the form guide have real depth. Imported tournaments are hidden
// from the Draws list; they exist for their results.
//
// Polite and resumable: one request every couple of seconds, and tournaments
// already in the database are skipped, so a restart just carries on.
const { nanoid } = require('nanoid');
const { getDb } = require('./db');
const { runOnce } = require('./migrations');

// Juniors, mini-tennis and padel don't belong in adult ratings.
const SKIP = /junior|kids|\bu\d{1,2}\b|green ball|red and orange|orange ball|mini|padel|wheelchair/i;

let defaults = null;
function scraperDeps() {
  if (defaults) return defaults;
  const scraper = require('./scraper');
  return { search: scraper.searchMonth, scrape: scraper.scrapeTournamentDraws, infer: scraper.inferCircuitFromLocation };
}
/** Tests swap in fake tournamentsoftware functions. */
function setDefaults(d) { defaults = d; }

const monthsFor = (seasons, today = new Date()) => seasons.flatMap(year =>
  Array.from({ length: 12 }, (_, i) => ({ year, month: i + 1 }))
    .filter(({ year: y, month: m }) => new Date(Date.UTC(y, m - 1, 1)) <= today));

const clubFrom = (location) => (location ? location.split('|')[0].trim() : 'TBC');
const datesLabel = (start, end) => (start && end && start !== end ? `${start} – ${end}` : start || 'TBC');

/**
 * @param {object} opts { circuitId, seasons?: number[], months?: {year, month}[], search?, scrape?, infer?, onProgress? }
 */
async function importHistory(db, opts) {
  const d = { ...scraperDeps(), ...opts };
  const infer = d.infer || require('./scraper').inferCircuitFromLocation;
  const months = d.months || monthsFor(d.seasons || []);
  const today = new Date().toISOString().slice(0, 10);
  const progress = { found: 0, imported: 0, skipped: 0, failed: 0, searches: 0, searchFailures: 0, current: null };
  const report = () => d.onProgress && d.onProgress({ ...progress });
  const seen = new Set();

  for (const { year, month } of months) {
    progress.current = `Searching ${year}-${String(month).padStart(2, '0')}`; report();
    let listed = [];
    progress.searches++;
    try { listed = await d.search(year, month); } catch (e) { console.error(`history search ${year}-${month}:`, e.message); progress.failed++; progress.searchFailures++; continue; }

    for (const t of listed) {
      if (seen.has(t.guid)) continue;
      seen.add(t.guid);
      if (infer(t.location) !== d.circuitId || SKIP.test(t.name)) continue;
      if (t.end_date && t.end_date >= today) continue; // not finished yet: the live scraper handles it
      progress.found++;
      if (db.prepare('SELECT 1 FROM tournaments WHERE ti_url LIKE ?').get(`%${t.guid}%`)) { progress.skipped++; report(); continue; }

      const id = `hist-${nanoid(10)}`;
      db.prepare(`
        INSERT INTO tournaments (id, name, club, province, dates, start_date, surface, status, ti_url, circuit_id, hidden)
        VALUES (?, ?, ?, 'Ulster', ?, ?, 'Hard', 'completed', ?, ?, 1)
      `).run(id, t.name, clubFrom(t.location), datesLabel(t.start_date, t.end_date), t.start_date || null,
        `https://ti.tournamentsoftware.com/tournament/${t.guid}`, d.circuitId);
      progress.current = t.name; report();
      try {
        await d.scrape(t.guid, id, { history: true });
        progress.imported++;
      } catch (e) {
        console.error(`history import ${t.name}:`, e.message);
        progress.failed++;
        // Leave nothing half-made: remove the empty shell so a later run retries it
        const hasEvents = db.prepare('SELECT 1 FROM events WHERE tournament_id = ?').get(id);
        if (!hasEvents) db.prepare('DELETE FROM tournaments WHERE id = ?').run(id);
      }
      report();
    }
  }
  require('./ratings').invalidate();
  progress.current = null; report();
  return progress;
}

// ─── Background job (one at a time), status kept in app_settings ───────
let running = null;

function saveStatus(db, status) {
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('history-job', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .run(JSON.stringify(status));
}
function jobStatus(db = getDb()) {
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'history-job'").get();
  return row ? JSON.parse(row.value) : { status: 'idle' };
}

function startJob({ circuitId, seasons }, db = getDb()) {
  if (running) return false;
  const status = { status: 'running', circuitId, seasons, startedAt: new Date().toISOString() };
  saveStatus(db, status);
  running = importHistory(db, { circuitId, seasons, onProgress: (p) => saveStatus(db, { ...status, ...p }) })
    .then(p => {
      // Nothing reachable at all: report it, so the first-deploy import tries again next boot
      const unreachable = p.searches > 0 && p.searchFailures === p.searches;
      saveStatus(db, unreachable
        ? { ...status, ...p, status: 'failed', error: "Couldn't reach tournamentsoftware.com" }
        : { ...status, ...p, status: 'done', finishedAt: new Date().toISOString() });
    })
    .catch(e => saveStatus(db, { ...status, status: 'failed', error: e.message }))
    .finally(() => { running = null; });
  return true;
}
const waitForJob = () => running || Promise.resolve();

/**
 * First deploy: import the last three seasons for each circuit in HISTORY_CIRCUITS
 * (default Ulster), once. Set HISTORY_IMPORT=off to skip.
 */
function scheduleFirstRunImport(db = getDb()) {
  if (process.env.HISTORY_IMPORT === 'off') return;
  const circuits = (process.env.HISTORY_CIRCUITS || 'ti-ulster').split(',').map(s => s.trim()).filter(Boolean);
  const year = new Date().getFullYear();
  setTimeout(async () => {
    const DONE = 'history:first-run-import';
    if (db.prepare('SELECT 1 FROM app_settings WHERE key = ?').get(DONE)) return;
    for (const c of circuits) {
      if (!startJob({ circuitId: c, seasons: [year - 2, year - 1, year] }, db)) return; // an admin import is running
      await waitForJob();
      if (jobStatus(db).status !== 'done') return; // try again on the next boot; finished tournaments are skipped
    }
    // Only marked once every circuit has finished, so a restart mid-way picks up where it left off
    runOnce(db, DONE, () => {});
  }, 2 * 60 * 1000);
}

module.exports = { importHistory, startJob, jobStatus, waitForJob, setDefaults, scheduleFirstRunImport, monthsFor };
