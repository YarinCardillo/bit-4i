import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { VIEW_FROM } from '../../src/viewer/camera-rig.js';
import { driftAt, installTv } from '../../src/viewer/tv.js';
import { TV_FPS } from '../../src/viewer/tv-pace.js';
import { EMPTY_OFFICE, setOffice } from '../../src/shared/office.js';
import { text } from '../../src/ui/strings.js';

function openTv(t, { width = 1152, height = 648, panelTop = height, receptionist, chessNow, agentNow, backdrop, away = 0, isReduced = true, hasAgents = true, stops = [] } = {}) {
  const views = ['a', 'b'].map((id, x) => ({ id, name: id, activity: 'idle', position: new THREE.Vector3(x + away, 0, 0) }));
  const events = new THREE.EventDispatcher();
  const camera = new THREE.OrthographicCamera();
  const viewer = {
    events: new THREE.EventDispatcher(),
    rig: {
      camera, middle: new THREE.Vector3(20, 0, 14),
      controls: { target: new THREE.Vector3() },
      renderer: { domElement: { after(still) { veil = still; } } },
      pixelArt: {
        backdrop, viewport: { width: width / 3, height: height / 3 }, fine: 1, zooms: [], covers: 0,
        copyTo() { this.covers++; },
        screenPerMetre(density = this.pixelsPerMetre) { return density * 3; }, // 3 device pixels to an art pixel
        setDensity(density, isAnimated) {
          this.zooms.push([density, isAnimated]);
          this.pixelsPerMetre = density;
          camera.left = -(camera.right = this.viewport.width / (2 * density));
          camera.bottom = -(camera.top = this.viewport.height / (2 * density));
          camera.updateProjectionMatrix();
        }
      },
      setPose(target) {
        this.controls.target.copy(target);
        camera.position.copy(target).addScaledVector(VIEW_FROM, 70);
        camera.lookAt(target);
        camera.updateMatrixWorld();
      }
    },
    tour: { stops },
    registry: { worldGroup: new THREE.Group() }
  };
  viewer.rig.setPose(new THREE.Vector3(0, 1, 0));
  let veil;
  const body = { append(root) { this.root = root; }, classList: { add() {}, remove() {} } };
  const globals = {
    document: Object.assign(new EventTarget(), {
      body, hidden: false,
      createElement: () => ({
        clientHeight: height, offsetTop: panelTop,
        dataset: {}, style: { setProperty() {} }, setAttribute(key) { this[key] = true; }, addEventListener() {},
        append(...children) { this.children = children; }, remove() {}
      })
    }),
    window: new EventTarget(),
    ResizeObserver: class { observe() {} disconnect() {} },
    matchMedia: () => ({ matches: isReduced })
  };
  Object.assign(globalThis, globals);
  const tv = installTv(viewer, hasAgents ? { list: () => views, events } : undefined, receptionist, chessNow, agentNow);
  t.after(() => {
    tv.stop();
    for (const key of Object.keys(globals)) delete globalThis[key];
  });
  const [panel] = body.root.children;
  const [, words] = panel.children;
  let elapsed = 0;
  viewer.events.dispatchEvent({ type: 'frame', elapsed });
  return {
    send: event => events.dispatchEvent(event),
    /** isDrawn false: under the still screen the office moves and nothing is drawn. */
    advance(steps, isDrawn = true) {
      for (let i = 0; i < steps; i++) {
        elapsed += 0.1;
        viewer.events.dispatchEvent({ type: 'frame', elapsed });
        if (isDrawn) viewer.events.dispatchEvent({ type: 'rendered', elapsed });
      }
    },
    camera,
    target: () => viewer.rig.controls.target,
    zooms: () => viewer.rig.pixelArt.zooms,
    covers: () => viewer.rig.pixelArt.covers,
    veilOpacity: () => veil?.style.opacity,
    subtitle: () => panel.hidden ? null : words.textContent,
    screenY: (view, y) => (1 - views[view].position.clone().setY(y).project(camera).y) * height / 2
  };
}

test('a late TV join skips expired subtitle parts and keeps up with the next line', t => {
  const tv = openTv(t);
  tv.send({ type: 'announce', fromId: 'a', text: 'Announcement before the meeting' });
  tv.advance(86);
  tv.send({ type: 'meetstart', aId: 'a', bId: 'b' });
  const first = 'a'.repeat(25), second = 'b'.repeat(80);
  tv.send({ type: 'line', fromId: 'a', toId: 'b', text: first + ' ' + second });
  tv.advance(16);
  assert.equal(tv.subtitle(), second);
  tv.advance(30);
  assert.equal(tv.subtitle(), null);
  tv.send({ type: 'line', fromId: 'b', toId: 'a', text: 'The next line' });
  tv.advance(1);
  assert.equal(tv.subtitle(), 'The next line');
});

