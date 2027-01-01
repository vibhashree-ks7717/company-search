import { findReferences, searchWithReferences } from './references.js';
import { normalize } from '../src/search.js';
import { searchStoredMca, mcaIndexStatus } from './mca-search.js';

function mergeRecords(primary, secondary) {
  const ids = new Set(), names = new Set(), records = [];
  for (const record of [...primary, ...secondary]) {
    const keys = [record.cin, record.lei, record.registrationNumber].filter(Boolean).map(x => x.toUpperCase());
    const name = normalize(record.name);
    if (keys.some(id => ids.has(id)) || (!keys.length && name && names.has(name))) continue;
    keys.forEach(id => ids.add(id));
    if (name) names.add(name);
    records.push(record);
  }
  return records;
}

export async function searchAll(query, options) {
  const page = options.page || 1;
  const references = page === 1 ? findReferences(query) : [];
  const initialism = /^(?:[a-z]{2,3}|[a-z](?:[\s&]+(?:and\s+)?[a-z]){1,4})$/i.test(query.trim());
  if (references.length && initialism) {
    const indexed = await Promise.all(references.map(r => {
      const id = r.cin || r.registrationNumber;
      return id ? searchStoredMca(id, 1) : null;
    }));
    const records = mergeRecords(indexed.flatMap(r => r?.records || []), references);
    return { records, total:records.length, page:1, lastPage:1, similar:false };
  }
  const mca = await searchStoredMca(query, page);
  if (page > 1 && mca?.records.length) return mca;
  // Prefer an identified brand or legal-name match, while retaining other
  // register results so similarly named legal entities remain discoverable.
  if (references.length) {
    const local = mca?.records || [];
    const preferred = references.map(r => local.find(c =>
      (r.cin && c.cin === r.cin) || (r.lei && c.lei === r.lei) ||
      (r.registrationNumber && c.registrationNumber === r.registrationNumber)) || r);
    const records = mergeRecords(preferred, local);
    const extra = records.length - local.length;
    return { ...(mca || {page:1,lastPage:1,similar:false}), records,
      total: (mca?.total || 0) + Math.max(0, extra) };
  }
  const q = normalize(query);
  const strong = mca?.records.some(r => normalize(r.name).startsWith(q + ' ') || normalize(r.name) === q);
  if (strong || (mca?.similar && mca.records.length)) return mca;
  try {
    const live = await searchWithReferences(query, {
      ...options, page, signal: AbortSignal.any([options.signal, AbortSignal.timeout(3000)].filter(Boolean))
    });
    if (!mca?.records.length) return live;
    const records = mergeRecords(mca.records, live.records);
    return { ...mca, records, total: mca.total + Math.max(0, records.length - mca.records.length) };
  } catch (error) {
    if (mca?.records.length) return { ...mca, partial:true };
    throw error;
  }
}
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

export async function handleHealth(req, res) {
  if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
  return json(res, 200, { status: 'ok', service: 'filesure-company-search', provider: 'MCA index / GLEIF', mcaIndex: await mcaIndexStatus() });
}

export function createCompanySearchHandler({ search = searchAll, now = Date.now } = {}) {
  const cache = new Map();
  return async function handleCompanySearch(req, res) {
    if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed' });
    const params = new URL(req.url, 'http://localhost').searchParams;
    const query = (params.get('q') || '').trim();
    const pageText = params.get('page') || '1';
    const page = Number(pageText);
    if ((query.length < 3 && !['ey','lt'].includes(query.toLowerCase())) || query.length > 160 || !/^\d+$/.test(pageText) || page < 1 || page > 1000) {
      return json(res, 400, { error: 'Enter 3–160 characters (or EY / LT) and a valid page number.' });
    }
    const key = query.toLowerCase() + ':' + page;
    const entry = cache.get(key);
    if (entry && entry.expires > now()) return json(res, 200, entry.data);
    try {
      const data = await search(query, { page, signal: AbortSignal.timeout(12000) });
      if (cache.size >= 200) cache.delete(cache.keys().next().value);
      cache.set(key, { data, expires: now() + 60000 });
      return json(res, 200, data);
    } catch {
      return json(res, 503, { error: 'The GLEIF register is temporarily unavailable. Please retry.' });
    }
  };
}

export const handleCompanySearch = createCompanySearchHandler();
