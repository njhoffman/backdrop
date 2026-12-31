// The Search page (docs/specs/web.md): searches a source as `backdrop search-videos` and `search-images` do, saving the
// results; the ones picked are downloaded in the background, one download at a time, its progress shown here. The
// downloads land in the library as new items, as `backdrop download` leaves them.
import { $, act, formatTime, get, post, toast, watchState, withToken } from './common.js';

let results = [];
// The newest search: an earlier one's answer that comes later is dropped
let latest = 0;
// While a download runs, its progress is read every second
let polling = null;

function meta(item) {
  const parts = [item.kind, `${item.width}x${item.height}`];
  if (item.kind !== 'image' && Number.isFinite(item.duration)) parts.push(formatTime(item.duration));
  if (item.author) parts.push(item.author);
  if (item.downloaded) parts.push('in the library');
  else if (item.status === 'skipped') parts.push('skipped before');
  return parts.join(' · ');
}

// Only a result still waiting can be picked: one downloaded or skipped before is shown, not offered again
const waiting = item => !item.downloaded && item.status === 'new';

// keep: ids left ticked, for those still waiting
function render(keep = []) {
  const template = $('#result');
  $('#results').replaceChildren(...results.map(item => {
    const tile = template.content.firstElementChild.cloneNode(true);
    const image = tile.querySelector('img');
    if (item.preview) image.src = withToken(item.preview);
    else image.removeAttribute('src');
    tile.querySelector('.result-name').textContent = `#${item.id}`;
    tile.querySelector('.tile-meta').textContent = meta(item);
    const pick = tile.querySelector('.pick');
    pick.value = String(item.id);
    pick.disabled = !waiting(item);
    pick.checked = !pick.disabled && keep.includes(item.id);
    pick.addEventListener('change', () => updateButtons());
    return tile;
  }));
  updateButtons();
}

function picked() {
  return [...document.querySelectorAll('#results .pick:checked')].map(box => Number(box.value));
}

function updateButtons(running = Boolean(polling)) {
  const count = picked().length;
  $('#download').disabled = running || !count;
  $('#download').textContent = count ? `Download ${count}` : 'Download selected';
  $('#select-all').disabled = running || !results.some(waiting);
}

async function search(event) {
  event.preventDefault();
  const form = $('#search');
  const body = { kind: form.elements.kind.value, query: form.elements.query.value.trim(), max_pages: Number(form.elements.max_pages.value) };
  if (form.elements.orientation.value) body.orientation = form.elements.orientation.value;
  if (!body.query) return;
  const ticket = ++latest;
  const result = await act(() => post('/api/search', body), $('#results'));
  if (!result || ticket !== latest) return;
  const { summary } = result;
  results = result.results;
  render();
  $('#summary').textContent = !summary?.searchId
    ? `Nothing found for "${body.query}"${summary?.rateLimited ? ' (rate limited)' : ''}`
    : `${summary.added} new, ${summary.updated} seen before, ${summary.filtered} too small or short (${summary.fetched} results, ${summary.pages} pages)`;
  $('#summary').dataset.search = summary?.searchId ?? '';
}

function showProgress(job) {
  const progress = $('#progress');
  progress.hidden = !job;
  if (!job) return;
  if (job.running) {
    const current = job.current ? ` (#${job.current.id}${job.current.size ? `, ${Math.round(100 * job.current.received / job.current.size)}%` : ''})` : '';
    progress.textContent = `Downloading ${job.done} of ${job.total}${current}`;
    return;
  }
  if (job.error) {
    progress.textContent = `Download failed: ${job.error}`;
    return;
  }
  const { summary } = job;
  const failed = summary.errors?.length ? `; failed: ${summary.errors.map(({ id, error }) => `#${id} ${error}`).join(', ')}` : '';
  progress.textContent = `Downloaded ${summary.downloaded.length} of ${job.total}${summary.duplicates.length ? `, ${summary.duplicates.length} duplicates` : ''}${failed}`;
}

// Polls in a row that may fail (a busy server, a moment without the network) before the page stops following the
// download: one failure would hide the progress and offer Download again while the job runs on
const MAX_MISSED_POLLS = 5;
let missed = 0;

async function poll() {
  let status;
  try {
    status = await get('/api/downloads');
    missed = 0;
  } catch (error) {
    if (++missed < MAX_MISSED_POLLS) return;
    missed = 0;
    toast(error.message, true);
    status = null;
  }
  const job = status?.job ?? null;
  showProgress(job);
  if (job?.running) return;
  clearInterval(polling);
  polling = null;
  updateButtons(false);
  // The results again, now that some are in the library
  const id = $('#summary').dataset.search;
  if (job && id) {
    const again = await act(() => get(`/api/search/${id}`));
    // Unless another search's results came meanwhile
    if (again && $('#summary').dataset.search === id) {
      results = again.results;
      // Picked for the next batch while this one ran
      render(picked());
    }
  }
}

function watchDownload() {
  if (polling) return;
  updateButtons(true);
  polling = setInterval(poll, 1000);
}

function download() {
  const ids = picked();
  if (!ids.length) return;
  act(async () => {
    const { job } = await post('/api/downloads', { ids });
    showProgress(job);
    // Ticks from here on are for the next batch
    for (const box of document.querySelectorAll('#results .pick:checked')) if (ids.includes(Number(box.value))) box.checked = false;
    toast(`Downloading ${ids.length}`);
    watchDownload();
  });
}

$('#search').addEventListener('submit', search);
$('#download').addEventListener('click', download);
$('#select-all').addEventListener('click', () => {
  for (const box of document.querySelectorAll('#results .pick:not(:disabled)')) box.checked = true;
  updateButtons();
});
watchState(() => {});
// A download started earlier (this page was reloaded, or another tab started it) shows its progress
const status = await act(() => get('/api/downloads'));
if (status?.job) {
  showProgress(status.job);
  if (status.job.running) watchDownload();
}
