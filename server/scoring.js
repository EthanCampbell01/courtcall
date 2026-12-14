// ─── Scoring Configuration ────────────────────────────────────────────
const SCORING = {
  correctWinner: 10,
  correctSets: 5,
  correctScore: 15,
  upsetBonus: 8,
  perfectMatch: 10,
};

const SPECIAL_RESULT = /w\/o|walkover|bye|ret/i;

/**
 * Parse "6-3 7-6(5) 10-8" into [[6,3],[7,6],[10,8]]. Tiebreak points are dropped,
 * commas and extra spaces ignored. Returns null for anything unparseable.
 */
function parseScore(score) {
  if (!score || SPECIAL_RESULT.test(score)) return null;
  const sets = String(score).replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean);
  const out = [];
  for (const set of sets) {
    const m = set.replace(/\(\d+\)/g, '').match(/^(\d{1,2})[-–](\d{1,2})$/);
    if (!m) return null;
    out.push([Number(m[1]), Number(m[2])]);
  }
  return out.length ? out : null;
}

function setsInScore(score) {
  const parsed = parseScore(score);
  return parsed ? parsed.length : null;
}

/** Which side (0 = first number, 1 = second) won the majority of sets. */
function scoreWinnerSide(parsed) {
  let a = 0, b = 0;
  for (const [x, y] of parsed) { if (x > y) a++; else if (y > x) b++; }
  if (a === b) return null;
  return a > b ? 0 : 1;
}

/**
 * Two scorelines are equal if they match set-for-set, read either way round.
 * "3-6 4-6" (player 1's view) equals "6-3 6-4" (winner's view).
 */
function scoresEqual(a, b) {
  const pa = parseScore(a), pb = parseScore(b);
  if (!pa || !pb || pa.length !== pb.length) return false;
  const same = pa.every(([x, y], i) => x === pb[i][0] && y === pb[i][1]);
  const flipped = pa.every(([x, y], i) => x === pb[i][1] && y === pb[i][0]);
  return same || flipped;
}

/**
 * Check a predicted scoreline, written from player 1's side, is a real tennis
 * score that agrees with the predicted winner and set count. Returns an error
 * message, or null if it's fine.
 */
// BUCS team ties: six rubbers, written home team first. `pick` is 'home', 'away' or 'draw'.
function validateTeamTieScore(score, pick) {
  const m = String(score || '').trim().match(/^(\d)[-–](\d)$/);
  if (!m) return 'Enter the rubbers won by each team, like 4-2';
  const home = Number(m[1]), away = Number(m[2]);
  if (home + away !== 6) return 'A tie is six rubbers: the two numbers add up to 6';
  if (pick === 'draw') return home === away ? null : 'A draw is 3-3';
  if (home === away) return 'That score is a draw: pick Draw instead';
  if ((home > away) !== (pick === 'home')) return 'The score has the other team winning';
  return null;
}

function validatePredictedScore(score, { winnerIsPlayer1, sets, format, pick }) {
  if (format === 'team_tie') return validateTeamTieScore(score, pick || (winnerIsPlayer1 ? 'home' : 'away'));
  // Cup ties end once a team has won, so the rubber score isn't predicted: just who goes through.
  if (format === 'team_ko') return score ? 'Cup ties are winner-only: pick the team that goes through' : null;
  const parsed = parseScore(score);
  if (format === 'one_set') {
    if (!parsed || parsed.length !== 1) return 'This event is one set: enter a score like 10-4';
    const [x, y] = parsed[0];
    const hi = Math.max(x, y), lo = Math.min(x, y);
    if (hi === lo || hi < 4 || hi > 20) return `${x}-${y} isn't a valid one-set score`;
    if ((x > y) !== winnerIsPlayer1) return 'The score has the other player winning';
    return null;
  }
  if (!parsed) return 'Score must look like 6-3 6-4, 7-6(5) 6-3 or 6-3 3-6 10-8';
  for (let i = 0; i < parsed.length; i++) {
    const [x, y] = parsed[i];
    const hi = Math.max(x, y), lo = Math.min(x, y);
    const isDecider = i === parsed.length - 1 && i === 2;
    const matchTiebreak = isDecider && hi >= 10 && hi - lo >= 2 && (hi === 10 || hi - lo === 2);
    const normalSet = (hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6));
    if (!normalSet && !matchTiebreak) return `Set ${i + 1} (${x}-${y}) isn't a valid set score`;
  }
  if (sets && parsed.length !== Number(sets)) return `You picked ${sets} sets but the score has ${parsed.length}`;
  const side = scoreWinnerSide(parsed);
  if (side === null) return 'The score needs a clear winner';
  const sets1 = parsed.filter(([x, y]) => x > y).length, sets2 = parsed.length - sets1;
  if (Math.max(sets1, sets2) !== 2) return 'Best of three: the winner takes exactly two sets';
  if ((side === 0) !== winnerIsPlayer1) return "The score has the other player winning";
  return null;
}

/**
 * Calculate points for a single prediction against an actual result.
 * @returns {{ total: number, breakdown: object }}
 */
