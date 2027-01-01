// GLEIF provides public LEI records. Coverage is limited to entities with an LEI.
const base = 'https://api.gleif.org/api/v1/';
const regions = {
  AN: 'Andaman and Nicobar Islands', AP: 'Andhra Pradesh', AR: 'Arunachal Pradesh',
  AS: 'Assam', BR: 'Bihar', CH: 'Chandigarh', CG: 'Chhattisgarh', DL: 'Delhi',
  GA: 'Goa', GJ: 'Gujarat', HR: 'Haryana', HP: 'Himachal Pradesh', JK: 'Jammu and Kashmir',
  JH: 'Jharkhand', KA: 'Karnataka', KL: 'Kerala', LA: 'Ladakh', LD: 'Lakshadweep',
  MP: 'Madhya Pradesh', MH: 'Maharashtra', MN: 'Manipur', ML: 'Meghalaya', MZ: 'Mizoram',
  NL: 'Nagaland', OD: 'Odisha', OR: 'Odisha', PY: 'Puducherry', PB: 'Punjab',
  RJ: 'Rajasthan', SK: 'Sikkim', TN: 'Tamil Nadu', TS: 'Telangana', TR: 'Tripura',
  UP: 'Uttar Pradesh', UK: 'Uttarakhand', WB: 'West Bengal', DD: 'Daman and Diu',
  DN: 'Dadra and Nagar Haveli and Daman and Diu'
};
const cinPattern = /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/i;
const leiPattern = /^[A-Z0-9]{18}\d{2}$/i;

export function mapLiveRecord(record) {
  const entity = record.attributes?.entity;
  if (!record.id || !entity?.legalName?.name || entity.legalAddress?.country !== 'IN') return null;
  const address = entity.legalAddress;
  const region = address.region?.replace(/^IN-/, '') || '';
  const registeredAs = entity.registeredAs || '';
  return {
    name: entity.legalName.name, lei: record.id,
    cin: cinPattern.test(registeredAs) ? registeredAs : '',
    state: regions[region] || address.region || '',
    city: address.city || '',
    address: [...(address.addressLines || []), address.city, regions[region] || address.region, address.postalCode]
      .filter(Boolean).join(', '),
    status: entity.status || 'UNKNOWN',
    registrationStatus: record.attributes?.registration?.status || 'UNKNOWN',
    updated: record.attributes?.registration?.lastUpdateDate?.slice(0, 10) || '',
    source: base + 'lei-records/' + encodeURIComponent(record.id)
  };
}

export async function searchLiveCompanies(query, { page = 1, signal, fetchImpl = fetch } = {}) {
  const q = query.trim();
  if (q.length < 3 || q.length > 160) return { records: [], total: 0, page: 1, lastPage: 1, similar: false };
  const get = async url => {
    const response = await fetchImpl(url, { signal });
    if (!response.ok) throw new Error('GLEIF lookup unavailable');
    return response.json();
  };
  const url = new URL('lei-records', base);
  url.searchParams.set('filter[entity.legalAddress.country]', 'IN');
  if (cinPattern.test(q)) url.searchParams.set('filter[entity.registeredAs]', q.toUpperCase());
  else if (leiPattern.test(q)) url.searchParams.set('filter[lei]', q.toUpperCase());
  else url.searchParams.set('filter[entity.legalName]', q);
  url.searchParams.set('page[number]', String(page));
  url.searchParams.set('page[size]', '12');
  let data = await get(url);
  let similar = false;
  if (!data.data?.length && page === 1 && !cinPattern.test(q) && !leiPattern.test(q)) {
    const fuzzy = new URL('fuzzycompletions', base);
    fuzzy.searchParams.set('field', 'entity.legalName');
    fuzzy.searchParams.set('q', q);
    fuzzy.searchParams.set('filter[entity.legalAddress.country]', 'IN');
    const completion = await get(fuzzy);
    const ids = [...new Set((completion.data || []).map(r => r.relationships?.['lei-records']?.data?.id).filter(Boolean))].slice(0, 20);
    if (ids.length) {
      const lookup = new URL('lei-records', base);
      lookup.searchParams.set('filter[lei]', ids.join(','));
      lookup.searchParams.set('filter[entity.legalAddress.country]', 'IN');
      lookup.searchParams.set('page[size]', '20');
      data = await get(lookup);
      similar = true;
    }
    // Completion results can refer to entities outside India. Search the suggested
    // spelling again within India when the returned LEIs do not match the country.
    if (!data.data?.length) {
      const spellings = [...new Set((completion.data || []).map(r => r.attributes?.value)
        .filter(v => typeof v === 'string' && v.trim() && v.length <= 160))].slice(0, 3);
      for (const spelling of spellings) {
        const lookup = new URL('lei-records', base);
        lookup.searchParams.set('filter[entity.legalAddress.country]', 'IN');
        lookup.searchParams.set('filter[entity.legalName]', spelling);
        lookup.searchParams.set('page[size]', '12');
        data = await get(lookup);
        if (data.data?.length) { similar = true; break; }
      }
    }
  }
  const records = (data.data || []).map(mapLiveRecord).filter(Boolean);
  const pagination = data.meta?.pagination;
  return { records, total: pagination?.total ?? records.length, page: pagination?.currentPage ?? 1,
    lastPage: pagination?.lastPage ?? 1, similar };
}

export function matchesLiveFilters(company, state, status) {
  return (!state || company.state.toLowerCase() === state.toLowerCase()) &&
    (!status || (status === 'Active' && company.status === 'ACTIVE'));
}
