import { expect } from 'chai';
import { pickRated, ratePreset, ratingValue, ratingWords, readRatings, stepRated } from '../../src/visualizer/presetRatings.js';

describe('preset ratings', () => {
  it('keeps them by name, takes one away with null, and leaves out what it does not know', () => {
    let kept = { ring: 7, wave: 1 };
    const database = { getSetting: () => kept, setSetting: (key, value) => { kept = value; } };
    expect(readRatings(database)).to.deep.equal({ wave: 1 });
    ratePreset(database, 'ring', 0);
    expect(kept).to.deep.equal({ wave: 1, ring: 0 });
    ratePreset(database, 'wave', null);
    expect(kept).to.deep.equal({ ring: 0 });
    expect(readRatings(undefined)).to.deep.equal({});
    expect(['0', '3', 2, 'none', '4', '', undefined].map(ratingValue)).to.deep.equal([0, 3, 2, null, undefined, undefined, undefined]);
    expect([0, 2, null].map(ratingWords)).to.deep.equal(['0, never picked', '2 of 3', 'not rated']);
  });

  it('picks by weight, never one rated 0 or the current', () => {
    const names = ['a', 'b', 'c', 'd'];
    const counts = { a: 0, b: 0, c: 0, d: 0 };
    for (let at = 0; at < 80; at++) counts[pickRated(names, 'd', { a: 1, b: 3, c: 0 }, () => at / 80)]++;
    expect(counts.b).to.be.within(counts.a * 4, counts.a * 6);
    expect([counts.c, counts.d]).to.deep.equal([0, 0]);
    expect(pickRated(names, 'a', { b: 0, c: 0, d: 0 })).to.equal(null);
    expect(pickRated(['a'], 'a')).to.equal(null);
  });

  it('steps on and back around the ends, past those rated 0', () => {
    const names = ['a', 'b', 'c', 'd'];
    expect(stepRated(names, 'a', 1, { b: 0 })).to.equal('c');
    expect(stepRated(names, 'a', -1, { d: 0 })).to.equal('c');
    expect(stepRated(names, 'd', 1)).to.equal('a');
    expect([stepRated(names, null, 1), stepRated(names, null, -1)]).to.deep.equal(['a', 'd']);
    expect(stepRated(names, 'a', 1, { b: 0, c: 0, d: 0 })).to.equal(null);
  });
});
