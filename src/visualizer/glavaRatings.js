import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Your ratings of GLava's gallery presets, in the file glava-gallery keeps them in (glava, examples/gallery_data.py), so that
// both show the same: a line of preset, style, rating and date each, with tabs between. backdrop rates a preset in its own
// colors (style own) and leaves every other line, comments too, as it is.
const OWN = 'own';
const FILE = 'ratings.tsv';

function ratingsFile() {
  const config = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(process.env.GLAVA_GALLERY_CONFIG || path.join(config, 'glava/gallery'), FILE);
}

// Latin-1 both ways gives every byte back as it was, whatever the lines are in
function readLines(file) {
  try {
    return fs.readFileSync(file, 'latin1').split('\n').filter(Boolean);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function ratingOf(line) {
  const [name, style, rating] = line.split('\t');
  return !line.startsWith('#') && style === OWN && /^[0-3]$/.test(rating ?? '') ? { name, rating: Number(rating) } : null;
}

// { NAME: 0 to 3 }; none when the file cannot be read
export function readGlavaRatings(file = ratingsFile()) {
  try {
    return Object.fromEntries(readLines(file).map(ratingOf).filter(Boolean).map(({ name, rating }) => [name, rating]));
  } catch {
    return {};
  }
}

const dateOf = now => [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');

// rating: 0 to 3, or null to take it away
export function rateGlava(name, rating, { file = ratingsFile(), now = new Date() } = {}) {
  const lines = readLines(file).filter(line => ratingOf(line)?.name !== name);
  if (rating !== null) lines.push([name, OWN, rating, dateOf(now)].join('\t'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const written = `${file}.${process.pid}`;
  fs.writeFileSync(written, lines.map(line => `${line}\n`).join(''), 'latin1');
  fs.renameSync(written, file);
}
