import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openWriter, writeRows, searchMca } from '../server/mca-index.js';
import { findReferences } from '../server/references.js';

test('initials and spelling variants find the intended indexed company', t => {
  const dir = mkdtempSync(join(tmpdir(), 'search-ranking-'));
  const db = openWriter(join(dir, 'index.sqlite'));
  t.after(() => { db.close(); rmSync(dir, {recursive:true,force:true,maxRetries:5,retryDelay:100}); });
  writeRows(db, [
    { CIN:'L99999MH1946PLC004768', CompanyName:'LARSEN AND TOUBRO LIMITED', CompanyStateCode:'MH', CompanyStatus:'Active' },
    { CIN:'U72900KA2021PTC144893', CompanyName:'IVIS LABS PRIVATE LIMITED', CompanyStateCode:'KA', CompanyStatus:'Active' },
    { CIN:'U12345KA2020PTC123456', CompanyName:'EXAMPLE RESEARCH PRIVATE LIMITED', PreviousName:'EXAMPLE WORKS LIMITED' }
  ]);
  for (const q of ['L AND T', 'L&T', 'LT', 'Larsen Tubro']) {
    assert.equal(searchMca(db, q).records[0]?.cin, 'L99999MH1946PLC004768', q);
  }
  assert.equal(searchMca(db, 'ivis lbas').records[0]?.name, 'IVIS LABS PRIVATE LIMITED');
  assert.equal(searchMca(db, 'exampel works').records[0]?.name, 'EXAMPLE RESEARCH PRIVATE LIMITED');
});

test('sourced brand names and common typos resolve to the relevant legal entity', () => {
  for (const q of ['MICROSOFT', 'Microsoft India', 'Microsfot', 'Microsof']) {
    assert.equal(findReferences(q)[0]?.cin, 'U74899DL1988PTC032549', q);
  }
  for (const q of ['L AND T', 'L&T', 'LT', 'LNT']) {
    assert.equal(findReferences(q)[0]?.cin, 'L99999MH1946PLC004768', q);
  }
});

test('a weak local match cannot hide the preferred sourced brand result', t => {
  const dir = mkdtempSync(join(tmpdir(), 'brand-search-'));
  t.after(() => rmSync(dir, {recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const csv = join(dir, 'input.csv'), dbPath = join(dir, 'index.sqlite');
  writeFileSync(csv, 'CIN,CompanyName,CompanyStateCode,CompanyStatus\nU12345MH2020PTC123456,ALFA MICROSOFT PRIVATE LIMITED,MH,Strike Off\n');
  const env = {...process.env, MCA_DB_PATH:dbPath};
  const imported = spawnSync(process.execPath, ['scripts/mca-data.mjs','--csv',csv], {env,encoding:'utf8'});
  assert.equal(imported.status, 0, imported.stderr);
  const code = "import {searchAll} from './server/company-api.js'; console.log(JSON.stringify(await searchAll('Microsoft',{page:1})));";
  const result = spawnSync(process.execPath, ['--input-type=module','-e',code], {env,encoding:'utf8',timeout:15000});
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.records[0].cin, 'U74899DL1988PTC032549');
  assert.ok(data.records.some(r => r.name === 'ALFA MICROSOFT PRIVATE LIMITED'));
});

test('a misspelled distinctive word finds the company alongside common prefixes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'radiance-search-'));
  const db = openWriter(join(dir, 'index.sqlite'));
  t.after(() => { db.close(); rmSync(dir, {recursive:true,force:true,maxRetries:5,retryDelay:100}); });
  const rows = Array.from({length:300}, (_,i) => ({
    CIN:'U12345KA2020PTC' + String(i).padStart(6,'0'),
    CompanyName:'SAN INDUSTRIES ' + i + ' PRIVATE LIMITED'
  }));
  rows.push({CIN:'U72900KA2011PTC058470',CompanyName:'SAN RADIANCE TECHNOLOGIES BANGALORE PRIVATE LIMITED'});
  writeRows(db, rows);
  for (const q of ['san radience','san radience technologies','san radiance technologies']) {
    assert.equal(searchMca(db,q).records[0]?.cin,'U72900KA2011PTC058470',q);
  }
});
test('handles missing, extra, substituted and transposed letters across short and long names', t => {
  const dir = mkdtempSync(join(tmpdir(), 'typo-variants-'));
  const db = openWriter(join(dir, 'index.sqlite'));
  t.after(() => { db.close(); rmSync(dir, {recursive:true,force:true,maxRetries:5,retryDelay:100}); });
  writeRows(db, [
    {CIN:'U72900KA2021PTC144893',CompanyName:'IVIS LABS PRIVATE LIMITED'},
    {CIN:'U11111KA2020PTC111111',CompanyName:'TATA CONSULTANCY SERVICES LIMITED'},
    {CIN:'U22222KA2020PTC222222',CompanyName:'SAN RADIANCE TECHNOLOGIES BANGALORE PRIVATE LIMITED'},
    {CIN:'U33333KA2020PTC333333',CompanyName:'SANDSTONE INDUSTRIES PRIVATE LIMITED'}
  ]);
  const cases = [
    ['ivis lbas pvt','U72900KA2021PTC144893'],
    ['ivis labbs','U72900KA2021PTC144893'],
    ['ivis lobs','U72900KA2021PTC144893'],
    ['ivis lbs','U72900KA2021PTC144893'],
    ['ttaa consultancy','U11111KA2020PTC111111'],
    ['san radience technolgies','U22222KA2020PTC222222'],
    ['san radince technologies','U22222KA2020PTC222222']
  ];
  for (const [query, cin] of cases) {
    assert.ok(searchMca(db,query).records.some(r => r.cin === cin), query);
  }
});
