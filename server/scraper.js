/**
 * CourtCall — TournamentSoftware.com Scraper
 *
 * Scrapes ti.tournamentsoftware.com for Tennis Ireland tournament data.
 * Designed to be polite: rate-limited, cached, and minimal requests.
 *
 * URL patterns discovered from existing open-source scrapers:
 *   Tournament page:  https://ti.tournamentsoftware.com/tournament/{GUID}
 *   Draw page:        https://ti.tournamentsoftware.com/sport/draws.aspx?id={GUID}&draw={DRAW_ID}
 *   Player page:      https://ti.tournamentsoftware.com/sport/player.aspx?id={GUID}&player={PLAYER_ID}
 *
 * The HTML structure uses tables for draws with player names in <a> tags
 * that link to player.aspx pages. Seeds appear in parentheses after names.
 * Match scores appear in table cells adjacent to player names.
 */

const https = require('https');
const http = require('http');
const { getDb } = require('./db');
const { nanoid } = require('nanoid');

// ─── Configuration ────────────────────────────────────────────────────
const BASE_URL = 'https://ti.tournamentsoftware.com';
const USER_AGENT = 'CourtCall/1.0 (Irish Tennis Predictions App; contact@courtcall.ie)';
const REQUEST_DELAY_MS = 2000; // 2 seconds between requests — be polite
const GDPR_COOKIE = 'st=l=1033&exp=99999&c=1';

// ─── HTTP Helper ──────────────────────────────────────────────────────
// The scraper only ever talks to these sites. Checked on every request and
// every redirect, so a page can't bounce the server to an internal address.
const ALLOWED_HOSTS = ['tournamentsoftware.com', 'playwaze.com'];
const MAX_REDIRECTS = 5;
const MAX_BYTES = 5 * 1024 * 1024;
const GUID_RE = /^[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}$/i;

function assertAllowedUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`Fetch not allowed: invalid URL`); }
  const host = u.hostname.toLowerCase();
  const ok = (u.protocol === 'https:' || u.protocol === 'http:')
    && ALLOWED_HOSTS.some(h => host === h || host.endsWith(`.${h}`));
  if (!ok) throw new Error(`Fetch not allowed: ${host}`);
  return u;
}

const isTournamentGuid = (v) => typeof v === 'string' && GUID_RE.test(v);