test('both agents stay above a tall wrapped subtitle on a portrait screen', t => {
  const height = 844, panelTop = 340;
  const tv = openTv(t, { width: 390, height, panelTop });
  const line = text('tv-demo-line-1');
  tv.send({ type: 'meetstart', aId: 'a', bId: 'b' });
  tv.send({ type: 'line', fromId: 'a', toId: 'b', text: line });
  tv.advance(24);
  assert.equal(tv.subtitle(), line);
  for (const view of [0, 1]) {
    assert.ok(tv.screenY(view, 1.6) > height * 0.05, 'head clears the top bar');
    assert.ok(tv.screenY(view, 0) < panelTop, 'feet clear the subtitle');
  }
});

test('the TV films a cigarette break, leaves for the rest of the office and comes back', t => {
  let at = null;
  const tv = openTv(t, { receptionist: { breakAt: () => at, smokingAt: () => at } });
  tv.advance(100);
  assert.notEqual(tv.subtitle(), text('tv-smoke'));
  at = new THREE.Vector3(5, 0, 5);
  const seen = Array.from({ length: 150 }, () => { tv.advance(10); return tv.subtitle() === text('tv-smoke'); });
  const from = seen.indexOf(true), left = seen.indexOf(false, from);
  assert.ok(from >= 0 && from < 12 && left - from >= 55, 'watched for about a minute');
  assert.ok(seen.indexOf(true, left) > left, 'and again later');
  at = null;
  tv.advance(700);
  assert.notEqual(tv.subtitle(), text('tv-smoke'), 'nobody smokes any more');
});

test('the TV leaves the tour at once to follow the receptionist out, and again on her way back', t => {
  let at = null, isSmoking = false;
  const tv = openTv(t, { receptionist: { breakAt: () => at, smokingAt: () => isSmoking ? at : null } });
  tv.advance(20);
  at = new THREE.Vector3(0, 0, 0);
  const middle = tv.target().clone();
  tv.advance(2);
  assert.equal(tv.subtitle(), text('tv-smoke'));
  at = new THREE.Vector3(20, 0, 0);
  tv.advance(20);
  assert.ok(tv.target().distanceTo(middle) > 10, 'the view goes with her');
  isSmoking = true;
  tv.advance(700);
  isSmoking = false;
  tv.advance(2);
  assert.equal(tv.subtitle(), text('tv-smoke'));
});

test('the camera leaves for the next shot once its pictures are ready, or after four seconds without them', t => {
  let isReady = false;
  const asked = [], backdrop = { expect(shot) { asked.push(shot); return isReady; } };
  const tv = openTv(t, { backdrop, away: 20 });
  const from = tv.target().clone();
  tv.advance(20);
  assert.ok(asked.length && asked.at(-1).density > 0, 'it asks for the pictures there');
  assert.deepEqual(tv.target().toArray(), from.toArray(), 'and stays meanwhile');
  isReady = true;
  tv.advance(1);
  assert.notDeepEqual(tv.target().toArray(), from.toArray());
  assert.equal(asked.at(-1), null, 'nothing more is awaited');
});

test('pictures that never come hold the camera four seconds at most', t => {
  const tv = openTv(t, { backdrop: { expect: () => false }, away: 20 }), from = tv.target().clone();
  tv.advance(35);
  assert.deepEqual(tv.target().toArray(), from.toArray());
  tv.advance(10);
  assert.notDeepEqual(tv.target().toArray(), from.toArray());
});

test('TvMode_AChessMatch_IsFilmedInTurnsWithTheTour_UntilItGoesQuiet', t => {
  let at = { x: 40, z: 40, text: 'Uno contro Due: 1. e4' };
  const tv = openTv(t, { chessNow: () => at });
  const seen = Array.from({ length: 150 }, () => { tv.advance(10); return tv.subtitle() === 'Uno contro Due: 1. e4'; });
  assert.ok(seen.includes(true) && seen.lastIndexOf(false) > seen.indexOf(true), 'the match, and the agents between');
  at = null;
  tv.advance(700);
  assert.ok(![text('tv-chess'), 'Uno contro Due: 1. e4'].includes(tv.subtitle()));
});

