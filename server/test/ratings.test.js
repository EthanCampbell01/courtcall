const { test } = require('node:test');
const assert = require('node:assert/strict');
const { rateMatches, winChance, payoutFor } = require('../ratings');

const m = (p1, p2, winner, score, t) => ({ player1_name: p1, player2_name: p2, winner_name: winner, score, when: t });

test('everyone starts at 1500 and a win moves both players', () => {
  const r = rateMatches([m('Ann', 'Bea', 'Ann', '6-4 6-4', 1)]);
  assert.ok(r.get('ann').rating > 1500);
  assert.ok(r.get('bea').rating < 1500);
  assert.equal(r.get('ann').played, 1);
});

test('beating a stronger player earns more than beating a weaker one', () => {
  const history = [
    m('Strong', 'X1', 'Strong', '6-0 6-0', 1), m('Strong', 'X2', 'Strong', '6-0 6-0', 2), m('Strong', 'X3', 'Strong', '6-0 6-0', 3),
    m('Weak', 'Y1', 'Y1', '6-0 6-0', 4), m('Weak', 'Y2', 'Y2', '6-0 6-0', 5),
  ];
  const beatStrong = rateMatches([...history, m('Cat', 'Strong', 'Cat', '6-4 6-4', 9)]).get('cat').rating;
  const beatWeak = rateMatches([...history, m('Dan', 'Weak', 'Dan', '6-4 6-4', 9)]).get('dan').rating;
  assert.ok(beatStrong > beatWeak + 2, `${beatStrong} vs ${beatWeak}`);
});

test('a big win counts for more than a close one', () => {
  const big = rateMatches([m('Ann', 'Bea', 'Ann', '10-2', 1)]).get('ann').rating;
  const close = rateMatches([m('Ann', 'Bea', 'Ann', '10-8', 1)]).get('ann').rating;
  assert.ok(big > close);
});

test('walkovers and byes do not change ratings', () => {
  const r = rateMatches([m('Ann', 'Bea', 'Ann', 'W/O', 1), m('Ann', 'Bye', 'Ann', 'Bye', 2)]);
  assert.equal(r.get('ann'), undefined);
});

test('seeds, case and spacing do not split a player into two', () => {
  const r = rateMatches([m('Ann Lee [1]', 'Bea', 'Ann Lee [1]', '6-1 6-1', 1), m('ann  lee', 'Cy', 'ann  lee', '6-1 6-1', 2)]);
  assert.equal(r.get('ann lee').played, 2);
});

test('with no information the chance is even', () => {
  const c = winChance({ ratings: new Map(), player1: 'A', player2: 'B' });
  assert.equal(c.player1, 0.5);
  assert.equal(c.basis, 'none');
});

test('seeding alone makes the seed the favourite', () => {
  const c = winChance({ ratings: new Map(), player1: 'A', player2: 'B', seed1: 1, seed2: null });
  assert.ok(c.player1 > 0.65 && c.player1 < 0.85, String(c.player1));
  assert.equal(c.basis, 'seeding');
});

test('a well-established rating outweighs seeding', () => {
  const ratings = rateMatches(Array.from({ length: 12 }, (_, i) => m('B', `Z${i}`, 'B', '6-0 6-0', i)));
  const c = winChance({ ratings, player1: 'A', player2: 'B', seed1: 1, seed2: null });
  assert.ok(c.player2 > 0.5, `rated B should be favourite over seeded but unrated A: ${c.player2}`);
});

test('payouts: even pays 10, underdogs more, favourites less, within 5-30', () => {
  assert.equal(payoutFor(0.5).points, 10);
  assert.equal(payoutFor(0.25).points, 20);
  assert.equal(payoutFor(0.75).points, 7);
  assert.equal(payoutFor(0.02).points, 30);
  assert.equal(payoutFor(0.99).points, 5);
});
