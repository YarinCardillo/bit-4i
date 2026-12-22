import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DataUtils, HalfFloatType, NearestFilter } from 'three';
import { buildLightGrid, MAX_LIGHTS_PER_CELL } from '../../src/scene/local-light-grid.js';
import { createLocalLights, LIGHT_GAIN } from '../../src/scene/local-lights.js';
import { officeLightLayout } from '../../src/scene/office-light-layout.js';
import { lightPointOf } from '../../src/shared/light-points.js';

const lamp = (x, z, energy = 1) => ({ at: [x, 1, z], radius: 2, rgb: [energy, 0, 0], channel: 0 });
const cellAt = (grid, x, z) => grid.cells[Math.floor((z - grid.z) / grid.dz) * grid.size + Math.floor((x - grid.x) / grid.dx)];
const mapOf = (...blocks) => ({ zones: [{ blocks }] });

test('the grid handles empty input and indexes a source in cells intersecting its radius', () => {
  assert.ok(buildLightGrid([]).cells.every(cell => cell.length === 0));
  const source = lamp(0, 0);
  const grid = buildLightGrid([source, lamp(6, 6)]);
  assert.deepEqual(cellAt(grid, 1.8, 0), [source]);
  assert.deepEqual(cellAt(grid, 1.8, 1.8), []);
});

test('one garland lights along its length, including cells outside its midpoint radius', () => {
  const source = { ...lamp(0, 0), halfSpan: [4, 0, 0] };
  const grid = buildLightGrid([source]);
  assert.equal(grid.x, -6);
  assert.equal(grid.dx * grid.size, 12);
  assert.deepEqual(cellAt(grid, -5.5, 0), [source]);
  assert.deepEqual(cellAt(grid, 5.5, 0), [source]);
  assert.deepEqual(cellAt(grid, 5.5, 1.8), []);
});

test('a broad ceiling source leaves the rest of the grid available to nearby outdoor lamps', () => {
  const room = { left: -2, right: 2, back: -2, front: 2 };
  const ceiling = { ...lamp(0, 0), radius: 21, channel: LIGHT_GAIN.ceiling, room };
  const outdoor = lamp(6, 0);
  const grid = buildLightGrid([ceiling, outdoor]);
  assert.deepEqual(cellAt(grid, 1, 0), [ceiling]);
  assert.deepEqual(cellAt(grid, 6, 0), [outdoor]);
});

test('each cell keeps at most the eight strongest contributors with stable ties', () => {
  const sources = Array.from({ length: MAX_LIGHTS_PER_CELL + 3 }, (_, index) => lamp(0, 0, index + 1));
  assert.deepEqual(cellAt(buildLightGrid(sources), 0, 0), sources.slice(-MAX_LIGHTS_PER_CELL).reverse());
  const tied = Array.from({ length: MAX_LIGHTS_PER_CELL + 1 }, () => lamp(0, 0));
  assert.deepEqual(cellAt(buildLightGrid(tied), 0, 0), tied.slice(0, MAX_LIGHTS_PER_CELL));
});

test('moving fireflies use spare light slots without displacing fixed sources', () => {
  const room = { left: -3, right: 3, back: -3, front: 3 };
  const fixed = Array.from({ length: MAX_LIGHTS_PER_CELL }, (_, index) =>
    ({ ...lamp(index / 10, 0), channel: LIGHT_GAIN.ceiling, room }));
  const moving = { ...lamp(0, 0, 2), channel: LIGHT_GAIN.firefly, motionIndex: 0 };
  assert.deepEqual(new Set(cellAt(buildLightGrid([...fixed, moving]), 0, 0)), new Set(fixed));
  assert.ok(cellAt(buildLightGrid([...fixed.slice(1), moving]), 0, 0).includes(moving));
});

test('a wall divides one floor into two light rooms, including the room without desks', () => {
  const floor = { id: 'a', w: 6, d: 4, cx: 0, cz: 0, cos: 0, sin: 1, top: 0 };
  const wall = { kind: 'wall', pos: [0, 0, 0], len: 6, rot: 90 };
  const desks = [-1.4, -2.18].map(x => ({ kind: 'desk', pos: [x, 0, 0], rot: 90 }));
  const { rooms, roomAt } = officeLightLayout(mapOf(wall, ...desks), [floor]);
  assert.equal(roomAt(-1, 1, 0), 1);
  assert.equal(roomAt(1, 1, 0), 2);
  assert.equal(roomAt(1, 3.1, 0), 0);
  assert.equal(roomAt(1, -0.5, 0), 0);
  assert.equal(roomAt(4, 1, 0), 0);
  assert.equal(rooms.length, 2);
});

