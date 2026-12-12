import { expect } from 'chai';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensurePrivateDir } from '../../src/utils/privateDir.js';

describe('ensurePrivateDir', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-private-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('makes the directory with mode 0700, and closes one of ours left open', () => {
    const made = ensurePrivateDir(path.join(dir, 'run'));
    expect(fs.statSync(made).mode & 0o777).to.equal(0o700);
    const open = path.join(dir, 'open');
    fs.mkdirSync(open, { mode: 0o755 });
    fs.chmodSync(open, 0o755);
    ensurePrivateDir(open);
    expect(fs.statSync(open).mode & 0o777).to.equal(0o700);
  });

  it('refuses a link and a directory another user owns', () => {
    const target = path.join(dir, 'target');
    fs.mkdirSync(target);
    fs.symlinkSync(target, path.join(dir, 'link'));
    expect(() => ensurePrivateDir(path.join(dir, 'link'))).to.throw('not a directory of this user\'s');
    expect(() => ensurePrivateDir(target, { uid: process.getuid() + 1 })).to.throw('belongs to another user');
  });
});
