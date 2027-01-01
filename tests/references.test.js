import test from 'node:test';
import assert from 'node:assert/strict';
import { findReferences, searchWithReferences } from '../server/references.js';

test('brand and abbreviated names find sourced references', () => {
  assert.ok(findReferences('EY').some(r => r.name === 'ERNST & YOUNG LLP'));
  assert.ok(findReferences('ivis labs pvt').some(r => r.cin === 'U72900KA2021PTC144893'));
  assert.equal(findReferences('unrelated xyz company').length, 0);
});

test('references remain available when the live register fails', async () => {
  const result = await searchWithReferences('IVIS Labs', { page: 1 }, async () => { throw Error('offline'); });
  assert.equal(result.records[0].cin, 'U72900KA2021PTC144893');
  assert.equal(result.partial, true);
  await assert.rejects(searchWithReferences('unknown', { page: 1 }, async () => { throw Error('offline'); }));
});

test('EY abbreviation works without calling the live register', async () => {
  const result = await searchWithReferences('EY', { page: 1 }, async () => { throw Error('unexpected'); });
  assert.equal(result.records.length, 2);
});
