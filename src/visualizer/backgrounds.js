import { BACKGROUNDS } from './backgroundNames.js';
import { LOOK_KEY, SLEEVE_COVERS, deepMerge, liveTarget } from './settings.js';

// What is behind everything, picked apart from the preset and laid over whichever shows, as the styles of the lyric text are
// (styles.js): the wallpaper, the song's cover or a picture of the artist in each of sleeve's looks, or projectM. settings.js
// imports this module and the other way round, so nothing here is worked out before it is asked for, and it imports nothing else but the names.
export const BACKGROUND_SETTING = 'visualizer_background';
export const WALLPAPER = 'wallpaper';
export const PROJECTM = 'projectm';
// The instance added for one, where the look has no page that can draw it
const ADDED = /^background(?:-\d+)?$/;
export const isAddedBackground = name => ADDED.test(name);

// The sleeve that first draws a picture of the artist, and the focus looks
const ARTIST_SINCE = [0, 110];
const FOCUS_SINCE = [0, 116];

// A name as the page's settings: { background, cover }, or null for the wallpaper, projectM and anything else
function pictureOf(name) {
  const [, background, cover] = /^(cover|artist)-(.+)$/.exec(name ?? '') ?? [];
  return background && Object.hasOwn(SLEEVE_COVERS, cover) ? { background, cover } : null;
}

// Those that can show here. sleeveHas(since): whether the pages' sleeve is there and at least that version; projectm: whether
// it is installed
export function backgroundNames({ sleeveHas, projectm = false }) {
  return Object.keys(BACKGROUNDS).filter(name => {
    const picture = pictureOf(name);
    if (!picture) return name === WALLPAPER || projectm;
    const look = SLEEVE_COVERS[picture.cover];
    const focus = Number(look['--art-soft'] ?? 0) > 0 || (look['--art-soft-shape'] ?? 'even') !== 'even';
    return sleeveHas(focus ? FOCUS_SINCE : picture.background === 'artist' ? ARTIST_SINCE : [0, 0]);
  });
}

// What a preset's own style says of the picture it has there, which another is not to take on. --art-fit is the whole picture
// beside the lyrics, a part of the arrangement, and --art-fade goes with the song's own fade
const pictureStyle = name => /^--(?:art-(?!fit|fade)|swirl-|flow-|background-)/.test(name);
const withoutPicture = (style = {}) => Object.fromEntries(Object.entries(style ?? {}).filter(([name]) => !pictureStyle(name)));

const fills = item => (item.rect ? item.rect.width === '100%' && item.rect.height === '100%' : item.placement?.anchor === 'fill' && !parseFloat(item.placement.margin ?? 0));

// A page with another background: a picture, or none of its own. The whole picture beside the lyrics stays, with nothing behind it
function pageWith(item, sleeve, picture) {
  const style = withoutPicture(sleeve.style);
  const fitted = style['--art-fit'] && style['--art-fit'] !== 'none';
  const base = String(sleeve.background ?? '').startsWith('artist') ? 'artist' : 'cover';
  return { ...item, sleeve: { ...item.sleeve, ...(picture ?? { background: fitted ? `${base}@0` : 'transparent' }), style } };
}

// A look as written with that background behind everything: on its own page where that is full screen and at the very back, else on
// an instance added there. The rest of the look stays as it is. One that shows nothing (visible: false) is the wallpaper alone, or
// nothing at all, by choice, and is left so.
export function withBackground(raw, name) {
  const picture = pictureOf(name);
  if ((!picture && name !== WALLPAPER && name !== PROJECTM) || raw.visible === false || (raw.instances !== undefined && !Array.isArray(raw.instances))) return raw;
  const list = raw.instances ?? [raw];
  const settings = item => deepMerge({ engine: raw.engine, visible: raw.visible, rect: raw.rect, placement: raw.placement, opacity: raw.opacity, sleeve: raw.sleeve }, item ?? {});
  const shown = list.filter(item => settings(item).visible !== false);
  const back = shown[0];
  const full = item => fills(settings(item)) && !item.monitors;
  const own = back && full(back) ? settings(back).engine ?? 'glava' : null;
  const drawsPicture = picture && own === 'sleeve' && settings(back).opacity === 1;
  const drawsProjectm = name === PROJECTM && own === 'projectm';
  const changed = list.map(item => {
    const all = settings(item);
    if (all.visible === false || !full(item)) return item;
    if (all.engine === 'sleeve') return pageWith(item, all.sleeve ?? {}, drawsPicture && item === back ? picture : null);
    return all.engine === 'projectm' && item === back && !drawsProjectm ? { ...item, visible: false } : item;
  });
  const wallpaper = name === WALLPAPER ? { wallpaper: raw.wallpaper === false ? true : raw.wallpaper ?? true } : { wallpaper: false };
  if (name === WALLPAPER || drawsPicture || drawsProjectm) return raw.instances ? { ...raw, ...wallpaper, instances: changed } : { ...changed[0], ...wallpaper };
  const names = raw.instances ? raw.instances.map(item => item?.name) : ['main'];
  let added = 'background';
  for (let number = 2; names.includes(added); number++) added = `background-${number}`;
  const behind = {
    name: added, visible: true, opacity: 1, rect: null, placement: { anchor: 'fill' },
    ...(picture ? { engine: 'sleeve', sleeve: { ...picture, lyrics_area: 'none', now: 'lyrics' } } : { engine: 'projectm' })
  };
  const { name: _name, ...single } = changed[0] ?? {};
  return raw.instances ? { ...raw, ...wallpaper, instances: [behind, ...changed] } : { ...single, ...wallpaper, instances: [behind, { name: 'main' }] };
}

// Live changes ({ instance: changes }) without what they say of the background, which would hide one picked
export function withoutLiveBackground(live = {}) {
  return Object.fromEntries(Object.entries(live ?? {}).flatMap(([key, changes]) => {
    const { name } = liveTarget(key);
    if (isAddedBackground(name)) return [];
    if (name === LOOK_KEY) {
      const { wallpaper: _wallpaper, ...rest } = changes;
      return Object.keys(rest).length ? [[key, rest]] : [];
    }
    if (!changes?.sleeve) return [[key, changes]];
    const { background: _background, cover: _cover, style, ...settings } = changes.sleeve;
    const left = withoutPicture(style);
    const sleeve = { ...settings, ...(Object.keys(left).length ? { style: left } : {}) };
    const { sleeve: _sleeve, ...others } = changes;
    const kept = { ...others, ...(Object.keys(sleeve).length ? { sleeve } : {}) };
    return Object.keys(kept).length ? [[key, kept]] : [];
  }));
}
