const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { bootServer, registerUser } = require('./helpers');
const { parseFixtureList, parseCompetitionList } = require('../playwaze-parse');
const { validatePredictedScore, scorePrediction } = require('../scoring');
const { rateMatches } = require('../ratings');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

// ─── Parsing real BUCS Play markup ──────────────────────────────────

test('a league page gives every tie with its date, start time, teams and rubber score', () => {
  const ties = parseFixtureList(fixture('bucs-scottish-tier1.html'));
  assert.equal(ties.length, 20);
  assert.equal(ties.filter(t => t.status === 'completed').length, 10);
  assert.deepEqual(ties[0], {
    id: 'Fixtures/2050896-B', date: '2026-09-30', time: '15:00',
    home: "St Andrews Men's 1", away: "Stirling Men's 3", venue: 'University of St Andrews Saints Sport St',
    home_score: 0, away_score: 6, status: 'completed',
  });
  const last = ties[19];
  assert.equal(last.date, '2027-03-17');
  assert.equal(last.time, '13:00');
  assert.equal(last.status, 'upcoming');
  assert.equal(last.home_score, null);
});

test('walkovers, draws and ties without a time yet are recognised', () => {
  const [wo, draw, tbc] = parseFixtureList(fixture('bucs-odd-cases.html'));
  assert.equal(wo.status, 'walkover');
  assert.equal(draw.status, 'completed');
  assert.deepEqual([draw.home_score, draw.away_score], [3, 3]);
  assert.equal(tbc.status, 'upcoming');
  assert.equal(tbc.time, null);
  assert.equal(tbc.venue, null);
});

test('the community list gives leagues and knockouts by name', () => {
  const comps = parseCompetitionList(fixture('bucs-competitions.html'));
  assert.equal(comps.length, 8);
  const leagues = comps.filter(c => c.type === 'League');
  assert.equal(leagues.length, 6);
  assert.deepEqual(leagues[0], {
    type: 'League', id: 'Leagues/bp2p6ecjl7', key: 'bp2p6ecjl7', name: "Men's Midlands Tier 1",
    url: 'https://bucs.playwaze.com/bucs-tennis-26-27/93135rbx5l9uh/league-display/Leagues/bp2p6ecjl7',
  });
});

// ─── Team-tie predictions and scoring ───────────────────────────────

test('team tie scores are six rubbers, written home first, matching the pick', () => {
  const v = (score, pick) => validatePredictedScore(score, { format: 'team_tie', pick });
  assert.equal(v('4-2', 'home'), null);
  assert.equal(v('1-5', 'away'), null);
  assert.equal(v('3-3', 'draw'), null);
  assert.match(v('4-1', 'home'), /six rubbers/i);
  assert.match(v('2-4', 'home'), /other team/i);
  assert.match(v('4-2', 'draw'), /3-3/);
  assert.match(v('6-3 6-4', 'home'), /like 4-2/);
});

test('a team tie pays for the right result and the exact rubber score, with no set points', () => {
  const result = { format: 'team_tie', player1_name: 'A', player2_name: 'B', winner_name: 'A', score: '4-2' };
  const exact = scorePrediction({ predicted_winner: 'A', predicted_score: '4-2', winner_points: 12 }, result);
  assert.deepEqual(exact.breakdown, { winner: 12, sets: 0, score: 15, upset: 0, perfect: 10 });
  const close = scorePrediction({ predicted_winner: 'A', predicted_score: '5-1', winner_points: 12 }, result);
  assert.equal(close.total, 12);
  const draw = { ...result, winner_name: 'Draw', score: '3-3' };
  assert.equal(scorePrediction({ predicted_winner: 'Draw', predicted_score: '3-3', winner_points: 25 }, draw).total, 50);
  assert.equal(scorePrediction({ predicted_winner: 'A', predicted_score: '4-2', winner_points: 12 }, draw).total, 0);
  const walkover = { ...result, winner_name: null, score: 'W/O' };
  assert.equal(scorePrediction({ predicted_winner: 'A', predicted_score: '6-0', winner_points: 12 }, walkover).total, 0);
});

test('a draw counts as half a win in the ratings', () => {
  const r = rateMatches([{ player1_name: 'A', player2_name: 'B', winner_name: 'Draw', score: '3-3' }]);
  assert.equal(Math.round(r.get('a').rating), 1500);
  assert.equal(Math.round(r.get('b').rating), 1500);
  assert.equal(r.get('a').played, 1);
});

// ─── Importing a season ─────────────────────────────────────────────

