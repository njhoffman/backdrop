import { expect } from 'chai';
import { execFileSync } from 'child_process';
import { checkVisualizer } from '../../src/visualizer/check.js';
import { GLAVA_FEATURES, glavaAtLeast, glavaVersion } from '../../src/visualizer/GlavaVisualizer.js';
import { desktopDisplay } from '../helpers/setup.js';
import { MODULES, RANGE_DEFINES, moduleOptionDefines } from '../../src/visualizer/settings.js';

// The installed glava against backdrop's module options, so a glava release with a new setting says so here instead of
// being read by hand. Skipped without glava, or with one older than --list=defines (1.18).

function installedGlava() {
  try {
    return glavaVersion(execFileSync('glava', ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return null;
  }
}

// The defines every module has that backdrop writes from palette.* (palettePlan), not from a module option
const PALETTE_DEFINES = ['COLOR_MODE', 'PALETTE', 'PALETTE_PERIOD'];
// Left out on purpose: radial's bar outline (its outline_color is the ring's OUTLINE), and halo's and waterfall's COLOR, which
// reads their PALETTE (their colors option)
const LEFT_OUT = {
  radial: ['BAR_OUTLINE', 'BAR_OUTLINE_WIDTH'],
  halo: ['COLOR'],
  waterfall: ['COLOR']
};

function glavaDefines(module) {
  const text = execFileSync('glava', ['--list=defines', '-m', module], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return text.split('\n').filter(Boolean).map(line => line.split('\t')[0]);
}

describe('glava module defines (integration)', function () {
  this.timeout(120000);
  const version = installedGlava();

  before(function () {
    if (!version || !glavaAtLeast(version, GLAVA_FEATURES.listDefines)) this.skip();
  });

  for (const module of MODULES) {
    it(`has an option for each of ${module}'s defines, and none glava lacks`, function () {
      if (module === 'vu' && !glavaAtLeast(version, GLAVA_FEATURES.vu)) this.skip();
      if (module === 'halo' && !glavaAtLeast(version, GLAVA_FEATURES.halo)) this.skip();
      if (module === 'waterfall' && !glavaAtLeast(version, GLAVA_FEATURES.waterfall)) this.skip();
      const theirs = glavaDefines(module);
      const ours = new Set([...moduleOptionDefines(module), ...PALETTE_DEFINES].filter(name => !RANGE_DEFINES.includes(name)));
      const missing = theirs.filter(name => !ours.has(name) && !(LEFT_OUT[module] ?? []).includes(name));
      const unknown = [...ours].filter(name => !theirs.includes(name));
      expect({ missing, unknown }).to.deep.equal({ missing: [], unknown: [] });
    });
  }

  it('compiles every built-in GLava preset with each binding read', async function () {
    if (!desktopDisplay) this.skip();
    process.env.DISPLAY = desktopDisplay;
    let results;
    try {
      results = await checkVisualizer({}, { hasSleeve: async () => false, hasProjectm: async () => false });
    } finally {
      delete process.env.DISPLAY;
    }
    const glava = results.filter(result => result.ok !== undefined && !/is not installed/.test(result.error ?? ''));
    const failed = glava.filter(result => !result.ok).map(result => `${result.preset ?? '(section)'}/${result.instance}: ${result.error ?? result.output.join(' | ')}`);
    const unread = glava.filter(result => result.output.some(line => /no shader stage reads/.test(line)))
      .map(result => `${result.preset ?? '(section)'}/${result.instance}: ${result.output.find(line => /no shader stage reads/.test(line))}`);
    expect({ failed, unread }).to.deep.equal({ failed: [], unread: [] });
  });
});
