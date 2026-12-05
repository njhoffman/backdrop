import { expect } from 'chai';
import { BUILTIN_WALLPAPERS, resolveWallpaper, wallpaperProblem, wallpapersOf } from '../../src/display/wallpapers.js';
import { validateConfig } from '../../src/config/schema.js';
import { makeConfig } from '../helpers/fakes.js';

describe('wallpaper presets', () => {
  it('checks each preset, converting durations to seconds', () => {
    const look = { kind: 'video', stars: 3, tag: 'storm', video_duration: '1m' };
    expect(wallpaperProblem(look)).to.equal(null);
    expect(look.video_duration).to.equal(60);
    expect(wallpaperProblem({ kind: 'gif' })).to.equal('kind must be video or image');
    expect(wallpaperProblem({ stars: 4 })).to.equal('stars must be 0 to 3');
    expect(wallpaperProblem({ tag: [] })).to.equal('tag must be a word or a list of them');
    expect(wallpaperProblem({ mood: 'calm' })).to.match(/^has mood, not one of/);
    expect(wallpaperProblem({ image_duration: 'soon' })).to.match(/^image_duration must be a time/);
    expect(wallpaperProblem('videos')).to.match(/^must be a mapping/);
  });

  it('is checked with the config, naming the preset at fault', () => {
    const config = makeConfig().get();
    config.display.wallpapers = { 'stormy videos': { kind: 'video', tag: ['storm'] }, broken: { stars: 9 } };
    expect(validateConfig(config)).to.deep.include('display.wallpapers must be wallpaper presets that check out ("broken" stars must be 0 to 3), not {"stormy videos":{"kind":"video","tag":["storm"]},"broken":{"stars":9}}');
  });

  it('resolves a name over the built-in ones into a mode, a filter and durations', () => {
    const display = { wallpapers: { 'stormy 3 star videos': { kind: 'video', stars: 3, tag: 'storm' }, 'all videos': { kind: 'video', video_duration: 30 } } };
    expect(Object.keys(wallpapersOf(display))).to.include.members(Object.keys(BUILTIN_WALLPAPERS));
    expect(resolveWallpaper(display, 'stormy 3 star videos')).to.deep.equal({
      name: 'stormy 3 star videos', mode: 'video', filter: { tag: ['storm'], stars: 3 }, image_duration: null, video_duration: null
    });
    // The config's own over a built-in one of the same name
    expect(resolveWallpaper(display, 'all videos')).to.include({ video_duration: 30, filter: null });
    expect(resolveWallpaper({}, 'all images')).to.deep.equal({ name: 'all images', mode: 'image', filter: null, image_duration: null, video_duration: null });
    expect(resolveWallpaper({}, 'nothing')).to.equal(null);
  });
});
