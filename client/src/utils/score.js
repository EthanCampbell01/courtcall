// Mirrors server/scoring.js validatePredictedScore so players see problems
// while typing. The server re-checks everything; this is only for feedback.

export function parseScore(score) {
  if (!score) return null;
  const sets = String(score).replace(/,/g, ' ').trim().split(/\s+/).filter(Boolean);
  const out = [];
  for (const set of sets) {
    const m = set.replace(/\(\d+\)/g, '').match(/^(\d{1,2})[-–](\d{1,2})$/);
    if (!m) return null;
    out.push([Number(m[1]), Number(m[2])]);
  }
  return out.length ? out : null;
}

/** Returns an error message, or null if the score is valid for this pick. */
export function validatePredictedScore(score, { winnerIsPlayer1, sets, format }) {
  const parsed = parseScore(score);
  if (format === 'one_set') {
    if (!parsed || parsed.length !== 1) return 'Enter one set, like 10-4';
    const [x, y] = parsed[0];
    const hi = Math.max(x, y), lo = Math.min(x, y);
    if (hi === lo || hi < 4 || hi > 20) return `${x}-${y} isn't a valid one-set score`;
    if ((x > y) !== winnerIsPlayer1) return 'This score has the other player winning';
    return null;
  }
  if (!parsed) return 'Enter scores like 6-3 6-4';
  for (let i = 0; i < parsed.length; i++) {
    const [x, y] = parsed[i];
    const hi = Math.max(x, y), lo = Math.min(x, y);
    const isDecider = i === 2;
    const matchTiebreak = isDecider && hi >= 10 && hi - lo >= 2 && (hi === 10 || hi - lo === 2);
    const normalSet = (hi === 6 && lo <= 4) || (hi === 7 && (lo === 5 || lo === 6));
    if (!normalSet && !matchTiebreak) {
      return isDecider
        ? `Set 3 (${x}-${y}) should be a set like 6-4, or a match tiebreak like 10-8`
        : `Set ${i + 1} (${x}-${y}) isn't a valid set score`;
    }
  }
  if (sets && parsed.length !== Number(sets)) return `Fill in all ${sets} sets, or clear the score`;
  const sets1 = parsed.filter(([x, y]) => x > y).length;
  const sets2 = parsed.length - sets1;
  if (Math.max(sets1, sets2) !== 2 || sets1 === sets2) return 'The winner needs exactly two sets';
  if ((sets1 > sets2) !== winnerIsPlayer1) return 'This score has the other player winning';
  return null;
}
