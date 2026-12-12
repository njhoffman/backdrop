// Span (backdrop span, display.span): one wallpaper over the monitors' bounding box instead of one per monitor, for
// panoramas and side-by-side setups. Only items about as wide as the monitors together play then (spanFits).

// The span's screen name, in place of a monitor's: its socket is span.sock
export const SPAN = 'span';
// How much narrower than the area an item may be and still span it: mpv fits it in, leaving bars at the sides
export const SPAN_RATIO = 0.85;

// The monitors' bounding box as a monitor: { name: 'span', x, y, width, height, monitors: [names, left to right],
// minWidth: the widest monitor's width, the least an item spanning them must have }
export function spanArea(monitors) {
  const left = Math.min(...monitors.map(monitor => monitor.x));
  const top = Math.min(...monitors.map(monitor => monitor.y));
  const right = Math.max(...monitors.map(monitor => monitor.x + monitor.width));
  const bottom = Math.max(...monitors.map(monitor => monitor.y + monitor.height));
  const ordered = [...monitors].sort((a, b) => a.x - b.x || a.y - b.y);
  return {
    name: SPAN, x: left, y: top, width: right - left, height: bottom - top, primary: false, span: true,
    monitors: ordered.map(monitor => monitor.name), minWidth: Math.max(...monitors.map(monitor => monitor.width))
  };
}

// Whether an item fits a span: about as wide for its height as the area, and at least as wide as the widest monitor
export function spanFits(media, area) {
  if (!media.width || !media.height) return false;
  return media.width >= area.minWidth && media.width / media.height >= SPAN_RATIO * (area.width / area.height);
}

// Whether span is chosen: the database setting `backdrop span` writes, else display.span
export function spanSetting(database, display = {}) {
  const chosen = database.getSetting('span', null);
  return typeof chosen === 'boolean' ? chosen : Boolean(display.span);
}

export function setSpan(database, on) {
  database.setSetting('span', on === null ? null : Boolean(on));
}
