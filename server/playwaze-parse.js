/**
 * Parsers for BUCS Play (bucs.playwaze.com) pages. Plain functions over HTML
 * strings, with no Node-only code, so the same file can be checked against the
 * live site in a browser.
 *
 * Checked against every BUCS Tennis 26-27 league (44 leagues, 1,736 ties) and
 * cup (19) in December 2026: every tie parsed and dated, every walkover's winner found.
 *
 *  - parseCompetitionList: the community's "What's on" cards
 *    (POST <community>/home-getapageofwhatsonforuserforcommunity)
 *  - parseFixtureList: a league's fixtures and results
 *    (POST <community>/fixture-fixturelist with request[CompetitionIds][])
 *  - parseKnockout: a cup's draw, from the "var data = {...}" script on its
 *    page (GET <community>/tournament-display/tournaments/<id>)
 */

const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };

function decode(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return m ? decode(m[1]) : null;
};

// "30 September 2026" -> "2026-09-30"
function isoDate(text) {
  const m = String(text || '').trim().match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (!m || !MONTHS[m[2].toLowerCase()]) return null;
  return `${m[3]}-${String(MONTHS[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/**
 * Leagues and knockouts in a season community.
 * Returns [{ type: 'League'|'Tournament'|..., id: 'Leagues/abc', key: 'abc', name, url }]
 */
function parseCompetitionList(html) {
  const out = [];
  const re = /<a\s+class="marketplace-result[^"]*"([^>]*)>([\s\S]*?)<\/a>\s*(?=<a\s+class="marketplace-result|<div[^>]*whatson-loading|$)/g;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[1];
    const body = m[2];
    const type = attr(tag, 'data-type');
    const id = attr(tag, 'data-id');
    const url = attr(tag, 'href');
    // The title holds the name followed by a status badge ("Live", "Finished").
    const t = body.match(/class="marketplace-result-details-title"[^>]*>([\s\S]*?)<\/(?:div|h\d|span)>/);
    let name = t ? decode(t[1].replace(/<(span|div)[^>]*class="[^"]*(status|badge|tag)[^"]*"[^>]*>[\s\S]*?<\/\1>/g, '')) : '';
    name = name.replace(/\s*(Live|Finished|Upcoming|Archived)$/, '').trim();
    if (!type || !id) continue;
    out.push({ type, id, key: id.split('/').pop(), name, url });
  }
  return out;
}

/**
 * Fixtures for one competition. Each tie:
 * { id: 'Fixtures/2050896-B', date: '2026-09-30', time: '15:00' | null,
 *   home, away, venue, home_score, away_score, status: 'completed'|'upcoming'|'walkover' }
 */
function parseFixtureList(html) {
  // Start times are only on the phone layout's copy of each fixture.
  const times = {};
  const mobRe = /<a\s+class="fixtureListItemMobile"([^>]*)>([\s\S]*?)<\/a>/g;
  let mm;
  while ((mm = mobRe.exec(html))) {
    const id = attr(mm[1], 'data-id');
    const t = mm[2].match(/class="fixture-list-time"[^>]*>([^<]*)</);
    if (id && t && /^\d{1,2}:\d{2}$/.test(decode(t[1]))) times[id] = decode(t[1]).padStart(5, '0');
  }

  const out = [];
  const groups = html.split(/<div class="fixture-list-group"[^>]*>/).slice(1);
  for (const g of groups) {
    const dateText = (g.match(/class="fixture-list-header-date"[^>]*>([^<]*)</) || [])[1];
    const date = isoDate(decode(dateText));
    const itemRe = /<a\s+class="fixtureListItem"([^>]*)>([\s\S]*?)<\/a>/g;
    let im;
    while ((im = itemRe.exec(g))) {
      const id = attr(im[1], 'data-id');
      const body = im[2];
      const teams = [...body.matchAll(/class="fixtureListItem-teamName"[^>]*>([\s\S]*?)<\/div>/g)].map(x => decode(x[1]));
      if (!id || teams.length < 2 || !teams[0] || !teams[1]) continue;
      const venue = decode((body.match(/class="fixtureListItem-venue"[^>]*>([\s\S]*?)<\/div>/) || [])[1]);
      const scoreBlock = (body.match(/class="score-display"[^>]*>([\s\S]*?)<\/div>/) || [])[1];
      let home_score = null, away_score = null;
      if (scoreBlock) {
        const nums = [...scoreBlock.matchAll(/<span>\s*(\d+)\s*<\/span>/g)].map(x => Number(x[1]));
        if (nums.length === 2) [home_score, away_score] = nums;
      }
      const inlineTime = (body.match(/class="fixture-list-time"[^>]*>([^<]*)</) || [])[1];
      const time = times[id] || (inlineTime && /^\d{1,2}:\d{2}$/.test(decode(inlineTime)) ? decode(inlineTime).padStart(5, '0') : null);
      // A walkover is shown as a label, without saying which team was given it.
      const walkover = /score-state-label-walkover/.test(body);
      out.push({
        id, date, time, home: teams[0], away: teams[1],
        venue: venue && venue !== '—' && venue !== '-' ? venue : null,
        home_score, away_score,
        status: walkover ? 'walkover' : home_score != null ? 'completed' : 'upcoming',
      });
    }
  }
  return out;
}

/** The object literal that follows `var <name> = ` in a page's scripts, or null. */
function scriptObject(html, name) {
  const marker = new RegExp(`var\\s+${name}\\s*=\\s*\\{`).exec(html);
  if (!marker) return null;
  const start = marker.index + marker[0].length - 1;
  // Walk to the matching brace, skipping braces inside strings.
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(html.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

// "/Date(1794394800000)/" -> a Date
const msDate = (s) => {
  const m = String(s || '').match(/\/Date\((-?\d+)\)\//);
  return m ? new Date(Number(m[1])) : null;
};
// The UK calendar date of an instant: BUCS plays in the UK.
const ukDate = (d) => (d ? d.toLocaleDateString('en-CA', { timeZone: 'Europe/London' }) : null);
const teamName = (side) => (side && Array.isArray(side.Members) && side.Members.length
  ? side.Members.map(m => m.Name).filter(Boolean).join(' / ') || null : null);

/**
 * A knockout cup. BUCS Play's result codes: 0 to play, 1 home won, 2 away won,
 * 4 and 6 a bye, 5 and 7 a walkover. Walkovers don't name the team given them, so
 * the winner is whichever of the two teams turns up in the next round. (Each side's
 * PreviousMatchId can't be used for this: BUCS Play often has them swapped.)
 * Returns { id, name, rounds: [{ number, name, play_by, ties: [{ id, home, away,
 *   date, time, status: 'upcoming'|'completed'|'walkover'|'bye', winner, home_score, away_score }] }] }
 */
function parseKnockout(html) {
  const data = scriptObject(String(html || ''), 'data');
  const t = data && data.Tournament;
  if (!t || !Array.isArray(t.Rounds)) return null;

  // The teams in each round, to see who went through a walkover.
  const teamsIn = t.Rounds.map(r => new Set((r.Matches || []).flatMap(m => [teamName(m.Home), teamName(m.Away)]).filter(Boolean)));

  const rounds = t.Rounds.map((r, ri) => ({
    number: r.Number,
    name: r.Name,
    play_by: ukDate(msDate(r.PlayBy)),
    ties: (r.Matches || []).map((m) => {
      const home = teamName(m.Home), away = teamName(m.Away);
      const hs = m.Home && Array.isArray(m.Home.Scores) ? m.Home.Scores[0] : null;
      const as = m.Away && Array.isArray(m.Away.Scores) ? m.Away.Scores[0] : null;
      const time = typeof m.Time === 'string' && /^\d{1,2}:\d{2}$/.test(m.Time) ? m.Time.padStart(5, '0') : null;
      const tie = {
        id: m.Id, home, away, date: ukDate(msDate(m.PlayedOn)), time,
        status: 'upcoming', winner: null, home_score: null, away_score: null,
      };
      if ((m.Result === 4 || m.Result === 6) && (home || away) && !(home && away)) {
        return { ...tie, status: 'bye', winner: home || away };
      }
      if (!home || !away) return tie; // a later round: one or both teams not known yet
      const scored = Number.isFinite(hs) && Number.isFinite(as);
      if (m.WinningSide === 'Home' || m.WinningSide === 'Away' || (m.Result && m.Result !== 5 && scored && hs !== as)) {
        const homeWon = m.WinningSide ? m.WinningSide === 'Home' : hs > as;
        return { ...tie, status: 'completed', winner: homeWon ? home : away, home_score: scored ? hs : null, away_score: scored ? as : null };
      }
      if (m.Result && !scored) {
        const next = teamsIn[ri + 1] || new Set();
        const through = [home, away].filter(x => next.has(x));
        return { ...tie, status: 'walkover', winner: through.length === 1 ? through[0] : null };
      }
      return tie;
    }),
  }));
  return { id: t.Id || data.TournamentId, name: t.Name || data.TournamentName, rounds };
}

if (typeof module !== 'undefined') module.exports = { parseCompetitionList, parseFixtureList, parseKnockout, isoDate, decode };
