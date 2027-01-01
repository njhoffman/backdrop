// The Visualizer page (docs/specs/web.md): the visualizer on or off, its preset, and per instance the settings the rofi
// menu changes, sent to the daemon as live changes (kept until it restarts) and saved as a preset on request. The view
// is read again from /api/visualizer whenever the daemon's state changes.
import { $, act, get, keepFocus, post, request, toast, watchState, withToken } from './common.js';

let view = null;
const cards = new Map();

// The changes one setting makes, as the menu sends them (src/commands/MenuCommand.js)
function changesFor(setting, value, look) {
  switch (setting) {
    case 'module': return { module: value };
    case 'amplify': return { [look.module]: { amplify: Number(value) } };
    case 'opacity': return { opacity: Number(value) };
    case 'anchor': return { placement: { anchor: value } };
    case 'now': return { sleeve: { now: value } };
    case 'now_position': return { sleeve: { now_position: value } };
    case 'lyrics_align': return { sleeve: { lyrics_align: value } };
    case 'cover': return { sleeve: { cover: value } };
    case 'fps': return { projectm: { fps: Number(value) } };
    case 'preset_duration': return { projectm: { preset_duration: Number(value) } };
    case 'transparency':
    case 'tint':
    case 'scale':
    case 'blend': return { projectm: { [setting]: Number(value) } };
    case 'traits': return { projectm: { traits: value === 'any' ? [] : value.split(', ') } };
    case 'match_colors': return { projectm: { match_colors: value === 'matching' } };
    case 'pointer': return { projectm: { pointer: value } };
    case 'source': return { palette: value === 'wallpaper' ? { source: 'wallpaper', pick: look.palette.pick } : { source: 'config' } };
    case 'pick': return { palette: { source: 'wallpaper', pick: value } };
    default: throw new Error(`Unknown setting ${setting}`);
  }
}

function colorChanges(colors, look) {
  // A color style's palette would cover them
  const style = look.palette.colors ? { colors: null, mode: null } : {};
  return { palette: { source: 'config', ...style }, [look.module]: { [look.colorOption]: look.colors.length === 2 ? colors : colors[0] } };
}

// #rrggbb for an <input type="color">, from #rrggbb or #rrggbbaa
function inputColor(value) {
  return /^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7) : '#000000';
}

function options(select, values, current) {
  if ([...select.options].map(option => option.value).join('\n') !== values.join('\n')) select.replaceChildren(...values.map(value => new Option(value, value)));
  select.value = current;
}

async function change(instance, changes, busy) {
  const result = await act(() => post('/api/visualizer/live', { instance, changes }), busy, () => redraw(instance));
  if (result) render(result.visualizer, instance);
}

// After a refused change: the controls as the last view has them, instance's card even while it has the focus
function redraw(instance = null) {
  if (view) render(view, instance);
}

// Cards not drawn for the last state, since a control in them had the focus
const stale = new Set();

// changed: the instance whose own change next answers, drawn whatever has the focus
function render(next, changed = null) {
  view = next;
  $('#stopped').hidden = next.running;
  const error = $('#error');
  error.hidden = !next.error;
  error.querySelector('p').textContent = next.error ? `The visualizer is off: ${next.error}` : '';
  const enabled = $('#enabled');
  enabled.checked = next.enabled;
  enabled.disabled = !next.running;

  const preset = $('#preset');
  preset.replaceChildren(new Option('None', ''), ...byGroup(next.presets).map(([title, group]) => {
    const options = document.createElement('optgroup');
    options.label = title;
    options.append(...group.map(({ name, source }) => new Option(`${name} (${source})`, name)));
    return options;
  }));
  preset.value = next.preset ?? '';
  preset.disabled = !next.running;
  const background = $('#background');
  background.replaceChildren(new Option('As each preset', ''), ...next.background.names.map(({ name, about }) => Object.assign(new Option(name, name), { title: about })));
  background.value = next.background.picked ?? '';
  background.disabled = !next.running;
  renderGallery(next);
  $('#reset').disabled = !next.running || !next.changed;
  // Only presets the config saves can go, and not the one in use
  const deletable = next.presets.filter(({ name, source }) => source.startsWith('config') && name !== next.preset);
  const choice = $('#delete-preset');
  const chosen = choice.value;
  choice.replaceChildren(...deletable.map(({ name, source }) => new Option(source === 'config' ? name : `${name} (back to built in)`, name)));
  if (deletable.some(({ name }) => name === chosen)) choice.value = chosen;
  $('#delete-field').hidden = !deletable.length;
  $('#save').querySelector('button').disabled = !next.running;
  $('#changed').textContent = next.changed ? 'Changed here or in the menu until the daemon restarts' : '';

  // A control being changed is left alone, so a drag is not reset under the pointer; a clicked button, which keeps
  // the focus too, is not
  const focused = document.activeElement;
  const editing = focused?.matches?.('input, select, textarea') ? focused.closest('.instance') : null;
  const seen = new Set();
  for (const instance of next.instances) {
    seen.add(instance.name);
    const card = cards.get(instance.name) ?? addCard(instance.name);
    if (card !== editing || instance.name === changed) {
      stale.delete(card);
      renderCard(card, instance, next);
    } else {
      stale.add(card);
    }
  }
  for (const [name, card] of cards) {
    if (seen.has(name)) continue;
    card.remove();
    cards.delete(name);
  }
}

