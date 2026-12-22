import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTileLights } from '../../src/viewer/tv-tile-lights.js';
import { MAX_ROOM_LEVELS } from '../../src/shared/room-occupancy.js';

const WIDTH = 8, ROWS = 200; // more than three strips
const ROOMS = [0, 1, 2, 3, 63, 64, 255];

/** A tile whose pixels are numbers: a texel's lit look is positive, its unlit one negative. */
function tile() {
  const size = WIDTH * ROWS, room = i => ROOMS[(i * 5 + Math.floor(i / WIDTH)) % ROOMS.length];
  const unlit = Object.assign(Float64Array.from({ length: size }, (_, i) => -i - 1), { image: { height: ROWS } });
  return { colour: Float64Array.from({ length: size }, (_, i) => i + 1), unlit, room };
}
/** What the graphics card does with a strip: the two looks change places in the texels of the rooms that changed. */
function setup() {
  const swaps = [];
  const lights = createTileLights((textures, row, rows, changed) => {
    swaps.push({ textures, row, rows });
    for (let i = row * WIDTH; i < Math.min(ROWS, row + rows) * WIDTH; i++) {
      if (changed[textures.room(i)]) [textures.colour[i], textures.unlit[i]] = [textures.unlit[i], textures.colour[i]];
    }
  });
  return { lights, swaps };
}
const levelsWith = (...dark) => Float32Array.from({ length: MAX_ROOM_LEVELS }, (_, room) => dark.includes(room) ? 0 : 1);

/** Draws the tile as the cover shader does and compares with the look each room should have. */
function assertRight(lights, textures, levels) {
  const uniforms = { roomLevel: new Float32Array(MAX_ROOM_LEVELS), swappedLevel: new Float32Array(MAX_ROOM_LEVELS) };
  const isSettled = lights.isSettled(textures, levels), swappedRows = lights.fill(textures, levels, uniforms.roomLevel, uniforms.swappedLevel);
  for (let i = 0; i < textures.colour.length; i++) {
    const room = textures.room(i), list = Math.floor(i / WIDTH) < swappedRows ? uniforms.swappedLevel : uniforms.roomLevel;
    const level = isSettled || room >= MAX_ROOM_LEVELS ? 1 : list[room];
    const drawn = level * textures.colour[i] + (1 - level) * textures.unlit[i];
    assert.equal(drawn, room < MAX_ROOM_LEVELS && levels[room] === 0 ? -i - 1 : i + 1, `texel ${i} of room ${room}`);
  }
}

test('TileLights_ARoomChanges_EveryFrameIsRight_AndThenOnePictureIsEnough', () => {
  const { lights, swaps } = setup(), textures = tile(), dark = levelsWith(2, 63);
  assert.equal(lights.isSettled(textures, levelsWith()), true, 'a tile arrives with every room lit');
  let frames = 0;
  for (; !lights.isSettled(textures, dark); frames++) {
    assertRight(lights, textures, dark);
    lights.step([textures], dark);
  }
  assertRight(lights, textures, dark);
  assert.equal(frames, swaps.length, 'one strip a frame');
  assert.ok(frames > 1, 'the tile is not done in one frame');
  lights.step([textures], dark);
  assert.equal(swaps.length, frames, 'nothing is done while no room changes');
});

test('TileLights_RoomsChangeWhileATileIsBeingDone_EveryFrameIsStillRight', () => {
  const { lights } = setup(), textures = tile();
  const wanted = [levelsWith(1), levelsWith(1, 2), levelsWith(), levelsWith(1, 2, 3, 63), levelsWith(3)];
  for (const levels of wanted) {
    lights.step([textures], levels);
    assertRight(lights, textures, levels);
    lights.step([textures], levels);
    assertRight(lights, textures, levels);
  }
  for (let i = 0; i < 20; i++) lights.step([textures], wanted.at(-1));
  assert.equal(lights.isSettled(textures, wanted.at(-1)), true);
  assertRight(lights, textures, wanted.at(-1));
});

test('TileLights_SeveralTiles_TheFirstIsFinishedBeforeTheNext_ATileWithOneLookIsLeftAlone', () => {
  const { lights, swaps } = setup(), first = tile(), second = tile(), dark = levelsWith(1);
  const plain = { colour: first.colour };
  assert.equal(lights.isSettled(plain, dark), true);
  for (let i = 0; i < 20; i++) lights.step([plain, first, second], dark);
  const order = swaps.map(({ textures }) => textures === first ? 1 : 2);
  assert.deepEqual(order, [...order].sort());
  assert.deepEqual(new Set(order), new Set([1, 2]));
  for (const textures of [first, second]) assertRight(lights, textures, dark);
});
