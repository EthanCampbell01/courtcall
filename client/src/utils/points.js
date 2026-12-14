// What a pick can still score: the payout fixed when it was saved, plus the sets and score bonuses.
// Matches server/scoring.js.
export const POINTS = { correctWinner: 10, correctSets: 5, correctScore: 15, perfectMatch: 10, draw: 25 };

export function maxPoints(p) {
  const winner = p.winner_points ?? (p.predicted_winner === 'Draw' ? POINTS.draw : POINTS.correctWinner);
  if (p.format === 'team_ko') return winner;
  const score = p.predicted_score ? POINTS.correctScore + POINTS.perfectMatch : 0;
  if (p.format === 'team_tie' || p.format === 'one_set') return winner + score;
  return winner + (p.predicted_sets ? POINTS.correctSets : 0) + score;
}
