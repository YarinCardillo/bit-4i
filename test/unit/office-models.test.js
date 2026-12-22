// The models of an office's models/ folder: checked at the start, sent to who may see the map, and loaded by the page with the engine's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { loadOffice, OfficeError } from '../../server/office.js';
import { modelVersion } from '../../server/model-version.js';
import { applyOps } from '../../src/shared/map-ops.js';
import { EMPTY_OFFICE, officeFurniture, setOffice } from '../../src/shared/office.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildStatic, loadOrganicAssets, modelFor, organicAssets, setOrganicAssets } = await import('../../src/scene/organic.js');
const { buildEntry } = await import('../../src/scene/blocks.js');
const { roofScenery } = await import('../../src/scene/roof-props.js');
const { roofLayout } = await import('../../src/scene/roof-zones.js');

const ROOT = new URL('../../', import.meta.url), ENGINE = new URL('public/models/organico/', ROOT);
const engineModel = name => readFileSync(new URL(`${name}.glb`, ENGINE));
const CHAIR = engineModel('chair');

/** A copy of the invented office with these files in models/. */
function office(t, files) {
  const directory = mkdtempSync(join(tmpdir(), 'bit4i-office-models-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  cpSync(fileURLToPath(new URL('offices/demo', ROOT)), directory, { recursive: true });
  mkdirSync(join(directory, 'models'));
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(directory, 'models', name), bytes);
  return directory;
}

test('LoadOffice_ModelsFolder_NamesEachModelWithItsContentHash', t => {
  assert.deepEqual(loadOffice(office(t, { 'our_chair.glb': CHAIR })).office.models, { our_chair: modelVersion(CHAIR) });
  assert.deepEqual(loadOffice(fileURLToPath(new URL('offices/demo', ROOT))).office.models, {});
});

test('LoadOffice_ModelsFolder_NamesAnyFileThatIsWrong', t => {
  const elsewhere = Buffer.from(CHAIR.toString('latin1').replace(/"buffers":\[\{"byteLength":\d+/, match => '"buffers":[{"uri":"x"'.padEnd(match.length)), 'latin1');
  const directory = office(t, { 'notes.txt': 'x', 'Our Chair.glb': CHAIR, 'chair.glb': CHAIR, 'person_tuft.glb': CHAIR, 'fake.glb': 'not a model', 'cut.glb': CHAIR.subarray(0, 900),
    'huge.glb': Buffer.alloc(2 * 1024 * 1024 + 1), 'elsewhere.glb': elsewhere, 'fine.glb': CHAIR });
  assert.throws(() => loadOffice(directory), ({ message }) => {
    for (const line of [/models\/notes\.txt: must be named/, /models\/Our Chair\.glb: must be named/, /models\/chair\.glb: is the name of a model of the engine/, /models\/person_tuft\.glb: is the name/,
      /models\/fake\.glb: is not a GLB/, /models\/cut\.glb: is not a GLB/, /models\/huge\.glb: is over/, /models\/elsewhere\.glb: must hold its buffers/]) assert.match(message, line);
    assert.doesNotMatch(message, /fine\.glb/);
    return true;
  });
});

test('LoadOffice_ModelsFolder_MayTakeTheNameOfEngineFurniture_ButNotOfAnEngineFile', t => {
  const { models } = loadOffice(office(t, { 'christmas-tree.glb': CHAIR })).office;
  assert.deepEqual(Object.keys(models), ['christmas-tree']);
  assert.throws(() => loadOffice(office(t, { 'christmas_tree.glb': CHAIR })), /models\/christmas_tree\.glb: is the name of a model of the engine/);
});

test('LoadOffice_ModelsFolder_SkipsDotFilesAndRefusesASymbolicLink', t => {
  const directory = office(t, { '.DS_Store': 'x', '._chair.glb': 'x', 'our_chair.glb': CHAIR });
  assert.deepEqual(Object.keys(loadOffice(directory).office.models), ['our_chair']);
  symlinkSync(join(directory, 'models', 'our_chair.glb'), join(directory, 'models', 'linked.glb'));
  assert.throws(() => loadOffice(directory), /models\/linked\.glb: is a symbolic link, put the file itself there/);
});

/** A GLB of one triangle, its description changed by `edit`. */
function triangle(edit = () => {}) {
  const bin = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0.5, 0, 0, 1, 0, 0, 1, 0, 0, 1]).buffer);
  const vectors = bufferView => ({ bufferView, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] }), view = byteOffset => ({ buffer: 0, byteOffset, byteLength: 36 });
  const gltf = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], materials: [{ name: 'wood' }], meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, material: 0 }] }],
    buffers: [{ byteLength: 72 }], bufferViews: [view(0), view(36)], accessors: [vectors(0), vectors(1)] };
  edit(gltf, gltf.meshes[0].primitives[0]);
  const text = JSON.stringify(gltf), json = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4)), head = Buffer.alloc(20), chunk = Buffer.alloc(8);
  head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + bin.length, 8); head.writeUInt32LE(json.length, 12); head.write('JSON', 16);
  chunk.writeUInt32LE(bin.length); chunk.write('BIN\0', 4);
  return Buffer.concat([head, json, chunk, bin]);
}

