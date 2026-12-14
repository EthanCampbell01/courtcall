const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bootServer, registerUser } = require('./helpers');
const { parseKnockout } = require('../playwaze-parse');
const { validatePredictedScore, scorePrediction } = require('../scoring');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

// ─── Parsing a real BUCS Play cup page ──────────────────────────────

test('a cup page gives its rounds and every tie, with byes, walkovers and results', () => {
  const cup = parseKnockout(fixture('bucs-cup.html'));
  assert.equal(cup.id, 'tournaments/imh1xi8f91a');
  assert.equal(cup.name, "Men's Midlands Conference Cup");
  assert.deepEqual(cup.rounds.map(r => [r.number, r.name, r.play_by]), [
    [1, 'Round 1', '2026-11-22'], [2, 'Round 2', '2027-02-07'], [3, 'Quarter-Final', '2027-02-21'], [4, 'Final', '2027-03-10'],
  ]);

  const [bye, win, , awayWin, walkover, , byeAway] = cup.rounds[0].ties;
  assert.deepEqual(bye, {
    id: 'Fixtures/gp92itwdcfiz', home: "Nottingham Trent Men's 3", away: null, date: '2026-11-11', time: null,
    status: 'bye', winner: "Nottingham Trent Men's 3", home_score: null, away_score: null,
  });
  assert.deepEqual(win, {
    id: 'Fixtures/8gzvn9tub1v8yg', home: "Cambridge Men's 3", away: "East Anglia Men's 2", date: '2026-11-11', time: '11:00',
    status: 'completed', winner: "Cambridge Men's 3", home_score: 5, away_score: 1,
  });
  assert.equal(awayWin.winner, "Cambridge Men's 1");
  assert.deepEqual([awayWin.home_score, awayWin.away_score], [0, 4], 'a cup tie can stop once it is won');
  // BUCS doesn't say who got the walkover: the team in the next round did.
  assert.equal(walkover.status, 'walkover');
  assert.equal(walkover.winner, "Nottingham Trent Men's 2");
  assert.equal(byeAway.status, 'bye');
  assert.equal(byeAway.home, null);
  assert.equal(byeAway.winner, "Loughborough Men's 5");

  const qf = cup.rounds[2].ties[0];
  assert.equal(qf.status, 'upcoming');
  assert.equal(qf.date, '2027-02-10');
  assert.equal(qf.time, null);
  const final = cup.rounds[3].ties[0];
  assert.deepEqual([final.home, final.away, final.status], [null, null, 'upcoming']);
});

test('a later-round tie with only one team known yet is still to play, not a bye', () => {
  const side = (name, prev) => ({ Members: name ? [{ Id: 'teams/1', Name: name }] : [], Scores: [null], PreviousMatchId: prev || null });
  const data = { Tournament: { Id: 'tournaments/x', Name: 'Cup', Rounds: [{ Number: 3, Name: 'Semi-Final', PlayBy: '/Date(1804377600000)/', Matches: [
    { Id: 'Fixtures/sf1', Result: 0, WinningSide: '', PlayedOn: '/Date(1803427200000)/', Time: null, Home: side("Durham Men's 1", 'Fixtures/qf1'), Away: side(null) },
  ] }] } };
  const [tie] = parseKnockout(`<script>var data = ${JSON.stringify(data)};</script>`).rounds[0].ties;
  assert.deepEqual([tie.home, tie.away, tie.status, tie.winner], ["Durham Men's 1", null, 'upcoming', null]);
});

test('a page without draw data parses as nothing rather than throwing', () => {
  assert.equal(parseKnockout('<html><body>Login</body></html>'), null);
  assert.equal(parseKnockout('<script>var data = {"Tournament": {"Rounds": [ broken'), null);
});

// ─── Cup ties: pick the team that goes through ──────────────────────

test('a cup tie is winner-only: no draw, no rubber score', () => {
  assert.match(validatePredictedScore('4-2', { format: 'team_ko', pick: 'home' }), /winner/i);
  const result = { winner_name: 'A', score: '4-0', format: 'team_ko' };
  const right = scorePrediction({ predicted_winner: 'A', winner_points: 14 }, result);
  assert.equal(right.total, 14, 'just the payout for backing the team that went through');
  assert.equal(scorePrediction({ predicted_winner: 'B', winner_points: 9 }, result).total, 0);
});

// ─── Import ─────────────────────────────────────────────────────────

