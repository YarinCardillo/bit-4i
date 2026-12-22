import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Scene, EventDispatcher } from 'three';
import { office, map, officeTime } from '../support/office.js';

const { stops: places, cleaner, drone: { loops } } = office.people;
const routes = { stops: places, ...cleaner, loops };

async function characterView(t) {
  const preference = { matches: false };
  globalThis.window = { matchMedia: () => preference };
  globalThis.document = { hidden: false, createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const { installCharacters } = await import('../../src/viewer/characters.js');
  const viewer = { scene: new Scene(), events: new EventDispatcher() };
  const layout = structuredClone(map), time = officeTime('10:00:00', '2026-12-08');
  const groups = installCharacters(viewer, layout, { time });
  const frame = elapsed => viewer.events.dispatchEvent({ type: 'frame', elapsed });
  return { ...groups, layout, preference, frame };
}

test('the pinned clock moves figures, limits turns and catches up after a hidden frame', async t => {
  const { cleaner, drone, frame } = await characterView(t);
  frame(2);
  assert.equal(cleaner.visible, false);
  assert.equal(drone.userData.activity, 'flying');
  const before = drone.position.clone();
  drone.rotation.y += Math.PI;
  const heading = drone.rotation.y;
  frame(2.1);
  assert.ok(drone.position.distanceTo(before) > 0);
  assert.ok(Math.abs(drone.rotation.y - heading) <= 2 * Math.PI * 0.1 + 1e-8);
  globalThis.document.hidden = true;
  const hidden = drone.position.clone();
  frame(15);
  assert.ok(drone.position.equals(hidden));
  globalThis.document.hidden = false;
  frame(16);
  assert.ok(!drone.position.equals(hidden));
});

test('the drone advances on every flight frame without a jump at 60 fps', async t => {
  const { drone, frame } = await characterView(t);
  frame(0);
  for (let tick = 1; tick <= 60 * 60; tick++) {
    const previous = drone.position.clone();
    frame(tick / 60);
    if (drone.userData.activity === 'docked') break;
    const displacement = drone.position.distanceTo(previous);
    assert.ok(displacement > 0, `held at frame ${tick}`);
    assert.ok(displacement < 0.035, `moved ${displacement} m at frame ${tick}`);
  }
  assert.equal(drone.userData.activity, 'docked');
});

test('reduced motion uses stops and docking follows the edited reception counter', async t => {
  const { cleaner, drone, mapChanged, layout, preference, frame } = await characterView(t);
  preference.matches = true;
  frame(17);
  assert.equal(drone.userData.activity, 'docked');
  const dock = drone.position.clone();
  frame(18);
  assert.ok(drone.position.equals(dock));
  const counter = layout.zones.flatMap(zone => zone.blocks).find(block => block.id === routes.stops.dock.block);
  counter.pos[0] += 0.5;
  mapChanged(layout);
  frame(19);
  assert.equal(drone.position.x, dock.x + 0.5);
  frame(8.5 * 3600);
  assert.equal(cleaner.visible, true);
  assert.ok(cleaner.getObjectByName('cart'));
  assert.equal(cleaner.getObjectByName('cart').position.z, 0.55);
});
