// The Library page (docs/specs/web.md): a page of library items with the list commands' filters, and a dialog to
// rate, adjust or play one. Filters, sort and page live in the address (?kind=video&tag=ocean&page=2), so a view
// can be bookmarked and the back button works.
import { bindLooks, drawAnalysis, looks } from './looks.js';
import { $, act, formatTime, get, keepFocus, onKeys, patch, post, request, stars, toast, watchState, withToken } from './common.js';

const FIELDS = ['kind', 'status', 'min_rating', 'tag', 'query', 'keywords', 'sort'];
const DEFAULTS = { kind: 'all', status: 'shown', sort: 'newest' };
let page = 1;
let pages = 1;
let monitors = [];
let videoLoop = 'loop';
// The item in the dialog
let open = null;
// The page's items, in order, for n and p in the dialog
let items = [];
// Where the open item stood in the page: a rating that takes it out of the list (a skip under the default filter)
// leaves the next one there
let openIndex = 0;

function filtersFromForm() {
  const form = $('#filters');
  const filters = {};
  for (const name of FIELDS) {
    const value = form.elements[name].value.trim();
    if (value && value !== DEFAULTS[name]) filters[name] = value;
  }
  if (looks.where.length) filters.where = [...looks.where];
  return filters;
}

function formFromAddress() {
  const params = new URLSearchParams(location.search);
  const form = $('#filters');
  for (const name of FIELDS) form.elements[name].value = params.get(name) ?? DEFAULTS[name] ?? '';
  looks.set(params.getAll('where'));
  page = Number(params.get('page')) || 1;
}

// Several tags, separated by commas or spaces, must all match, and every condition
function apiQuery(filters, number) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) {
    if (name === 'tag') for (const tag of value.split(/[,\s]+/).filter(Boolean)) params.append('tag', tag);
    else if (name === 'where') for (const condition of value) params.append('where', condition);
    else params.set(name, value);
  }
  params.set('page', String(number));
  return params.toString();
}

function remember(filters) {
  const { where = [], ...rest } = filters;
  const params = new URLSearchParams(rest);
  for (const condition of where) params.append('where', condition);
  if (page > 1) params.set('page', String(page));
  const search = params.toString() ? `?${params}` : '';
  if (search !== location.search) history.pushState(null, '', `${location.pathname}${search}`);
}

// Counts the loads, so only the latest one's answer is drawn: an earlier, slower one (other filters) arriving last
// would otherwise show its items under the filters chosen since
let loads = 0;
// The page being loaded, which a second press of Next counts from; null once it is here
let loading = null;

// Shows page to; the page and the address change only once it is here, so one that fails leaves both as they were.
// Returns whether it was drawn.
async function load({ push = true, to = page } = {}) {
  const filters = filtersFromForm();
  const ticket = ++loads;
  loading = to;
  const result = await act(() => get(`/api/media?${apiQuery(filters, to)}`), $('#grid'));
  if (ticket !== loads) return false;
  loading = null;
  if (!result) return false;
  page = result.page;
  pages = result.pages;
  const first = result.total ? (result.page - 1) * result.per_page + 1 : 0;
  $('#count').textContent = result.total
    ? `${first}-${first + result.items.length - 1} of ${result.total} items`
    : 'No items match';
  $('#page').textContent = `page ${result.page} of ${result.pages}`;
  $('#prev-page').disabled = page <= 1;
  $('#next-page').disabled = page >= pages;
  if (push) remember(filters);
  renderGrid(result.items);
  return true;
}

function describe(item) {
  return [item.kind, `${item.width}x${item.height}`, formatTime(item.duration), item.fps ? `${item.fps} fps` : ''].filter(Boolean).join(' · ');
}

function adjustments(item) {
  return [item.speed !== 1 && item.speed ? `speed ${item.speed}` : '', item.dim ? `dim ${item.dim}` : '',
    item.bounce === true ? 'bounce' : item.bounce === false ? 'no bounce' : ''].filter(Boolean).join(', ');
}

function renderGrid(list) {
  items = list;
  const grid = $('#grid');
  const tiles = list.map(item => {
    const tile = $('#tile').content.firstElementChild.cloneNode(true);
    tile.dataset.id = String(item.id);
    tile.querySelector('.tile-thumb').src = withToken(`/thumbs/${item.id}.jpg`);
    tile.querySelector('.tile-title').textContent = `#${item.id}  ${item.file ?? ''}`;
    tile.querySelector('.tile-meta').textContent = [describe(item), stars(item.rating), adjustments(item)].filter(Boolean).join(' · ');
    tile.addEventListener('click', () => showDetails(item));
    return tile;
  });
  keepFocus(grid, element => element.dataset.id, () => grid.replaceChildren(...tiles));
}