function addCard(name) {
  const card = $('#instance-card').content.firstElementChild.cloneNode(true);
  card.dataset.instance = name;
  for (const radio of card.querySelectorAll('input[type="radio"]')) radio.name = `source-${name}`;
  bindCard(card);
  // Drawn once the focus leaves it for another part of the page
  card.addEventListener('focusout', event => {
    if (stale.has(card) && !card.contains(event.relatedTarget)) setTimeout(() => view && render(view));
  });
  $('#instances').append(card);
  cards.set(name, card);
  return card;
}

function renderCard(card, { name, look, changed, sent, yaml, fields = null, projectm: shown = null }, { choices, running }) {
  const sleeve = look.engine === 'sleeve';
  const projectm = look.engine === 'projectm';
  card.classList.toggle('sleeve', sleeve);
  card.classList.toggle('projectm', projectm);
  card.classList.toggle('glava', !sleeve && !projectm);
  card.querySelector('.instance-name').textContent = name;
  card.querySelector('.instance-engine').textContent = sleeve ? 'sleeve' : projectm ? 'projectM' : look.module;
  card.querySelector('.instance-changed').hidden = !changed;
  const field = setting => card.querySelector(`[data-setting="${setting}"]`);
  if (!sleeve && !projectm) options(field('module'), choices.modules, look.module);
  field('amplify').value = String(look.amplify ?? '');
  if (projectm) {
    field('fps').value = String(look.projectm.fps);
    field('preset_duration').value = String(look.projectm.preset_duration);
    // milkglass 0.3's
    for (const setting of ['transparency', 'tint', 'blend']) {
      field(setting).value = String(look.projectm[setting]);
      field(setting).closest('label').hidden = !shown?.[0]?.looks;
    }
    // milkglass 0.4's
    field('scale').value = String(look.projectm.scale);
    field('scale').closest('label').hidden = !shown?.[0]?.scales;
    // milkglass 0.6's
    const traits = look.projectm.traits.join(', ') || 'any';
    options(field('traits'), [...new Set(['any', ...choices.traits.flatMap(trait => [trait, `-${trait}`]), traits])], traits);
    options(field('match_colors'), ['any', 'matching'], look.projectm.match_colors ? 'matching' : 'any');
    options(field('pointer'), ['ripple', 'off'], look.projectm.pointer);
    for (const setting of ['traits', 'match_colors', 'pointer']) field(setting).closest('label').hidden = !shown?.[0]?.deals;
  }
  if (sleeve) {
    options(field('now'), choices.sleeve.now, look.sleeve.now);
    options(field('now_position'), choices.sleeve.positions, look.sleeve.now_position);
    options(field('lyrics_align'), choices.sleeve.aligns, look.sleeve.lyrics_align);
    // Only where the background is the cover: a veil or a see-through page shows none
    field('cover').closest('label').hidden = !/^cover(@|$)/.test(String(look.sleeve.background ?? ''));
    options(field('cover'), choices.sleeve.covers, look.sleeve.cover ?? '');
  }
  renderProjectm(card, projectm ? shown : null);
  field('opacity').value = String(look.opacity);
  card.querySelector('.opacity-value').textContent = String(look.opacity);
  options(field('anchor'), choices.anchors, look.anchor);

  const wallpaper = look.palette.source === 'wallpaper';
  for (const radio of card.querySelectorAll('[data-setting="source"]')) radio.checked = radio.value === (wallpaper ? 'wallpaper' : 'config');
  options(field('pick'), choices.picks, look.palette.pick);
  field('pick').hidden = !wallpaper;
  const fixed = card.querySelector('.fixed-colors');
  fixed.hidden = wallpaper;
  const inputs = card.querySelector('.color-inputs');
  const colors = look.colors.map((color, index) => {
    const input = document.createElement('input');
    input.type = 'color';
    input.value = inputColor(color);
    input.dataset.index = String(index);
    input.setAttribute('aria-label', look.colors.length === 2 ? (index ? 'Top color' : 'Base color') : 'Color');
    return input;
  });
  keepFocus(inputs, element => element.dataset.index, () => inputs.replaceChildren(...colors));
  const swatches = card.querySelector('.swatches');
  const buttons = Object.entries(choices.swatches).map(([swatch, pair]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'swatch';
    button.title = swatch;
    button.dataset.swatch = swatch;
    for (const color of look.colors.length === 2 ? pair : [pair[1]]) {
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.style.background = color;
      button.append(dot);
    }
    button.append(swatch);
    return button;
  });
  keepFocus(swatches, element => element.dataset.swatch, () => swatches.replaceChildren(...buttons));
  card.querySelector('.yaml-settings').textContent = yaml.settings || '(defaults only)';
  card.querySelector('.yaml-changes').value = yaml.live;
  card.querySelector('.sent').textContent = sent ? `Last sent: ${Object.values(sent).map(color => color.slice(0, 7)).join(' to ')}` : '';
  // The sleeve fields' own state comes from renderFields alone, which also disables what the installed sleeve lacks
  for (const control of card.querySelectorAll('select, input, button')) {
    if (!control.closest('.style-fields')) control.disabled = !running;
  }
  renderFields(card, fields, sleeve ? choices.sleeve.groups ?? [] : [...new Set((fields ?? []).map(item => item.group))], running);
}