function fetchPage(url, extraHeaders = {}, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try { parsedUrl = assertAllowedUrl(url); } catch (e) { return reject(e); }
    const client = parsedUrl.protocol === 'https:' ? https : http;

    const options = {
      hostname: parsedUrl.hostname,
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        'Cookie': GDPR_COOKIE,
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-GB,en;q=0.9',
        ...extraHeaders,
      },
    };

    const req = client.request(options, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error(`Too many redirects for ${url}`));
        const redirectUrl = new URL(res.headers.location, parsedUrl).toString();
        return resolve(fetchPage(redirectUrl, extraHeaders, redirectsLeft - 1));
      }

      let data = '';
      let bytes = 0;
      res.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) { req.destroy(); return reject(new Error(`Response too large for ${url}`)); }
        data += chunk;
      });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        } else {
          resolve(data);
        }
      });
    });

    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('Request timeout')); });
    req.end();
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Same limits as fetchPage: allowed hosts only, capped size, no redirects followed.
function postForm(url, formData) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try { parsedUrl = assertAllowedUrl(url); } catch (e) { return reject(e); }
    const body = Object.entries(formData)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');

    const options = {
      hostname: parsedUrl.hostname,
      path: parsedUrl.pathname + parsedUrl.search,
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        'Cookie': GDPR_COOKIE,
        'Accept': 'text/html,*/*',
        'Accept-Language': 'en-GB,en;q=0.9',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
        'X-Requested-With': 'XMLHttpRequest',
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      let bytes = 0;
      res.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) { req.destroy(); return reject(new Error(`Response too large for ${url}`)); }
        data += chunk;
      });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode} for POST ${url}`));
        } else {
          resolve(data);
        }
      });
    });

    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('Request timeout')); });
    req.write(body);
    req.end();
  });
}

// ─── HTML Parsing (regex against tournamentsoftware.com's known HTML structure) ─

/**
 * Parse tournament list page to find Tennis Ireland tournaments.
 */
function parseTournamentList(html) {
  const tournaments = [];

  // TI search results use: href="/sport/tournament?id=GUID" title="Name"
  // Both attributes appear on the same <a class="media__link"> tag
  const searchRegex = /href="\/sport\/tournament\?id=([A-F0-9-]{36})"[^>]*title="([^"]+)"/gi;
  let match;
  while ((match = searchRegex.exec(html)) !== null) {
    const guid = match[1];
    const name = decodeHTMLEntities(match[2].trim());
    if (!name || tournaments.find(t => t.guid === guid)) continue;

    const following = html.slice(match.index, match.index + 800);
    const locMatch = following.match(/icon-marker[\s\S]{1,300}?nav-link__value[^>]*>\s*([^<]+?)\s*<\/span>/);
    const location = locMatch ? decodeHTMLEntities(locMatch[1].trim()) : null;

    // Dates appear as M/D/YYYY or M/D/YYYY - M/D/YYYY
    // The listing carries machine-readable dates: <time datetime="2026-08-08 00:00">
    const item = html.slice(match.index, match.index + 4000).split('class="list__item"')[0];
    const times = [...item.matchAll(/<time datetime="(\d{4}-\d{2}-\d{2})/g)].map(t => t[1]);
    const start_date = times[0] || null;
    const end_date = times[1] || times[0] || null;
    tournaments.push({ guid, name, location, start_date, end_date });
  }

  // Fallback: /tournament/{GUID} pattern used on some older TI pages
  const legacyRegex = /href="\/tournament\/([A-F0-9-]{36})"[^>]*>([^<]{5,80})</gi;
  while ((match = legacyRegex.exec(html)) !== null) {
    const guid = match[1];
    const name = decodeHTMLEntities(match[2].trim());
    if (name && !tournaments.find(t => t.guid === guid)) {
      tournaments.push({ guid, name, location: null });
    }
  }

  return tournaments;
}

/**
 * Infer a circuit ID from a TI location string like "Club Name | Dublin"
 * or "Club Name | BELFAST, Northern Ireland".
 *
 * Strategy: only keyword-match on the CITY part (after the | separator).
 * Matching the full string causes false positives e.g. "TENNIS" contains
 * "ENNIS" (a Munster city), so every "Tennis Club" would match Munster.
 * As a fallback, also check the full string for province-level markers
 * that can't be substrings of club names (e.g. "NORTHERN IRELAND").
 */
function inferCircuitFromLocation(location) {
  if (!location) return null;

  // Extract city portion (after the last |), otherwise use full string
  const parts = location.split('|');
  const city = (parts[parts.length - 1] || location).trim().toUpperCase();
  const full = location.toUpperCase();

  // Province-level markers checked against full string (safe — can't be club name substrings)
  if (full.includes('NORTHERN IRELAND')) return 'ti-ulster';
  if (full.includes('REPUBLIC OF IRELAND')) return null; // too vague, fall through to city

  // Ulster — NI cities/towns checked against city portion only
  const ulsterCities = [
    'BELFAST', 'LISBURN', 'ANTRIM', 'BALLYMENA', 'BALLYCLARE', 'CARRICKFERGUS',
    'NEWTOWNABBEY', 'LARNE', 'ARMAGH', 'NEWRY', 'BANBRIDGE', 'DUNGANNON',
    'COOKSTOWN', 'MAGHERAFELT', 'STRABANE', 'DERRY', 'LONDONDERRY', 'COLERAINE',
    'LIMAVADY', 'OMAGH', 'ENNISKILLEN', 'FERMANAGH', 'DOWNPATRICK', 'BANGOR',
    'NEWTOWNARDS', 'HOLYWOOD', 'HILLSBOROUGH', 'COMBER', 'BALLYNAHINCH',
    'DROMORE', 'BALLYCASTLE', 'PORTRUSH', 'PORTSTEWART', 'CASTLEDERG',
    'TYRONE', 'FERMANAGH',
  ];
  if (ulsterCities.some(k => city.includes(k))) return 'ti-ulster';

  // Leinster — Dublin & surrounding counties
  const leinsterCities = [
    'DUBLIN', 'WICKLOW', 'KILDARE', 'MEATH', 'LOUTH', 'WEXFORD',
    'KILKENNY', 'CARLOW', 'LAOIS', 'OFFALY', 'WESTMEATH', 'LONGFORD',
    'BRAY', 'GREYSTONES', 'DROGHEDA', 'DUNDALK', 'NAAS', 'NAVAN',
    'PORTLAOISE', 'MULLINGAR', 'ATHLONE', 'ARKLOW', 'GOREY',
    'DONABATE', 'SWORDS', 'MALAHIDE', 'CLONTARF', 'RATHMINES',
    'BLACKROCK', 'DUNTRY', 'CELBRIDGE', 'MAYNOOTH', 'NEWBRIDGE',
  ];
  if (leinsterCities.some(k => city.includes(k))) return 'ti-leinster';

  // Munster — Cork, Kerry, Limerick, Tipperary, Waterford, Clare
  const munsterCities = [
    'CORK', 'KERRY', 'LIMERICK', 'TIPPERARY', 'WATERFORD', 'CLARE',
    'CASHEL', 'CLONMEL', 'DUNGARVAN', 'TRALEE', 'KILLARNEY',
    'ENNIS', 'NENAGH', 'THURLES', 'KILRUSH', 'YOUGHAL', 'COBH',
    'MALLOW', 'BANTRY', 'SKIBBEREEN',
  ];
  if (munsterCities.some(k => city.includes(k))) return 'ti-munster';

  // Connacht
  const connachtCities = [
    'GALWAY', 'MAYO', 'SLIGO', 'ROSCOMMON', 'LEITRIM',
    'CASTLEBAR', 'BALLINA', 'TUAM', 'BALLINASLOE',
  ];
  if (connachtCities.some(k => city.includes(k))) return null; // no connacht circuit yet

  return null;
}

/**
 * Parse the TI draws landing page (/sport/draws.aspx?id=GUID) to find individual
 * draw event links. Each link is: draw.aspx?id=GUID&draw=N with the event name
 * as link text.
 */
function parseTournamentPage(html, tournamentGuid) {
  const events = [];

  // Draws landing page links: draw.aspx?id=GUID&draw=N (relative URL, singular draw.aspx)
  // Also handles &amp; encoding
  const drawRegex = /href="draw\.aspx\?id=([A-F0-9-]+)&(?:amp;)?draw=(\d+)"[^>]*class="nowrap">([^<]+)/gi;
  let match;
  while ((match = drawRegex.exec(html)) !== null) {
    const guid = match[1];
    const drawId = match[2];
    const eventName = decodeHTMLEntities(match[3].trim());
    if (!events.find(e => e.drawId === drawId)) {
      events.push({ tournamentGuid: guid || tournamentGuid, drawId, name: eventName });
    }
  }

  const meta = {};
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  if (titleMatch) meta.title = decodeHTMLEntities(titleMatch[1].trim());

  return { events, meta };
}

/**
 * Parse the AJAX draw content returned by:
 *   GET /tournament/{GUID}/Draw/{drawId}/GetMatchesContent?tabindex=1
 *
 * Each match is a <li class="match-group__item" id="match_{N}"> block containing:
 * - Round name in <span title="ROUND NAME" class="nav-link">
 * - Two <div class="match__row [has-won]"> blocks (winner has "has-won")
 * - Player name in <span class="nav-link__value">NAME</span> inside a player link or span
 * - Score in <div class="match__result"> as <ul class="points"> blocks per set
 */
function parseDrawPage(html) {
  const matches = [];

  // Extract section header times with their positions in the HTML.
  // TI renders <h4 class="module-divider">Fri 17/04/2026 19:00</h4> (or with child elements)
  // before groups of scheduled matches. These apply to all match blocks that follow.
  const sectionTimes = [];
  const shRe = /<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/gi;
  let shm;
  while ((shm = shRe.exec(html)) !== null) {
    const text = shm[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const dt = parseSectionDateTime(text);
    if (dt) sectionTimes.push({ pos: shm.index, time: dt });
  }

  if (sectionTimes.length > 0) {
    console.log(`   🕐 tabindex=1 section headers: ${sectionTimes.map(s => s.time).join(', ')}`);
  }

  // Split on match blocks, tracking cumulative position so we can look up section times
  const SPLIT_TOKEN = '<li class="match-group__item"';
  const parts = html.split(SPLIT_TOKEN);
  let cumPos = parts[0].length; // position of first SPLIT_TOKEN in original HTML

  for (let i = 1; i < parts.length; i++) {
    const blockStart = cumPos;
    const block = parts[i];
    cumPos += SPLIT_TOKEN.length + block.length;

    // Find the most recent section time before this block's position
    let sectionTime = null;
    for (const st of sectionTimes) {
      if (st.pos < blockStart) sectionTime = st.time;
      else break;
    }
    // TI match ID
    const idM = block.match(/id="match_(\d+)"/);
    const tiMatchId = idM ? idM[1] : null;

    // Round name from title attribute on the nav-link span
    const roundM = block.match(/title="([^"]+)"\s+class="nav-link"/);
    const roundName = roundM ? decodeHTMLEntities(roundM[1].trim()) : 'Final';

    // Split on 'class="match__row ' (with trailing space) — this matches only the
    // two player rows ("match__row has-won" and "match__row ") and NOT the
    // sibling divs match__row-wrapper / match__row-title which use a hyphen.
    // Only read player rows: everything after match__result is scores, buttons ("H2H") and the footer.
    const rowsHtml = block.split('class="match__result"')[0];
    const rows = rowsHtml.split('class="match__row ').slice(1, 3); // player 1 and player 2
    const players = rows.map(row => {
      const isWinner = row.startsWith('has-won');
      const names = [...row.matchAll(/nav-link__value">([^<]+)<\/span>/g)]
        .map(n => decodeHTMLEntities(n[1].trim())).filter(Boolean);
      const seeds = names.map(n => (n.match(/\[(\d+)\]\s*$/) || [])[1]).filter(Boolean).map(Number);
      // Doubles teams list both partners
      const name = names.length ? names.map(cleanPlayerName).join(' / ') : 'TBD';
      return { name, isWinner, seed: seeds.length ? Math.min(...seeds) : null };
    });

    if (players.length < 2) continue;
    if (players[0].name === 'Bye' && players[1].name === 'Bye') continue;

    // Score: each set is a <ul class="points"> with two <li class="points__cell"> values
    const resultM = block.match(/class="match__result">([\s\S]*?)(?:<div class="match__btn"|<\/div>\s*<\/div>\s*<\/li>)/);
    let score = null;
    let sets_played = null;
    if (resultM) {
      const setBlocks = [...resultM[1].matchAll(/<ul class="points">([\s\S]*?)<\/ul>/g)];
      const setScores = setBlocks.map(s => {
        const cells = [...s[1].matchAll(/points__cell[^>]*>\s*(\d+)/g)].map(c => c[1]);
        if (cells.length < 2) return null;
        // A third number in a set is the tiebreak score: 7-6(5)
        return cells.length >= 3 ? `${cells[0]}-${cells[1]}(${cells[2]})` : `${cells[0]}-${cells[1]}`;
      }).filter(Boolean);
      if (setScores.length > 0) {
        score = setScores.join(' ');
        sets_played = setScores.length;
      }
    }

    const winner = players[0].isWinner ? players[0].name
      : players[1].isWinner ? players[1].name
      : null;

    // Scheduled time: try multiple formats TI uses
    let scheduled_time = null;

    // 1. ISO datetime attribute: datetime="2026-04-16T19:00" or datetime="2026-04-16T19:00:00"
    const isoM = block.match(/datetime="(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2})?"/);
    if (isoM) {
      scheduled_time = isoM[1];
    }

    // 2. "Thu 16/04/2026 19:00" — day name followed by DD/MM/YYYY HH:MM (TI schedule view)
    if (!scheduled_time) {
      const daySlashM = block.match(/(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\s+(\d{1,2})\/(\d{2})\/(\d{4})\s+(\d{2}:\d{2})/i);
      if (daySlashM) {
        const [, d, mo, yr, t] = daySlashM;
        scheduled_time = `${yr}-${mo}-${String(d).padStart(2, '0')}T${t}`;
      }
    }

    // 3. DD/MM/YYYY anywhere in the block, followed within 80 chars (including tags) by HH:MM
    if (!scheduled_time) {
      const slashM = block.match(/(\d{2})\/(\d{2})\/(\d{4})/);
      if (slashM) {
        const after = block.slice(slashM.index, slashM.index + 120);
        const timeM = after.match(/(\d{2}):(\d{2})(?!\d)/);
        if (timeM) {
          scheduled_time = `${slashM[3]}-${slashM[2]}-${slashM[1]}T${timeM[1]}:${timeM[2]}`;
        }
      }
    }

    // 4. Fall back to the section header time (h4.module-divider before this match group)
    if (!scheduled_time && sectionTime) {
      scheduled_time = sectionTime;
    }

    matches.push({
      tiMatchId,
      roundName,
      player1_name: players[0].name,
      player1_seed: players[0].seed,
      player2_name: players[1].name,
      player2_seed: players[1].seed,
      winner_name: winner,
      score,
      sets_played,
      scheduled_time,
      status: winner ? 'completed' : 'upcoming',
    });
  }

  return matches;
}

// ─── Helper Functions ─────────────────────────────────────────────────

/**
 * Parse a date+time from plain text extracted from a TI section header.
 * Handles D/MM/YYYY and M/D/YYYY, with an optional day name prefix.
 * Returns "YYYY-MM-DDTHH:MM" or null.
 */
function parseSectionDateTime(text) {
  const m = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})[^\d]*(\d{2}:\d{2})/);
  if (!m) return null;
  const a = parseInt(m[1], 10);
  const b = parseInt(m[2], 10);
  const yr = m[3];
  const t = m[4];
  let day, month;
  if (a > 12) {
    // First number can't be a month → D/MM/YYYY
    day = String(a).padStart(2, '0');
    month = String(b).padStart(2, '0');
  } else if (b > 12) {
    // Second number can't be a month → M/D/YYYY (US)
    day = String(b).padStart(2, '0');
    month = String(a).padStart(2, '0');
  } else {
    // Ambiguous — assume D/MM/YYYY (European; TI is Irish)
    day = String(a).padStart(2, '0');
    month = String(b).padStart(2, '0');
  }
  return `${yr}-${month}-${day}T${t}`;
}

/**
 * Convert "7:00 PM" / "10:00 AM" → "19:00" / "10:00" (24h).
 */
function parse12hTime(text) {
  const m = text.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = m[2];
  if (m[3].toUpperCase() === 'PM' && h !== 12) h += 12;
  if (m[3].toUpperCase() === 'AM' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${min}`;
}

