// Keeps each tournament's status (upcoming → active → completed) in step with its draw and dates,
// so a finished tournament moves to "Past tournaments" by itself instead of showing as live for ever.
const { isLocked, isPredictable } = require('./locking');

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const FULL = ['january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const GRACE_DAYS = 7; // results from small clubs can take a few days to go up

const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * The last day of a tournament from its dates as written ("14-16 Dec 2026", "28 Jun - 2 Jul 2026",
 * "Nov 2026 – Feb 2027"), as YYYY-MM-DD, or null. A month on its own means its last day; with no
 * year, the year comes from the start date (and rolls over New Year).
 */
function endDateOf(dates, startDate = null) {
  const text = String(dates || '');
  // tournamentsoftware's own format, month first: "3/30/2026 – 4/2/2026"
  const slashed = [...text.matchAll(/(\d{1,2})\/(\d{1,2})\/(\d{4})/g)].pop();
  if (slashed) return `${slashed[3]}-${pad(slashed[1])}-${pad(slashed[2])}`;
  const re = /(?:(\d{1,2})(?:st|nd|rd|th)?\s+)?([A-Za-z]{3,9})\.?(?:\s+(\d{4}))?/g;
  let last = null, m;
  while ((m = re.exec(text))) {
    const word = m[2].toLowerCase();
    const month = MONTHS[word] || (FULL.includes(word) ? MONTHS[word.slice(0, 3)] : null);
    if (!month) continue;
    last = { day: m[1] ? Number(m[1]) : null, month, year: m[3] ? Number(m[3]) : null };
  }
  if (!last) return null;
  let year = last.year;
  if (!year) {
    const s = String(startDate || '').match(/^(\d{4})-(\d{2})/);
    if (!s) return null;
    year = Number(s[1]) + (last.month < Number(s[2]) ? 1 : 0);
  }
  const day = Math.min(last.day || lastDay(year, last.month), lastDay(year, last.month));
  return `${year}-${pad(last.month)}-${pad(day)}`;
}

const ukToday = (now) => now.toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * Work out every visible tournament's status:
 *  - completed: every match with two players is played, or it's a week past its last day
 *    and nothing in the draw still takes picks
 *  - active: it has started (a result, a match on court, a lock passed, or its first day)
 *  - upcoming: otherwise
 * Imported history (hidden) is left as it is.
 */
function refreshTournamentStatuses(db, now = new Date()) {
  const today = ukToday(now);
  const tournaments = db.prepare('SELECT id, status, dates, start_date FROM tournaments WHERE COALESCE(hidden, 0) = 0').all();
  const matchesOf = db.prepare(`
    SELECT m.*, r.prediction_deadline FROM matches m
    JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id
    WHERE e.tournament_id = ?
  `);
  const update = db.prepare('UPDATE tournaments SET status = ? WHERE id = ?');
  let changed = 0;

  db.transaction(() => {
    for (const t of tournaments) {
      const matches = matchesOf.all(t.id);
      const end = endDateOf(t.dates, t.start_date);
      const wellPast = !!end && today > addDays(end, GRACE_DAYS);
      const started = (t.start_date && t.start_date.slice(0, 10) <= today) || (!!end && today > end);

      let next;
      if (!matches.length) {
        next = wellPast ? 'completed' : started ? 'active' : 'upcoming';
      } else {
        const real = matches.filter(isPredictable);
        const openToPick = real.some(m => m.status === 'upcoming' && !isLocked(m, now));
        // Every real match played, and no later-round slot still waiting for its players.
        const waiting = matches.some(m => m.status !== 'completed' && [m.player1_name, m.player2_name].some(n => /^(tbd|tbc)$/i.test(String(n || '').trim())));
        const allPlayed = real.length > 0 && real.every(m => m.status === 'completed') && !waiting;
        const anyStarted = started || real.some(m => m.status !== 'upcoming' || isLocked(m, now)); // byes are settled before the start
        if (openToPick) next = anyStarted ? 'active' : 'upcoming';
        else if (allPlayed || wellPast) next = 'completed';
        else next = anyStarted ? 'active' : 'upcoming';
      }
      if (next !== t.status) { update.run(next, t.id); changed++; }
    }
  })();
  return changed;
}

/** At start-up and then every hour. */
function startStatusSchedule(db) {
  const run = () => {
    try {
      const n = refreshTournamentStatuses(db);
      if (n) console.log(`🗓️  Tournament statuses: ${n} updated`);
    } catch (e) { console.error('Tournament status refresh failed:', e.message); }
    try { db.pragma('optimize'); } catch { /* best effort: planner statistics only */ }
  };
  run();
  setInterval(run, 60 * 60 * 1000).unref();
}

module.exports = { endDateOf, refreshTournamentStatuses, startStatusSchedule };
