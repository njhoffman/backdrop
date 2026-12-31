import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import { DatabaseManager, SCHEMA_VERSION } from '../../src/database/DatabaseManager.js';
import { backupDir, backupIfDue, listBackups, makeBackup } from '../../src/database/backup.js';

const DAY = 24 * 3600_000;

describe('database backups', () => {
  let dir, file, db;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-backup-'));
    file = path.join(dir, 'backdrop.db');
    db = new DatabaseManager();
    db.initialize(file);
    db.addMedia({ kind: 'image', source: 'local', source_id: 1, path: '/m/1.jpg' });
  });

  afterEach(async () => {
    db.close();
    await fs.remove(dir);
  });

  it('copies the whole database, written since the last checkpoint too, for its owner alone', () => {
    const made = makeBackup(db.db, file);
    const copy = new DatabaseManager();
    copy.initialize(made);
    expect(copy.getMedia(1).path).to.equal('/m/1.jpg');
    copy.close();
    expect(fs.statSync(made).mode & 0o777).to.equal(0o600);
    expect(fs.readdirSync(backupDir(file)).filter(name => name.endsWith('.partial'))).to.deep.equal([]);
  });

  it('makes one when the newest is days old, keeping the last few and any file not its own', () => {
    const start = Date.parse('2026-12-01T12:00:00');
    fs.outputFileSync(path.join(backupDir(file), 'mine.db'), 'x');
    let made = 0;
    for (let day = 0; day < 40; day++) if (backupIfDue(db, { days: 7, keep: 3, now: start + day * DAY })) made++;
    expect(made).to.equal(6);
    expect(listBackups(file).map(({ at }) => (at - start) / DAY)).to.deep.equal([35, 28, 21]);
    expect(fs.existsSync(path.join(backupDir(file), 'mine.db'))).to.equal(true);
    expect(backupIfDue(db, { days: 0, keep: 3, now: start + 400 * DAY })).to.equal(null);
    // A clock once ahead does not hold backups off until it is caught up with
    expect(backupIfDue(db, { days: 7, keep: 3, now: start })).to.be.a('string');
  });

  it('copies the database before a migration, and migrates without one when that fails', () => {
    const older = () => {
      db.close();
      fs.removeSync(file);
      const raw = new DatabaseSync(file);
      // The first schema alone, as a version 1 database was
      raw.exec('CREATE TABLE marker (id INTEGER)');
      raw.close();
      db = new DatabaseManager();
      db.migrate = () => {};
    };
    older();
    db.initialize(file);
    expect(db.migrationBackup).to.equal(null);
    db.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION - 1}`);
    db.initialize(file);
    expect(path.basename(db.migrationBackup.path)).to.match(new RegExp(`^backdrop-\\d{8}-\\d{6}-v${SCHEMA_VERSION - 1}\\.db$`));
    expect(listBackups(file)[0].version).to.equal(SCHEMA_VERSION - 1);

    fs.removeSync(backupDir(file));
    fs.writeFileSync(backupDir(file), 'in the way');
    db.initialize(file);
    expect(db.migrationBackup.error).to.be.a('string');
  });
});
