const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootServer } = require('./helpers');

let ctx;
before(async () => { ctx = await bootServer(); });
after(() => ctx.server.close());

test('the old demo-data clean-up runs once and never deletes a real tournament later', () => {
  const { removeLegacySeedData } = require('../migrations');
  // Boot has already run it once. A real tournament that happens to reuse a demo id...
  ctx.db.prepare("INSERT INTO tournaments (id, name, club, dates) VALUES ('ballycastle-2026', 'Ballycastle 2026', 'Ballycastle TC', 'Aug')").run();
  removeLegacySeedData(ctx.db); // ...as on the next restart
  assert.ok(ctx.db.prepare("SELECT 1 FROM tournaments WHERE id = 'ballycastle-2026'").get(), 'real tournament was deleted');
});
