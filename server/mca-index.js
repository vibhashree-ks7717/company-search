import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normalize, prepareCompanies, searchCompanies } from '../src/search.js';

export const MCA_SOURCE = 'https://data.gov.in/resource/registrars-companies-roc-wise-company-master-data';
export const defaultDatabase = () => resolve(process.env.MCA_DB_PATH || 'data/mca.sqlite');
const states = {
 AN:'Andaman and Nicobar Islands', AP:'Andhra Pradesh', AR:'Arunachal Pradesh', AS:'Assam',
 BR:'Bihar', CH:'Chandigarh', CG:'Chhattisgarh', CT:'Chhattisgarh', DL:'Delhi', GA:'Goa',
 GJ:'Gujarat', HR:'Haryana', HP:'Himachal Pradesh', JK:'Jammu and Kashmir', JH:'Jharkhand',
 KA:'Karnataka', KL:'Kerala', LA:'Ladakh', LD:'Lakshadweep', MP:'Madhya Pradesh',
 MH:'Maharashtra', MN:'Manipur', ML:'Meghalaya', MZ:'Mizoram', NL:'Nagaland',
 OD:'Odisha', OR:'Odisha', PB:'Punjab', PY:'Puducherry', RJ:'Rajasthan', SK:'Sikkim',
 TN:'Tamil Nadu', TS:'Telangana', TG:'Telangana', TR:'Tripura', UP:'Uttar Pradesh',
 UK:'Uttarakhand', WB:'West Bengal', DD:'Dadra and Nagar Haveli and Daman and Diu',
 DN:'Dadra and Nagar Haveli and Daman and Diu'
};
export function mapMcaRow(row) {
  const fields = Object.fromEntries(Object.entries(row).map(([k,v]) => [k.toLowerCase().replace(/[^a-z0-9]/g,''), String(v ?? '').trim()]));
  const id = (fields.cin || fields.llpin || fields.companynumber || '').toUpperCase();
  const name = fields.companyname || fields.name || '';
  if (!id || !name || id === 'NA') return null;
  const state = fields.companystatecode || fields.registeredstate || fields.state || '';
  const status = fields.companystatus || fields.status || 'Unknown';
  return {
    id, name, previous: fields.previousname || fields.oldname || '',
    state: states[state.toUpperCase()] || state, status,
    address: fields.registeredofficeaddress || fields.registeredaddress || '',
    incorporated: fields.companyregistrationdatedate || fields.dateofregistration || '',
    capital: fields.paidupcapital || '', updated: fields.sourcedate || ''
  };
}
export function openWriter(path = defaultDatabase()) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      rowid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      previous TEXT NOT NULL, state TEXT NOT NULL, status TEXT NOT NULL,
      address TEXT NOT NULL, incorporated TEXT NOT NULL, capital TEXT NOT NULL, updated TEXT NOT NULL,
      name_norm TEXT NOT NULL, previous_norm TEXT NOT NULL, id_norm TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS company_words USING fts5(name_norm, previous_norm, id_norm);
    CREATE VIRTUAL TABLE IF NOT EXISTS company_tri USING fts5(name_norm, previous_norm, tokenize='trigram');
    CREATE TRIGGER IF NOT EXISTS company_insert AFTER INSERT ON companies BEGIN
      INSERT INTO company_words(rowid,name_norm,previous_norm,id_norm) VALUES(new.rowid,new.name_norm,new.previous_norm,new.id_norm);
      INSERT INTO company_tri(rowid,name_norm,previous_norm) VALUES(new.rowid,new.name_norm,new.previous_norm);
    END;
    CREATE TRIGGER IF NOT EXISTS company_delete AFTER DELETE ON companies BEGIN
      DELETE FROM company_words WHERE rowid=old.rowid;
      DELETE FROM company_tri WHERE rowid=old.rowid;
    END;
    CREATE TRIGGER IF NOT EXISTS company_update AFTER UPDATE ON companies BEGIN
      DELETE FROM company_words WHERE rowid=old.rowid;
      DELETE FROM company_tri WHERE rowid=old.rowid;
      INSERT INTO company_words(rowid,name_norm,previous_norm,id_norm) VALUES(new.rowid,new.name_norm,new.previous_norm,new.id_norm);
      INSERT INTO company_tri(rowid,name_norm,previous_norm) VALUES(new.rowid,new.name_norm,new.previous_norm);
    END;
  `);
  return db;
}
export function writeRows(db, rows) {
  const insert = db.prepare(`INSERT INTO companies(id,name,previous,state,status,address,incorporated,capital,updated,name_norm,previous_norm,id_norm)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,previous=excluded.previous,
    state=excluded.state,status=excluded.status,address=excluded.address,incorporated=excluded.incorporated,
    capital=excluded.capital,updated=excluded.updated,name_norm=excluded.name_norm,previous_norm=excluded.previous_norm,id_norm=excluded.id_norm`);
  let count = 0;
  db.exec('BEGIN');
  try {
    for (const raw of rows) {
      const r = mapMcaRow(raw);
      if (!r) continue;
      insert.run(r.id,r.name,r.previous,r.state,r.status,r.address,r.incorporated,r.capital,r.updated,
        normalize(r.name),normalize(r.previous),normalize(r.id).replace(/ /g,''));
      count++;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return count;
}
function publicRecord(r) {
  const isLlp = !/^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/.test(r.id);
  return { name:r.name, cin:isLlp ? '' : r.id, registrationNumber:isLlp ? r.id : '',
    lei:'', state:r.state, status:r.status.toUpperCase(), address:r.address, city:'',
    previousName:r.previous, incorporated:r.incorporated, capital:r.capital, updated:r.updated,
    sourceName:'MCA / data.gov.in', source:MCA_SOURCE };
}
const acronymCaches = new WeakMap();
const legalWords = new Set(['and','the','private','limited','llp','company','corporation','india']);
function initials(value) {
  return String(value || '').split(' ').filter(w => w && !legalWords.has(w))
    .slice(0, 8).map(w => w[0]).join('');
}
function acronymQuery(q) {
  if (/^[a-z](?: (?:and )?[a-z]){1,4}$/.test(q)) return q.replace(/\band\b| /g,'');
  if (/^[a-z]{2,3}$/.test(q)) return q === 'lnt' ? 'lt' : q;
  return '';
}
function acronymRows(db, key) {
  let cache = acronymCaches.get(db);
  if (!cache) {
    db.function('company_initials', { deterministic:true }, initials);
    cache = new Map();
    acronymCaches.set(db, cache);
  }
  if (!cache.has(key)) {
    const terms = [...key].map(letter => '"' + letter + '"*').join(' AND ');
    const expression = 'name_norm : (' + terms + ') OR previous_norm : (' + terms + ')';
    const rows = db.prepare(`SELECT c.* FROM company_words f JOIN companies c ON c.rowid=f.rowid
      WHERE company_words MATCH ? AND (company_initials(c.name_norm)=? OR company_initials(c.previous_norm)=?)
      ORDER BY length(c.name_norm), c.name_norm, c.id LIMIT 500`).all(expression,key,key);
    if (cache.size >= 32) cache.delete(cache.keys().next().value);
    cache.set(key, rows);
  }
  return cache.get(key);
}
function oneEditWords(word) {
  const variants = new Set([word]), alphabet = 'abcdefghijklmnopqrstuvwxyz';
  for (let i=0; i<word.length; i++) {
    variants.add(word.slice(0,i) + word.slice(i+1));
    if (i+1 < word.length) variants.add(word.slice(0,i) + word[i+1] + word[i] + word.slice(i+2));
    for (const letter of alphabet) variants.add(word.slice(0,i) + letter + word.slice(i+1));
  }
  for (let i=0; i<=word.length; i++) for (const letter of alphabet)
    variants.add(word.slice(0,i) + letter + word.slice(i));
  return variants;
}
export function searchMca(db, query, page = 1, pageSize = 12) {
  const q = normalize(query);
  const empty = { records:[], total:0, page:1, lastPage:1, similar:false };
  if (!q || query.length > 160) return empty;
  const exact = db.prepare('SELECT * FROM companies WHERE id=? OR id_norm=?').get(
    query.trim().toUpperCase(), q.replace(/ /g,''));
  if (exact) return { ...empty, records:[publicRecord(exact)], total:1 };
  const key = acronymQuery(q);
  if (key) {
    const rows = acronymRows(db, key);
    if (rows.length) return { records:rows.slice((page-1)*pageSize,page*pageSize).map(publicRecord),
      total:rows.length, page, lastPage:Math.ceil(rows.length/pageSize), similar:false };
  }
  // Connectors and legal suffixes add noise to prefix searches. Keep the
  // meaningful terms, then rank exact names and prefixes before FTS rank.
  const words = q.split(' ').filter(w => !['and','the'].includes(w)).slice(0,12);
  if (!words.length) return empty;
  const expr = words.map(w => '"' + w + '"*').join(' AND ');
  const count = db.prepare('SELECT count(*) AS n FROM company_words WHERE company_words MATCH ?').get(expr).n;
  if (count) {
    const rows = db.prepare(`SELECT c.* FROM company_words f JOIN companies c ON c.rowid=f.rowid
      WHERE company_words MATCH ? ORDER BY
      CASE WHEN c.name_norm=? THEN 0 WHEN c.name_norm LIKE ? THEN 1
      WHEN c.previous_norm=? THEN 2 ELSE 3 END, rank, c.name_norm, c.id LIMIT ? OFFSET ?`)
      .all(expr,q,q+'%',q,pageSize,(page-1)*pageSize);
    return { records:rows.map(publicRecord), total:count, page, lastPage:Math.ceil(count/pageSize), similar:false };
  }
  if (q.length < 3 || page !== 1) return empty;
  const meaningful = words.filter(w => w.length >= 3 && !legalWords.has(w));
  const groups = (meaningful.length ? meaningful : words).filter(w => w.length >= 3)
    .map(w => [...new Set(Array.from({length:w.length-2}, (_,i) => w.slice(i,i+3)))])
    .filter(g => g.length);
  if (!groups.length) return empty;
  const groupExpr = grams => '(' + grams.slice(0,32).map(g => '"' + g + '"').join(' OR ') + ')';
  const expression = groups.map(groupExpr).join(' AND ');
  const lookup = db.prepare(`SELECT c.* FROM company_tri f JOIN companies c ON c.rowid=f.rowid
    WHERE company_tri MATCH ? ORDER BY rank LIMIT 2000`);
  let candidates = lookup.all(expression);
  const rank = rows => searchCompanies(prepareCompanies(rows.map(r =>
    ({ ...r, company_number:r.id, old_name:r.previous }))), { query:words.join(' ') });
  let ranked = rank(candidates);
  // Swapped letters in a short word can remove every shared trigram.
  // Try each token independently even when the combined lookup returned
  // unrelated rows, then score every candidate against the full query.
  if (!ranked.length && groups.length > 1) {
    const byId = new Map(candidates.map(r => [r.id,r]));
    for (const group of groups.slice(0,6)) {
      for (const row of lookup.all(groupExpr(group))) byId.set(row.id,row);
    }
    candidates = [...byId.values()];
    ranked = rank(candidates);
  }
  if (!ranked.length) {
    const short = meaningful.filter(w => /^[a-z]{3,5}$/.test(w)).slice(0,4);
    const wordLookup = db.prepare(`SELECT c.* FROM company_words f JOIN companies c ON c.rowid=f.rowid
      WHERE company_words MATCH ? ORDER BY rank LIMIT 2000`);
    const byId = new Map();
    for (const word of short) {
      const variants = oneEditWords(word);
      const expression = [...variants].map(v => '"' + v + '"').join(' OR ');
      for (const row of wordLookup.all(expression)) byId.set(row.id,row);
    }
    ranked = rank([...byId.values()]);
  }
  const records = ranked.slice(0,pageSize).map(m => publicRecord(m.company));
  return { records, total:records.length, page:1, lastPage:1, similar:Boolean(records.length) };
}
let reader, readerPath;
export function getMcaReader() {
  const path = defaultDatabase();
  if (!existsSync(path)) return null;
  if (!reader || readerPath !== path) {
    reader?.close();
    reader = new DatabaseSync(path, { readOnly:true });
    reader.exec('PRAGMA busy_timeout=5000');
    readerPath = path;
  }
  return reader;
}
