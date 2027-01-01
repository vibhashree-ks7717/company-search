import { normalize, distance } from '../src/search.js';
import { searchLiveCompanies } from './gleif.js';

// Small, explicitly sourced reference entries. These are not a complete MCA register.
const reference = [
  {
    name: 'LARSEN AND TOUBRO LIMITED', cin: 'L99999MH1946PLC004768', lei: '3358003FR3JIC5FRXA90',
    state: 'Maharashtra', city: 'Mumbai', status: 'ACTIVE', sourceName: 'GLEIF reference',
    source: 'https://lei.bloomberg.com/leis/view/3358003FR3JIC5FRXA90',
    aliases: ['L&T', 'L and T', 'L T', 'LT', 'LNT', 'Larsen Toubro']
  },
  {
    name: 'MICROSOFT CORPORATION (INDIA) PRIVATE LIMITED', cin: 'U74899DL1988PTC032549',
    lei: '335800E7D8TEYEZOH405', state: 'Delhi', city: 'New Delhi', status: 'ACTIVE',
    sourceName: 'GLEIF reference', source: 'https://lei.bloomberg.com/leis/view/335800E7D8TEYEZOH405',
    aliases: ['Microsoft', 'Microsoft India', 'Microsoft Corporation India', 'Microsoft Corp India']
  },
  {
    name: 'ERNST & YOUNG LLP', registrationNumber: 'AAB-4343', cin: '', lei: '335800KYQYOKBCE3AN50',
    state: 'Haryana', city: 'Gurugram', status: 'UNKNOWN', sourceName: 'GLEIF reference',
    source: 'https://api.gleif.org/api/v1/lei-records/335800KYQYOKBCE3AN50',
    aliases: ['EY', 'EY India', 'Ernst Young', 'Ernst and Young']
  },
  {
    name: 'ERNST AND YOUNG INDIA PRIVATE LIMITED', cin: 'U74140DL2002PTC116314', lei: '',
    state: 'Delhi', city: 'New Delhi', status: 'UNKNOWN', sourceName: 'ZaubaCorp reference',
    source: 'https://www.zaubacorp.com/ERNST-AND-YOUNG-INDIA-PRIVATE-LIMITED-U74140DL2002PTC116314',
    aliases: ['EY', 'EY India', 'Ernst Young India']
  },
  {
    name: 'IVIS LABS PRIVATE LIMITED', cin: 'U72900KA2021PTC144893', lei: '',
    state: 'Karnataka', city: 'Mysuru', status: 'UNKNOWN', sourceName: 'ZaubaCorp reference',
    source: 'https://www.zaubacorp.com/IVIS-LABS-PRIVATE-LIMITED-U72900KA2021PTC144893',
    aliases: ['iVis Labs', 'Ivis Labs Pvt']
  }
];

const canonical = value => normalize(value).replace(/\band\b/g, ' ').replace(/\s+/g, ' ').trim();
function closeReferenceQuery(q, field) {
  if (q.length < 4 || field.length < 4) return false;
  const terms = q.split(' '), words = field.split(' ');
  return terms.every(term => words.some(word =>
    word.startsWith(term) ||
    (term.length >= 4 && Math.abs(term.length - word.length) <= (term.length >= 8 ? 2 : 1)
      && distance(term, word) <= (term.length >= 8 ? 2 : 1))));
}

export function findReferences(query) {
  const q = canonical(query);
  if (!q || query.length > 160) return [];
  return reference.map(record => {
    const fields = [record.name, record.cin, record.lei, record.registrationNumber, ...record.aliases]
      .filter(Boolean).map(canonical);
    let score = 0;
    for (const field of fields) {
      if (field === q) score = Math.max(score, 3);
      else if (q.length >= 3 && field.includes(q)) score = Math.max(score, 2);
      else if (closeReferenceQuery(q, field)) score = Math.max(score, 1);
    }
    return { record, score };
  }).filter(x => x.score).sort((a,b) => b.score - a.score)
    .map(({record: {aliases, ...record}}) => record);
}
export async function searchWithReferences(query, options = {}, provider = searchLiveCompanies) {
  const references = options.page === 1 ? findReferences(query) : [];
  let result;
  try {
    const signal = references.length
      ? AbortSignal.any([options.signal, AbortSignal.timeout(3500)].filter(Boolean))
      : options.signal;
    // Two-letter brand abbreviations are resolved from the reference list.
    result = query.trim().length < 3
      ? { records: [], total: 0, page: 1, lastPage: 1, similar: false }
      : await provider(query, { ...options, signal });
  } catch (error) {
    if (!references.length) throw error;
    result = { records: [], total: 0, page: 1, lastPage: 1, similar: false, partial: true };
  }
  if (!references.length) return result;
  const identifiers = new Set(result.records.flatMap(r => [r.cin, r.lei].filter(Boolean)));
  const missing = references.filter(r => ![r.cin, r.lei].filter(Boolean).some(id => identifiers.has(id)));
  return { ...result, records: [...missing, ...result.records], total: result.total + missing.length };
}

