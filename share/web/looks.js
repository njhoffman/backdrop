// The Library page's filters by what the items look like (docs/specs/web.md): a slider with two ends per measure, colors put
// together from tones and hues, and conditions typed as --where takes them (src/library/where.js). Each is one condition, a
// text in looks.where, shown as a chip that takes it away; and the analysis in the details dialog.
import { $, toast, get } from './common.js';

let changed = () => {};
let measures = [];
const figure = number => String(Number(number.toPrecision(3)));
const percent = share => `${Math.round(share * 100)}%`;
const comparison = /^([a-z]+)\s*(<=|>=|<|>|=)\s*([\d.]+)(%?)(?:\s*\.\.\s*([\d.]+)(%?))?$/i;

// The ends a condition gives a measure: { name, least, most } (null for none), or null for a color's
function endsOf(text) {
  const match = comparison.exec(text);
  const name = match?.[1].toLowerCase();
  if (!match || !measures.some(measure => measure.name === name)) return null;
  const number = (digits, sign) => (sign ? Number(digits) / 100 : Number(digits));
  const first = number(match[3], match[4] || match[6]);
  if (match[2] === '=') return { name, least: first, most: number(match[5], match[6]) };
  return match[2].startsWith('<') ? { name, least: null, most: first } : { name, least: first, most: null };
}

export const looks = {
  where: [],
  set(where) {
    this.where = [...new Set(where)];
    draw();
  },
  // The facets, once they are here
  offer(facets) {
    measures = facets.measures ?? [];
    drawMeasures();
    drawWords(facets.colors ?? []);
    draw();
  }
};

function change(where) {
  looks.set(where);
  changed();
}

function draw() {
  const list = $('#conditions');
  list.hidden = !looks.where.length;
  list.replaceChildren(...looks.where.map(text => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.textContent = `${text}  ×`;
    button.setAttribute('aria-label', `Remove ${text}`);
    button.addEventListener('click', () => change(looks.where.filter(other => other !== text)));
    item.append(button);
    return item;
  }));
  for (const row of document.querySelectorAll('#measures .measure')) placeEnds(row);
}

// The sliders step through the library, a twentieth of it at a time, not through the numbers: most of them crowd together
function drawMeasures() {
  $('#measures').replaceChildren(...measures.map(({ name, about, spread }) => {
    const row = document.createElement('div');
    row.className = 'measure';
    row.dataset.name = name;
    row.title = about;
    const label = document.createElement('span');
    label.textContent = name;
    const track = document.createElement('div');
    track.className = 'ends';
    for (const end of ['least', 'most']) {
      const input = document.createElement('input');
      Object.assign(input, { type: 'range', min: '0', max: String(spread.length - 1), step: '1', className: end });
      input.setAttribute('aria-label', `${name}, ${end}`);
      input.addEventListener('input', () => {
        const [low, high] = ['least', 'most'].map(each => track.querySelector(`.${each}`));
        // One end stops at the other
        if (Number(low.value) > Number(high.value)) input.value = end === 'least' ? high.value : low.value;
        describe(row);
      });
      input.addEventListener('change', () => apply(row));
      track.append(input);
    }
    const value = document.createElement('output');
    row.append(label, track, value);
    return row;
  }));
}

const inputsOf = row => ['least', 'most'].map(end => row.querySelector(`.${end}`));
const spreadOf = row => measures.find(measure => measure.name === row.dataset.name).spread;

// { least, most } as the slider stands, null at either end of its way
function standing(row) {
  const spread = spreadOf(row);
  const [low, high] = inputsOf(row).map(input => Number(input.value));
  return { least: low > 0 ? spread[low] : null, most: high < spread.length - 1 ? spread[high] : null };
}

function describe(row, { least, most } = standing(row)) {
  row.querySelector('output').textContent = least === null && most === null ? 'any'
    : least === null ? `to ${figure(most)}` : most === null ? `from ${figure(least)}` : `${figure(least)} to ${figure(most)}`;
  row.classList.toggle('set', least !== null || most !== null);
}

function placeEnds(row) {
  const spread = spreadOf(row);
  const ends = looks.where.map(endsOf).filter(each => each?.name === row.dataset.name);
  const least = ends.reduce((found, each) => (each.least === null ? found : Math.max(found ?? -Infinity, each.least)), null);
  const most = ends.reduce((found, each) => (each.most === null ? found : Math.min(found ?? Infinity, each.most)), null);
  const nearest = value => spread.reduce((best, each, index) => (Math.abs(each - value) < Math.abs(spread[best] - value) ? index : best), 0);
  const [low, high] = inputsOf(row);
  low.value = String(least === null ? 0 : nearest(least));
  high.value = String(most === null ? spread.length - 1 : nearest(most));
  describe(row, { least, most });
}

