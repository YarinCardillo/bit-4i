import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createCrowd } from '../../src/viewer/creature-crowd.js';
import { createLocalLights, ROOM_AT_GLSL } from '../../src/scene/local-lights.js';
import { COVER_FRAGMENT, createPictures, ROOM_PASS_FRAGMENT, createSurvey, hideLive, loadTvManifest, mapHash, officeHour, pickState, leaveInPlace, pickStep, staticRoots, surveyScene, tileOnScreen, tilesInView, unseenRoots } from '../../src/viewer/tv-office.js';
import { unlitTile } from '../../scripts/tv-tiles.mjs';
import { tvArtSize } from '../../src/viewer/pixel-art.js';
import { clockPins, clockState } from '../../src/viewer/map-clock.js';
import { officeTime } from '../support/office.js';

const manifest = { builtOn: '2026-12-21', states: ['9', '12', '0', '18'] };
const clear = { cloudiness: 0, isRaining: false };
const at = (clock, date = '2026-12-22', extra = {}) => ({ ...clear, time: officeTime(clock, date), ...extra });

test('PickState_NoonOnAWeekday_IsTheNoonSet', () => {
  assert.equal(pickState(manifest, at('12:00')), '12');
});

test('PickState_AnyHour_IgnoresOfficeHours', () => {
  for (const isOfficeHours of [true, false, undefined]) assert.equal(pickState(manifest, at('12:00', '2026-12-20', { isOfficeHours })), '12');
});

test('PickState_NextToTheNearestHourOnly_ElseNull', () => {
  assert.equal(pickState(manifest, at('10:50')), '12'); // it is an hour from 12 and two from 9
  assert.equal(pickState(manifest, at('05:00')), null); // it is four hours from the nearest set
});

test('PickState_CloudsOrRain_DrawLive', () => {
  assert.equal(pickState(manifest, at('12:00', '2026-12-22', { cloudiness: 0.5 })), null);
  assert.equal(pickState(manifest, at('12:00', '2026-12-22', { isRaining: true })), null);
});

test('PickState_PicturesOlderThanTheSunAllows_DrawLive', () => {
  assert.equal(pickState(manifest, at('12:00', '2027-01-20')), null);
});

test('OfficeHour_RoundsToTheNearestHourAroundMidnight', () => {
  assert.equal(officeHour(officeTime('23:40', '2026-12-22')), 0);
});

test('PickStep_BetweenSteps_TakesTheFinerOneUpToTwiceAsFine_AndPastTheLastTheFinest', () => {
  assert.equal(pickStep([16, 20, 24, 32], 20), 20);
  assert.equal(pickStep([16, 20, 24, 32], 21.3), 24);
  assert.equal(pickStep([16, 20, 24, 32], 12), 16);
  assert.equal(pickStep([16, 20, 24, 32], 7), null);
  assert.equal(pickStep([16, 20, 24, 32], 33), 32);
});

test('StaticRoots_KeepsWhatMovesOut_AndTakesTheRestWholeOrByPart', () => {
  const scene = new THREE.Scene();
  const office = new THREE.Group(), roof = new THREE.Group(), pond = new THREE.Mesh(), tile = new THREE.Mesh();
  const agent = new THREE.Group(), colleague = new THREE.Group(), motes = new THREE.Points(), light = new THREE.DirectionalLight(), hidden = new THREE.Group();
  pond.name = 'roof-pool';
  agent.userData.isCharacter = true;
  hidden.visible = false;
  colleague.add(new THREE.SkinnedMesh());
  roof.add(pond, tile);
  scene.add(office, roof, agent, colleague, motes, light, hidden);
  assert.deepEqual(staticRoots(scene), [office, tile]);
});

test('StaticRoots_AMaterialWithATimeUniform_IsLive', () => {
  const scene = new THREE.Scene();
  const flowing = new THREE.Mesh(undefined, new THREE.ShaderMaterial({ uniforms: { time: { value: 0 } } }));
  const still = new THREE.Mesh();
  scene.add(flowing, still);
  assert.deepEqual(staticRoots(scene), [still]);
});

test('UnseenRoots_TheOutermostHiddenObjects_WhateverTheyHold', () => {
  const scene = new THREE.Scene(), shown = new THREE.Group(), source = new THREE.Group(), pin = new THREE.Group();
  source.visible = pin.visible = false;
  source.add(new THREE.Group());
  shown.add(pin, new THREE.Group());
  scene.add(shown, source);
  assert.deepEqual(unseenRoots(scene), [pin, source]);
});

