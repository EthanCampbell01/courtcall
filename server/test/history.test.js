const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer, client, admin } = require('./helpers');

let ctx, history;
const T = (guid, name, location, start, end) => ({ guid, name, location, start_date: start, end_date: end });
const calls = { search: [], scrape: [] };

// Fake tournamentsoftware: two months of listings.
const listings = {
  '2025-7': [
    T('AAAAAAAA-0000-0000-0000-000000000001', 'Ballycastle Senior Tennis Tournament 2025', 'Ballycastle Tennis Club | Ballycastle, Northern Ireland', '2025-08-09', '2025-08-16'),
    T('AAAAAAAA-0000-0000-0000-000000000002', 'Fitzwilliam Open 2025', 'Fitzwilliam LTC | Dublin', '2025-07-01', '2025-07-07'),
    T('AAAAAAAA-0000-0000-0000-000000000003', 'County Antrim Junior Tour 500 2025', 'Tennis Ulster | Antrim, Northern Ireland', '2025-07-10', '2025-07-12'),
  ],
  '2025-8': [
    T('AAAAAAAA-0000-0000-0000-000000000001', 'Ballycastle Senior Tennis Tournament 2025', 'Ballycastle Tennis Club | Ballycastle, Northern Ireland', '2025-08-09', '2025-08-16'),
    T('AAAAAAAA-0000-0000-0000-000000000004', 'CIYMS Senior Tour 500 Open 2025', "Church of Ireland Young Men's Society | Belfast, Northern Ireland", '2025-08-20', '2025-08-24'),
  ],
};
const deps = () => ({
  months: [{ year: 2025, month: 7 }, { year: 2025, month: 8 }],
  search: async (year, month) => { calls.search.push(`${year}-${month}`); return listings[`${year}-${month}`] || []; },
  scrape: async (guid, tournamentId, opts) => {
    calls.scrape.push({ guid, tournamentId, history: opts.history });
    ctx.db.prepare("INSERT INTO events (id, tournament_id, code, name) VALUES (?, ?, 'MS', 'MS')").run(`${tournamentId}-ms`, tournamentId);
    return { events: 1, matches: 0 };
  },
});

before(async () => { ctx = await bootServer(); history = require('../history'); });
after(() => ctx.server.close());

test('imports finished senior tournaments in the circuit, once each, as hidden history', async () => {
  const result = await history.importHistory(ctx.db, { circuitId: 'ti-ulster', ...deps() });
  assert.deepEqual(calls.scrape.map(c => c.guid).sort(), ['AAAAAAAA-0000-0000-0000-000000000001', 'AAAAAAAA-0000-0000-0000-000000000004']);
  assert.ok(calls.scrape.every(c => c.history === true));
  assert.equal(result.imported, 2);
  const rows = ctx.db.prepare("SELECT name, status, hidden, circuit_id, start_date FROM tournaments WHERE ti_url LIKE '%AAAAAAAA%' ORDER BY name").all();
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.status === 'completed' && r.hidden === 1 && r.circuit_id === 'ti-ulster'));
  assert.equal(rows[0].start_date, '2025-08-09');
});

test('running it again skips tournaments already imported', async () => {
  calls.scrape.length = 0;
  const result = await history.importHistory(ctx.db, { circuitId: 'ti-ulster', ...deps() });
  assert.equal(calls.scrape.length, 0);
  assert.equal(result.skipped, 2);
});

test('history tournaments stay out of the Draws list', async () => {
  const list = await client(ctx.base).get('/api/tournaments');
  assert.ok(!list.body.some(t => /Ballycastle Senior Tennis Tournament 2025/.test(t.name)));
});

test('admins can start an import and see its progress', async () => {
  history.setDefaults(deps());
  const start = await client(ctx.base).post('/api/admin/import-history', { seasons: [2025], circuit_id: 'ti-ulster' }, admin);
  assert.equal(start.status, 202);
  await history.waitForJob();
  const status = await client(ctx.base).get('/api/admin/import-history', admin);
  assert.equal(status.body.status, 'done');
  assert.equal((await client(ctx.base).post('/api/admin/import-history', { seasons: [1999] }, admin)).status, 400);
});

test('if tournamentsoftware cannot be reached at all, the job is marked failed so it retries', async () => {
  history.setDefaults({ ...deps(), search: async () => { throw new Error('ECONNREFUSED'); } });
  history.startJob({ circuitId: 'ti-ulster', seasons: [2025] }, ctx.db);
  await history.waitForJob();
  const s = history.jobStatus(ctx.db);
  assert.equal(s.status, 'failed');
  assert.match(s.error, /couldn't reach tournamentsoftware/i);
});
