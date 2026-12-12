import { expect } from 'chai';
import { spanArea, spanFits, spanSetting } from '../../src/display/span.js';

describe('span', () => {
  const left = { name: 'DP-1', x: 0, y: 0, width: 2560, height: 1440 };
  const right = { name: 'HDMI-1', x: 2560, y: 180, width: 1920, height: 1080 };

  it('covers the monitors\' bounding box, naming them left to right, the widest one the least width', () => {
    expect(spanArea([right, left])).to.deep.include({ name: 'span', x: 0, y: 0, width: 4480, height: 1440, monitors: ['DP-1', 'HDMI-1'], minWidth: 2560 });
  });

  it('fits items about as wide for their height as the area, and as wide as the widest monitor', () => {
    const area = spanArea([left, right]);
    expect(spanFits({ width: 5760, height: 1620 }, area)).to.equal(true);
    // 85% of the area's 3.1:1
    expect(spanFits({ width: 3840, height: 1440 }, area)).to.equal(true);
    expect(spanFits({ width: 3840, height: 2160 }, area)).to.equal(false);
    expect(spanFits({ width: 2400, height: 600 }, area)).to.equal(false);
    expect(spanFits({ width: null, height: null }, area)).to.equal(false);
  });

  it('takes the database setting over display.span', () => {
    const settings = new Map();
    const database = { getSetting: (key, fallback) => (settings.has(key) ? settings.get(key) : fallback) };
    expect(spanSetting(database, { span: true })).to.equal(true);
    settings.set('span', false);
    expect(spanSetting(database, { span: true })).to.equal(false);
  });
});
