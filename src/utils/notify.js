import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { checkSetting } from '../config/schema.js';
import { run } from '../display/Monitors.js';
import { spawn as spawnProcess } from 'child_process';
import { stillFor } from '../library/thumbnail.js';
import { processStart } from '../display/children.js';
import { out, formatClock, formatResolution } from './output.js';

// commands: navigation commands notify; all: the daemon notifies on every load, commands included; off
export { NOTIFY_MODES } from '../config/schema.js';

// The app's icon (share/icons/backdrop.svg, rendered by `npm run icons`): a PNG, which every notification server
// can show, by absolute path so nothing has to be installed into an icon theme
export const APP_ICON = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../share/icons/backdrop-128.png');

const BACKDROP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../index.js');
// How long notifyPlaying waits for the waiter to give the notification's id
const WAITER_ID_MS = 5000;

// Starts `backdrop notify-wait` detached with notify-send's arguments, and resolves to the first line it prints (the
// id) with its { pid, start }, leaving it running: it rates from the notification after this process has exited
async function startWaiter(args, { monitor, media }) {
  const child = spawnProcess(process.execPath, [BACKDROP, 'notify-wait', '--monitor', monitor, '--media', String(media), '--', ...args], {
    detached: true, stdio: ['ignore', 'pipe', 'ignore']
  });
  const waiter = { pid: child.pid, start: child.pid ? processStart(child.pid) : null };
  try {
    const line = await new Promise((resolve, reject) => {
      let text = '';
      const timer = setTimeout(() => reject(new Error('notify-wait gave no id')), WAITER_ID_MS);
      child.stdout.on('data', chunk => {
        text += chunk;
        if (text.includes('\n')) {
          clearTimeout(timer);
          resolve(text.split('\n')[0]);
        }
      });
      child.on('exit', () => { clearTimeout(timer); reject(new Error('notify-wait ended')); });
      child.on('error', error => { clearTimeout(timer); reject(error); });
    });
    return { id: line, waiter };
  } finally {
    child.stdout.destroy();
    child.unref();
  }
}

// Tests replace exec so notify-send never runs, wait so no waiter starts, and still so no ffmpeg runs for the picture
const settings = { exec: run, wait: startWaiter, kill: process.kill, still: (media, dir, logger) => stillFor(media, dir, { logger, nice: true }) };

export function configureNotify({ exec, wait, kill, still } = {}) {
  if (exec) settings.exec = exec;
  if (wait) settings.wait = wait;
  if (kill) settings.kill = kill;
  if (still) settings.still = still;
}

export function notifyMode(display) {
  return checkSetting('display.notify', display.notify ?? 'commands');
}

