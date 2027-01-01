import { readLyricStyles } from '../../src/visualizer/styles.js';

// A few styles and settings as sleeve 0.118.0 lists them (`sleeve presets styles|properties --json`)
const LISTED = {
  layout: [{ name: 'centered', summary: 'In the middle', display: { now: 'minimal' } }],
  background: [
    { name: 'blurred', summary: 'The cover, blurred', display: {} },
    { name: 'clear', summary: 'Nothing behind', display: { background: 'transparent' } },
    { name: 'paper', summary: 'A light page', display: { background: '#f4efe6' } }
  ],
  colors: [
    { name: 'auto', summary: 'Light or dark, by what is behind the text', display: {} },
    { name: 'gold', summary: 'Words sung in gold', display: { style: { '--lyrics-sung-color': '#ffd479' } }, hardToReadWith: ['paper'] },
    { name: 'ink', summary: 'Dark ink, for a light background', display: { style: { '--lyrics-color': '#2b2622', '--now-color': '#2b2622' } }, hardToReadWith: ['blurred', 'clear'] }
  ],
  lettering: [
    { name: 'plain', summary: 'The system font', display: {} },
    { name: 'bold', summary: 'The line sung much bolder', display: { style: { '--lyrics-weight': '500' } } },
    { name: 'mine', summary: 'My own', display: { style: { '--lyrics-font': 'Lato' } }, own: true }
  ],
  words: [
    { name: 'sweep', summary: 'A color sweeps through each word', display: {} },
    { name: 'typing', summary: 'Letter by letter', display: { wordEase: 'steps', wordEffects: 'type' } }
  ]
};
const PROPERTIES = [
  ['words', 'words', '0.67.0'], ['wordEase', 'words', '0.69.0'], ['wordEffects', 'words', '0.77.0'], ['--lyrics-word-scale', 'words', '0.77.0'],
  ['--lyrics-color', 'colors', '0.46.0'], ['--lyrics-sung-color', 'colors', '0.76.0'], ['--now-color', 'colors', '0.76.0'], ['--lyrics-later-color', 'colors', '0.200.0'],
  ['--lyrics-font', 'lettering', '0.46.0'], ['--lyrics-weight', 'lettering', '0.100.0'], ['background', 'background', '0.46.0'], ['--lyrics-halo', 'background', '0.79.0'], ['now', 'layout', '0.46.0']
].map(([name, kind, since]) => ({ name, kind, since }));

// execFile for readLyricStyles, answering as that sleeve
export const stylesExec = (command, args, options, callback) => callback(null, JSON.stringify(args[1] === 'styles' ? LISTED : PROPERTIES));
export const lyricStyles = (version = '0.118.0') => readLyricStyles('sleeve', version, { exec: stylesExec });
