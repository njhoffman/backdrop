// Presets backdrop ships. A preset is laid over the visualizer section (objects merge, lists replace), so it
// can change any setting, including the instance list. visualizer.presets can override these by name. Each
// description is shown by the menu and the web page, and taken out before the preset is laid over the section.
const WALLPAPER_COLORS = { source: 'wallpaper' };
// The hue of the configured colors turning once every 90 seconds, a few times a song, the same for every instance with it
const CYCLE_COLORS = { source: 'cycle', cycle: '90s' };
// The veil looks' lyrics, in the left third under a strip holding a now-playing card (cover, title, artist,
// album, seek bar), so the two never overlap
const VEIL_LYRICS = {
  now: 'full', now_position: 'top-left', now_area: '33%x18%+0+0', lyrics_area: '33%x82%+0+18%', background: 'transparent', style: { '--now-scale': '1.8' }
};
// The now-playing panel at a size for a large screen (sleeve 0.49.0's --now-scale; an older sleeve draws it at its own,
// laptop-sized one): minimal, a line with artist and title, or full, a card with the cover, title, artist, album and seek
// bar; where it stands (in area, else the whole page) and how large. The lyrics keep clear of it inside their area.
const nowPanel = (now, position, scale, area = null) => ({
  now, now_position: position, ...(area ? { now_area: area } : {}), style: { '--now-scale': String(scale), '--now-margin': '48px' }
});
const RING = { radius: 150, bars: 180, width: 4, amplify: 250, colors: ['#33aacc', '#a0e0ff'] };
// The veil looks' ring, larger and louder than the ring preset's
const VEIL_RING = { ...RING, radius: 230, width: 5, amplify: 450 };
// Beside lyrics in the left third: bars along the bottom of the rest, and a ring above them
const SIDE_RECTS = { bars: { x: '33%', y: '75%', width: '67%', height: '25%' }, ring: { x: '33%', y: 0, width: '67%', height: '75%' } };
// The bars' colors where they turn through the hues, blue to start with
const CYCLE_BARS = { colors: ['#000000', '#33aacc'] };
// The veil looks' instances: the wallpaper darkened under a see-through layer tinted from it, solid lyrics on it,
// a ring beside them with bars below it. With cycle, the ring and bars turn through the hues together.
// The looks for a song without lyrics: the wallpaper, bars
// across the width and a ring for each speaker; the screensaver's, and radials for the automatic preset
function radials() {
  return [
    // No lyrics (sleeve 0.54.0), as cover-radials: a song with them drew them across the left ring (preset screenshot, 2026-12-11)
    { name: 'lyrics', engine: 'sleeve', opacity: 1, palette: WALLPAPER_COLORS, placement: { anchor: 'fill' }, sleeve: { ...VEIL_LYRICS, background: 'transparent', lyrics_area: 'none' } },
    { name: 'bars', module: 'bars', palette: CYCLE_COLORS, rect: { x: 0, y: '75%', width: '100%', height: '25%' }, bars: CYCLE_BARS },
    { name: 'ring-left', module: 'radial', channel: 'left', palette: CYCLE_COLORS, rect: { x: 0, y: '11%', width: '50%', height: '64%' }, radial: VEIL_RING },
    { name: 'ring-right', module: 'radial', channel: 'right', palette: CYCLE_COLORS, rect: { x: '50%', y: '11%', width: '50%', height: '64%' }, radial: VEIL_RING }
  ];
}

// cycle: the ring and bars turn through the hues (the screensaver's look); else they take their colors from the
// wallpaper as the veil does, whatever the section's palette (2026-11-28: with the config's palette commented out
// since 2026-11-14, lyrics-veil's GLava instances had stayed the fixed blue)
function veil({ cycle = false } = {}) {
  const palette = { palette: cycle ? CYCLE_COLORS : WALLPAPER_COLORS };
  return [
    { name: 'lyrics', engine: 'sleeve', opacity: 1, palette: WALLPAPER_COLORS, placement: { anchor: 'fill' }, sleeve: VEIL_LYRICS },
    { name: 'bars', module: 'bars', ...palette, rect: SIDE_RECTS.bars, ...(cycle ? { bars: CYCLE_BARS } : {}) },
    { name: 'ring', module: 'radial', ...palette, rect: SIDE_RECTS.ring, radial: VEIL_RING }
  ];
}

// The Sunamu presets' sleeve settings: Sunamu's layout, and its background through sleeve's CSS swirl. sharp drops
// the layers' filter (no blur, brightness or saturation), halves the whole background's opacity and turns the copies at
// a constant speed, since sharp copies easing to a near stop at each turn's end read as a stall (seen over 80 s,
// 2026-11-28); tint multiplies
// each copy with the hue of the cover's dark vibrant at full strength (sleeve 0.50.0's --swirl-tint, at full strength
// since 0.52.0; an older sleeve takes the name and draws no tint)
// style lays further values over these, for the variations below
function sunamu({ sharp = false, tint = false, style = {} } = {}) {
  const panel = nowPanel('full', 'center-left', 3, '40%x100%+0+0');
  return {
    lyrics_area: '60%x100%+40%+0', background: 'cover', cover: 'swirl', ...panel,
    style: {
      ...panel.style, '--art-animation': 'sleeve-art-swirl-css', '--swirl-size': '2', '--swirl-period': '60', '--swirl-delay': '10',
      '--swirl-timing': 'ease-in-out', '--art-dim': '0', '--swirl-tint': tint === true ? 'cover' : tint || 'none',
      ...(sharp
        ? { '--swirl-blur': '0px', '--swirl-brightness': '1', '--art-saturation': '1', '--art-opacity': '0.5', '--swirl-timing': 'linear' }
        : { '--swirl-blur': '180px', '--swirl-brightness': '0.5', '--art-saturation': '1.5', '--art-opacity': '1' }),
      ...style
    }
  };
}

// A panel with the rest of an instance's style (a spread would let one `style` replace the other)
const styled = (panel, style) => ({ ...panel, style: { ...panel.style, ...style } });
const STRIP = nowPanel('strip', 'bottom-center', 3);
// The middle of the page, clear of a strip along the bottom
const MIDDLE = { lyrics_area: '60%x86%+20%+0', lyrics_align: 'center' };
// One sleeve page over the whole monitor, over the wallpaper (palette) or in its place
const page = (sleeve, palette = null) => [{ name: 'lyrics', engine: 'sleeve', opacity: 1, ...(palette ? { palette } : {}), placement: { anchor: 'fill' }, sleeve }];

const ARTIST_NOTE = 'Needs sleeve 0.110.0 or later, which finds the pictures through musicman; the cover stands in for an artist without any.';
// The wide picture behind the lyrics alone, sharp and filling their area
const WIDE_PICTURE = { '--lyrics-art-size': '1024', '--lyrics-art-blur': '0', '--lyrics-art-scale': '1', '--lyrics-art-opacity': '1', '--lyrics-art-saturation': '1.05' };
// The portrait, round, in the middle of a ring. Both are sized in pixels, from the top of the screen down: the portrait's
// middle is where its margin puts it + half its width, and the ring's box is that high twice, whatever the monitor. The panel's words stay
// unseen, since they would stand under the ring
const PORTRAIT = { width: 440, margin: 240 };
// sleeve's page puts a panel at the top three quarters of its margin down
PORTRAIT.top = PORTRAIT.margin * 0.75;
function portraitRing(sleeve) {
  const unseen = Object.fromEntries(['title', 'artist', 'album', 'source', 'seek', 'times', 'badge'].map(part => [`--now-${part}-opacity`, '0']));
  return [
    ...page({
      ...sleeve, now: 'card', now_position: 'top-center', now_area: '100%x100%+0+0',
      style: { '--now-scale': String(PORTRAIT.width / 220), '--now-margin': `${PORTRAIT.margin}px`, '--now-art': 'artist', '--now-cover-radius': '50%', ...unseen }
    }, WALLPAPER_COLORS),
    { name: 'ring', module: 'radial', palette: WALLPAPER_COLORS, rect: { x: 0, y: 0, width: '100%', height: 2 * PORTRAIT.top + PORTRAIT.width }, radial: { ...VEIL_RING, radius: PORTRAIT.width / 2 + 14, amplify: 320 } }
  ];
}

