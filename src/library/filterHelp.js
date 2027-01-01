// The help of what the filters take (--tag look:NAME, --where): a page for each built-in look, measure and color word (backdrop help
// look:dark, brightness, teal), the Filters section of backdrop --help and the man page's. Made from looks.js, where.js and colors.js, so a
// look, measure or word added there is in the help, the man page and the completions; only the examples of the measures are here.
import { COLOR_WORDS } from './colors.js';
import { LOOKS, LOOK_PREFIX } from './looks.js';
import { MEASURES, SOME } from './where.js';

// [condition, what it finds] for each measure
export const MEASURE_EXAMPLES = {
  brightness: [['brightness<0.25', 'Dark pictures'], ['brightness=0.3..0.5', 'Neither dark nor bright ones']],
  contrast: [['contrast<0.25', 'Soft pictures, their lights and darks close together']],
  dark: [['dark>50%', 'More than half of it nearly black']],
  color: [['color<0.08', 'Gray pictures, or nearly'], ['color>0.3', 'Strong or varied colors']],
  detail: [['detail<0.025', 'Plain pictures, easy to read text over']],
  symmetry: [['symmetry>0.65', 'The left side much as the right']],
  motion: [['motion<0.0015', 'Videos that hardly move'], ['motion=0.002..0.01', 'Videos that move a little']],
  jerk: [['jerk<0.05', 'Videos that move evenly']],
  flashes: [['flashes<1', 'Videos that flash less than once a second, or never']]
};

// Conditions joining more than one thing, for the completions beside each look's and measure's
export const MIXED_EXAMPLES = [
  ['dark blue>30%', 'Dark blue on more than 30% of it'],
  ['dark blue + dark green>30%', 'The two together on more than 30% of it'],
  ['neon pink', 'Neon pink on a fifth of it or more']
];

const quoted = text => (/^[\w:.%=-]+$/.test(text) ? text : `"${text}"`);
const next = condition => `backdrop next --where ${quoted(condition)}`;
const conditionsText = where => where.map(text => `"${text}"`).join(' and ');

function lookPage(name) {
  const { about, where } = LOOKS[name];
  const tag = `${LOOK_PREFIX}${name}`;
  return {
    summary: about,
    usage: [`backdrop playlist --tag ${tag}`, `backdrop next --tag ${tag}`, `backdrop list-videos --tag ${tag}`],
    description: `A named look: the tag of every measured item with ${conditionsText(where)}. It goes wherever a tag does, together with other tags, and a look of the same name under library.looks in the config takes its place.`,
    examples: [[`backdrop playlist --tag ${tag}`, `Play only these: ${about.charAt(0).toLowerCase()}${about.slice(1)}`], [`backdrop next --tag ${tag}`, 'Jump to one; later nexts keep the filter'],
      [`backdrop playlist ${where.map(text => `--where ${quoted(text)}`).join(' ')}`, 'The same as conditions, to change the numbers']]
  };
}

// A word can be a measure and a color (dark): one page says both
function conditionPage(word) {
  const measure = MEASURES[word];
  const color = COLOR_WORDS[word];
  const among = measure ? `${word} COLOR` : word;
  const summaries = [measure?.about, color?.about].filter(Boolean);
  const examples = [...(measure ? MEASURE_EXAMPLES[word] : [])];
  if (color) {
    // A word that is a measure too is the color only beside another (dark blue)
    if (!measure) examples.push([`${word}>30%`, `${color.about} on more than 30% of it`]);
    if (color.group === 'hue') examples.push([`dark ${word}>20%`, 'Only the dark ones, on more than a fifth of it'], [`${word} + gray>50%`, 'The two together on more than half of it']);
    else if (color.group === 'tone' && !color.hues) examples.push([`${word} blue>20%`, `With a hue: ${word} blue`]);
  }
  return {
    summary: summaries.join('; '),
    usage: [...(measure ? [`backdrop next --where="${word}<N"`, `backdrop next --where="${word}=A..B"`] : []), ...(color ? [`backdrop next --where="${among}>N%"`] : [])],
    description: [
      measure ? `A measure of what an item looks like, compared with <, <=, >, >= or = and a range. ${measure.about}.` : '',
      color ? `${measure ? 'Beside another color word, a color' : 'A color word'}: how much of the picture it covers, at least ${SOME * 100}% when no amount is given. ${color.about}. Words together narrow it (dark blue), + adds colors up.` : '',
      'Several conditions must all hold.'
    ].filter(Boolean).join(' '),
    examples: examples.slice(0, 4).map(([condition, text]) => [next(condition), text])
  };
}