// A running milkglass's presets: next, previous and staying on one for every monitor, and each monitor's preset with
// its rating (milkglass 0.2)
function renderProjectm(card, shown) {
  const box = card.querySelector('.projectm-presets');
  box.hidden = !shown;
  const button = (text, request, { pressed, label } = {}) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.textContent = text;
    item.dataset.projectm = JSON.stringify(request);
    if (pressed !== undefined) item.setAttribute('aria-pressed', String(pressed));
    if (label) item.setAttribute('aria-label', label);
    return item;
  };
  const row = (...items) => {
    const line = document.createElement('div');
    line.className = 'actions';
    line.append(...items);
    return line;
  };
  // A button by its row and name, which stay as what it asks for changes (stay on a preset, let it go)
  const keyOf = element => `${[...box.children].indexOf(element.parentElement)} ${element.textContent}`;
  const rows = shown ? [
    row(button('Previous preset', { command: 'previous' }), button('Next preset', { command: 'next' }),
      button('Stay on preset', { command: shown[0].locked ? 'unlock' : 'lock' }, { pressed: shown[0].locked }),
      ...(shown[0].undo ? [button('Undo rating', { command: 'undo' })] : []),
      ...(shown.some(item => item.retries) ? [button('Deal slow ones again', { command: 'retry-slow' })] : [])),
    ...shown.map(({ monitor, preset, file, rating, problem }) => {
      const name = document.createElement('span');
      name.className = 'projectm-name';
      name.textContent = `${monitor}: ${preset ?? 'no preset yet'}${problem ? ` (${problem})` : ''}`;
      return row(name, ...(file && rating !== undefined ? [
        ...[1, 2, 3].map(stars => button('\u2605'.repeat(stars), { command: 'rate', rating: rating === stars ? null : stars, monitor, file }, { pressed: rating === stars, label: `Rate ${stars}` })),
        button('Skip for good', { command: 'rate', rating: 0, monitor, file })
      ] : []));
    })
  ] : [];
  keepFocus(box, keyOf, () => box.replaceChildren(...rows));
}

