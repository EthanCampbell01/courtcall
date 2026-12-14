// Parser tests against real tournamentsoftware markup (see fixtures/).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseDrawPage, parseTournamentList, inferFormat, splitConsolation } = require('../scraper');

const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'ti-draw-blocks.html'), 'utf8');
const byId = Object.fromEntries(parseDrawPage(html).map(m => [m.tiMatchId, m]));

test('seeds are read from "[n]" and removed from the name', () => {
  const m = byId['8'];
  assert.equal(m.player1_name, 'Feargal Patrick Mckiernan');
  assert.equal(m.player1_seed, 1);
  assert.equal(m.player2_seed, null);
  assert.equal(m.winner_name, 'Feargal Patrick Mckiernan');
});

test('a single-set score is read from player 1\'s side', () => {
  assert.equal(byId['8'].score, '10-3');
  assert.equal(byId['8'].sets_played, 1);
  assert.equal(byId['383'].score, '2-10');
  assert.equal(byId['383'].winner_name, 'Katherine Mills');
});

test('a best-of-three score with a match tiebreak is read in full', () => {
  const m = byId['900'];
  assert.equal(m.score, '6-4 6-7 10-8');
  assert.equal(m.sets_played, 3);
  assert.equal(m.player1_seed, 2);
  assert.equal(m.player2_seed, 1);
});

test('the H2H button is never mistaken for a player', () => {
  for (const m of Object.values(byId)) {
    assert.notEqual(m.player1_name, 'H2H');
    assert.notEqual(m.player2_name, 'H2H');
  }
  assert.equal(byId['85'].player2_name, 'TBD');
});

test('doubles teams keep both partners', () => {
  assert.equal(byId['196'].player1_name, 'Dominic Mcgowan / Maurice Roberts');
  assert.equal(byId['196'].player2_name, 'Trevor Mccallum / Mark Watson');
  assert.equal(byId['196'].winner_name, 'Dominic Mcgowan / Maurice Roberts');
});

test('byes are recognised', () => {
  assert.equal(byId['16'].player2_name, 'Bye');
});

test('scheduled times come from the match footer', () => {
  assert.equal(byId['8'].scheduled_time, '2026-08-11T14:00');
});

test('an event\'s format is inferred from its results', () => {
  assert.equal(inferFormat([{ score: '10-3' }, { score: '2-10' }, { score: null }]), 'one_set');
  assert.equal(inferFormat([{ score: '6-3 6-4' }, { score: '6-4 6-7 10-8' }, { score: '6-1' }]), 'best_of_3');
  assert.equal(inferFormat([]), null); // not enough results yet: keep whatever is stored
});

test('consolation rounds are split into their own event', () => {
  const { main, consolation } = splitConsolation(Object.values(byId));
  assert.ok(main.every(m => !/consolation/i.test(m.roundName)));
  assert.deepEqual(consolation.map(m => m.tiMatchId), ['85']);
});

test('tournament search results include their start date', () => {
  const list = `<li class="list__item"> <a href="/sport/tournament?id=2D483C0D-8D5D-4F96-8DE3-8D082524570B" class="media__img"><img alt="x"></a>
    <h4 class="media__title"> <a href="/sport/tournament?id=2D483C0D-8D5D-4F96-8DE3-8D082524570B" title="Ballycastle Senior Tennis Tournament 2026" class="media__link"><span class="nav-link__value">Ballycastle Senior Tennis Tournament 2026</span></a></h4>
    <small class="media__subheading"><span class="nav-link"><svg class="icon-marker nav-link__prefix"></svg><span class="nav-link__value"> Ballycastle Tennis Club | Ballycastle, Northern Ireland </span></span></small>
    ${'<span class="filler"></span>'.repeat(40)}
    <small class="media__subheading media__subheading--muted"><span class="nav-link__value"><time datetime="2026-08-08 00:00">08/08/2026</time> to <time datetime="2026-08-15 23:59">15/08/2026</time></span></small></li>`;
  const [t] = parseTournamentList(list);
  assert.equal(t.start_date, '2026-08-08');
  assert.equal(t.end_date, '2026-08-15');
});