const COMMUNITY = { slug: 'bucs-tennis-26-27', id: '93135rbx5l9uh' };

// Stands in for bucs.playwaze.com: the community list, then each league's fixtures.
function fakeSite({ scottish = fixture('bucs-scottish-tier1.html'), odd = fixture('bucs-odd-cases.html') } = {}) {
  const calls = [];
  const post = async (url, form) => {
    calls.push({ url, form });
    assert.ok(url.startsWith('https://bucs.playwaze.com/bucs-tennis-26-27/93135rbx5l9uh/'), url);
    if (url.includes('home-getapageofwhatsonforuserforcommunity')) return fixture('bucs-competitions.html');
    if (url.endsWith('/fixture-fixturelist')) {
      const comp = form['request[CompetitionIds][]'];
      if (comp === 'Leagues/pjphunszo7q3') return scottish;
      if (comp === 'Leagues/bp2p6ecjl7') return odd;
      return '';
    }
    throw new Error(`unexpected ${url}`);
  };
  return { post, calls };
}

test('a season imports as one tournament per region, a draw per league, a round per match day', async () => {
  const { importBucsSeason } = require('../bucs');
  const site = fakeSite();
  const summary = await importBucsSeason(ctx.db, { community: COMMUNITY, post: site.post, pause: 0 });
  assert.equal(summary.leagues, 6);
  assert.equal(summary.ties, 23);

  const t = ctx.db.prepare("SELECT * FROM tournaments WHERE id = 'bucs-2627-scottish'").get();
  assert.equal(t.name, 'BUCS Tennis 26-27 · Scottish');
  assert.equal(t.circuit_id, 'bucs-tennis');
  assert.equal(t.status, 'active');
  assert.equal(t.dates, 'Sep 2026 – Mar 2027');

  const ev = ctx.db.prepare("SELECT * FROM events WHERE tournament_id = 'bucs-2627-scottish'").all();
  assert.deepEqual(ev.map(e => [e.name, e.format]), [["Men's Tier 1", 'team_tie']]);
  const rounds = ctx.db.prepare('SELECT * FROM rounds WHERE event_id = ? ORDER BY round_order').all(ev[0].id);
  assert.equal(rounds.length, 13);
  assert.equal(rounds[0].name, 'Wed 30 Sep');
  assert.equal(rounds[0].prediction_deadline, '2026-09-30T15:00');
  const jan = rounds.find(r => r.name === 'Wed 27 Jan');
  const janTies = ctx.db.prepare('SELECT * FROM matches WHERE round_id = ? ORDER BY match_order').all(jan.id);
  assert.deepEqual(janTies.map(m => [m.player1_name, m.player2_name, m.status, m.scheduled_time]), [
    ["Stirling Men's 4", "Dundee Men's 1", 'upcoming', '2027-01-27T13:00'],
    ["St Andrews Men's 1", "Strathclyde Men's 1", 'upcoming', '2027-01-27T13:00'],
  ]);
  const played = ctx.db.prepare("SELECT * FROM matches WHERE id = 'bucs-2050896'").get();
  assert.deepEqual([played.status, played.winner_name, played.score], ['completed', "Stirling Men's 3", '0-6']);

  const midlands = ctx.db.prepare("SELECT m.* FROM matches m JOIN rounds r ON m.round_id = r.id JOIN events e ON r.event_id = e.id WHERE e.tournament_id = 'bucs-2627-midlands' ORDER BY r.round_order").all();
  assert.deepEqual(midlands.map(m => [m.status, m.winner_name, m.score]), [
    ['completed', null, 'W/O'], ['completed', 'Draw', '3-3'], ['upcoming', null, null],
  ]);
  // No start time yet: picks close at noon on the day.
  const tbc = ctx.db.prepare("SELECT r.prediction_deadline FROM matches m JOIN rounds r ON m.round_id = r.id WHERE m.id = 'bucs-2050993'").get();
  assert.equal(tbc.prediction_deadline, '2027-01-27T12:00');
  // Only leagues are fetched, politely: one list request plus one per league.
  assert.equal(site.calls.length, 7);
});

