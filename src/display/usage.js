import { execFile } from 'node:child_process';
import path from 'node:path';
import fs from 'fs-extra';
import { bounded, closeClient, connect } from './x11.js';

// What the info label says about the machine: the frames windows draw, and how busy the processor and graphics card are.

const DRM = '/sys/class/drm';
const SMI_TIMEOUT_MS = 5000;

// The processor's time so far from /proc/stat, in ticks over every core: { busy, total }
export function parseCpuTimes(text) {
  const [user, nice, system, idle, wait = 0, irq = 0, soft = 0, steal = 0] = /^cpu\s+(.*)$/m.exec(text)[1].split(/\s+/).map(Number);
  const busy = user + nice + system + irq + soft + steal;
  return { busy, total: busy + idle + wait };
}

// A percentage from two numbers, null without a whole
const share = (part, whole) => (whole > 0 && part >= 0 ? Math.min(100, Math.round(part / whole * 100)) : null);

// The share of the time between two readings that was busy, in whole percent; null when none went by
export function busyPercent(before, after) {
  const total = after.total - before.total;
  return total > 0 ? Math.min(100, Math.max(0, Math.round((after.busy - before.busy) / total * 100))) : null;
}

// How busy the processor and graphics card are, each reading covering the time since the one before. The card is the one
// the screen starts on (boot_vga): a laptop's other one stays asleep. amdgpu reports a percentage, nvidia through
// nvidia-smi; i915 only how long the card slept (RC6), so there it is the share of the time it was awake,
// and it has no memory of its own.
export class Usage {
  constructor({ readFile = file => fs.readFile(file, 'utf8'), readDir = dir => fs.readdir(dir), readLink = file => fs.readlink(file), now = () => performance.now(), exec } = {}) {
    Object.assign(this, { readFile, readDir, readLink, now });
    this.exec = exec ?? ((file, args) => new Promise((resolve, reject) => {
      execFile(file, args, { timeout: SMI_TIMEOUT_MS }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
    }));
    this.cpu = null;
    this.slept = null;
  }

  // { cpu, gpu, memory } in percent, memory the card's own in use; null for one that is not known (yet)
  async read() {
    const [cpu, card] = await Promise.all([this.readCpu().catch(() => null), this.readGpu().catch(() => null)]);
    return { cpu, gpu: card?.gpu ?? null, memory: card?.memory ?? null };
  }

  async readCpu() {
    const times = parseCpuTimes(await this.readFile('/proc/stat'));
    const before = this.cpu;
    this.cpu = times;
    return before && busyPercent(before, times);
  }

  async findCard() {
    const cards = [];
    for (const name of (await this.readDir(DRM)).filter(item => /^card\d+$/.test(item)).sort()) {
      const device = path.join(DRM, name, 'device');
      const driver = await this.readLink(path.join(device, 'driver')).then(link => path.basename(link), () => null);
      const first = (await this.readFile(path.join(device, 'boot_vga')).catch(() => '0')).trim() === '1';
      const slot = await this.readLink(device).then(link => path.basename(link), () => null);
      if (driver) cards.push({ name, device, driver, first, slot });
    }
    return cards.find(card => card.first) ?? cards[0] ?? null;
  }

  async readGpu() {
    if (this.card === undefined) this.card = await this.findCard();
    const { card } = this;
    if (!card) return null;
    const percent = text => (/^\s*\d+/.test(text) ? Math.min(100, Number.parseInt(text, 10)) : null);
    if (card.driver === 'amdgpu') {
      const [busy, used, total] = await Promise.all(['gpu_busy_percent', 'mem_info_vram_used', 'mem_info_vram_total']
        .map(name => this.readFile(path.join(card.device, name)).catch(() => '')));
      return { gpu: percent(busy), memory: share(Number.parseInt(used, 10), Number.parseInt(total, 10)) };
    }
    if (card.driver === 'nvidia') {
      const [busy, used, total] = (await this.exec('nvidia-smi', ['-i', card.slot, '--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'])).split(',');
      return { gpu: percent(busy), memory: share(Number.parseInt(used, 10), Number.parseInt(total, 10)) };
    }
    if (card.driver !== 'i915') return null;
    const slept = { ms: Number(await this.readFile(path.join(DRM, card.name, 'gt/gt0/rc6_residency_ms'))), at: this.now() };
    const before = this.slept;
    this.slept = slept;
    return before && { gpu: busyPercent({ busy: before.at - before.ms, total: before.at }, { busy: slept.at - slept.ms, total: slept.at }) };
  }
}

const COUNT_MS = 1000;
// A new watch reports the whole window once, which is no frame
const SETTLE_MS = 50;

// Frames a second each window drew over a second, as the X server saw them (the DAMAGE extension), so whatever draws it:
// a Map by window id, without the windows that are gone
export async function countFrames(windows, { ms = COUNT_MS, sleep = time => new Promise(resolve => setTimeout(resolve, time)) } = {}) {
  if (!windows.length) return new Map();
  const { client } = await connect();
  try {
    const gone = new Set();
    client.on('error', error => gone.add(error.badParam));
    const damage = await bounded(new Promise((resolve, reject) => client.require('damage', (error, ext) => (error ? reject(error) : resolve(ext)))), 'DAMAGE', () => client.terminate?.());
    const counts = new Map();
    for (const window of new Set(windows)) {
      const id = client.AllocID();
      counts.set(id, { window, frames: 0 });
      damage.Create(id, window, damage.ReportLevel.NonEmpty);
    }
    client.on('event', event => {
      const count = counts.get(event.damage);
      if (!count) return;
      count.frames++;
      // Reported again only once it is taken note of
      damage.Subtract(event.damage, 0, 0);
    });
    await sleep(SETTLE_MS);
    for (const count of counts.values()) count.frames = 0;
    const started = performance.now();
    await sleep(ms);
    const seconds = (performance.now() - started) / 1000;
    return new Map([...counts.values()].filter(({ window }) => !gone.has(window)).map(({ window, frames }) => [window, Math.round(frames / seconds)]));
  } finally {
    await closeClient(client);
  }
}