function renderDetails(item) {
  open = item;
  const at = items.findIndex(each => each.id === item.id);
  if (at >= 0) openIndex = at;
  const dialog = $('#details');
  dialog.classList.toggle('image', item.kind === 'image');
  const thumb = dialog.querySelector('.details-thumb');
  if (thumb.dataset.id !== String(item.id)) {
    thumb.dataset.id = String(item.id);
    thumb.src = withToken(`/thumbs/${item.id}.jpg`);
  }
  $('#details-title').textContent = `#${item.id}  ${item.file ?? ''}`;
  dialog.querySelector('.details-meta').textContent = [describe(item), item.source, item.playback?.cpu_percent != null
    ? `cpu ${item.playback.cpu_percent}%${item.playback.decoder ? ` ${item.playback.decoder}` : ''}` : ''].filter(Boolean).join(' · ');
  dialog.querySelector('.details-rating').textContent = `${stars(item.rating)} · ${item.status}`;
  dialog.querySelector('.details-tags').textContent = [item.tags.join(', '), item.queries.length ? `searches: ${item.queries.join(', ')}` : '']
    .filter(Boolean).join(' · ');
  const credit = dialog.querySelector('.details-credit');
  credit.replaceChildren();
  if (item.author || item.page_url) {
    credit.append(item.author ? `By ${item.author} ` : '');
    if (item.page_url) {
      const link = document.createElement('a');
      link.href = item.page_url;
      link.target = '_blank';
      link.rel = 'noreferrer noopener';
      link.textContent = 'source page';
      credit.append(link);
    }
  }
  drawAnalysis(dialog.querySelector('.analysis'), item);
  for (const button of dialog.querySelectorAll('[data-rating]')) {
    button.setAttribute('aria-pressed', String(Boolean(item.rating) && item.rating.value === Number(button.dataset.rating)));
  }
  const speed = dialog.querySelector('[data-adjust="speed"]');
  if (![...speed.options].some(option => Number(option.value) === item.speed)) speed.append(new Option(String(item.speed)));
  speed.value = [...speed.options].find(option => Number(option.value) === item.speed).value;
  const dim = dialog.querySelector('[data-adjust="dim"]');
  dim.value = String(item.dim);
  dialog.querySelector('.dim-value').textContent = dim.value;
  const bounce = dialog.querySelector('[data-adjust="bounce"]');
  bounce.value = item.bounce === null ? 'reset' : item.bounce ? 'on' : 'off';
  bounce.options[0].textContent = `Default (${videoLoop === 'bounce' ? 'on' : 'off'})`;
  const state = dialog.querySelector('.bounce-state');
  state.hidden = item.bounce_state !== 'reversing';
  state.title = 'Its reversed copy is being made in the background; it bounces once that is done';
  renderPlayButtons();
}

function renderPlayButtons() {
  const group = $('#details .play-on');
  group.replaceChildren(...monitors.map(name => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'primary';
    button.textContent = `Play on ${name}`;
    button.addEventListener('click', () => act(async () => {
      await post(`/api/media/${open.id}/play`, { monitor: name });
      toast(`Playing #${open.id} on ${name}`);
    }, $('#details')));
    return button;
  }));
  group.hidden = !monitors.length;
}

async function showDetails(item) {
  renderDetails(item);
  $('#details').showModal();
  // The list's copy may be older than the item; the dialog shows the latest
  const latest = await act(() => get(`/api/media/${item.id}`));
  if (latest && open?.id === item.id) renderDetails(latest);
}

// After a change in the dialog: it shows the item as it is now, and the page is loaded again behind it
async function changed(item) {
  renderDetails(item);
  await load({ push: false });
}

