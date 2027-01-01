import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('application API serves an imported MCA record and reports index health', t => {
  const dir = mkdtempSync(join(tmpdir(),'mca-api-'));
  t.after(() => rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const csv = join(dir,'input.csv');
  writeFileSync(csv,'CIN,CompanyName,CompanyStateCode,CompanyStatus\nU72900KA2021PTC144893,IVIS LABS PRIVATE LIMITED,KA,Active\n');
  const env = {...process.env,MCA_DB_PATH:join(dir,'index.sqlite')};
  const imported = spawnSync(process.execPath,['scripts/mca-data.mjs','--csv',csv],{env,encoding:'utf8'});
  assert.equal(imported.status,0,imported.stderr);
  const code = [
    "import { createAppServer } from './server/http.js';",
    "const server=createAppServer().listen(0,'127.0.0.1');",
    "await new Promise(r=>server.once('listening',r));",
    "const base='http://127.0.0.1:'+server.address().port;",
    "const health=await (await fetch(base+'/api/health')).json();",
    "const search=await (await fetch(base+'/api/company-search?q=ivis%20labs%20pvt')).json();",
    "console.log(JSON.stringify({health,search})); server.close();"
  ].join('\n');
  const result = spawnSync(process.execPath,['--input-type=module','-e',code],{env,encoding:'utf8',timeout:15000});
  assert.equal(result.status,0,result.stderr);
  const {health,search} = JSON.parse(result.stdout);
  assert.equal(health.mcaIndex.count,1);
  assert.equal(health.mcaIndex.available,true);
  assert.equal(search.records[0].name,'IVIS LABS PRIVATE LIMITED');
  assert.equal(search.records[0].sourceName,'MCA / data.gov.in');
});
