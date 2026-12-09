import fs from 'fs-extra';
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
