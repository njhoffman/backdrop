// The History page (docs/specs/web.md): what the monitors showed, newest first, as `backdrop history` lists it, each
// with when, for how long and its rating, and buttons to rate it or play it again. The monitor shown lives in the
// address (?monitor=DP-0). It loads again as the monitors move on, at most every few seconds.
import { $, act, formatTime, get, keepFocus, onKeys, post, stars, toast, watchState, withToken } from './common.js';

// Plays shown, and the least time between two loads the state stream asks for
const LIMIT = 60;
const RELOAD_MS = 3000;
let monitors = [];
let loads = 0;
// The plays drawn, drawn again when the monitors change (their play-again buttons name one)
let shown = [];
// The play the keys act on: the tile under the pointer or with the focus, else the newest (its id, kept across loads)
let currentPlay = null;

function markCurrent() {
  const tiles = [...$('#plays').children];
  const tile = tiles.find(each => each.dataset.play === currentPlay) ?? tiles[0] ?? null;
  for (const each of tiles) each.classList.toggle('current', each === tile);
  return tile;
}

function chosenMonitor() {
  return $('#filters').elements.monitor.value;
}

// A play's start as HH:MM today, else with its date, as `backdrop history` prints it
function playTime(iso) {
  const at = new Date(iso);
  const time = at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === new Date().toDateString()) return time;
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')} ${time}`;
}

function describe(item) {
  return [item.kind, `${item.width}x${item.height}`, formatTime(item.duration)].filter(Boolean).join(' · ');
}

// Played again where it played, or on the first monitor when that one is gone
function playTarget(play) {
  return monitors.includes(play.monitor) ? play.monitor : monitors[0] ?? null;
}

function renderPlays(plays) {
  shown = plays;
  $('#count').textContent = plays.length ? `the last ${plays.length} ${plays.length === 1 ? 'item' : 'items'} shown` : 'Nothing played yet';
  const keyOf = element => `${element.closest('[data-play]')?.dataset.play} ${element.dataset.rating ?? element.className}`;
  const tiles = plays.map(play => {
    const tile = $('#play').content.firstElementChild.cloneNode(true);
    const { item } = play;
    tile.dataset.id = String(item.id);
    tile.dataset.play = String(play.id);
    const choose = () => {
      currentPlay = tile.dataset.play;
      markCurrent();
    };
    tile.addEventListener('pointerenter', choose);
    tile.addEventListener('focusin', choose);
    tile.querySelector('.tile-thumb').src = withToken(`/thumbs/${item.id}.jpg`);
    tile.querySelector('.tile-title').textContent = `#${item.id}  ${item.file ?? ''}`;
    tile.querySelector('.play-when').textContent = play.seconds === null
      ? `${playTime(play.started_at)} on ${play.monitor}, playing now`
      : `${playTime(play.started_at)} on ${play.monitor} for ${formatTime(play.seconds)}`;
    tile.querySelector('.tile-meta').textContent = [describe(item), stars(item.rating)].filter(Boolean).join(' · ');
    for (const button of tile.querySelectorAll('[data-rating]')) {
      button.setAttribute('aria-pressed', String(Boolean(item.rating) && item.rating.value === Number(button.dataset.rating)));
      button.addEventListener('click', () => act(async () => {
        const { item: rated } = await post(`/api/media/${item.id}/rating`, { rating: Number(button.dataset.rating) });
        toast(rated.status === 'skipped' ? `#${rated.id} skipped` : `#${rated.id} kept ${rated.rating.value}/3`);
        await load();
      }, tile));
    }
    const again = tile.querySelector('.play-again');
    const target = playTarget(play);
    again.disabled = !target || item.status === 'skipped' || !item.file;
    again.textContent = target ? `Play again on ${target}` : 'Play again';
    again.addEventListener('click', () => act(async () => {
      await post(`/api/media/${item.id}/play`, { monitor: target });
      toast(`Playing #${item.id} on ${target}`);
    }, tile));
    return tile;
  });
  keepFocus($('#plays'), keyOf, () => $('#plays').replaceChildren(...tiles));
  markCurrent();
}

// The menu's keys for the current tile, through its buttons: 1-3 keep, s skips, u undoes the last rating
function bindKeys() {
  const press = selector => () => {
    const button = markCurrent()?.querySelector(selector);
    if (button && !button.disabled && !button.closest('.busy')) button.click();
  };
  onKeys({
    1: press('[data-rating="1"]'), 2: press('[data-rating="2"]'), 3: press('[data-rating="3"]'), s: press('[data-rating="0"]'),
    u: () => act(async () => {
      const { action, item } = await post('/api/undo');
      toast(action === 'none' ? 'No rating to undo' : `Undid the rating of #${item.id}`);
      await load();
    }, $('#plays'))
  });
}

async function load() {
  const params = new URLSearchParams({ limit: String(LIMIT) });
  if (chosenMonitor()) params.set('monitor', chosenMonitor());
  // Only the latest load's answer is drawn
  const ticket = ++loads;
  const result = await act(() => get(`/api/history?${params}`), $('#plays'));
  if (!result || ticket !== loads) return;
  renderPlays(result.plays);
}

// At most one load per RELOAD_MS, the last snapshot's always made
let reloadTimer = null;
let lastLoad = 0;
function reloadSoon() {
  if (reloadTimer) return;
  const wait = Math.max(0, lastLoad + RELOAD_MS - Date.now());
  reloadTimer = setTimeout(() => {
    reloadTimer = null;
    lastLoad = Date.now();
    load();
  }, wait);
}

// What each monitor plays: a change means a new play to show
let playing = null;
function onState({ status }) {
  const before = monitors.join(' ');
  monitors = status.monitors.map(monitor => monitor.name);
  if (monitors.join(' ') !== before && shown.length) renderPlays(shown);
  const select = $('#filters').elements.monitor;
  const chosen = select.value || new URLSearchParams(location.search).get('monitor') || '';
  select.replaceChildren(new Option('Every monitor', ''), ...monitors.map(name => new Option(name, name)));
  if (chosen && !monitors.includes(chosen)) select.append(new Option(chosen, chosen));
  select.value = chosen;
  const now = JSON.stringify(status.monitors.map(monitor => [monitor.name, monitor.playing?.id ?? null]));
  if (playing !== null && now !== playing) reloadSoon();
  playing = now;
}

function bindFilters() {
  const form = $('#filters');
  form.addEventListener('submit', event => event.preventDefault());
  form.elements.monitor.addEventListener('change', () => {
    const monitor = chosenMonitor();
    history.pushState(null, '', monitor ? `${location.pathname}?${new URLSearchParams({ monitor })}` : location.pathname);
    load();
  });
  window.addEventListener('popstate', () => {
    form.elements.monitor.value = new URLSearchParams(location.search).get('monitor') ?? '';
    load();
  });
}

const select = $('#filters').elements.monitor;
const wanted = new URLSearchParams(location.search).get('monitor');
if (wanted) {
  select.append(new Option(wanted, wanted));
  select.value = wanted;
}
bindFilters();
bindKeys();
watchState(onState);
lastLoad = Date.now();
await load();
