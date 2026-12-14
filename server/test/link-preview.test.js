const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { bootServer, registerUser, seedDraw } = require('./helpers');

let ctx;
before(async () => {
  // A stand-in for the built client, so the test doesn't depend on a build.
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-dist-'));
  fs.writeFileSync(path.join(dist, 'index.html'),
    '<!DOCTYPE html><html><head><title>CourtCall</title></head><body><div id="root"></div></body></html>');
  process.env.CLIENT_DIST = dist;
  ctx = await bootServer();
});
after(() => { ctx.server.close(); delete process.env.CLIENT_DIST; });

const meta = (html, prop) => {
  const m = html.match(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`));
  return m && m[1];
};

test('an invite link previews as the league, with an absolute image', async () => {
  const { c } = await registerUser(ctx.base, 'host');
  const league = (await c.post('/api/leagues', { name: 'Ballycastle Crew' })).body;
  const res = await fetch(`${ctx.base}/leagues/join?code=${league.invite_code}`);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.equal(meta(html, 'og:title'), 'Join Ballycastle Crew on CourtCall');
  assert.match(meta(html, 'og:description'), /pick/i);
  assert.equal(meta(html, 'og:image'), `${ctx.base}/og-image.png`);
  assert.equal(meta(html, 'twitter:card'), 'summary_large_image');
  assert.match(res.headers.get('cache-control'), /no-cache/);
  assert.ok(html.includes('<div id="root"></div>'));
});

test('league names are escaped in previews', async () => {
  const { c } = await registerUser(ctx.base, 'prankster');
  const league = (await c.post('/api/leagues', { name: '<script>"x" & y</script>' })).body;
  const html = await (await fetch(`${ctx.base}/leagues/join?code=${league.invite_code}`)).text();
  assert.ok(!html.includes('<script>"x"'));
  assert.equal(meta(html, 'og:title'), 'Join &lt;script&gt;&quot;x&quot; &amp; y&lt;/script&gt; on CourtCall');
});

test('a draw link previews as the tournament; anything else gets the default', async () => {
  const { tournamentId } = await seedDraw(ctx.base, { matches: [{ player1_name: 'A', player2_name: 'B' }] });
  const draw = await (await fetch(`${ctx.base}/tournament/${tournamentId}`)).text();
  assert.match(meta(draw, 'og:title'), /Test/);
  assert.match(meta(draw, 'og:title'), /CourtCall/);
  const other = await (await fetch(`${ctx.base}/leagues/join?code=NOPE99`)).text();
  assert.equal(meta(other, 'og:title'), 'CourtCall: tennis predictions');
});
