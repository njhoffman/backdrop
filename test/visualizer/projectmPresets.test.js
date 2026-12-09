import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { projectmFolders } from '../../src/visualizer/projectmPresets.js';

describe('projectM preset folders', () => {
  it('lists the folders that hold presets, each with its files', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-milk-'));
    try {
      for (const file of ['top.milk', 'Dancer/Blobs/b.milk', 'Dancer/Blobs/a.prjm', 'Dancer/README.md', 'Empty/x.txt']) await fs.outputFile(path.join(root, file), '');
      expect(await projectmFolders(root)).to.deep.equal([
        { name: path.basename(root), path: path.basename(root), files: [path.join(root, 'top.milk')] },
        { name: 'Blobs', path: 'Dancer/Blobs', files: [path.join(root, 'Dancer/Blobs/a.prjm'), path.join(root, 'Dancer/Blobs/b.milk')] }
      ]);
      expect(await projectmFolders(path.join(root, 'missing'))).to.deep.equal([]);
    } finally {
      await fs.remove(root);
    }
  });
});
