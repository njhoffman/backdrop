import fs from 'fs-extra';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

// Copies of the database in backups/ beside it: one before each schema migration, and one every library.backup_days
// from the daemon. The newest library.backup_keep of each kind stay. backdrop doctor checks them and says how to
// restore one (docs/specs/database.md).
export const BACKUP_KEEP = 4;
const DAY_MS = 24 * 3600_000;
const NAME = /^backdrop-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)(?:-v(\d+))?\.db$/;

export const backupDir = dbPath => path.join(path.dirname(dbPath), 'backups');

// The backups there, newest first: { path, at (ms), version }, version being the schema a migration started from, null
// for one of the daemon's. The time is the name's: a copied file's mtime says nothing.
export function listBackups(dbPath) {
  let names;
  try {
    names = fs.readdirSync(backupDir(dbPath));
  } catch {
    return [];
  }
  return names.map(name => ({ name, match: NAME.exec(name) })).filter(({ match }) => match).map(({ name, match }) => {
    const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
    return { path: path.join(backupDir(dbPath), name), at: new Date(year, month - 1, day, hour, minute, second).getTime(), version: match[7] ? Number(match[7]) : null };
  }).sort((a, b) => b.at - a.at);
}

function stamp(date) {
  const two = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

// Writes a checked copy of the open database and drops the kind's oldest past keep; returns its path. version: the
// schema about to be migrated. Another process that migrated it meanwhile leaves nothing to keep: null.
export function makeBackup(db, dbPath, { version = null, keep = BACKUP_KEEP, now = Date.now() } = {}) {
  const dir = backupDir(dbPath);
  fs.ensureDirSync(dir, { mode: 0o700 });
  const target = path.join(dir, `backdrop-${stamp(new Date(now))}${version === null ? '' : `-v${version}`}.db`);
  const partial = `${target}.${process.pid}.partial`;
  try {
    // Made first, empty (which VACUUM INTO takes), so the copy is never readable by others
    fs.writeFileSync(partial, '', { mode: 0o600 });
    db.prepare('VACUUM INTO ?').run(partial);
    const copy = new DatabaseSync(partial, { readOnly: true });
    let result;
    let copied;
    try {
      result = Object.values(copy.prepare('PRAGMA quick_check').get() ?? {})[0];
      copied = copy.prepare('PRAGMA user_version').get().user_version;
    } finally {
      copy.close();
    }
    if (result !== 'ok') throw new Error(`the copy fails its integrity check: ${result}`);
    if (version !== null && copied !== version) return null;
    const file = fs.openSync(partial, 'r+');
    try {
      fs.fsyncSync(file);
    } finally {
      fs.closeSync(file);
    }
    fs.renameSync(partial, target);
  } finally {
    fs.removeSync(partial);
  }
  for (const old of listBackups(dbPath).filter(backup => (backup.version === null) === (version === null)).slice(keep)) fs.removeSync(old.path);
  return target;
}

// The daemon's: a backup when the newest of its own is days old. Returns its path, or null when none was due.
export function backupIfDue(database, { days, keep, now = Date.now() }) {
  if (!days || !database.dbPath || database.dbPath === ':memory:') return null;
  const newest = listBackups(database.dbPath).find(backup => backup.version === null);
  // An hour early counts as due, so a daily check does not put a weekly backup off by a day
  if (newest && newest.at <= now && now - newest.at < days * DAY_MS - 3600_000) return null;
  return makeBackup(database.db, database.dbPath, { keep, now });
}
