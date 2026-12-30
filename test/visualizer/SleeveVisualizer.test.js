import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { SleeveVisualizer, fileStamp, olderVersion } from '../../src/visualizer/SleeveVisualizer.js';
import { createVisualizer } from '../../src/visualizer/index.js';
import { visualizerSettings } from '../../src/visualizer/settings.js';

describe('SleeveVisualizer', () => {
  const monitor = { name: 'DP-3' };
  const geometry = { x: 0, y: 320, width: 2560, height: 800 };
  const adapterFor = (sleeve, exec = async () => { throw new Error('not installed'); }) => {
    const settings = visualizerSettings({ engine: 'sleeve', sleeve });
    return createVisualizer(settings, { ...settings.instances[0], name: 'lyrics' }, { runtimeDir: '/nonexistent', exec });
  };

  it('is the adapter for the sleeve engine', () => {
    expect(adapterFor({})).to.be.instanceOf(SleeveVisualizer);
  });

  it('starts as the contract says, passing only the options set', () => {
    const { file, args } = adapterFor({}).command(monitor, geometry);
    expect(file).to.equal('sleeve');
    expect(args).to.deep.equal([
      'shell', '--managed', '--geometry', '2560x800+0+320', '--title', 'backdrop-visualizer-DP-3-lyrics', '--instance', 'DP-3-lyrics'
    ]);
  });

  it('passes each option that is set, and a configured path', () => {
    const { file, args } = adapterFor({ now: 'full', now_position: 'bottom-left', lyrics_align: 'center', no_sandbox: true, command: '/opt/sleeve' }).command(monitor, geometry);
    expect(file).to.equal('/opt/sleeve');
    expect(args.slice(8)).to.deep.equal(['--now', 'full', '--now-position', 'bottom-left', '--lyrics-align', 'center', '--no-sandbox']);
  });

  it('loads from the server\'s sleeved and names its page with this machine while the relay follows it', () => {
    const settings = visualizerSettings({ engine: 'sleeve', sleeve: {} });
    let route = { url: 'http://127.0.0.1:41000/', socket: '/run/peer.sock', page: 'minerva' };
    const adapter = createVisualizer(settings, { ...settings.instances[0], name: 'lyrics' }, { runtimeDir: '/nonexistent', route: () => route });
    expect(adapter.command(monitor, geometry).args).to.deep.equal([
      'shell', '--managed', '--geometry', '2560x800+0+320', '--url', 'http://127.0.0.1:41000/',
      '--title', 'backdrop-visualizer-DP-3-lyrics', '--instance', 'minerva-DP-3-lyrics'
    ]);
    expect(adapter.display(monitor, { reset: true }).args).to.deep.equal(['ctl', '--socket', '/run/peer.sock', 'display', '--instance', 'minerva-DP-3-lyrics', '--reset']);
    expect(adapter.title(monitor)).to.equal('backdrop-visualizer-DP-3-lyrics');
    route = null;
    expect(adapter.display(monitor, { reset: true }).args).to.deep.equal(['ctl', 'display', '--instance', 'DP-3-lyrics', '--reset']);
  });

  it('gives a shell from sleeve 0.105.0 the forwarded socket, which says the server\'s token', () => {
    const settings = visualizerSettings({ engine: 'sleeve', sleeve: {} });
    let route = { url: 'http://127.0.0.1:41000/', socket: '/run/peer.sock', page: 'minerva' };
    const adapter = createVisualizer(settings, { ...settings.instances[0], name: 'lyrics' }, { runtimeDir: '/nonexistent', route: () => route });
    adapter.version = '0.105.0';
    expect(adapter.command(monitor, geometry).args.slice(3, 9)).to.deep.equal(['2560x800+0+320', '--url', 'http://127.0.0.1:41000/', '--socket', '/run/peer.sock', '--title']);
    adapter.version = '0.104.0';
    expect(adapter.command(monitor, geometry).args).to.not.include('--socket');
    adapter.version = '0.105.0';
    route = null;
    expect(adapter.command(monitor, geometry).args).to.not.include('--socket');
  });

  it('has a window title the manager can find', () => {
    expect(adapterFor({}).title(monitor)).to.equal('backdrop-visualizer-DP-3-lyrics');
  });

  it('builds sleeve ctl display, by page name', () => {
    const adapter = adapterFor({});
    expect(adapter.display(monitor, { reset: true }).args).to.deep.equal(['ctl', 'display', '--instance', 'DP-3-lyrics', '--reset']);
    expect(adapter.display(monitor, { visible: false }).args.at(-1)).to.equal('--hide');
    expect(adapter.display(monitor, { visible: true }).args.at(-1)).to.equal('--show');
    expect(adapter.display(monitor, { look: { now: 'full', nowPosition: 'top-right', lyricsAlign: 'left' } }).args.slice(4))
      .to.deep.equal(['--preset', 'full', '--position', 'top-right', '--align', 'left']);
  });

  it('runs the lyrics in a row only with sleeve 0.97.0 here and in sleeved', async () => {
    const style = { '--lyrics-row-gap': '4em', '--lyrics-fade-side': '20%' };
    const settings = visualizerSettings({ engine: 'sleeve', sleeve: { lyrics_direction: 'horizontal', style } });
    const sent = async (version, sleeved) => {
      const adapter = new SleeveVisualizer(settings, { ...settings.instances[0], name: 'lyrics' }, { exec: async () => version, sleevedVersion: () => sleeved });
      await adapter.prepare();
      return { start: adapter.command(monitor, geometry).args.slice(8), live: adapter.displayChange(monitor, { look: settings.instances[0].sleeve }),
        ctl: adapter.display(monitor, { look: { lyricsDirection: 'vertical' } }).args.slice(4), features: adapter.features };
    };
    const taken = await sent('0.97.0', null);
    expect(taken.start).to.deep.equal(['--lyrics-direction', 'horizontal', '--style=--lyrics-row-gap=4em', '--style=--lyrics-fade-side=20%']);
    expect(taken.live).to.deep.equal({ instance: 'DP-3-lyrics', direction: 'horizontal', style });
    expect(taken.ctl).to.deep.equal(['--direction', 'vertical']);
    for (const [version, sleeved] of [['0.96.0', null], ['0.97.0', '0.95.0']]) {
      const older = await sent(version, sleeved);
      expect(older).to.deep.include({ start: [], live: { instance: 'DP-3-lyrics' }, ctl: [] });
      expect(older.features).to.not.equal(taken.features);
    }
  });

  it('shows the artist\'s pictures only with sleeve 0.110.0 here and in sleeved, the cover before', async () => {
    const style = { '--now-art': 'artist' };
    const settings = visualizerSettings({ engine: 'sleeve', sleeve: { background: 'artist', lyrics_background: 'artist@0.6', style } });
    const sent = async (version, sleeved) => {
      const adapter = new SleeveVisualizer(settings, { ...settings.instances[0], name: 'lyrics' }, { exec: async () => version, sleevedVersion: () => sleeved });
      await adapter.prepare();
      const args = adapter.command(monitor, geometry).args;
      return { background: args[args.indexOf('--background') + 1], lyrics: args[args.indexOf('--lyrics-background') + 1], styled: args.includes('--style=--now-art=artist'),
        live: adapter.displayChange(monitor, { look: settings.instances[0].sleeve }), features: adapter.features };
    };
    const taken = await sent('0.110.0', '0.110.0');
    expect(taken).to.deep.include({ background: 'artist', lyrics: 'artist@0.6', styled: true });
    expect(taken.live).to.deep.include({ background: 'artist', lyricsBackground: 'artist@0.6', style });
    for (const [version, sleeved] of [['0.109.0', null], ['0.110.0', '0.109.0']]) {
      const older = await sent(version, sleeved);
      expect(older).to.deep.include({ background: 'cover', lyrics: 'cover@0.6', styled: false });
      expect(older.live).to.deep.include({ background: 'cover', lyricsBackground: 'cover@0.6' });
      expect(older.features).to.not.equal(taken.features);
    }
  });

  it('writes colors as one JSON line, and nothing until there are some', () => {
    const adapter = adapterFor({});
    const colors = { background: '#102030', main: [{ color: '#aabbcc', share: 0.6 }] };
    expect(adapter.colorLines(colors)).to.deep.equal([`${JSON.stringify(colors)}\n`]);
    expect(adapter.colorLines({})).to.deep.equal([]);
    expect(adapter.colorLines(null)).to.deep.equal([]);
  });

  it('asks sleeve its version once, until its files change', async () => {
    let [asked, stamp] = [0, 'a'];
    const versions = new Map();
    const exec = async () => { asked++; return '0.90.0\n'; };
    const prepared = async () => {
      const adapter = new SleeveVisualizer({}, { name: 'lyrics', sleeve: {} }, { exec, versions, stamp: async () => stamp });
      await adapter.prepare();
      return adapter;
    };
    await prepared();
    expect((await prepared()).version).to.equal('0.90.0');
    expect(asked).to.equal(1);
    stamp = 'b';
    const adapter = await prepared();
    expect(asked).to.equal(2);
    // A sleeved of another version asks at once
    await adapter.readVersion();
    expect(asked).to.equal(3);
    // A command whose files are not known is asked each time
    stamp = null;
    await prepared();
    await prepared();
    expect(asked).to.equal(5);
  });

  it('stamps a command by its file and package', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stamp-'));
    try {
      await fs.outputFile(path.join(dir, 'bin', 'sleeve'), 'x');
      await fs.outputFile(path.join(dir, 'package.json'), '{}');
      const stamp = () => fileStamp('sleeve', { searchPath: `/nowhere:${path.join(dir, 'bin')}` });
      const first = await stamp();
      expect(first).to.contain('package.json');
      expect(await stamp()).to.equal(first);
      await fs.writeFile(path.join(dir, 'package.json'), '{ }');
      expect(await stamp()).to.not.equal(first);
      expect(await fileStamp('sleeve', { searchPath: '/nowhere' })).to.equal(null);
    } finally {
      await fs.remove(dir);
    }
  });

  it('has nothing to prepare', async () => {
    await adapterFor({}).prepare();
  });

  describe('the wallpaper layer', () => {
    const screen = { name: 'DP-3', width: 2560, height: 1440 };
    const whole = { x: 0, y: 0, width: 2560, height: 1440 };
    const version = text => async () => `${text}\n`;

    it('passes the areas and background at the start and over ctl', async () => {
      const adapter = adapterFor({ lyrics_area: '33%x100%+0+0', now_area: '67%x100%+33%+0', background: '#10203099' }, version('0.37.0'));
      await adapter.prepare();
      expect(adapter.command(monitor, geometry).args.slice(8)).to.deep.equal([
        '--lyrics-area', '33%x100%+0+0', '--now-area', '67%x100%+33%+0', '--background', '#10203099'
      ]);
      expect(adapter.display(monitor, { look: { lyricsArea: '50%x100%+0+0', nowArea: null, background: 'cover@0.6' } }).args.slice(4))
        .to.deep.equal(['--lyrics-area', '50%x100%+0+0', '--background', 'cover@0.6']);
    });

    it('maps below by itself for a window filling its monitor, only on a sleeve that knows the option', async () => {
      const current = adapterFor({}, version('0.36.0'));
      await current.prepare();
      expect(current.command(screen, whole).args).to.include('--map-below');
      expect(current.command(screen, { x: 0, y: 1000, width: 2560, height: 440 }).args).to.not.include('--map-below');

      const old = adapterFor({}, version('0.33.0'));
      await old.prepare();
      expect(old.command(screen, whole).args).to.not.include('--map-below');
      const unknown = adapterFor({});
      await unknown.prepare();
      expect(unknown.command(screen, whole).args).to.not.include('--map-below');
    });

    it('lets map_below override that, either way', async () => {
      const off = adapterFor({ map_below: false }, version('0.37.0'));
      await off.prepare();
      expect(off.command(screen, whole).args).to.not.include('--map-below');
      const on = adapterFor({ map_below: true }, version('0.37.0'));
      await on.prepare();
      expect(on.command(screen, { x: 0, y: 0, width: 100, height: 100 }).args).to.include('--map-below');
    });

    it('passes the style at the start and over ctl, one --style each, only to a sleeve that knows it', async () => {
      const style = { '--art-size': '512', '--art-animation': 'sleeve-art-swirl' };
      const current = adapterFor({ style }, version('0.46.0'));
      await current.prepare();
      expect(current.command(monitor, geometry).args.slice(8)).to.deep.equal(['--style=--art-size=512', '--style=--art-animation=sleeve-art-swirl']);
      expect(current.display(monitor, { look: { style: { '--art-size': '', '--art-blur': '0' } } }).args.slice(4))
        .to.deep.equal(['--style=--art-size=', '--style=--art-blur=0']);
      const old = adapterFor({ style }, version('0.45.0'));
      await old.prepare();
      expect(old.command(monitor, geometry).args.join(' ')).to.not.include('--style');
      expect(old.display(monitor, { look: { style } }).args.join(' ')).to.not.include('--style');
    });

    // Before 0.49.0 sleeve refuses the panel's names, and a refused --style keeps the page from starting
    it('passes the panel\'s --now-scale and --now-margin only to sleeve 0.49.0 or later, keeping the rest of the style', async () => {
      const style = { '--art-size': '160', '--now-scale': '2.5', '--now-margin': '48px' };
      const current = adapterFor({ style }, version('0.49.0'));
      await current.prepare();
      expect(current.command(monitor, geometry).args.slice(8)).to.deep.equal(['--style=--art-size=160', '--style=--now-scale=2.5', '--style=--now-margin=48px']);
      const old = adapterFor({ style }, version('0.48.2'));
      await old.prepare();
      expect(old.command(monitor, geometry).args.slice(8)).to.deep.equal(['--style=--art-size=160']);
      expect(old.display(monitor, { look: { style } }).args.slice(4)).to.deep.equal(['--style=--art-size=160']);
    });

    // Before 0.56.0 sleeve refuses the lyric text's names, before 0.57.0 the lyrics background and its names
    it('passes the lyric text styles from sleeve 0.56.0, and the lyrics background from 0.57.0', async () => {
      const style = { '--art-size': '160', '--lyrics-scale': '1.3', '--lyrics-art-blur': '0' };
      const background = adapterFor({ style, lyrics_background: 'cover@0.5' }, version('0.57.0'));
      await background.prepare();
      const args = background.command(monitor, geometry).args.slice(8);
      expect(args).to.include.ordered.members(['--lyrics-background', 'cover@0.5']);
      expect(args.filter(arg => arg.startsWith('--style'))).to.deep.equal(['--style=--art-size=160', '--style=--lyrics-scale=1.3', '--style=--lyrics-art-blur=0']);
      expect(background.display(monitor, { look: { lyricsBackground: 'none' } }).args.slice(4)).to.deep.equal(['--lyrics-background', 'none']);
      const text = adapterFor({ style, lyrics_background: 'cover@0.5' }, version('0.56.0'));
      await text.prepare();
      expect(text.command(monitor, geometry).args).to.not.include('--lyrics-background');
      expect(text.command(monitor, geometry).args.filter(arg => arg.startsWith('--style'))).to.deep.equal(['--style=--art-size=160', '--style=--lyrics-scale=1.3']);
      expect(text.display(monitor, { look: { lyricsBackground: 'cover', style } }).args.slice(4)).to.deep.equal(['--style=--art-size=160', '--style=--lyrics-scale=1.3']);
      const old = adapterFor({ style }, version('0.55.1'));
      await old.prepare();
      expect(old.command(monitor, geometry).args.filter(arg => arg.startsWith('--style'))).to.deep.equal(['--style=--art-size=160']);
    });

    // Before 0.67.0 sleeve refuses --lyrics-words, before 0.68.0 the sung words' names, before 0.69.0 --lyrics-word-ease
    it('passes the word style from sleeve 0.67.0, the sung color and glow from 0.68.0 and the word ease from 0.69.0', async () => {
      const style = { '--lyrics-scale': '1.2', '--lyrics-sung-color': '#ffd166', '--lyrics-sung-glow': '6px' };
      const sleeve = { style, lyrics_words: 'pop', lyrics_word_ease: 'ease-out' };
      const look = { lyricsWords: 'underline', lyricsWordEase: 'steps', style };
      const styles = args => args.filter(arg => arg.startsWith('--style'));
      const newest = adapterFor(sleeve, version('0.69.0'));
      await newest.prepare();
      const args = newest.command(monitor, geometry).args;
      expect(args.join(' ')).to.include('--lyrics-words pop --lyrics-word-ease ease-out');
      expect(styles(args)).to.deep.equal(['--style=--lyrics-scale=1.2', '--style=--lyrics-sung-color=#ffd166', '--style=--lyrics-sung-glow=6px']);
      expect(newest.display(monitor, { look }).args.slice(4, 8)).to.deep.equal(['--words', 'underline', '--word-ease', 'steps']);
      const sung = adapterFor(sleeve, version('0.68.2'));
      await sung.prepare();
      expect(sung.command(monitor, geometry).args).to.include('--lyrics-words').and.not.include('--lyrics-word-ease');
      expect(styles(sung.command(monitor, geometry).args)).to.have.length(3);
      expect(sung.display(monitor, { look }).args).to.include('--words').and.not.include('--word-ease');
      const words = adapterFor(sleeve, version('0.67.0'));
      await words.prepare();
      expect(words.command(monitor, geometry).args).to.include('--lyrics-words');
      expect(styles(words.command(monitor, geometry).args)).to.deep.equal(['--style=--lyrics-scale=1.2']);
      const old = adapterFor(sleeve, version('0.66.0'));
      await old.prepare();
      expect(old.command(monitor, geometry).args).to.not.include('--lyrics-words');
      expect(old.display(monitor, { look }).args).to.not.include('--words');
    });

    // Before 0.77.0 sleeve refuses --lyrics-word-effects and the line's and word's own looks
    it('passes the word effects and the line\'s and word\'s looks from sleeve 0.77.0 only', async () => {
      const style = { '--lyrics-sung-color': '#ffd166', '--lyrics-word-glow': '12px', '--lyrics-current-color': '#ffffff' };
      const sleeve = { style, lyrics_words: 'fill', lyrics_word_effects: 'trail pulse' };
      const look = { lyricsWordEffects: 'none', style };
      const styles = args => args.filter(arg => arg.startsWith('--style'));
      const newest = adapterFor(sleeve, version('0.77.0'));
      await newest.prepare();
      const args = newest.command(monitor, geometry).args;
      expect(args.join(' ')).to.include('--lyrics-word-effects pulse trail');
      expect(styles(args)).to.deep.equal(['--style=--lyrics-sung-color=#ffd166', '--style=--lyrics-word-glow=12px', '--style=--lyrics-current-color=#ffffff']);
      expect(newest.display(monitor, { look }).args.join(' ')).to.include('--word-effects none');
      const older = adapterFor(sleeve, version('0.76.0'));
      await older.prepare();
      expect(older.command(monitor, geometry).args).to.not.include('--lyrics-word-effects');
      expect(styles(older.command(monitor, geometry).args)).to.deep.equal(['--style=--lyrics-sung-color=#ffd166']);
      expect(older.display(monitor, { look }).args).to.not.include('--word-effects');
    });

    it('passes the opacities from sleeve 0.78.0, the panel\'s look from 0.80.0, the song fade from 0.81.0 and the panel\'s halo from 0.82.0', async () => {
      const style = {
        '--lyrics-color': '#ffffff', '--now-opacity': '0.8', '--background-opacity': '0.5', '--now-scale': '1.2', '--now-color': '#ffd166',
        '--now-background-radius': '8px', '--song-fade': '800ms', '--art-fade': '800ms', '--now-halo': '0.45', '--now-halo-size': '0.35em'
      };
      const styles = args => args.filter(arg => arg.startsWith('--style')).map(arg => arg.split('=')[1]);
      const sent = async at => {
        const adapter = adapterFor({ style }, version(at));
        await adapter.prepare();
        const started = styles(adapter.command(monitor, geometry).args);
        expect(styles(adapter.display(monitor, { look: { style } }).args), at).to.deep.equal(started);
        return started;
      };
      const always = ['--lyrics-color', '--now-scale', '--art-fade'];
      expect(await sent('0.77.0')).to.have.members(always);
      expect(await sent('0.78.0')).to.have.members([...always, '--now-opacity', '--background-opacity']);
      expect(await sent('0.80.0')).to.have.members([...always, '--now-opacity', '--background-opacity', '--now-color', '--now-background-radius']);
      expect(await sent('0.81.0')).to.have.members([...always, '--now-opacity', '--background-opacity', '--now-color', '--now-background-radius', '--song-fade']);
      expect(await sent('0.82.0')).to.have.members(Object.keys(style));
    });

    it('passes the containers and lettering from sleeve 0.100.0, and the blend and later word effects from 0.101.0', async () => {
      const style = { '--lyrics-color': '#ffffff', '--now-background-blur': '8px', '--now-title-opacity': '0.5', '--lyrics-mask': 'on', '--lyrics-background-border': 'none', '--lyrics-background-blend': 'multiply', '--lyrics-background-blur': '8px' };
      const sent = async (at, effects) => {
        const adapter = adapterFor({ style, lyrics_word_effects: effects }, version(at));
        await adapter.prepare();
        const { args } = adapter.command(monitor, geometry);
        const change = adapter.displayChange(monitor, { look: { style, lyricsWordEffects: effects } });
        expect(change.wordEffects, at).to.equal(args[args.indexOf('--lyrics-word-effects') + 1]);
        const styles = args.filter(arg => arg.startsWith('--style')).map(arg => arg.split('=')[1]);
        expect(Object.keys(change.style)).to.deep.equal(styles);
        return { styles, effects: change.wordEffects };
      };
      const old = ['--lyrics-color', '--lyrics-background-blur'];
      expect(await sent('0.99.2', 'trail flicker')).to.deep.equal({ styles: old, effects: 'trail' });
      // None left of them: none, so that those before do not stay
      expect((await sent('0.99.2', 'focus')).effects).to.equal('none');
      expect((await sent('0.100.0', 'type')).styles).to.have.members(Object.keys(style).filter(name => name !== '--lyrics-background-blend'));
      expect(await sent('0.101.0', 'trail flicker')).to.deep.equal({ styles: Object.keys(style), effects: 'trail flicker' });
    });

    it('tells a page apart by each version that takes a style name, so a sleeved found older restarts it', async () => {
      const features = async at => {
        const adapter = adapterFor({}, version(at));
        await adapter.prepare();
        return adapter.features;
      };
      const all = await Promise.all(['0.77.0', '0.78.0', '0.80.0', '0.81.0', '0.82.0', '0.99.2', '0.100.0', '0.101.0'].map(features));
      expect(new Set(all).size).to.equal(all.length);
      expect(await features('0.98.0')).to.equal(await features('0.99.2'));
    });

    it('passes the count-in from sleeve 0.70.0 and the backing vocals\' names from 0.72.0', async () => {
      const style = { '--lyrics-weight': '600', '--lyrics-count-in': '2s', '--lyrics-backing-size': '1em', '--lyrics-backing-opacity': '0.4' };
      const sent = async at => {
        const adapter = adapterFor({ style }, version(at));
        await adapter.prepare();
        return adapter.command(monitor, geometry).args.filter(arg => arg.startsWith('--style')).map(arg => arg.split('=')[1]);
      };
      expect(await sent('0.69.0')).to.deep.equal(['--lyrics-weight']);
      expect(await sent('0.70.0')).to.have.members(['--lyrics-weight', '--lyrics-count-in']);
      expect(await sent('0.72.0')).to.have.members(Object.keys(style));
    });

    it('gates on the older of the shell here and the sleeved the page loads from', async () => {
      let remote = null;
      const adapter = new SleeveVisualizer(visualizerSettings({ engine: 'sleeve', sleeve: { lyrics_background: 'cover' } }), visualizerSettings({ engine: 'sleeve', sleeve: { lyrics_background: 'cover' } }).instances[0],
        { exec: async () => '0.57.1\n', sleevedVersion: () => remote });
      await adapter.prepare();
      expect(adapter.lyricsLayer).to.equal(true);
      remote = '0.56.3';
      expect(adapter).to.include({ versionInUse: '0.56.3', lyricsLayer: false, textStyled: true });
      remote = '0.60.0';
      expect(adapter.versionInUse).to.equal('0.57.1');
      expect(olderVersion(null, '0.5.0')).to.equal('0.5.0');
      expect(olderVersion('0.10.0', '0.9.9')).to.equal('0.9.9');
      expect(olderVersion('junk', null)).to.equal(null);
    });

    // Before 0.53.0 sleeve refuses card, strip and center, and the page would not start: it gets the nearest it has
    it('gives an older sleeve the nearest panel it has for card, strip and center', async () => {
      const current = adapterFor({ now: 'card', now_position: 'center' }, version('0.53.0'));
      await current.prepare();
      expect(current.command(monitor, geometry).args.slice(8)).to.deep.equal(['--now', 'card', '--now-position', 'center']);
      const old = adapterFor({ now: 'card', now_position: 'center' }, version('0.52.1'));
      await old.prepare();
      expect(old.command(monitor, geometry).args.slice(8)).to.deep.equal(['--now', 'full', '--now-position', 'center-left']);
      expect(old.display(monitor, { look: { now: 'strip', nowPosition: 'bottom-left' } }).args.slice(4)).to.deep.equal(['--preset', 'minimal', '--position', 'bottom-left']);
    });

    // Before 0.54.0 sleeve refuses a lyrics area of none; without it, its lyrics fill the window
    it('leaves the lyrics out only on sleeve 0.54.0 or later', async () => {
      const current = adapterFor({ lyrics_area: 'none' }, version('0.54.0'));
      await current.prepare();
      expect(current.command(monitor, geometry).args.slice(8)).to.deep.equal(['--lyrics-area', 'none']);
      expect(current.display(monitor, { look: { lyricsArea: 'none' } }).args.slice(4)).to.deep.equal(['--lyrics-area', 'none']);
      const old = adapterFor({ lyrics_area: 'none' }, version('0.53.0'));
      await old.prepare();
      expect(old.command(monitor, geometry).args.slice(8)).to.deep.equal([]);
      expect(old.display(monitor, { look: { lyricsArea: 'none' } }).args.slice(4)).to.deep.equal([]);
      expect(old.display(monitor, { look: { lyricsArea: '33%x100%+0+0' } }).args.slice(4)).to.deep.equal(['--lyrics-area', '33%x100%+0+0']);
    });

    it('reports an older sleeve by name rather than letting it exit 2 on the option', async () => {
      for (const sleeve of [{ lyrics_area: '33%x100%+0+0' }, { now_area: '33%x100%+0+0' }, { background: 'cover' }, { map_below: true }]) {
        const failure = await adapterFor(sleeve, version('0.35.9')).prepare().catch(error => error.message);
        expect(failure).to.equal('visualizer.sleeve areas, background and map_below need sleeve 0.36.0 or later (found 0.35.9)');
      }
      await adapterFor({}, version('0.33.0')).prepare();
      await adapterFor({ background: 'cover' }, version('1.0.0')).prepare();
    });
  });
});
