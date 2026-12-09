#!/usr/bin/env -S node --disable-warning=ExperimentalWarning

import { program, Argument, CommanderError, Option } from 'commander';
import { createRequire } from 'module';
import fs from 'fs-extra';
import { ConfigManager, legacyInboxPath } from './config/ConfigManager.js';
import { DatabaseManager } from './database/DatabaseManager.js';
import { Logger } from './utils/Logger.js';
import { readState } from './display/Daemon.js';
import { moveLegacyInbox } from './library/inbox.js';
import { DisplayCommand } from './commands/DisplayCommand.js';
import { ImportCommand } from './commands/ImportCommand.js';
import { RemoveCommand } from './commands/RemoveCommand.js';
import { PurgeCommand } from './commands/PurgeCommand.js';
import { CopiesCommand } from './commands/CopiesCommand.js';
import { WorkerCommand } from './commands/WorkerCommand.js';
import { AUDIO_ACTIONS, AudioCommand } from './commands/AudioCommand.js';
import { OffloadCommand } from './commands/OffloadCommand.js';
import { OFFLOAD_ACTIONS } from './services/OffloadService.js';
import { EncodesCommand } from './commands/EncodesCommand.js';
import { ENCODES_ACTIONS } from './services/EncodesService.js';
import { RescanCommand } from './commands/RescanCommand.js';
import { MenuCommand } from './commands/MenuCommand.js';
import { RatingCommand } from './commands/RatingCommand.js';
import { SearchCommand } from './commands/SearchCommand.js';
import { DownloadCommand } from './commands/DownloadCommand.js';
import { ListCommand } from './commands/ListCommand.js';
import { TagsCommand } from './commands/TagsCommand.js';
import { StatsCommand } from './commands/StatsCommand.js';
import { CompletionCommand, SHELLS } from './commands/CompletionCommand.js';
import { SystemdCommand } from './commands/SystemdCommand.js';
import { DoctorCommand } from './commands/DoctorCommand.js';
import { VisualizerCommand, VISUALIZER_ACTIONS } from './commands/VisualizerCommand.js';
import { ScreensaverCommand, SCREENSAVER_ACTIONS } from './commands/ScreensaverCommand.js';
import { WebCommand } from './commands/WebCommand.js';
import { configureOutput, ignoreClosedPipes, out, printVersion, setJsonOutput } from './utils/output.js';
import { printManPage } from './utils/manpage.js';
import { wantsJson } from './utils/mediaView.js';

const { version, description } = createRequire(import.meta.url)('../package.json');

class BackdropApp {
  constructor() {
    this.config = new ConfigManager();
    this.database = new DatabaseManager();
    this.logger = null;
  }

  // tolerant (backdrop doctor) keeps going on invalid config values, which the command then reports; output
  // falls back to its defaults when output.* is among them
  async initialize({ tolerant = false } = {}) {
    try {
      await this.config.initialize({ tolerant });
      try {
        configureOutput({ config: this.config });
      } catch (error) {
        if (!tolerant) throw error;
        configureOutput();
      }
      if (this.config.created) out.notice(`Created default config file at: ${this.config.configPath}`);
      for (const warning of this.config.warnings) out.warn(warning);
      // Not fatal: the daemon runs the wallpaper without the visualizer
      if (this.config.visualizerError) out.warn(`${this.config.visualizerError} (the visualizer stays off until this is fixed)`);

      const config = this.config.get();
      await this.ensureDirectories();
      this.logger = new Logger(config.paths.logfile);
      this.database.initialize(config.paths.database);
      await this.moveInbox(config.paths);

      this.logger.info('Application initialized successfully');
    } catch (error) {
      out.error(`Failed to initialize application: ${error.message}`);
      process.exit(1);
    }
  }

  // Unrated downloads left in the inbox's old place in the cache move to the new one, while no daemon runs (its
  // playlist holds their old paths; it moves them itself on its next start). A failure only warns.
  async moveInbox(paths) {
    try {
      if (await readState(paths.runtime)) return;
      const result = await moveLegacyInbox({ legacy: legacyInboxPath(), inbox: paths.inbox, database: this.database, logger: this.logger });
      if (result?.moved) out.notice(`Moved ${result.moved} unrated downloads to ${paths.inbox}`);
      if (result?.left) out.warn(`${result.left} files stay in ${legacyInboxPath()}; see the log`);
    } catch (error) {
      out.warn(`Could not move the inbox out of the cache: ${error.message}`);
      this.logger.error('Inbox move failed', { error: error.message, stack: error.stack });
    }
  }

