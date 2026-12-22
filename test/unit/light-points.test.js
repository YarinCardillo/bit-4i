// Where the map's lights are: the ceiling list and the lit parts of fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map as shipped } from '../support/office.js';
import { lightPoints, LAMP_MATERIALS } from '../../src/shared/light-points.js';

const lamp = (pos, rot, mat, at) => ({ id: 'l', kind: 'custom', label: 'Lampada', pos, rot, parts: [
  { mat: 'darkMetal', size: [0.04, 1.5, 0.04], at: [0, 0.75, 0] },
  { mat, size: [0.3, 0.2, 0.3], at }
] });
const mapOf = (blocks, indoorLights) => ({ indoorLights, zones: [{ name: 'z', blocks }] });

test('light points: a rotated exterior fixture keeps its position and tone', () => {
  const points = lightPoints(mapOf([lamp([2, 0, 3], 90, 'lampCool', [0.5, 1.6, 0])], [[9, 2.8, 9]]));
  assert.equal(points.length, 1);
  const [x, y, z, tone] = points[0];
  assert.ok(Math.abs(x - 2) < 1e-9 && Math.abs(y - 1.6) < 1e-9 && Math.abs(z - 2.5) < 1e-9, 'local +x turns to world -z at 90 degrees');
  assert.equal(tone, 'cool');
});

test('light points: several lit parts of one block light once, from their centre', () => {
  const block = lamp([0, 0, 0], 0, 'lampWarm', [-1, 2, 0]);
  block.parts.push({ mat: 'lampWarm', size: [0.1, 0.1, 0.1], at: [1, 2, 0] });
  assert.deepEqual(lightPoints(mapOf([block], [])), [[0, 2, 0, 'warm']]);
});

test('light points: indoor fixture blocks and ceiling anchors stay out of the exterior fixture list', () => {
  const map = structuredClone(shipped);
  const outside = lightPoints(map), rooms = map.zones.filter(({ name }) => / rooms$/.test(name)).flatMap(({ blocks }) => blocks).filter(({ isFloor }) => isFloor);
  assert.ok(rooms.length > 10);
  map.zones.push({ name: 'Test fixtures', blocks: [
    ...rooms.map(({ pos }) => lamp(pos, 0, 'lampWarm', [0, 1, 0]))
  ] });
  assert.deepEqual(lightPoints(map), outside);
});

test('light points: the lamp materials are the three tones', () => {
  assert.deepEqual(Object.values(LAMP_MATERIALS).sort(), ['amber', 'cool', 'warm']);
});
