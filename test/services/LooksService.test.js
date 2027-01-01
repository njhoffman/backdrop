import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { ConfigManager } from '../../src/config/ConfigManager.js';
import { DatabaseManager } from '../../src/database/DatabaseManager.js';
import { LooksService } from '../../src/services/LooksService.js';
import { silentLogger } from '../helpers/fakes.js';

describe('LooksService', () => {
  let dir, config, db, looks;
  const refused = (work, status) => work.then(() => expect.fail('not refused'), error => expect(error.status, error.message).to.equal(status));
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'backdrop-looks-'));
    const file = path.join(dir, 'config.yaml');
    await fs.writeFile(file, '# mine\ndisplay:\n  wallpapers:\n    sea: { tag: ["look:deep-sea"] }\n  schedule: []\n');
    config = new ConfigManager(file);
    await config.loadConfig();
    db = new DatabaseManager();
    db.initialize(':memory:');
    db.setLooks({});
    const id = db.addMedia({ kind: 'image', source: 'local', source_id: '1', path: '/a.jpg', width: 1, height: 1 });
    db.setMeasure(id, { brightness: 0.1, contrast: 0.3, dark: 0.1, color: 0.2, detail: 0.05, symmetry: 0.1, shares: { 'blue.1.2': 1 } });
    looks = new LooksService({ config, database: db, logger: silentLogger });
  });
  afterEach(async () => {
    db.close();
    await fs.remove(dir);
  });
  const named = name => looks.list().find(look => look.name === name);

  it('saves conditions under a name as a tag every item that meets them gets at once', async () => {
    expect(await looks.save('Deep Sea', ['blue>50%', 'brightness<0.2'])).to.equal('deep-sea');
    expect(looks.list()[0]).to.deep.equal({ name: 'deep-sea', tag: 'look:deep-sea', about: 'blue>50%, brightness<0.2', where: ['blue>50%', 'brightness<0.2'], own: true, count: 1 });
    expect(await fs.readFile(config.configPath, 'utf8')).to.match(/^# mine\n/).and.include('deep-sea');
    await refused(looks.save('deep-sea', ['blue']), 409);
    await looks.save('deep-sea', ['green'], { replace: true });
    expect(named('deep-sea').count).to.equal(0);
  });

  it('refuses what is no name or condition', async () => {
    await refused(looks.save('a/b', ['blue']), 400);
    await refused(looks.save('a', []), 400);
    await refused(looks.save('a', ['bleu']), 400);
    await refused(looks.save('dark', ['blue']), 409);
  });

  it('removes the user\'s own, a built-in one showing again, and none a playlist filters by', async () => {
    await looks.save('dark', ['brightness<0.05'], { replace: true });
    expect([named('dark').own, named('dark').count]).to.deep.equal([true, 0]);
    await looks.remove('dark');
    expect([named('dark').own, named('dark').count]).to.deep.equal([false, 1]);
    await refused(looks.remove('dark'), 409);
    await refused(looks.remove('nothing'), 404);
    await looks.save('deep-sea', ['blue']);
    await refused(looks.remove('deep-sea'), 409);
  });
});