// Notification bodies and rofi messages are Pango markup
export function escapeMarkup(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// The title-end hint's markup: stars for a rated item, a dimmed word for an unrated or skipped one
function ratingEnd(rating) {
  if (rating?.rating > 0) return `${'★'.repeat(rating.rating)}${'☆'.repeat(3 - rating.rating)}`;
  return `<span alpha="70%">${rating ? 'skip' : 'none'}</span>`;
}

function ratingText(rating) {
  if (!rating) return 'unrated';
  if (rating.rating === 0) return 'skipped';
  return `${'★'.repeat(rating.rating)}${'☆'.repeat(3 - rating.rating)}`;
}

// Summary and body for an item that started playing, e.g.
//   #412  video  3840×2160
//   0:18 · 25 fps · ★★☆ · DP-1
//   ocean, waves, aerial
// With bold (the menu), the summary is markup too and the resolution and duration are in bold. With rich (desktop
// notifications), the running time stands out in bold, the rest of its line is dimmed, the tags are spaced apart,
// each in a color of TAG_COLORS in turn, and the rating moves out of the body into titleEnd: stars for a rated item,
// a dimmed none or skip otherwise, sent as notifyd's x-notifyd-title-end hint (drawn right of the title; other servers ignore it)
export function describeNotification({ monitor, media, rating, tags = [] }, { bold = false, rich = false } = {}) {
  if (rich) return richNotification({ monitor, media, rating, tags });
  const strong = text => (bold ? `<b>${escapeMarkup(text)}</b>` : escapeMarkup(text));
  const details = [];
  if (media.kind !== 'image' && Number.isFinite(media.duration)) details.push(strong(formatClock(media.duration)));
  if (media.kind !== 'image' && media.fps) details.push(escapeMarkup(`${Math.round(media.fps * 100) / 100} fps`));
  details.push(escapeMarkup(ratingText(rating)), escapeMarkup(monitor.name));
  const body = [details.join(' · ')];
  if (tags.length) body.push(escapeMarkup(tags.join(', ')));
  const resolution = formatResolution(media.width, media.height);
  return {
    summary: bold ? `${escapeMarkup(`#${media.id}  ${media.kind}`)}  ${strong(resolution)}` : `#${media.id}  ${media.kind}  ${resolution}`,
    body: body.join('\n')
  };
}

// Soft colors that read on dark and light notifications alike
const TAG_COLORS = ['#7aa2f7', '#9ece6a', '#e0af68', '#bb9af7', '#7dcfff'];
// More tags wrap a narrow notification over several lines
const RICH_TAGS = 8;

const richTags = tags => tags.slice(0, RICH_TAGS)
  .map((tag, index) => `<span foreground="${TAG_COLORS[index % TAG_COLORS.length]}">${escapeMarkup(tag)}</span>`).join('  ');

function richNotification({ monitor, media, rating, tags }) {
  const details = [];
  if (media.kind !== 'image' && media.fps) details.push(`${Math.round(media.fps * 100) / 100} fps`);
  details.push(monitor.name);
  const time = media.kind !== 'image' && Number.isFinite(media.duration)
    ? `<span weight="bold">${escapeMarkup(formatClock(media.duration))}</span>  `
    : '';
  const body = [`${time}<span alpha="70%">${escapeMarkup(details.join(' · '))}</span>`];
  if (tags.length) {
    body.push(richTags(tags));
  }
  return {
    summary: `#${media.id}  ${media.kind}  ${formatResolution(media.width, media.height)}`,
    body: body.join('\n'),
    titleEnd: ratingEnd(rating)
  };
}

// Failing only leaves the old one until it times out, and it may well have gone already
async function closeNotification(id) {
  await settings.exec('gdbus', [
    'call', '--session', '--dest', 'org.freedesktop.Notifications', '--object-path', '/org/freedesktop/Notifications',
    '--method', 'org.freedesktop.Notifications.CloseNotification', String(id)
  ]).catch(() => {});
}

// Sends a desktop notification for what a monitor now plays. Each monitor replaces its previous
// notification where the server supports it (replace id, dunst stack tag). Failures are only logged:
// a missing notify-send or notification server must not fail the command or the daemon.
// With thumbnails (the thumbnail folder), the notification shows the item: a 16:9 still (stillFor) as the
// image-path hint, as a file:// URI, which deadd needs (a plain path showed a placeholder); without one it shows an
// icon as before: the image itself, or for a video the app's icon.
// With actions (display.notify_actions), Keep and Skip buttons that rate the item on that monitor (notify-wait).
export async function notifyPlaying(database, { monitor, media, rating }, { logger, thumbnails, actions = false } = {}) {
  if (!media) return;
  const { summary, body, titleEnd } = describeNotification({
    monitor, media, rating, tags: database.getTags(media.id)
  }, { rich: true });
  const still = thumbnails ? await Promise.resolve(settings.still(media, thumbnails, logger)).catch(() => null) : null;
  const picture = still
    ? `--hint=string:image-path:${pathToFileURL(still).href}`
    : `--icon=${media.kind === 'image' ? media.path : APP_ICON}`;
  await sendReplacing(database, monitor.name, { summary, body, titleEnd, picture }, logger, actions && media.id ? { monitor: monitor.name, media: media.id } : null);
}

// A preset's name, and under it its author, kind of preset and monitor, then the traits analyzing it found. Its colors
// are dots in caption, sent as notifyd's x-notifyd-image-caption hint (drawn centered under the picture; other servers ignore it)
export function describePreset({ monitor, rating = null, info, traits = [], colors = [] }) {
  const details = [info.author, info.category, monitor.name].filter(Boolean).join(' · ');
  const caption = colors.map(color => `<span foreground="${escapeMarkup(color)}">●</span>`).join(' ');
  const tags = richTags(traits);
  return {
    summary: info.title,
    body: [`<span alpha="70%">${escapeMarkup(details)}</span>`, ...(tags ? [tags] : [])].join('\n'),
    caption,
    titleEnd: ratingEnd(Number.isInteger(rating) ? { rating } : null)
  };
}

// Sends a desktop notification for the projectM preset a monitor now shows, replacing its one before, apart from the
// wallpaper's. image is a picture of the preset.
export async function notifyPreset(database, { image, ...preset }, { logger } = {}) {
  const picture = image && fs.existsSync(image) ? `--hint=string:image-path:${pathToFileURL(image).href}` : `--icon=${APP_ICON}`;
  await sendReplacing(database, `projectm-${preset.monitor.name}`, { ...describePreset(preset), picture }, logger);
}

// A low-urgency notification in place of the last one sent under this name
// actions: { monitor, media } for Keep and Skip, waited for by notify-wait; the waiter of the last one sent under this
// name ends first, so a press never rates an item that has gone on
async function sendReplacing(database, name, { summary, body, titleEnd, caption, picture }, logger, actions = null) {
  const key = `notify_id:${name}`;
  const previous = database.getSetting(key);
  endWaiter(database, name);
  const args = [
    '--print-id', '--app-name=backdrop', '--urgency=low',
    `--hint=string:x-dunst-stack-tag:backdrop-${name}`,
    `--hint=string:x-notifyd-title-end:${titleEnd}`,
    ...(caption ? [`--hint=string:x-notifyd-image-caption:${caption}`] : []),
    picture,
    ...(previous ? [`--replace-id=${previous}`] : []),
    ...(actions ? ['--action=keep=Keep', '--action=skip=Skip'] : []),
    '--', summary, body
  ];
  try {
    let printed;
    if (actions) {
      const { id, waiter } = await settings.wait(args, actions);
      printed = id;
      database.setSetting(`notify_waiter:${name}`, waiter);
    } else {
      printed = await settings.exec('notify-send', args);
    }
    const id = Number.parseInt(printed, 10);
    if (Number.isInteger(id)) database.setSetting(key, id);
    // A server that answers a replace with a new id (deadd) has kept the old one on screen
    if (previous && Number.isInteger(id) && id !== previous) await closeNotification(previous);
  } catch (error) {
    logger?.warn('Notification failed', { error: error.message });
  }
}

// Ends the notify-wait left for the last notification under this name, when it still runs (its start time checked)
function endWaiter(database, name) {
  const key = `notify_waiter:${name}`;
  const waiter = database.getSetting(key);
  if (!waiter?.pid) return;
  database.setSetting(key, null);
  if (waiter.start !== null && processStart(waiter.pid) !== waiter.start) return;
  try {
    settings.kill(waiter.pid, 'SIGTERM');
  } catch {
    // gone already
  }
}

// Errors from commands run without a terminal (the rofi menu), shown whatever display.notify says
export async function notifyError(message, { logger } = {}) {
  try {
    await settings.exec('notify-send', ['--app-name=backdrop', `--icon=${APP_ICON}`, '--urgency=critical', '--', 'backdrop', escapeMarkup(message)]);
  } catch (error) {
    logger?.warn('Error notification failed', { error: error.message });
  }
}

// The daemon changing what it shows for the system load, or playing everything when the playlist filter matches nothing
export async function notifyLoad(message, { logger } = {}) {
  try {
    await settings.exec('notify-send', ['--app-name=backdrop', `--icon=${APP_ICON}`, '--', 'backdrop', escapeMarkup(message)]);
  } catch (error) {
    logger?.warn('Notification failed', { error: error.message });
  }
}

// What a key of the visualizer did, each in place of the one before
export async function notifyKeys(message, { logger } = {}) {
  try {
    await settings.exec('notify-send', ['--app-name=backdrop', `--icon=${APP_ICON}`, '--expire-time=3000', '--hint=string:x-dunst-stack-tag:backdrop-keys', '--', 'backdrop', escapeMarkup(message)]);
  } catch (error) {
    logger?.warn('Notification failed', { error: error.message });
  }
}

// Called by navigation commands after they switched a monitor; with display.notify: all the daemon
// sends it instead. A bad setting only warns, since the switch has already happened.
export async function notifyCommand(config, database, playing, { logger } = {}) {
  let mode;
  try {
    mode = notifyMode(config.get().display);
  } catch (error) {
    out.warn(error.message);
    return;
  }
  if (mode === 'commands') await notifyPlaying(database, playing, { logger, thumbnails: config.get().paths.thumbnails, actions: config.get().display.notify_actions !== false });
}