// An instance's fields in their groups, each a select of its choices; a group's open state survives a render. A
// field the installed sleeve does not take, or that waits on another (a halo size with no halo), is disabled, saying why.
function renderFields(card, fields, groups, running) {
  const box = card.querySelector('.style-fields');
  box.hidden = !fields;
  if (!fields) return;
  // Another module's groups go with it
  for (const details of box.querySelectorAll('details')) if (!groups.includes(details.dataset.group)) details.remove();
  for (const group of groups) {
    let details = box.querySelector(`details[data-group="${group}"]`);
    if (!details) {
      details = document.createElement('details');
      details.dataset.group = group;
      const summary = document.createElement('summary');
      summary.textContent = `${group[0].toUpperCase()}${group.slice(1)}`;
      const grid = document.createElement('div');
      grid.className = 'settings';
      details.append(summary, grid);
      box.append(details);
    }
    const labels = fields.filter(item => item.group === group).map(item => {
      const label = document.createElement('label');
      if (item.about) label.title = item.about;
      const select = document.createElement('select');
      select.dataset.field = item.id;
      // A value no choice names shows as itself and sends nothing
      select.append(...item.choices.map(choice => Object.assign(new Option(choice.name, choice.name), choice.title ? { title: choice.title } : {})));
      select.value = item.current;
      select.disabled = !running || Boolean(item.disabled);
      label.append(`${item.label} `, select);
      if (item.disabled) {
        const note = document.createElement('span');
        note.className = 'muted small';
        note.textContent = item.disabled;
        label.append(note);
      }
      return label;
    });
    const grid = details.querySelector('.settings');
    keepFocus(grid, element => element.dataset.field, () => grid.replaceChildren(...labels));
  }
}

function lookOf(card) {
  return view.instances.find(instance => instance.name === card.dataset.instance).look;
}

function bindCard(card) {
  const instance = () => card.dataset.instance;
  card.addEventListener('change', event => {
    const target = event.target;
    if (target.type === 'color') {
      const colors = [...card.querySelectorAll('.color-inputs input')].map(input => input.value);
      change(instance(), colorChanges(colors, lookOf(card)), card);
      return;
    }
    if (target.dataset.field) {
      const item = view.instances.find(entry => entry.name === instance()).fields.find(entry => entry.id === target.dataset.field);
      const choice = item?.choices.find(entry => entry.name === target.value);
      if (choice?.styles) {
        act(async () => {
          const result = await post('/api/visualizer/styles', choice.styles);
          render(result.visualizer);
          toast(`${item.label}: ${choice.name}, for every preset`);
        }, card);
        return;
      }
      if (choice?.changes) change(instance(), choice.changes, card);
      return;
    }
    const { setting } = target.dataset;
    if (!setting) return;
    change(instance(), changesFor(setting, target.value, lookOf(card)), card);
  });
  card.querySelector('[data-setting="opacity"]').addEventListener('input', event => {
    card.querySelector('.opacity-value').textContent = event.target.value;
  });
  card.querySelector('.apply-yaml').addEventListener('click', () => act(async () => {
    const result = await post('/api/visualizer/live', { instance: instance(), yaml: card.querySelector('.yaml-changes').value });
    render(result.visualizer);
    toast(`Changed ${instance()} until the daemon restarts`);
  }, card));
  card.querySelector('.projectm-presets').addEventListener('click', event => {
    const button = event.target.closest('[data-projectm]');
    if (!button) return;
    // The answer comes before milkglass's own, which the next snapshot brings
    act(async () => {
      render((await post('/api/visualizer/projectm', { instance: instance(), ...JSON.parse(button.dataset.projectm) })).visualizer);
    }, card);
  });
  card.querySelector('.swatches').addEventListener('click', event => {
    const button = event.target.closest('[data-swatch]');
    if (!button) return;
    const look = lookOf(card);
    const pair = view.choices.swatches[button.dataset.swatch];
    change(instance(), colorChanges(look.colors.length === 2 ? pair : [pair[1]], look), card);
  });
}

