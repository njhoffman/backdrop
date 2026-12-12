import { checkSetting } from '../config/schema.js';
import fs from 'fs-extra';
import path from 'path';
import { removeReversed } from './reverse.js';

// Validated library.trash_days; 0 disables purging
export function trashDays(config) {
  return checkSetting('library.trash_days', config.get().library.trash_days);
}

// Deletes trash files whose skip is older than library.trash_days. The media row and ratings stay,
// with path set to null, so a later search does not offer the item again. Files outside the trash
// folder are left alone, and a failed unlink leaves the row for the next run.
export async function purgeTrash({ config, database, logger, dryRun = false, unlink = file => fs.unlink(file) }) {
  const days = trashDays(config);
  const result = { disabled: days === 0, purged: [], failed: [] };
  if (result.disabled) return result;

  const trash = path.resolve(config.get().paths.trash);
  for (const media of database.getExpiredTrash(days)) {
    if (path.dirname(path.resolve(media.path)) !== trash) {
      logger.warn('Skipped item is not in the trash folder, not purging', { mediaId: media.id, path: media.path });
      result.failed.push(media);
      continue;
    }
    if (dryRun) {
      result.purged.push(media);
      continue;
    }
    // The list is from before the loop's awaits: a sync (the peer kept it) or `backdrop undo` may have moved the file
    // out of the trash since, and its row says where it is now
    if (!stillTrashed(database, media)) continue;
    try {
      await unlink(media.path);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        logger.error('Failed to purge trash file', { mediaId: media.id, path: media.path, error: error.message });
        result.failed.push(media);
        continue;
      }
    }
    await removeReversed(media, config.get().paths.bounce).catch(error => {
      logger.warn('Failed to remove the reversed copy', { mediaId: media.id, error: error.message });
    });
    // The file is gone for good, so undo must not stop at this item's ratings. Checked again in the transaction: a
    // file moved away during the unlink (which then found nothing there) keeps its row
    const purged = database.transaction(() => {
      if (!stillTrashed(database, media)) return false;
      database.updateMedia(media.id, { path: null });
      database.finalizeRatings(media.id);
      return true;
    });
    if (purged) result.purged.push(media);
  }
  if (result.purged.length && !dryRun) {
    logger.info('Purged trash', { purged: result.purged.length, failed: result.failed.length, days });
  }
  if (!dryRun) result.thumbnails = await pruneThumbnails({ config, database, logger });
  return result;
}

// Whether an item purgeTrash listed is still skipped with the same file in the trash
function stillTrashed(database, media) {
  const now = database.getMedia(media.id);
  return Boolean(now && now.path === media.path && now.status === 'skipped');
}

// The menu's banners and the notifications' stills (<id>.jpg, <id>.still.jpg) of items whose file is gone for good
// (purged, or removed from the library). Returns how many were removed.
export async function pruneThumbnails({ config, database, logger }) {
  const dir = config.get().paths.thumbnails;
  let names;
  try {
    names = await fs.readdir(dir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    const match = /^(\d+)(\.still)?\.jpg$/.exec(name);
    if (!match || database.getMedia(Number(match[1]))?.path) continue;
    try {
      await fs.remove(path.join(dir, name));
      removed++;
    } catch (error) {
      logger.warn('Failed to remove a thumbnail', { name, error: error.message });
    }
  }
  removed += await prunePreviews(path.join(dir, 'previews'), database, logger);
  if (removed) logger.info('Removed thumbnails of items gone', { removed });
  return removed;
}

// The web Search page's pictures (previews/<id>.jpg) of results no longer shown there: downloaded (they have a
// thumbnail of their own), removed, or without a picture; and pieces a crash left mid-write
async function prunePreviews(dir, database, logger) {
  let names;
  try {
    names = await fs.readdir(dir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    const match = /^(\d+)\.jpg$/.exec(name);
    const media = match ? database.getMedia(Number(match[1])) : null;
    if (match && media && !media.path && media.preview_url) continue;
    // A piece being written now (a fetch takes at most 15 s)
    if (!match && Date.now() - (await fs.stat(path.join(dir, name)).catch(() => null))?.mtimeMs < 600_000) continue;
    try {
      await fs.remove(path.join(dir, name));
      removed++;
    } catch (error) {
      logger.warn('Failed to remove a search picture', { name, error: error.message });
    }
  }
  return removed;
}