test('picks on a BUCS tie: home, away or draw, with the payout fixed when saved', async () => {
  const { c } = await registerUser(ctx.base, 'student');
  const tie = ctx.db.prepare("SELECT * FROM matches WHERE id = 'bucs-2050897'").get(); // Stirling 3 v Dundee 1, 17 Mar 2027
  const draw = await c.post('/api/predictions', { match_id: tie.id, predicted_winner: 'Draw', predicted_score: '3-3' });
  assert.equal(draw.status, 200);
  assert.equal(draw.body.winner_points, 25);
  const bad = await c.post('/api/predictions', { match_id: tie.id, predicted_winner: tie.player1_name, predicted_score: '4-1' });
  assert.equal(bad.status, 400);
  const home = await c.post('/api/predictions', { match_id: tie.id, predicted_winner: tie.player1_name, predicted_score: '4-2' });
  assert.equal(home.status, 200);
  assert.ok(home.body.winner_points >= 5 && home.body.winner_points <= 30);

  const detail = (await c.get('/api/tournaments/bucs-2627-scottish')).body;
  const shown = detail.events[0].rounds.flatMap(r => r.matches).find(m => m.id === tie.id);
  assert.equal(shown.odds.draw, 25);
  assert.ok(shown.odds.player1 > 0);
});

test('re-importing updates results and times without touching picks', async () => {
  const { importBucsSeason } = require('../bucs');
  // Stirling 3 v Dundee 1 has been played: 4-2 to Stirling.
  const scottish = fixture('bucs-scottish-tier1.html').replace(
    /(data-id="Fixtures\/2050897-B"[\s\S]*?<div style="">\n)<div class="fixture-list-time">13:00<\/div>/,
    '$1<div class="score-display">\n<span>4</span>\n<span class="result-dash">-</span>\n<span>2</span>\n</div>');
  await importBucsSeason(ctx.db, { community: COMMUNITY, post: fakeSite({ scottish }).post, pause: 0 });
  const tie = ctx.db.prepare("SELECT * FROM matches WHERE id = 'bucs-2050897'").get();
  assert.deepEqual([tie.status, tie.winner_name, tie.score], ['completed', "Stirling Men's 3", '4-2']);
  const pick = ctx.db.prepare("SELECT p.* FROM predictions p JOIN users u ON p.user_id = u.id WHERE u.display_name = 'student' AND p.match_id = 'bucs-2050897'").get();
  assert.equal(pick.predicted_score, '4-2');
  assert.equal(pick.points_earned, pick.winner_points + 15 + 10);
});

test('admins can see the BUCS season and switch it; a bad address is refused', async () => {
  const { client, admin } = require('./helpers');
  const c = client(ctx.base);
  const info = await c.get('/api/admin/bucs', admin);
  assert.equal(info.status, 200);
  assert.deepEqual(info.body.community, { slug: 'bucs-tennis-26-27', id: '93135rbx5l9uh' });
  const bad = await c.post('/api/admin/bucs/import', { season_url: 'https://evil.example.com/bucs-tennis-27-28/abc123' }, admin);
  assert.equal(bad.status, 400);
  const { c: player } = await registerUser(ctx.base, 'fresher');
  assert.equal((await player.post('/api/admin/bucs/import', {})).status, 403);
  const bucs = require('../bucs');
  assert.deepEqual(bucs.parseCommunityUrl('https://bucs.playwaze.com/bucs-tennis-27-28/x1y2z3a4/league-displayleague?leagueId=1'), { slug: 'bucs-tennis-27-28', id: 'x1y2z3a4' });
});

test('the BUCS circuit is pointed at the 2026-27 season once', () => {
  const { pointBucsAtCurrentSeason } = require('../migrations');
  ctx.db.prepare("UPDATE circuits SET data_source_config = ? WHERE id = 'bucs-tennis'").run(JSON.stringify({ communitySlug: 'bucs-tennis-25-26' }));
  ctx.db.prepare("DELETE FROM app_settings WHERE key = 'bucs:season-2026-27'").run();
  pointBucsAtCurrentSeason(ctx.db);
  const cfg = JSON.parse(ctx.db.prepare("SELECT data_source_config FROM circuits WHERE id = 'bucs-tennis'").get().data_source_config);
  assert.deepEqual([cfg.communitySlug, cfg.communityId], ['bucs-tennis-26-27', '93135rbx5l9uh']);
});

test('the form guide shows a drawn tie as D, not a loss', () => {
  const { formFor } = require('../form');
  // Stirling Men's 4 v Dundee Men's 1 finishes 3-3.
  ctx.db.prepare("UPDATE matches SET status = 'completed', winner_name = 'Draw', score = '3-3' WHERE id = 'bucs-2050905'").run();
  const f = formFor(ctx.db, "Dundee Men's 1");
  const drawn = f.recent.find(r => r.match_id === 'bucs-2050905');
  assert.equal(drawn.result, 'D');
  assert.equal(f.played, f.won + f.lost + f.drawn);
});
