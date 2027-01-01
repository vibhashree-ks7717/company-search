import { createReadStream } from 'node:fs';
import { openWriter, writeRows } from '../server/mca-index.js';

const args = process.argv.slice(2);
const db = openWriter();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const readMeta = key => db.prepare('SELECT value FROM metadata WHERE key=?').get(key)?.value;
const setMeta = (key,value) => db.prepare('INSERT INTO metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,String(value));

// Stream CSV without holding the entire register in memory.
async function* csvRows(path) {
  let row = [], field = '', quoted = false, afterQuote = false, skipLF = false, headers;
  function unpack(values) {
    if (!headers) { headers = values.map(v => v.replace(/^\uFEFF/,'').trim()); return null; }
    if (!values.some(Boolean)) return null;
    return Object.fromEntries(headers.map((h,i) => [h,values[i] || '']));
  }
  for await (const chunk of createReadStream(path, { encoding:'utf8' })) {
    for (const c of chunk) {
      if (skipLF) { skipLF = false; if (c === '\n') continue; }
      if (quoted) {
        if (afterQuote) {
          if (c === '"') { field += '"'; afterQuote = false; continue; }
          quoted = false; afterQuote = false;
        } else {
          if (c === '"') afterQuote = true; else field += c;
          continue;
        }
      }
      if (c === '"' && !field) quoted = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\r' || c === '\n') {
        row.push(field); const result = unpack(row);
        if (result) yield result;
        row = []; field = ''; skipLF = c === '\r';
      } else field += c;
    }
  }
  if (quoted && !afterQuote) throw Error('Unterminated CSV field');
  if (field || row.length) { row.push(field); const result = unpack(row); if (result) yield result; }
}
async function importCsv(path) {
  let batch = [], total = 0;
  for await (const row of csvRows(path)) {
    batch.push(row);
    if (batch.length >= 1000) { total += writeRows(db,batch); batch = []; if (total % 10000 === 0) console.log('Imported',total); }
  }
  total += writeRows(db,batch);
  console.log('Imported or updated',total,'records.');
}
async function sync() {
  const key = process.env.DATA_GOV_IN_API_KEY;
  if (!key) throw Error('Set DATA_GOV_IN_API_KEY in your terminal before syncing.');
  let offset = args.includes('--reset') ? 0 : Number(readMeta('next_offset') || 0);
  const size = 1000;
  while (true) {
    const url = new URL('https://api.data.gov.in/resource/4dbe5667-7b6b-41d7-82af-211562424d9a');
    for (const [k,v] of Object.entries({'api-key':key,format:'json',limit:size,offset})) url.searchParams.set(k,String(v));
    let response;
    for (let attempt=0; attempt<6; attempt++) {
      try { response = await fetch(url,{ signal:AbortSignal.timeout(45000) }); }
      catch { response = null; }
      if (response?.ok) break;
      if (response && ![429,500,502,503,504].includes(response.status)) break;
      await pause(Math.min(60000,2000 * 2 ** attempt));
    }
    if (!response?.ok) throw Error('Data.gov.in request failed' + (response ? ' (HTTP '+response.status+')' : '') + '. Check the key, quota and connectivity. Progress is saved.');
    const data = await response.json();
    if (!Array.isArray(data.records)) throw Error('Unexpected data.gov.in response.');
    if (!data.records.length) break;
    const count = writeRows(db,data.records.map(r => ({ ...r, SourceDate:data.updated_date || '' })));
    offset += data.records.length;
    setMeta('next_offset',offset);
    if (data.updated_date) setMeta('source_updated',data.updated_date);
    console.log('Processed',offset,'rows; upserted',count,'in this page.');
    if (Number(data.total) > 0 && offset >= Number(data.total)) break;
    await pause(500);
  }
  console.log('Sync finished at offset',offset,'. Use --reset to refresh from the beginning.');
}
try {
  if (args[0] === '--csv' && args[1]) await importCsv(args[1]);
  else if (args.length && !args.every(a => a === '--reset')) throw Error('Usage: node scripts/mca-data.mjs [--reset | --csv file.csv]');
  else await sync();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally { db.close(); }