function apply(row) {
  const { name } = row.dataset;
  const { least, most } = standing(row);
  const text = least === null && most === null ? null
    : least === null ? `${name}<=${figure(most)}` : most === null ? `${name}>=${figure(least)}` : `${name}=${figure(least)}..${figure(most)}`;
  change([...looks.where.filter(other => endsOf(other)?.name !== name), ...(text ? [text] : [])]);
}

function dot(color) {
  const mark = document.createElement('span');
  mark.className = 'dot';
  mark.style.background = color;
  return mark;
}

function drawWords(words) {
  const buttons = groups => words.filter(word => groups.includes(word.group)).map(({ name, about, swatch }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'chip';
    button.dataset.word = name;
    button.title = about;
    button.setAttribute('aria-pressed', 'false');
    button.append(...(swatch ? [dot(swatch)] : []), name);
    button.addEventListener('click', () => {
      button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
      onColor();
    });
    return button;
  });
  $('#tones').replaceChildren(...buttons(['tone']));
  $('#hues').replaceChildren(...buttons(['hue', 'mix', 'neutral']));
  onColor();
}

// Every tone picked with every color picked, as dark blue + dark green; grays have no tone, so they stand alone
function colorText() {
  const pressed = selector => [...document.querySelectorAll(`${selector} [aria-pressed="true"]`)].map(button => button.dataset.word);
  const tones = pressed('#tones');
  const hues = pressed('#hues');
  const gray = hues.filter(name => ['black', 'gray', 'white'].includes(name));
  const colors = hues.filter(name => !gray.includes(name));
  const mixed = tones.length && colors.length ? tones.flatMap(tone => colors.map(color => `${tone} ${color}`)) : [...tones, ...colors];
  return [...mixed, ...gray].join(' + ');
}

function onColor() {
  const share = $('#color-share').value;
  const text = colorText();
  $('#color-share-value').textContent = `${share}%`;
  $('#add-color').disabled = !text;
  $('#add-color').textContent = text ? `Add ${text}>=${share}%` : 'Pick a tone or a color';
}

export function bindLooks(load) {
  changed = load;
  $('#color-share').addEventListener('input', onColor);
  $('#add-color').addEventListener('click', () => {
    const text = `${colorText()}>=${$('#color-share').value}%`;
    for (const button of document.querySelectorAll('#color-picker [aria-pressed="true"]')) button.setAttribute('aria-pressed', 'false');
    onColor();
    change([...looks.where, text]);
  });
  $('#typed-condition').addEventListener('submit', async event => {
    event.preventDefault();
    const input = event.target.elements.condition;
    const text = input.value.trim();
    if (!text) return;
    // Asked first, so that one the server does not take never stands among the filters
    try {
      await get(`/api/media?per_page=1&where=${encodeURIComponent(text)}`);
    } catch (error) {
      toast(error.message, true);
      return;
    }
    input.value = '';
    change([...looks.where, text]);
  });
}

// The details dialog: how much of the picture each color covers, as one bar, its looks, and a bar per measure, filled as far
// as most wallpapers go (item.analysis, LibraryService.item; a list's copy of the item has none yet)
export function drawAnalysis(section, item) {
  const { analysis } = item;
  section.querySelector('.analysis-none').hidden = analysis !== null;
  const bar = section.querySelector('.analysis-shares');
  const list = section.querySelector('.analysis-bars');
  if (!analysis) {
    bar.replaceChildren();
    list.replaceChildren();
    return;
  }
  const strip = document.createElement('div');
  strip.className = 'strip';
  strip.append(...analysis.shares.map(({ name, share, swatch }) => {
    const part = document.createElement('span');
    part.style.background = swatch;
    part.style.flexGrow = String(share);
    part.title = `${name} ${percent(share)}`;
    return part;
  }));
  const words = document.createElement('div');
  words.className = 'chips shares';
  words.append(...analysis.shares.map(({ name, share, swatch }) => {
    const word = document.createElement('span');
    word.append(dot(swatch), `${name} ${percent(share)}`);
    return word;
  }), ...(item.measured?.colors.length ? [Object.assign(document.createElement('span'), { className: 'main-colors', title: 'Its main colors' })] : []));
  words.querySelector('.main-colors')?.append('main', ...item.measured.colors.map(dot));
  if (analysis.looks.length) words.append(Object.assign(document.createElement('span'), { textContent: `looks ${analysis.looks.join(', ')}` }));
  bar.replaceChildren(...(analysis.shares.length ? [strip] : []), words);
  list.replaceChildren(...analysis.bars.flatMap(({ name, about, value, fill }) => {
    const term = Object.assign(document.createElement('dt'), { textContent: name, title: about });
    const line = document.createElement('dd');
    const meter = Object.assign(document.createElement('meter'), { min: 0, max: 1, value: fill, title: about });
    meter.setAttribute('aria-label', name);
    line.append(meter, Object.assign(document.createElement('span'), { textContent: figure(value) }));
    return [term, line];
  }));
}