const PRESETS = {
  // Short, thin bars along the bottom, mostly see-through
  subtle: {
    description: 'Short, thin, mostly see-through bars along the bottom',
    opacity: 0.5,
    placement: { anchor: 'bottom', width: '100%', height: '15%' },
    instances: [{ name: 'main', module: 'bars', bars: { width: 8, gap: 2, amplify: 150 } }]
  },
  // Behind other windows, the automatic preset's looks (2026-11-28: only the wallpaper with bars or a graph there):
  // bars across the bottom, and a graph in their place
  bars: {
    description: 'Bars along the bottom',
    instances: [{ name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '20%' } }]
  },
  graph: {
    description: 'A graph of the sound along the bottom',
    instances: [{ name: 'graph', module: 'graph', placement: { anchor: 'bottom', width: '100%', height: '20%' } }]
  },
  // Full screen without lyrics, for the automatic preset: the wallpaper's look, and the cover's
  radials: {
    description: 'A ring for each speaker over bars along the bottom; for songs without lyrics',
    instances: radials()
  },
  // A radial ring in the middle of the screen
  ring: {
    description: 'A ring of bars in the middle',
    instances: [{
      name: 'ring', module: 'radial', placement: { anchor: 'center', width: '50%', height: '80%' },
      radial: { radius: 150, bars: 180, width: 4, amplify: 250, colors: ['#33aacc', '#a0e0ff'] }
    }]
  },
  // A thin wave across the whole screen
  wave: {
    description: 'A thin wave across the whole screen',
    instances: [{ name: 'wave', module: 'wave', opacity: 0.6, placement: { anchor: 'fill' }, wave: { color: '#33aacc', max_thickness: 4 } }]
  },
  // glava's wave-mix: one line of both channels averaged (glava 1.36; an older glava draws the left)
  'wave-mix': {
    description: 'A thin wave of both channels mixed, across the whole screen',
    details: ['Needs glava 1.36 or later.'],
    instances: [{ name: 'wave', module: 'wave', opacity: 0.6, placement: { anchor: 'fill' }, wave: { color: '#a0e0ff', max_thickness: 4, draws: 'mix' } }]
  },
  // glava 1.34's bloom (an older glava draws them without the glow): bars and a ring that glow with the music
  'glow-bars': {
    description: 'Bars along the bottom that glow with the music',
    details: ['Needs glava 1.34 or later.'],
    instances: [{ name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '20%' }, bars: { width: 12, gap: 4, bloom: 60, bloom_radius: 18, bloom_react: 70 } }]
  },
  // glava's bars-bloom-tinted: the glow tinted cyan whatever the bars' own color (BLOOM_COLOR, glava 1.36)
  'glow-tinted': {
    description: 'Bars along the bottom with a cyan glow over their own colors',
    details: ['Needs glava 1.36 or later.'],
    instances: [{ name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '20%' }, bars: { width: 12, gap: 4, colors: ['#3d0c02', '#ff7a33'], bloom: 80, bloom_radius: 18, bloom_react: 70, bloom_color: '#00ffff' } }]
  },
  'glow-ring': {
    description: 'A ring in the middle that glows with the music',
    details: ['Needs glava 1.34 or later.'],
    instances: [{
      name: 'ring', module: 'radial', placement: { anchor: 'center', width: '50%', height: '80%' },
      radial: { radius: 150, bars: 180, width: 4, amplify: 250, colors: ['#33aacc', '#a0e0ff'], bloom: 50, bloom_radius: 24, bloom_react: 80 }
    }]
  },
  // glava 1.42's halo, as glava's gallery shows it: particles rising off a ring in the middle of the screen
  halo: {
    description: 'Particles rising off a ring in the middle, over drifting smoke',
    details: ['Needs glava 1.42 or later.'],
    instances: [{ name: 'halo', module: 'halo', opacity: 0.9, placement: { anchor: 'center', width: '50%', height: '80%' }, halo: { radius: 160, spread: 220 } }]
  },
  // glava's halo-spectrum and halo-drift (the streaks, the inward rise and the slow smoke from glava 1.43)
  'halo-spectrum': {
    description: 'The halo with streaks colored from low notes to high',
    details: ['Needs glava 1.43 or later.'],
    instances: [{
      name: 'halo', module: 'halo', opacity: 0.9, placement: { anchor: 'center', width: '50%', height: '80%' }, palette: { mode: 'spectrum' },
      halo: { radius: 160, spread: 220, particle_shape: 'streak', colors: ['#3a86ff', '#8338ec', '#ff006e', '#fb5607', '#ffbe0b'] }
    }]
  },
  'halo-drift': {
    description: 'The halo falling inward, its one color slowly drifting',
    details: ['Needs glava 1.43 or later.'],
    instances: [{
      name: 'halo', module: 'halo', opacity: 0.9, placement: { anchor: 'center', width: '50%', height: '80%' }, palette: { mode: 'drift', period: 6 },
      halo: { radius: 260, spread: 220, rise: 'inward', smoke_speed: 0.4 }
    }]
  },
  // glava 1.46's gallery looks: a ring's center, beat rings, sparks and smoke, and bars that swell with the bass (an
  // older glava draws them without these)
  'halo-nova': {
    description: 'A ring with a beating orb inside, streaks and a ring on each beat',
    details: ['Needs glava 1.46 or later.'],
    instances: [{
      name: 'halo', module: 'halo', opacity: 0.9, placement: { anchor: 'center', width: '50%', height: '80%' }, palette: { mode: 'spectrum' },
      halo: { radius: 160, spread: 220, ring_amplify: 110, center: 'orb', particle_shape: 'streak', bass_swell: 0.6, beat_ring: 100, bass_pulse: 30, bloom: 80,
        colors: ['#3a86ff', '#8338ec', '#ff006e', '#fb5607', '#ffbe0b'] }
    }]
  },
  'halo-circle-mist': {
    description: 'A halo off a ring full of turning mist',
    details: ['Needs glava 1.46 or later.'],
    instances: [{
      name: 'halo', module: 'halo', opacity: 0.9, placement: { anchor: 'center', width: '50%', height: '80%' },
      halo: { radius: 160, spread: 220, ring_amplify: 130, center: 'mist', beat_ring: 60, colors: ['#50ffc0', '#3060ff'] }
    }]
  },
  'halo-scope': {
    description: 'A halo round the waveform, bent into a ring',
    details: ['Needs glava 1.46 or later.'],
    instances: [{
      name: 'halo', module: 'halo', opacity: 0.9, placement: { anchor: 'center', width: '50%', height: '80%' },
      halo: { radius: 160, spread: 220, ring_amplify: 90, center: 'scope', colors: ['#a0ff60', '#20c0a0'] }
    }]
  },
  'radial-inferno': {
    description: 'A ring on fire: streaks, smoke, mist inside and a ring on each beat',
    details: ['Needs glava 1.46 or later.'],
    instances: [{
      name: 'ring', module: 'radial', placement: { anchor: 'center', width: '50%', height: '80%' },
      radial: { radius: 150, bars: 180, width: 4, amplify: 180, particles: 4, particle_shape: 'streak', smoke: 70, center: 'mist', beat_ring: 90,
        bass_swell: 0.4, bass_pulse: 20, bloom: 70, colors: ['#ff3010', '#ffe060'] }
    }]
  },
  'radial-embers': {
    description: 'A ring with embers falling toward its middle',
    details: ['Needs glava 1.46 or later.'],
    instances: [{
      name: 'ring', module: 'radial', placement: { anchor: 'center', width: '50%', height: '80%' },
      radial: { radius: 150, bars: 180, width: 4, amplify: 250, center: 'sparks', bloom: 50, colors: ['#ff4020', '#ffc040'] }
    }]
  },
  'radial-sparks': {
    description: 'A ring throwing sparks off its bars',
    details: ['Needs glava 1.46 or later.'],
    instances: [{
      name: 'ring', module: 'radial', placement: { anchor: 'center', width: '50%', height: '80%' },
      radial: { radius: 150, bars: 180, width: 4, amplify: 200, particles: 4, bloom: 50, colors: ['#ff6030', '#ffd080'] }
    }]
  },
  'circle-wave': {
    description: 'A circle of the spectrum round a wave',
    details: ['Needs glava 1.46 or later.'],
    instances: [{
      name: 'circle', module: 'circle', placement: { anchor: 'center', width: '50%', height: '80%' },
      circle: { radius: 160, line: 3, center: 'wave', bloom: 70, color: '#60e0ff' }
    }]
  },
  'bars-bass': {
    description: 'Bars along the bottom that grow with the bass',
    details: ['Needs glava 1.46 or later.'],
    instances: [{ name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '20%' }, bars: { bass_swell: 1, colors: ['#402080', '#ff50a0'] } }]
  },
  // From glava 1.48 to 1.58 (the modes, the frequency limits and the waterfall module); their sizes as glava's gallery
  // has them. palette.mode takes every color of the list, where the piped ones are the first two
  aurora: {
    description: 'Fine glowing bars along the bottom, northern-light colors flowing through them',
    details: ['Needs glava 1.48 or later.'],
    instances: [{
      name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '30%' }, palette: { mode: 'flow', period: 20, colors: ['#20ffa0', '#20c0ff', '#8040ff', '#ff40c0'] },
      bars: { width: 4, gap: 1, amplify: 300, bloom: 100, bloom_radius: 30 }
    }]
  },
  'bars-pulse': {
    description: 'Bars along the bottom, all one color: blue at rest, hot when the bass hits',
    details: ['Needs glava 1.48 or later.'],
    instances: [{
      name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '25%' }, palette: { mode: 'pulse', colors: ['#2030a0', '#a030e0', '#ff4080', '#ffe0a0'] },
      bars: { width: 12, gap: 4, bass_swell: 0.5, bloom: 70 }
    }]
  },
  'bars-channels': {
    description: 'Bars along the bottom, the left channel in warm colors and the right in cool ones',
    details: ['Needs glava 1.56 or later.'],
    instances: [{
      name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '25%' }, palette: { mode: 'channels', colors: ['#ff3060', '#ffb060', '#2060ff', '#60ffe0'] },
      bars: { width: 10, gap: 3, gradient: 150, bloom: 50 }
    }]
  },
  bassline: {
    description: 'Only the kick and the bass, in thick bars along the bottom',
    details: ['Needs glava 1.57 or later: an older one shows every frequency.'],
    instances: [{
      name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '25%' }, sound: { mirror: true }, palette: { mode: 'level', colors: ['#301060', '#c02080', '#ffb040'] },
      bars: { width: 40, gap: 8, gradient: 200, low_hz: 30, high_hz: 250, bloom: 60 }
    }]
  },
  dunes: {
    description: 'Slow sand-colored hills along the bottom',
    instances: [{
      name: 'graph', module: 'graph', placement: { anchor: 'bottom', width: '100%', height: '25%' }, sound: { smooth_factor: 0.1, gravity_step: 1.5, avg_frames: 8 }, palette: { mode: 'height', colors: ['#402030', '#c06040', '#ffd090'] },
      graph: { gradient: 140, join_channels: true, highlight: false, anti_alias: true }
    }]
  },
  oscilloscope: {
    description: 'A thin green line with a phosphor glow across the middle',
    details: ['Needs glava 1.54 or later: an older one brightens the line as it swings.'],
    instances: [{
      name: 'wave', module: 'wave', placement: { anchor: 'center', width: '100%', height: '50%' },
      wave: { color: '#50ff70', outline_color: '#00000000', min_thickness: 1, max_thickness: 2, brighten: 0, amplify: 350, bloom: 90, bloom_react: 0 }
    }]
  },
  'halo-channels': {
    description: 'A halo with the left channel warm and the right one cool',
    details: ['Needs glava 1.56 or later.'],
    instances: [{
      name: 'halo', module: 'halo', opacity: 0.9, placement: { anchor: 'center', width: '50%', height: '80%' }, palette: { mode: 'channels', colors: ['#ff4040', '#ffb060', '#3070ff', '#60ffe0'] },
      halo: { radius: 160, spread: 220, ring_amplify: 100 }
    }]
  },
  'halo-comets': {
    description: 'A small ring throwing long-lived comets far across the screen',
    details: ['Needs glava 1.43 or later.'],
    instances: [{
      name: 'halo', module: 'halo', opacity: 0.9, placement: { anchor: 'center', width: '70%', height: '100%' },
      halo: { radius: 90, spread: 400, particle_shape: 'streak', sectors: 28, particles: 3, particle_life: 4.5, particle_size: 9, beat_swell: 1, smoke: 0, bloom: 70, colors: ['#ffffff', '#60b0ff'] }
    }]
  },
  // The ring's center in the window's corner, whatever its size: half the window left and down of the middle
  'halo-corner': {
    description: 'A glowing quarter ring in the bottom left corner, particles rising from it',
    details: ['Needs glava 1.48 or later.'],
    instances: [{
      name: 'halo', module: 'halo', opacity: 0.9, rect: { x: 0, y: '50%', width: '28%', height: '50%' }, palette: { mode: 'flow', period: 20, colors: ['#ff4f6d', '#ffb347', '#40d0ff'] },
      defines: { CENTER_OFFSET_X: '(float(screen.x) * 0.5)', CENTER_OFFSET_Y: '(float(screen.y) * 0.5)' },
      halo: { radius: 200, spread: 260, sectors: 110, fit: false }
    }]
  },
  'radial-sun': {
    description: 'A burning sun in the middle with long rays, smoke drifting off it',
    details: ['Needs glava 1.46 or later.'],
    instances: [{
      name: 'ring', module: 'radial', placement: { anchor: 'center', width: '50%', height: '80%' }, palette: { mode: 'height', colors: ['#fff0a0', '#ffa020', '#ff3010'] },
      radial: { radius: 90, bars: 120, width: 4, amplify: 400, gradient: 200, outline_color: '#ffc040', center: 'orb', center_opacity: 1, smoke: 50, smoke_color: '#ff5010', bloom: 80, bloom_radius: 22 }
    }]
  },
  // One circle for each speaker, as radials has its rings
  duet: {
    description: 'Two circles side by side, one for each speaker, rippling with the bass',
    details: ['Needs glava 1.46 or later.'],
    instances: [
      {
        name: 'left', module: 'circle', channel: 'left', rect: { x: '5%', y: '15%', width: '42%', height: '70%' },
        circle: { radius: 160, line: 3, center: 'ripples', bass_pulse: 20, bloom: 60, color: '#ff6080' }
      },
      {
        name: 'right', module: 'circle', channel: 'right', rect: { x: '53%', y: '15%', width: '42%', height: '70%' },
        circle: { radius: 160, line: 3, center: 'ripples', bass_pulse: 20, bloom: 60, color: '#50b0ff' }
      }
    ]
  },
  waterfall: {
    description: 'The history of the sound falling down the top of the screen',
    details: ['Needs glava 1.58 or later.'],
    instances: [{
      name: 'waterfall', module: 'waterfall', placement: { anchor: 'top', width: '100%', height: '35%' }, palette: { mode: 'height', colors: ['#30208c', '#b02a8c', '#ff7038', '#ffe8a0'] },
      waterfall: { fade: 100 }
    }]
  },
  spectrogram: {
    description: 'A spectrogram along the bottom, the newest sound on the right',
    details: ['Needs glava 1.58 or later.'],
    instances: [{
      name: 'waterfall', module: 'waterfall', placement: { anchor: 'bottom', width: '100%', height: '20%' }, palette: { mode: 'height', colors: ['#200840', '#a01890', '#ff6060', '#ffe0a0'] },
      waterfall: { vertical: true, scroll: 90, fade: 30, high_hz: 8000 }
    }]
  },
  // The bars' own history behind them, rising: both draw one spectrum, low notes on the left
  embers: {
    description: 'Bars along the bottom with their history rising off them like embers',
    details: ['Needs glava 1.58 or later.'],
    instances: [
      {
        name: 'history', module: 'waterfall', rect: { x: 0, y: '50%', width: '100%', height: '50%' }, palette: { mode: 'height', colors: ['#601008', '#ff5010', '#ffd060'] },
        waterfall: { flip: true, fade: 100, bloom: 60 }
      },
      {
        name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '12%' }, sound: { mirror: true }, palette: { mode: 'height', colors: ['#ffd060', '#ff5010'] },
        bars: { width: 12, gap: 4, amplify: 200, bloom: 50 }
      }
    ]
  },
  // glava's own instruments together: dials over a spectrogram
  studio: {
    description: 'Two lit level dials bottom right, a spectrogram beside them',
    details: ['Needs glava 1.58 or later.'],
    instances: [
      {
        name: 'history', module: 'waterfall', rect: { x: '2%', y: '80%', width: '70%', height: '17%' }, palette: { mode: 'height', colors: ['#103060', '#2080c0', '#a0e0ff', '#ffffff'] },
        waterfall: { vertical: true, scroll: 90, fade: 20 }
      },
      {
        name: 'dials', module: 'vu', rect: { x: '74%', y: '80%', width: '24%', height: '17%' },
        vu: { style: 'needle', layout: 'side', color: '#ffffff', face: '#0c2448', scale_color: '#a0d8ff', peak_needle: true, peak_color: '#ffb030', bloom: 40 }
      }
    ]
  },
  // Bars down the left and right edges, rising inward (MIRROR_YX; bars have had it in every glava)
  'edge-bars': {
    description: 'Bars down the left and right edges, pointing inward',
    instances: [
      { name: 'left', module: 'bars', placement: { anchor: 'left', width: '8%', height: '100%' }, bars: { vertical: true, width: 10, gap: 3 } },
      { name: 'right', module: 'bars', placement: { anchor: 'right', width: '8%', height: '100%' }, bars: { vertical: true, flip: true, width: 10, gap: 3 } }
    ]
  },
  // glava 1.34's vu module: LED meters in the bottom right corner, side by side (the layout pinned from glava 1.36:
  // glava 1.40 stacks LED ladders in a wide window by itself), or stacked, each ladder the corner's whole width
  meters: {
    description: 'Two LED level meters side by side, bottom right',
    details: ['Needs glava 1.34 or later.'],
    instances: [{ name: 'meters', module: 'vu', rect: { x: '80%', y: '76%', width: '18%', height: '22%' }, vu: { style: 'leds', segments: 20, layout: 'side' } }]
  },
  'meters-stacked': {
    description: 'Two LED level meters stacked, bottom right',
    details: ['Needs glava 1.36 or later.'],
    instances: [{ name: 'meters', module: 'vu', rect: { x: '80%', y: '76%', width: '18%', height: '22%' }, vu: { style: 'leds', segments: 30, layout: 'stack' } }]
  },
  // glava's vu-stacked: analog dials, left above right, with a thin needle at each held peak (glava 1.36)
  'dials-stacked': {
    description: 'Two analog level dials stacked at the right edge',
    details: ['Needs glava 1.36 or later.'],
    instances: [{ name: 'dials', module: 'vu', rect: { x: '86%', y: '50%', width: '12%', height: '45%' }, vu: { style: 'needle', layout: 'stack', peak_needle: true } }]
  },
  // Bars along the bottom with a ring above them
  party: {
    description: 'Bars along the bottom with a red and gold ring above them',
    instances: [
      { name: 'base', module: 'bars', placement: { anchor: 'bottom', height: '25%' } },
      {
        name: 'ring', module: 'radial', placement: { anchor: 'center', width: '40%', height: '60%' },
        radial: { radius: 120, bars: 140, amplify: 250, colors: ['#cc3333', '#ffcc66'] }
      }
    ]
  },
  // The presets below use sleeve's synced lyrics (docs/specs/sleeve.md); list order is stacking order, first lowest.
  // Over the wallpaper, the text colored from what is behind it. Lyrics above bars along the bottom
  lyrics: {
    description: 'Lyrics in the middle under the song\'s name, over bars along the bottom',
    details: [
      'Panel tuned by screenshot on 1440p (2026-11-28): a line naming the song above the lyrics band at --now-scale 3; at 2 it was too small beside the lyrics.'
    ],
    instances: [
      { name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '25%' } },
      { name: 'lyrics', engine: 'sleeve', opacity: 1, palette: WALLPAPER_COLORS, placement: { anchor: 'center', width: '100%', height: '60%' }, sleeve: nowPanel('minimal', 'top-center', 3) }
    ]
  },
  // Only lyrics, with the wallpaper clear around them
  'lyrics-only': {
    description: 'Lyrics over a song card, the wallpaper clear around them',
    details: [
      'Panel tuned by screenshot on 1440p (2026-11-28): the now-playing card at the foot of the lyrics box at scale 2, clear of the lyrics.'
    ],
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, palette: WALLPAPER_COLORS, placement: { anchor: 'center', width: '70%', height: '70%' }, sleeve: nowPanel('full', 'bottom-center', 2) }]
  },
  // Lyrics down the left third, bars along the bottom of the rest
  'lyrics-side': {
    description: 'Lyrics over a song card in the left third, bars along the rest',
    details: [
      'Panel tuned by screenshot on 1440p (2026-11-28): the card at the bottom of the left third at scale 2, the lyrics above it.'
    ],
    instances: [
      { name: 'lyrics', engine: 'sleeve', opacity: 1, palette: WALLPAPER_COLORS, placement: { anchor: 'left', width: '33%', height: '100%' }, sleeve: nowPanel('full', 'bottom-left', 2) },
      { name: 'bars', module: 'bars', rect: SIDE_RECTS.bars }
    ]
  },
  // The song in one row across the bottom (sleeve 0.97.0). The page is see-through, and a row
  // gets a band of it by the page being a band: worked out from the wallpaper under the band alone, as its text colors are
  'lyrics-ticker': {
    description: 'The lyrics in one moving row along the bottom',
    details: ['Needs sleeve 0.97.0; an older one shows its lines under each other in the band.', 'Seen on a 1440p test display over sleeve\'s demo song, 2026-12-10: the word sung holds in the middle, the next line and a half to its right; 16% tall left the row with more band than it fills.'],
    instances: [
      { name: 'lyrics', engine: 'sleeve', opacity: 1, palette: WALLPAPER_COLORS, placement: { anchor: 'bottom', width: '100%', height: '12%' }, sleeve: { now: 'lyrics', lyrics_direction: 'horizontal', lyrics_align: 'center', background: 'transparent' } }
    ]
  },
  // The wallpaper darkened under a see-through layer tinted from it, solid lyrics on it, a ring beside them with bars below it
  'lyrics-veil': {
    description: 'The song over its lyrics on the left, a ring and bars on the right',
    details: [
      'Panel tuned by screenshot on 1440p (2026-11-28): the card in a strip 18% tall above the lyrics at scale 1.8; in the 11% strip it had been tiny. The screensaver\'s veil looks share it.'
    ],
    instances: veil()
  },
  // The track's cover blended over the wallpaper, lyrics in the middle, bars along the bottom
  'lyrics-blend': {
    description: 'The cover blended over the wallpaper, lyrics in the middle, bars along the bottom',
    details: [
      'Panel tuned by screenshot on 1440p (2026-11-28): a line naming the song at the top at scale 3; a strip since sleeve 0.53.0, along the top, as the bars hold the bottom.'
    ],
    instances: [
      { name: 'lyrics', engine: 'sleeve', opacity: 1, palette: WALLPAPER_COLORS, placement: { anchor: 'fill' }, sleeve: { lyrics_area: '60%x70%+20%+5%', lyrics_align: 'center', background: 'cover@0.6', ...nowPanel('strip', 'top-center', 3) } },
      { name: 'bars', module: 'bars', placement: { anchor: 'bottom', width: '100%', height: '25%' } }
    ]
  },
  // The screensaver's own (screensaver.preset): the wallpaper under a veil, lyrics, a ring and bars, the ring and
  // bars blue to start with and turning through the hues together
  screensaver: {
    description: 'The song and its lyrics with a ring and bars that turn through the colors',
    wallpaper: '3 star videos',
    instances: veil({ cycle: true })
  },
  // The screensaver's look for a song without lyrics (screensaver.preset_without_lyrics): the same veil and
  // now-playing panel as the screensaver's own, its lyrics area empty, under bars across the whole width and a ring
  // over each half, the left one following the left speaker and the right one the right, below the panel's strip,
  // turning colors with the bars as the screensaver's own preset does. With no text to read, the veil is half as
  // strong, darkening the wallpaper somewhat
  'screensaver-instrumental': {
    description: 'A ring for each speaker and bars along the bottom; for songs without lyrics',
    wallpaper: '3 star videos',
    instances: radials()
  },
  // projectM as the whole background, with lyrics and bars over it. Very demanding, so at 30 frames a second, and it
  // gives way at the load section's image level
  'screensaver-projectm': {
    description: 'projectM full screen with lyrics on the left and bars beside them; very demanding',
    wallpaper: false,
    instances: [
      { name: 'projectm', engine: 'projectm', placement: { anchor: 'fill' } },
      { name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: { lyrics_area: '33%x100%+0+0', background: 'transparent' } },
      { name: 'bars', module: 'bars', rect: SIDE_RECTS.bars }
    ]
  },
  // sleeve as the whole background, with its cover hiding the wallpaper: lyrics on the left, a ring and bars on the right
  'lyrics-stage': {
    description: 'The sharp cover full screen; lyrics over a song card on the left, a ring and bars on the right',
    details: [
      'Panel tuned by screenshot on 1440p (2026-11-28): the card at the foot of the lyrics column at scale 2, over the sharp cover.'
    ],
    wallpaper: false,
    instances: [
      { name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: { lyrics_area: '33%x100%+0+0', background: 'cover', cover: 'sharp', ...nowPanel('full', 'bottom-left', 2, '33%x100%+0+0') } },
      { name: 'bars', module: 'bars', rect: SIDE_RECTS.bars },
      { name: 'ring', module: 'radial', rect: SIDE_RECTS.ring, radial: RING }
    ]
  },
  // Lyrics on the left, the whole cover sharp beside them (sleeve 0.48.0's --art-fit), over whichever cover look is
  // picked (the user's own until one is), since style lays over the cover's variables
  'lyrics-cover': {
    description: 'The whole cover, sharp, with the song under it, beside lyrics on the left',
    details: [
      'Panel tuned by screenshot on 1440p (2026-11-28): a caption under the whole cover at scale 3, not a card, which would show the cover twice; long titles wrap to two lines. A strip since sleeve 0.53.0, which adds the seek bar.'
    ],
    wallpaper: false,
    instances: [
      // No card: the cover already stands beside the lyrics, so only a strip under it
      { name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: {
        lyrics_area: '40%x100%+0+0', background: 'cover', ...nowPanel('strip', 'bottom-center', 3, '60%x100%+40%+0'),
        style: { '--art-fit': 'contain', ...nowPanel('strip', 'bottom-center', 3).style }
      } }
    ]
  },
  // The artist's pictures (sleeve 0.110.0, from musicman): a wide one where the cover goes, the portrait in the card.
  // Each is the cover while sleeved has none for the artist, or with an older sleeve
  'lyrics-artist': {
    description: 'A blurred picture of the artist, lyrics in the middle, the song on a card with a portrait',
    wallpaper: false,
    instances: [
      { name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: {
        lyrics_area: '60%x80%+20%+0', lyrics_align: 'center', background: 'artist', ...styled(nowPanel('card', 'bottom-left', 2), { '--now-art': 'artist' })
      } },
      { name: 'wave', module: 'wave', opacity: 0.6, placement: { anchor: 'bottom', width: '100%', height: '20%' }, wave: { color: '#33aacc' } }
    ]
  },
  'artist-stage': {
    description: 'A sharp picture of the artist; lyrics over a song card on the left, a ring and bars on the right',
    wallpaper: false,
    instances: [
      { name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: {
        lyrics_area: '33%x100%+0+0', background: 'artist', cover: 'sharp', ...styled(nowPanel('full', 'bottom-left', 2, '33%x100%+0+0'), { '--now-art': 'artist' })
      } },
      { name: 'bars', module: 'bars', rect: SIDE_RECTS.bars },
      { name: 'ring', module: 'radial', rect: SIDE_RECTS.ring, radial: RING }
    ]
  },
  // The artist as one part of the screen (2027-01-01), the wallpaper showing round it except where said. The wide picture goes
  // behind the lyrics alone, faded out at its edges, or stands framed beside them; the portrait takes the song panel's cover
  'artist-fade': {
    description: 'The artist on the left fading into the wallpaper, lyrics over them, a song card on the right',
    details: [ARTIST_NOTE],
    instances: page({
      lyrics_area: '66%x100%+0+0', background: 'transparent', lyrics_background: 'artist', ...styled(nowPanel('full', 'bottom-right', 2, '34%x100%+66%+0'), {
        ...WIDE_PICTURE, '--lyrics-art-dim': '0.5', '--lyrics-background-mask': 'linear-gradient(to right, #000 50%, #00000080 75%, transparent)',
        '--lyrics-margin': '6cqw', '--now-background': '#05070cb0', '--now-background-radius': '16px'
      })
    }, WALLPAPER_COLORS)
  },
  'artist-oval': {
    description: 'Lyrics on a soft oval of the artist melting into the wallpaper, over a song strip',
    details: [ARTIST_NOTE],
    instances: page({
      lyrics_area: '70%x84%+15%+1%', lyrics_align: 'center', background: 'transparent', lyrics_background: 'artist', ...styled(STRIP, {
        ...WIDE_PICTURE, '--lyrics-art-dim': '0.5', '--lyrics-background-shape': 'ellipse', '--lyrics-background-edge': '40%',
        '--lyrics-background-falloff': 'smooth', '--lyrics-margin': '20cqw', '--lyrics-anchor': '50%', '--now-background': '#05070cb0', '--now-background-radius': '16px'
      })
    }, WALLPAPER_COLORS)
  },
  'artist-horizon': {
    description: 'The artist across the top fading down into the wallpaper, lyrics low on the screen',
    details: [ARTIST_NOTE],
    instances: page({
      lyrics_area: '100%x92%+0+0', lyrics_align: 'center', background: 'transparent', lyrics_background: 'artist', ...styled(nowPanel('strip', 'bottom-center', 2.2), {
        ...WIDE_PICTURE, '--lyrics-art-dim': '0.25', '--lyrics-background-mask': 'linear-gradient(to bottom, #000 45%, #00000070 72%, transparent 95%)',
        '--lyrics-margin': '20cqw', '--lyrics-anchor': '76%', '--lyrics-past-opacity': '0', '--lyrics-mask-edge': '3%', '--now-background': '#05070cb0', '--now-background-radius': '16px'
      })
    }, WALLPAPER_COLORS)
  },
  'artist-photo': {
    description: 'A framed photo of the artist on the wallpaper, lyrics on a dark fade to its left',
    details: [ARTIST_NOTE],
    instances: page({
      lyrics_area: '45%x100%+0+0', background: 'artist@0', lyrics_background: '#05070ccc', ...styled(nowPanel('strip', 'bottom-center', 2.2, '55%x100%+45%+0'), {
        // The picture across the window unseen (@0), only the framed one
        '--art-fit': 'contain', '--art-fit-position': 'right', '--art-fit-margin': '9%', '--art-fit-radius': '18px',
        '--lyrics-background-mask': 'linear-gradient(to right, #000 60%, #00000080 82%, transparent)', '--now-background': '#05070cb0', '--now-background-radius': '16px'
      })
    }, WALLPAPER_COLORS)
  },
  'artist-portrait': {
    description: 'A large portrait over the song on the left, lyrics on the right',
    details: [ARTIST_NOTE],
    instances: page({
      lyrics_area: '60%x100%+40%+0', background: 'transparent', ...styled(nowPanel('card', 'center-left', 3, '40%x100%+0+0'), { '--now-margin': '96px', '--now-art': 'artist', '--now-cover-radius': '24px' })
    }, WALLPAPER_COLORS)
  },
  'artist-medallion': {
    description: 'A small round portrait beside the song in the corner, lyrics on a soft shade, the wallpaper clear around them',
    details: [ARTIST_NOTE],
    instances: page({
      lyrics_area: '64%x76%+18%+2%', lyrics_align: 'center', background: 'transparent', lyrics_background: '#05070cb0', ...styled(nowPanel('full', 'bottom-left', 2.2), {
        '--lyrics-background-edge': '18%', '--lyrics-background-falloff': 'smooth', '--lyrics-margin': '14cqw', '--lyrics-anchor': '50%',
        '--now-art': 'artist', '--now-cover-radius': '50%', '--now-background': '#05070cb0', '--now-background-radius': '28px', '--now-background-padding': '1em'
      })
    }, WALLPAPER_COLORS)
  },
  'artist-ring': {
    description: 'A round portrait in a ring that moves with the music, lyrics below',
    details: [ARTIST_NOTE, 'The song is not named: its title would stand under the ring.'],
    instances: portraitRing({ lyrics_area: '70%x36%+15%+64%', lyrics_align: 'center', background: 'transparent' })
  },
  'artist-ghost': {
    description: 'The artist faintly over the wallpaper, lyrics in the middle, a song strip along the top, bars along the bottom',
    details: [ARTIST_NOTE],
    instances: [
      ...page({
        lyrics_area: '60%x66%+20%+8%', lyrics_align: 'center', background: 'artist@0.55', cover: 'sharp', ...nowPanel('strip', 'top-center', 2.4)
      }, WALLPAPER_COLORS),
      { name: 'bars', module: 'bars', palette: WALLPAPER_COLORS, placement: { anchor: 'bottom', width: '100%', height: '22%' } }
    ]
  },
  'artist-pane': {
    description: 'Lyrics on a rounded pane with the artist in it, over the blurred cover and a song strip',
    details: [ARTIST_NOTE],
    wallpaper: false,
    instances: page({
      lyrics_area: '66%x76%+17%+6%', lyrics_align: 'center', background: 'cover', cover: 'blurred', lyrics_background: 'artist', ...styled(STRIP, {
        ...WIDE_PICTURE, '--lyrics-art-dim': '0.5', '--lyrics-background-radius': '32px', '--lyrics-background-border': '1px solid #ffffff30',
        '--lyrics-background-shadow': '0 18px 60px #000000b0', '--lyrics-margin': '10cqw', '--lyrics-mask': 'on', '--lyrics-mask-edge': '12%'
      })
    })
  },
  'artist-radials': {
    description: 'A round portrait over the song between a ring for each speaker, bars along the bottom; for songs without lyrics',
    details: [ARTIST_NOTE],
    instances: radials().map(instance => {
      if (instance.engine === 'sleeve') return { ...instance, sleeve: { background: 'transparent', lyrics_area: 'none', ...styled(nowPanel('card', 'center', 2, '30%x75%+35%+0'), { '--now-art': 'artist', '--now-cover-radius': '50%' }) } };
      return { ...instance, palette: WALLPAPER_COLORS, ...(instance.channel ? { rect: { ...instance.rect, width: '36%', ...(instance.channel === 'right' ? { x: '64%' } : {}) } } : {}) };
    })
  },
  'artist-swirl': {
    description: 'Two blurred pictures of the artist turning, a round portrait over the song on the left, lyrics on the right',
    details: [ARTIST_NOTE],
    wallpaper: false,
    instances: page({
      lyrics_area: '60%x100%+40%+0', background: 'artist', cover: 'swirl', ...styled(nowPanel('card', 'center-left', 2.6, '40%x100%+0+0'), { '--now-margin': '96px', '--now-art': 'artist', '--now-cover-radius': '50%' })
    })
  },
  // Sunamu's moving background across the window, lyrics in the middle, a wave along the bottom
  'lyrics-blurred-swirl': {
    description: 'Two blurred covers turning and blending, lyrics in the middle, a wave along the bottom',
    details: [
      'Seen over 80 s on 1440p, 2026-11-28: lively patches of the cover\'s colors, best on colorful covers; 8 to 12% changed every 5 s. Lyrics: fair, as they can sit over pale parts of the cover.',
      'Second look, 100 s, no skipping, 2026-11-28: on a grey cover with an orange star, its shapes drift steadily and stay recognizable; 9 to 14% changed every 5 s, brightness 0.26.',
      'Cost on minerva (GTX 960, 2026-11-28): sleeve\'s processes took 60 to 78% of a core for the CSS swirl and the shader swirl alike, the GPU about 70%; the CSS port\'s 180px blur costs no more here, despite sleeve\'s note that it costs far more.',
      'The swirl look\'s own sizes (layers 1.2x, the cover at 160 px with blur 2, a turn in 35 s) came from a live trial on 2026-11-27: Sunamu\'s (2x, 64 px blurred 6, a minute) left a pale cover a still, even wash.'
    ],
    wallpaper: false,
    instances: [
      { name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: { lyrics_area: '60%x80%+20%+0', lyrics_align: 'center', background: 'cover', cover: 'swirl', ...nowPanel('strip', 'bottom-center', 3) } },
      { name: 'wave', module: 'wave', opacity: 0.6, placement: { anchor: 'bottom', width: '100%', height: '20%' }, wave: { color: '#33aacc' } }
    ]
  },
  // The same with Sunamu's tint, each copy multiplied by the cover's dark vibrant (sleeve 0.51.0 tints the shader swirl)
  'lyrics-blurred-swirl-tinted': {
    description: 'Two blurred covers turning in the cover\'s dark accent color, lyrics in the middle',
    details: [
      'Second look, 100 s, no skipping, 2026-11-28: deep red fields from the cover\'s accent with the lyrics clear on them; 6 to 12% changed every 5 s; dark (brightness 0.08) but rich (color 0.84). One of the best.',
      'Tint since sleeve 0.52.0: the hue of the cover\'s dark vibrant at full strength. On a dark cover that went black before (Indigo Road), the simulated brightness rose from 0.01 to 0.15; a light cover\'s whites take the tint\'s color (Channo, Blue: deep blue). Partial strength was tried and washed the blurred looks out and muddied the sharp ones, whose exclusion turns a blue tint green and a lighter one olive. sleeve 0.52.1 sets the text\'s colors against the tinted cover.'
    ],
    wallpaper: false,
    instances: [
      { name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: {
        lyrics_area: '60%x80%+20%+0', lyrics_align: 'center', background: 'cover', cover: 'swirl', ...nowPanel('strip', 'bottom-center', 3),
        style: { ...nowPanel('strip', 'bottom-center', 3).style, '--swirl-tint': 'cover' }
      } },
      { name: 'wave', module: 'wave', opacity: 0.6, placement: { anchor: 'bottom', width: '100%', height: '20%' }, wave: { color: '#33aacc' } }
    ]
  },
  // lyrics-blurred-swirl at Sunamu's pace, a turn a minute: calmer
  'lyrics-blurred-slow': {
    description: 'Two blurred covers turning once a minute, lyrics in the middle; calm',
    details: [
      'Seen over 80 s on 1440p, 2026-11-28: almost the same as lyrics-blurred-swirl, 7 to 12% changed every 5 s against its 8 to 12%, slowing a little at the end of each turn. Lyrics: fair.',
      'Second look, 100 s, no skipping, 2026-11-28: vivid purple and orange shapes on a colorful cover, grey on a grey one; 7 to 13% changed every 5 s, hard to tell from lyrics-blurred-swirl.'
    ],
    wallpaper: false,
    instances: [
      { name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: {
        lyrics_area: '60%x80%+20%+0', lyrics_align: 'center', background: 'cover', cover: 'swirl', ...nowPanel('strip', 'bottom-center', 3),
        style: { ...nowPanel('strip', 'bottom-center', 3).style, '--swirl-period': '60' }
      } },
      { name: 'wave', module: 'wave', opacity: 0.6, placement: { anchor: 'bottom', width: '100%', height: '20%' }, wave: { color: '#33aacc' } }
    ]
  },
  // Sunamu's background and its variations. details are what an 80 s look at each on 1440p showed (2026-11-28; the change
  // is the share of the picture that changed in each 5 s), shown with the animation in the menu's i and the web page.
  // Sunamu's background as Sunamu drew it (its ui/sunamu/Background.css): two copies of the cover twice the window's
  // longer side, blurred 180px, at half brightness and 1.5 saturation, exclusion blended, turning opposite ways once a
  // minute, the second 10 s behind; sleeve's CSS port of it (sleeve-art-swirl-css) rather than its shader. Laid out as
  // Sunamu is: the now-playing card on the left, lyrics on the right. Kept as the reference for the rest.
  'lyrics-blurred-sunamu': {
    description: 'Two heavily blurred covers drifting slowly, a song card on the left, lyrics on the right',
    details: [
      'The reference: Sunamu\'s own background, untinted, which the other Sunamu looks vary.',
      'Seen over 80 s on 1440p, 2026-11-28: an even, slowly drifting wash, dull grey on most covers; 6 to 9% of it changed every 5 s. Lyrics: very good.',
      'Second look, 100 s, no skipping, 2026-11-28: a flat grey wash on a grey cover; the change pulses every 50 s (4 to 18%) as the two eased turns line up.',
      'Cost on minerva (GTX 960, 2026-11-28): sleeve\'s processes took 60 to 78% of a core for the CSS swirl and the shader swirl alike, the GPU about 70%; the CSS port\'s 180px blur costs no more here, despite sleeve\'s note that it costs far more.'
    ],
    wallpaper: false,
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: sunamu() }]
  },
  // Sunamu's background with Sunamu's tint: each copy multiplied with the cover's dark vibrant color
  'lyrics-blurred-tinted': {
    description: 'A soft, slow wash in the cover\'s dark accent color, a song card on the left, lyrics on the right',
    details: [
      'Seen over 80 s on 1440p, 2026-11-28: one rich tone of the cover fills the screen (amber, deep blue), soft and slowly shifting; 3 to 8% changed every 5 s. Lyrics: very good. A top pick.',
      'Second look, 100 s, no skipping, 2026-11-28: nearly black on a dark, grey cover (brightness 0.02, 1% change): the cover\'s dark accent times half brightness leaves almost nothing. Fine on colorful covers, unusable on dark ones.',
      'Tint since sleeve 0.52.0: the hue of the cover\'s dark vibrant at full strength. On a dark cover that went black before (Indigo Road), the simulated brightness rose from 0.01 to 0.15; a light cover\'s whites take the tint\'s color (Channo, Blue: deep blue). Partial strength was tried and washed the blurred looks out and muddied the sharp ones, whose exclusion turns a blue tint green and a lighter one olive. sleeve 0.52.1 sets the text\'s colors against the tinted cover.'
    ],
    wallpaper: false,
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: sunamu({ tint: true }) }]
  },
  // Variations on it, each changing one thing, tried live on 2026-11-28 (sleeve ctl display) to compare
  'lyrics-blurred-soft': {
    description: 'Soft shapes of the cover that keep forming and fading, a song card on the left, lyrics on the right',
    details: [
      'Seen over 80 s on 1440p, 2026-11-28: soft patches of color with edges that keep forming; 10 to 21% changed every 5 s, the most of the blurred looks. Lyrics: very good. The top pick.',
      'Second look, 100 s, no skipping, 2026-11-28: on a grey cover, soft grey shapes moving in 50 s pulses (4 to 19% changed every 5 s); brightness 0.21.'
    ],
    wallpaper: false,
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: sunamu({
      style: { '--swirl-blur': '50px', '--swirl-brightness': '0.75', '--art-saturation': '1.25', '--art-opacity': '0.75' }
    }) }]
  },
  'lyrics-blurred-soft-tinted': {
    description: 'Soft shapes of the cover in its dark accent color, a song card on the left, lyrics on the right',
    details: [
      'Second look, 100 s, no skipping, 2026-11-28: deep blue (and red) fields with soft shapes, the lyrics clear; 4 to 10% changed every 5 s; brightness 0.13, color 0.38. One of the best.',
      'Tint since sleeve 0.52.0: the hue of the cover\'s dark vibrant at full strength. On a dark cover that went black before (Indigo Road), the simulated brightness rose from 0.01 to 0.15; a light cover\'s whites take the tint\'s color (Channo, Blue: deep blue). Partial strength was tried and washed the blurred looks out and muddied the sharp ones, whose exclusion turns a blue tint green and a lighter one olive. sleeve 0.52.1 sets the text\'s colors against the tinted cover.'
    ],
    wallpaper: false,
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: sunamu({
      tint: true, style: { '--swirl-blur': '50px', '--swirl-brightness': '0.75', '--art-saturation': '1.25', '--art-opacity': '0.75' }
    }) }]
  },
  'lyrics-blurred-offset': {
    description: 'Two blurred covers turning opposite ways for stronger colors, lyrics on the right',
    details: [
      'Seen over 80 s on 1440p, 2026-11-28: much like lyrics-blurred-sunamu, now and then a stronger patch of color where the copies meet; 5 to 11% changed every 5 s. Lyrics: very good.',
      'Second look, 100 s, no skipping, 2026-11-28: blue and orange gradients on a colorful cover, then grey on a dark one; 7 to 16% changed every 5 s.'
    ],
    wallpaper: false,
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: sunamu({ style: { '--swirl-delay': '30' } }) }]
  },
  'lyrics-blurred-vivid': {
    description: 'Two blurred covers with much richer colors, for pale covers, lyrics on the right',
    details: [
      'Seen over 80 s on 1440p, 2026-11-28: barely richer than lyrics-blurred-sunamu on the covers that played, none of them pale; 7 to 12% changed every 5 s. Lyrics: very good.',
      'Second look, 100 s, no skipping, 2026-11-28: nothing to boost on a colorless cover (color 0.03): it only helps pale covers that have some color.'
    ],
    wallpaper: false,
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: sunamu({ style: { '--art-saturation': '2.5' } }) }]
  },
  // The custom Sunamu theme on charon (~/.config/sunamu/themes/custom/background.css, overrides laid over
  // Background.css, in its electron scene's widget mode, where Sunamu's own rule for the two copies does not apply):
  // the copies sharp and unfiltered, the whole at half opacity, with Sunamu's tint
  'lyrics-sharp-tinted': {
    description: 'Faint sharp covers turning in the cover\'s dark accent color, lyrics on the right',
    details: [
      'Seen over 80 s on 1440p, 2026-11-28: deep fields of the cover\'s accent with faint sharp shapes; 6 to 10% changed every 5 s (turning eased then, constant since). Lyrics: good. A top pick.',
      'Untinted, the same copies were striking on bright covers and nearly black on dark ones.',
      'Second look, 100 s, no skipping, 2026-11-28: moody teal fields with the cover\'s sharp pattern, an even 3 to 4% every 5 s with no pauses since the turns went linear; brightness 0.10. Good.',
      'Tint since sleeve 0.52.0: the hue of the cover\'s dark vibrant at full strength. On a dark cover that went black before (Indigo Road), the simulated brightness rose from 0.01 to 0.15; a light cover\'s whites take the tint\'s color (Channo, Blue: deep blue). Partial strength was tried and washed the blurred looks out and muddied the sharp ones, whose exclusion turns a blue tint green and a lighter one olive. sleeve 0.52.1 sets the text\'s colors against the tinted cover.'
    ],
    wallpaper: false,
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: sunamu({ sharp: true, tint: true }) }]
  },
  'lyrics-sharp-bright': {
    description: 'A bright, busy collage of sharp covers; more for watching than reading',
    details: [
      'Seen over 80 s on 1440p, 2026-11-28: a black and white collage, the busiest look by far: 18 to 27% changed every 5 s, twice the others. Lyrics: poor. Better as a screensaver.',
      'Second look, 100 s, no skipping, 2026-11-28: a vivid patterned collage on a colorful cover, black and white on a photo; 12 to 22% changed every 5 s. Striking, busy.'
    ],
    wallpaper: false,
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: sunamu({ sharp: true, style: { '--swirl-brightness': '1.4' } }) }]
  },
  // The tint pulls the black and white collage toward one tone, which may leave the lyrics readable
  'lyrics-sharp-bright-tinted': {
    description: 'The collage of sharp covers, calmed toward the cover\'s dark accent color',
    details: [
      'Second look, 100 s, no skipping, 2026-11-28: the tint calms lyrics-sharp-bright to an even 6 to 11% every 5 s, dark grey on a black and white cover; the lyrics stay readable.',
      'Tint since sleeve 0.52.0: the hue of the cover\'s dark vibrant at full strength. On a dark cover that went black before (Indigo Road), the simulated brightness rose from 0.01 to 0.15; a light cover\'s whites take the tint\'s color (Channo, Blue: deep blue). Partial strength was tried and washed the blurred looks out and muddied the sharp ones, whose exclusion turns a blue tint green and a lighter one olive. sleeve 0.52.1 sets the text\'s colors against the tinted cover.'
    ],
    wallpaper: false,
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: sunamu({ sharp: true, tint: true, style: { '--swirl-brightness': '1.4' } }) }]
  },
  'lyrics-sharp-duotone': {
    description: 'Sharp covers turning in one steel blue, the same for every song, lyrics on the right',
    details: [
      'Seen over 80 s on 1440p, 2026-11-28: calm blue-grey sharp shapes; 5 to 13% changed every 5 s (turning eased then, constant since). Lyrics: good. lyrics-sharp-tinted does the same with each cover\'s own color.',
      'Second look, 100 s, no skipping, 2026-11-28: calm blue-grey with sharp shapes, 3 to 8% changed every 5 s; the lyrics stay readable.'
    ],
    wallpaper: false,
    instances: [{ name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: sunamu({ sharp: true, tint: '#4a6a9a' }) }]
  },
  // The soft tinted cover with no lyrics: the now-playing card on the left, a ring for each speaker and bars on the right
  'cover-radials': {
    description: 'Soft swirls of the cover, a song card on the left, a ring for each speaker; for songs without lyrics',
    details: [
      'A card since sleeve 0.53.0 (seen live 2026-11-28). No lyrics since sleeve 0.54.0 (lyrics_area: none), which a song with lyrics drew across the left ring; an older sleeve still draws them.'
    ],
    wallpaper: false,
    instances: [
      { name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: {
        ...sunamu({ tint: true, style: { '--swirl-blur': '50px', '--swirl-brightness': '0.75', '--art-saturation': '1.25', '--art-opacity': '0.75' } }),
        now: 'card', lyrics_area: 'none'
      } },
      { name: 'ring-left', module: 'radial', channel: 'left', palette: CYCLE_COLORS, rect: { x: '40%', y: '8%', width: '30%', height: '64%' }, radial: VEIL_RING },
      { name: 'ring-right', module: 'radial', channel: 'right', palette: CYCLE_COLORS, rect: { x: '70%', y: '8%', width: '30%', height: '64%' }, radial: VEIL_RING },
      { name: 'bars', module: 'bars', palette: CYCLE_COLORS, rect: { x: '40%', y: '75%', width: '60%', height: '25%' }, bars: CYCLE_BARS }
    ]
  },
  // sleeve as the whole background: the full now-playing panel on the left, lyrics on the right, a wave along the bottom
  'lyrics-now': {
    description: 'The cover full screen, a large song card on the left, lyrics on the right, a wave along the bottom',
    details: [
      'Panel tuned by screenshot on 1440p (2026-11-28): the card\'s area widened to 40% at scale 3, since sleeve caps a card to its area and past about 2.2 only the text grew; it was the size of the other cards, so lyrics-now looked like the rest.',
      'A card since sleeve 0.53.0 (seen live 2026-11-28): a large cover with title, artist, album and the seek bar beneath it, unlike any other preset.'
    ],
    wallpaper: false,
    instances: [
      // The card as the centrepiece, filling most of its third
      { name: 'lyrics', engine: 'sleeve', opacity: 1, placement: { anchor: 'fill' }, sleeve: {
        lyrics_area: '60%x75%+40%+0', background: 'cover', ...nowPanel('card', 'center-left', 3, '40%x75%+0+0')
      } },
      { name: 'wave', module: 'wave', opacity: 0.6, placement: { anchor: 'bottom', width: '100%', height: '25%' }, wave: { color: '#33aacc' } }
    ]
  },
  // sleeve 0.100.0's containers and lettering, and 0.101.0's word effects; an older sleeve shows the same layouts plain
  'lyrics-oval': {
    description: 'Lyrics on a soft oval of the cover that fades out into the dark',
    details: ['Needs sleeve 0.100.0 or later.'],
    wallpaper: false,
    instances: page({
      lyrics_area: '64%x80%+18%+2%', lyrics_align: 'center', background: 'cover', lyrics_background: 'cover@0.8', ...styled(STRIP, {
        '--art-dim': '0.7', '--lyrics-art-dim': '0.35', '--lyrics-background-shape': 'ellipse', '--lyrics-background-edge': '40%',
        '--lyrics-background-falloff': 'smooth', '--lyrics-margin': '20cqw', '--lyrics-anchor': '50%'
      })
    })
  },
  // The blur needs the cover behind it, still: a moving one is blurred again every frame
  'lyrics-frosted': {
    description: 'Lyrics on a pane of frosted glass over the sharp cover',
    details: ['Needs sleeve 0.100.0 or later.'],
    wallpaper: false,
    instances: page({
      lyrics_area: '56%x70%+22%+8%', lyrics_align: 'center', background: 'cover', cover: 'sharp', lyrics_background: '#ffffff14', ...styled(STRIP, {
        '--lyrics-background-radius': '28px', '--lyrics-background-blur': '16px', '--lyrics-background-saturate': '1.6',
        '--lyrics-background-brightness': '0.8', '--lyrics-background-border': '1px solid #ffffff40', '--lyrics-background-shadow': '0 18px 40px #000000b0',
        '--lyrics-background-gradient': 'linear-gradient(160deg, #ffffff30, #ffffff00 45%)', '--lyrics-mask': 'on', '--lyrics-mask-edge': '8%'
      })
    })
  },
  'lyrics-fade': {
    description: 'The wallpaper darkened from the left under the lyrics, a song card in the corner',
    details: [
      'Needs sleeve 0.100.0 or later.', 'Seen over four wallpapers on 1440p (2026-12-11): the lyrics read over all of them; the card, with nothing behind it, washed out over a bright sky, so it has a backing of its own.'
    ],
    instances: page({
      lyrics_area: '62%x100%+0+0', background: 'transparent', lyrics_background: '#05070ce0', ...styled(nowPanel('full', 'bottom-right', 2, '38%x100%+62%+0'), {
        '--lyrics-background-mask': 'linear-gradient(to right, #000 60%, #00000080 80%, transparent)',
        '--now-background': '#05070cb0', '--now-background-radius': '16px'
      })
    }, WALLPAPER_COLORS)
  },
  'lyrics-record': {
    description: 'The cover turning like a record on a glass panel, lyrics beside it',
    details: ['Needs sleeve 0.100.0 or later.'],
    wallpaper: false,
    instances: page({
      lyrics_area: '60%x100%+40%+0', background: 'cover', cover: 'blurred', ...styled(nowPanel('full', 'center-left', 3, '40%x100%+0+0'), {
        '--now-margin': '96px', '--now-background': '#10182880', '--now-background-radius': '16px', '--now-background-blur': '16px',
        '--now-background-gradient': 'linear-gradient(120deg, #ff6a8850, #2a3a8a30 70%)', '--now-background-border': '1px solid #ffffff40',
        '--now-cover-radius': '50%', '--now-cover-spin': '8s'
      })
    })
  },
  'lyrics-depth': {
    description: 'Every line but the one being sung small and out of focus',
    details: ['Needs sleeve 0.100.0 or later.'],
    instances: page({
      ...MIDDLE, background: 'transparent', ...styled(STRIP, { '--lyrics-scale': '1.2', '--lyrics-rest-scale': '0.82', '--lyrics-rest-blur': '3px', '--lyrics-past-opacity': '0.5', '--lyrics-coming-opacity': '0.8' })
    }, WALLPAPER_COLORS)
  },
  'lyrics-crawl': {
    description: 'Gold capitals leaning back into the distance on black, like a film\'s opening crawl',
    details: ['Needs sleeve 0.100.0 or later.'],
    wallpaper: false,
    instances: page({
      now: 'lyrics', lyrics_align: 'center', background: '#05060a', style: {
        '--lyrics-tilt': '28deg', '--lyrics-case': 'uppercase', '--lyrics-color': '#ffd166', '--lyrics-letter-spacing': '0.04em', '--lyrics-scale': '1.5',
        '--lyrics-anchor': '62%', '--lyrics-margin': '8cqw'
      }
    })
  },
  'lyrics-neon': {
    description: 'Words catching like neon tubes, pink and cyan on near black',
    details: ['Needs sleeve 0.101.0 or later.'],
    wallpaper: false,
    instances: page({
      ...MIDDLE, background: '#07060d', lyrics_word_effects: 'trail flicker',
      ...styled(STRIP, { '--lyrics-sung-color': '#ff4fd8', '--lyrics-sung-glow': '14px', '--lyrics-word-color': '#5ff4ff', '--lyrics-word-glow': '16px' })
    })
  },
  'lyrics-typed': {
    description: 'The words typed letter by letter as they are sung',
    details: ['Needs sleeve 0.101.0 or later.'],
    instances: page({
      ...MIDDLE, lyrics_align: 'left', background: 'transparent', lyrics_word_ease: 'steps', lyrics_word_effects: 'type', ...styled(STRIP, { '--lyrics-font': 'ui-monospace, monospace' })
    }, WALLPAPER_COLORS)
  },
  'lyrics-focus': {
    description: 'The blurred cover, lines softer the further they are from the one being sung',
    details: ['Needs sleeve 0.101.0 or later.'],
    wallpaper: false,
    instances: page({ ...MIDDLE, background: 'cover', cover: 'blurred', lyrics_word_effects: 'focus', ...STRIP })
  },
  // Soft focus (sleeve 0.116.0): one sleeve page each, told apart by the cover alone
  'lyrics-focus-pull': {
    description: 'Two turning covers coming into focus and melting into color again, lyrics over a song strip',
    details: ['Needs sleeve 0.116.0 or later: an older one shows the sharp cover moving, with no soft focus.'],
    wallpaper: false,
    instances: page({ ...MIDDLE, background: 'cover', cover: 'focus-pull', ...STRIP })
  },
  'lyrics-focus-trade': {
    description: 'Two turning covers trading focus, one sharpening as the other melts, lyrics over a song strip',
    details: ['Needs sleeve 0.116.0 or later: an older one shows the sharp cover moving, with no soft focus.'],
    wallpaper: false,
    instances: page({ ...MIDDLE, background: 'cover', cover: 'focus-trade', ...STRIP })
  },
  'lyrics-sharp-over-soft': {
    description: 'A sharp cover turning over a soft one, deep in color, lyrics over a song strip',
    details: ['Needs sleeve 0.116.0 or later: an older one shows the sharp cover moving, with no soft focus.'],
    wallpaper: false,
    instances: page({ ...MIDDLE, background: 'cover', cover: 'sharp-over-soft', ...STRIP })
  },
  'lyrics-bokeh': {
    description: 'A sharp cover under the soft glowing lights of another, lyrics over a song strip',
    details: ['Needs sleeve 0.116.0 or later: an older one shows the sharp cover moving, with no soft focus.'],
    wallpaper: false,
    instances: page({ ...MIDDLE, background: 'cover', cover: 'bokeh', ...STRIP })
  },
  'lyrics-focus-rim': {
    description: 'The cover sharp around the edges and soft under the lyrics, over a song strip',
    details: ['Needs sleeve 0.116.0 or later: an older one shows the sharp cover moving, with no soft focus.'],
    wallpaper: false,
    instances: page({ ...MIDDLE, background: 'cover', cover: 'focus-rim', ...STRIP })
  },
  'lyrics-focus-sweep': {
    description: 'A band of focus drifting across the soft cover, lyrics over a song strip',
    details: ['Needs sleeve 0.116.0 or later: an older one shows the sharp cover moving, with no soft focus.'],
    wallpaper: false,
    instances: page({ ...MIDDLE, background: 'cover', cover: 'focus-sweep', ...STRIP })
  },
  'lyrics-develop': {
    description: "Each song's cover developing like a photograph behind its lyrics, over a song strip",
    details: ['Needs sleeve 0.116.0 or later: an older one shows the sharp cover moving, with no soft focus.'],
    wallpaper: false,
    instances: page({ ...MIDDLE, background: 'cover', cover: 'develop', ...STRIP })
  },
  // The layouts the others leave out (2027-01-01), after sleeve's low-band, strip-top and tall
  'lyrics-subtitles': {
    description: 'A few lines low on the screen, as a film\'s subtitles, over the clear wallpaper',
    instances: page({ now: 'lyrics', lyrics_area: '80%x30%+10%+66%', lyrics_align: 'center', background: 'transparent', style: { '--lyrics-anchor': '50%' } }, WALLPAPER_COLORS)
  },
  'lyrics-strip-top': {
    description: 'The song on a strip along the top, its lyrics centered below',
    instances: page({ lyrics_area: '60%x84%+20%+16%', lyrics_align: 'center', background: 'transparent', ...nowPanel('strip', 'top-center', 3) }, WALLPAPER_COLORS)
  },
  'lyrics-tall': {
    description: 'A card with the cover over centered lyrics, for a monitor on its side',
    wallpaper: false,
    instances: page({ lyrics_area: '90%x50%+5%+50%', lyrics_align: 'center', background: 'cover', cover: 'blurred', ...nowPanel('card', 'center', 1.1, '100%x48%+0+0') })
  }
};

