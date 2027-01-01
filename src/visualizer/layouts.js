import { presetKind, presetsOf, SLEEVE_NO_LYRICS } from './settings.js';

// Where the presets with lyrics put the lyrics and the song, which the menu, the web page and the list group them by: the
// presets of one layout differ mostly in what is behind the words. Worked out from the sleeve page's areas, so the
// user's own presets fall in too.
export const LAYOUTS = {
  'panel-left': { title: 'panel left', about: 'The song and its cover on the left, the lyrics on the right' },
  'panel-right': { title: 'panel right', about: 'The lyrics on the left, the song and its cover on the right' },
  column: { title: 'left column', about: 'Lyrics and song in a narrow column on the left, the rest for a visualizer or the cover' },
  below: { title: 'song below', about: 'Centered lyrics over the song along the bottom' },
  'below-visualizer': { title: 'song and wave below', about: 'Centered lyrics over the song and a visualizer along the bottom' },
  above: { title: 'song above', about: 'Centered lyrics under the song along the top' },
  'card-above': { title: 'card above', about: 'A card with a large cover over centered lyrics, for a monitor on its side' },
  alone: { title: 'lyrics alone', about: 'Nothing of the song but its lyrics' },
  other: { title: 'other', about: 'Lyrics and song placed some other way' }
};

const share = (text, fallback) => (/^-?[\d.]+%$/.test(String(text)) ? parseFloat(text) / 100 : text === undefined || text === null ? fallback : Number(text) === 0 ? 0 : null);

// An area (WxH+X+Y in percent) within a box, as shares of the screen; null for one in pixels, which depends on the monitor
function areaIn(box, area) {
  if (!area || !box) return box;
  const [, width, height, x, y] = /^([^x+]+)x([^+]+)\+([^+]+)\+(.+)$/.exec(area) ?? [];
  const [w, h, left, top] = [width, height, x, y].map(part => share(part, null));
  return [w, h, left, top].includes(null) ? null : { x: box.x + left * box.width, y: box.y + top * box.height, width: w * box.width, height: h * box.height };
}

// The page's own box
function pageBox({ placement = {}, rect }) {
  if (rect) {
    const [x, y, width, height] = [share(rect.x, 0), share(rect.y, 0), share(rect.width, 1), share(rect.height, 1)];
    return [x, y, width, height].includes(null) ? null : { x, y, width, height };
  }
  const anchor = placement.anchor ?? 'bottom';
  if (anchor === 'fill') return { x: 0, y: 0, width: 1, height: 1 };
  const [width, height] = [share(placement.width, 1), share(placement.height, 1)];
  if (width === null || height === null) return null;
  return { x: /left/.test(anchor) ? 0 : /right/.test(anchor) ? 1 - width : (1 - width) / 2, y: /top/.test(anchor) ? 0 : /bottom/.test(anchor) ? 1 - height : (1 - height) / 2, width, height };
}

// A preset's layout (a key of LAYOUTS), null for one without lyrics
export function presetLayout(section, name) {
  if (presetKind(section, name) !== 'lyrics') return null;
  const preset = presetsOf(section)[name] ?? section;
  const items = (Array.isArray(preset.instances) ? preset.instances : [preset]).filter(item => item.visible !== false);
  const page = items.find(item => (item.engine ?? preset.engine) === 'sleeve' && item.sleeve?.lyrics_area !== SLEEVE_NO_LYRICS);
  const sleeve = { ...preset.sleeve, ...page?.sleeve };
  const now = sleeve.now ?? 'minimal';
  if (now === 'lyrics') return 'alone';
  const box = pageBox({ placement: page?.placement ?? preset.placement, rect: page?.rect });
  const lyrics = areaIn(box, sleeve.lyrics_area);
  const panel = areaIn(box, sleeve.now_area);
  if (!lyrics || !panel) return 'other';
  const position = sleeve.now_position ?? 'top-left';
  // The middle of the panel, across: where its area has it, and in an area as wide as the page where its position says
  const middle = panel.x + panel.width * (/left/.test(position) ? 0.2 : /right/.test(position) ? 0.8 : 0.5);
  const large = now === 'full' || now === 'card';
  if (lyrics.x <= 0.05 && lyrics.width <= 0.45) return 'column';
  if (large && middle >= 0.6 && lyrics.x + lyrics.width <= 0.75) return 'panel-right';
  if (large && middle <= 0.4 && lyrics.x >= 0.3) return 'panel-left';
  if (/bottom/.test(position)) return items.length > 1 ? 'below-visualizer' : 'below';
  if (large && lyrics.y >= 0.3) return 'card-above';
  return /top/.test(position) ? 'above' : 'other';
}

// The layouts of names, in the order above, each with its presets: [[layout, names]]
export function byLayout(section, names) {
  return Object.keys(LAYOUTS).map(layout => [layout, names.filter(name => presetLayout(section, name) === layout)]).filter(([, group]) => group.length);
}
