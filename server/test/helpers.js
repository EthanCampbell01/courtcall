// Shared test harness: boots the real Express app against a throwaway SQLite file.
const fs = require('fs');
const os = require('os');
const path = require('path');

const ADMIN_KEY = 'test-admin-key-0123456789abcdef';

function bootServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'courtcall-test-'));
  process.env.DB_PATH = path.join(dir, 'test.db');
  process.env.NODE_ENV = 'test';
  process.env.ADMIN_KEY = ADMIN_KEY;
  delete process.env.ADMIN_USERS;
  const { app } = require('../index');
  const { getDb } = require('../db');
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      resolve({ server, base, db: getDb(), dir });
    });
  });
}

// Minimal cookie-aware client so each test user has its own session.
function client(base) {
  let cookie = '';
  async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, body: json, text, setCookie: set };
  }
  return {
    get: (u, h) => call('GET', u, undefined, h),
    post: (u, b, h) => call('POST', u, b ?? {}, h),
    patch: (u, b, h) => call('PATCH', u, b ?? {}, h),
    del: (u, b, h) => call('DELETE', u, b ?? {}, h),
    get cookie() { return cookie; },
  };
}

const admin = { 'x-admin-key': ADMIN_KEY };

let counter = 0;
async function registerUser(base, name) {
  const c = client(base);
  const username = `${name}_${++counter}`;
  const res = await c.post('/api/auth/register', { username, display_name: name, pin: '1234' });
  if (res.status !== 200) throw new Error(`register failed: ${res.status} ${res.text}`);
  return { c, user: res.body };
}

// Builds tournament → event → round → matches through the admin API.
async function seedDraw(base, { deadline = null, matches }) {
  const c = client(base);
  const name = `Test Open ${++counter}`;
  const t = await c.post('/api/admin/tournaments', { name, club: 'Test LTC', dates: '1-3 July 2027' }, admin);
  const e = await c.post('/api/admin/events', { tournament_id: t.body.id, code: 'MS', name: "Men's Singles" }, admin);
  const r = await c.post('/api/admin/rounds', { event_id: e.body.id, name: 'Round 1', round_order: 1, prediction_deadline: deadline }, admin);
  await c.post('/api/admin/matches', { round_id: r.body.id, matches }, admin);
  const detail = await c.get(`/api/tournaments/${t.body.id}`);
  return { tournamentId: t.body.id, roundId: r.body.id, matches: detail.body.events[0].rounds[0].matches };
}

module.exports = { bootServer, client, admin, ADMIN_KEY, registerUser, seedDraw };