/**
 * Parse the MatchesInDay AJAX response.
 * Populates scheduleByDraw: { drawId: { "p1|p2": "YYYY-MM-DDTHH:MM" } }
 */
function parseMatchSchedule(html, dateStr, scheduleByDraw) {
  const isoDate = `${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}`;

  // Collect time-header and match-item positions in document order
  const events = [];
  let m;

  const timeRe = /<h5[^>]*match-group__header[^>]*>([\s\S]*?)<\/h5>/gi;
  while ((m = timeRe.exec(html)) !== null) {
    const t = parse12hTime(m[1].replace(/<[^>]+>/g, '').trim());
    if (t) events.push({ type: 'time', pos: m.index, t });
  }

  const itemRe = /<li class="match-group__item"/gi;
  while ((m = itemRe.exec(html)) !== null) {
    events.push({ type: 'match', pos: m.index });
  }

  events.sort((a, b) => a.pos - b.pos);

  let currentTime = null;
  for (const ev of events) {
    if (ev.type === 'time') { currentTime = ev.t; continue; }
    if (!currentTime) continue;

    // Grab a window big enough to contain one match item (~3 KB)
    const snippet = html.slice(ev.pos, ev.pos + 3000);

    // Draw ID from the draw link in the match header
    const drawM = snippet.match(/draw\.aspx\?id=[^&"]+&(?:amp;)?draw=(\d+)/i);
    if (!drawM) continue;
    const drawId = drawM[1];

    // Player names: split on match__row, take first nav-link__value from each
    const rowBlocks = snippet.split('class="match__row ').slice(1, 3);
    const players = [];
    for (const rb of rowBlocks) {
      const nm = rb.match(/nav-link__value">([^<]+)</);
      if (nm) {
        const name = nm[1].replace(/\s*\[\d+\]/g, '').trim();
        if (name && name !== 'TBD' && name !== 'Bye') players.push(name);
      }
    }
    if (players.length < 2) continue;

    if (!scheduleByDraw[drawId]) scheduleByDraw[drawId] = {};
    scheduleByDraw[drawId][`${players[0]}|${players[1]}`] = `${isoDate}T${currentTime}`;
  }
}

/**
 * Fetch the tournament-wide match schedule from /Matches page.
 * Returns { drawId: { "player1|player2": "YYYY-MM-DDTHH:MM" } }
 */
async function fetchTournamentSchedule(tournamentGuid) {
  const scheduleByDraw = {};

  // 1. Load /Matches page to get available dates
  let matchesHtml;
  try {
    matchesHtml = await fetchPage(`${BASE_URL}/tournament/${tournamentGuid}/Matches`);
    await delay(REQUEST_DELAY_MS);
  } catch (err) {
    console.log(`   ⚠️  Schedule page unavailable: ${err.message}`);
    return scheduleByDraw;
  }

  // Parse date selector options from the <select id="Date"> element only.
  // Anchor on id="Date" and walk forward to </select> — the tag's attributes
  // contain literal '>' chars (in validator-regex values) that break [^>]*.
  const selectM = matchesHtml.match(/id="Date"[\s\S]*?<\/select>/i);
  const dateSelectHtml = selectM ? selectM[0] : '';
  const allDates = [...dateSelectHtml.matchAll(/<option value="(\d{8})"/g)].map(x => x[1]);
  if (allDates.length === 0) {
    console.log(`   ⚠️  No schedule dates found`);
    return scheduleByDraw;
  }

  // Limit to the next 21 days from today. Box leagues list hundreds of dates
  // that would hammer TI (rate-limiting knocks out subsequent tournaments).
  const today = new Date();
  const todayStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
  const horizon = new Date(today.getTime() + 21 * 24 * 60 * 60 * 1000);
  const horizonStr = `${horizon.getFullYear()}${String(horizon.getMonth() + 1).padStart(2, '0')}${String(horizon.getDate()).padStart(2, '0')}`;
  const dateOptions = allDates.filter(d => d >= todayStr && d <= horizonStr);
  if (dateOptions.length === 0) {
    console.log(`   📅 No upcoming schedule dates in next 21 days (${allDates.length} total, skipping)`);
    return scheduleByDraw;
  }
  console.log(`   📅 Fetching schedule for ${dateOptions.length} days (of ${allDates.length} total)...`);

  // 2. POST to MatchesInDay for each date, stop early if consistently empty
  const dayUrl = `${BASE_URL}/tournament/${tournamentGuid}/Matches/MatchesInDay`;
  let consecutiveEmpty = 0;
  for (const dateStr of dateOptions) {
    try {
      const html = await postForm(dayUrl, { Date: dateStr });
      await delay(REQUEST_DELAY_MS);
      const beforeCount = Object.values(scheduleByDraw).reduce((s, d) => s + Object.keys(d).length, 0);
      parseMatchSchedule(html, dateStr, scheduleByDraw);
      const afterCount = Object.values(scheduleByDraw).reduce((s, d) => s + Object.keys(d).length, 0);
      if (afterCount === beforeCount) {
        consecutiveEmpty++;
        if (consecutiveEmpty >= 5 && afterCount === 0) {
          console.log(`   📅 No times in first ${consecutiveEmpty} days — this tournament has no scheduled times, stopping`);
          break;
        }
      } else {
        consecutiveEmpty = 0;
      }
    } catch (err) {
      console.log(`   ⚠️  Schedule ${dateStr}: ${err.message}`);
    }
  }

  const total = Object.values(scheduleByDraw).reduce((s, d) => s + Object.keys(d).length, 0);
  console.log(`   🕐 Loaded ${total} scheduled times across ${Object.keys(scheduleByDraw).length} draws`);
  return scheduleByDraw;
}

function findClosestSeed(seeds, playerIndex, maxDistance) {
  let closest = null;
  let minDist = maxDistance;
  for (const s of seeds) {
    const dist = Math.abs(s.index - playerIndex);
    if (dist < minDist) {
      minDist = dist;
      closest = s.seed;
    }
  }
  return closest;
}

function findClosestScore(scoreMatches, p1Index, p2Index) {
  const midpoint = (p1Index + p2Index) / 2;
  let closest = null;
  let minDist = 500; // Max character distance to look for score
  for (const s of scoreMatches) {
    const dist = Math.abs(s.index - midpoint);
    if (dist < minDist && s.index > p1Index && s.index < p2Index + 500) {
      minDist = dist;
      closest = s;
    }
  }
  return closest;
}

function determineWinner(match, score) {
  const sets = score.split(/\s+/);
  let p1Sets = 0, p2Sets = 0;
  for (const set of sets) {
    const [s1, s2] = set.split('-').map(Number);
    if (s1 > s2) p1Sets++;
    else if (s2 > s1) p2Sets++;
  }
  return p1Sets > p2Sets ? match.player1_name : match.player2_name;
}

function cleanPlayerName(name) {
  // Remove seed markers and extra whitespace
  return name.replace(/[\[(]\d+[\])]/g, '').replace(/\s+/g, ' ').trim();
}

function decodeHTMLEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/**
 * Try to fetch scheduled match times from TI's various schedule pages.
 * Returns a map of "player1|player2" → "YYYY-MM-DDTHH:MM".
 */
async function fetchScheduleTimes(tournamentGuid, drawId) {
  // Strategy 1: TI's GetMatchesContent AJAX endpoint with tabindex=0 (OOP/schedule tab)
  // This is the same API used for brackets (tabindex=1) but for the schedule tab.
  // It returns static HTML that we can parse without JavaScript rendering.
  try {
    const oopAjaxUrl = `${BASE_URL}/tournament/${tournamentGuid}/Draw/${drawId}/GetMatchesContent?tabindex=0`;
    const html = await fetchPage(oopAjaxUrl, { 'X-Requested-With': 'XMLHttpRequest' });
    const times = parseScheduleTimesFromHtml(html);
    if (Object.keys(times).length > 0) {
      console.log(`   🕐 tabindex=0 found ${Object.keys(times).length} times`);
      return times;
    }
    // Log raw HTML excerpt AND any dates/times found
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const datesFound = (text.match(/\d{1,2}\/\d{1,2}\/\d{4}/g) || []).slice(0, 10);
    const timesFound = (text.match(/\d{2}:\d{2}/g) || []).slice(0, 10);
    if (datesFound.length) console.log(`   📅 Dates in tabindex=0: ${datesFound.join(', ')}`);
    if (timesFound.length) console.log(`   🕐 Times in tabindex=0: ${timesFound.join(', ')}`);
    // Log raw HTML around ANY time patterns to see the surrounding structure
    const timeInHtml = html.match(/\d{2}:\d{2}/);
    if (timeInHtml) {
      const idx = html.indexOf(timeInHtml[0]);
      console.log(`   🔬 HTML around first time: ${html.slice(Math.max(0, idx - 150), idx + 100)}`);
    } else {
      // No time found — log the first h4 element to see section header format
      const h4Match = html.match(/<h[1-6][^>]*>[\s\S]{0,200}/i);
      console.log(`   🔬 First heading HTML: ${h4Match ? h4Match[0].slice(0, 300) : '(none)'}`);
    }
  } catch (err) {
    console.log(`   ⚠️  tabindex=0 failed: ${err.message}`);
  }

  // Strategy 2: Puppeteer (headless Chrome) for JavaScript-rendered times
  try {
    const { scrapeDrawScheduleTimes } = require('./scraper-auto');
    return await scrapeDrawScheduleTimes(tournamentGuid, drawId);
  } catch {
    return {};
  }
}

/**
 * Parse schedule times from TI's OOP/schedule HTML (tabindex=0 response).
 * TI puts a date/time header (h4.module-divider or similar) BEFORE each group
 * of match blocks. Walk elements in DOM order to associate each match with its time.
 */
function parseScheduleTimesFromHtml(html) {
  const times = {};

  // Extract all section headers with dates: "Thu 17/04/2026 19:00" or "17/04/2026 19:00"
  // and the player names that follow them.
  // Approach: find all date+time patterns and the player names that appear after each.

  // Split HTML into blocks by section headers
  // Section headers look like: <h4 class="module-divider">Thu 17/04/2026 19:00</h4>
  // or the date may be wrapped in spans/divs inside the h4.
  const sectionPattern = /class="[^"]*module-divider[^"]*"[^>]*>([\s\S]*?)<\/h4>/gi;
  const matchBlockPattern = /class="[^"]*match-group__item[^"]*"[^>]*>([\s\S]*?)(?=<li\s|$)/gi;

  // Parse the full doc looking for date headers and match blocks in order
  // Use a simpler regex-walk approach on the raw HTML
  let currentDateTime = null;
  let pos = 0;

  // Combined pattern: either a date header or a player name block
  const chunkPattern = /<(?:h[1-5]|[^>]*module-divider[^>]*|li[^>]*match-group__item[^>]*)>([\s\S]*?)(?=<(?:h[1-5]|li[^>]*match-group|\/(?:ul|section|main|body)))/gi;

  const items = [];
  let m;
  const combined = /<(h[1-6])[^>]*>([\s\S]*?)<\/\1>|<li[^>]*match-group__item[^>]*>([\s\S]*?)<\/li>/gi;
  while ((m = combined.exec(html)) !== null) {
    if (m[1]) {
      // Heading element
      const text = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      items.push({ type: 'heading', text });
    } else {
      // Match block
      const inner = m[3];
      items.push({ type: 'match', inner });
    }
  }

  for (const item of items) {
    if (item.type === 'heading') {
      const dt = parseSectionDateTime(item.text);
      if (dt) {
        currentDateTime = dt;
      } else if (/not yet planned/i.test(item.text)) {
        currentDateTime = null;
      }
      continue;
    }

    // Match block — extract player names and optionally embedded date
    const inner = item.inner || '';
    const nameMatches = [...inner.matchAll(/class="[^"]*nav-link__value[^"]*"[^>]*>([^<]+)</gi)];
    const players = nameMatches
      .map(n => n[1].trim())
      .filter(n => n && n !== 'TBD' && n !== 'Bye');
    const p1 = players[0], p2 = players[1];
    if (!p1 || !p2 || p1 === p2) continue;

    // Method A: use date from section header above
    let dt = currentDateTime;

    // Method B: date embedded inside the match block itself
    if (!dt) {
      const bm = inner.replace(/<[^>]+>/g, ' ').match(/(\d{1,2})\/(\d{2})\/(\d{4})[^\d]*(\d{2}:\d{2})/);
      if (bm) dt = `${bm[3]}-${bm[2]}-${bm[1].padStart(2, '0')}T${bm[4]}`;
    }

    if (dt) times[`${p1}|${p2}`] = dt;
  }

  return times;
}

// ─── High-Level Scraper Functions ─────────────────────────────────────

/**
 * Scrape a specific tournament's draws and import into the database.
 * @param {string} tournamentGuid - The GUID from the TI URL
 * @param {string} tournamentId - Our internal tournament ID
 */
async function scrapeTournamentDraws(tournamentGuid, tournamentId, { history = false } = {}) {
  console.log(`🎾 Scraping draws for tournament ${tournamentGuid}...`);

  // 1. Fetch the draws landing page — this lists all individual draw events
  //    URL: /sport/draws.aspx?id=GUID  (no draw= param)
  //    Contains links: draw.aspx?id=GUID&draw=N with event names as text
  const drawsLandingUrl = `${BASE_URL}/sport/draws.aspx?id=${tournamentGuid}`;
  const landingHtml = await fetchPage(drawsLandingUrl);
  await delay(REQUEST_DELAY_MS);

  const { events } = parseTournamentPage(landingHtml, tournamentGuid);
  console.log(`   Found ${events.length} draws: ${events.map(e => e.name).join(', ')}`);

  const db = getDb();
  const results = { events: 0, rounds: 0, matches: 0 };

  // Extract dates and club from landing page
  const existing = db.prepare('SELECT dates, club FROM tournaments WHERE id = ?').get(tournamentId);
  if (existing) {
    // TI uses M/D/YYYY format e.g. "3/30/2026" — collect all slash-dates and use first two
    const slashDates = landingHtml.match(/\d{1,2}\/\d{1,2}\/\d{4}/g) || [];
    // Also try written format "7 April 2026 – 10 April 2026"
    const writtenDateM = landingHtml.match(/(\d{1,2}\s+\w+\s+\d{4})\s*[-–]\s*(\d{1,2}\s+\w+\s+\d{4})/i);
    // Club: text before the | separator in the location field
    const clubM = landingHtml.match(/icon-marker[\s\S]{1,200}?nav-link__value[^>]*>\s*([^<|]+?)\s*\|/);

    const updates = {};
    if (existing.dates === 'TBC') {
      if (writtenDateM) updates.dates = `${writtenDateM[1]} – ${writtenDateM[2]}`;
      else if (slashDates.length >= 2) updates.dates = `${slashDates[0]} – ${slashDates[slashDates.length - 1]}`;
      else if (slashDates.length === 1) updates.dates = slashDates[0];
    }
    if (existing.club === 'TBC' && clubM) updates.club = clubM[1].trim();
    if (Object.keys(updates).length > 0) {
      const sets = Object.keys(updates).map(k => `${k} = ?`).join(', ');
      db.prepare(`UPDATE tournaments SET ${sets} WHERE id = ?`).run(...Object.values(updates), tournamentId);
      console.log(`   📅 Updated metadata:`, updates);
    }
  }

  // 2. Fetch tournament-wide match schedule from the /Matches page.
  //    This is the most reliable source for scheduled times — it groups every match
  //    by time slot (7:00 PM, 8:00 PM …) across all draws for each day.
  // Past tournaments: times are in each match's footer, so skip the extra schedule requests.
  const tournamentSchedule = history ? {} : await fetchTournamentSchedule(tournamentGuid);

  // 3. Fetch all draw data into memory first — only wipe DB if we get actual matches
  const fetchedEvents = [];
  for (const event of events) {
    const eventCode = inferEventCode(event.name);
    const eventId = `${tournamentId}-${eventCode}-${event.drawId}`.toLowerCase();
    const ajaxUrl = `${BASE_URL}/tournament/${event.tournamentGuid}/Draw/${event.drawId}/GetMatchesContent?tabindex=1`;
    console.log(`   Fetching ${event.name} (draw ${event.drawId})...`);

    try {
      const drawHtml = await fetchPage(ajaxUrl, { 'X-Requested-With': 'XMLHttpRequest' });
      await delay(REQUEST_DELAY_MS);

      const matches = parseDrawPage(drawHtml);
      console.log(`   Parsed ${matches.length} matches`);

      // Apply times from the tournament schedule page (primary source)
      const drawSchedule = tournamentSchedule[event.drawId] || {};
      let fromSchedulePage = 0;
      for (const m of matches) {
        const key = `${m.player1_name}|${m.player2_name}`;
        const keyRev = `${m.player2_name}|${m.player1_name}`;
        const t = drawSchedule[key] || drawSchedule[keyRev] || null;
        if (t) { m.scheduled_time = t; fromSchedulePage++; }
      }
      if (fromSchedulePage > 0) {
        console.log(`   🕐 ${fromSchedulePage} times from schedule page`);
      }

      // Fallback: try tabindex=0 / Puppeteer for any remaining unscheduled matches
      const unscheduledCount = matches.filter(m => !m.scheduled_time).length;
      if (unscheduledCount > 0 && !history) {
        const scheduleTimes = await fetchScheduleTimes(event.tournamentGuid, event.drawId);
        if (Object.keys(scheduleTimes).length > 0) {
          console.log(`   Found ${Object.keys(scheduleTimes).length} additional times`);
          for (const m of matches) {
            if (!m.scheduled_time) {
              const key = `${m.player1_name}|${m.player2_name}`;
              const keyRev = `${m.player2_name}|${m.player1_name}`;
              m.scheduled_time = scheduleTimes[key] || scheduleTimes[keyRev] || null;
            }
          }
        }
      }

      fetchedEvents.push({ event, eventId, matches });
    } catch (err) {
      console.error(`   ❌ Error fetching draw ${event.drawId}: ${err.message}`);
    }
  }

  const totalMatchesFetched = fetchedEvents.reduce((sum, e) => sum + e.matches.length, 0);
  if (totalMatchesFetched === 0) {
    console.log(`   ⚠️  No matches fetched — preserving existing data`);
    return results;
  }

  const imported = importParsedEvents(db, tournamentId, fetchedEvents);
  Object.assign(results, imported);

  console.log(`✅ Import complete: ${results.events} events, ${results.rounds} rounds, ${results.matches} matches`);
  return results;
}

/**
 * Store parsed draws: split consolation rounds into their own event, detect each
 * event's format, mark unscored wins as walkovers, and merge without touching picks.
 * @param fetchedEvents Array<{ event: { name }, eventId, matches: parsed matches }>
 */
function importParsedEvents(db, tournamentId, fetchedEvents) {
  const results = { events: 0, rounds: 0, matches: 0 };
  const toDraw = (eventId, eventName, matches, format) => {
    const byRound = {};
    for (const match of matches) (byRound[match.roundName] ||= []).push(match);
    const roundNames = Object.keys(byRound).sort((a, b) => getRoundSortOrder(a) - getRoundSortOrder(b));
    const rounds = roundNames.map((roundName, r) => {
      const roundId = `${eventId}-${roundName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      return {
        id: roundId, name: roundName, order: r + 1, deadline: null,
        matches: byRound[roundName].map((match, m) => {
          const tiIdUsable = match.tiMatchId && match.tiMatchId !== '0';
          const real = (n) => !/^(bye|tbd)$/i.test(String(n || '').trim());
          // Decided with no score between two real players: a walkover
          const score = match.score || (match.winner_name && real(match.player1_name) && real(match.player2_name) ? 'W/O' : null);
          return {
            id: tiIdUsable
              ? `${eventId}-ti${match.tiMatchId}`
              : `${roundId}-${(match.player1_name + match.player2_name).replace(/\s+/g, '').toLowerCase().slice(0, 20)}`,
            player1_name: match.player1_name, player1_seed: match.player1_seed,
            player2_name: match.player2_name, player2_seed: match.player2_seed,
            status: match.status, winner_name: match.winner_name, score,
            sets_played: match.sets_played, order: m + 1, scheduled_time: match.scheduled_time,
          };
        }),
      };
    });
    return { tournamentId, eventId, eventName, eventCode: eventName, rounds, format };
  };

  // Consolation rounds become their own event; each event's format comes from its results.
  const { mergeEventDraw } = require('./draw-merge');
  for (const { event, eventId, matches } of fetchedEvents) {
    const { main, consolation } = splitConsolation(matches);
    const format = inferFormat(matches);
    const draws = [toDraw(eventId, event.name, main, format)];
    if (consolation.length) draws.push(toDraw(`${eventId}-cons`, `${event.name} (Consolation)`, consolation, format));
    for (const d of draws) {
      if (!d.rounds.length) continue;
      const stats = mergeEventDraw(db, d);
      results.events++;
      results.rounds += d.rounds.length;
      results.matches += d.rounds.reduce((n, r) => n + r.matches.length, 0);
      if (stats.scored || stats.renamedPicks || stats.removed) {
        console.log(`   ${d.eventName}: scored ${stats.scored} matches, moved ${stats.renamedPicks} picks, removed ${stats.removed} stale matches`);
      }
    }
  }

  return results;
}

/**
 * Scrape results for active tournaments — checks for score updates.
 * Call this periodically during tournament week.
 */
async function scrapeResultUpdates(tournamentGuid, tournamentId) {
  console.log(`🔄 Checking for result updates...`);

  const db = getDb();

  // Get unfinished matches
  const openMatches = db.prepare(`
    SELECT m.*, r.event_id
    FROM matches m
    JOIN rounds r ON m.round_id = r.id
    JOIN events e ON r.event_id = e.id
    WHERE e.tournament_id = ? AND m.status = 'upcoming' AND m.player1_name != 'TBD'
  `).all(tournamentId);

  if (openMatches.length === 0) {
    console.log('   No open matches to check');
    return;
  }

  // Re-scrape draws to get updated scores
  // (This is the simplest approach — tournamentsoftware updates the same draw page)
  return scrapeTournamentDraws(tournamentGuid, tournamentId);
}

// ─── Round Inference ──────────────────────────────────────────────────

function inferRounds(matchCount) {
  // Standard elimination draw sizes
  if (matchCount >= 15) return [
    { name: 'Round 1', matchCount: 8 },
    { name: 'Quarter-Finals', matchCount: 4 },
    { name: 'Semi-Finals', matchCount: 2 },
    { name: 'Final', matchCount: 1 },
  ];
  if (matchCount >= 7) return [
    { name: 'Quarter-Finals', matchCount: 4 },
    { name: 'Semi-Finals', matchCount: 2 },
    { name: 'Final', matchCount: 1 },
  ];
  if (matchCount >= 3) return [
    { name: 'Semi-Finals', matchCount: 2 },
    { name: 'Final', matchCount: 1 },
  ];
  return [
    { name: 'Final', matchCount: matchCount },
  ];
}

/**
 * Club events use different formats. Ballycastle plays single sets to 10; most
 * opens play best of three with a match-tiebreak decider. Decide from results:
 * mostly one-set scores means a one-set event.
 */
function inferFormat(matches) {
  const scored = matches.filter(m => m.score && !/ret|w\/o|bye/i.test(m.score));
  if (scored.length < 2) return null; // can't tell yet; keep the stored (or admin-set) format
  const oneSet = scored.filter(m => m.score.trim().split(/\s+/).length === 1).length;
  return oneSet / scored.length >= 0.6 ? 'one_set' : 'best_of_3';
}

/** Consolation (plate) rounds are a separate competition: keep them apart. */
function splitConsolation(matches) {
  const isCons = (m) => /consolation|plate/i.test(m.roundName || '');
  return { main: matches.filter(m => !isCons(m)), consolation: matches.filter(isCons) };
}

function inferEventCode(eventName) {
  const lower = eventName.toLowerCase();
  if (lower.includes("men's singles") || lower.includes('ms ') || lower === 'ms') return 'MS';
  if (lower.includes("women's singles") || lower.includes('ws ') || lower === 'ws') return 'WS';
  if (lower.includes("men's doubles") || lower.includes('md ') || lower === 'md') return 'MD';
  if (lower.includes("women's doubles") || lower.includes('wd ') || lower === 'wd') return 'WD';
  if (lower.includes('mixed') || lower.includes('xd')) return 'XD';
  if (lower.includes('boys') || lower.includes('u18') || lower.includes('u16')) return 'JBS';
  if (lower.includes('girls')) return 'JGS';
  if (lower.includes('veteran') || lower.includes('over')) return 'VET';
  // Default: preserve name without spaces up to 6 chars (e.g. "BOX A" → "BOXA", "BOX B" → "BOXB")
  return eventName.replace(/\s+/g, '').toUpperCase().slice(0, 6);
}

/**
 * Sort round names into logical tournament order.
 * "Round 1" < "Round 2" < ... < "Quarter final" < "Semi final" < "Final"
 */
function getRoundSortOrder(name) {
  const lower = name.toLowerCase();
  if (lower === 'final') return 10000;
  if (lower.includes('semi')) return 9000;
  if (lower.includes('quarter')) return 8000;
  const roundOf = lower.match(/round of (\d+)/);
  if (roundOf) return 8000 - Math.log2(Number(roundOf[1])) * 100; // R16 7700, R32 7600, R64 7500
  const numM = lower.match(/round\s+(\d+)/);
  if (numM) return parseInt(numM[1]);
  return 5000;
}

// ─── Tournament Discovery ─────────────────────────────────────────────

/**
 * Scrape a TI search/listing page and store any new tournaments found
 * in the `discovered_tournaments` table for admin review.
 * @param {string} [searchUrl] - Override the default discovery URL
 */
/** Every tournament tournamentsoftware lists for one month (all result pages). */
async function searchMonth(year, month) {
  const SEARCH_ENDPOINT = 'https://ti.tournamentsoftware.com/find/tournament/DoSearch';
  const found = [];
  for (let page = 1; page <= 20; page++) {
    const html = await postForm(SEARCH_ENDPOINT, {
      'Page': page,
      'TournamentExtendedFilter.SportID': 0,
      'TournamentFilter.DateFilterType': 1,
      'TournamentFilter.YearNr': year,
      'TournamentFilter.MonthNr': month,
      'TournamentFilter.Q': '',
    });
    const before = found.length;
    for (const t of parseTournamentList(html)) if (!found.some(f => f.guid === t.guid)) found.push(t);
    await delay(REQUEST_DELAY_MS);
    if (found.length === before) break; // no new results on this page
  }
  return found;
}

async function discoverNewTournaments(searchUrl) {
  const db = getDb();
  const SEARCH_ENDPOINT = 'https://ti.tournamentsoftware.com/find/tournament/DoSearch';

  // TI loads results via AJAX POST — build month/page combos to scrape.
  // If a custom URL was supplied, extract year/month from it; otherwise scan
  // current month + next 3 months.
  let monthSlots;
  if (searchUrl) {
    const ym = searchUrl.match(/YearNr=(\d{4}).*MonthNr=(\d{1,2})/);
    if (ym) {
      monthSlots = [{ year: parseInt(ym[1]), month: parseInt(ym[2]) }];
    } else {
      // Custom URL but no recognisable params — fall through to default
      monthSlots = null;
    }
  }

  if (!monthSlots) {
    monthSlots = [];
    const now = new Date();
    for (let offset = 0; offset < 4; offset++) {
      const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      monthSlots.push({ year: d.getFullYear(), month: d.getMonth() + 1 });
    }
  }

  const allFound = [];
  for (const { year, month } of monthSlots) {
    console.log(`🔍 Discovering tournaments for ${year}/${month}...`);
    let prevCount = 0;
    for (let page = 1; page <= 20; page++) {
      try {
        const html = await postForm(SEARCH_ENDPOINT, {
          'Page': page,
          'TournamentExtendedFilter.SportID': 0,
          'TournamentFilter.DateFilterType': 1,
          'TournamentFilter.YearNr': year,
          'TournamentFilter.MonthNr': month,
          'TournamentFilter.Q': '',
        });
        const found = parseTournamentList(html);
        console.log(`   Page ${page}: ${found.length} cumulative tournaments`);
        allFound.push(...found);
        await delay(REQUEST_DELAY_MS);
        // TI returns cumulative results — stop when count stops growing
        if (found.length === prevCount) break;
        prevCount = found.length;
      } catch (err) {
        console.error(`❌ Discovery failed for ${year}/${month} page ${page}: ${err.message}`);
        break;
      }
    }
  }

  // Deduplicate by GUID across all pages
  const seen = new Set();
  const unique = allFound.filter(t => {
    if (seen.has(t.guid)) return false;
    seen.add(t.guid);
    return true;
  });

  const upsert = db.prepare(`
    INSERT INTO discovered_tournaments (id, guid, name, ti_url, location, suggested_circuit_id, start_date)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(guid) DO UPDATE SET
      location = excluded.location,
      suggested_circuit_id = excluded.suggested_circuit_id,
      start_date = excluded.start_date
    WHERE status = 'pending'
  `);

  let newCount = 0;
  for (const t of unique) {
    // Skip if already linked to a tournament in our DB
    const linked = db.prepare("SELECT id FROM tournaments WHERE ti_url LIKE ?").get(`%${t.guid}%`);
    if (linked) continue;

    // Skip if already dismissed or approved
    const existing = db.prepare("SELECT status FROM discovered_tournaments WHERE guid = ?").get(t.guid);
    if (existing?.status === 'dismissed') continue;
    if (existing?.status === 'approved') continue;

    const suggestedCircuit = inferCircuitFromLocation(t.location);
    const isNew = !existing;
    upsert.run(nanoid(12), t.guid, t.name,
      `https://ti.tournamentsoftware.com/tournament/${t.guid}`,
      t.location || null, suggestedCircuit, t.start_date || null);
    if (isNew) newCount++;
  }

  console.log(`🔍 Discovery complete: ${unique.length} unique found, ${newCount} new`);
  return { found: unique.length, newCount };
}

// ─── Scheduled Scraping ───────────────────────────────────────────────

/**
 * Start the background scraper that runs periodically.
 * - Every 4 hours: check result updates for active linked tournaments
 * - Every 24 hours: discover new tournaments from TI
 */
function startScheduledScraper() {
  const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours
  const DISCOVER_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

  console.log('⏰ Background scraper started (results every 4h, discovery every 24h)');

  async function runCheck() {
    const db = getDb();

    // Get tournaments that have a TI GUID stored
    const tournaments = db.prepare(`
      SELECT * FROM tournaments
      WHERE ti_url IS NOT NULL AND ti_url != '' AND status IN ('upcoming', 'active')
    `).all();

    for (const t of tournaments) {
      // Extract GUID from ti_url
      const guidMatch = t.ti_url.match(/([A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12})/i);
      if (!guidMatch) continue;

      const guid = guidMatch[1];

      try {
        // Check if we already have matches for this tournament
        const existingMatches = db.prepare(`
          SELECT COUNT(*) as c FROM matches m
          JOIN rounds r ON m.round_id = r.id
          JOIN events e ON r.event_id = e.id
          WHERE e.tournament_id = ?
        `).get(t.id);

        if (existingMatches.c === 0) {
          // No matches yet — try to scrape the draw
          console.log(`📋 Attempting to scrape draw for ${t.name}...`);
          await scrapeTournamentDraws(guid, t.id);
        } else {
          // Has matches — check for result updates
          const openMatches = db.prepare(`
            SELECT COUNT(*) as c FROM matches m
            JOIN rounds r ON m.round_id = r.id
            JOIN events e ON r.event_id = e.id
            WHERE e.tournament_id = ? AND m.status = 'upcoming'
          `).get(t.id);

          if (openMatches.c > 0) {
            console.log(`🔄 Checking result updates for ${t.name}...`);
            await scrapeResultUpdates(guid, t.id);
          }
        }

        await delay(REQUEST_DELAY_MS * 3); // Extra delay between tournaments
      } catch (err) {
        console.error(`❌ Error scraping ${t.name}: ${err.message}`);
      }
    }
  }

  async function runDiscovery() {
    try {
      await discoverNewTournaments();
    } catch (err) {
      console.error(`❌ Scheduled discovery error: ${err.message}`);
    }
  }

  // Run first check after 10 seconds
  setTimeout(runCheck, 10000);
  // Run first discovery after 30 seconds (staggered)
  setTimeout(runDiscovery, 30000);

  // Then run periodically
  setInterval(runCheck, CHECK_INTERVAL_MS);
  setInterval(runDiscovery, DISCOVER_INTERVAL_MS);
}

// ─── Express Routes (add to your server) ──────────────────────────────

function addScraperRoutes(app, adminAuth) {
  const auth = adminAuth || ((_req, _res, next) => next()); // fallback if not provided

  // Manually trigger a scrape for a tournament
  app.post('/api/admin/scrape', auth, async (req, res) => {
    const { tournament_id, ti_guid } = req.body;
    if (!tournament_id || !isTournamentGuid(ti_guid)) {
      return res.status(400).json({ error: 'tournament_id and a tournamentsoftware GUID are required' });
    }

    try {
      const results = await scrapeTournamentDraws(ti_guid, tournament_id);
      res.json({ success: true, ...results });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Store a TI URL for a tournament (enables auto-scraping)
  app.post('/api/admin/link-ti', auth, async (req, res) => {
    const { tournament_id, ti_url } = req.body;
    const guid = typeof ti_url === 'string' && ti_url.match(/[A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12}/i);
    let allowed = false;
    try { assertAllowedUrl(ti_url); allowed = true; } catch { /* rejected below */ }
    if (!tournament_id || !allowed || !guid) {
      return res.status(400).json({ error: 'Paste the tournament link from ti.tournamentsoftware.com' });
    }

    const db = getDb();
    db.prepare('UPDATE tournaments SET ti_url = ? WHERE id = ?').run(ti_url, tournament_id);
    res.json({ success: true });
  });

  // Debug: fetch a TI tournament page and return what the parser sees
  // GET /api/admin/scrape-debug?ti_guid=GUID
  app.get('/api/admin/scrape-debug', auth, async (req, res) => {
    const { ti_guid } = req.query;
    if (!isTournamentGuid(ti_guid)) return res.status(400).json({ error: 'A tournamentsoftware GUID is required' });

    try {
      // Fetch the tournament page
      const tournamentUrl = `${BASE_URL}/tournament/${ti_guid}`;
      const html = await fetchPage(tournamentUrl);

      const { events } = parseTournamentPage(html);

      // Also probe draw IDs 1-5 to see which exist
      const probeResults = [];
      for (let drawId = 1; drawId <= 5; drawId++) {
        const drawUrl = `${BASE_URL}/sport/draws.aspx?id=${ti_guid}&draw=${drawId}`;
        try {
          const drawHtml = await fetchPage(drawUrl);
          const drawMatches = parseDrawPage(drawHtml);
          const titleM = drawHtml.match(/<title>([^<]{3,80})/i);
          probeResults.push({
            drawId,
            title: titleM ? titleM[1].trim() : '(no title)',
            matchesFound: drawMatches.length,
            sample: drawMatches.slice(0, 3),
          });
          await delay(REQUEST_DELAY_MS);
        } catch (e) {
          probeResults.push({ drawId, error: e.message });
          break;
        }
      }

      // Probe schedule URLs for draw 18 (first real draw) to find where times live
      const firstDrawId = events[0]?.drawId || '18';
      const scheduleProbes = [];
      const scheduleUrls = [
        `${BASE_URL}/tournament/${ti_guid}/Draw/${firstDrawId}/GetMatchesContent?tabindex=0`,
        `${BASE_URL}/tournament/${ti_guid}/Draw/${firstDrawId}/GetMatchesContent?tabindex=2`,
        `${BASE_URL}/sport/schedule.aspx?id=${ti_guid}&draw=${firstDrawId}`,
        `${BASE_URL}/sport/schedule.aspx?id=${ti_guid}`,
        `${BASE_URL}/tournament/${ti_guid}/order-of-play`,
      ];
      for (const url of scheduleUrls) {
        try {
          const sh = await fetchPage(url, { 'X-Requested-With': 'XMLHttpRequest' });
          await delay(REQUEST_DELAY_MS);
          const hasTime = /\d{2}:\d{2}/.test(sh);
          const hasDate = /\d{2}\/\d{2}\/\d{4}|datetime="/.test(sh);
          scheduleProbes.push({ url, length: sh.length, hasTime, hasDate, snippet: sh.replace(/\s+/g, ' ').slice(0, 400) });
        } catch (e) {
          scheduleProbes.push({ url, error: e.message });
        }
      }

      res.json({
        tournamentUrl,
        htmlLength: html.length,
        eventsFromTournamentPage: events,
        drawProbes: probeResults,
        scheduleProbes,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Check scraper status
  app.get('/api/admin/scraper-status', auth, (_req, res) => {
    const db = getDb();
    const linked = db.prepare(`
      SELECT id, name, ti_url,
        (SELECT COUNT(*) FROM matches m
          JOIN rounds r ON m.round_id = r.id
          JOIN events e ON r.event_id = e.id
          WHERE e.tournament_id = tournaments.id) as match_count,
        (SELECT COUNT(*) FROM matches m
          JOIN rounds r ON m.round_id = r.id
          JOIN events e ON r.event_id = e.id
          WHERE e.tournament_id = tournaments.id AND m.status = 'completed') as completed_count
      FROM tournaments
      WHERE ti_url IS NOT NULL AND ti_url != ''
    `).all();

    res.json({ linked_tournaments: linked });
  });
}

module.exports = {
  postForm,
  searchMonth,
  importParsedEvents,
  inferFormat,
  splitConsolation,
  fetchPage,
  assertAllowedUrl,
  isTournamentGuid,
  parseTournamentList,
  parseTournamentPage,
  parseDrawPage,
  scrapeTournamentDraws,
  scrapeResultUpdates,
  discoverNewTournaments,
  inferCircuitFromLocation,
  startScheduledScraper,
  addScraperRoutes,
};
