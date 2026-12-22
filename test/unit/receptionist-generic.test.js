// The receptionist of an office that brings no model for her (offices/demo): one of the engine's people, on her own hours and a colleague's breaks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { office as folder, map } from '../support/office.js';
import { at, office } from './office-fixture.js';

const { installReceptionist } = await import('../../src/viewer/receptionist.js');
const { installOfficeMugs } = await import('../../src/viewer/office-mugs.js');

const { block, hours } = folder.people.receptionist;
const [x, , z] = map.zones.flatMap(({ blocks }) => blocks).find(({ id }) => id === block).pos;
const clock = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00`;
const reception = minute => office(at(clock(minute)), (viewer, options) => {
  const receptionist = installReceptionist(viewer, map, { ...options, mugs: installOfficeMugs(viewer, map, {}) });
  return { ...receptionist, root: viewer.scene.getObjectByName('receptionist') };
});
const isAtHerDesk = ({ position }) => Math.hypot(position.x - x, position.z - z) < 0.5;

test('Receptionist_WithoutAModelOfTheOffice_IsAnEnginesPersonInColoursOfHerOwn', () => {
  const { run, root } = reception(12 * 60);
  run(1);
  assert.ok(root.visible && isAtHerDesk(root));
  const mesh = root.getObjectByProperty('isSkinnedMesh', true), { color } = mesh.geometry.attributes;
  const colours = new Set(Array.from({ length: color.count }, (_, i) => new THREE.Color().fromBufferAttribute(color, i).getHexString()));
  assert.ok(colours.size >= 4, [...colours].join());
});

test('Receptionist_WithoutAModelOfTheOffice_HasAColleaguesBreaksAndNoCigarette', () => {
  for (const minute of hours.breaks) {
    const { run, root, scene, breakAt, smokingAt } = reception(minute);
    let hasLeft = false;
    run(420, () => {
      hasLeft ||= !isAtHerDesk(root);
      assert.equal(smokingAt(), null);
      assert.equal(breakAt(), null, 'nothing for the TV to follow');
    });
    assert.ok(hasLeft, `${minute}: she gets up`);
    assert.equal(scene.getObjectByName('cigarette-smoke'), undefined);
  }
});

test('Receptionist_WithoutAModelOfTheOffice_KeepsTheHoursOfThePeopleFile', () => {
  const early = reception(hours.start - 1), late = reception(hours.end + 5);
  early.run(1);
  late.run(1);
  assert.equal(early.root.visible, false);
  assert.equal(late.root.visible, false);
});