test('a rotated lamp retains its rendered shade height and tone', () => {
  const entry = { kind: 'custom', pos: [6, 0, 4], rot: 90, parts: [{ at: [2, 1.1, 0], mat: 'lampCool' }] };
  assert.deepEqual(lightPointOf(entry), [6, 1.1, 2, 'cool']);
  assert.equal(lightPointOf({ ...entry, parts: [] }), undefined);
});

test('light texture uses nearest half floats and clears its cell counts on removal', () => {
  const lighting = createLocalLights();
  lighting.updateRooms(mapOf(), []);
  lighting.rebuild([lamp(0, 0)]);
  const [grid, rooms] = lighting.textures();
  assert.equal(grid.type, HalfFloatType);
  assert.equal(grid.minFilter, NearestFilter);
  assert.equal(grid.magFilter, NearestFilter);
  assert.equal(rooms.minFilter, NearestFilter);
  const { data } = grid.image;
  const header = [0, 1, 2].map(index => DataUtils.fromHalfFloat(data[index]));
  const [col, row, count] = header;
  assert.equal(count, 0, 'the first cell is outside the circle');
  assert.equal(row * grid.image.width + col, 64 ** 2, 'header offsets survive half-float storage');
  assert.ok(data.some(value => value > 0));
  lighting.rebuild([]);
  assert.strictEqual(lighting.textures()[0], grid);
  for (let cell = 0; cell < 64 ** 2; cell++) assert.equal(grid.image.data[cell * 4 + 2], 0);
});

test('each room has its own switch-on time, stored with its light', () => {
  const floor = { id: 'one', w: 5, d: 4, cx: 0, cz: 0, cos: 1, sin: 0, top: 0 };
  const lighting = createLocalLights();
  const sources = lighting.updateRooms(mapOf(), [floor, { ...floor, id: 'two', cx: 6 }]);
  assert.deepEqual(sources.map(({ at }) => Math.round(at[0])), [0, 6]);
  assert.ok(sources.every(source => source.channel === LIGHT_GAIN.ceiling));
  lighting.rebuild(sources);
  const { image } = lighting.textures()[0];
  const shader = { uniforms: {}, fragmentShader: '' };
  lighting.patch(shader);
  const { localBounds: { value: bounds }, localGridShape: { value: shape } } = shader.uniforms;
  const read = index => DataUtils.fromHalfFloat(image.data[index]);
  const [one, two] = sources.map(({ at: [x, , z] }) => {
    const header = (Math.floor((z - bounds.y) * bounds.w) * shape.x + Math.floor((x - bounds.x) * bounds.z)) * 4;
    assert.equal(read(header + 2), 1);
    const at = (read(header) + image.width * read(header + 1)) * 4;
    return { tag: read(at + 7), delay: read(at + 11) };
  });
  const channels = Object.keys(LIGHT_GAIN).length;
  assert.deepEqual([one.tag, two.tag], [1, 2].map(room => room * channels + LIGHT_GAIN.ceiling));
  assert.notEqual(one.delay, two.delay);
});

test('LocalLights_AllLevelsOne_SameUniformsAsBefore', () => {
  const lighting = createLocalLights();
  const shader = { uniforms: {}, fragmentShader: '#include <common>\n#include <opaque_fragment>' };
  lighting.patch(shader);
  const { roomLevel, ...before } = shader.uniforms;
  assert.deepEqual(Object.keys(before).sort(), ['fireflyPositions', 'flickerGain', 'flickerRoom', 'localBounds', 'localGain', 'localGrid',
    'localGridShape', 'localOriginY', 'localRoomBounds', 'localRooms', 'nightTint', 'officeDarkMinutes']);
  assert.equal(roomLevel.value.length, 64);
  assert.ok(roomLevel.value.every(level => level === 1));
  assert.match(shader.fragmentShader, /uniform float roomLevel\[64\]/);
});

test('LocalLights_FlickerPicksOnlyLitRooms', () => {
  const floor = { id: 'one', w: 5, d: 4, cx: 0, cz: 0, cos: 1, sin: 0, top: 0 };
  const lighting = createLocalLights();
  const sources = lighting.updateRooms(mapOf(), [floor, { ...floor, id: 'two', cx: 6 }, { ...floor, id: 'three', cx: 12 }]);
  const rooms = sources.map(source => source.roomId);
  lighting.roomLevel.fill(0);
  lighting.roomLevel[rooms[1]] = 1;
  const shader = { uniforms: {}, fragmentShader: '' };
  lighting.patch(shader);
  const seen = new Set();
  for (let seconds = 0; seconds < 2000; seconds += 0.1) {
    lighting.flicker(seconds);
    if (shader.uniforms.flickerGain.value < 1) seen.add(shader.uniforms.flickerRoom.value);
  }
  assert.deepEqual([...seen], [rooms[1]]);
});
