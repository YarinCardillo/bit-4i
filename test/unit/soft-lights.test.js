import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map as mapData } from '../support/office.js';
import { createLocalLights } from '../../src/scene/local-lights.js';
import { ceilingFlicker, officeLightLayout } from '../../src/scene/office-light-layout.js';
import { indoorFloorRects } from '../../src/shared/floor-footprints.js';
import { buildLightGrid } from '../../src/scene/local-light-grid.js';
import { DITHER_WIDTH, LAMP_LEVELS, lampLight, STREET_LAMP, BOLLARD, fillLuminance, MIN_PATH_LIGHT, MIN_ROOM_LIGHT, MAX_CENTRE_LIGHT } from '../../src/scene/light-profile.js';
import { poolPlan, poolFloorLamps } from '../../src/scene/roof-pool.js';
import { floorLampLook } from '../../src/viewer/roof-pool.js';
import { createPergola } from '../../src/viewer/roof-pergola.js';
import { Scene } from 'three';
import { createSunbeams, patchCoverage, slabFade, PATCH_EDGE } from '../../src/viewer/sunbeams.js';

const OLD_STREET_RADIUS = 4;
const pathLight = (spacing, lamp) => 2 * lampLight(spacing / 2, lamp.reach, lamp.energy);

test('StreetLamps_PathBetweenTwoLampsStaysInHalfLight', () => {
  for (const lamp of [STREET_LAMP, BOLLARD]) {
    assert.ok(lamp.reach >= 2.2 * OLD_STREET_RADIUS, 'the tail reaches well past the old radius');
    // Two lamps 2.2 old radii apart: the middle of the path is 1.1 old radii from each.
    assert.ok(pathLight(2.2 * OLD_STREET_RADIUS, lamp) >= MIN_PATH_LIGHT, 'path between neighbouring pools');
  }
  assert.ok(pathLight(5 * OLD_STREET_RADIUS, STREET_LAMP) >= MIN_PATH_LIGHT, '2.5 old radii from each street lamp');
  assert.ok(lampLight(3 * OLD_STREET_RADIUS - 0.5, STREET_LAMP.reach, STREET_LAMP.energy) > 0, 'a tail at about three old radii');
  assert.equal(lampLight(STREET_LAMP.reach, STREET_LAMP.reach, STREET_LAMP.energy), 0);
});

test('StreetLamps_CentreIsNotBurnt', () => {
  for (const lamp of [STREET_LAMP, BOLLARD]) assert.ok(lampLight(0, lamp.reach, lamp.energy) <= MAX_CENTRE_LIGHT);
  const falloff = [0, 1, 2, 4, 8].map(d => lampLight(d, STREET_LAMP.reach, STREET_LAMP.energy));
  assert.ok(falloff.every((value, i) => i === 0 || value < falloff[i - 1]), 'strictly decreasing');
  assert.ok(falloff[3] > 0.4 * falloff[0], 'four metres out is still more than 40% of the centre');
});

test('Pergola_BulbsStayVisibleByDayAndOnlyTurnOff', () => {
  const { bulbs, setSunElevation } = createPergola({ at: [20, 0.01, 34], scale: [1, 1, 1], rotY: 0 });
  assert.equal(setSunElevation(40), false, 'reports them unlit');
  assert.equal(bulbs.visible, true);
  const dayLuma = bulbs.material.color.getHSL({}).l;
  assert.equal(setSunElevation(-10), true);
  assert.equal(bulbs.visible, true);
  assert.ok(bulbs.material.color.getHSL({}).l > dayLuma, 'brighter when lit');
});

