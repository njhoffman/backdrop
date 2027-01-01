import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// The fonts offered for the lyrics and the song panel (--lyrics-font and --now-font, sleeve 0.100.0): the generic ones,
// then the ones below that this machine has. Names are unquoted with a generic one last, as a style value holds no quotes.
export const GENERIC_FONTS = { default: 'inherit', serif: 'Georgia, serif', sans: 'sans-serif', mono: 'ui-monospace, monospace', script: 'cursive', display: 'fantasy' };

// By kind (no name with a word that starts with a digit, which CSS takes only in quotes): what the kind is, the generic font to fall back on, and the families
const KINDS = [
  ['sans', 'Plain letters without serifs', 'sans-serif', ['Ubuntu', 'Cantarell', 'Lato', 'Open Sans', 'Roboto', 'Montserrat', 'Poppins', 'Nunito', 'Raleway', 'Quicksand', 'Josefin Sans', 'URW Gothic', 'Trebuchet MS', 'Verdana']],
  ['narrow', 'Narrow letters, for long lines', 'sans-serif', ['Oswald', 'Bebas Neue', 'Roboto Condensed', 'Liberation Sans Narrow']],
  ['serif', 'Book letters with serifs', 'serif', ['P052', 'C059', 'URW Bookman', 'Bitstream Charter', 'Gentium', 'Yrsa', 'Playfair Display', 'Merriweather', 'EB Garamond', 'Lora', 'Cinzel']],
  ['mono', 'Typewriter and terminal letters, each as wide', 'monospace', ['Special Elite', 'Courier Prime', 'Nimbus Mono PS', 'JetBrains Mono', 'Ubuntu Mono', 'Fantasque Sans Mono', 'OCR A']],
  ['script', 'Handwriting', 'cursive', ['Z003', 'Comic Sans MS', 'Chilanka', 'Grape Nuts', 'Daniel', 'Caveat', 'Pacifico', 'Dancing Script', 'Permanent Marker']],
  ['display', 'Heavy poster letters', 'fantasy', ['Arial Black', 'Impact', 'Capture it', 'HVD Bodedo', 'Anton', 'Lobster', 'Orbitron']]
];
// What a family is called where its own name says little
const KNOWN_AS = { P052: 'like Palatino', C059: 'like Century Schoolbook', 'URW Gothic': 'like Avant Garde', 'URW Bookman': 'like Bookman', Z003: 'a calligraphic italic, like Zapf Chancery', 'Nimbus Mono PS': 'like Courier', 'Special Elite': 'a worn typewriter' };
export const NAMED_FONTS = KINDS.flatMap(([kind, about, generic, families]) => families.map(name => ({
  name, kind, value: `${name}, ${generic}`, about: KNOWN_AS[name] ? `${about}: ${KNOWN_AS[name]}` : about
})));

const run = promisify(execFile);
const listFonts = async () => (await run('fc-list', [':', 'family'], { timeout: 5000, maxBuffer: 8 * 1024 * 1024 })).stdout;
const fontSettings = { list: listFonts };
// Tests answer for the machine's fonts (test/helpers/setup.js)
export function configureFonts({ list = listFonts } = {}) {
  fontSettings.list = list;
}

// The families this machine has, in lower case (fc-list: one font a line, its names between commas); none when it cannot say
export async function installedFonts() {
  try {
    return new Set((await fontSettings.list()).split(/[\n,]/).map(name => name.replace(/\\/g, '').trim().toLowerCase()).filter(Boolean));
  } catch {
    return new Set();
  }
}

// The choices { name: value }: the named ones installed, and whatever is set now, by its family's name when it is no choice
export function fontChoices(installed, current) {
  const named = NAMED_FONTS.filter(font => installed?.has(font.name.toLowerCase()) || font.value === current);
  const choices = { ...GENERIC_FONTS, ...Object.fromEntries(named.map(font => [font.name, font.value])) };
  const family = typeof current === 'string' ? current.split(',')[0].trim() : '';
  if (!family || Object.values(choices).includes(current) || Object.hasOwn(choices, family)) return choices;
  return { ...choices, [family]: current };
}

// The font a menu draws a choice's letters in: sleeve's own for default
export const fontFace = value => (value === 'inherit' ? 'Inter, Noto Sans, sans-serif' : value);
export const fontAbout = name => NAMED_FONTS.find(font => font.name === name)?.about ?? null;