function bindDetails() {
  const dialog = $('#details');
  dialog.querySelector('.actions').addEventListener('click', event => {
    const button = event.target.closest('[data-rating]');
    if (!button) return;
    act(async () => {
      const { item } = await post(`/api/media/${open.id}/rating`, { rating: Number(button.dataset.rating) });
      toast(item.status === 'skipped' ? `#${item.id} skipped` : `#${item.id} kept ${item.rating.value}/3`);
      await changed(item);
    }, dialog);
  });
  const dim = dialog.querySelector('[data-adjust="dim"]');
  dim.addEventListener('input', () => { dialog.querySelector('.dim-value').textContent = dim.value; });
  for (const control of dialog.querySelectorAll('[data-adjust]')) {
    control.addEventListener('change', () => act(async () => {
      const { item } = await patch(`/api/media/${open.id}`, { [control.dataset.adjust]: control.value });
      await changed(item);
    }, dialog, () => open && renderDetails(open)));
  }
  // Deleted for good, so it asks first, as the menu does before anything that cannot be undone
  dialog.querySelector('#remove').addEventListener('click', event => {
    event.stopPropagation();
    const item = open;
    if (!item || !confirm(`Remove #${item.id} and delete its file? This cannot be undone.`)) return;
    act(async () => {
      await request('DELETE', `/api/media/${item.id}`);
      toast(`#${item.id} removed`);
      dialog.close();
      await load({ push: false });
    }, dialog);
  });
  dialog.addEventListener('close', () => {
    // The browser gives the focus back to the tile that opened it, which a change has drawn anew since
    if (open && document.activeElement === document.body) $(`#grid [data-id="${open.id}"]`)?.focus();
    open = null;
  });
}

// The filters as the API takes them, or null (with a toast) when none is set; whole: with the kind and the rating, which a
// playlist takes and next does not
function matchBody({ whole = false } = {}) {
  const filters = filtersFromForm();
  const body = {};
  if (filters.tag) body.tag = filters.tag.split(/[,\s]+/).filter(Boolean);
  if (filters.query) body.query = [filters.query];
  if (filters.keywords) body.keywords = filters.keywords.split(/\s+/).filter(Boolean);
  if (filters.where) body.where = filters.where;
  if (whole && filters.min_rating) body.min_rating = Number(filters.min_rating);
  if (whole && filters.kind) body.kind = filters.kind;
  if (Object.keys(body).length) return body;
  toast(whole ? 'Set a filter first' : 'Set a tag, search, words or condition first', true);
  return null;
}

function bindFilters() {
  const form = $('#filters');
  let typing;
  form.addEventListener('input', event => {
    if (event.target.id === 'next-monitor') return;
    clearTimeout(typing);
    // Text waits for a pause in typing; selects apply at once
    typing = setTimeout(() => load({ to: 1 }), event.target.tagName === 'INPUT' ? 350 : 0);
  });
  form.addEventListener('submit', event => event.preventDefault());
  $('#prev-page').addEventListener('click', () => load({ to: Math.max(1, (loading ?? page) - 1) }));
  $('#next-page').addEventListener('click', () => load({ to: Math.min(pages, (loading ?? page) + 1) }));
  window.addEventListener('popstate', () => { formFromAddress(); load({ push: false }); });
  $('#play-these').addEventListener('click', () => {
    const body = matchBody({ whole: true });
    if (body) act(() => playPlaylist(body, 'Playlist set'));
  });
  $('#next-matching').addEventListener('click', () => {
    const body = matchBody();
    if (!body) return;
    const monitor = $('#next-monitor').value;
    act(async () => {
      const { item } = await post(`/api/monitors/${encodeURIComponent(monitor)}/next`, body);
      toast(item ? `Playing #${item.id} on ${monitor}; later nexts keep these filters` : `${monitor}: nothing playing`);
    });
  });
}

async function playPlaylist(body, done) {
  const { monitors: counts } = await post('/api/playlist', body);
  const empty = Object.entries(counts).filter(([, monitor]) => monitor.fallback).map(([name]) => name);
  toast(`${done}${empty.length ? `; nothing matches on ${empty.join(', ')}, which play everything` : ''}`);
  await loadPlaylists();
}

// The saved playlists, by name
let playlists = new Map();

function drawPlaylists(list, chosen = $('#playlists').elements.playlist.value) {
  playlists = new Map(list.map(item => [item.name, item]));
  const select = $('#playlists').elements.playlist;
  const options = items => items.map(item => new Option(`${item.name} (${item.count})${item.active ? ' - playing' : ''}`, item.name));
  const builtIn = document.createElement('optgroup');
  builtIn.label = 'Built in';
  builtIn.append(...options(list.filter(item => !item.saved)));
  select.replaceChildren(new Option('None', ''), ...options(list.filter(item => item.saved)), builtIn);
  select.value = playlists.has(chosen) ? chosen : '';
  onPlaylist();
}

function onPlaylist() {
  const item = playlists.get($('#playlists').elements.playlist.value);
  $('#play-saved').disabled = !item;
  $('#remove-saved').disabled = !item?.saved;
}

async function loadPlaylists() {
  drawPlaylists((await get('/api/playlists')).playlists);
}

