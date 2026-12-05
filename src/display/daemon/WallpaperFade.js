const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Fades each wallpaper to black and back between items (display.fade_ms; 0 cuts), for a Daemon (passed in), whose
// screens hold the state: through mpv's brightness, apart from the contrast the dim uses. A load steps brightness up
// from where it is, so only an item that faded out fades in; a timer fades the item out half the fade before it is
// planned to end (Playlist.plannedPlay), re-timed whenever its limits are (a speed change), and waiting while mpv is
// paused. `next` and `prev` fade out on the CLI's side (DisplayControl) before they switch. Should no load come after
// a fade out (an end misjudged), the brightness comes back.
export const FADE_STEP_MS = 30;
const BLACK = -100;
// How long after a fade out without a load the brightness comes back
const RECOVER_MS = 2500;
// How long a paused item waits before its fade out is looked at again
const PAUSED_RETRY_MS = 1000;

// The CLI's side of a switch (`next`, `prev`): mpv's brightness down to black over ms before the change, so the
// daemon's load fades the new item in. A failure leaves the switch to cut.
export async function fadeOutBeforeSwitch(client, ms, step = FADE_STEP_MS) {
  if (!(ms > 0)) return;
  try {
    const from = await client.getProperty('brightness');
    if (typeof from !== 'number' || await client.getProperty('idle-active').catch(() => false)) return;
    const steps = Math.max(1, Math.round(ms / step));
    for (let index = 1; index <= steps; index++) {
      await client.setProperty('brightness', Math.round(from + (BLACK - from) * (index / steps)));
      if (index < steps) await sleep(ms / steps);
    }
  } catch {
    // An old mpv or a closing socket: the switch cuts
  }
}

export class WallpaperFade {
  constructor(daemon, { step = FADE_STEP_MS } = {}) {
    this.daemon = daemon;
    this.step = step;
  }

  get ms() {
    const value = this.daemon.config.get().display?.fade_ms;
    return Number.isInteger(value) && value > 0 ? value : 0;
  }

  // A new item began: up from black when the last one faded out, and a stop to whatever that fade left waiting
  async loaded(screen) {
    clearTimeout(screen.fadeRecover);
    const run = this.begin(screen);
    const from = await this.brightness(screen);
    if (from === 0) return;
    await this.ramp(screen, from, 0, this.ms / 2, run);
  }

  // The item plays for seconds from now (null: no end): its fade out is timed for half the fade before that
  schedule(screen, seconds) {
    clearTimeout(screen.fadeOutTimer);
    screen.fadeOutTimer = null;
    const ms = this.ms;
    if (!ms || seconds === null || !(seconds * 1000 > ms)) return;
    screen.fadeOutTimer = setTimeout(() => this.ending(screen), seconds * 1000 - ms / 2);
    screen.fadeOutTimer.unref?.();
  }

  async ending(screen) {
    screen.fadeOutTimer = null;
    if (this.daemon.stopping || this.daemon.screens.get(screen.monitor.name) !== screen) return;
    const paused = await screen.client.getProperty('pause').catch(() => false);
    if (paused) {
      screen.fadeOutTimer = setTimeout(() => this.ending(screen), PAUSED_RETRY_MS);
      screen.fadeOutTimer.unref?.();
      return;
    }
    await this.out(screen);
  }

  // Down to black over half the fade, then back up should no item load
  async out(screen) {
    const run = this.begin(screen);
    const from = await this.brightness(screen);
    await this.ramp(screen, from, BLACK, this.ms / 2, run);
    clearTimeout(screen.fadeRecover);
    screen.fadeRecover = setTimeout(() => {
      if (screen.fadeRun !== run) return;
      this.daemon.logger.debug?.('No item loaded after the wallpaper faded out; bringing it back', { monitor: screen.monitor.name });
      this.ramp(screen, BLACK, 0, this.ms / 2, this.begin(screen)).catch(() => {});
    }, RECOVER_MS + this.ms);
    screen.fadeRecover.unref?.();
  }

  stop(screen) {
    clearTimeout(screen.fadeOutTimer);
    clearTimeout(screen.fadeRecover);
    screen.fadeOutTimer = null;
    screen.fadeRecover = null;
    this.begin(screen);
  }

  begin(screen) {
    screen.fadeRun = (screen.fadeRun ?? 0) + 1;
    return screen.fadeRun;
  }

  async brightness(screen) {
    const value = await screen.client.getProperty('brightness').catch(() => 0);
    return typeof value === 'number' ? value : 0;
  }

  // Steps mpv's brightness from one value to another over ms; a later fade on the screen stops it where it is
  async ramp(screen, from, to, ms, run) {
    const steps = Math.max(1, Math.round(ms / this.step));
    try {
      for (let step = 1; step <= steps; step++) {
        if (screen.fadeRun !== run) return;
        await screen.client.setProperty('brightness', Math.round(from + (to - from) * (step / steps)));
        if (step < steps) await sleep(ms / steps);
      }
    } catch (error) {
      this.daemon.logger.warn('Wallpaper fade failed', { monitor: screen.monitor.name, error: error.message });
    }
  }
}