test('LoadOffice_AModelThePageCannotDraw_IsRefusedWithWhatToDo', t => {
  assert.ok(loadOffice(office(t, { 'crate.glb': triangle() })).office.models.crate);
  for (const [edit, complaint] of [
    [gltf => { gltf.extensionsRequired = ['KHR_draco_mesh_compression']; }, /needs KHR_draco_mesh_compression.*export it again without/],
    [(_, part) => { delete part.material; }, /a part has no material.*give it one/],
    [(_, part) => { delete part.attributes.NORMAL; }, /a part has no normals.*export it again with them/],
    [(_, part) => { delete part.attributes.POSITION; }, /a part has no positions.*export it again/],
    [gltf => { gltf.meshes = []; }, /has no mesh.*export it again/],
    [gltf => { gltf.accessors[0].count = 300; }, /accessor 0 goes past.*export it again/],
    [gltf => { gltf.accessors[1].byteOffset = 4; }, /accessor 1 goes past/],
    [gltf => { gltf.bufferViews[1].byteLength = 40; }, /buffer view 1 goes past/],
    [gltf => { gltf.buffers[0].byteLength = 720; }, /buffer 0 goes past/],
    [gltf => { gltf.buffers = [null]; }, /"buffers" is not a list of objects.*export it again/],
    [gltf => { gltf.buffers = {}; }, /"buffers" is not a list of objects/],
    [gltf => { gltf.materials = [null]; }, /"materials" is not a list of objects/],
    [gltf => { gltf.meshes[0].primitives = 3; }, /"primitives" is not a list of objects/]
  ]) {
    assert.throws(() => loadOffice(office(t, { 'crate.glb': triangle(edit) })), error => error instanceof OfficeError && /models\/crate\.glb: /.test(error.message) && complaint.test(error.message), String(complaint));
  }
});

/** The real server on this folder, with an empty built folder. */
async function serve(t, directory, env = {}) {
  const dist = join(directory, 'dist');
  mkdirSync(dist);
  const proc = spawn(process.execPath, [fileURLToPath(new URL('server/server.js', ROOT))], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, BIT4I_PORT: '0', BIT4I_DATA: join(directory, 'data'), BIT4I_DIST: dist, BIT4I_OFFICE: directory, ...env } });
  t.after(() => proc.kill());
  return new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', chunk => { out += chunk; const base = /on (http:\/\/[\d.]+:\d+)/.exec(out)?.[1]; if (base) resolve(base); });
    proc.on('exit', code => reject(new Error('server exited with ' + code)));
  });
}

test('Server_OfficeModels_AreCachedByContent_AndNothingElseOfTheFolderIsServed', async t => {
  const base = await serve(t, office(t, { 'our_chair.glb': CHAIR }));
  const { office: { models } } = await (await fetch(base + '/api/map')).json();
  const named = await fetch(`${base}/models/office/our_chair.glb?v=${models.our_chair}`);
  assert.equal(named.headers.get('content-type'), 'model/gltf-binary');
  assert.equal(named.headers.get('cache-control'), 'private, max-age=31536000, immutable');
  assert.deepEqual(Buffer.from(await named.arrayBuffer()), CHAIR);
  assert.equal((await fetch(base + '/models/office/our_chair.glb')).headers.get('cache-control'), 'no-cache');
  for (const path of ['/models/office/other.glb', '/models/our_chair.glb', '/models/office/..%2foffice.json', '/models/office/office.json']) assert.notEqual((await fetch(base + path)).status, 200, path);
});