test('SurveyScene_StopsAfterEachObject_AndPlacesWhatStandsStill', () => {
  const scene = new THREE.Scene(), office = new THREE.Group(), desk = new THREE.Mesh(), hidden = new THREE.Group(), source = new THREE.Mesh();
  hidden.visible = false;
  office.add(desk);
  hidden.add(source);
  scene.add(office, hidden);
  office.position.x = hidden.position.x = 2;
  desk.position.x = source.position.x = 1;
  const walk = surveyScene(scene);
  let stops = 0, step;
  while (!(step = walk.next()).done) stops++;
  assert.equal(stops, 4);
  assert.deepEqual(step.value, { roots: [office], unseen: [hidden], mixed: [] });
  assert.deepEqual([desk, source].map(o => o.matrixWorld.elements[12]), [3, 3]);
});

test('LeaveInPlace_TheScenesPass_SkipsThemUntilPutBack', () => {
  const scene = new THREE.Scene(), group = new THREE.Group(), still = new THREE.Group(), moving = new THREE.Group();
  group.add(still, moving);
  scene.add(group);
  const putBack = leaveInPlace([still]);
  still.position.x = moving.position.x = 1;
  scene.updateMatrixWorld();
  assert.deepEqual([still.matrixWorld.elements[12], moving.matrixWorld.elements[12]], [0, 1]);
  putBack();
  scene.updateMatrixWorld();
  assert.equal(still.matrixWorld.elements[12], 1);
});

test('LeaveInPlace_ManyObjects_ShareOneEmptyFunction', () => {
  const [a, b] = [new THREE.Group(), new THREE.Group()];
  const putBack = leaveInPlace([a, b]);
  assert.equal(a.updateMatrixWorld, b.updateMatrixWorld);
  putBack();
  assert.equal(Object.hasOwn(a, 'updateMatrixWorld'), false);
});

function surveyWithClock() {
  const clock = { at: 0 };
  const scene = new THREE.Scene(), office = new THREE.Group(), desk = new THREE.Mesh();
  office.add(desk);
  scene.add(office);
  return { scene, office, desk, clock, survey: createSurvey(() => clock.at) };
}

test('Survey_FirstCall_FindsEverythingAtOnce', () => {
  const { scene, office, survey } = surveyWithClock();
  for (let i = 0; i < 400; i++) scene.add(new THREE.Group());
  assert.equal(survey(scene).roots.length, 401);
  assert.ok(survey(scene).roots.includes(office));
});

test('Survey_AfterAWalk_RestsUntilTheRestIsOverThenWalksAgainAFewObjectsAFrame', () => {
  const { scene, desk, clock, survey } = surveyWithClock();
  const first = survey(scene);
  const late = new THREE.Group();
  scene.add(late);
  desk.position.x = 5;
  clock.at = 9_999;
  assert.equal(survey(scene), first, 'still the same answer during the rest');
  assert.equal(desk.matrixWorld.elements[12], 0, 'nothing is placed during the rest');
  for (let i = 0; i < 400; i++) scene.add(new THREE.Group());
  clock.at = 10_000;
  assert.equal(survey(scene), first, 'the new walk has just begun');
  assert.equal(desk.matrixWorld.elements[12], 5);
  let found = first;
  for (let calls = 0; found === first && calls < 10; calls++) found = survey(scene);
  assert.ok(found.roots.includes(late) && found.roots.length > 400, 'the walk ends in a few frames and picks up what came');
});

test('Survey_AWalkThatEnds_StartsItsRestWhereItEnds', () => {
  const { scene, clock, survey } = surveyWithClock();
  const first = survey(scene);
  clock.at = 20_000;
  const second = survey(scene);
  assert.notEqual(second, first);
  clock.at = 29_999;
  assert.equal(survey(scene), second);
  clock.at = 30_000;
  assert.notEqual(survey(scene), second);
});

test('MapHash_SameMap_SameHash_ChangedMap_Differs', () => {
  assert.equal(mapHash({ zones: [1, 2] }), mapHash({ zones: [1, 2] }));
  assert.notEqual(mapHash({ zones: [1, 2] }), mapHash({ zones: [1, 3] }));
});

test('TvGrid_AnyScreenShape_MatchesThePicturesGrid', () => {
  for (const pixelSize of [undefined, 1.5]) for (const [w, h] of [[1280, 720], [957, 503], [960, 540], [1920, 1080], [1366, 768], [3840, 2160]]) {
    const { width, height, k } = tvArtSize(w, h, pixelSize);
    assert.deepEqual([width % 2, height % 2], [1, 0], `${w}x${h}`);
    assert.ok(width * k >= w && height * k >= h, `${w}x${h} is covered`);
  }
});

