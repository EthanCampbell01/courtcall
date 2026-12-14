const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin, seedDraw } = require('./helpers');
const { endDateOf, refreshTournamentStatuses } = require('../tournament-status');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

test('the last day of a tournament is read from the dates as clubs write them', () => {
  assert.equal(endDateOf('14-16 Dec 2026'), '2026-12-16');
  assert.equal(endDateOf('1-3 July 2027'), '2027-07-03');
  assert.equal(endDateOf('28 Jun - 2 Jul 2026'), '2026-07-02');
  assert.equal(endDateOf('Sat 5 April 2026'), '2026-04-05');
  assert.equal(endDateOf('Nov 2026 – Feb 2027'), '2027-02-28', 'a month on its own means its last day');
  assert.equal(endDateOf('30 Dec - 2 Jan', '2026-12-30'), '2027-01-02', 'no year: from the start date, over New Year');
  assert.equal(endDateOf('3/30/2026 – 4/2/2026'), '2026-04-02', "tournamentsoftware's month-first dates");
  assert.equal(endDateOf('7 April 2026 – 10 April 2026'), '2026-04-10');
  assert.equal(endDateOf('TBC'), null);
  assert.equal(endDateOf(''), null);
});

const status = (id) => ctx.db.prepare('SELECT status FROM tournaments WHERE id = ?').get(id).status;
const setDates = (id, dates, start) => ctx.db.prepare('UPDATE tournaments SET dates = ?, start_date = ? WHERE id = ?').run(dates, start, id);

test('a tournament whose matches are all played is finished', async () => {
  const d = await seedDraw(ctx.base, { deadline: '2026-06-01T10:00', matches: [
    { player1_name: 'Ann Able', player2_name: 'Bea Bold' },
    { player1_name: 'Cat Cole', player2_name: 'Dee Dunn' },
  ] });
  setDates(d.tournamentId, '1-2 Jun 2026', '2026-06-01');
  const c = client(ctx.base);
  await c.post('/api/admin/results', { match_id: d.matches[0].id, winner_name: 'Ann Able', score: '6-1 6-1' }, admin);
  refreshTournamentStatuses(ctx.db, new Date('2026-06-01T15:00Z'));
  assert.equal(status(d.tournamentId), 'active', 'one match still to play');
  await c.post('/api/admin/results', { match_id: d.matches[1].id, winner_name: 'Dee Dunn', score: '6-4 6-4' }, admin);
  refreshTournamentStatuses(ctx.db, new Date('2026-06-01T18:00Z'));
  assert.equal(status(d.tournamentId), 'completed');
});

test('a tournament a week past its last day is finished even if some results never came in', async () => {
  const d = await seedDraw(ctx.base, { deadline: '2026-04-04T10:00', matches: [
    { player1_name: 'Eve Egan', player2_name: 'Fay Ford' },
    { player1_name: 'TBD', player2_name: 'TBD' },
  ] });
  setDates(d.tournamentId, '4-5 April 2026', '2026-04-04');
  refreshTournamentStatuses(ctx.db, new Date('2026-04-08T12:00Z'));
  assert.notEqual(status(d.tournamentId), 'completed', 'only three days after');
  refreshTournamentStatuses(ctx.db, new Date('2026-04-13T12:00Z'));
  assert.equal(status(d.tournamentId), 'completed');
});

test('a tournament with matches still open to pick is never closed early, and goes live when it starts', async () => {
  const d = await seedDraw(ctx.base, { deadline: '2026-07-03T10:00', matches: [{ player1_name: 'Gus Gray', player2_name: 'Hal Hart' }] });
  setDates(d.tournamentId, '1-3 July 2026', '2026-07-01');
  await client(ctx.base).post('/api/admin/matches', { round_id: d.roundId, matches: [{ player1_name: 'Max Moss', player2_name: 'Bye' }] }, admin);
  ctx.db.prepare("UPDATE matches SET status = 'completed', winner_name = 'Max Moss', score = 'Bye' WHERE player2_name = 'Bye'").run();
  refreshTournamentStatuses(ctx.db, new Date('2026-06-20T12:00Z'));
  assert.equal(status(d.tournamentId), 'upcoming', 'a bye settled in advance does not start it');
  refreshTournamentStatuses(ctx.db, new Date('2026-07-01T12:00Z'));
  assert.equal(status(d.tournamentId), 'active');
  // Dates typed wrongly (already "over"), but the draw still takes picks: stays open.
  setDates(d.tournamentId, '1-3 July 2025', '2025-07-01');
  refreshTournamentStatuses(ctx.db, new Date('2026-07-01T12:00Z'));
  assert.equal(status(d.tournamentId), 'active');
});

test('a finished tournament reopens if new matches are added to its draw', async () => {
  const d = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [{ player1_name: 'Ida Ivy', player2_name: 'Jo Jay' }] });
  ctx.db.prepare("UPDATE tournaments SET status = 'completed' WHERE id = ?").run(d.tournamentId);
  refreshTournamentStatuses(ctx.db, new Date('2026-12-14T12:00Z'));
  assert.notEqual(status(d.tournamentId), 'completed');
});

test('a tournament whose draw never came out closes once its dates are well past; imported history is left alone', async () => {
  const c = client(ctx.base);
  const gone = (await c.post('/api/admin/tournaments', { name: 'Never Drawn Open', club: 'Test LTC', dates: '1-3 Aug 2025' }, admin)).body;
  const soon = (await c.post('/api/admin/tournaments', { name: 'Coming Soon Open', club: 'Test LTC', dates: '9-10 Jan 2027' }, admin)).body;
  ctx.db.prepare("UPDATE tournaments SET status = 'upcoming' WHERE id IN (?, ?)").run(gone.id, soon.id);
  const hidden = await seedDraw(ctx.base, { deadline: '2099-01-01T10:00', matches: [{ player1_name: 'Kim Kay', player2_name: 'Lou Lee' }] });
  ctx.db.prepare("UPDATE tournaments SET hidden = 1, status = 'completed' WHERE id = ?").run(hidden.tournamentId);
  refreshTournamentStatuses(ctx.db, new Date('2026-12-14T12:00Z'));
  assert.equal(status(gone.id), 'completed');
  assert.equal(status(soon.id), 'upcoming', 'draws often come out late: a future tournament waits for one');
  assert.equal(status(hidden.tournamentId), 'completed');
});
