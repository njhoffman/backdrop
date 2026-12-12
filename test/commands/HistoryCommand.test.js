import { expect } from 'chai';
import sinon from 'sinon';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { HistoryCommand, playTime } from '../../src/commands/HistoryCommand.js';
import { makeConfig, silentLogger } from '../helpers/fakes.js';
import { configureOutput } from '../../src/utils/output.js';

describe('HistoryCommand', () => {
  let db, command, lines;
  beforeEach(() => {
    db = new DatabaseManager(); db.initialize(':memory:');
    command = new HistoryCommand(makeConfig(), db, silentLogger);
    lines = [];
    sinon.stub(console, 'log').callsFake(line => lines.push(String(line)));
    sinon.stub(console, 'error');
  });
  afterEach(() => { sinon.restore(); db.close(); });

  const add = id => db.addMedia({ kind: 'video', source: 'local', source_id: id, path: `/m/${id}.mp4`, width: 1920, height: 1080, duration: 20 });

  it('lists plays newest first, with how long each stayed and the rating, for a monitor or all', async () => {
    const a = add(1);
    const b = add(2);
    db.addRating(b, 3);
    db.endPlay(db.startPlay(a, 'DP-1'), 75);
    db.startPlay(b, 'HDMI-1');
    const plays = await command.run({});
    expect(plays.map(play => play.media_id)).to.deep.equal([b, a]);
    expect(lines[0]).to.match(/HDMI-1\s+playing/);
    expect(lines[1]).to.match(/DP-1\s+1m15s/);
    expect((await command.run({ monitor: 'DP-1' })).map(play => play.media_id)).to.deep.equal([a]);
    expect((await command.run({ limit: '1' }))).to.have.length(1);
    expect(() => command.plays({ limit: '0' })).to.throw('--limit');
  });

  it('lines up the playing row with the others on a terminal, its color codes taking no room', async () => {
    configureOutput({ interactive: true, env: { FORCE_COLOR: '1' } });
    try {
      db.endPlay(db.startPlay(add(1), 'DP-1'), 75);
      db.startPlay(add(2), 'DP-1');
      await command.run({});
      // eslint-disable-next-line no-control-regex
      const plain = lines.map(line => line.replace(/\x1b\[[0-9;]*m/g, ''));
      expect(plain[0].indexOf('#')).to.equal(plain[1].indexOf('#'));
    } finally {
      configureOutput({ interactive: false });
    }
  });

  it('prints JSON with the item as --json gives it elsewhere', async () => {
    const a = add(1);
    db.endPlay(db.startPlay(a, 'DP-1'), 5);
    await command.run({ json: true });
    const [play] = JSON.parse(lines.at(-1));
    expect(play).to.include({ monitor: 'DP-1', seconds: 5 });
    expect(play.media).to.include({ id: a, kind: 'video' });
  });

  it('says when nothing played', async () => {
    await command.run({ monitor: 'DP-1' });
    expect(lines.join('\n')).to.include('Nothing played on DP-1 yet');
  });

  it('gives a play\'s time as HH:MM today and with its date before', () => {
    const now = new Date(2026, 11, 12, 15, 0);
    expect(playTime(new Date(2026, 11, 12, 9, 5).toISOString(), now)).to.equal('09:05');
    expect(playTime(new Date(2026, 11, 10, 9, 5).toISOString(), now)).to.equal('2026-12-10 09:05');
  });
});
