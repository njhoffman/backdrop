import { expect } from 'chai';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { configFields } from '../../src/config/schema.js';

const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../share/web/config.js');

// The Config page draws only the sections it names (SECTIONS): one the schema has and the page does not is dropped
// without a word, as offload and audio_relay were
describe('Config page sections', () => {
  it('names every top-level section of the config schema', async () => {
    const text = await fs.readFile(PAGE, 'utf8');
    const block = /const SECTIONS = \{([\s\S]*?)\};/.exec(text)[1];
    const named = [...block.matchAll(/(\w+):\s*'/g)].map(match => match[1]);
    const sections = [...new Set(configFields().map(field => field.key.split('.')[0]))];
    expect(sections.filter(section => !named.includes(section))).to.deep.equal([]);
  });
});
