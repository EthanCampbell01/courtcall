/**
 * BUCS university tennis, from BUCS Play (bucs.playwaze.com).
 *
 * BUCS tennis is played as team ties: two university teams, six rubbers, on
 * Wednesday afternoons from October to March. That makes it live content while
 * Irish club tennis is out of season.
 *
 * How it maps onto CourtCall:
 *   - one tournament per region ("BUCS Tennis 26-27 · Scottish")
 *   - one draw (event) per league ("Men's Tier 1"), format 'team_tie'
 *   - one round per match day ("Wed 27 Jan"), closing at that day's first start
 *   - one match per tie, team v team; result "4-2" home first, a 3-3 is a draw,
 *     and a walkover (BUCS doesn't say who was given it) counts for nobody
 *   - the knockout cups go in one more tournament ("BUCS Tennis 26-27 · Cups"):
 *     a draw per cup, format 'team_ko' (pick who goes through, no draw, no score),
 *     a round per cup round; byes stay in so the bracket lines up
 *
 * The pages are public. Each import is one request for the season's list of
 * competitions plus one per league and one per cup, spaced out (a minute or two).
 */
const { parseCompetitionList, parseFixtureList, parseKnockout } = require('./playwaze-parse');
const { mergeEventDraw } = require('./draw-merge');
const { DRAW } = require('./ratings');