test('importing the season adds the cups as knockout draws you can pick, alongside the leagues', async () => {
  const { importBucsSeason } = require('../bucs');
  const gets = [];
  const summary = await importBucsSeason(ctx.db, {
    community: { slug: 'bucs-tennis-26-27', id: '93135rbx5l9uh' }, pause: 0,
    post: async (url, form) => (url.includes('whatson') ? fixture('bucs-competitions.html')
      : form['request[CompetitionIds][]'] === 'Leagues/pjphunszo7q3' ? fixture('bucs-scottish-tier1.html') : ''),
    get: async (url) => { gets.push(url); return fixture('bucs-cup.html'); },
  });
  assert.equal(summary.cups, 1);
  assert.deepEqual(gets, ['https://bucs.playwaze.com/bucs-tennis-26-27/93135rbx5l9uh/tournament-display/tournaments/imh1xi8f91a']);

  const t = ctx.db.prepare("SELECT * FROM tournaments WHERE id = 'bucs-2627-cups'").get();
  assert.equal(t.name, 'BUCS Tennis 26-27 · Cups');
  assert.equal(t.circuit_id, 'bucs-tennis');
  assert.equal(t.status, 'active');

  const ev = ctx.db.prepare("SELECT * FROM events WHERE id = 'bucs-2627-imh1xi8f91a'").get();
  assert.equal(ev.name, "Men's Midlands Conference Cup");
  assert.equal(ev.format, 'team_ko');
  const rounds = ctx.db.prepare('SELECT * FROM rounds WHERE event_id = ? ORDER BY round_order').all(ev.id);
  assert.deepEqual(rounds.map(r => r.name), ['Round 1', 'Round 2', 'Quarter-Final', 'Final']);
  assert.equal(rounds[0].prediction_deadline, '2026-11-11T11:00', 'picks close at the round\'s first start');
  assert.equal(rounds[2].prediction_deadline, '2027-02-10T12:00', 'no start times yet: midday on the day');

  const matches = ctx.db.prepare('SELECT m.* FROM matches m WHERE m.round_id = ? ORDER BY m.match_order').all(rounds[0].id);
  assert.equal(matches.length, 8, 'byes stay in the draw so the bracket lines up');
  const [bye, win] = matches;
  assert.deepEqual([bye.player1_name, bye.player2_name, bye.status, bye.winner_name, bye.score],
    ["Nottingham Trent Men's 3", 'Bye', 'completed', "Nottingham Trent Men's 3", 'Bye']);
  assert.deepEqual([win.id, win.score, win.winner_name, win.scheduled_time],
    ['bucs-ko-8gzvn9tub1v8yg', '5-1', "Cambridge Men's 3", '2026-11-11T11:00']);
  const wo = matches.find(m => m.id === 'bucs-ko-mvco8uzr9iih9');
  assert.deepEqual([wo.score, wo.winner_name], ['W/O', "Nottingham Trent Men's 2"]);
  const final = ctx.db.prepare('SELECT * FROM matches WHERE round_id = ?').get(rounds[3].id);
  assert.deepEqual([final.player1_name, final.player2_name], ['TBD', 'TBD']);

  // A quarter-final can be picked: the team, nothing else.
  const { c } = await registerUser(ctx.base, 'cupfan');
  const qf = ctx.db.prepare('SELECT * FROM matches WHERE round_id = ? ORDER BY match_order').get(rounds[2].id);
  const draw = await c.post('/api/predictions', { match_id: qf.id, predicted_winner: 'Draw' });
  assert.equal(draw.status, 400);
  const ok = await c.post('/api/predictions', { match_id: qf.id, predicted_winner: qf.player2_name });
  assert.equal(ok.status, 200, ok.text);
  const withScore = await c.post('/api/predictions', { match_id: qf.id, predicted_winner: qf.player1_name, predicted_score: '4-2' });
  assert.equal(withScore.status, 400);

  // Re-importing changes nothing and keeps the pick.
  await importBucsSeason(ctx.db, {
    community: { slug: 'bucs-tennis-26-27', id: '93135rbx5l9uh' }, pause: 0,
    post: async (url) => (url.includes('whatson') ? fixture('bucs-competitions.html') : ''),
    get: async () => fixture('bucs-cup.html'),
  });
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM predictions WHERE match_id = ?').get(qf.id).n, 1);
});

test('a cup that fails to load is reported and the rest of the season still imports', async () => {
  const { importBucsSeason } = require('../bucs');
  const summary = await importBucsSeason(ctx.db, {
    community: { slug: 'bucs-tennis-26-27', id: '93135rbx5l9uh' }, pause: 0,
    post: async (url, form) => (url.includes('whatson') ? fixture('bucs-competitions.html')
      : form['request[CompetitionIds][]'] === 'Leagues/pjphunszo7q3' ? fixture('bucs-scottish-tier1.html') : ''),
    get: async () => '<html>maintenance</html>',
  });
  assert.equal(summary.cups, 0);
  assert.ok(summary.errors.some(e => e.includes("Men's Midlands Conference Cup")));
  assert.ok(summary.ties > 0);
});
