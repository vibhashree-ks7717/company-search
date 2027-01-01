import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { openWriter, writeRows, searchMca, mapMcaRow } from '../server/mca-index.js';

test('maps MCA fields and searches indexed names, identifiers and typos', t => {
  const dir = mkdtempSync(join(tmpdir(),'mca-test-'));
  // Close the database before removing its directory on Windows.
  const db = openWriter(join(dir,'test.sqlite'));
  t.after(() => { db.close(); rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}); });
  const rows = [
    { CIN:'U72900KA2021PTC144893', CompanyName:'IVIS LABS PRIVATE LIMITED', CompanyStateCode:'KA', CompanyStatus:'Active' },
    { CIN:'U12345MH2020PTC123456', CompanyName:'EXAMPLE INDUSTRIES LIMITED', CompanyStateCode:'MH', CompanyStatus:'Strike Off', PreviousName:'EXAMPLE WORKS LIMITED' }
  ];
  assert.equal(writeRows(db,rows),2);
  assert.equal(mapMcaRow(rows[0]).state,'Karnataka');
  assert.equal(searchMca(db,'ivis labs pvt').records[0].cin,rows[0].CIN);
  assert.equal(searchMca(db,rows[0].CIN).records[0].name,rows[0].CompanyName);
  assert.equal(searchMca(db,'exampel industries').records[0].name,rows[1].CompanyName);
  assert.equal(searchMca(db,'example works').records[0].name,rows[1].CompanyName);
  writeRows(db,[{...rows[0],CompanyName:'IVIS RESEARCH PRIVATE LIMITED'}]);
  assert.equal(searchMca(db,'ivis research').records[0].cin,rows[0].CIN);
});

test('CSV import handles quoted fields and persists an index', t => {
  const dir = mkdtempSync(join(tmpdir(),'mca-import-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const csv = join(dir,'input.csv'), dbPath = join(dir,'test.sqlite');
  writeFileSync(csv,'CIN,CompanyName,CompanyStateCode,CompanyStatus,Registered_Office_Address\r\nU12345KA2020PTC123456,"EXAMPLE, LABS LIMITED",KA,Active,"Road 1, Mysuru"\r\n');
  const result = spawnSync(process.execPath,['scripts/mca-data.mjs','--csv',csv],
    {env:{...process.env,MCA_DB_PATH:dbPath},encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  const db = openWriter(dbPath);
  try {
    const r = searchMca(db,'example labs').records[0];
    assert.equal(r.name,'EXAMPLE, LABS LIMITED');
    assert.equal(r.address,'Road 1, Mysuru');
  } finally { db.close(); }
});
