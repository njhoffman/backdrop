import path from 'path';

const PRESET_FILE = /\.(milk|prjm)$/i;

// What a projectM preset's file says about it, as { title, author, category }: presets are named "Author - Title", and
// lie in folders by kind under the root ("Fractal/Nested Circle" in a pack's folder). author and category may be null.
export function presetInfo(file, root = null) {
  const base = path.basename(file).replace(PRESET_FILE, '');
  // Some packs have every space as an underscore
  const name = (/\s/.test(base) ? base : base.replace(/_/g, ' ')).replace(/\s+/g, ' ').trim();
  const [, author, title] = /^(.*?) - (.+)$/.exec(name) ?? [null, null, name];
  const inside = root ? path.relative(root, path.dirname(file)) : '';
  const folders = inside && !inside.startsWith('..') ? inside.split(path.sep) : [path.basename(path.dirname(file))];
  // The pack's own folder says little where there are others in it
  const category = (folders.length > 1 ? folders.slice(1) : folders).map(folder => folder.replace(/^!\s*/, '')).filter(Boolean).join(' / ');
  return { title: title.trim(), author: author?.trim() || null, category: category || null };
}

const COLOR = /^#[0-9a-f]{6}$/i;
const strings = value => (Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.trim()) : []);

// What a milkglass that has analyzed its presets says of one in its preset event: { traits, colors, image }
export function presetAnalysis({ traits, colors, image } = {}) {
  return {
    traits: strings(traits),
    colors: strings(colors).filter(color => COLOR.test(color)),
    image: typeof image === 'string' && path.isAbsolute(image) ? image : null
  };
}