function scorePrediction(prediction, result) {
  const breakdown = { winner: 0, sets: 0, score: 0, upset: 0, perfect: 0 };
  if (!result.winner_name) return { total: 0, breakdown };

  const winnerCorrect = prediction.predicted_winner === result.winner_name;
  // Underdog points: picks saved with a payout get it in place of the flat
  // winner points and the seed-based upset bonus (older picks keep the old rules).
  const underdogScoring = prediction.winner_points != null;
  if (winnerCorrect) breakdown.winner = underdogScoring ? Number(prediction.winner_points) : SCORING.correctWinner;
  const upsetBonus = (r) => !underdogScoring && isUpset(r);

  // Walkovers, byes and retirements: only winner (and upset) points.
  const isSpecialResult = result.score && SPECIAL_RESULT.test(result.score);
  if (isSpecialResult) {
    if (winnerCorrect && upsetBonus(result)) breakdown.upset = SCORING.upsetBonus;
    return { total: sum(breakdown), breakdown };
  }

  // One-set events and team ties have no set count to predict.
  const oneSet = result.format === 'one_set' || result.format === 'team_tie' || result.format === 'team_ko';
  const actualSets = result.sets_played != null ? Number(result.sets_played) : setsInScore(result.score);
  const setsCorrect = !oneSet && prediction.predicted_sets != null && actualSets != null
    && Number(prediction.predicted_sets) === actualSets;
  if (setsCorrect) breakdown.sets = SCORING.correctSets;

  // Exact score only counts alongside the right winner.
  const scoreCorrect = winnerCorrect && !!prediction.predicted_score && scoresEqual(prediction.predicted_score, result.score);
  if (scoreCorrect) breakdown.score = SCORING.correctScore;

  if (winnerCorrect && upsetBonus(result)) breakdown.upset = SCORING.upsetBonus;
  if (winnerCorrect && scoreCorrect && (setsCorrect || oneSet)) breakdown.perfect = SCORING.perfectMatch;

  return { total: sum(breakdown), breakdown };
}

const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

/** Unseeded beats seeded, or the higher seed number wins. */
function isUpset(result) {
  const p1Won = result.winner_name === result.player1_name;
  const winnerSeed = p1Won ? result.player1_seed : result.player2_seed;
  const loserSeed = p1Won ? result.player2_seed : result.player1_seed;
  if (!loserSeed) return false;
  if (!winnerSeed) return true;
  return Number(winnerSeed) > Number(loserSeed);
}

/** Kept for callers that compared normalised strings directly. */
function normalizeScore(score) {
  const parsed = parseScore(score);
  return parsed ? parsed.map(([a, b]) => `${a}-${b}`).join(' ') : String(score || '').trim().toLowerCase();
}

function scoreMatchPredictions(predictions, matchResult) {
  return predictions.map(pred => {
    const { total, breakdown } = scorePrediction(pred, matchResult);
    return { predictionId: pred.id, userId: pred.user_id, points: total, breakdown };
  });
}

/**
 * Score every prediction for a completed match and roll the tournament status
 * forward. Safe to call repeatedly (e.g. when a result is corrected).
 */
// Bumped whenever scored points change, so cached tables know to rebuild.
let scoresVersion = 0;
const bumpScores = () => { scoresVersion++; };
const getScoresVersion = () => scoresVersion;

function scoreMatch(db, matchId) {
  bumpScores();
  const match = db.prepare(`
    SELECT m.*, e.format FROM matches m JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id
    WHERE m.id = ?
  `).get(matchId);
  if (!match || match.status !== 'completed' || !match.winner_name) return [];
  const preds = db.prepare('SELECT * FROM predictions WHERE match_id = ?').all(matchId);
  const results = scoreMatchPredictions(preds, match);
  // scored_at marks when a pick's points last changed, so the recap can show
  // what's new; re-saving the same result leaves it alone.
  const now = new Date().toISOString();
  const update = db.prepare(`UPDATE predictions SET points_earned = @points, is_scored = 1,
    scored_at = CASE WHEN is_scored = 0 OR points_earned IS NOT @points OR scored_at IS NULL THEN @now ELSE scored_at END
    WHERE id = @id`);
  db.transaction(() => { for (const r of results) update.run({ points: r.points, id: r.predictionId, now }); })();
  updateTournamentStatus(db, matchId);
  require('./ratings').invalidate(); // new result: ratings need rebuilding
  try { require('./notifications').notifyMatchResult(db, matchId); } catch (e) { console.error('notify failed:', e.message); }
  return results;
}

function updateTournamentStatus(db, matchId) {
  const t = db.prepare(`
    SELECT e.tournament_id AS id FROM matches m
    JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id WHERE m.id = ?
  `).get(matchId);
  if (!t) return;
  const remaining = db.prepare(`
    SELECT COUNT(*) AS c FROM matches m
    JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id
    WHERE e.tournament_id = ? AND m.status != 'completed'
      AND UPPER(m.player1_name) NOT IN ('TBD','BYE') AND UPPER(m.player2_name) NOT IN ('TBD','BYE')
  `).get(t.id);
  if (remaining.c === 0) db.prepare("UPDATE tournaments SET status = 'completed' WHERE id = ?").run(t.id);
  else db.prepare("UPDATE tournaments SET status = 'active' WHERE id = ? AND status = 'upcoming'").run(t.id);
}

module.exports = {
  SCORING,
  bumpScores,
  getScoresVersion,
  scorePrediction,
  scoreMatchPredictions,
  scoreMatch,
  isUpset,
  normalizeScore,
  parseScore,
  setsInScore,
  scoresEqual,
  validatePredictedScore,
};
