#!/usr/bin/env -S node --disable-warning=ExperimentalWarning

import { program, Argument, CommanderError, Option } from 'commander';
import { createRequire } from 'module';
import { AUDIO_ACTIONS, ENCODES_ACTIONS, OFFLOAD_ACTIONS, SCREENSAVER_ACTIONS, SHELLS, VISUALIZER_ACTIONS } from './commands/actions.js';
import { configureOutput, ignoreClosedPipes, out, printVersion, setJsonOutput } from './utils/output.js';
import { asksForHelp, formatHelp, formatTopic, helpColors, helpWidth } from './utils/help.js';
import { COMMAND_HELP, PROGRAM_HELP } from './utils/helpText.js';

const { version } = createRequire(import.meta.url)('../package.json');

// An object whose methods wait for load() to give the real one, the first time one is called
function lazy(load) {
  let loaded;
  return new Proxy({}, { get: (_, method) => async (...args) => (await (loaded ??= load()))[method](...args) });
}

// Commands for a daemon already running, which a mistake in the config must not keep from it
const LENIENT_COMMANDS = ['status', 'stop', 'next', 'prev', 'mode', 'retry', 'keep', 'skip', 'undo', 'go-next'];

class BackdropApp {
  constructor() {
    this.config = null;
    this.database = null;
    this.logger = null;
  }

  // The config and database classes load here, not at the top: --help needs neither, and they were most of its time
  async load() {
    const [{ ConfigManager }, { DatabaseManager }] = await Promise.all([
      import('./config/ConfigManager.js'), import('./database/DatabaseManager.js')
    ]);
    this.config = new ConfigManager();
    this.database = new DatabaseManager();
  }

