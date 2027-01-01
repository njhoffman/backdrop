import { expect } from 'chai';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { busyPercent, parseCpuTimes, Usage } from '../../src/display/usage.js';
import { canRun } from '../helpers/require.js';

const exec = promisify(execFile);
const runnable = canRun('label', ['Xvfb', 'xvfb-run']);

describe('usage', () => {
  // A /sys with the given files, and links by path
  const machine = (files, links, more = {}) => new Usage({
    readDir: async () => ['card0', 'card0-DP-1', 'card1', 'renderD128', 'version'],
    readFile: async file => {
      if (!(file in files)) throw new Error(`no ${file}`);
      const value = files[file];
      return Array.isArray(value) ? value.shift() : value;
    },
    readLink: async file => {
      if (!(file in links)) throw new Error(`no ${file}`);
      return links[file];
    }, ...more
  });

  it('works out the busy share of the processor between two readings', async () => {
    expect(parseCpuTimes('cpu  10 5 15 60 10 0 0 0 0 0\ncpu0 1 1 1 1')).to.deep.equal({ busy: 30, total: 100 });
    expect(busyPercent({ busy: 30, total: 100 }, { busy: 80, total: 200 })).to.equal(50);
    expect(busyPercent({ busy: 30, total: 100 }, { busy: 30, total: 100 })).to.equal(null);
    const usage = machine({ '/proc/stat': ['cpu 10 0 0 90 0 0 0 0', 'cpu 35 0 0 165 0 0 0 0'] }, {});
    expect(await usage.read()).to.deep.equal({ cpu: null, gpu: null, memory: null });
    expect(await usage.read()).to.deep.equal({ cpu: 25, gpu: null, memory: null });
  });

  it('asks the card the screen starts on, by its driver, and leaves the other asleep', async () => {
    const at = card => `/sys/class/drm/${card}/device`;
    const links = { [`${at('card0')}/driver`]: '../nvidia', [at('card0')]: '../../0000:01:00.0', [`${at('card1')}/driver`]: '../i915', [at('card1')]: '../../0000:00:02.0' };
    const asked = [];
    const smi = async (file, args) => { asked.push([file, ...args]); return '42, 1024, 4096\n'; };
    const sleep = '/sys/class/drm/card1/gt/gt0/rc6_residency_ms';
    let time = 1000;
    const laptop = machine({ [`${at('card1')}/boot_vga`]: '1', [sleep]: ['500\n', '1250\n'] }, links, { exec: smi, now: () => time });
    expect((await laptop.read()).gpu).to.equal(null);
    time = 2000;
    expect((await laptop.read()).gpu, 'awake 250 of 1000 ms').to.equal(25);
    expect(asked).to.deep.equal([]);
    expect((await machine({ [`${at('card0')}/boot_vga`]: '1' }, links, { exec: smi }).read())).to.deep.equal({ cpu: null, gpu: 42, memory: 25 });
    expect(asked[0]).to.include.members(['nvidia-smi', '0000:01:00.0']);
    expect((await machine({ [`${at('card0')}/boot_vga`]: '1' }, links, { exec: async () => '[N/A], [N/A], [N/A]' }).read())).to.deep.equal({ cpu: null, gpu: null, memory: null });
    links[`${at('card0')}/driver`] = '../amdgpu';
    expect((await machine({ [`${at('card0')}/boot_vga`]: '1', [`${at('card0')}/gpu_busy_percent`]: '7\n' }, links).read())).to.deep.equal({ cpu: null, gpu: 7, memory: null });
    expect((await machine({ [`${at('card0')}/boot_vga`]: '1', [`${at('card0')}/gpu_busy_percent`]: '7\n', [`${at('card0')}/mem_info_vram_used`]: '300\n', [`${at('card0')}/mem_info_vram_total`]: '400\n' }, links).read()).memory).to.equal(75);
  });

  it('counts the frames a window draws on a real X server, none for a still one, and leaves out one that is gone', async function () {
    if (!runnable) this.skip();
    this.timeout(30000);
    const script = `
      import { countFrames } from '${new URL('../../src/display/usage.js', import.meta.url).pathname}';
      import { connect } from '${new URL('../../src/display/x11.js', import.meta.url).pathname}';
      const { client, screen } = await connect();
      const [moving, still] = [client.AllocID(), client.AllocID()];
      for (const id of [moving, still]) {
        client.CreateWindow(id, screen[0].root, id === still ? 100 : 0, 0, 50, 50, 0, 0, 0, 0, { backgroundPixel: 1, overrideRedirect: 1 });
        client.MapWindow(id);
      }
      const timer = setInterval(() => client.ClearArea(moving, 0, 0, 0, 0, 0), 50);
      const fps = await countFrames([moving, still, 12345], { ms: 1000 });
      clearInterval(timer);
      console.log(JSON.stringify([fps.get(moving), fps.get(still), fps.has(12345)]));
      process.exit(0);`;
    const { stdout } = await exec('xvfb-run', ['-a', '-s', '-screen 0 640x480x24', process.execPath, '--input-type=module', '-e', script], { timeout: 25000 });
    const [moving, still, gone] = JSON.parse(stdout);
    expect(moving).to.be.within(8, 21);
    expect([still, gone]).to.deep.equal([0, false]);
  });
});