const placeAt = (title, x) => ({ title, target: new THREE.Vector3(x, 1, 0) });

/** What the screen says each second, one entry for every change. */
function captions(tv, seconds) {
  const seen = [];
  for (let i = 0; i < seconds; i++) {
    tv.advance(10);
    if (tv.subtitle() !== seen.at(-1)) seen.push(tv.subtitle());
  }
  return seen;
}

test('TvMode_TheNextStop_IsCutToWithADissolveNotFlownTo', t => {
  const tv = openTv(t, { hasAgents: false, isReduced: false, stops: ['A', 'B', 'C'].map((title, i) => placeAt(title, 30 * i)) });
  assert.deepEqual(captions(tv, 60), [null, 'A', 'B', 'C']);
  const [, ...cuts] = tv.zooms();
  assert.deepEqual(cuts, [[16, false], [16, false], [16, false]], 'each at its zoom step at once');
  assert.equal(tv.covers(), 3, 'the first one too: the whole office was on screen until then');
  assert.ok(tv.target().x > 55, 'and the camera is already there');
});

test('TvMode_ReducedMotion_CutsWithoutADissolve', t => {
  const tv = openTv(t, { hasAgents: false, stops: ['A', 'B'].map((title, i) => placeAt(title, 30 * i)) });
  captions(tv, 50);
  assert.equal(tv.covers(), 0);
});

test('TvMode_EveryThirdStop_IsFollowedByAWideShotWithoutCaption', t => {
  const tv = openTv(t, { hasAgents: false, isReduced: false, stops: ['A', 'B', 'C', 'D'].map((title, i) => placeAt(title, 30 * i)) });
  assert.deepEqual(captions(tv, 100), [null, 'A', 'B', 'C', null, 'D', 'A']);
  assert.deepEqual(tv.zooms().slice(1).map(([density]) => density), [16, 16, 16, 8, 16, 16]);
});

for (const [says, wideShots, centre] of [['Nothing', [], [20, 14]], ['APlace', [[4, 9]], [4, 9]]]) {
  test(`TvMode_AnOfficeThatSays${says}_ItsWideShotLooksAt_${centre}`, t => {
    setOffice({ ...EMPTY_OFFICE, tour: { ...EMPTY_OFFICE.tour, wideShots } });
    t.after(() => setOffice(EMPTY_OFFICE));
    const tv = openTv(t, { hasAgents: false, stops: ['A', 'B', 'C'].map((title, i) => placeAt(title, 30 * i)) });
    for (let i = 0; i < 1000 && tv.zooms().at(-1)?.[0] !== 8; i++) tv.advance(1);
    assert.ok(Math.hypot(tv.target().x - centre[0], tv.target().z - centre[1]) < 1);
  });
}

test('TvMode_ASubjectThatStands_IsFilmedOnAPanOfOneScreenPixelAFrame', t => {
  const tv = openTv(t, { hasAgents: false, isReduced: false, stops: [placeAt('A', 30)] });
  tv.advance(240);
  const from = tv.target().clone();
  tv.advance(10); // a second: 20 drawn frames
  const pixels = tv.target().distanceTo(from) * 3 * 16; // 3 device pixels to an art pixel in this mock
  assert.ok(Math.abs(pixels - TV_FPS) < 1.5, String(pixels));
});

test('TvMode_DriftAt_MovesOneScreenPixelEachDrawnFrameAtAnyZoom', () => {
  for (const pixelsPerMetre of [48, 96]) {
    for (const seconds of [0.5, 7, 14]) {
      const step = (driftAt(seconds + 1 / TV_FPS, pixelsPerMetre) - driftAt(seconds, pixelsPerMetre)) * pixelsPerMetre;
      assert.ok(Math.abs(step - 1) < 1e-9, `${pixelsPerMetre} ${seconds} ${step}`);
    }
  }
});

test('TvMode_DriftAt_GoesOneWayForAWholeStopThenBack', () => {
  const at = seconds => driftAt(seconds, 96);
  assert.ok(at(0) < 0 && at(14.5) > 0);
  assert.ok(Array.from({ length: 189 }, (_, i) => at(i / 10 + 0.1) > at(i / 10)).every(Boolean), 'one way for 15 s and the 4 s it may wait for the next pictures');
  assert.ok(at(21) < at(19), 'then back');
  assert.ok(Math.abs(at(0)) < 2 && Math.abs(at(0) - at(38)) < 1e-9, 'a pan of about 2 m either side, round again after 38 s');
});