  // tolerant (backdrop doctor) keeps going on invalid config values, which the command then reports; output
  // falls back to its defaults when output.* is among them. lenient (LENIENT_COMMANDS) warns of them and uses the defaults in
  // their place, but for a path: a wrong one would have files moved, or another daemon asked.
  async initialize({ tolerant = false, lenient = false } = {}) {
    try {
      // Only the daemon writes converted old load values back into the file (convertAbsoluteLoads)
      await this.config.initialize({ tolerant: tolerant || lenient, writeConversions: process.argv[2] === 'daemon' });
      const invalid = lenient ? this.config.defaultInvalid() : [];
      try {
        configureOutput({ config: this.config });
      } catch (error) {
        if (!tolerant) throw error;
        configureOutput();
      }
      if (this.config.created) out.notice(`Created default config file at: ${this.config.configPath}`);
      for (const error of invalid) out.warn(`${error} (the default is used)`);
      for (const warning of this.config.warnings) out.warn(warning);
      // Not fatal: the daemon runs the wallpaper without the visualizer
      if (this.config.visualizerError) out.warn(`${this.config.visualizerError} (the visualizer stays off until this is fixed)`);

      const config = this.config.get();
      await this.ensureDirectories();
      const { Logger } = await import('./utils/Logger.js');
      this.logger = new Logger(config.paths.logfile);
      this.database.initialize(config.paths.database, { backupKeep: config.library.backup_keep });
      this.database.setLooks(config.library.looks);
      const { migrationBackup: backup } = this.database;
      if (backup?.path) this.logger.info('Database backed up before its migration', backup);
      else if (backup) this.logger.warn('The database was migrated without a backup', backup);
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
    const [{ readState }, { moveLegacyInbox }, { legacyInboxPath }] = await Promise.all([
      import('./display/state.js'), import('./library/inbox.js'), import('./config/ConfigManager.js')
    ]);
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
    const { default: fs } = await import('fs-extra');

    for (const dir of [paths.media, paths.trash, paths.inbox]) {
      await fs.ensureDir(dir);
    }
    const { ensurePrivateDir } = await import('./utils/privateDir.js');
    ensurePrivateDir(paths.runtime);
  }

  // Wraps a command handler so failures print their message instead of a stack trace
  action(handler) {
    return async (...args) => {
      try {
        await handler(...args);
      } catch (error) {
        if (!error.logged) this.logger.error(error.message, { stack: error.stack });
        out.error(error.message);
        process.exitCode = 1;
      }
    };
  }

  // Commands are registered here as they are ported to the new config and database layer
  setupCommands() {
    // Each command's code is loaded when it runs: loading them all took most of every command's time
    const command = (name, options) => lazy(async () => {
      const loaded = await import(`./commands/${name}.js`);
      return new loaded[name](this.config, this.database, this.logger, options);
    });
    const display = command('DisplayCommand', { version });
    const importer = command('ImportCommand');
    const remover = command('RemoveCommand');
    const purger = command('PurgeCommand');
    const copies = command('CopiesCommand');
    const worker = command('WorkerCommand', { version });
    const sync = command('SyncCommand');
    const notifyWait = command('NotifyWaitCommand');
    const history = command('HistoryCommand');
    const rescanner = command('RescanCommand');
    const rating = command('RatingCommand');
    // Given no display or rating: the menu calls the services, whose results it needs, not the commands that print them
    const menu = command('MenuCommand');
    const search = command('SearchCommand');
    const download = command('DownloadCommand');
    const list = command('ListCommand');
    const stats = command('StatsCommand');
    const tags = command('TagsCommand');
    const completion = command('CompletionCommand');
    const systemd = command('SystemdCommand');
    const doctor = command('DoctorCommand', { version });
    const visualizer = command('VisualizerCommand');
    const screensaver = command('ScreensaverCommand');
    const web = command('WebCommand', { version });
    const audio = command('AudioCommand');
    const offload = command('OffloadCommand');
    const encodes = command('EncodesCommand');
    const monitorOption = ['-m, --monitor <NAME>', 'Target monitor (default: the one under the pointer)'];
    const randomOption = ['-r, --random', 'With filters, pick any matching item still ahead instead of the next one (default: display.order)'];
    const noRandomOption = ['--no-random', 'With filters, play the next matching item in the shuffled order'];
    const lineOption = ['-l, --line', 'Print the item as one aligned line, tab-separated when piped, for fzf'];
    const headerOption = ['--header', 'Print column names above --line output, for fzf --header-lines=1; implies --line'];
    const jsonOption = ['--json', 'Print JSON on stdout and other messages on stderr; see docs/specs/json.md'];
    const queryOption = ['--query <QUERY...>', 'Only items a search with any of these exact queries found; quote each query'];
    const tagOption = ['--tag <TAG...>', 'Only items with all of these tags, as clouds or look:quiet (backdrop tags lists them)'];
    const whereOption = ['--where <CONDITION...>', 'Only items that look so, as "brightness<0.3" or "dark blue>30%" (backdrop --help, Filters)'];
    const keywordsOption = ['--keywords <WORD...>', 'Match all words against searches, tags or filenames'];
    const imageDurationOption = ['--image-duration <TIME>', 'Show each image this long, as 90, 90s or 5m, until --clear or a daemon restart'];
    const videoDurationOption = ['--video-duration <TIME>', 'Play each video about this long, until --clear or a daemon restart; 0 loops forever'];

    program
      .name('backdrop')
      .version(version, '-V, --version', 'Print the version')
      .exitOverride()
      // help-format v1 (src/utils/help.js); set before the commands are added, which copy it
      .configureHelp({ formatHelp: command => formatHelp(command, { width: helpWidth(), color: helpColors(), filters: this.filterHelp }) })
      .configureOutput({ getOutHasColors: () => helpColors(), getOutHelpWidth: () => helpWidth() })
      // With --json, stdout carries only the JSON document. --json with --line or --header is refused here, before
      // the command acts: refused in its printing, skip would have trashed an item and exited 1, so a retry skips another
      .hook('preAction', async (root, command) => {
        const { wantsJson } = await import('./utils/mediaView.js');
        let json;
        try {
          json = wantsJson(command.opts());
        } catch (error) {
          // A usage error, as commander's own: said once on stderr, exit 1, no stack
          command.error(`error: ${error.message}`);
        }
        setJsonOutput(json);
      });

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
      .addOption(new Option('--monitor-presets <json>').hideHelp())
      .addOption(new Option('--monitors-off <names>').hideHelp())
      .addOption(new Option('--visualizer-live <json>').hideHelp())
      .action(this.action(options => display.daemon(options)));

    const partOptions = command => command
      .option('--wallpaper', 'Only the wallpaper')
      .option('--visualizer', 'Only the visualizer')
      .option('-m, --monitor <MONITOR>', 'Only that monitor, wallpaper and visualizer');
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
      .command('retry')
      .description('Try a wallpaper given up after failing again and again now')
      .argument('[MONITOR]', 'The monitor (default: every one given up)')
      .option('-H, --hung', 'Play the items dropped for hanging mpv again (alone: only those)')
      .action(this.action((monitor, options) => display.retry(monitor, options)));

    program
      .command('span')
      .description('One wallpaper over every monitor, for panoramas')
      .addArgument(new Argument('[value]', 'on, off, toggle or reset; none shows the span').choices(['on', 'off', 'toggle', 'reset']))
      .option(...jsonOption)
      .action(this.action((value, options) => display.span(value, options)));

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
      .command('history')
      .description('Show what the monitors played lately, newest first')
      .option('-m, --monitor <NAME>', 'Only that monitor')
      .option('-n, --limit <N>', 'How many plays to show (default: 20)')
      .option(...jsonOption)
      .action(this.action(options => history.run(options)));

    program
      .command('next')
      .description('Play the next item and show it; filters and order given stay in effect until --clear or a daemon restart')
      .option(...monitorOption)
      .option(...randomOption)
      .option(...noRandomOption)
      .option(...queryOption).option(...tagOption).option(...keywordsOption).option(...whereOption)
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
      .option('-p, --port <PORT>', 'Port to listen on; a taken one falls back to a free port (default: web.port, 7737)')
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
      .argument('[dirs...]', 'Folders or media files to import from')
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
      .addArgument(new Argument('[page]', 'Which menu').choices(['main', 'visualizer']))
      .option(...monitorOption)
      .option('--style <STYLE>', 'panel: buttons and a preview; minimal: a list (panel, minimal; default: menu.style)')
      .option(...randomOption).option(...noRandomOption)
      .option(...queryOption).option(...tagOption).option(...keywordsOption).option(...whereOption)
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
      .option('--kind <KIND>', 'Only videos (with GIFs) or images (video, image)')
      .option('--limit <N>', 'How many tags to list; 0 for all (default: 50)')
      .option(...jsonOption)
      .action(this.action((prefix, options) => tags.run(prefix, options)));

    program.command('playlist')
      .description('Play only the items matching a filter or a saved playlist, until cleared; without options show both')
      .argument('[name]', 'A saved playlist')
      .option(...tagOption).option(...queryOption).option(...keywordsOption).option(...whereOption)
      .option('--min-rating <RATING>', 'Only items rated at least this, 1 to 3')
      .option('--kind <KIND>', 'Switch to this mode as well (video, image)')
      .option('--save <NAME>', 'Save these filters, or the one in force, as a playlist, without playing it')
      .option('--replace', 'With --save, replace the playlist of that name')
      .option('--remove <NAME>', 'Delete a saved playlist')
      .option('--clear', 'Drop the filter and play everything eligible again')
      .option(...jsonOption)
      .action(this.action((name, options) => display.playlist(name, options)));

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
        .option('--source <NAME>', 'Source adapter', 'pexels')
        .option('--per-page <N>', 'Results per page, 1 to 80')
        .option('--max-pages <N>', 'Pages to read at most, a request each; 0 for no limit (default: sources.NAME.max_pages)')
        .option('--orientation <ORIENTATION>', 'Only this orientation (landscape, portrait, square)')
        .option('--portrait', 'Only portrait media')
        .option('--min-size <SIZE>', 'Minimum image size (large, medium, small)')
        .option('--color <COLOR>', 'Only images of this color, as the source names them')
        .option('--resolution <WIDTHxHEIGHT>', 'Size to choose for, instead of the monitors\'')
        .action(this.action((query, options) => search[method](query, options)));
    }
    program.command('download').description('Download pending media into the review inbox')
      .option('--total <N>', 'Most downloads that succeed', '50')
      .option('--type <TYPE>', 'Which kinds (images, videos, both)', 'both')
      .option('--source <NAME>', 'Only this source')
      .option('--resolution <WIDTHxHEIGHT>', 'Size to choose for, instead of the monitors\'')
      .option(...queryOption).option(...tagOption).option(...keywordsOption)
      .option('--upgrade', 'Replace downloaded media smaller than the monitors with a larger variant')
      .action(this.action(options => download.download(options)));
    program.command('pending').description('List media saved by searches and not yet downloaded, with their queries')
      .option('--number <N>', 'Most items to list')
      .option('--type <TYPE>', 'Which kinds (images, videos, both)', 'both')
      .option('--source <NAME>', 'Only this source')
      .option('--resolution <WIDTHxHEIGHT>', 'Size to choose for, instead of the monitors\'')
      .option(...queryOption).option(...tagOption).option(...keywordsOption)
      .action(this.action(options => download.pending(options)));
    for (const [name, method] of [['list-images', 'listImages'], ['list-videos', 'listVideos']]) {
      program.command(name).description('List downloaded media and their current ratings')
        .option('--number <N>', 'Most items to list')
        .option('--rated [ORIENTATION]', 'Only kept items, of this orientation if given (landscape, portrait, any)')
        .option('--min-rating <RATING>', 'Only items rated at least this, 1 to 3')
        .option('--no-local', 'Exclude local imports')
        .option('--source <NAME>', 'Only this source')
        .option('--status <STATUS>', 'Only items with this status (new, kept, skipped)')
        .option(...queryOption).option(...tagOption).option(...keywordsOption).option(...whereOption)
        .option('--playlist <FILE>', 'Write the matching files that exist as an M3U playlist')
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
      .action(this.action(section => import('./utils/manpage.js').then(({ printManPage }) => printManPage(section, program, version))));
    program.command('notify-wait', { hidden: true }).description('Show a playing notification with Keep and Skip and rate from it (started by backdrop itself)')
      .requiredOption('--monitor <MONITOR>', 'The monitor it was shown for').requiredOption('--media <ID>', 'The item it shows')
      .argument('<args...>', 'notify-send\'s arguments')
      .action(this.action((args, options) => notifyWait.run(args, options)));
    program
      .command('sync')
      .description('Sync ratings, undo, speed and bounce with another machine')
      .addArgument(new Argument('[action]', 'now or status; none syncs now').choices(['now', 'status']))
      .option('--peer <HOST>', 'The machine to sync with, an SSH destination (default: sync.peer)')
      .option('--no-download', 'Leave the items kept there without a file here undownloaded')
      .option('-q, --quiet', 'Print nothing but errors (the daemon runs it so)')
      .addOption(new Option('--downloads', 'Only download the items kept there without a file here (the daemon runs it so)').hideHelp())
      .addOption(new Option('--serve', 'The other end of a sync, over stdin and stdout (run over SSH)').hideHelp())
      .option(...jsonOption)
      .action(this.action((action, options) => sync.run(action ?? 'now', options)));
    program.command('worker', { hidden: true }).description('Encode one job for a daemon on another machine (offload.hosts), which runs this over SSH')
      .option('--hello', 'Print what this worker can do, as JSON, and exit')
      .action(this.action(options => worker.run(options)));
    program.command('complete-values', { hidden: true }).argument('<kind>', 'queries, tags, monitors or topics')
      .action(this.action(kind => completion.printValues(kind, program)));
    program.command('visualizer').description('Apply the visualizer section to the running daemon (reload), list and switch presets (preset), pick what is behind them all (background), change looks by themselves (random), name the looks selected on the screen (label), darken bright backgrounds (veil), take the presets\' screenshots (shots), try every instance and preset briefly (check), pick the preset automatically (auto, and prefer for the image it follows), step through and rate the projectM presets (projectm), add a preset of GLava\'s gallery to the config (import), or show one on the desktop unsaved (try)')
      .argument('<action>', VISUALIZER_ACTIONS.join(' or '))
      .argument('[name]', 'Preset to switch to, until the daemon restarts; with auto, on, off or toggle; with prefer, cover, wallpaper or toggle; with background, its name; with random, presets, glava, styles or backgrounds; with rate, 0 to 3 or none; with label, off, change or always; with veil, off, light, medium or strong; with shots, the preset; with projectm, next, previous, lock, unlock, skip, 1, 2, 3, unrate, undo or retry-slow; with import and try, the preset file')
      .argument('[value]', 'With random: now, off, song or minutes; with rate: the preset (default: the one shown); with import: the preset\'s name here')
      .option('--next', 'Switch to the next preset')
      .option('--previous', 'Switch to the previous one')
      .option('--clear', 'Go back to visualizer.preset (with -m, the monitor to the preset for all); with background: each preset\'s own again; with try: drop the unsaved changes')
      .option('--check', 'With reload: check every instance and preset first, and reload only if all run')
      .option('--all', 'With shots: every preset, not only those without a screenshot')
      .option('--settle <SECONDS>', 'With shots: how long each preset plays before its screenshot (5 to 300; default: 30)')
      .option('--replace', 'With import: write over a preset of that name')
      .option('-m, --monitor <MONITOR>', 'With preset: that monitor\'s own preset, until the daemon restarts; with random presets: its own random presets; with rate: the preset it shows; with shots: the monitor to take them on')
      .action(this.action((action, name, value, options) => visualizer.run(action, name, { ...options, value })));
    program.command('screensaver').description('Show nothing but the wallpaper and visualizers on an empty workspace, until asked to stop: on, off, toggle (the default) or status')
      .addArgument(new Argument('[action]', 'What to do').choices(SCREENSAVER_ACTIONS).default('toggle'))
      .action(this.action(action => screensaver.run(action)));
    program.command('audio').description('Show which machine plays the music (audio_relay): status (the default), hold a role by hand, or, run by the other machine over SSH, watch')
      .addArgument(new Argument('[action]', 'What to do').choices(AUDIO_ACTIONS).default('status'))
      .argument('[value]', 'With hold: server, client or auto')
      .option('--follow', 'With status: print it again on each change')
      .option(...jsonOption)
      .action(this.action((action, value, options) => audio.run(action, options, value)));
    program.command('offload').description('Encodes on other machines (offload.hosts): the workers running here and the switches (status, the default), whether this machine takes jobs (accept on|off|default) and sends them (send on|off|default), pause or resume every encode of this machine\'s daemon, or stop the workers running here')
      .addArgument(new Argument('[action]', 'What to do').choices(OFFLOAD_ACTIONS).default('status'))
      .argument('[value]', 'With accept and send: on, off or default (back to offload.accept or offload.send)')
      .option('--host <NAME>', 'Do it on that machine, over SSH')
      .option(...jsonOption)
      .action(this.action((action, value, options) => offload.run(action, value, options)));
    program.command('encodes').description('The background encodes (reversing for bounce, smoothing): what waits and when each starts (status, the default), the load it waits for (gate, written to the config), or start what waits now whatever the load until the queue is empty (force)')
      .addArgument(new Argument('[action]', 'What to do').choices(ENCODES_ACTIONS).default('status'))
      .addArgument(new Argument('[kind]', 'With gate and force: which queue').choices(['bounce', 'smooth', 'all']))
      .addArgument(new Argument('[value]', 'With force: on (the default) or off, back to the load gates').choices(['on', 'off']))
      .option('--idle-load <LOAD>', 'With gate: the 5-minute load average per CPU to stay under before a job starts; none for any load, default for the default (display.KIND_idle_load)')
      .option('--idle-minutes <MINUTES>', 'With gate: how long the load stays under --idle-load first, or default (display.KIND_idle_minutes)')
      .option('--count <JOBS>', 'With force: end the force after this many jobs, if the queue is not empty first')
      .option('--stop-load <LOAD>', 'With gate: the 1-minute load average per CPU over which a running job stops, keeping its work, or default (display.KIND_stop_load)')
      .option(...jsonOption)
      .action(this.action((action, kind, value, options) => encodes.run(action, kind, value, options)));
    program.command('doctor').description('Check tools, the X display, the config, the daemon and the library, naming the fix for each problem')
      .option('--visualizer', 'Also start every visualizer and preset briefly (visualizer check)')
      .option('--fix', 'Move misplaced library files to their status\'s folder, and files no item names out of the library')
      .option(...jsonOption)
      .action(this.action(options => doctor.run(options)));
    program.command('systemd').description('Print a systemd user unit for the daemon, e.g. backdrop systemd > ~/.config/systemd/user/backdrop.service')
      .option('--web', 'The unit for `backdrop web` instead (backdrop-web.service)')
      .action(this.action(options => systemd.print(version, options)));
    applyHelpText(program);
  }

  async run() {
    const silent = { error() {}, warn() {}, info() {}, debug() {} };
    // Help needs no config, database or daemon, so a broken config cannot break it, and it writes nothing
    const help = asksForHelp(process.argv.slice(2));
    if (help) this.logger = silent;
    else {
      await this.load();
      // The man pages come from the command tree alone: built on the defaults in memory, so no config file, database
      // or startup notice reaches them, and the page is the same on every machine
      if (process.argv[2] === 'man') {
        this.config.config = this.config.getDefaultConfig();
        this.config.userConfig = {};
        this.logger = silent;
      } else await this.initialize({ tolerant: process.argv[2] === 'doctor', lenient: LENIENT_COMMANDS.includes(process.argv[2] ?? 'status') });
    }
    if (help) {
      const { FILTER_NOTE, filterRows } = await import('./library/filterHelp.js');
      this.filterHelp = { note: FILTER_NOTE, rows: filterRows() };
    }
    this.setupCommands();
    // backdrop help VALUE: the page of a switch value or operand word (src/utils/helpTopics.js); a command's name
    // gives that command's help, as Commander does
    if (help && process.argv[2] === 'help' && process.argv[3] && !program.commands.some(command => command.name() === process.argv[3])) {
      const { helpTopic } = await import('./utils/helpTopics.js');
      const topic = helpTopic(program, process.argv[3]);
      if (!topic) {
        out.error(`Unknown help topic: ${process.argv[3]} (a command, or a value a switch or operand takes, such as look:dark)`);
        process.exitCode = 1;
      } else process.stdout.write(formatTopic(topic, { width: helpWidth(), color: helpColors() }));
      return;
    }
    // The daemon logs its version at startup instead; --version prints it already; completion output is a script
    const args = process.argv.slice(2);
    if (!help && !args.some(arg => ['-V', '--version', 'daemon', 'completion', 'complete-values', 'systemd', 'man', 'worker', 'notify-wait'].includes(arg))) printVersion(version);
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

// Each command's line-1 summary, description and help sections from src/utils/helpText.js
export function applyHelpText(root) {
  root.summary(PROGRAM_HELP.summary).description(PROGRAM_HELP.description);
  root._backdropHelp = PROGRAM_HELP;
  for (const command of root.commands) {
    const spec = COMMAND_HELP[command.name()];
    if (!spec) continue;
    command.summary(spec.summary).description(spec.description ?? '');
    command._backdropHelp = spec;
  }
}

ignoreClosedPipes();
const app = new BackdropApp();
app.run()
  .catch(error => {
    out.error(`Application error: ${error.stack ?? error}`);
    process.exitCode = 1;
  })
  .finally(() => app.database?.close());