// One card per preset (and none): its screenshot or a stand-in, name, and description or summary; the one in force is
// pressed, and a click switches to another
function presetCard({ name, description, details = [], summary, animation = null, screenshot }, next) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'preset-card';
  card.dataset.preset = name ?? '';
  card.setAttribute('aria-pressed', String((name ?? null) === (next.preset ?? null)));
  card.disabled = !next.running;
  const picture = document.createElement('div');
  picture.className = 'preset-shot';
  if (screenshot) {
    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.src = withToken(`/visualizer-shots/${encodeURIComponent(name)}.jpg?v=${screenshot}`);
    picture.append(image);
  } else {
    picture.textContent = name === null ? 'the section\'s own look' : 'no screenshot yet';
  }
  const title = document.createElement('strong');
  title.textContent = name ?? 'none';
  const text = document.createElement('span');
  text.className = 'muted small';
  text.textContent = description ?? summary ?? '';
  card.append(picture, title, text);
  // The rest on hover: the summary when the description shows, how its cover moves, and its notes
  const more = [description ? summary : null, animation, ...details].filter(Boolean);
  if (more.length) card.title = more.join('\n\n');
  return card;
}

// The presets by layout, as the service sorts them, each group under its heading
function byGroup(presets) {
  const groups = Map.groupBy(presets, ({ layout }) => `${layout[0].toUpperCase()}${layout.slice(1)}`);
  return [...groups];
}

function galleryTitle(title, count) {
  const heading = document.createElement('h3');
  heading.textContent = `${title} (${count})`;
  return heading;
}

function renderGallery(next) {
  const none = { name: null, description: 'No preset: the visualizer section as the config file sets it', summary: next.none?.summary ?? null, screenshot: null };
  const shown = [presetCard(none, next), ...byGroup(next.presets).flatMap(([title, group]) => [galleryTitle(title, group.length), ...group.map(preset => presetCard(preset, next))])];
  keepFocus($('#gallery'), element => element.dataset.preset, () => $('#gallery').replaceChildren(...shown));
}

function bindPage() {
  $('#gallery').addEventListener('click', event => {
    const card = event.target.closest('.preset-card');
    if (!card || card.getAttribute('aria-pressed') === 'true') return;
    act(async () => {
      render((await post('/api/visualizer/preset', { name: card.dataset.preset || null })).visualizer);
    }, card);
  });
  $('#enabled').addEventListener('change', event => act(async () => {
    render((await post('/api/visualizer/enabled', { on: event.target.checked })).visualizer);
  }, null, redraw));
  $('#preset').addEventListener('change', event => act(async () => {
    render((await post('/api/visualizer/preset', { name: event.target.value || null })).visualizer);
  }, null, redraw));
  $('#background').addEventListener('change', event => act(async () => {
    render((await post('/api/visualizer/background', { name: event.target.value || null })).visualizer);
  }, null, redraw));
  $('#reset').addEventListener('click', () => act(async () => {
    render((await request('DELETE', '/api/visualizer/live')).visualizer);
    toast('Changes dropped');
  }));
  $('#delete').addEventListener('click', () => {
    const name = $('#delete-preset').value;
    if (!name || !window.confirm(`Delete the preset ${name} from the config file?`)) return;
    act(async () => {
      render((await request('DELETE', `/api/visualizer/presets/${encodeURIComponent(name)}`)).visualizer);
      toast(`Deleted ${name}`);
    });
  });
  $('#save').addEventListener('submit', event => {
    event.preventDefault();
    const name = event.target.elements.name.value.trim();
    act(async () => {
      let result;
      try {
        result = await post(`/api/visualizer/presets/${encodeURIComponent(name)}`, {});
      } catch (error) {
        if (!/exists/.test(error.message) || !window.confirm(`Replace the preset ${name}?`)) throw error;
        result = await post(`/api/visualizer/presets/${encodeURIComponent(name)}`, { replace: true });
      }
      render(result.visualizer);
      event.target.reset();
      toast(`Saved as visualizer.presets.${name}, and now in use`);
    });
  });
}

// Every snapshot can mean a change made elsewhere (the menu, `backdrop visualizer preset`); read the view again,
// one request at a time
let pending = null;
function refresh() {
  clearTimeout(pending);
  pending = setTimeout(async () => {
    const next = await act(() => get('/api/visualizer'));
    if (next) render(next);
  }, 150);
}

bindPage();
// Read at once rather than after the first snapshot, so the page does not start empty
act(() => get('/api/visualizer')).then(next => next && render(next));
watchState(refresh);
