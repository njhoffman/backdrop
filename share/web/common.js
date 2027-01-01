// What every page shares: this run's token, JSON requests, the toast, the header's daemon pill and the live state
// stream (/api/events), which every page listens to so the header and any monitor list stay current.

// This run's token: the address `backdrop web` printed carries it once, and it is kept in localStorage (only this
// origin, this port, reads it), so a page opened in another tab has it too. It leaves the address bar at once. A token
// given in the address is kept only once the server took it: the pages load without one, so any site could open
// one with ?token=junk, which would otherwise replace the good token (and its refusal then remove it). Until then
// sessionStorage has it, for this tab alone: a link followed before the first answer opens a page that needs it too.
const TOKEN_KEY = 'backdrop-token';
const given = new URLSearchParams(location.search).get('token');
const waiting = given ?? sessionStorage.getItem(TOKEN_KEY);
let token = waiting ?? localStorage.getItem(TOKEN_KEY) ?? '';
let tokenKept = waiting === null;
if (given) {
  sessionStorage.setItem(TOKEN_KEY, given);
  const params = new URLSearchParams(location.search);
  params.delete('token');
  const rest = params.toString();
  history.replaceState(null, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
}

// The server took the token (a request answered, a snapshot on the event stream): one given in the address is kept
// for the other tabs
function keepToken() {
  if (tokenKept) return;
  tokenKept = true;
  localStorage.setItem(TOKEN_KEY, token);
  sessionStorage.removeItem(TOKEN_KEY);
}

function accepted(response) {
  if (response.ok) keepToken();
}

// Another run of `backdrop web` has another token, which the tab it opened keeps for every tab: one already open takes
// it from there, when its own is refused or as soon as it is kept (the storage event), and opens its stream again. Not
// a tab given a token in its address that the server has not taken.
const onToken = new Set();
function takeKeptToken(kept = localStorage.getItem(TOKEN_KEY)) {
  if (!tokenKept || !kept || kept === token) return false;
  token = kept;
  for (const listener of onToken) listener();
  return true;
}
window.addEventListener('storage', event => {
  if (event.key === TOKEN_KEY) takeKeptToken(event.newValue);
});

// A request with the token; one refused goes again once when another tab has the token of a newer run by now
async function send(url, options = {}) {
  const used = token;
  const ask = () => fetch(url, { ...options, headers: { ...options.headers, 'x-backdrop-token': token } });
  const response = await ask();
  return response.status === 401 && (token !== used || takeKeptToken()) ? ask() : response;
}

// A picture or stream address with the token, for what cannot send the header (img, EventSource)
export function withToken(url) {
  return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

// A refused token (another run's, or none): say how to get one
function refused(response) {
  if (response.status !== 401) return;
  // Only the token this page used: a refused address token leaves the kept one alone
  if (sessionStorage.getItem(TOKEN_KEY) === token) sessionStorage.removeItem(TOKEN_KEY);
  if (localStorage.getItem(TOKEN_KEY) === token) localStorage.removeItem(TOKEN_KEY);
  toast('This page has no token for this run of backdrop web: open the address it printed', true);
}

export const $ = selector => document.querySelector(selector);

export async function request(method, url, body) {
  const response = await send(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const result = await response.json().catch(() => ({}));
  refused(response);
  accepted(response);
  if (!response.ok) throw Object.assign(new Error(result.error ?? `${response.status} ${response.statusText}`), { status: response.status });
  for (const warning of result.warnings ?? []) toast(warning, true);
  return result;
}

export const post = (url, body = {}) => request('POST', url, body);
export const patch = (url, body) => request('PATCH', url, body);

export async function get(url) {
  const response = await send(url);
  const result = await response.json().catch(() => ({}));
  refused(response);
  accepted(response);
  if (!response.ok) throw Object.assign(new Error(result.error ?? `${response.status} ${response.statusText}`), { status: response.status });
  return result;
}

// Runs a change, showing its error rather than failing silently; busy marks what waits for it. refused draws the
// controls as they were: the server sends a snapshot only after a change it took.
export async function act(change, busy, refused) {
  busy?.classList.add('busy');
  try {
    return await change();
  } catch (error) {
    toast(error.message, true);
    refused?.();
    return null;
  } finally {
    busy?.classList.remove('busy');
  }
}

// Draws root's contents again with draw(), then puts the focus back where it was: on the element with the same key,
// keyOf(element), since the one that had it is gone
export function keepFocus(root, keyOf, draw) {
  const focused = document.activeElement;
  const key = focused && focused !== root && root.contains(focused) ? keyOf(focused) : null;
  draw();
  if (key === null || focused.isConnected) return;
  [...root.querySelectorAll('button, input, select, textarea, a[href]')].find(element => keyOf(element) === key)?.focus({ preventScroll: true });
}

let toastTimer;
export function toast(message, error = false) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.toggle('error', error);
  element.hidden = false;
  // In the top layer, and opened again each time, so it lies over a dialog opened since, not dimmed under its backdrop
  if (element.showPopover) {
    element.popover = 'manual';
    if (element.matches(':popover-open')) element.hidePopover();
    element.showPopover();
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (element.matches(':popover-open')) element.hidePopover();
    element.hidden = true;
  }, error ? 7000 : 3000);
}

// The menu's keys on a page: handlers by key (n, p, 1, 2, 3, s, u), called with the event. Keys typed into a field, or
// pressed with Ctrl, Alt or Meta, are the browser's.
export function onKeys(handlers) {
  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
    const target = event.target;
    if (target?.closest?.('input, select, textarea, [contenteditable]')) return;
    const handler = handlers[event.key];
    if (!handler) return;
    event.preventDefault();
    handler(event);
  });
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}

