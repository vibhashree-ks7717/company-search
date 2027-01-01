import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCSV, prepareCompanies, searchCompanies, searchDirectory, suggestCompanies, distance, normalize } from '../src/search.js';

const rows = parseCSV(readFileSync(new URL('../data/companies.csv', import.meta.url), 'utf8'));
const companies = prepareCompanies(rows);
const search = options => searchCompanies(companies, options);

test('CSV handles quotes, embedded newlines, BOM and CRLF', () => {
  assert.deepEqual(parseCSV('\uFEFFname,old\r\n"Acme, Ltd","A ""quoted""\nname"\r\n'),
    [{ name: 'Acme, Ltd', old: 'A "quoted"\nname' }]);
  assert.equal(rows.length, 600);
  assert.equal(new Set(rows.map(c => c.company_number)).size, 600);
});
test('normalization and adjacent transpositions', () => {
  assert.equal(normalize('  Orchidale (India), Pvt. Ltd. '), 'orchidale india private limited');
  assert.equal(distance('chandkia', 'chandika'), 1);
});
test('exact name, partial name and typo return the intended record', () => {
  assert.equal(search({ query: 'Chandika Textiles Private Limited' })[0].company.name, 'Chandika Textiles Private Limited');
  assert.ok(search({ query: 'Chandika' }).length > 1);
  assert.equal(search({ query: 'Chandkia Textiles' })[0].company.name, 'Chandika Textiles Private Limited');
  assert.equal(search({ query: 'Chandika Textiles Pvt Ltd' })[0].company.name, 'Chandika Textiles Private Limited');
});
test('previous name and company number are searchable', () => {
  const c = rows.find(r => r.old_name);
  const old = search({ query: c.old_name }).find(r => r.company.company_number === c.company_number);
  assert.equal(old.matched, 'Previous name');
  assert.equal(search({ query: c.company_number })[0].company.company_number, c.company_number);
  const typo = c.company_number.slice(0, -1) + (c.company_number.endsWith('9') ? '8' : '9');
  assert.ok(search({ query: typo }).some(r => r.company.company_number === c.company_number));
});
test('filters combine with search and with each other', () => {
  const result = search({ state: 'Delhi', status: 'Active' });
  assert.ok(result.length > 0);
  assert.ok(result.every(r => r.company.state === 'Delhi' && r.company.status === 'Active'));
  const named = search({ query: 'Chandika', state: 'Uttar Pradesh', status: 'Strike Off' });
  assert.ok(named.every(r => r.company.state === 'Uttar Pradesh' && r.company.status === 'Strike Off'));
});
test('empty, unknown and long queries behave predictably', () => {
  assert.equal(search({}).length, 600);
  assert.equal(search({ query: 'zzqqxxnonexistentcompany' }).length, 0);
  assert.equal(search({ query: 'a'.repeat(161) }).length, 0);
});
test('sorting is deterministic', () => {
  const named = search({ sort: 'name' });
  assert.ok(named.every((r, i) => !i || named[i-1].company.name.localeCompare(r.company.name, 'en') <= 0));
  const newest = search({ sort: 'newest' });
  assert.ok(newest.every((r, i) => !i || newest[i-1].company.incorporated >= r.company.incorporated));
});
test('a matching company remains visible when filters exclude it', () => {
  const result = searchDirectory(companies, {
    query: 'Parvatiya Trading', state: 'Delhi', status: 'Strike Off'
  });
  assert.equal(result.expanded, true);
  assert.ok(result.matches.some(r => r.company.name === 'Parvatiya Trading Private Limited'));
  assert.equal(result.outsideCount, result.matches.length);
});
test('matching filters stay applied when they contain results', () => {
  const result = searchDirectory(companies, { query: 'Chandika', state: 'Uttar Pradesh' });
  assert.equal(result.expanded, false);
  assert.ok(result.outsideCount > 0);
  assert.ok(result.matches.every(r => r.company.state === 'Uttar Pradesh'));
});
test('suggestions use real directory names for a harder spelling error', () => {
  const suggestions = suggestCompanies(companies, 'Chandxxxka');
  assert.ok(suggestions.length > 0);
  assert.ok(suggestions.every(c => rows.some(r => r.company_number === c.company_number)));
  assert.equal(suggestCompanies(companies, 'zzqqxxnonexistentcompany').length, 0);
});
