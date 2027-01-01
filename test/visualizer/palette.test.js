import { expect } from 'chai';
import { execFileSync } from 'child_process';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import {
  decode,
  visibleRegion, sampleMedia, stripPixels, mainColors, sleeveClusters, pickColors, ensureContrast, contrastRatio, shownAverage, veilBackground, veilKind, veilStrength, coverPaletteColors, scaleVeil, DEFAULT_VEIL, VEIL_KINDS, withStrength, strengthOf, lyricColors, wallpaperLyrics,
  paletteColors, toHsl, fromHsl, turnHue
} from '../../src/visualizer/palette.js';
import { canRun } from '../helpers/require.js';

const hasFfmpeg = canRun('ffmpeg', ['ffmpeg', 'ffprobe']);

// A sample whose rows are given colors, top to bottom, each row band equally tall
function bandedSample(width, height, bands) {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const color = bands[Math.floor(y * bands.length / height)];
    for (let x = 0; x < width; x++) pixels.set(color, (y * width + x) * 3);
  }
  return { width, height, pixels, dim: 0 };
}

const instance = (pipe, palette = {}) => ({ name: 'main', pipe, palette: { source: 'wallpaper', pick: 'vivid', minContrast: 3, ...palette } });

describe('visualizer palette', () => {
  it('ends a decode that takes too long, saying so', async () => {
    const started = Date.now();
    const error = await decode('sleep', ['5'], { timeout: 100 }).then(() => null, caught => caught);
    expect(error?.message).to.equal('sleep took over 0.1 s');
    expect(Date.now() - started).to.be.below(2000);
    expect(await decode('printf', ['ok'])).to.deep.equal(Buffer.from('ok'));
  });

  describe('turnHue', () => {
    it('turns each color around the wheel, keeping grays, black, alpha and a full turn as they were', () => {
      expect(turnHue({ fg: '#000000ff', fg2: '#33aaccff' }, 180)).to.deep.equal({ fg: '#000000ff', fg2: '#cc5533ff' });
      expect(turnHue({ fg: '#33aacc' }, 120)).to.deep.equal({ fg: '#cc33aa' });
      expect(turnHue({ fg: '#33aacc80' }, 360)).to.deep.equal({ fg: '#33aacc80' });
      expect(turnHue({ fg: '#33aacc' }, -240)).to.deep.equal({ fg: '#cc33aa' });
      expect(turnHue({ fg: '#808080' }, 90)).to.deep.equal({ fg: '#808080' });
    });
  });

  describe('visibleRegion', () => {
    it('crops what overflows the monitor, centered, as mpv does with --panscan=1.0', () => {
      // 4:3 on 16:9: full width, middle rows
      expect(visibleRegion({ width: 4000, height: 3000 }, { width: 1920, height: 1080 })).to.deep.equal({ x: 0, y: 375, width: 4000, height: 2250 });
      // Portrait on landscape: full width, a middle band
      expect(visibleRegion({ width: 1080, height: 1920 }, { width: 1920, height: 1080 })).to.deep.equal({ x: 0, y: 656, width: 1080, height: 607 });
      // Ultra-wide on 16:9: full height, middle columns
      expect(visibleRegion({ width: 3440, height: 1440 }, { width: 1920, height: 1080 })).to.deep.equal({ x: 440, y: 0, width: 2560, height: 1440 });
    });
  });

  describe('sampleMedia', () => {
    it('decodes the visible region scaled down, seeking into videos, at low priority', async () => {
      const calls = [];
      const exec = async (file, args) => { calls.push([file, ...args]); return Buffer.alloc(96 * 54 * 3); };
      const monitor = { width: 1920, height: 1080 };
      const sample = await sampleMedia({ kind: 'video', path: '/m/a.mp4', width: 3840, height: 2160, duration: 1, dim: 30 }, monitor, { exec });
      expect(sample).to.include({ width: 96, height: 54, dim: 30 });
      expect(calls[0].slice(0, 4)).to.deep.equal(['nice', '-n', '19', 'ffmpeg']);
      expect(calls[0]).to.include.members(['-ss', '0.5', '/m/a.mp4', 'crop=3840:2160:0:0,scale=96:54', 'rgb24']);

      await sampleMedia({ kind: 'video', path: '/m/a.mp4', width: 3840, height: 2160, duration: 30 }, monitor, { exec, at: 15 });
      expect(calls.at(-1).join(' ')).to.include('-skip_frame nokey -noaccurate_seek -ss 15 -i /m/a.mp4 -frames:v 1 -fps_mode passthrough -copyts');
      await sampleMedia({ kind: 'image', path: '/m/b.jpg', width: 4000, height: 3000 }, monitor, { exec });
      expect(calls[2]).to.not.include('-ss');
      expect(calls[2]).to.include('crop=4000:2250:0:375,scale=96:54');
    });

    it('rejects a short decode', async () => {
      const exec = async () => Buffer.alloc(10);
      const error = await sampleMedia({ kind: 'image', path: '/x', width: 100, height: 100 }, { width: 100, height: 100 }, { exec }).catch(caught => caught);
      expect(error.message).to.include('ffmpeg returned 10 bytes');
    });

    (hasFfmpeg ? it : it.skip)('samples a real image with ffmpeg', async function () {
      // Two real ffmpeg runs, slow on a loaded machine
      this.timeout(15000);
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-palette-'));
      try {
        const file = path.join(dir, 'split.png');
        // Top half red, bottom half blue
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x180', '-f', 'lavfi', '-i', 'color=blue:s=320x180',
          '-filter_complex', 'vstack', '-frames:v', '1', file]);
        const monitor = { x: 0, y: 0, width: 640, height: 360 };
        const sample = await sampleMedia({ kind: 'image', path: file, width: 320, height: 360 }, monitor);
        const bottom = stripPixels(sample, monitor, { x: 0, y: 270, width: 640, height: 90 });
        const [main] = mainColors(bottom);
        expect(main.color[2]).to.be.above(200);
        expect(main.color[0]).to.be.below(40);
      } finally {
        await fs.remove(dir);
      }
    });
  });

  describe('stripPixels', () => {
    it('takes the sample under a window, in root coordinates on an offset monitor', () => {
      const sample = bandedSample(8, 4, [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]]);
      const monitor = { x: 1920, y: 0, width: 800, height: 400 };
      const bottom = stripPixels(sample, monitor, { x: 1920, y: 300, width: 800, height: 100 });
      expect(bottom).to.have.length(8);
      expect(bottom.every(pixel => pixel.join() === '255,255,0')).to.equal(true);
      // A window smaller than one sample pixel still gets one
      expect(stripPixels(sample, monitor, { x: 1920, y: 0, width: 10, height: 10 })).to.deep.equal([[255, 0, 0]]);
    });
  });

  describe('mainColors and pickColors', () => {
    const pixels = [
      ...Array(70).fill([20, 20, 30]), // dark background
      ...Array(20).fill([220, 40, 40]), // red subject
      ...Array(10).fill([200, 200, 200]) // grey highlight
    ];

    it('finds the main colors with their shares, largest first, the same way every time', () => {
      const clusters = mainColors(pixels, 3);
      expect(clusters.map(cluster => [cluster.color, cluster.share])).to.deep.equal([
        [[20, 20, 30], 0.7], [[220, 40, 40], 0.2], [[200, 200, 200], 0.1]
      ]);
      expect(mainColors(pixels, 3)).to.deep.equal(clusters);
      expect(mainColors([])).to.deep.equal([]);
    });

    it('picks by rule: vivid, dominant or complement', () => {
      const clusters = mainColors(pixels, 3);
      expect(pickColors(clusters, 'vivid', 1)).to.deep.equal([[220, 40, 40]]);
      expect(pickColors(clusters, 'dominant', 2)).to.deep.equal([[20, 20, 30], [220, 40, 40]]);
      const [complement] = pickColors(clusters, 'complement', 1);
      expect(Math.round(toHsl(complement)[0])).to.equal(180);
    });

    it('discounts specks for vivid and fills in a second color when there is only one', () => {
      const speck = [...Array(99).fill([100, 100, 100]), [255, 0, 0]];
      expect(pickColors(mainColors(speck, 2), 'vivid', 1)).to.deep.equal([[100, 100, 100]]);
      const [first, second] = pickColors(mainColors(Array(10).fill([40, 80, 160]), 2), 'vivid', 2);
      expect(first).to.deep.equal([40, 80, 160]);
      expect(toHsl(second)[2]).to.be.above(toHsl(first)[2]);
    });
  });

  describe('contrast', () => {
    it('lightens or darkens, keeping the hue, until the ratio is met, whichever changes less', () => {
      const darkBackground = [30, 30, 40];
      const dimRed = [90, 20, 20];
      const lifted = ensureContrast(dimRed, darkBackground, 3);
      expect(contrastRatio(lifted, darkBackground)).to.be.at.least(3);
      expect(Math.round(toHsl(lifted)[0])).to.equal(Math.round(toHsl(dimRed)[0]));
      expect(toHsl(lifted)[2]).to.be.above(toHsl(dimRed)[2]);

      const lightBackground = [230, 230, 220];
      const paleBlue = [170, 190, 230];
      const deepened = ensureContrast(paleBlue, lightBackground, 3);
      expect(contrastRatio(deepened, lightBackground)).to.be.at.least(3);
      expect(toHsl(deepened)[2]).to.be.below(toHsl(paleBlue)[2]);

      // On a mid-tone strip the near-black way out loses to a lighter color, even when it is the smaller change
      const midBackground = [104, 94, 32];
      const olive = ensureContrast([60, 55, 20], midBackground, 3);
      expect(contrastRatio(olive, midBackground)).to.be.at.least(3);
      expect(toHsl(olive)[2]).to.be.above(0.4);

      // A near-black with a faint tint stays near grey when lifted, not a strong color
      const tinted = ensureContrast([0, 6, 0], [7, 9, 7], 3);
      expect(contrastRatio(tinted, [7, 9, 7])).to.be.at.least(3);
      expect(Math.max(...tinted) - Math.min(...tinted)).to.be.below(30);

      // Already enough: unchanged; impossible: the extreme with the most contrast
      expect(ensureContrast([255, 255, 255], [0, 0, 0], 3)).to.deep.equal([255, 255, 255]);
      expect(contrastRatio(ensureContrast([128, 128, 128], [128, 128, 128], 21), [128, 128, 128])).to.be.above(4);
    });

    it('measures the background as shown, after the dim', () => {
      expect(shownAverage([[100, 100, 100], [200, 200, 200]])).to.deep.equal([150, 150, 150]);
      // A dim scales, as mpv's contrast does, so a color keeps its hue and dark ones stay above black
      expect(shownAverage([[100, 100, 100], [200, 200, 200]], 40)).to.deep.equal([90, 90, 90]);
      expect(shownAverage([[10, 20, 40]], 50)).to.deep.equal([5, 10, 20]);
      expect(shownAverage([[10, 10, 10]], 100)).to.deep.equal([0, 0, 0]);
    });

    it('round-trips HSL', () => {
      for (const color of [[220, 40, 40], [20, 200, 90], [128, 128, 128], [0, 0, 0]]) expect(fromHsl(toHsl(color))).to.deep.equal(color);
    });
  });

  describe('coverPaletteColors', () => {
    const cover = [...Array.from({ length: 12 }, () => [30, 30, 40]), ...Array.from({ length: 4 }, () => [40, 60, 230])];

    it('picks from the cover, kept readable over the wallpaper when that is known, as is when not', () => {
      const plain = coverPaletteColors(mainColors(cover), instance({ fg: '#000000ff' }, { source: 'cover' }));
      expect(plain.fg).to.equal('#283ce6ff');
      const rgb = colors => [1, 3, 5].map(index => parseInt(colors.fg.slice(index, index + 2), 16));
      const navy = [20, 30, 120];
      expect(contrastRatio(rgb(plain), navy)).to.be.below(3);
      expect(contrastRatio(rgb(coverPaletteColors(mainColors(cover), instance({ fg: '#000000ff' }, { source: 'cover' }), navy)), navy)).to.be.at.least(3);
      expect(coverPaletteColors([], instance({ fg: '#000000ff' }))).to.equal(null);
      expect(coverPaletteColors(null, instance({ fg: '#000000ff' }))).to.equal(null);
    });

    it('gives none for an instance that pipes none, its color being the user\'s own #define', () => {
      const instance = { pipe: null, palette: { pick: 'vivid', minContrast: 3 } };
      expect(coverPaletteColors([{ color: [200, 30, 30], share: 1 }], instance)).to.equal(null);
    });

    it('takes sleeve\'s colors of the cover as clusters, leaving out what it cannot use', () => {
      const clusters = sleeveClusters({ background: '#202020', main: [{ color: '#1e1e28', share: 0.7 }, { color: '#283CE6', share: 0.2 }, { color: 'red', share: 0.1 }, { color: '#000000', share: 0 }] });
      expect(clusters).to.deep.equal([{ color: [30, 30, 40], share: 0.7 }, { color: [40, 60, 230], share: 0.2 }]);
      expect(coverPaletteColors(clusters, instance({ fg: '#000000ff' }, { source: 'cover' })).fg).to.equal('#283ce6ff');
      for (const colors of [null, {}, { main: [] }, { main: 'x' }]) expect(sleeveClusters(colors)).to.equal(null);
    });
  });

  describe('paletteColors', () => {
    const monitor = { x: 0, y: 0, width: 800, height: 400 };
    const geometry = { x: 0, y: 300, width: 800, height: 100 };

    it('gives each piped value a color from the strip under the window, keeping the configured alpha', () => {
      // Sky above, dark sea with an orange boat in the strip under the visualizer
      const sample = bandedSample(8, 8, [[120, 170, 230], [120, 170, 230], [120, 170, 230], [120, 170, 230], [120, 170, 230], [120, 170, 230], [10, 30, 60], [230, 120, 20]]);
      const colors = paletteColors(sample, monitor, geometry, instance({ fg: '#00000080', fg2: '#33aaccff' }));
      expect(Object.keys(colors)).to.deep.equal(['fg', 'fg2']);
      expect(colors.fg).to.match(/^#[0-9a-f]{6}80$/);
      expect(colors.fg2).to.match(/^#[0-9a-f]{6}ff$/);
      // vivid: the orange boat first (lightened against the strip's average), not the sky outside the window
      const rgb = [1, 3, 5].map(index => parseInt(colors.fg.slice(index, index + 2), 16));
      expect(toHsl(rgb)[0]).to.be.closeTo(toHsl([230, 120, 20])[0], 2);
      expect(contrastRatio(rgb, shownAverage(stripPixels(sample, monitor, geometry)))).to.be.at.least(3);
    });

    it('keeps the minimum contrast against a strip of one color', () => {
      const sample = bandedSample(4, 4, [[40, 60, 120]]);
      const colors = paletteColors(sample, monitor, geometry, instance({ fg: '#ffffffff' }, { minContrast: 4.5 }));
      const rgb = [1, 3, 5].map(index => parseInt(colors.fg.slice(index, index + 2), 16));
      expect(contrastRatio(rgb, [40, 60, 120])).to.be.at.least(4.5);
    });
  });

  describe('veilStrength and scaleVeil', () => {
    it('reads the strength of an auto background, and nothing from any other', () => {
      expect(veilStrength('auto')).to.equal(1);
      expect(veilStrength('auto@0.5')).to.equal(0.5);
      for (const other of ['cover', 'cover@0.6', 'transparent', '#10203099', null, undefined]) expect(veilStrength(other), String(other)).to.equal(null);
      expect(veilStrength('muted')).to.equal(1);
      expect(veilStrength('muted@0.4')).to.equal(0.4);
      expect(['auto', 'auto@0.5', 'muted', 'muted@0.5', 'cover', null].map(veilKind)).to.deep.equal(['auto', 'auto', 'muted', 'muted', null, null]);
    });

    it('knows every kind by name, with or without a strength', () => {
      for (const kind of Object.keys(VEIL_KINDS)) {
        expect(veilKind(kind)).to.equal(kind);
        expect(veilKind(`${kind}@0.3`)).to.equal(kind);
        expect(veilStrength(`${kind}@0.3`)).to.equal(0.3);
      }
      expect(veilKind('autos')).to.equal(null);
      expect(veilKind('rich@x')).to.equal(null);
    });

    it('sets and reads a background\'s strength: a kind\'s or the cover\'s factor, a color\'s alpha', () => {
      expect(withStrength('auto', 0.5)).to.equal('auto@0.5');
      expect(withStrength('rich@0.5', 1)).to.equal('rich');
      expect(withStrength('cover', 0.6)).to.equal('cover@0.6');
      expect(withStrength('cover@0.6', 0.3)).to.equal('cover@0.3');
      expect(withStrength('#000000a0', 0.2)).to.equal('#00000033');
      expect(withStrength('#123456', 1)).to.equal('#123456ff');
      expect(withStrength('none', 0.5)).to.equal('none');
      expect(withStrength('auto', 7)).to.equal('auto');
      expect(['auto', 'deep@0.4', 'cover', 'cover@0.35', '#000000a0', '#123456', 'none', 'transparent', null].map(strengthOf))
        .to.deep.equal([1, 0.4, 1, 0.35, 0.63, 1, null, null, null]);
      // The artist's picture as the cover is
      expect(withStrength('artist', 0.6)).to.equal('artist@0.6');
      expect(withStrength('artist@0.6', 1)).to.equal('artist');
      expect(['artist', 'artist@0.35'].map(strengthOf)).to.deep.equal([1, 0.35]);
    });

    it('scales only the alpha', () => {
      expect(scaleVeil('#0a0f1a99', 0.5)).to.equal('#0a0f1a4d');
      expect(scaleVeil('#0a0f1a99', 1)).to.equal('#0a0f1a99');
      expect(scaleVeil('#0a0f1aff', 0)).to.equal('#0a0f1a00');
    });
  });

  describe('lyricColors', () => {
    const rgb = value => [1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16));
    const darkBlue = { background: '#101828', main: [{ color: '#1a2a6a', share: 0.6 }, { color: '#303030', share: 0.4 }] };

    it('tints every role with the wallpaper\'s hue, light over a dark picture and readable against it', () => {
      const colors = lyricColors(darkBlue);
      expect(Object.keys(colors)).to.deep.equal(['text', 'coming', 'current', 'sung', 'word']);
      for (const [role, value] of Object.entries(colors)) {
        const [hue, , lightness] = toHsl(rgb(value));
        expect(hue, role).to.be.closeTo(toHsl(rgb('#1a2a6a'))[0], 3);
        expect(lightness, role).to.be.above(0.6);
        expect(contrastRatio(rgb(value), rgb('#101828')), role).to.be.at.least(4.5);
      }
      // The word sung the most colorful, the lines to come the least
      const saturation = role => toHsl(rgb(colors[role]))[1];
      expect(saturation('word')).to.be.above(saturation('text'));
      expect(saturation('coming')).to.be.below(saturation('text'));
    });

    it('goes dark over a bright picture, counts the veil over it, and gives nothing for a gray one', () => {
      const pale = { background: '#f0e8d8', main: [{ color: '#e09040', share: 0.5 }] };
      expect(toHsl(rgb(lyricColors(pale).text))[2]).to.be.below(0.4);
      // A dark veil over the same picture turns the text light
      expect(toHsl(rgb(lyricColors(pale, '#000000e0').text))[2]).to.be.above(0.6);
      expect(lyricColors({ background: '#404040', main: [{ color: '#444448', share: 1 }] })).to.equal(null);
      expect(lyricColors(null)).to.equal(null);
    });

    it('knows a page that takes them', () => {
      expect(wallpaperLyrics({ style: { '--lyrics-color': 'wallpaper' } })).to.equal(true);
      expect(wallpaperLyrics({ style: { '--lyrics-color': 'auto', '--art-size': 'wallpaper' } })).to.equal(false);
      expect(wallpaperLyrics(undefined)).to.equal(false);
    });
  });

  describe('veilBackground', () => {
    const fill = (pixel, count = 10) => Array.from({ length: count }, () => pixel);
    const parts = veil => ({ rgb: [1, 3, 5].map(at => parseInt(veil.slice(at, at + 2), 16)), alpha: parseInt(veil.slice(7, 9), 16) / 255 });

    it('stays navy on a picture with next to no color, heavier on a bright one than a dark one', () => {
      const snow = veilBackground(fill([230, 232, 235]));
      expect(snow.slice(0, 7)).to.equal(DEFAULT_VEIL.slice(0, 7));
      expect(parts(snow).alpha).to.be.closeTo(0.65, 0.02);
      expect(parts(veilBackground(fill([20, 20, 22]))).alpha).to.be.closeTo(0.35, 0.01);
    });

    it('takes the hue of a colorful picture, kept very dark', () => {
      const dominant = (pixel, expected) => {
        const { rgb } = parts(veilBackground(fill(pixel)));
        expect(rgb.indexOf(Math.max(...rgb)), `${pixel}`).to.equal(expected);
        expect(Math.max(...rgb), `${pixel}`).to.be.below(40);
      };
      dominant([220, 40, 30], 0);
      dominant([30, 200, 40], 1);
      dominant([30, 40, 220], 2);
    });

    it('mutes a vivid picture toward neutral and a little stronger, and leaves a muted one as auto gives it', () => {
      const vivid = fill([220, 40, 30]);
      const auto = parts(veilBackground(vivid));
      const muted = parts(veilBackground(vivid, 0, vivid, { mute: true }));
      // Neutral: the channels close together, where auto's tint leans red
      expect(Math.max(...muted.rgb) - Math.min(...muted.rgb)).to.be.below(3);
      expect(auto.rgb[0] - auto.rgb[2]).to.be.above(5);
      expect(muted.alpha).to.be.closeTo(Math.min(0.9, auto.alpha + 0.15), 0.01);
      // A muted picture (chroma under 0.3) is not muted further
      const soft = fill([150, 120, 110]);
      expect(veilBackground(soft, 0, soft, { mute: true })).to.equal(veilBackground(soft));
    });

    it('works out each kind: neutral has no hue, rich and complement tint differently, deep and gentle go further and less', () => {
      const red = fill([200, 60, 50]);
      const of = kind => parts(veilBackground(red, 0, red, VEIL_KINDS[kind]));
      const spread = ({ rgb }) => Math.max(...rgb) - Math.min(...rgb);
      expect(spread(of('neutral'))).to.be.below(2);
      // The rich tint is more colorful than auto's; the complement leans away from red
      expect(spread(of('rich'))).to.be.above(spread(of('auto')));
      expect(of('complement').rgb[0]).to.be.below(Math.max(of('complement').rgb[1], of('complement').rgb[2]));
      expect(of('deep').alpha).to.be.above(of('auto').alpha);
      expect(of('gentle').alpha).to.be.below(of('auto').alpha);
      // adaptive: the hue over a dark picture, neutral over a bright one
      const darkRed = fill([90, 20, 15]);
      const brightRed = fill([255, 200, 190]);
      expect(spread(parts(veilBackground(darkRed, 0, darkRed, VEIL_KINDS.adaptive)))).to.equal(spread(parts(veilBackground(darkRed))));
      expect(spread(parts(veilBackground(brightRed, 0, brightRed, VEIL_KINDS.adaptive)))).to.be.below(2);
    });

    it('lets a colorful part count for more than a large gray one', () => {
      const { rgb } = parts(veilBackground([...fill([128, 128, 128], 8), ...fill([230, 30, 30], 2)]));
      expect(rgb[0]).to.be.above(rgb[2]);
    });

    it('darkens for a bright patch under the text, however dark the rest, and lets one highlight pass', () => {
      const dark = fill([20, 20, 22], 90);
      const patch = fill([240, 240, 240], 30);
      expect(parts(veilBackground([...dark, ...patch], 0, patch)).alpha).to.be.above(0.6);
      expect(parts(veilBackground([...dark, ...patch], 0, dark)).alpha).to.be.closeTo(0.35, 0.01);
      expect(parts(veilBackground([...dark, ...patch], 0, [...fill([20, 20, 22], 95), ...fill([240, 240, 240], 5)])).alpha).to.be.closeTo(0.35, 0.01);
    });

    it('counts a dim toward what it has to darken, and stays within its limits', () => {
      expect(parts(veilBackground(fill([200, 200, 200]), 50)).alpha).to.be.below(parts(veilBackground(fill([200, 200, 200]))).alpha);
      expect(parts(veilBackground(fill([255, 255, 255]))).alpha).to.be.at.most(0.85);
      expect(veilBackground([])).to.equal(DEFAULT_VEIL);
    });
  });
});