// The strip variants (2026-11-28): the song and its seek bar on a strip along the bottom of the whole window, lyrics
// centered across the middle, in place of the panel on the left, as the cover already is the background. Seen live on
// 1440p: with the panel's own 40% area the strip sat in its corner, so the areas change with it.
const STRIP_LAYOUT = { lyrics_area: '60%x86%+20%+0', lyrics_align: 'center', now: 'strip', now_position: 'bottom-center', now_area: '100%x100%+0+0' };
const STRIP_VARIANTS = ['lyrics-blurred-soft-tinted', 'lyrics-blurred-vivid', 'lyrics-sharp-tinted', 'lyrics-sharp-duotone'];
// What each shows, up to where its panel was named
const stripOf = (name, preset) => ({
  description: `${preset.description.replace(/, (a song card on the left|for pale covers|lyrics on the right).*$/, '')}, lyrics centered over a song strip`,
  details: ['Seen live on 1440p, 2026-11-28 (duotone and soft-tinted): lyrics centered with one seek bar across the bottom, and the cover not shown twice.'],
  wallpaper: preset.wallpaper,
  instances: preset.instances.map(instance => (instance.engine === 'sleeve' ? { ...instance, sleeve: { ...instance.sleeve, ...STRIP_LAYOUT } } : instance))
});
const WITH_STRIPS = Object.fromEntries(Object.entries(PRESETS).flatMap(([name, preset]) => (
  STRIP_VARIANTS.includes(name) ? [[name, preset], [`${name}-strip`, stripOf(name, preset)]] : [[name, preset]]
)));

