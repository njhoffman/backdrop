import fs from 'fs-extra';
import os from 'os';
import path from 'path';

const PRESET_FILE = /\.(milk|prjm)$/i;

// The folders of projectM presets under root, by path: [{ name (as `projectm.folders` takes it), path (from root),
// files }], files being full paths sorted by name. A root that cannot be read has none.
export async function projectmFolders(root) {
  let entries;
  try {
    entries = await fs.readdir(root, { recursive: true, withFileTypes: true });
  } catch {
    return [];
  }
  const folders = new Map();
  for (const entry of entries) {
    if (entry.isDirectory() || !PRESET_FILE.test(entry.name)) continue;
    const dir = entry.parentPath;
    if (!folders.has(dir)) folders.set(dir, []);
    folders.get(dir).push(path.join(dir, entry.name));
  }
  return [...folders].map(([dir, files]) => ({ name: path.basename(dir), path: path.relative(root, dir) || path.basename(dir), files: files.sort() }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

// Where milkglass keeps what it found (milkglass --analyze): the file analysis, and pictures/HASH.jpg
export function milkglassData(env = process.env) {
  return path.join(env.XDG_DATA_HOME || path.join(env.HOME || os.homedir(), '.local/share'), 'milkglass');
}

// The playlists made in milkglass-gallery, by name: [{ name, criteria, added }], added being how many presets were put in by hand
export async function projectmPlaylists(dir = milkglassData()) {
  const folder = path.join(dir, 'playlists');
  const names = await fs.readdir(folder).catch(() => []);
  const found = await Promise.all(names.filter(name => !/^\.|[\t\r\n]/.test(name)).map(async name => {
    const lines = (await fs.readFile(path.join(folder, name), 'utf8').catch(() => null))?.split(/\r?\n/);
    return lines && { name, criteria: lines.filter(line => !/^([+-]\/|\s*(#|$))/.test(line)).map(line => line.trim()).join(' '), added: lines.filter(line => line.startsWith('+/')).length };
  }));
  return found.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}

// What milkglass knows a preset by: FNV-1a (64 bits) of its file's contents
export function presetHash(contents) {
  let hash = 14695981039346656037n;
  for (const byte of contents) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 1099511628211n);
  return hash.toString(16).padStart(16, '0');
}

// What milkglass knows these presets by, as a function of a file: from its analysis, where one of several copies is named, else from
// what is in the file
async function presetHashes(files, dir) {
  const analysis = await fs.readFile(path.join(dir, 'analysis'), 'utf8').catch(() => '');
  const wanted = new Set(files);
  const hashes = new Map();
  for (const line of analysis.split('\n')) {
    const at = line.indexOf('\tfile=');
    if (at !== -1 && wanted.has(line.slice(at + 6))) hashes.set(line.slice(at + 6), line.slice(0, 16));
  }
  return async file => hashes.get(file) ?? presetHash(await fs.readFile(file));
}

// The display names milkglass (0.18.0) gave these presets, as a Map from file to name; those without one are left out
export async function presetNames(files, dir = milkglassData()) {
  const kept = await fs.readFile(path.join(dir, 'names'), 'utf8').catch(() => '');
  const names = new Map();
  if (!kept) return names;
  const byHash = new Map();
  for (const line of kept.split('\n')) {
    const [hash, name, file] = line.split('\t');
    if (name && file) byHash.set(hash, { name, file });
  }
  const byFile = new Map([...byHash.values()].map(({ name, file }) => [file, name]));
  // The others are copies
  const hashOf = await presetHashes(files, dir);
  await Promise.all(files.map(async file => {
    const name = byFile.get(file) ?? byHash.get(await hashOf(file).catch(() => null))?.name;
    if (name) names.set(file, name);
  }));
  return names;
}

// The pictures milkglass took of these presets, as a Map from file to picture; those without one are left out
export async function presetPictures(files, dir = milkglassData()) {
  const pictures = new Map();
  if (!await fs.pathExists(path.join(dir, 'analysis'))) return pictures;
  const hashOf = await presetHashes(files, dir);
  await Promise.all(files.map(async file => {
    try {
      const picture = path.join(dir, 'pictures', `${await hashOf(file)}.jpg`);
      if (await fs.pathExists(picture)) pictures.set(file, picture);
    } catch {
      // It cannot be read
    }
  }));
  return pictures;
}