test('TvMode_AnAgentOnTheMap_IsFilmedInTurnsWithTheTourUntilItIsGone', t => {
  let at = { ids: ['moka'], x: 70, z: 40, text: 'Moka' };
  const tv = openTv(t, { hasAgents: false, agentNow: () => at, stops: ['A', 'B'].map((title, i) => placeAt(title, 30 * i)) });
  const seen = captions(tv, 160);
  assert.ok(seen.includes('Moka'), 'the agent');
  assert.ok(seen.indexOf('A') >= 0 && seen.lastIndexOf('B') > seen.indexOf('Moka'), 'and the tour goes on in between, never replaced');
  at = null;
  tv.advance(700);
  assert.notEqual(tv.subtitle(), 'Moka');
});

/** How far the view goes in five seconds of filming an agent at one place. */
function movedFilmingAnAgent(t, isMoving) {
  const tv = openTv(t, { hasAgents: false, isReduced: false, agentNow: () => ({ ids: ['moka'], x: 70, z: 40, text: 'Moka', isMoving }) });
  tv.advance(240);
  const from = tv.target().clone();
  tv.advance(50);
  return tv.target().distanceTo(from);
}

test('TvMode_AnAgentThatStands_IsPannedOver', t => {
  assert.ok(movedFilmingAnAgent(t, false) > 0.5);
});

test('TvMode_AnAgentOnTheWay_IsFollowedWithoutAPanOfItsOwn', t => {
  assert.ok(movedFilmingAnAgent(t, true) < 0.05);
});

test('TvMode_TheFilmedAgentLeaves_TheViewStaysAndNeverFliesToAnother', t => {
  const places = { moka: 70, pixel: -70 };
  const agentNow = (ids = Object.keys(places).slice(0, 1)) => ids[0] in places ? { ids, x: places[ids[0]], z: 0, text: ids[0], isMoving: true } : null;
  const tv = openTv(t, { hasAgents: false, isReduced: false, agentNow, stops: [placeAt('A', 0)] });
  tv.advance(100);
  assert.equal(tv.subtitle(), 'moka');
  const from = tv.target().clone(), covers = tv.covers();
  delete places.moka;
  let farthest = 0;
  while (tv.covers() === covers) {
    tv.advance(1);
    if (tv.covers() === covers) farthest = Math.max(farthest, tv.target().distanceTo(from));
  }
  assert.ok(farthest < 1, `it only pans on until the cut: ${farthest}`);
});

test('TvMode_AnAgentStops_ThePanGoesOnFromWhereItRested', t => {
  let isMoving = true;
  const tv = openTv(t, { hasAgents: false, isReduced: false, agentNow: () => ({ ids: ['moka'], x: 70, z: 40, text: 'Moka', isMoving }) });
  tv.advance(240);
  isMoving = false;
  let from = tv.target().clone(), fastest = 0;
  for (let i = 0; i < 50; i++) {
    tv.advance(1);
    fastest = Math.max(fastest, tv.target().distanceTo(from) * 48); // screen pixels in a tenth of a second
    from = tv.target().clone();
  }
  assert.ok(fastest < TV_FPS / 10 + 0.1, String(fastest));
});

test('TvMode_TheNextShotsPictures_AreAskedForWhereItsPanBegins', t => {
  let isReady = false;
  const asked = [], backdrop = { expect(shot) { asked.push(shot); return isReady; } };
  const tv = openTv(t, { backdrop, hasAgents: false, isReduced: false, stops: [placeAt('A', 30)] });
  tv.advance(215);
  const { x } = asked.at(-1);
  isReady = true;
  tv.advance(1);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(tv.camera.quaternion);
  assert.ok(Math.abs(right.dot(tv.target()) - x) < 0.05, `${right.dot(tv.target())} ${x}`);
});

test('TvMode_ACutUnderTheStillScreen_KeepsTheCopyUpUntilTheNewViewIsDrawn', t => {
  const tv = openTv(t, { hasAgents: false, isReduced: false, stops: ['A', 'B'].map((title, i) => placeAt(title, 30 * i)) });
  tv.advance(300, false);
  assert.equal(tv.veilOpacity(), '1');
  tv.advance(1);
  assert.equal(tv.veilOpacity(), '0');
});
