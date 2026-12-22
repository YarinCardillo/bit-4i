// The other people of the map: the placed ones and the invented ones on free chairs (office-workers.js), drawn as the
// three Blender humans in their own colours, at their desk or where the block stands while they are in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { officeTime } from '../support/office.js';
import { withStanding } from '../support/standing-people.js';
import { colleagueModelOf, isReceptionist, officeLookOf } from '../../src/shared/office-people.js';
import { workersOf } from '../../src/shared/office-workers.js';

globalThis.document = { hidden: false, createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
globalThis.window = { addEventListener() {} };
globalThis.matchMedia = () => ({ matches: false });
const { toonMaterial } = await import('../../src/scene/toon.js');
const { useMetricTiling } = await import('../../src/scene/parts.js');
const { setOrganicAssets } = await import('../../src/scene/organic.js');
const { installOfficeStaff } = await import('../../src/viewer/office-staff.js');
const { buildMap } = await import('../../src/scene/map.js');
useMetricTiling();

const loadModel = name => new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(new URL(`../../public/models/organico/${name}.glb`, import.meta.url))).buffer, '');
const gltfs = Object.fromEntries(await Promise.all(['ponytail', 'stocky', 'tuft'].map(async key => [`person_${key}`, await loadModel(`person_${key}`)])));
const map = withStanding(4);
const entries = map.zones.flatMap(zone => zone.blocks).filter(entry => entry.kind === 'person');
const extras = entries.filter(entry => !isReceptionist(entry) && !colleagueModelOf(entry) && officeLookOf(entry));
const workers = workersOf(map);

function office(time, view = {}) {
  const scene = new THREE.Scene(), events = new THREE.EventDispatcher();
  setOrganicAssets(null);
  const registry = buildMap(scene, map, { mapMaterial: toonMaterial });
  setOrganicAssets({ parts: {}, people: gltfs });
  installOfficeStaff({ scene, registry, events, ...view }, map, { getTime: typeof time === 'function' ? time : () => time });
  for (let seconds = 0; seconds < 1; seconds += 0.1) events.dispatchEvent({ type: 'frame', elapsed: seconds });
  scene.updateMatrixWorld(true);
  return scene.children.filter(child => child.name.startsWith('staff-') && child.name !== 'staff-crowd' && child.visible);
}

test('OfficeLook_SameBlock_SameLookEverywhere', () => {
  for (const entry of extras) assert.deepEqual(officeLookOf(entry), officeLookOf({ ...entry, pos: [1, 0, 1] }));
  assert.equal(officeLookOf(entries.find(isReceptionist)), undefined);
});

test('OfficeLook_TheOtherPeople_UseAllThreeModelsAndFewTwins', () => {
  const looks = extras.map(officeLookOf);
  assert.deepEqual([...new Set(looks.map(look => look.model))].sort(), ['ponytail', 'stocky', 'tuft']);
  assert.equal(new Set(looks.map(look => JSON.stringify(look))).size, extras.length);
});

test('OfficeStaff_WeekdayMidday_DrawsAllTheOtherPeople', () => {
  const drawn = office(officeTime('12:00:00', '2026-12-17'));
  assert.equal(drawn.length, workers.length, 'the placed and the invented ones');
  assert.equal(drawn[0].parent.children.filter(child => child.isSkinnedMesh).length, 1, 'all in one mesh: one draw per pass');
  const seatedBlocks = extras.filter(entry => entry.seated).length;
  assert.ok(seatedBlocks > 0 && seatedBlocks < extras.length, 'both seated and standing people');
});

test('OfficeStaff_NightAndWeekend_NobodyIsThere', () => {
  assert.equal(office(officeTime('23:30:00', '2026-12-17')).length, 0);
  assert.equal(office(officeTime('08:00:00', '2026-12-19')).length, 0);
});

test('OfficeStaff_Night_TheAbsentAreNotPosed', () => {
  const { update } = THREE.AnimationMixer.prototype;
  let poses = 0;
  THREE.AnimationMixer.prototype.update = function (...args) { poses++; return update.apply(this, args); };
  try { office(officeTime('23:30:00', '2026-12-17')); } finally { THREE.AnimationMixer.prototype.update = update; }
  assert.ok(poses <= workers.length, 'at most the first pose of each');
});

test('OfficeStaff_OutOfTheTvsView_AreSeatedOnceThenLeftStill', () => {
  const noon = officeTime('12:00:00', '2026-12-17');
  const asked = [], bones = people => people[0].parent.getObjectByName('staff-crowd').skeleton.bones.map(({ matrixWorld }) => [...matrixWorld.elements]);
  const still = office(noon, { isInView: position => { asked.push(position); return false; } });
  assert.equal(still.length, workers.length, 'they are still there');
  assert.ok(asked.length > 0);
  assert.notDeepEqual(bones(still), bones(office(noon)), 'nobody types out of view');
});

test('OfficeStaff_OnePersonMoved_TheCrowdsBonesAreThoseOfAFullUpdate', () => {
  const mesh = office(officeTime('12:00:00', '2026-12-17'))[0].parent.children.find(child => child.isSkinnedMesh);
  mesh.skeleton.update();
  const placed = Float32Array.from(mesh.skeleton.boneMatrices);
  THREE.Skeleton.prototype.update.call(mesh.skeleton);
  assert.deepEqual(placed, Float32Array.from(mesh.skeleton.boneMatrices));
});

test('OfficeStaff_OutOfTheTvsView_AreLookedAfterTwiceASecond', () => {
  let asked = 0;
  const { getTime } = { getTime: () => { asked++; return officeTime('12:00:00', '2026-12-17'); } };
  const countFor = view => { asked = 0; office(getTime, view); return asked; };
  assert.ok(countFor({ isInView: () => false }) < countFor({ isInView: () => true }) * 0.75);
});

test('OfficeStaff_PeopleOutOfView_AreNotInTheCrowdsDraw', () => {
  const noon = officeTime('12:00:00', '2026-12-17'), crowdOf = people => people[0].parent.children.find(child => child.isSkinnedMesh);
  const all = crowdOf(office(noon)), everyone = all.geometry.drawRange.count;
  assert.equal(everyone, all.geometry.index.count);
  const middle = workers.map(({ pos }) => pos[0]).sort((a, b) => a - b)[workers.length >> 1];
  const west = office(noon, { isInView: ({ x }) => x < middle });
  const some = crowdOf(west).geometry.drawRange.count;
  assert.ok(some > 0 && some < everyone, `${some} of ${everyone}`);
  assert.equal(crowdOf(office(noon, { isInView: () => false })).visible, false);
});
