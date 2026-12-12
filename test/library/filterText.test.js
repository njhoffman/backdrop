import { expect } from 'chai';
import { parseFilterText } from '../../src/library/filterText.js';
import { scheduleFilter } from '../../src/display/Playlist.js';

describe('parseFilterText', () => {
  it('reads field:value terms, quoted values and repeated fields', () => {
    expect(parseFilterText('tag:dark')).to.deep.equal({ tag: ['dark'] });
    expect(parseFilterText(' tag:dark tag:night query:"ocean waves" keywords:calm ')).to.deep.equal({
      tag: ['dark', 'night'], query: ['ocean waves'], keywords: ['calm']
    });
  });

  it('refuses other fields, bare words and empty values', () => {
    expect(() => parseFilterText('color:dark')).to.throw('not color:');
    expect(() => parseFilterText('tag:dark night')).to.throw('not "night"');
    expect(() => parseFilterText('query:""')).to.throw('a value after query:');
    expect(() => parseFilterText('')).to.throw('field:value');
  });

  it('gives a schedule rule its filter from filter: and the keys together', () => {
    expect(scheduleFilter({ time: '21:00-06:00', filter: 'tag:dark' })).to.deep.equal({ tag: ['dark'] });
    expect(scheduleFilter({ time: '21:00-06:00', filter: 'tag:dark', tag: 'night', query: 'sea' }))
      .to.deep.equal({ query: ['sea'], tag: ['night', 'dark'] });
  });
});