  async ensureDirectories() {
    const { paths } = this.config.get();

    for (const dir of [paths.media, paths.trash, paths.inbox]) {
      await fs.ensureDir(dir);
    }
    await fs.ensureDir(paths.runtime, 0o700);
  }

  // Wraps a command handler so failures print their message instead of a stack trace
  action(handler) {
    return async (...args) => {
      try {
        await handler(...args);
      } catch (error) {
        this.logger.error(error.message, { stack: error.stack });
        out.error(error.message);
        process.exitCode = 1;
      }
    };
  }

  // Commands are registered here as they are ported to the new config and database layer
  setupCommands() {
    const display = new DisplayCommand(this.config, this.database, this.logger, { version });
    const importer = new ImportCommand(this.config, this.database, this.logger);
    const remover = new RemoveCommand(this.config, this.database, this.logger);
    const purger = new PurgeCommand(this.config, this.database, this.logger);
    const copies = new CopiesCommand(this.config, this.database, this.logger);
    const worker = new WorkerCommand(this.config, this.database, this.logger, { version });
    const rescanner = new RescanCommand(this.config, this.database, this.logger);
    const rating = new RatingCommand(this.config, this.database, this.logger);
    const menu = new MenuCommand(this.config, this.database, this.logger, { display, rating });
    const search = new SearchCommand(this.config, this.database, this.logger);
    const download = new DownloadCommand(this.config, this.database, this.logger);
    const list = new ListCommand(this.config, this.database, this.logger);
    const stats = new StatsCommand(this.config, this.database, this.logger);
    const tags = new TagsCommand(this.config, this.database);
    const completion = new CompletionCommand(this.config, this.database, this.logger);
    const systemd = new SystemdCommand(this.config, this.database, this.logger);
    const doctor = new DoctorCommand(this.config, this.database, this.logger, { version });
    const visualizer = new VisualizerCommand(this.config, this.database, this.logger);
    const screensaver = new ScreensaverCommand(this.config, this.database, this.logger);
    const web = new WebCommand(this.config, this.database, this.logger, { version });
    const audio = new AudioCommand(this.config, this.database, this.logger);
    const offload = new OffloadCommand(this.config, this.database, this.logger);
    const encodes = new EncodesCommand(this.config, this.database, this.logger);
    const monitorOption = ['-m, --monitor <name>', 'Target monitor (default: the one under the pointer)'];
    const randomOption = ['-r, --random', 'With filters, pick any matching item still ahead instead of the next one (default: display.order)'];
    const noRandomOption = ['--no-random', 'With filters, play the next matching item in the shuffled order'];
    const lineOption = ['-l, --line', 'Print the item as one aligned line (tab-separated when piped, for fzf)'];
    const headerOption = ['--header', 'Print column names above --line output (implies --line; fzf --header-lines=1)'];
    const jsonOption = ['--json', 'Print JSON on stdout (docs/specs/json.md); other messages go to stderr'];
    const queryOption = ['--query <queries...>', 'Only items a search with any of these exact queries found (quote each query)'];
    const tagOption = ['--tag <tags...>', 'Only items with all of these tags (shown under each item)'];
    const keywordsOption = ['--keywords <words...>', 'Match all words against searches, tags or filenames'];
    const imageDurationOption = ['--image-duration <time>', 'Show each image this long (90, 90s, 5m) until next --clear or a daemon restart'];
    const videoDurationOption = ['--video-duration <time>', 'Play each video about this long (0 loops forever) until next --clear or a daemon restart'];

    program
      .name('backdrop')
      .description(description)
      .version(version)
      .exitOverride()
      // With --json, stdout carries only the JSON document. --json with --line or --header is refused here, before
      // the command acts: refused in its printing, skip would have trashed an item and exited 1, so a retry skips another
      .hook('preAction', (root, command) => setJsonOutput(wantsJson(command.opts())));

    program
      .command('daemon')
      .description('Run the display daemon in the foreground')
      .option('--wallpaper', 'Run the wallpaper (the default)')
      .option('--no-wallpaper', 'Start without wallpapers (backdrop start --wallpaper turns them on)')
      .option('--visualizer', 'Run the visualizer even if visualizer.enabled is false')
      .option('--no-visualizer', 'Do not run the visualizer even if visualizer.enabled is true')
      // `backdrop restart` passes the preset that was in force, so the new daemon starts on it itself
      .addOption(new Option('--preset <name>').hideHelp())
      .addOption(new Option('--no-preset').hideHelp())
      .action(this.action(options => display.daemon(options)));

    const partOptions = command => command
      .option('--wallpaper', 'Only the wallpaper')
      .option('--visualizer', 'Only the visualizer');
    partOptions(program
      .command('start')
      .description('Start the display daemon in the background, or with --wallpaper/--visualizer only that part, or turn it on'))
      .action(this.action(options => display.start(options)));

    partOptions(program
      .command('stop')
      .description('Stop the display daemon, or with --wallpaper/--visualizer turn only that part off'))
      .action(this.action(options => display.stop(options)));

    program
      .command('restart')
      .description('Restart the daemon and a running backdrop web on this version, keeping what was on')
      .option('--if-stale', 'Only those running another version (just install runs this after an update)')
      .action(this.action(options => display.restart(options)));

    program
      .command('status')
      .description('Show the mode and what each monitor is playing')
      .option(...jsonOption)
      .action(this.action(options => display.status(options)));

    program
      .command('restack')
      .description('Find overlay windows (marked _BACKDROP_OVERLAY) and stack them and the visualizer above the wallpaper again')
      .option(...jsonOption)
      .action(this.action(options => display.restack(options)));

    program
      .command('current')
      .description('Show the item playing on a monitor')
      .option(...monitorOption)
      .option(...lineOption).option(...jsonOption)
      .option(...headerOption)
      .action(this.action(options => display.current(options)));

    program
      .command('next')
      .description('Play the next item and show it; filters and order given stay in effect until --clear or a daemon restart')
      .option(...monitorOption)
      .option(...randomOption)
      .option(...noRandomOption)
      .option(...queryOption).option(...tagOption).option(...keywordsOption)
      .option(...imageDurationOption).option(...videoDurationOption)
      .option('--clear', 'Drop the filters, order and durations earlier next or menu commands left in effect')
      .option(...lineOption).option(...jsonOption)
      .action(this.action(options => display.next(options)));

    program
      .command('prev')
      .description('Play the previous item and show it')
      .option(...monitorOption)
      .option(...lineOption).option(...jsonOption)
      .action(this.action(options => display.prev(options)));

    program
      .command('speed')
      .description('Set the playing video\'s speed and remember it (e.g. 0.8, +0.1, -0.1, reset)')
      .argument('<value>', 'Absolute speed, relative step, or reset')
      .option(...monitorOption)
      .action(this.action((value, options) => display.speed(value, options)));

    program
      .command('dim')
      .description('Darken the playing item and remember it (0-100, e.g. 30, +10, -10, reset)')
      .argument('<value>', 'Absolute amount, relative step, or reset')
      .option(...monitorOption)
      .action(this.action((value, options) => display.dim(value, options)));

    program
      .command('web')
      .description('Serve the web interface on 127.0.0.1 until Ctrl-C, printing its address (docs/specs/web.md)')
      .option('-p, --port <port>', 'Port to listen on (default: web.port, 7737; a taken one falls back to a free port)')
      .option('-o, --open', 'Open the page in the browser (the running server\'s when there is one)')
      .action(this.action(options => web.run(options)));

    program
      .command('bounce')
      .description('Play the playing video backwards at its end and forwards again, and remember it (on, off, toggle, reset)')
      .argument('<value>', 'on, off, toggle, or reset to follow display.video_loop')
      .option(...monitorOption)
      .action(this.action((value, options) => display.bounce(value, options)));

    program
      .command('copies')
      .description('Check the reversed and smoothed copies against their videos and the monitors; --sync has the daemon make them again')
      .option('-s, --sync', 'Have the daemon delete stale, unwanted and too-small copies and make the wanted ones again')
      .option('--json', 'Print the copies as JSON')
      .action(this.action(options => copies.run(options)));

    program
      .command('import')
      .description('Copy approved local media into the library (default: library.import_dirs)')
      .argument('[dirs...]', 'Directories to import from')
      .option('--retry', 'Check files once recorded as unsupported, too small or failed again, though unchanged')
      .action(this.action((dirs, options) => importer.import(dirs, options)));

    program
      .command('remove')
      .description('Permanently delete a library item and its file; imported originals are preserved')
      .argument('[id]', 'Media id (shown by backdrop current)')
      .option('--current', 'Remove the item playing on the target monitor')
      .option(...monitorOption)
      .action(this.action((id, options) => remover.remove(id, options)));

    program
      .command('purge')
      .description('Delete trash files skipped more than library.trash_days ago (the daemon also runs this daily)')
      .option('--dry-run', 'List what would be purged without deleting anything')
      .action(this.action(options => purger.purge(options)));

    program
      .command('menu')
      .description('Open a rofi menu to rate, navigate, adjust and switch the item under the pointer; menu visualizer for the visualizer')
      .addArgument(new Argument('[page]', 'visualizer: only the visualizer menu').choices(['main', 'visualizer']))
      .option(...monitorOption)
      .option('--style <style>', 'panel (buttons and a preview) or minimal (a list); default: menu.style')
      .option(...randomOption).option(...noRandomOption)
      .option(...queryOption).option(...tagOption).option(...keywordsOption)
      .option(...imageDurationOption).option(...videoDurationOption)
      // The menu stays open until q or Escape since 2.18.0; the old flag is still accepted
      .addOption(new Option('--stay').hideHelp())
      .action(this.action((page, options) => menu.open({ ...options, page })));

    program
      .command('rescan')
      .description('Probe library files again: fill in missing video frame rates, or with --all re-check every file')
      .option('--all', 'Re-check kind, size, duration and frame rate of every downloaded file')
      .action(this.action(options => rescanner.rescan(options)));

    program
      .command('mode')
      .description('Switch between video and image wallpapers')
      .argument('[mode]', 'video, image or toggle', 'toggle')
      .option(...monitorOption)
      .option(...lineOption).option(...jsonOption)
      .action(this.action((mode, options) => display.mode(mode, options)));

    program.command('tags')
      .description('List the tags of downloaded items with how many items carry each, most used first')
      .argument('[prefix]', 'Only tags starting with this')
      .option('--all', 'Count skipped items too (default: the new and kept ones that can play)')
      .option('--kind <kind>', 'Only video (with GIFs) or image items')
      .option('--limit <n>', `How many tags to list; 0 for all (default ${50})`)
      .option(...jsonOption)
      .action(this.action((prefix, options) => tags.run(prefix, options)));

    program.command('playlist')
      .description('Play only the items matching tags or searches, until cleared; without options show the filter')
      .option(...tagOption).option(...queryOption).option(...keywordsOption)
      .option('--clear', 'Drop the filter and play everything eligible again')
      .option(...jsonOption)
      .action(this.action(options => display.playlist(options)));

    program.command('keep')
      .description('Keep the current item with a rating from 1 to 3')
      .argument('[rating]', 'Rating', '1').option(...monitorOption)
      .option('-n, --next', 'Then play the next item and show it').option(...randomOption).option(...noRandomOption).option(...lineOption).option(...jsonOption)
      .action(this.action((value, options) => rating.keep(value, options)));
    program.command('skip')
      .description('Move the current item to trash, advance every monitor playing it and show the new item')
      .option(...monitorOption).option(...randomOption).option(...noRandomOption).option(...lineOption).option(...jsonOption).action(this.action(options => rating.skip(options)));
    program.command('undo')
      .description('Undo the latest rating and restore its file location')
      .option('--discard', 'Drop the latest rating from undo history without changing the item, when it cannot be restored')
      .action(this.action(options => rating.undo(options)));
    program.command('go-next')
      .description('Advance the target monitor after checking the current item has a rating, and show the new item')
      .option(...monitorOption).option(...randomOption).option(...noRandomOption).option(...lineOption).option(...jsonOption).action(this.action(options => rating.goNext(options)));

    for (const [name, method] of [['search-images', 'searchImages'], ['search-videos', 'searchVideos']]) {
      program.command(name).description('Search a source and save matching media for download')
        .argument('[query]', 'Search keywords (quote multiple words)')
        .option('--source <name>', 'Source adapter', 'pexels')
        .option('--per-page <number>', 'Results per page (1-80)')
        .option('--max-pages <number>', 'Pages to read at most, a request each (default: sources.<name>.max_pages, 0 for no limit)')
        .option('--orientation <type>', 'landscape, portrait or square')
        .option('--portrait', 'Only portrait media')
        .option('--min-size <size>', 'Minimum image size: large, medium or small')
        .option('--color <color>', 'Image color')
        .option('--resolution <WIDTHxHEIGHT>', 'Override detected monitor dimensions')
        .action(this.action((query, options) => search[method](query, options)));
    }
    program.command('download').description('Download pending media into the review inbox')
      .option('--total <number>', 'Maximum successful downloads', '50')
      .option('--type <type>', 'images, videos or both', 'both')
      .option('--source <name>', 'Restrict to one source')
      .option('--resolution <WIDTHxHEIGHT>', 'Override detected monitor dimensions')
      .option(...queryOption).option(...tagOption).option(...keywordsOption)
      .option('--upgrade', 'Replace downloaded media smaller than the monitors with a larger variant')
      .action(this.action(options => download.download(options)));
    program.command('pending').description('List media saved by searches and not yet downloaded, with their queries')
      .option('--number <number>', 'Limit results')
      .option('--type <type>', 'images, videos or both', 'both')
      .option('--source <name>', 'Restrict to one source')
      .option('--resolution <WIDTHxHEIGHT>', 'Override detected monitor dimensions')
      .option(...queryOption).option(...tagOption).option(...keywordsOption)
      .action(this.action(options => download.pending(options)));
    for (const [name, method] of [['list-images', 'listImages'], ['list-videos', 'listVideos']]) {
      program.command(name).description('List downloaded media and their current ratings')
        .option('--number <number>', 'Limit results')
        .option('--rated [orientation]', 'Kept items, optionally landscape, portrait or any')
        .option('--min-rating <rating>', 'Minimum current rating (1-3)')
        .option('--no-local', 'Exclude local imports')
        .option('--source <name>', 'Restrict to one source')
        .option('--status <status>', 'new, kept or skipped')
        .option(...queryOption).option(...tagOption).option(...keywordsOption)
        .option('--playlist <file>', 'Export matching existing files as M3U')
        .option('--interactive', 'Browse and rate the listed media')
        .option(...lineOption).option(...jsonOption)
        .option(...headerOption)
        .action(this.action(options => list[method](options)));
    }
    program.command('stats').description('Show library totals and last observed API quota')
      .option(...jsonOption)
      .action(this.action(options => stats.showStats(options)));
    program.command('completion').description('Print a shell completion script, e.g. backdrop completion zsh > "${fpath[1]}/_backdrop"')
      .argument('<shell>', SHELLS.join(' or '))
      .action(this.action(shell => completion.print(shell, program, version)));
    // Values for the completion scripts when sqlite3 is not installed; not listed in help or completion
    // man pages, made from this program and the config schema (src/utils/manpage.js); `npm run man` writes share/man
    program.command('man', { hidden: true }).argument('[section]', '1 for backdrop(1), 5 for backdrop-config(5)', '1')
      .action(this.action(section => printManPage(section, program, version)));
    program.command('worker', { hidden: true }).description('Encode one job for a daemon on another machine (offload.hosts), which runs this over SSH')
      .option('--hello', 'Print what this worker can do, as JSON, and exit')
      .action(this.action(options => worker.run(options)));
    program.command('complete-values', { hidden: true }).argument('<kind>', 'queries, tags or monitors')
      .action(this.action(kind => completion.printValues(kind)));
    program.command('visualizer').description('Apply the visualizer section to the running daemon (reload), list and switch presets (preset), try every instance and preset briefly (check), pick the preset automatically (auto, and prefer for the image it follows), or step through and rate the projectM presets (projectm)')
      .argument('<action>', VISUALIZER_ACTIONS.join(' or '))
      .argument('[name]', 'Preset to switch to, until the daemon restarts; with auto, on, off or toggle; with prefer, cover, wallpaper or toggle; with projectm, next, previous, lock, unlock, skip, 1, 2, 3, unrate or undo')
      .option('--next', 'Switch to the preset after the active one')
      .option('--clear', 'Go back to visualizer.preset')
      .option('--check', 'With reload: check every instance and preset first, and reload only if all run')
      .action(this.action((action, name, options) => visualizer.run(action, name, options)));
    program.command('screensaver').description('Show nothing but the wallpaper and visualizers on an empty workspace, until asked to stop: on, off, toggle (the default) or status')
      .addArgument(new Argument('[action]', 'What to do').choices(SCREENSAVER_ACTIONS).default('toggle'))
      .action(this.action(action => screensaver.run(action)));
    program.command('audio').description('Show which machine plays the music (audio_relay): status (the default) or, run by the other machine over SSH, watch')
      .addArgument(new Argument('[action]', 'What to do').choices(AUDIO_ACTIONS).default('status'))
      .option('--follow', 'With status: print it again on each change')
      .option(...jsonOption)
      .action(this.action((action, options) => audio.run(action, options)));
    program.command('offload').description('Encodes on other machines (offload.hosts): the workers running here and the switches (status, the default), whether this machine takes jobs (accept on|off|default) and sends them (send on|off|default), pause or resume every encode of this machine\'s daemon, or stop the workers running here')
      .addArgument(new Argument('[action]', 'What to do').choices(OFFLOAD_ACTIONS).default('status'))
      .argument('[value]', 'With accept and send: on, off or default (back to offload.accept or offload.send)')
      .option('--host <name>', 'Do it on that machine, over SSH')
      .option(...jsonOption)
      .action(this.action((action, value, options) => offload.run(action, value, options)));
    program.command('encodes').description('The background encodes (reversing for bounce, smoothing): what waits and when each starts (status, the default), the load it waits for (gate, written to the config), or start what waits now whatever the load until the queue is empty (force)')
      .addArgument(new Argument('[action]', 'What to do').choices(ENCODES_ACTIONS).default('status'))
      .addArgument(new Argument('[kind]', 'With gate and force: which queue').choices(['bounce', 'smooth', 'all']))
      .addArgument(new Argument('[value]', 'With force: on (the default) or off, back to the load gates').choices(['on', 'off']))
      .option('--idle-load <load>', 'With gate: the 5-minute load average per CPU to stay under before a job starts (display.<kind>_idle_load); none to start whatever the load, default for the default')
      .option('--idle-minutes <minutes>', 'With gate: how long the load stays under --idle-load first (display.<kind>_idle_minutes), or default')
      .option('--count <jobs>', 'With force: end the force after this many jobs, if the queue is not empty first')
      .option('--stop-load <load>', 'With gate: the 1-minute load average per CPU over which a running job stops, keeping its work (display.<kind>_stop_load), or default')
      .option(...jsonOption)
      .action(this.action((action, kind, value, options) => encodes.run(action, kind, value, options)));
    program.command('doctor').description('Check tools, the X display, the config, the daemon and the library, naming the fix for each problem')
      .option('--visualizer', 'Also start every visualizer and preset briefly (visualizer check)')
      .option(...jsonOption)
      .action(this.action(options => doctor.run(options)));
    program.command('systemd').description('Print a systemd user unit for the daemon, e.g. backdrop systemd > ~/.config/systemd/user/backdrop.service')
      .option('--web', 'The unit for `backdrop web` instead (backdrop-web.service)')
      .action(this.action(options => systemd.print(version, options)));
  }