test('Bit4iModels_ListsTheOfficesOwn_WhenAServerAnswers', async t => {
  const directory = office(t, { 'our_chair.glb': CHAIR }), base = await serve(t, directory);
  const models = async url => (await promisify(execFile)(process.execPath, [fileURLToPath(new URL('scripts/bit4i.mjs', ROOT)), 'models'], { env: { ...process.env, BIT4I_URL: url } })).stdout;
  assert.match(await models(base), /^sofa {2}custom .*[^]*^our_chair {2}custom {2}the office's own: give the block its "parts"$/m);
  assert.doesNotMatch(await models('http://127.0.0.1:1'), /our_chair/);
});

test('MapOps_TheOfficesOwnModel_NeedsParts_AsTheGuidesExampleHasThem', t => {
  t.after(() => setOffice(EMPTY_OFFICE));
  setOffice({ ...EMPTY_OFFICE, models: { our_chair: 'a' } });
  const guide = readFileSync(new URL('docs/map-ops.md', ROOT), 'utf8'), [example] = JSON.parse(/```json\n([^]*?our_chair[^]*?)```/.exec(guide)[1]);
  const map = { zones: [{ name: example.zone, blocks: [] }] }, { parts, ...bare } = example.entry;
  assert.throws(() => applyOps(map, [{ ...example, entry: bare }]), /parts is required/);
  applyOps(map, [example]);
  assert.deepEqual(map.zones[0].blocks[0].parts, parts);
});

test('AnOfficeFromAnOlderServer_WithoutModels_HasNone', async t => {
  t.after(() => { setOrganicAssets(null); setOffice(EMPTY_OFFICE); });
  const older = { ...EMPTY_OFFICE };
  delete older.models;
  answer(t, {});
  assert.ok((await loadOrganicAssets(undefined, { office: Promise.resolve(older) })).parts.desk);
  setOffice(older);
  assert.deepEqual(officeFurniture(), []);
});

test('LoadOrganicAssets_TheOfficesModels_ComeWithTheEngines', async t => {
  t.after(() => setOrganicAssets(null));
  const asked = [];
  t.mock.method(globalThis, 'fetch', async url => {
    asked.push(url);
    return new Response(url.startsWith('models/office/') ? CHAIR : engineModel(/([a-z0-9_]+)\.glb/.exec(url)[1]));
  });
  const { parts } = await loadOrganicAssets(undefined, { office: Promise.resolve({ people: {}, models: { our_chair: 'abc' } }) });
  assert.ok(asked.includes('models/office/our_chair.glb?v=abc'));
  assert.equal(parts.our_chair.length, parts.chair.length);
});

/** Answers the engine's models at once and the office's as `own` says, by name. */
const answer = (t, own) => t.mock.method(globalThis, 'fetch', async url => {
  const name = /([a-z0-9_]+)\.glb/.exec(url)[1];
  return url.startsWith('models/office/') ? own[name]() : new Response(engineModel(name));
});

test('LoadOrganicAssets_AModelOfTheOfficeThatIsMissing_IsLeftOutAlone', async t => {
  t.after(() => { setOrganicAssets(null); setOffice(EMPTY_OFFICE); });
  const warn = t.mock.method(console, 'warn', () => {});
  answer(t, { our_chair: () => new Response(CHAIR), our_table: () => new Response('', { status: 404 }), our_lamp: () => new Response('not a model') });
  const loaded = { ...EMPTY_OFFICE, models: { our_chair: 'a', our_table: 'b', our_lamp: 'c' } };
  const { parts } = await loadOrganicAssets(undefined, { office: Promise.resolve(loaded) });
  assert.ok(parts.desk && parts.our_chair && !parts.our_table && !parts.our_lamp);
  assert.deepEqual(warn.mock.calls.map(({ arguments: [line] }) => /our_\w+/.exec(line)[0]).sort(), ['our_lamp', 'our_table']);
  setOffice(loaded);
  const group = new THREE.Group();
  buildEntry(group, { id: 'table', kind: 'custom', model: 'our_table', pos: [0, 0, 0], rot: 0, parts: [{ mat: 'whiteFurn', size: [2, 1, 1], at: [0, 0.5, 0] }] });
  assert.equal(new THREE.Box3().setFromObject(group).max.x, 1, 'the block is its own box');
  assert.deepEqual(buildStatic([{ model: 'our_table', at: [0, 0, 0] }]), [], 'a figure of the roof is not there');
});

test('LoadOrganicAssets_ASlowModelOfTheOffice_DoesNotHoldTheEngines_AndIsShownWhenItComes', async t => {
  t.after(() => setOrganicAssets(null));
  let release, told;
  const held = new Promise(resolve => { release = resolve; }), late = new Promise(resolve => { told = resolve; });
  answer(t, { our_chair: async () => { await held; return new Response(CHAIR); } });
  const { parts } = await loadOrganicAssets(undefined, { onLate: told, office: Promise.resolve({ people: {}, models: { our_chair: 'a' } }) });
  assert.ok(parts.desk && !parts.our_chair);
  release();
  await late;
  assert.ok(organicAssets().parts.our_chair);
});

test('LoadOffice_TheReceptionistsModel_IsAPersonOfTheFolderWithHerMeasures', t => {
  const person = engineModel('person_tuft'), measures = { height: 1.7, seatForward: 0.3, seatHeight: 0.4, walkSpeed: 0.8 };
  const directory = office(t, { 'host.glb': person, 'our_chair.glb': CHAIR }), file = join(directory, 'people.json'), people = JSON.parse(readFileSync(file, 'utf8'));
  const load = model => { writeFileSync(file, JSON.stringify({ ...people, receptionist: { ...people.receptionist, model } })); return loadOffice(directory).office; };
  assert.deepEqual(load({ name: 'host', ...measures }).people.receptionist.model, { name: 'host', ...measures });
  const smoke = { seconds: 12, draw: [2, 3], exhale: [3.8, 5.3] };
  for (const [model, complaint] of [[{ name: 'nobody', ...measures }, /receptionist\.model\.name must be a model of models\//], [{ name: 'our_chair', ...measures }, /our_chair must be a person: .*sit, idle, walk/],
    [{ name: 'host', ...measures, walkSpeed: 0 }, /model\.walkSpeed must be/], [{ name: 'host', ...measures, colour: 'red' }, /model\.colour is not a known field/],
    [{ name: 'host', ...measures, smoke }, /host .*smoke, cigarette, mouth/], [{ name: 'host', ...measures, smoke: { seconds: 12 } }, /model\.smoke must be/]]) assert.throws(() => load(model), complaint);
});

test('LoadOffice_ABlockOfTheMap_NamesAModelOfTheFolder', t => {
  const directory = office(t, { 'our_chair.glb': CHAIR, 'host.glb': engineModel('person_tuft') }), file = join(directory, 'map.json'), map = JSON.parse(readFileSync(file, 'utf8'));
  const block = { id: 'throne', kind: 'custom', label: 'Throne', pos: [1, 0, 1], rot: 0, parts: [{ mat: 'whiteFurn', size: [1, 1, 1], at: [0, 0.5, 0] }] };
  const people = JSON.parse(readFileSync(join(directory, 'people.json'), 'utf8'));
  people.receptionist.model = { name: 'host', height: 1.7, seatForward: 0.3, seatHeight: 0.4, walkSpeed: 0.8 };
  writeFileSync(join(directory, 'people.json'), JSON.stringify(people));
  const load = entry => { writeFileSync(file, JSON.stringify({ ...map, zones: [...map.zones, { name: 'Hall', blocks: [entry] }] })); return loadOffice(directory); };
  const { office: loaded, map: read } = load({ ...block, model: 'our_chair' });
  t.after(() => setOffice(EMPTY_OFFICE));
  setOffice(loaded);
  assert.equal(modelFor(read.zones.at(-1).blocks[0]), 'our_chair');
  applyOps(read, [{ op: 'add', zone: 'Hall', entry: { ...block, id: 'throne-2', model: 'our_chair' } }]);
  for (const entry of [{ ...block, model: 'their_chair' }, { ...block, model: 'host' }, { ...block, kind: 'desk', parts: undefined, model: 'our_chair' }]) assert.throws(() => load(entry), /block "throne": unknown model/);
  writeFileSync(join(directory, 'models', 'our_chair.glb'), Buffer.from(CHAIR.toString('latin1').replace('chair_black', 'chair_blue!'), 'latin1'));
  assert.throws(() => load({ ...block, model: 'our_chair' }), /models\/our_chair\.glb: material "chair_blue!" is not one the engine draws/);
});

test('LoadOffice_TheRoofsFigures_AreModelsOfTheFolderOnTheTwoBenches', t => {
  const directory = office(t, { 'our_chair.glb': CHAIR }), file = join(directory, 'roof.json'), roof = JSON.parse(readFileSync(file, 'utf8'));
  const load = figures => { writeFileSync(file, JSON.stringify({ ...roof, figures })); return loadOffice(directory).office; };
  t.after(() => setOffice(EMPTY_OFFICE));
  setOffice(load({ pond: 'our_chair' }));
  const layout = roofLayout({ x0: roof.outline[0], z0: roof.outline[1], x1: roof.outline[2], z1: roof.outline[3] });
  assert.equal(roofScenery(layout).placements.filter(({ model }) => model === 'our_chair').length, 1);
  assert.throws(() => load({ pond: 'their_chair' }), /roof\.json: figures\.pond must be a model of models\//);
  assert.throws(() => load({ chimney: 'our_chair' }), /roof\.json: figures\.chimney is not a known field/);
});
