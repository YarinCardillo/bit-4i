import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { officeTime } from '../support/office.js';
import { createRoofAc, fanSpeed, isGrillBreak, FULL_OFFICE, EYE, VAPOUR_RISE, FAN_TOP } from '../../src/viewer/roof-ac.js';

const units = [6, 8.5, 11].map(x => ({ model: 'ac_unit', at: [x, 0.1, 6], rotY: 0, scale: 1 }));
const grill = { model: 'grill', at: [54, -0.08, 43], rotY: 0, scale: 1 };

function camera(target) {
  const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
  cam.position.set(target[0] - 10, 12, target[2] + 10);
  cam.lookAt(...target);
  cam.updateMatrixWorld(true);
  return cam;
}
const make = (cam) => createRoofAc({ placements: [...units, grill], camera: cam, material: new THREE.MeshBasicMaterial(), common: {
  time: { value: 0 }, density: { value: 12 }, camRight: { value: new THREE.Vector3(1, 0, 0) }, camUp: { value: new THREE.Vector3(0, 1, 0) }, tint: { value: new THREE.Color('#ffffff') } } });
const frame = (over = {}) => ({ elapsed: 1, crowd: 0, isBreak: false, isStill: false, ...over });
const angleOf = (ac) => ac.fans.userData.angle;

test('FanSpeed_FullerOffice_TurnsFaster', () => {
  assert.ok(fanSpeed(0) > 0, 'an empty office still turns');
  assert.ok(fanSpeed(FULL_OFFICE / 2) > fanSpeed(0));
  assert.ok(fanSpeed(FULL_OFFICE) > fanSpeed(FULL_OFFICE / 2));
  assert.equal(fanSpeed(FULL_OFFICE * 3), fanSpeed(FULL_OFFICE), 'a crowd beyond full does not speed up further');
});

test('IsGrillBreak_LunchOnAWeekday_IsTrue', () => {
  assert.equal(isGrillBreak(officeTime('13:30', '2026-12-14')), true);
  assert.equal(isGrillBreak(officeTime('13:50', '2026-12-14')), false);
  assert.equal(isGrillBreak(officeTime('11:00', '2026-12-14')), false);
  assert.equal(isGrillBreak(officeTime('13:30', '2026-12-19')), false, 'a Saturday has no break');
});

test('Update_InView_TurnsFansFasterWhenOfficeIsFull', () => {
  const quiet = make(camera([8.5, 0, 6])), busy = make(camera([8.5, 0, 6]));
  quiet.update(frame({ elapsed: 0 })); busy.update(frame({ elapsed: 0 }));
  quiet.update(frame({ elapsed: 0.5, crowd: 0 })); busy.update(frame({ elapsed: 0.5, crowd: FULL_OFFICE }));
  assert.ok(angleOf(busy) > angleOf(quiet) && angleOf(quiet) > 0);
});

test('Update_RoofOutOfView_DoesNoWork', () => {
  const away = make(camera([200, 0, 200]));
  away.update(frame({ elapsed: 0 }));
  assert.equal(away.update(frame({ elapsed: 0.5 })), false);
  assert.equal(angleOf(away), 0);
});

test('Update_ReducedMotion_HoldsTheFansStill', () => {
  const still = make(camera([8.5, 0, 6]));
  still.update(frame({ elapsed: 0, isStill: true }));
  still.update(frame({ elapsed: 0.5, isStill: true, crowd: FULL_OFFICE }));
  assert.equal(angleOf(still), 0);
});

test('Update_GrillSmokes_OnlyOnBreak', () => {
  const ac = make(camera([8.5, 0, 6]));
  ac.update(frame({ isBreak: false }));
  const ordinary = ac.vapour.count;
  ac.update(frame({ isBreak: true }));
  assert.ok(ac.vapour.count > ordinary);
});

test('Build_AllUnitsAndGrill_NeedFewDrawCalls', () => {
  const ac = make(camera([8.5, 0, 6]));
  assert.ok(ac.objects.length <= 3, 'fans, vapour and the eyes: one mesh each, never one per unit');
  assert.equal(ac.fans.count, units.length * 2);
});

const PIXELS_PER_METRE = 24;

test('Build_Eyes_ShowWhiteSclera_AtTwentyFourPixelsPerMetre', () => {
  const { whiteRadius, pupilRadius, pupilOffset } = EYE;
  assert.ok(2 * whiteRadius * PIXELS_PER_METRE >= 8, 'the white disc is at least 8 px across');
  assert.ok((whiteRadius - pupilRadius - Math.hypot(...pupilOffset)) * PIXELS_PER_METRE >= 2, 'a 2 px ring of white stays around the pupil');
});

test('Build_Eyes_SitOnTheFrontFaceInsideTheCasing', () => {
  const ac = make(camera([8.5, 0, 6]));
  const box = new THREE.Box3().setFromObject(ac.objects.find(o => o.name === 'roof-ac-eyes'));
  const unit = units.find(p => p.at[0] === ac.objects.find(o => o.name === 'roof-ac-eyes').position.x);
  assert.ok(box.min.z - unit.at[2] >= 0.45 && box.max.z - unit.at[2] <= 0.7, 'in front of the casing, not on a side');
  assert.ok(Math.abs(box.min.x - unit.at[0]) < 0.9 && Math.abs(box.max.x - unit.at[0]) < 0.9, 'inside the casing width');
});

test('Build_Vapour_StartsAtAFanTopAndRisesOnlyALittle', () => {
  const ac = make(camera([8.5, 0, 6]));
  const at = new THREE.Vector3(), fanTops = units.flatMap(p => [-0.44, 0.44].map(dx => [p.at[0] + dx, p.at[1] + FAN_TOP, p.at[2]]));
  for (let i = 0; i < ac.fans.count; i++) {
    const m = new THREE.Matrix4(); ac.vapour.getMatrixAt(i, m); at.setFromMatrixPosition(m);
    assert.ok(fanTops.some(f => at.distanceTo(new THREE.Vector3(...f)) < 0.1), 'every puff is born on a fan, give or take its few millimetres of depth step');
  }
  assert.ok(VAPOUR_RISE <= 0.9, 'a puff thins out before it drifts far above its fan');
});

test('Vapour_EveryPuffWithItsRise_IsInsideTheBoundsThatCullIt', () => {
  const ac = make(camera([8.5, 0, 6])), matrix = new THREE.Matrix4(), at = new THREE.Vector3();
  for (const isBreak of [false, true]) {
    ac.update(frame({ isBreak }));
    for (let i = 0; i < ac.vapour.count; i++) {
      ac.vapour.getMatrixAt(i, matrix);
      at.setFromMatrixPosition(matrix);
      assert.ok(ac.vapour.boundingSphere.containsPoint(at) && ac.vapour.boundingSphere.containsPoint(at.setY(at.y + VAPOUR_RISE)), `puff ${i}`);
    }
  }
});