  async run() {
    // The man pages come from the command tree alone: built on the defaults in memory, so no config file, database
    // or startup notice reaches them, and the page is the same on every machine
    if (process.argv[2] === 'man') {
      this.config.config = this.config.getDefaultConfig();
      this.config.userConfig = {};
      this.logger = { error() {}, warn() {}, info() {}, debug() {} };
    } else await this.initialize({ tolerant: process.argv[2] === 'doctor' });
    this.setupCommands();
    // The daemon logs its version at startup instead; --version prints it already; completion output is a script
    const args = process.argv.slice(2);
    if (!args.some(arg => ['-V', '--version', 'daemon', 'completion', 'complete-values', 'systemd', 'man', 'worker'].includes(arg))) printVersion(version);
    try {
      // Bare `backdrop` shows the status
      await program.parseAsync(args.length ? process.argv : [...process.argv, 'status']);
    } catch (error) {
      // exitOverride turns commander's own exits (--help, --version, usage errors) into errors
      // so the database closes and logs flush; commander has already printed the message
      if (error instanceof CommanderError) {
        process.exitCode = error.exitCode;
        return;
      }
      throw error;
    }
  }
}

ignoreClosedPipes();
const app = new BackdropApp();
app.run()
  .catch(error => {
    out.error(`Application error: ${error.stack ?? error}`);
    process.exitCode = 1;
  })
  .finally(() => app.database.close());
