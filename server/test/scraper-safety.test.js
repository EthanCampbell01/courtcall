const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { bootServer, client, admin } = require('./helpers');

let ctx, local, localBase;
before(async () => {
  ctx = await bootServer();
  // A local server standing in for an internal service the scraper must never reach.
  local = http.createServer((req, res) => {
    if (req.url === '/redirect-out') { res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' }); return res.end(); }
    res.end('internal secret');
  });
  await new Promise(r => local.listen(0, r));
  localBase = `http://127.0.0.1:${local.address().port}`;
});
after(() => { ctx.server.close(); local.close(); });

test('the scraper only fetches tournamentsoftware and playwaze hosts', async () => {
  const { fetchPage } = require('../scraper');
  await assert.rejects(fetchPage(`${localBase}/anything`), /not allowed/i);
});

test('the scraper refuses redirects to other hosts', async () => {
  const { assertAllowedUrl } = require('../scraper');
  assert.throws(() => assertAllowedUrl('http://169.254.169.254/latest/meta-data/'), /not allowed/i);
  assert.doesNotThrow(() => assertAllowedUrl('https://ti.tournamentsoftware.com/tournament/x'));
  assert.throws(() => assertAllowedUrl('https://tournamentsoftware.com.evil.example/x'), /not allowed/i);
});

test('scrape routes reject anything that is not a tournament GUID', async () => {
  const c = client(ctx.base);
  const bad = await c.post('/api/admin/scrape', { tournament_id: 'x', ti_guid: '../../evil?x=' }, admin);
  assert.equal(bad.status, 400);
  const dbg = await c.get('/api/admin/scrape-debug?ti_guid=abc%2F..', admin);
  assert.equal(dbg.status, 400);
});

test('linking a tournament needs a tournamentsoftware URL with a GUID', async () => {
  const c = client(ctx.base);
  const res = await c.post('/api/admin/link-ti', { tournament_id: 'x', ti_url: 'http://127.0.0.1/' }, admin);
  assert.equal(res.status, 400);
});

test('form posts are held to the same host allowlist', async () => {
  const { postForm } = require('../scraper');
  await assert.rejects(postForm('https://evil.example.com/x', { a: 1 }), /not allowed|allowed/i);
  await assert.rejects(postForm('http://127.0.0.1:9/x', { a: 1 }), /not allowed|allowed/i);
});