export function stars(rating) {
  if (!rating) return 'Unrated';
  return rating.value ? `Kept ${'★'.repeat(rating.value)}` : 'Skipped';
}

function renderHeader({ status, version }) {
  const { daemon } = status;
  $('#version').textContent = version ? `v${version}` : '';
  const pill = $('#daemon');
  pill.textContent = daemon.running ? `running, pid ${daemon.pid}` : 'stopped';
  pill.className = `pill ${daemon.running ? 'ok' : 'off'}`;
}

// Calls render with every snapshot, after the header has taken it
// The browser reconnects a dropped stream by itself, but gives up for good on an answer that is not one (a 401 from a
// new run of backdrop web, which has a new token): then a request finds out why, showing the toast for a refused
// token, and anything else opens the stream again after a while. A hidden tab closes its stream and opens it again
// when shown (the server sends a snapshot to each new stream): a browser allows six connections to one server, and
// six tabs each holding a stream left none for requests.
export function watchState(render) {
  let events = null;
  let retry = null;
  // At load always, so the page is drawn once whatever the browser says of its visibility then
  const open = ({ always = false } = {}) => {
    clearTimeout(retry);
    if (events || (document.hidden && !always)) return;
    const stream = new EventSource(withToken('/api/events'));
    events = stream;
    stream.addEventListener('state', event => {
      keepToken();
      const snapshot = JSON.parse(event.data);
      renderHeader(snapshot);
      render(snapshot);
    });
    stream.addEventListener('error', () => {
      if (events !== stream) return;
      const closed = stream.readyState === EventSource.CLOSED;
      $('#daemon').textContent = closed ? 'disconnected' : 'reconnecting';
      $('#daemon').className = 'pill';
      if (!closed) return;
      events = null;
      get('/api/state').then(() => open(), error => {
        if (error.status !== 401) retry = setTimeout(() => open(), STREAM_RETRY_MS);
      });
    });
  };
  onToken.add(() => {
    events?.close();
    events = null;
    open();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return open();
    events?.close();
    events = null;
  });
  open({ always: true });
}

// How long a stream the browser gave up on waits before it is opened again
const STREAM_RETRY_MS = 5000;
