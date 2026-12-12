import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { onBattery } from '../../src/display/daemon/Power.js';

describe('onBattery', () => {
  let dir;
  const supply = (name, files) => fs.outputFile(path.join(dir, name, 'type'), files.type)
    .then(() => Promise.all(Object.entries(files).map(([file, text]) => fs.outputFile(path.join(dir, name, file), `${text}\n`))));
  beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-power-')); });
  afterEach(() => fs.remove(dir));

  it('is on battery when a system battery discharges with no supply online', async () => {
    await supply('BAT0', { type: 'Battery', status: 'Discharging' });
    await supply('AC', { type: 'Mains', online: '0' });
    expect(onBattery(dir)).to.equal(true);
    await fs.outputFile(path.join(dir, 'AC', 'online'), '1\n');
    expect(onBattery(dir)).to.equal(false);
  });

  it('ignores a device\'s battery, such as a wireless mouse\'s, and a missing folder', async () => {
    await supply('hidpp_battery_1', { type: 'Battery', scope: 'Device', status: 'Discharging' });
    expect(onBattery(dir)).to.equal(false);
    expect(onBattery(path.join(dir, 'missing'))).to.equal(false);
  });

  it('is on AC while the battery charges or is full', async () => {
    await supply('BAT0', { type: 'Battery', status: 'Charging' });
    expect(onBattery(dir)).to.equal(false);
  });
});
