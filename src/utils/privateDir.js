import fs from 'fs';

// Makes dir (mode 0700) and checks it is this user's own: a real directory, not a link, owned by uid, open to no one
// else. Without XDG_RUNTIME_DIR the runtime dir is /tmp/backdrop-<uid>, which another local user could make first and
// then plant links for the state and control files, or a fake state.json whose pid the CLI would signal. A directory
// of ours left more open (made by hand) is closed again; one that is not ours is refused.
export function ensurePrivateDir(dir, { uid = process.getuid?.() } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory()) {
    throw new Error(`${dir} is not a directory of this user's (a link or a file): remove it, or set XDG_RUNTIME_DIR`);
  }
  if (uid !== undefined && stat.uid !== uid) {
    throw new Error(`${dir} belongs to another user (uid ${stat.uid}), so backdrop will not use it: remove it, or set XDG_RUNTIME_DIR`);
  }
  if (stat.mode & 0o077) fs.chmodSync(dir, 0o700);
  return dir;
}