// The two arrangements first drawn for a cover look of Sunamu's, by what they are
const named = (name, description) => ({ ...WITH_STRIPS[name], description });
const ALL = {
  ...WITH_STRIPS,
  'lyrics-wave': named('lyrics-blurred-swirl', 'Lyrics in the middle, the song on a strip along the bottom with a wave behind it'),
  'lyrics-panel': named('lyrics-blurred-sunamu', 'The song on a card on the left, lyrics on the right')
};

// The presets that are listed, stepped through and picked at random: each an arrangement of lyrics, song, pictures and
// visualizers that no other gives with its visualizer, colors, lettering or background changed. The rest were those changes
// under names of their own (until 3.161.0); a name still gives its look, in a config, a rule or a command.
export const LISTED_PRESETS = [
  'bars', 'ring', 'wave', 'waterfall', 'party', 'duet', 'radials', 'edge-bars', 'meters', 'embers', 'studio', 'artist-radials', 'cover-radials',
  'lyrics', 'lyrics-only', 'lyrics-strip-top', 'lyrics-wave', 'artist-oval', 'artist-pane', 'artist-horizon', 'artist-medallion',
  'lyrics-side', 'lyrics-veil', 'lyrics-cover', 'lyrics-panel', 'lyrics-now', 'lyrics-fade', 'lyrics-tall', 'artist-ring',
  'lyrics-ticker', 'lyrics-crawl', 'lyrics-subtitles', 'screensaver', 'screensaver-instrumental', 'screensaver-projectm'
];

// Every look with lyrics runs only while sound plays here, so a song playing on another device (Spotify Connect)
// shows its lyrics with no empty bars beside them: GLava stops in silence while sleeve stays up for a song
export const BUILTIN_PRESETS = Object.fromEntries(Object.entries(ALL).map(([name, preset]) => [
  name, preset.instances?.some(instance => instance.engine === 'sleeve') ? { only_while_playing: true, ...preset } : preset
]));
