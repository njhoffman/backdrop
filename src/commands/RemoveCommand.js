import fs from 'fs-extra';
import { DisplayControl } from '../display/DisplayControl.js';
import { out, quietOut, displayPath } from '../utils/output.js';

export class RemoveCommand {
  // quiet: print nothing (the web Library page's remove)
  constructor(config, database, logger, { control, quiet = false } = {}) {
    this.out = quiet ? quietOut : out;
    this.database = database;
    this.logger = logger;
    this.control = control ?? new DisplayControl({ config, database });
  }

  async remove(id, options = {}) {
    if (id !== undefined && options.current) {
      throw new Error('Specify either a media id or --current, not both');
    }
    if (options.monitor && !options.current) {
      throw new Error('--monitor requires --current');
    }

    let media;
    if (options.current) {
      const current = await this.control.current(options.monitor);
      media = current.media;
      if (!media) {
        throw new Error(`Nothing from the library is playing on ${current.monitor.name}`);
      }
    } else {
      if (!/^[1-9]\d*$/.test(String(id)) || !Number.isSafeInteger(Number(id))) {
        throw new Error('Specify a media id or --current (see `backdrop current` for the id)');
      }
      media = this.database.getMedia(Number(id));
      if (!media) {
        throw new Error(`Media ${id} not found`);
      }
    }

    // Remove all playlist references before unlinking, including on other monitors.
    await this.control.removeMedia(media);
    if (media.path) {
      try {
        await fs.unlink(media.path);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    if (media.source === 'local') {
      // Foreign keys retain imported_files with a null media_id (so the file is not imported again) and cascade ratings.
      this.database.deleteMedia(media.id);
    } else {
      // A source's item keeps its row, skipped with no file, as a purged one does: deleted, the next search for the
      // same query would offer it as new and download fetch it again
      this.database.transaction(() => {
        if (media.status !== 'skipped') this.database.addRating(media.id, 0);
        this.database.updateMedia(media.id, { path: null });
        this.database.finalizeRatings(media.id);
      });
    }
    this.logger.info('Media removed', { mediaId: media.id, path: media.path });
    this.out.success(`Removed #${media.id}${media.path ? `: ${displayPath(media.path)}` : ''}`);
    return media;
  }
}
