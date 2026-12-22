// Wall panels: the office's pictures and words, named by the blocks that show them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadOffice, OFFICE_DIR } from '../../server/office.js';
import { validateEntry, MapOpError } from '../../src/shared/map-ops.js';
import { setOffice } from '../../src/shared/office.js';
import { MAT, panelMaterial } from '../../src/scene/materials.js';

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(17)]);
const WALL = { id: 'w', kind: 'wall', label: 'Wall', pos: [0, 0, 0], rot: 0 };

function office(t, panels, wallPanel) {
  const directory = mkdtempSync(join(tmpdir(), 'bit4i-panels-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  cpSync(OFFICE_DIR, directory, { recursive: true });
  mkdirSync(join(directory, 'panels'));
  for (const [name, bytes] of Object.entries(panels)) writeFileSync(join(directory, 'panels', name), bytes);
  if (wallPanel) {
    const map = JSON.parse(readFileSync(join(directory, 'map.json'), 'utf8'));
    map.zones[0].blocks.push({ ...WALL, id: 'wall-with-panel', panel: wallPanel });
    writeFileSync(join(directory, 'map.json'), JSON.stringify(map));
  }
  return directory;
}

test('LoadOffice_Panels_ArePicturesAndWordsByName', t => {
  const { office: loaded } = loadOffice(office(t, { 'logo.png': PNG, 'welcome.json': JSON.stringify({ words: ['UNION', 'DOT'] }) }, 'logo'));
  assert.match(loaded.panels.logo.picture, /^data:image\/png;base64,/);
  assert.deepEqual(loaded.panels.welcome, { words: ['UNION', 'DOT'] });
  assert.deepEqual(loadOffice().office.panels, {});
});

test('LoadOffice_PanelMistakes_AreNamed', t => {
  const directory = office(t, { 'Bad Name.png': PNG, 'notpng.png': 'x', 'words.json': JSON.stringify({ words: ['ZZZ'] }), 'photo.jpg': 'x' }, 'missing');
  assert.throws(() => loadOffice(directory), ({ message }) => {
    for (const line of [/panels\/Bad Name\.png: name must be/, /panels\/notpng\.png: picture must be a PNG/, /panels\/words\.json: words must be a list of words in the letters/,
      /panels\/photo\.jpg: name must be/, /map\.json: block "wall-with-panel": panel "missing" is not in panels\//]) assert.match(message, line);
    return true;
  });
});

test('MapOps_AWallsPanel_IsAName', () => {
  validateEntry({ ...WALL, panel: 'logo-2' });
  assert.throws(() => validateEntry({ ...WALL, panel: 'Logo 2' }), MapOpError);
  assert.throws(() => validateEntry({ ...WALL, kind: 'plant', panel: 'logo' }), MapOpError);
});

test('PanelMaterial_ANameTheOfficeHasNot_IsThePlainPanel', () => {
  setOffice({ ...loadOffice().office, panels: { welcome: { words: ['UNION'] } } });
  assert.notEqual(panelMaterial('welcome'), MAT.banner);
  assert.equal(panelMaterial('welcome'), panelMaterial('welcome'));
  assert.equal(panelMaterial('nobody'), MAT.banner);
  setOffice(loadOffice().office);
});