// Every word with a page here: look:NAME, the measures and the color words
export const filterWords = () => [...Object.keys(LOOKS).map(name => `${LOOK_PREFIX}${name}`), ...new Set([...Object.keys(MEASURES), ...Object.keys(COLOR_WORDS)])];

// The page of one, { summary, usage, description, examples }, or null. A condition gives the page of its first word (brightness<0.3,
// dark blue>30%), since the completions offer whole ones
export function filterPage(text) {
  const look = text.startsWith(LOOK_PREFIX) ? text.slice(LOOK_PREFIX.length) : null;
  if (look !== null) return Object.hasOwn(LOOKS, look) ? { name: text, ...lookPage(look) } : null;
  const bare = Object.hasOwn(MEASURES, text) || Object.hasOwn(COLOR_WORDS, text);
  const word = bare ? text : /^([a-z]+)( [a-z]+)*\s*([<>=+]|$)/.exec(text)?.[1];
  if (!word || !(Object.hasOwn(MEASURES, word) || Object.hasOwn(COLOR_WORDS, word))) return null;
  return { name: word, ...conditionPage(word) };
}

// What --where completes, [text, summary]: the starts of a condition, then whole ones
export function conditionStarts() {
  return [
    ...Object.entries(MEASURES).flatMap(([name, { about }]) => [[`${name}<`, `${about}: less than`], [`${name}>`, `${about}: more than`]]),
    ...Object.entries(COLOR_WORDS).filter(([name]) => !Object.hasOwn(MEASURES, name)).map(([name, { about }]) => [name, `Color: ${about}`])
  ];
}
export function conditionExamples() {
  const all = [...MIXED_EXAMPLES, ...Object.values(LOOKS).flatMap(({ about, where }) => (where.length === 1 ? [[where[0], about]] : [])), ...Object.values(MEASURE_EXAMPLES).flat()];
  return [...new Map(all.reverse())].reverse();
}

const colorsIn = groups => Object.keys(COLOR_WORDS).filter(name => groups.includes(COLOR_WORDS[name].group)).join(', ');

// The Filters section of backdrop --help, [term, text]
export const filterRows = () => [
  ['--tag=TAG...', 'Items with all of these tags (backdrop tags lists them)'],
  ['--tag=look:NAME', `Items with a named look: ${Object.keys(LOOKS).join(', ')}, or your own under library.looks`],
  ['--where=MEASURE<N', `Items by a number, with <, <=, >, >= or =A..B: ${Object.keys(MEASURES).join(', ')}`],
  ['--where=COLOR>N%', `Items by how much of the picture a color covers: ${colorsIn(['hue', 'mix', 'neutral'])}; with a tone before it (${colorsIn(['tone'])}) or alone; + adds colors up`],
  ['--query=QUERY...', 'Items a search with one of these queries found'],
  ['--keywords=WORD...', 'Items with all of these words in their searches, tags or file name']
];
export const FILTER_NOTE = 'For next, menu, playlist, pending, download and the lists (--where not for pending and download). An item must pass every filter given. backdrop help look:dark, brightness or teal says more of one.';

// Whole commands, for the man page
export const FILTER_EXAMPLES = [
  ['backdrop playlist --tag look:quiet look:cool', 'Play what is dark and plain, in cool colors'],
  ['backdrop playlist --tag look:calm --where "blue>30%"', 'Videos that hardly move, more than 30% of the picture blue'],
  ['backdrop next --where "brightness<0.3" "motion<0.005"', 'Jump to something dark and slow'],
  ['backdrop playlist --where "dark blue + dark green>30%" --save "deep forest"', 'Save a playlist of pictures with much dark blue and green'],
  ['backdrop list-images --tag look:symmetric', 'Images with the same left and right sides']
];