test('TvClock_CloudyOffice_StillShowsTheClearSkyOfThePictures', () => {
  const { weather } = clockPins(new URLSearchParams(''), true);
  const state = clockState(new Date('2026-12-21T12:00:00Z'), weather);
  assert.equal(pickState(manifest, state), '12');
  assert.equal(clockPins(new URLSearchParams('')).weather, undefined, 'other screens keep the real weather');
});

test('LoadTvManifest_OnlyThePicturesOfThisMap', async t => {
  const answer = (body, ok = true) => t.mock.method(globalThis, 'fetch', async () => ({ ok, json: async () => body }));
  answer({ mapKey: 'a' });
  assert.deepEqual(await loadTvManifest('a'), { mapKey: 'a' });
  assert.ok(globalThis.fetch.mock.calls[0].arguments[1].signal instanceof AbortSignal, 'a stalled list does not hold the start');
  assert.equal(await loadTvManifest('b'), null);
  answer(null, false);
  assert.equal(await loadTvManifest('a'), null);
});

test('MixedBatch_ThePicturesTakeItsStillPart_AndItIsNotOneOfTheirRoots', () => {
  const scene = new THREE.Scene(), roof = new THREE.Group(), batch = new THREE.Mesh(), tile = new THREE.Mesh(), asked = [];
  batch.userData.showParts = part => asked.push(part);
  roof.add(batch, tile);
  scene.add(roof);
  assert.deepEqual(staticRoots(scene), [tile]);
  const putBack = hideLive(scene);
  assert.equal(batch.visible, true);
  putBack();
  assert.deepEqual(asked, ['still', 'all']);
});

test('StaticRoots_TheAgentsBodies_AreDrawnLive', () => {
  const scene = new THREE.Scene(), crowd = createCrowd(scene), figure = new THREE.Group();
  figure.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  crowd.add(figure);
  crowd.sync();
  assert.deepEqual(staticRoots(scene), []);
});

test('Pictures_WhatTheViewNeedsStays_AndTilesForLaterTakeOnlyTheRoomLeft', async () => {
  const loaded = [], dropped = [];
  const load = async (_, url) => { loaded.push(url); return { texture: {}, drop: () => dropped.push(url), next: () => true }; };
  const pictures = createPictures(/** @type {any} */ (null), 'base', '1', load), full = [1024, 1024];
  const frame = () => {
    pictures.newFrame();
    const view = [0, 1, 2, 3].map(x => pictures.get('16', 20, x, 0, full));
    const later = [4, 5, 6, 7, 8, 9].map(x => pictures.get('16', 24, x, 0, full, { isAhead: true }));
    return { view, later };
  };
  frame();
  await new Promise(setImmediate);
  const { view, later } = frame();
  assert.ok(view.every(Boolean));
  assert.deepEqual(later.map(textures => textures === undefined), [false, false, false, false, true, true]);
  for (let i = 0; i < 5; i++) frame();
  assert.equal(loaded.length, 8 * 3, 'nothing is let go of and asked for again');
  assert.ok(pictures.heldBytes <= 100 * 2 ** 20);

  pictures.newFrame();
  for (const x of [0, 1, 2, 3]) pictures.get('17', 20, x, 0, full);
  assert.equal(dropped.length, 4 * 3, 'the new hour takes the place of what is not asked for');
});

test('Pictures_AnUnlitVersion_IsAFourthPictureAndCostsSixteenBytesATexel', async () => {
  const loaded = [];
  const load = async (_, url) => { loaded.push(url.replace(/\?.*/, '')); return { texture: { name: url }, drop() {}, next: () => true }; };
  const pictures = createPictures(/** @type {any} */ (null), 'base', '1', load, (_state, _step, tx) => tx === 1);
  for (const tx of [0, 1]) pictures.get('12', 16, tx, 0, [1024, 1024]);
  await new Promise(setImmediate);
  assert.deepEqual(loaded.sort(), [
    'base/12/16-0-0-colour.png', 'base/12/16-0-0-depth.png', 'base/12/16-0-0-normals.png', 'base/12/16-0-0-unlit.png',
    'base/12/16-1-0-colour.png', 'base/12/16-1-0-depth.png', 'base/12/16-1-0-normals.png']);
  assert.equal(pictures.heldBytes, 1024 * 1024 * (16 + 12));
  pictures.newFrame();
  assert.deepEqual(Object.keys(pictures.get('12', 16, 0, 0, [1024, 1024]) ?? {}).sort(), ['colour', 'depth', 'normals', 'unlit']);
  assert.deepEqual(Object.keys(pictures.get('12', 16, 1, 0, [1024, 1024]) ?? {}).sort(), ['colour', 'depth', 'normals']);
});