test('LightDither_IsAnEightByEightPatternInANarrowBandAroundSolidTones', () => {
  const shader = { uniforms: {}, fragmentShader: '#include <common>\n#include <opaque_fragment>' };
  createLocalLights().patch(shader);
  assert.match(shader.fragmentShader, /lightBayer2\(pixel \* 0\.25\)/, 'a third Bayer scale makes it 8x8');
  assert.match(shader.fragmentShader, /lightStep\(/);
  assert.ok(DITHER_WIDTH > 0 && DITHER_WIDTH <= 0.4, 'dither is confined to a narrow band');
  assert.ok(LAMP_LEVELS >= 8, 'small steps between tones');
});

const walled = () => {
  const floor = { id: 'a', w: 6, d: 4, cx: 0, cz: 0, cos: 0, sin: 1, top: 0 };
  const wall = { kind: 'wall', pos: [0, 0, 0], len: 6, rot: 90 };
  const desks = [-1.4, 1.4].map(x => ({ kind: 'desk', pos: [x, 0, 0], rot: 90 }));
  return { floors: [floor], map: { zones: [{ blocks: [wall, ...desks] }] } };
};

test('OfficeRooms_ARoomIsLitWholeAtNight', () => {
  const { floors, map } = walled();
  const layout = officeLightLayout(map, floors);
  assert.equal(layout.fills.length, 2);
  assert.deepEqual(layout.fills.map(fill => fill.room).sort(), [1, 2]);
  for (const fill of layout.fills) {
    const room = layout.rooms[fill.room - 1];
    assert.ok(fill.halfSpan[0] * 2 >= room.right - room.left - 1e-9 && fill.halfSpan[2] * 2 >= room.front - room.back - 1e-9, 'spans the room');
  }
});

test('OfficeRooms_OpenAreasAndCorridorsAreLitToo', () => {
  const floor = { id: 'corridor', w: 12, d: 2, cx: 0, cz: 0, cos: 1, sin: 0, top: 0 };
  assert.equal(officeLightLayout({ zones: [{ blocks: [] }] }, [floor]).fills.length, 1);
});

test('OfficeRooms_EveryRoomHasItsCeilingLight_WhoIsInDecidesWhichIsOn', () => {
  const { rooms, fills, deskRooms } = officeLightLayout(mapData, indoorFloorRects(mapData));
  assert.equal(fills.length, rooms.length);
  assert.ok(deskRooms.size > 0 && [...deskRooms].every(room => fills.some(fill => fill.room === room)));
});

test('CeilingFlicker_OneRoomBlinksBrieflyNowAndThen', () => {
  const ticks = Array.from({ length: 6000 }, (_, i) => ceilingFlicker(i / 10, 30));
  const blinks = ticks.filter(({ gain }) => gain < 1).length;
  assert.ok(blinks > 0 && blinks < 0.03 * ticks.length, `${blinks} dim ticks in ten minutes`);
  assert.ok(ticks.every(({ index }) => index >= -1 && index < 30));
  // At most three dips in any second, the limit for flashing content.
  const dips = ticks.map(({ gain }, i) => i > 0 && gain < 1 && ticks[i - 1].gain === 1);
  assert.ok(dips.every((_, i) => dips.slice(i, i + 10).filter(Boolean).length <= 3));
});

test('OfficeRooms_TheFillIsBrightEnoughAndReachesTheLightGrid', () => {
  const { floors, map } = walled();
  const lighting = createLocalLights();
  const fills = lighting.updateRooms(map, floors);
  assert.equal(fills.length, 2);
  for (const fill of fills) assert.ok(fillLuminance(fill.rgb) >= MIN_ROOM_LIGHT, `fill ${fillLuminance(fill.rgb)}`);
  const grid = buildLightGrid(fills.map(source => ({ ...source, tag: 0 })));
  for (const fill of fills) {
    for (const [dx, dz] of [[0, 0], [-1.3, -1.5], [1.3, 1.5]]) {
      const cell = grid.cells[Math.floor((fill.at[2] + dz - grid.z) / grid.dz) * grid.size + Math.floor((fill.at[0] + dx - grid.x) / grid.dx)];
      assert.ok(cell.some(source => source.at[0] === fill.at[0]));
    }
  }
});

const pool = poolPlan({ x0: 44.5, z0: 48.7, x1: 68.5, z1: 60 }, { x0: 0, z0: 0, x1: 70, z1: 60 }, -0.06);

test('PoolLamps_SitOnTheFloorInsideTheWaterAndAreOffByDay', () => {
  const lamps = poolFloorLamps(pool);
  assert.ok(lamps.length >= 4);
  for (const { at: [x, y, z] } of lamps) {
    assert.ok(pool.water.some(rect => x > rect.x0 + 0.5 && x < rect.x1 - 0.5 && z > rect.z0 + 0.5 && z < rect.z1 - 0.5), 'inside the basin');
    assert.ok(y > pool.floorY && y < pool.floorY + 0.3, 'on the floor');
    assert.ok(!pool.steps.some(step => x >= step.x0 - 0.3 && x <= step.x1 + 0.3 && z >= step.z0 - 0.3 && z <= step.z1 + 0.3), 'clear of the steps');
  }
  const noon = floorLampLook(0), night = floorLampLook(1);
  assert.equal(noon.emission, 0);
  assert.ok(noon.bodyAlpha >= 0.8, 'the lamp is still there at noon');
  assert.ok(night.emission > 0.5 && night.bodyAlpha >= noon.bodyAlpha);
});

test('WindowRays_FloorPatchEdgeIsDitheredAndTheSlabFadesBeforeTheFloor', () => {
  assert.equal(patchCoverage(0.5, 0.5), 1);
  assert.equal(patchCoverage(0, 0.5), 0);
  const edge = Array.from({ length: 9 }, (_, i) => patchCoverage(i / 8 * PATCH_EDGE, 0.5));
  assert.ok(edge.every((value, i) => i === 0 || value >= edge[i - 1]), 'monotone from the edge');
  assert.ok(edge.some(value => value > 0 && value < 1), 'fractional coverage, which the shader dithers');
  assert.ok(patchCoverage(0.5, 1 - PATCH_EDGE / 2) < 1, 'the far end fades too');
  assert.equal(slabFade(0), 1);
  assert.ok(slabFade(1) < 0.05, 'the beam is spent before it meets the floor');
  assert.ok(slabFade(0.5) > slabFade(0.9));
});

test('WindowRays_DitherIsAnchoredToWorldTexelsNotToScreenPixels', () => {
  const { mesh, setDensity } = createSunbeams(new Scene());
  const { fragmentShader, uniforms } = mesh.material;
  assert.doesNotMatch(fragmentShader, /gl_FragCoord/, 'a screen-pixel pattern shimmers when the camera shifts by a fraction of a texel');
  assert.match(fragmentShader, /mat3\(viewMatrix\) \* vWorld/, 'the pattern follows the world, projected on the camera axes');
  setDensity(24);
  assert.equal(uniforms.density.value, 24);
});
