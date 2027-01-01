// The browser calls our application API. The server handles the GLEIF lookup.
export async function searchLiveCompanies(query, { page = 1, signal } = {}) {
  if (location.protocol === 'file:') throw new Error('Start the application server for live lookup');
  const url = new URL('./api/company-search', document.baseURI);
  url.searchParams.set('q', query.trim());
  url.searchParams.set('page', String(page));
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('Company search API unavailable');
  return response.json();
}

export function matchesLiveFilters(company, state, status) {
  const clean = s => String(s || '').toLowerCase().replace(/[^a-z]/g,'').replace(/^struckoff$/,'strikeoff');
  return (!state || clean(company.state) === clean(state)) && (!status || clean(company.status) === clean(status));
}

export async function checkBackend() {
  if (location.protocol === 'file:') return false;
  try {
    const response = await fetch(new URL('./api/health', document.baseURI), {
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return false;
    const data = await response.json();
    return data.status === 'ok' && data.service === 'filesure-company-search' ? data : null;
  } catch { return false; }
}
