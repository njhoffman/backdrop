// Which machine is the audio server, from what each one plays (streams.js). The machine whose players play while
// the other's do not is the server; the other is its client and relays the music. When both play, or neither, or
// the other machine cannot be reached (peer null), each stays local.

export const ROLES = ['server', 'client', 'local'];

// `backdrop audio hold`: a role held by hand over the music's choice, kept in the database (HOLD_SETTING); auto lets
// the music decide
export const HOLDS = ['server', 'client', 'auto'];
export const HOLD_SETTING = 'audio.hold';

// hold server: this machine never relays the other's music (a flapping relay stopped); hold client: it relays the
// other's music while it can reach it, whatever plays here (the visualizer on the other machine's music while both play)
export function decideRole(local, peer, hold = 'auto') {
  if (hold === 'server') return 'server';
  if (!peer) return 'local';
  if (hold === 'client') return 'client';
  const here = Boolean(local?.active);
  const there = Boolean(peer.active);
  if (here && !there) return 'server';
  if (there && !here) return 'client';
  return 'local';
}

// The host whose speakers play: this one as server, the peer as client, none while local
export function serverHost(role, hostname, peer) {
  if (role === 'server') return hostname;
  if (role === 'client') return peer;
  return null;
}
