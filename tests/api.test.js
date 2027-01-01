import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createCompanySearchHandler } from '../server/company-api.js';
import { createAppServer } from '../server/http.js';

async function listen(server, t) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('application serves the frontend, dataset and health endpoint', async t => {
  const base = await listen(createAppServer(), t);
  const health = await (await fetch(base + '/api/health')).json();
  assert.equal(health.status, 'ok');
  assert.equal(health.service, 'filesure-company-search');
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Company records/);
  const csv = await fetch(base + '/data/companies.csv');
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /company_number,name,old_name/);
  assert.equal((await fetch(base + '/src/live.js')).status, 200);
});

test('search API validates input, caches results and reports provider failure', async t => {
  let calls = 0, time = 1000;
  const handler = createCompanySearchHandler({
    now: () => time,
    search: async (q, { page }) => {
      calls++;
      if (q === 'unavailable') throw new Error('upstream unavailable');
      return { records: [{ name: q }], page, total: 1, lastPage: 1 };
    }
  });
  const base = await listen(createServer(handler), t);
  assert.equal((await fetch(base + '/api/company-search?q=ab')).status, 400);
  assert.equal((await fetch(base + '/api/company-search?q=Microsoft&page=0')).status, 400);
  assert.equal((await fetch(base + '/api/company-search?q=Microsoft&page=abc')).status, 400);
  assert.equal((await fetch(base + '/api/company-search?q=Microsoft', { method: 'POST' })).status, 405);
  const first = await (await fetch(base + '/api/company-search?q=Microsoft')).json();
  assert.equal(first.records[0].name, 'Microsoft');
  await fetch(base + '/api/company-search?q=microsoft');
  assert.equal(calls, 1);
  time += 61000;
  await fetch(base + '/api/company-search?q=Microsoft');
  assert.equal(calls, 2);
  assert.equal((await fetch(base + '/api/company-search?q=unavailable')).status, 503);
});