const BASE = 'https://bucs.playwaze.com';
const CIRCUIT_ID = 'bucs-tennis';
// The 2026-27 season. Each season is a new BUCS Play "community"; set the next
// one from the Admin Panel (paste any BUCS tennis page address from that season).
const DEFAULT_COMMUNITY = { slug: 'bucs-tennis-26-27', id: '93135rbx5l9uh' };
const REGIONS = ['Midlands', 'Northern', 'Scottish', 'South Eastern', 'Western'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DEFAULT_START = '12:00'; // when a tie has no start time yet

const delay = (ms) => new Promise(r => setTimeout(r, ms));

/** "https://bucs.playwaze.com/bucs-tennis-26-27/93135rbx5l9uh/…" -> { slug, id } */
function parseCommunityUrl(url) {
  const m = String(url || '').trim().match(/^https:\/\/bucs\.playwaze\.com\/(bucs-tennis-[a-z0-9-]+)\/([a-z0-9]{6,20})(?:[/?#]|$)/i);
  return m ? { slug: m[1].toLowerCase(), id: m[2].toLowerCase() } : null;
}

// "bucs-tennis-26-27" -> "2627", for ids; "26-27" for names.
const seasonOf = (slug) => (slug.match(/(\d{2})-(\d{2})$/) || []).slice(1);

/** "Men's Scottish Tier 1" -> { region: 'Scottish', event: "Men's Tier 1" } */
function splitLeagueName(name) {
  const premier = name.match(/^(Men's|Women's)\s+Premier\s*\((.+)\)$/);
  if (premier) return { region: 'Premier', event: `${premier[1]} ${premier[2]}` };
  for (const region of REGIONS) {
    const m = name.match(new RegExp(`^(Men's|Women's)\\s+${region}\\s+(.+)$`));
    if (m) return { region, event: `${m[1]} ${m[2]}` };
  }
  return { region: 'Other', event: name };
}

function dayName(date) {
  const d = new Date(`${date}T12:00:00Z`);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

const monthYear = (date) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;

function tieToMatch(tie, order) {
  const match = {
    id: `bucs-${(tie.id.match(/(\d+)/) || [])[1] || tie.id.replace(/[^a-z0-9]/gi, '')}`,
    player1_name: tie.home,
    player2_name: tie.away,
    order,
    status: 'upcoming',
    scheduled_time: tie.date && tie.time ? `${tie.date}T${tie.time}` : null,
  };
  if (tie.status === 'walkover') {
    Object.assign(match, { status: 'completed', winner_name: null, score: 'W/O' });
  } else if (tie.status === 'completed') {
    const h = tie.home_score, a = tie.away_score;
    Object.assign(match, { status: 'completed', score: `${h}-${a}`, winner_name: h > a ? tie.home : a > h ? tie.away : DRAW });
  }
  return match;
}

/** A cup as a CourtCall knockout draw: its own rounds, picks closing at each round's first start. */
function cupDraw({ tournamentId, eventId, cup }) {
  const placeholder = (name) => name || 'TBD';
  const rounds = cup.rounds.map((r) => {
    const starts = r.ties.filter(t => t.date && t.status !== 'bye')
      .map(t => `${t.date}T${t.time || DEFAULT_START}`).sort();
    const deadline = starts[0] || (r.play_by ? `${r.play_by}T${DEFAULT_START}` : null);
    return {
      id: `${eventId}-r${r.number}`,
      name: r.name,
      order: r.number,
      deadline,
      matches: r.ties.map((t, j) => {
        const key = String(t.id).split('/').pop().replace(/[^a-z0-9-]/gi, '');
        const match = {
          id: `bucs-ko-${key}`,
          player1_name: t.status === 'bye' && !t.home ? 'Bye' : placeholder(t.home),
          player2_name: t.status === 'bye' && !t.away ? 'Bye' : placeholder(t.away),
          order: j + 1,
          status: 'upcoming',
          scheduled_time: t.date && t.time ? `${t.date}T${t.time}` : null,
        };
        if (t.status === 'bye') Object.assign(match, { status: 'completed', winner_name: t.winner, score: 'Bye' });
        else if (t.status === 'walkover') Object.assign(match, { status: 'completed', winner_name: t.winner, score: 'W/O' });
        else if (t.status === 'completed') {
          Object.assign(match, { status: 'completed', winner_name: t.winner,
            score: t.home_score != null && t.away_score != null ? `${t.home_score}-${t.away_score}` : null });
        }
        return match;
      }),
    };
  });
  const firstRound = cup.rounds[0] ? cup.rounds[0].ties.length : 0;
  return { tournamentId, eventId, eventName: cup.name, eventCode: cup.name, drawSize: firstRound * 2, format: 'team_ko', rounds };
}

/** One league's ties as a CourtCall draw: a round per match day. */
function leagueDraw({ tournamentId, eventId, eventName, ties }) {
  const byDate = new Map();
  for (const t of ties.filter(x => x.date).sort((x, y) => (x.date + (x.time || '')).localeCompare(y.date + (y.time || '')))) {
    if (!byDate.has(t.date)) byDate.set(t.date, []);
    byDate.get(t.date).push(t);
  }
  const rounds = [...byDate.entries()].map(([date, dayTies], i) => {
    const first = dayTies.map(t => t.time).filter(Boolean).sort()[0] || DEFAULT_START;
    return {
      id: `${eventId}-${date}`,
      name: dayName(date),
      order: i + 1,
      deadline: `${date}T${first}`, // UK time; picks also close at each tie's own start
      matches: dayTies.map((t, j) => tieToMatch(t, j + 1)),
    };
  });
  return { tournamentId, eventId, eventName, eventCode: eventName, drawSize: ties.length, format: 'team_tie', rounds };
}

function configuredCommunity(db) {
  try {
    const row = db.prepare('SELECT data_source_config FROM circuits WHERE id = ?').get(CIRCUIT_ID);
    const cfg = row && row.data_source_config ? JSON.parse(row.data_source_config) : {};
    if (cfg.communitySlug && cfg.communityId) return { slug: cfg.communitySlug, id: cfg.communityId };
  } catch { /* fall through */ }
  return DEFAULT_COMMUNITY;
}

function setCommunity(db, community) {
  const row = db.prepare('SELECT data_source_config FROM circuits WHERE id = ?').get(CIRCUIT_ID);
  if (!row) throw new Error('The BUCS circuit is missing');
  let cfg = {};
  try { cfg = JSON.parse(row.data_source_config || '{}'); } catch { /* replace it */ }
  cfg.communitySlug = community.slug;
  cfg.communityId = community.id;
  db.prepare('UPDATE circuits SET data_source_config = ? WHERE id = ?').run(JSON.stringify(cfg), CIRCUIT_ID);
}

/**
 * Fetch the season and merge it in. Re-running is safe: results and times
 * update, picks are never touched (see draw-merge.js).
 * @param post (url, form) => Promise<html>; defaults to the scraper's safe POST
 */
async function importBucsSeason(db, { community = configuredCommunity(db), post, get, pause = 1500, onProgress } = {}) {
  post = post || require('./scraper').postForm;
  get = get || ((url) => require('./scraper').fetchPage(url));
  const root = `${BASE}/${community.slug}/${community.id}`;
  const [yy1, yy2] = seasonOf(community.slug);
  const tag = yy1 ? `${yy1}${yy2}` : community.id;
  const seasonName = yy1 ? `BUCS Tennis ${yy1}-${yy2}` : 'BUCS Tennis';

  const listHtml = await post(`${root}/home-getapageofwhatsonforuserforcommunity?CommunityId=${community.id}`, {
    page: '1', pageSize: '200', pageOnly: 'true', type: '', search: '', embedded: '', 'card-status': 'Active',
  });
  const competitions = parseCompetitionList(listHtml);
  const leagues = competitions.filter(c => c.type === 'League');
  const cups = competitions.filter(c => c.type === 'Tournament');
  if (!leagues.length) throw new Error(`No leagues found for ${community.slug}. Is the season address right?`);

  const regions = new Map();
  const errors = [];
  let ties = 0;
  for (const [i, league] of leagues.entries()) {
    if (i > 0 && pause) await delay(pause);
    try {
      const html = await post(`${root}/fixture-fixturelist`, {
        page: '1', pageSize: '1024', 'request[BaseCommunityId]': community.id,
        'request[CompetitionIds][]': league.id, isDashboard: '',
      });
      const leagueTies = parseFixtureList(html);
      const { region, event } = splitLeagueName(league.name);
      if (!regions.has(region)) regions.set(region, []);
      regions.get(region).push({ league, event, ties: leagueTies });
      ties += leagueTies.length;
    } catch (e) {
      errors.push(`${league.name}: ${e.message}`);
    }
    onProgress?.({ done: i + 1, total: leagues.length + cups.length, league: league.name });
  }

  const cupDraws = [];
  for (const [i, comp] of cups.entries()) {
    if (pause) await delay(pause);
    try {
      const cup = parseKnockout(await get(`${root}/tournament-display/tournaments/${comp.key}`));
      if (!cup || !cup.rounds.length) throw new Error('no draw on the page');
      cupDraws.push({ comp, cup: { ...cup, name: comp.name || cup.name } });
    } catch (e) {
      errors.push(`${comp.name}: ${e.message}`);
    }
    onProgress?.({ done: leagues.length + i + 1, total: leagues.length + cups.length, league: comp.name });
  }

  for (const [region, regionLeagues] of regions) {
    const all = regionLeagues.flatMap(l => l.ties).filter(t => t.date).map(t => t.date).sort();
    if (!all.length) continue;
    const anyLeft = regionLeagues.some(l => l.ties.some(t => t.status === 'upcoming'));
    const anyPlayed = regionLeagues.some(l => l.ties.some(t => t.status !== 'upcoming'));
    const tournamentId = `bucs-${tag}-${region.toLowerCase().replace(/[^a-z]+/g, '-')}`;
    const dates = `${monthYear(all[0])} – ${monthYear(all[all.length - 1])}`;
    const status = !anyLeft ? 'completed' : anyPlayed ? 'active' : 'upcoming';
    db.prepare(`
      INSERT INTO tournaments (id, name, club, province, dates, start_date, surface, status, circuit_id)
      VALUES (?, ?, 'BUCS', 'UK', ?, ?, 'Team', ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, dates = excluded.dates,
        start_date = excluded.start_date, status = excluded.status
    `).run(tournamentId, `${seasonName} · ${region}`, dates, all[0], status, CIRCUIT_ID);

    // Men's leagues first, then women's, each by tier.
    regionLeagues.sort((a, b) => a.event.localeCompare(b.event, 'en', { numeric: true }));
    for (const { league, event, ties: leagueTies } of regionLeagues) {
      const eventId = `bucs-${tag}-${league.key}`;
      mergeEventDraw(db, leagueDraw({ tournamentId, eventId, eventName: event, ties: leagueTies }));
      // A tie moved to another day leaves its old match day empty.
      db.prepare('DELETE FROM rounds WHERE event_id = ? AND id NOT IN (SELECT DISTINCT round_id FROM matches WHERE round_id IS NOT NULL)').run(eventId);
    }
  }
  if (cupDraws.length) {
    const tournamentId = `bucs-${tag}-cups`;
    const dates = cupDraws.flatMap(d => d.cup.rounds.flatMap(r => r.ties.map(t => t.date))).filter(Boolean).sort();
    const cupTies = cupDraws.flatMap(d => d.cup.rounds.flatMap(r => r.ties)).filter(t => t.status !== 'bye');
    const anyLeft = cupTies.some(t => t.status === 'upcoming');
    const anyPlayed = cupTies.some(t => t.status !== 'upcoming');
    db.prepare(`
      INSERT INTO tournaments (id, name, club, province, dates, start_date, surface, status, circuit_id)
      VALUES (?, ?, 'BUCS', 'UK', ?, ?, 'Team', ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, dates = excluded.dates,
        start_date = excluded.start_date, status = excluded.status
    `).run(tournamentId, `${seasonName} · Cups`, dates.length ? `${monthYear(dates[0])} – ${monthYear(dates[dates.length - 1])}` : seasonName,
      dates[0] || null, !anyLeft ? 'completed' : anyPlayed ? 'active' : 'upcoming', CIRCUIT_ID);
    cupDraws.sort((a, b) => a.cup.name.localeCompare(b.cup.name));
    for (const { comp, cup } of cupDraws) {
      mergeEventDraw(db, cupDraw({ tournamentId, eventId: `bucs-${tag}-${comp.key}`, cup }));
    }
  }

  return { community, leagues: leagues.length, cups: cupDraws.length, regions: regions.size, ties, errors };
}

// ─── Background runs ─────────────────────────────────────────────────

const STATUS_KEY = 'bucs-import';

function getStatus(db) {
  try {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(STATUS_KEY);
    return row ? JSON.parse(row.value) : {};
  } catch { return {}; }
}

function setStatus(db, patch) {
  try {
    db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(STATUS_KEY, JSON.stringify({ ...getStatus(db), ...patch }));
  } catch { /* no app_settings table in a bare test db */ }
}

let running = null;
function startImport(db, opts = {}) {
  if (running) return running;
  setStatus(db, { state: 'running', started_at: new Date().toISOString(), progress: null, error: null });
  running = importBucsSeason(db, { ...opts, onProgress: (p) => setStatus(db, { progress: p }) })
    .then((summary) => {
      setStatus(db, { state: 'done', finished_at: new Date().toISOString(), summary, progress: null });
      console.log(`🎓 BUCS import: ${summary.ties} ties in ${summary.leagues} leagues, ${summary.cups} cups${summary.errors.length ? `, ${summary.errors.length} failed` : ''}`);
      return summary;
    })
    .catch((e) => {
      setStatus(db, { state: 'failed', finished_at: new Date().toISOString(), error: e.message, progress: null });
      console.error('BUCS import failed:', e.message);
    })
    .finally(() => { running = null; });
  return running;
}

/** Every 6 hours while the season has ties left (results come in on Wednesday evenings). */
function startBucsSchedule(db) {
  if (process.env.BUCS_IMPORT === 'off') return;
  const run = () => {
    const live = db.prepare("SELECT COUNT(*) n FROM tournaments WHERE circuit_id = ? AND status != 'completed'").get(CIRCUIT_ID).n;
    const last = getStatus(db).finished_at;
    // Before anything is imported, or while there's a season in progress.
    if (live === 0 && last) return;
    startImport(db);
  };
  setTimeout(run, 3 * 60 * 1000).unref();
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}

module.exports = {
  importBucsSeason, startImport, startBucsSchedule, getStatus,
  configuredCommunity, setCommunity, parseCommunityUrl, splitLeagueName, DEFAULT_COMMUNITY,
};
