import { parseCSV, prepareCompanies, searchDirectory, suggestCompanies, normalize } from './search.js';
import { searchLiveCompanies, matchesLiveFilters, checkBackend } from './live.js';

const $ = id => document.getElementById(id);
const pageSize = 12;
let companies = [], page = 1, ready = false, timer;
let liveTimer, liveController, liveQuery = '', liveData = null, liveLoading = false, liveError = false, liveAll = false;
const query = $('query'), state = $('state'), status = $('status'), sort = $('sort');
const dialog = $('details');
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const date = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value || 'Not recorded';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(value + 'T00:00:00Z'));
};
const capital = value => value === '' || !Number.isFinite(Number(value)) ? 'Not recorded' :
  '₹' + new Intl.NumberFormat('en-IN').format(Number(value));
function badge(value) {
  const kind = ['Active', 'Entity active'].includes(value) ? 'active' : value === 'Under Liquidation' ? 'liquidation' : value === 'Strike Off' ? 'strike' : '';
  return el('span', 'badge ' + kind, value || 'Unknown status');
}
function showDetails(c) {
  $('detail-title').textContent = c.name;
  $('detail-status').replaceChildren(badge(c.status));
  const fields = [
    ['Company number (CIN)', c.company_number], ['Previous name', c.old_name || 'None recorded'],
    ['State', c.state], ['Incorporated', date(c.incorporated)], ['Paid-up capital', capital(c.paid_up_capital_inr)]
  ];
  $('detail-fields').replaceChildren(...fields.flatMap(([label, value]) =>
    [el('dt', '', label), el('dd', '', value || 'Not recorded')]));
  $('detail-source').replaceChildren();
  dialog.showModal();
}
function showLiveDetails(c) {
  $('detail-title').textContent = c.name;
  $('detail-status').replaceChildren(badge(c.status === 'ACTIVE' ? 'Entity active' : c.status));
  const fields = [[c.registrationNumber ? 'LLPIN' : 'CIN', c.cin || c.registrationNumber || 'Not provided'], ['LEI', c.lei || 'Not provided'],
    ['Registered address', c.address], ['Previous name', c.previousName], ['Incorporated', c.incorporated], ['Entity status', c.status],
    ['LEI registration status', c.registrationStatus || 'Not recorded'], ['Record updated', c.updated || 'Not recorded']];
  $('detail-fields').replaceChildren(...fields.flatMap(([label, value]) =>
    [el('dt', '', label), el('dd', '', value || 'Not recorded')]));
  const link = el('a', 'source-link', 'View ' + (c.sourceName || 'GLEIF') + ' source record');
  link.href = c.source; link.target = '_blank'; link.rel = 'noopener noreferrer';
  $('detail-source').replaceChildren(link);
  dialog.showModal();
}
function liveRecord(c) {
  const card = el('article', 'record');
  const top = el('div', 'record-top'), title = el('h3');
  const link = button(c.name, () => showLiveDetails(c), 'record-link');
  title.append(link); top.append(title, badge(c.status === 'ACTIVE' ? 'Entity active' : c.status));
  card.append(top, el('div', 'record-number', c.cin ? 'CIN ' + c.cin : c.registrationNumber ? 'LLPIN ' + c.registrationNumber : 'LEI ' + c.lei));
  const meta = el('div', 'record-meta');
  meta.append(el('span', '', c.state || 'State not supplied'), el('span', '', 'Source: ' + (c.sourceName || 'GLEIF')));
  card.append(meta); return card;
}
function renderLive() {
  const section = $('live-section');
  section.hidden = !liveQuery;
  $('directory-label').hidden = !liveQuery;
  if (!liveQuery) return;
  const message = $('live-message'), list = $('live-list'), more = $('live-more');
  message.replaceChildren(); list.replaceChildren(); more.hidden = true;
  if (liveLoading && !liveData) { message.textContent = 'Checking available company registers…'; return; }
  if (liveError) {
    message.append(el('span', '', 'Live lookup is unavailable. The supplied directory still works. '),
      button('Retry live lookup', () => queueLive(liveQuery, true), 'text-button'));
    return;
  }
  if (!liveData) return;
  if (!liveData.records.length) {
    message.textContent = 'No matching records found in the available sources. Try a legal name or company number.';
    return;
  }
  const filtered = liveData.records.filter(c => matchesLiveFilters(c, state.value, status.value));
  const expanded = !liveAll && !filtered.length && Boolean(state.value || status.value);
  const visible = liveAll || expanded ? liveData.records : filtered;
  const outside = liveData.records.length - filtered.length;
  const label = liveData.similar ? 'Similar register records' : 'Register and reference records';
  if (liveData.partial) message.append(el('span', '', 'External lookup unavailable. Showing available local records. '));
  message.append(el('span', '', label + ' · ' + visible.length + ' shown' +
    (liveData.similar ? '' : ' of ' + liveData.total) + '. '));
  if (expanded) message.append(el('span', '', 'No loaded matches meet the filters, so all loaded matches are shown. '));
  else if (outside && !liveAll) message.append(el('span', '', outside + ' loaded matches outside the filters. '));
  if (outside && !liveAll && !expanded) message.append(button('Show all loaded live matches', () => { liveAll = true; renderLive(); }, 'text-button'));
  list.replaceChildren(...visible.map(liveRecord));
  more.hidden = liveData.page >= liveData.lastPage || liveData.similar;
  more.disabled = liveLoading;
  more.textContent = liveLoading ? 'Loading…' : 'Load more live results';
}
async function loadLivePage(q, pageNumber, controller) {
  try {
    const data = await searchLiveCompanies(q, { page: pageNumber, signal: controller.signal });
    if (controller.signal.aborted || q !== liveQuery) return;
    liveData = pageNumber === 1 ? data : { ...data, records: [...(liveData?.records || []), ...data.records] };
  } catch (error) {
    if (controller.signal.aborted || q !== liveQuery) return;
    liveError = true;
  } finally {
    if (!controller.signal.aborted && q === liveQuery) { liveLoading = false; renderLive(); }
  }
}
function queueLive(q, force = false) {
  const next = (q.length >= 3 || ['ey','lt'].includes(q.toLowerCase())) && q.length <= 160 && normalize(q) ? q : '';
  if (next === liveQuery && !force) { renderLive(); return; }
  clearTimeout(liveTimer); liveController?.abort();
  liveQuery = next; liveData = null; liveError = false; liveAll = false; liveLoading = Boolean(next);
  if (next) {
    liveController = new AbortController();
    const controller = liveController;
    liveTimer = setTimeout(() => loadLivePage(next, 1, controller), 450);
  }
  renderLive();
}
function record({ company: c, matched }, hasQuery) {
  const card = el('article', 'record');
  const top = el('div', 'record-top'), title = el('h3');
  const link = el('button', 'record-link', c.name);
  link.type = 'button';
  link.addEventListener('click', () => showDetails(c));
  title.append(link); top.append(title, badge(c.status));
  card.append(top, el('div', 'record-number', c.company_number));
  if (c.old_name) card.append(el('div', 'old-name', 'Previously ' + c.old_name));
  if (hasQuery && matched === 'Previous name') card.append(el('div', 'match-label', 'Matched previous name'));
  const meta = el('div', 'record-meta');
  for (const [label, value] of [['State', c.state], ['Incorporated', date(c.incorporated)], ['Paid-up capital', capital(c.paid_up_capital_inr)]]) {
    const item = el('span');
    item.append(el('strong', '', label + ' '), document.createTextNode(value || 'Not recorded'));
    meta.append(item);
  }
  card.append(meta);
  return card;
}
function button(text, action, className = 'primary-button') {
  const b = el('button', className, text);
  b.type = 'button'; b.addEventListener('click', action); return b;
}
function resetAll() {
  query.value = ''; state.value = ''; status.value = ''; sort.value = 'relevance';
  update(); query.focus();
}
function empty(title, description, actionText, action) {
  const box = el('div', 'empty');
  box.append(el('div', 'empty-symbol', '⌕'), el('h3', '', title), el('p', '', description));
  if (actionText) box.append(button(actionText, action));
  $('result-list').replaceChildren(box);
  return box;
}
function syncURL() {
  const params = new URLSearchParams();
  if (query.value.trim()) params.set('q', query.value.trim().slice(0, 161));
  if (state.value) params.set('state', state.value);
  if (status.value) params.set('status', status.value);
  if (sort.value !== 'relevance') params.set('sort', sort.value);
  const suffix = params.toString();
  history.replaceState(null, '', location.pathname + (suffix ? '?' + suffix : ''));
}
function render() {
  $('clear-query').hidden = !query.value;
  $('reset-filters').disabled = !state.value && !status.value;
  if (!ready) return;
  const q = query.value.trim();
  queueLive(q);
  const invalid = q.length > 160 || (q && !normalize(q));
  const result = invalid ? { matches: [], outsideCount: 0, expanded: false } :
    searchDirectory(companies, { query: q, state: state.value, status: status.value, sort: sort.value });
  const { matches, outsideCount, expanded } = result;
  const notice = $('filter-notice');
  notice.replaceChildren();
  notice.hidden = !(q && outsideCount);
  if (!notice.hidden) {
    const message = expanded
      ? 'No matches with the selected filters. Showing matches across all states and statuses.'
      : outsideCount + (outsideCount === 1 ? ' additional match is' : ' additional matches are') + ' outside the selected filters.';
    notice.append(el('span', '', message), button('Clear filters', () => {
      state.value = ''; status.value = ''; update();
    }, 'text-button'));
  }
  const chips = [];
  for (const [control, label] of [[state, 'State'], [status, 'Status']]) {
    if (control.value) chips.push(button(label + ': ' + control.value + ' ×', () => { control.value = ''; update(); }, 'chip'));
  }
  $('active-filters').replaceChildren(...chips);
  $('pagination').hidden = true;
  if (invalid) {
    $('result-count').textContent = 'Search needs attention';
    empty(q.length > 160 ? 'Search is too long' : 'Enter a name or number',
      q.length > 160 ? 'Use up to 160 characters. Try a shorter company name or its CIN.' : 'Use letters or numbers to search the directory.',
      'Clear search', () => { query.value = ''; update(); query.focus(); });
    return;
  }
  const total = matches.length;
  $('result-count').textContent = total.toLocaleString('en-IN') + (total === 1 ? ' company found' : ' companies found') +
    (expanded ? ' across all states and statuses' : !q && !state.value && !status.value ? ' in the directory' : '');
  if (!total) {
    const filtered = Boolean(state.value || status.value);
    const box = empty(q ? 'No matches in the supplied directory' : 'No companies found', filtered ? 'No matching company was found in the supplied directory. Try a shorter name or company number.' :
      'Check the spelling, try a shorter name, or search using the company number.',
      'Browse all companies', resetAll);
    const suggestions = q ? suggestCompanies(companies, q) : [];
    if (suggestions.length) {
      const list = el('div', 'suggestions');
      list.append(el('p', '', 'Similar names in the directory'));
      for (const company of suggestions) list.append(button(company.name, () => {
        query.value = company.name; state.value = ''; status.value = ''; update();
      }, 'suggestion-button'));
      box.append(list);
    }
    return;
  }
  const pages = Math.ceil(total / pageSize);
  page = Math.min(page, pages);
  $('result-list').replaceChildren(...matches.slice((page - 1) * pageSize, page * pageSize).map(m => record(m, Boolean(q))));
  $('pagination').hidden = pages <= 1;
  $('page-label').textContent = 'Page ' + page + ' of ' + pages;
  $('prev-page').disabled = page === 1;
  $('next-page').disabled = page === pages;
}
function update() {
  clearTimeout(timer); page = 1; syncURL(); render();
}
function changePage(delta) {
  page += delta; render();
  $('results-heading').scrollIntoView({ block: 'start', behavior: 'auto' });
}
async function load() {
  $('result-count').textContent = 'Loading company records…';
  try {
    const response = await fetch(new URL('../data/companies.csv', import.meta.url));
    if (!response.ok) throw new Error('Unable to load records');
    const rows = parseCSV(await response.text());
    if (!rows.length || !rows[0].company_number || !rows[0].name) throw new Error('Invalid records');
    companies = prepareCompanies(rows);
    for (const [control, key] of [[state, 'state'], [status, 'status']]) {
      const values = [...new Set(companies.map(c => c[key]).filter(Boolean))].sort();
      for (const value of values) control.add(new Option(value, value));
    }
    const params = new URLSearchParams(location.search);
    query.value = params.get('q') || '';
    state.value = params.get('state') || '';
    status.value = params.get('status') || '';
    sort.value = ['name', 'newest', 'relevance'].includes(params.get('sort')) ? params.get('sort') : 'relevance';
    ready = true; render();
  } catch {
    $('result-count').textContent = 'Directory unavailable';
    empty('Could not load company records', 'Check your connection and try again.', 'Try again', load);
  }
}
$('search-form').addEventListener('submit', e => { e.preventDefault(); update(); });
query.addEventListener('input', () => {
  $('clear-query').hidden = !query.value;
  clearTimeout(timer); timer = setTimeout(update, 120);
});
$('clear-query').addEventListener('click', () => { query.value = ''; update(); query.focus(); });
for (const control of [state, status, sort]) control.addEventListener('change', update);
$('reset-filters').addEventListener('click', () => { state.value = ''; status.value = ''; update(); });
$('prev-page').addEventListener('click', () => changePage(-1));
$('next-page').addEventListener('click', () => changePage(1));
$('live-more').addEventListener('click', () => {
  if (!liveData || liveLoading || liveData.page >= liveData.lastPage) return;
  liveLoading = true; liveError = false; renderLive();
  loadLivePage(liveQuery, liveData.page + 1, liveController);
});
$('close-detail').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
document.addEventListener('keydown', e => {
  if (e.key === '/' && !dialog.open && !['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName) &&
      !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); query.focus(); }
});
checkBackend().then(health => {
  const connected = Boolean(health);
  const status = $('backend-status');
  status.classList.toggle('offline', !connected);
  status.replaceChildren(el('span', 'region-dot'), el('span', '', connected ? 'Backend connected' : 'Backend offline'));
  status.title = connected ? 'Application API is responding' : 'Run npm start to enable live lookup';
  if (connected && health.mcaIndex) {
    const hint = $('search-source-status');
    hint.textContent = health.mcaIndex.available
      ? 'MCA index loaded · ' + health.mcaIndex.count.toLocaleString('en-IN') + ' records'
      : 'MCA index not loaded. Only the supplied directory, GLEIF and saved references are available.';
  }
});
load();