test('Cover_RoomLevels_PickTheUnlitPictureOfADarkRoom_FromTheLiveLightsArray', () => {
  assert.match(COVER_FRAGMENT, /uniform float roomLevel\[64\]/);
  assert.match(COVER_FRAGMENT, /mix\(unlit\.rgb, lit\.rgb, level\)/);
  assert.match(COVER_FRAGMENT, /int room = int\(unlit\.a/, 'the room is in the unlit picture\'s alpha');
  assert.match(COVER_FRAGMENT, /gl_FragColor = vec4\(.*lit\.a\)/, 'the alpha that reaches the target is the lit picture\'s');
});

test('TileOnScreen_CoversEveryTexelOfItsTile_AndLittleElse', () => {
  const spec = { size: [2778, 2018], origin: [-1643, -952], tile: 1024 }, width = 641, height = 338;
  for (const [camX, camY, ratio] of [[0, 0, 1], [-311, 17, 1], [-200, 40, 4 / 3], [90, -60, 2], [-1650, -960, 1], [1100, 1040, 1.2]]) {
    const view = { camX, camY, width, height, ratio }, held = new Map();
    // The tile of each texel of the view, by the shader's own steps.
    const place = (i, cam, size, k) => Math.min(spec.size[k] - 1, Math.max(0, Math.floor((cam + i + 0.5 - size / 2) * ratio - (size % 2 ? 0 : 0.5) + 0.5) - spec.origin[k]));
    for (let j = 0; j < height; j++) {
      for (let i = 0; i < width; i++) {
        const key = [Math.floor(place(i, camX, width, 0) / spec.tile), Math.floor((spec.size[1] - 1 - place(j, camY, height, 1)) / spec.tile)].join();
        const box = held.get(key) ?? held.set(key, [i, j, i, j]).get(key);
        [box[0], box[1], box[2], box[3]] = [Math.min(box[0], i), Math.min(box[1], j), Math.max(box[2], i), Math.max(box[3], j)];
      }
    }
    const tiles = tilesInView(spec, view);
    assert.deepEqual(tiles.map(([tx, ty]) => `${tx},${ty}`).sort(), [...held.keys()].sort());
    for (const tile of tiles) {
      const [left, bottom, right, top] = tileOnScreen(spec, view, tile), box = held.get(`${tile[0]},${tile[1]}`);
      assert.ok(left <= box[0] && bottom <= box[1] && right >= box[2] + 1 && top >= box[3] + 1, `tile ${tile} at ${camX}, ${camY}`);
      assert.ok(box[0] - left <= 3 && box[1] - bottom <= 3 && right - box[2] <= 4 && top - box[3] <= 4);
      assert.ok(left >= 0 && bottom >= 0 && right <= width && top <= height);
    }
  }
});

test('Capture_RoomPass_RunsTheLightShadersOwnRoomAt', () => {
  const shader = { uniforms: {}, fragmentShader: '#include <common>' };
  createLocalLights().patch(shader);
  assert.ok(shader.fragmentShader.includes(ROOM_AT_GLSL), 'the live lights use it');
  assert.ok(ROOM_PASS_FRAGMENT.includes(ROOM_AT_GLSL), 'and so does the capture pass');
  assert.deepEqual(Object.keys(createLocalLights().roomUniforms), ['localRooms', 'localRoomBounds']);
});

test('Capture_SameTileLitAndUnlit_IsStoredOnce', () => {
  const lit = Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 255);
  assert.equal(unlitTile(lit, Uint8Array.from(lit), Uint8Array.of(0, 0)), null);
});

test('Capture_DifferentUnlitTile_CarriesTheRoomOfEachTexelInItsAlpha', () => {
  const lit = Uint8Array.of(1, 2, 3, 255, 4, 5, 6, 255);
  const unlit = Uint8Array.of(1, 2, 3, 255, 0, 0, 0, 255);
  assert.deepEqual([...unlitTile(lit, unlit, Uint8Array.of(0, 7))], [1, 2, 3, 0, 0, 0, 0, 7]);
  assert.deepEqual([...unlit], [1, 2, 3, 255, 0, 0, 0, 255], 'the capture is left as it was');
});
