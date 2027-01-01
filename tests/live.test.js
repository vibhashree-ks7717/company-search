import test from 'node:test';
import assert from 'node:assert/strict';
import { mapLiveRecord, searchLiveCompanies } from '../server/gleif.js';
import { matchesLiveFilters } from '../src/live.js';

const sample = {
  id: '335800E7D8TEYEZOH405',
  attributes: {
    entity: { legalName: { name: 'MICROSOFT CORPORATION (INDIA) PRIVATE LIMITED' },
      registeredAs: 'U74899DL1988PTC032549', status: 'ACTIVE',
      legalAddress: { country: 'IN', region: 'IN-DL', city: 'NEW DELHI', addressLines: ['Delhi'] } },
    registration: { status: 'ISSUED', lastUpdateDate: '2026-04-19T12:00:00Z' }
  }
};
const response = data => ({ ok: true, json: async () => data });
test('maps Indian LEI records and keeps source identifiers', () => {
  const c = mapLiveRecord(sample);
  assert.equal(c.state, 'Delhi');
  assert.equal(c.cin, 'U74899DL1988PTC032549');
  assert.ok(c.source.endsWith(c.lei));
  assert.equal(mapLiveRecord({ ...sample, attributes: { entity: { ...sample.attributes.entity,
    legalAddress: { country: 'US' } } } }), null);
  assert.ok(matchesLiveFilters(c, 'Delhi', 'Active'));
  assert.ok(!matchesLiveFilters(c, 'Karnataka', ''));
});
test('queries the Indian register and supports CIN lookup', async () => {
  let url;
  const result = await searchLiveCompanies('U74899DL1988PTC032549', {
    fetchImpl: async u => { url = u; return response({ data: [sample], meta: { pagination: { total: 1, currentPage: 1, lastPage: 1 } } }); }
  });
  assert.equal(url.searchParams.get('filter[entity.registeredAs]'), 'U74899DL1988PTC032549');
  assert.equal(url.searchParams.get('filter[entity.legalAddress.country]'), 'IN');
  assert.equal(result.records[0].lei, sample.id);
});
test('uses fuzzy completions when a name has no direct matches', async () => {
  const urls = [];
  const result = await searchLiveCompanies('Microsfot', { fetchImpl: async u => {
    urls.push(u);
    if (u.pathname.endsWith('fuzzycompletions')) return response({ data: [
      { relationships: { 'lei-records': { data: { id: sample.id } } } }
    ] });
    return response({ data: u.searchParams.has('filter[lei]') ? [sample] : [] });
  } });
  assert.equal(urls.length, 3);
  assert.equal(result.similar, true);
  assert.equal(result.records[0].lei, sample.id);
});
test('reports upstream failures and skips short queries', async () => {
  await assert.rejects(searchLiveCompanies('Microsoft', { fetchImpl: async () => ({ ok: false }) }));
  const result = await searchLiveCompanies('a', { fetchImpl: async () => { throw Error('unexpected request'); } });
  assert.equal(result.records.length, 0);
});
test('retries a suggested spelling within India when fuzzy LEIs are overseas', async () => {
  const result = await searchLiveCompanies('Microsfot', { fetchImpl: async u => {
    if (u.pathname.endsWith('fuzzycompletions')) return response({ data: [
      { attributes: { value: 'Microsoft' }, relationships: { 'lei-records': { data: { id: 'OTHER' } } } }
    ] });
    if (u.searchParams.get('filter[entity.legalName]') === 'Microsoft') return response({ data: [sample] });
    return response({ data: [] });
  } });
  assert.equal(result.similar, true);
  assert.equal(result.records[0].lei, sample.id);
});
