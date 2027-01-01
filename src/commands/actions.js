// What the commands with an action argument take, apart from the commands so `src/index.js` can describe them all without
// loading each

export const SCREENSAVER_ACTIONS = ['toggle', 'on', 'off', 'status'];
export const ENCODES_ACTIONS = ['status', 'gate', 'force'];
export const VISUALIZER_ACTIONS = ['reload', 'preset', 'background', 'check', 'auto', 'prefer', 'random', 'rate', 'label', 'veil', 'shots', 'projectm', 'import', 'try'];
// What `visualizer projectm`, `auto` and `prefer` take after them
// visualizer rate
export const RATE_VALUES = ['0', '1', '2', '3', 'none'];
export const PROJECTM_COMMANDS = ['next', 'previous', 'lock', 'unlock', 'skip', '1', '2', '3', 'unrate', 'undo', 'retry-slow'];
export const AUTO_VALUES = ['on', 'off', 'toggle'];
export const PREFER_VALUES = ['cover', 'wallpaper', 'toggle'];
export const AUDIO_ACTIONS = ['status', 'hold', 'watch'];
export const SHELLS = ['zsh', 'bash'];
export const OFFLOAD_ACTIONS = ['status', 'accept', 'send', 'pause', 'resume', 'stop'];
