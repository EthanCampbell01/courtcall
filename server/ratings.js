// CourtCall rating: an Elo-style rating for every player (and doubles team),
// built from every real result we hold. Beating a higher-rated opponent moves
// you up more than beating a lower-rated one, and a big win counts for a bit
// more than a close one. Walkovers and byes don't count.
//
// A match's win chance blends the two ratings with seeding. The more results
// the two players have, the more the ratings count.
//
// Payout for the correct winner = 10 x (0.5 / chance), between 5 and 30.

const { parseScore } = require('./scoring');

const START = 1500;
const K = 32;
const MIN_P = 0.03, MAX_P = 0.97;

const key = (name) => String(name || '').replace(/\[\d+\]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const placeholder = (name) => /^(bye|tbd|tbc|)$/.test(key(name));
const expected = (ra, rb) => 1 / (1 + Math.pow(10, (rb - ra) / 400));

// 0.6 for the closest possible win, ~0.76 for 6-4 6-4, ~1.13 for 10-2, 1.4 for 6-0 6-0
function marginFactor(score, p1Won) {
  const sets = parseScore(score);
  if (!sets) return 1;
  let w = 0, l = 0;
  for (const [a, b] of sets) { w += p1Won ? a : b; l += p1Won ? b : a; }
  if (w + l === 0) return 1;
  const share = Math.max(0.5, w / (w + l));
  return 0.6 + 1.6 * (share - 0.5);
}

// A drawn BUCS tie is stored with this as the winner.
const DRAW = 'Draw';
// Picking a draw pays a fixed amount: about one tie in seven finishes 3-3.
const DRAW_POINTS = 25;

/** @param matches completed matches, oldest first */
function rateMatches(matches) {
  const ratings = new Map();
  const get = (name) => {
    const k = key(name);
    if (!ratings.has(k)) ratings.set(k, { rating: START, played: 0 });
    return ratings.get(k);
  };
  for (const m of matches) {
    if (!m.winner_name || placeholder(m.player1_name) || placeholder(m.player2_name)) continue;
    if (!m.score || /w\/o|walkover|bye/i.test(m.score)) continue;
    const a = get(m.player1_name), b = get(m.player2_name);
    const draw = m.winner_name === DRAW; // BUCS team ties can finish 3-3
    const p1Won = key(m.winner_name) === key(m.player1_name);
    const ea = expected(a.rating, b.rating);
    const delta = K * (draw ? 1 : marginFactor(m.score, p1Won)) * ((draw ? 0.5 : p1Won ? 1 : 0) - ea);
    a.rating += delta; b.rating -= delta;
    a.played++; b.played++;
  }
  return ratings;
}

// Seeds as a rating nudge: #1 is worth +120, #8 about +15.
const seedBoost = (seed) => (seed ? Math.max(0, 135 - 15 * Number(seed)) : 0);

function winChance({ ratings, player1, player2, seed1, seed2 }) {
  const r1 = ratings.get(key(player1)) || { rating: START, played: 0 };
  const r2 = ratings.get(key(player2)) || { rating: START, played: 0 };
  const hasSeeds = !!(seed1 || seed2);
  const games = r1.played + r2.played;
  const pSeed = expected(START + seedBoost(seed1), START + seedBoost(seed2));
  const pForm = expected(r1.rating, r2.rating);
  const confidence = games / (games + 6); // 0 with no results, ~0.67 with 12
  let p = hasSeeds ? confidence * pForm + (1 - confidence) * pSeed : pForm;
  p = Math.min(MAX_P, Math.max(MIN_P, p));
  const basis = games && hasSeeds ? 'form and seeding' : games ? 'form' : hasSeeds ? 'seeding' : 'none';
  return {
    player1: Math.round(p * 1000) / 1000,
    player2: Math.round((1 - p) * 1000) / 1000,
    basis,
    ratings: { player1: { rating: Math.round(r1.rating), played: r1.played }, player2: { rating: Math.round(r2.rating), played: r2.played } },
  };
}

function payoutFor(chance) {
  const multiplier = Math.min(3, Math.max(0.5, 0.5 / chance));
  return { multiplier: Math.round(multiplier * 100) / 100, points: Math.round(10 * multiplier) };
}

// Ratings for the whole database, rebuilt when results change (or every 10 min).
let cache = null, cachedAt = 0;
function invalidate() { cache = null; }
function getRatings(db) {
  if (cache && Date.now() - cachedAt < 10 * 60 * 1000) return cache;
  const rows = db.prepare(`
    SELECT m.player1_name, m.player2_name, m.winner_name, m.score
    FROM matches m JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id JOIN tournaments t ON e.tournament_id = t.id
    WHERE m.status = 'completed' AND m.winner_name IS NOT NULL
    ORDER BY COALESCE(m.scheduled_time, t.start_date, m.created_at) ASC, m.match_order ASC
  `).all();
  cache = rateMatches(rows); cachedAt = Date.now();
  return cache;
}

/** Win chance and payout for both players in a stored match. */
function matchOdds(db, match) {
  const c = winChance({ ratings: getRatings(db), player1: match.player1_name, player2: match.player2_name, seed1: match.player1_seed, seed2: match.player2_seed });
  const odds = {
    basis: c.basis,
    player1: { chance: c.player1, ...payoutFor(c.player1), ...c.ratings.player1 },
    player2: { chance: c.player2, ...payoutFor(c.player2), ...c.ratings.player2 },
  };
  if (match.format === 'team_tie') odds.draw = { points: DRAW_POINTS };
  return odds;
}

module.exports = { rateMatches, winChance, payoutFor, getRatings, matchOdds, invalidate, key, DRAW, DRAW_POINTS };
