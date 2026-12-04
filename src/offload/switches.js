// The offload switches (`backdrop offload accept|send|pause|resume`), kept in the database across restarts:
//   accept  whether this machine's workers take jobs from other machines; default offload.accept
//   send    whether this machine's daemon sends its encodes to offload.hosts; default offload.send
//   paused  whether this machine's daemon holds its bounce and smoothing queues, here and on the hosts alike
// accept and send set by hand override the config until set back to default; pause has no config default.

export const ACCEPT_SETTING = 'offload_accept';
export const SEND_SETTING = 'offload_send';
export const PAUSE_SETTING = 'offload_paused';

export const SWITCH_VALUES = ['on', 'off', 'default'];

// { on, set } for a switch: its value, and whether it was set by hand (over the config)
function readSwitch(database, key, fallback) {
  const value = database.getSetting(key, null);
  return typeof value === 'boolean' ? { on: value, set: true } : { on: fallback !== false, set: false };
}

export function offloadSwitches(database, config) {
  const settings = config.offload ?? {};
  return {
    accept: readSwitch(database, ACCEPT_SETTING, settings.accept),
    send: readSwitch(database, SEND_SETTING, settings.send),
    paused: database.getSetting(PAUSE_SETTING, false) === true
  };
}

// value: on, off or default (back to the config)
export function setSwitch(database, key, value) {
  if (!SWITCH_VALUES.includes(value)) throw new Error(`Expected ${SWITCH_VALUES.join(', ')}, not ${value}`);
  if (value === 'default') database.deleteSetting(key);
  else database.setSetting(key, value === 'on');
}

export function setPaused(database, paused) {
  if (paused) database.setSetting(PAUSE_SETTING, true);
  else database.deleteSetting(PAUSE_SETTING);
}
