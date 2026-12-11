// What this machine's music players are playing, read from the sound server (PulseAudio, or PipeWire's pulse
// server) with `pactl -f json`. Only streams of the players in audio_relay.players count: a notification, a video
// call or the relay's own stream is not music to relay.

// The null sink a client plays the server's music into, which its visualizer reads the monitor of (RelayPipe.js)
export const RELAY_SINK = 'backdrop_relay';

// How playerctl is asked for the players' states (pausedPlayers)
export const STATUS_FORMAT = '{{playerName}} {{status}}';

// The stream properties a player is known by; matched case-insensitively, a player's name anywhere in one
const PLAYER_PROPERTIES = ['application.name', 'application.process.binary', 'node.name', 'application.id'];

// Players that go by another name on MPRIS than their streams: Spotify's Soloist (its Connect receiver, whose stream is
// "Spotify") is soloist there, beside the app, which only mirrors what Soloist plays
const MPRIS_NAMES = { spotify: ['soloist'] };

// The player in players that a sink input belongs to, or null
export function streamPlayer(input, players) {
  const values = PLAYER_PROPERTIES.map(key => String(input?.properties?.[key] ?? '').toLowerCase()).filter(Boolean);
  return players.find(player => values.some(value => value.includes(String(player).toLowerCase()))) ?? null;
}

// A sink's volume in percent: the loudest channel, as pactl gives it ("54%")
export function sinkVolume(sink) {
  const channels = Object.values(sink?.volume ?? {}).map(channel => Number.parseInt(channel?.value_percent, 10));
  const valid = channels.filter(Number.isFinite);
  return valid.length ? Math.max(...valid) : null;
}

// The players that say they are paused, over MPRIS (`playerctl -a status`, a line of name and status each): Spotify can
// leave its stream uncorked while it is. Paused and nothing else: a player that says it plays, in any of its
// instances, is not, and one that says nothing, or Stopped (a bridge such as mpDris2 may say it wrongly), goes by its stream.
export function pausedPlayers(text, players) {
  const said = text.split('\n').map(line => line.trim().toLowerCase().split(/\s+/)).filter(([name, status]) => name && status);
  return players.filter(player => {
    const own = String(player).toLowerCase();
    const names = [own, ...(MPRIS_NAMES[own] ?? [])];
    const statuses = said.filter(([name]) => names.some(known => name.includes(known))).map(([, status]) => status);
    return statuses.includes('paused') && !statuses.includes('playing');
  });
}

// The snapshot for the sink inputs and sinks pactl listed: { active, player, sink, volume, muted }. Active when an
// uncorked stream of a player not in paused plays on a sink other than the relay's; its sink is then the one to relay, else the
// default output, whose volume the keys change.
export function activity(inputs, sinks, { players, paused = [], defaultSink = null }) {
  const byIndex = new Map(sinks.map(sink => [sink.index, sink]));
  const playing = inputs
    .filter(input => !input.corked)
    .map(input => ({ input, player: streamPlayer(input, players), sink: byIndex.get(input.sink) }))
    .find(({ player, sink }) => player && !paused.includes(player) && sink && sink.name !== RELAY_SINK);
  const sink = playing?.sink ?? sinks.find(item => item.name === defaultSink) ?? null;
  return {
    active: Boolean(playing),
    player: playing?.player ?? null,
    sink: sink?.name ?? defaultSink,
    volume: sinkVolume(sink),
    muted: Boolean(sink?.mute)
  };
}

// Reads the snapshot from the sound server; throws when pactl or the server is missing. Without playerctl, or
// a player it finds, no player counts as paused.
export async function readActivity(exec, { players }) {
  const [inputs, sinks, defaultSink, statuses] = await Promise.all([
    exec('pactl', ['-f', 'json', 'list', 'sink-inputs']),
    exec('pactl', ['-f', 'json', 'list', 'sinks']),
    exec('pactl', ['get-default-sink']),
    Promise.resolve().then(() => exec('playerctl', ['--all-players', 'status', '--format', STATUS_FORMAT], { timeout: 2000 })).catch(() => '')
  ]);
  return activity(JSON.parse(inputs || '[]'), JSON.parse(sinks || '[]'), { players, paused: pausedPlayers(String(statuses ?? ''), players), defaultSink: defaultSink.trim() || null });
}
