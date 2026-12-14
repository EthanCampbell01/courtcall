const { test } = require('node:test');
const assert = require('node:assert/strict');
const { scorePrediction, scoresEqual, parseScore, setsInScore } = require('../scoring');

const match = { player1_name: 'Ann', player2_name: 'Bea', player1_seed: 1, player2_seed: null };

test('a perfect call scores 40 points', () => {
  const r = scorePrediction(
    { predicted_winner: 'Ann', predicted_sets: 2, predicted_score: '6-3 6-4' },
    { ...match, winner_name: 'Ann', score: '6-3 6-4', sets_played: 2 },
  );
  assert.equal(r.total, 40);
});

test('exact score matches when written from the winner\'s side', () => {
  assert.ok(scoresEqual('3-6 4-6', '6-3 6-4'));
});

test('tiebreak points are ignored when comparing scores', () => {
  assert.ok(scoresEqual('7-6(5) 6-4', '7-6 6-4'));
  assert.ok(scoresEqual('7-6 6-4', '7-6(3) 6-4'));
});

test('different scorelines do not match', () => {
  assert.ok(!scoresEqual('6-3 6-4', '6-4 6-3'));
});

test('a match tiebreak third set (10-8) parses as a set', () => {
  assert.deepEqual(parseScore('6-3 3-6 10-8'), [[6, 3], [3, 6], [10, 8]]);
});

test('sets played is derived from the score when missing', () => {
  const r = scorePrediction(
    { predicted_winner: 'Bea', predicted_sets: 3, predicted_score: null },
    { ...match, winner_name: 'Bea', score: '3-6 6-3 10-7', sets_played: null },
  );
  assert.equal(r.breakdown.sets, 5);
  assert.equal(r.breakdown.upset, 8);
  assert.equal(setsInScore('3-6 6-3 10-7'), 3);
});

test('walkovers award winner points only', () => {
  const r = scorePrediction(
    { predicted_winner: 'Ann', predicted_sets: 2, predicted_score: '6-0 6-0' },
    { ...match, winner_name: 'Ann', score: 'W/O', sets_played: null },
  );
  assert.equal(r.total, 10);
});

const { validatePredictedScore } = require('../scoring');

test('one-set events: an exact score earns the score and perfect bonus, no set points', () => {
  const r = scorePrediction(
    { predicted_winner: 'Ann', predicted_sets: null, predicted_score: '10-4' },
    { ...match, winner_name: 'Ann', score: '10-4', sets_played: 1, format: 'one_set' },
  );
  assert.equal(r.breakdown.sets, 0);
  assert.equal(r.total, 10 + 15 + 10);
});

test('one-set events accept a single set score like 10-4 or 9-7', () => {
  assert.equal(validatePredictedScore('10-4', { winnerIsPlayer1: true, format: 'one_set' }), null);
  assert.equal(validatePredictedScore('7-9', { winnerIsPlayer1: false, format: 'one_set' }), null);
  assert.match(validatePredictedScore('6-3 6-4', { winnerIsPlayer1: true, format: 'one_set' }), /one set/i);
  assert.match(validatePredictedScore('4-10', { winnerIsPlayer1: true, format: 'one_set' }), /other player/i);
});