function bindPlaylists() {
  const form = $('#playlists');
  // One picked shows its items: its filters become the page's
  form.elements.playlist.addEventListener('change', () => {
    onPlaylist();
    const item = playlists.get(form.elements.playlist.value);
    const fields = $('#filters').elements;
    const values = { kind: item?.kind ?? 'all', min_rating: item?.stars ? String(item.stars) : '', tag: item?.tag?.join(' ') ?? '', query: item?.query?.[0] ?? '', keywords: item?.keywords?.join(' ') ?? '', status: 'shown' };
    for (const [name, value] of Object.entries(values)) fields[name].value = value;
    looks.set(item?.where ?? []);
    if (item) form.elements.name.value = item.saved ? item.name : '';
    load({ to: 1 });
  });
  $('#play-saved').addEventListener('click', () => {
    const name = form.elements.playlist.value;
    act(() => playPlaylist({ name }, `Playing "${name}"`));
  });
  $('#remove-saved').addEventListener('click', () => {
    const name = form.elements.playlist.value;
    if (!confirm(`Delete the playlist "${name}"? Its items stay.`)) return;
    act(async () => {
      drawPlaylists((await request('DELETE', `/api/playlists/${encodeURIComponent(name)}`)).playlists, '');
      toast(`Deleted the playlist "${name}"`);
    });
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const name = form.elements.name.value.trim();
    if (!name) return toast('Give the playlist a name', true);
    const body = matchBody({ whole: true });
    if (!body) return;
    const there = playlists.get(name)?.saved;
    if (there && !confirm(`Replace the playlist "${name}" with these filters?`)) return;
    act(async () => {
      drawPlaylists((await post(`/api/playlists/${encodeURIComponent(name)}`, { ...body, replace: Boolean(there) })).playlists, name);
      toast(`Saved "${name}"; what you download later and matches joins it`);
    });
  });
}

async function loadFacets() {
  const facets = await act(() => get('/api/media/facets'));
  if (!facets) return;
  $('#tag-list').replaceChildren(...facets.tags.map(({ tag, count }) => new Option(`${tag} (${count})`, tag)));
  const select = $('#filters').elements.query;
  const chosen = new URLSearchParams(location.search).get('query') ?? '';
  select.append(...facets.queries.map(query => new Option(query, query)));
  select.value = chosen;
  looks.offer(facets);
}

function onState({ status, settings }) {
  videoLoop = settings.video_loop;
  monitors = status.monitors.map(monitor => monitor.name);
  const select = $('#next-monitor');
  const chosen = select.value;
  select.replaceChildren(...monitors.map(name => new Option(name, name)));
  if (monitors.includes(chosen)) select.value = chosen;
  $('#next-matching').disabled = select.disabled = !monitors.length;
  if (open) renderPlayButtons();
}

// The menu's keys in the details dialog: 1-3 keep, s skips, n and p step to the next and previous item, across pages as
// the menu walks the whole list, u undoes the last rating. A key while a change is on its way waits for nothing: the
// dialog takes none then.
function bindKeys() {
  const dialog = $('#details');
  const ready = () => dialog.open && open && !dialog.classList.contains('busy');
  const rate = value => () => {
    if (ready()) dialog.querySelector(`[data-rating="${value}"]`).click();
  };
  const step = delta => async () => {
    if (!ready()) return;
    const index = items.findIndex(item => item.id === open.id);
    // Gone from the list: the item after it has its place
    const target = index >= 0 ? index + delta : delta > 0 ? openIndex : openIndex - 1;
    if (target >= 0 && target < items.length) return showDetails(items[target]);
    if (target >= items.length && page < pages) {
      if (await load({ to: page + 1 }) && items.length) showDetails(items[0]);
    } else if (target < 0 && page > 1) {
      if (await load({ to: page - 1 }) && items.length) showDetails(items.at(-1));
    }
  };
  onKeys({
    1: rate(1), 2: rate(2), 3: rate(3), s: rate(0), n: step(1), p: step(-1),
    u: () => {
      if (!dialog.open) return;
      act(async () => {
        const { action, item } = await post('/api/undo');
        toast(action === 'none' ? 'No rating to undo' : `Undid the rating of #${item.id}`);
        if (item && open?.id === item.id) await changed(item);
        else await load({ push: false });
      }, dialog);
    }
  });
}

bindLooks(() => load({ to: 1 }));
formFromAddress();
bindFilters();
bindPlaylists();
bindDetails();
bindKeys();
watchState(onState);
await Promise.all([loadFacets(), act(loadPlaylists)]);
await load({ push: false });
