import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { Logger } from '../../src/utils/Logger.js';

describe('Logger', () => {
  let dir, file;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-log-'));
    file = path.join(dir, 'backdrop.log');
  });

  afterEach(async () => {
    await fs.remove(dir);
  });

  const written = () => new Promise(resolve => setTimeout(resolve, 100));

  it('writes one file, however large, with no numbered files of its own', async () => {
    await fs.writeFile(file, 'x'.repeat(6 * 1024 * 1024));
    const logger = new Logger(file);
    logger.info('past the old 5 MB limit');
    await written();
    expect((await fs.readdir(dir)).sort()).to.deep.equal(['backdrop.log']);
    expect(await fs.readFile(file, 'utf8')).to.include('past the old 5 MB limit');
  });

  it('rotates past its size, keeping three older files and dropping winston\'s numbered ones, then writes a new one', async () => {
    await fs.writeFile(file, 'current');
    for (const index of [1, 2, 3]) await fs.writeFile(`${file}.${index}`, `old ${index}`);
    await fs.writeFile(path.join(dir, 'backdrop1.log'), 'winston');
    await fs.writeFile(path.join(dir, 'other1.log'), 'not ours');
    const logger = new Logger(file);
    expect(logger.rotate({ maxBytes: 1024 })).to.equal(false);
    expect(logger.rotate({ maxBytes: 3 })).to.equal(true);
    logger.info('after rotation');
    await written();
    expect((await fs.readdir(dir)).sort()).to.deep.equal(['backdrop.log', 'backdrop.log.1', 'backdrop.log.2', 'backdrop.log.3', 'other1.log']);
    expect(await fs.readFile(`${file}.1`, 'utf8')).to.equal('current');
    expect(await fs.readFile(`${file}.3`, 'utf8')).to.equal('old 2');
    expect(await fs.readFile(file, 'utf8')).to.include('after rotation');
  });

  it('has nothing to rotate without a file', () => {
    expect(new Logger(file).rotate({ maxBytes: 1 })).to.equal(false);
  });
});
