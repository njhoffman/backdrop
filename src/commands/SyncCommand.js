import { SyncService } from '../services/SyncService.js';
import { DisplayControl } from '../display/DisplayControl.js';
import { out, fmt, quietOut, setJsonOutput } from '../utils/output.js';
import { seenVector } from '../sync/log.js';

// backdrop sync: ratings, undo, speed and bounce with another machine (docs/specs/sync.md)
export class SyncCommand {
  constructor(config, database, logger, { service = null } = {}) {
    Object.assign(this, { config, database, logger });
    this.service = service ?? new SyncService({
      config, database, logger,
      control: new DisplayControl({ config, database }),
      download: () => import('./DownloadCommand.js').then(({ DownloadCommand }) => new DownloadCommand(config, database, logger, { quiet: true })).then(command => ({ download: options => command.download(options) }))
    });
  }

  async run(action = 'now', options = {}) {
    if (options.serve) return this.service.serve();
    if (action === 'status') return this.status(options);
    if (action !== 'now') throw new Error(`Unknown sync action: ${action} (now or status)`);
    const print = options.quiet ? quietOut : out;
    if (options.json) setJsonOutput(true);
    const result = await (options.downloads ? this.service.runDownloads() : this.service.run({ peer: options.peer, download: options.download !== false })).catch(error => {
      // The daemon, which runs it so, logs the failure, and once rather than at every try
      throw options.quiet ? Object.assign(error, { logged: true }) : error;
    });
    if (options.json) {
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return result;
    }
    if (result.busy) {
      print.info(options.downloads ? 'The kept items are already being downloaded' : 'A sync is already running here');
      return result;
    }
    if (options.downloads) {
      print.success(`${result.downloaded} kept items downloaded`);
      return result;
    }
    const name = result.peer_name && result.peer_name !== result.peer ? `${result.peer} (${result.peer_name})` : result.peer;
    print.success(`Synced with ${name}: ${result.received} received, ${result.sent} sent${result.moved ? `, ${result.moved} files moved` : ''}${result.downloaded ? `, ${result.downloaded} downloaded` : ''}`);
    return result;
  }

  async status(options = {}) {
    const last = await this.service.status();
    const settings = this.config.get().sync ?? {};
    const log = this.database.db.prepare('SELECT COUNT(*) AS entries, SUM(applied = 0) AS waiting FROM sync_log').get();
    const result = { peer: settings.peer ?? null, host: this.database.syncHost(), seen: seenVector(this.database), entries: log.entries, waiting: log.waiting ?? 0, last };
    if (options.json) {
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return result;
    }
    out.print(`${fmt.bold('Peer')}     ${result.peer ?? fmt.dim('none (sync.peer)')}`);
    out.print(`${fmt.bold('This')}     ${result.host}, ${result.entries} changes logged${result.waiting ? `, ${result.waiting} waiting for their item` : ''}`);
    if (!last) out.print(`${fmt.bold('Last')}     ${fmt.dim('never')}`);
    else if (last.ok) out.print(`${fmt.bold('Last')}     ${last.at}: ${last.received} received, ${last.sent} sent, ${last.downloaded ?? 0} downloaded`);
    else out.print(`${fmt.bold('Last')}     ${last.at}: failed, ${last.error}${last.last_ok ? fmt.dim(` (the last that worked: ${last.last_ok})`) : ''}`);
    const kept = last?.kept;
    if (kept?.missing) {
      const parts = [
        kept.held && fmt.yellow(`held back: ${kept.held.free_gb} GB free, sync.min_free_gb is ${kept.held.min_free_gb}`),
        kept.failed && `${kept.failed} tried again within a day (no version big enough here, or a failed download)`
      ].filter(Boolean);
      out.print(`${fmt.bold('Kept')}     ${kept.missing} without a file here${parts.length ? `; ${parts.join('; ')}` : ''}`);
    }
    return result;
  }
}
