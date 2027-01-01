import { expect } from 'chai';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { milkglassData, presetHash, presetNames, presetPictures, projectmFolders } from '../../src/visualizer/projectmPresets.js';

describe('projectM preset pictures', () => {
  it('finds the display names milkglass gave, for copies too; the last line about a preset counts', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-names-'));
    const at = name => path.join(dir, name);
    try {
      expect(await presetNames([at('a.milk')], dir)).to.deep.equal(new Map());
      await fs.outputFile(at('a.milk'), 'one');
      await fs.outputFile(at('copy.milk'), 'one');
      await fs.outputFile(at('new.milk'), 'two');
      await fs.outputFile(at('names'), `${presetHash(Buffer.from('one'))}\tOld\t${at('a.milk')}\n${presetHash(Buffer.from('one'))}\tGeiss: One\t${at('a.milk')}\nnonsense\n`);
      expect(await presetNames(['a.milk', 'copy.milk', 'new.milk', 'gone.milk'].map(at), dir))
        .to.deep.equal(new Map([[at('a.milk'), 'Geiss: One'], [at('copy.milk'), 'Geiss: One']]));
    } finally {
      await fs.remove(dir);
    }
  });

  it('finds the picture milkglass took of each, a copy\'s by what is in it', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bd-milk-'));
    try {
      const at = name => path.join(dir, name);
      expect(await presetPictures([at('a.milk')], at('none'))).to.deep.equal(new Map());
      // As milkglass works it out
      expect([presetHash(Buffer.from('')), presetHash(Buffer.from('a'))]).to.deep.equal(['cbf29ce484222325', 'af63dc4c8601ec8c']);
      for (const name of ['copy.milk', 'new.milk']) await fs.writeFile(at(name), name === 'copy.milk' ? 'a' : 'b');
      for (const hash of ['0011223344556677', 'af63dc4c8601ec8c']) await fs.outputFile(at(`pictures/${hash}.jpg`), 'x');
      await fs.writeFile(at('analysis'), `0011223344556677\tmotion=1\tfile=${at('a.milk')}\n8899aabbccddeeff\tfile=${at('b.milk')}\ncut`);
      expect(await presetPictures(['a.milk', 'b.milk', 'copy.milk', 'new.milk', 'gone.milk'].map(at), dir)).to.deep.equal(new Map([
        [at('a.milk'), at('pictures/0011223344556677.jpg')], [at('copy.milk'), at('pictures/af63dc4c8601ec8c.jpg')]
      ]));
      expect(milkglassData({ HOME: '/h' })).to.equal('/h/.local/share/milkglass');
      expect(milkglassData({ HOME: '/h', XDG_DATA_HOME: '/d' })).to.equal('/d/milkglass');
    } finally {
      await fs.remove(dir);
    }
  });
});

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
