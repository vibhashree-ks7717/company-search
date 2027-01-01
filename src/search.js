// CSV parsing supports quoted fields, escaped quotes and both line endings.
export function parseCSV(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const headers = rows.shift();
  if (!headers) return [];
  return rows.filter(r => r.some(Boolean)).map(r =>
    Object.fromEntries(headers.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

export function normalize(value = '') {
  return String(value).normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ')
    .replace(/\bpvt\b/g, 'private').replace(/\bltd\b/g, 'limited');
}

// Optimal string alignment distance treats an adjacent transposition as one edit.
export function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = 0; i <= a.length; i++) d[i][0] = i;
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1,
      d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i-1] === b[j-2] && a[i-2] === b[j-1])
      d[i][j] = Math.min(d[i][j], d[i-2][j-2] + 1);
  }
  return d[a.length][b.length];
}

function wordScore(query, word) {
  if (word === query) return 100;
  if (word.startsWith(query)) return 85;
  if (query.length >= 3 && word.includes(query)) return 72;
  const tolerance = query.length >= 8 ? 2 : query.length >= 3 ? 1 : 0;
  if (!tolerance || Math.abs(word.length - query.length) > tolerance) return 0;
  const edits = distance(query, word);
  return edits <= tolerance ? 65 - edits * 8 : 0;
}

function fieldScore(query, field) {
  if (!field) return 0;
  if (field === query) return 1200;
  if (field.startsWith(query)) return 1050;
  if (field.includes(query)) return 950;
  const terms = query.split(' '), words = field.split(' ');
  const scores = terms.map(t => Math.max(...words.map(w => wordScore(t, w))));
  if (scores.some(s => !s)) return 0;
  const extraWords = Math.max(0, words.length - terms.length);
  return 500 + Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) - Math.min(30, extraWords * 5);
}

export function prepareCompanies(rows) {
  return rows.map(row => ({
    ...row,
    searchName: normalize(row.name),
    searchOld: normalize(row.old_name),
    searchNumber: normalize(row.company_number).replace(/ /g, '')
  }));
}

export function searchCompanies(companies, { query = '', state = '', status = '', sort = 'relevance' } = {}) {
  const q = normalize(query);
  if (query.length > 160) return [];
  const numberLike = /^[a-z]\d/i.test(q) || /^\d{5,}/.test(q);
  const matches = [];
  for (const company of companies) {
    if ((state && company.state !== state) || (status && company.status !== status)) continue;
    if (!q) { matches.push({ company, score: 0, matched: '' }); continue; }
    let score = 0, matched = '';
    if (numberLike) {
      const compact = q.replace(/ /g, ''), num = company.searchNumber;
      if (num === compact) score = 1600;
      else if (compact.length >= 3 && num.includes(compact)) score = 1300;
      else if (compact.length >= 8 && Math.abs(num.length - compact.length) <= 1) {
        const edits = distance(compact, num);
        if (edits <= 1) score = 900;
      }
      if (score) matched = 'Company number';
    } else {
      const nameScore = fieldScore(q, company.searchName);
      const oldScore = fieldScore(q, company.searchOld);
      score = Math.max(nameScore, oldScore ? oldScore - 15 : 0);
      if (score) matched = oldScore - 15 > nameScore ? 'Previous name' : 'Company name';
    }
    if (score) matches.push({ company, score, matched });
  }
  const byName = (a, b) => a.company.name.localeCompare(b.company.name, 'en') ||
    a.company.company_number.localeCompare(b.company.company_number);
  matches.sort((a, b) => {
    if (sort === 'name') return byName(a, b);
    if (sort === 'newest') return b.company.incorporated.localeCompare(a.company.incorporated) || byName(a, b);
    return b.score - a.score || byName(a, b);
  });
  return matches;
}

// Search the whole directory first so filters can never conceal the existence of a match.
export function searchDirectory(companies, options = {}) {
  const { query = '', state = '', status = '', sort = 'relevance' } = options;
  const all = searchCompanies(companies, { query, sort });
  const filtered = all.filter(({ company }) =>
    (!state || company.state === state) && (!status || company.status === status));
  const outsideCount = all.length - filtered.length;
  const expanded = Boolean(query.trim() && (state || status) && !filtered.length && all.length);
  return { matches: expanded ? all : filtered, outsideCount, expanded };
}

// Suggestions are actual directory records and are offered only when a search has no matches.
export function suggestCompanies(companies, query, limit = 3) {
  if (query.length > 160) return [];
  const stop = new Set(['private', 'limited', 'india', 'llp', 'and', 'the']);
  const terms = normalize(query).split(' ').filter(w => w.length >= 4 && !stop.has(w)).slice(0, 6);
  if (!terms.length) return [];
  const ranked = [];
  for (const company of companies) {
    let best = 0;
    for (const field of [company.searchName, company.searchOld]) {
      const words = field.split(' ').filter(w => w.length >= 4 && !stop.has(w));
      if (!words.length) continue;
      const scores = terms.map(term => Math.max(0, ...words.map(word => {
        if (word.startsWith(term) || term.startsWith(word)) return 1;
        if (Math.abs(word.length - term.length) > 4) return 0;
        return 1 - distance(term, word) / Math.max(term.length, word.length);
      })));
      const average = scores.reduce((a, b) => a + b, 0) / scores.length;
      if (Math.min(...scores) >= 0.5) best = Math.max(best, average);
    }
    if (best >= 0.65) ranked.push({ company, score: best });
  }
  ranked.sort((a, b) => b.score - a.score || a.company.name.localeCompare(b.company.name, 'en'));
  const seen = new Set();
  return ranked.filter(({ company }) => {
    const key = company.searchName;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).slice(0, limit).map(({ company }) => company);
}
