// The cleaner is a person like the colleagues, in work clothes, with her cart: one skinned model, walking between the
// stops and standing at them. No creature.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Color, EventDispatcher, Scene } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { map, officeTime } from '../support/office.js';

globalThis.document = { hidden: false, createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
globalThis.window = { matchMedia: () => ({ matches: false }) };
const { installCharacters } = await import('../../src/viewer/characters.js');
const { setOrganicAssets } = await import('../../src/scene/organic.js');
const model = await new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(new URL('../../public/models/organico/person_ponytail.glb', import.meta.url))).buffer, '');

function view(time) {
  const viewer = { scene: new Scene(), events: new EventDispatcher() };
  const { cleaner } = installCharacters(viewer, structuredClone(map), { time });
  return { cleaner, frame: elapsed => viewer.events.dispatchEvent({ type: 'frame', elapsed }) };
}
const body = cleaner => cleaner.getObjectByName('cleaner-person');
const weights = cleaner => Object.fromEntries(Object.entries(cleaner.userData.human.actions).map(([name, action]) => [name, action.getEffectiveWeight()]));

test('Cleaner_WithTheModel_IsOneSkinnedPersonWithWorkClothesAndACart', () => {
  setOrganicAssets({ parts: {}, people: { person_ponytail: model } });
  const { cleaner, frame } = view(officeTime('07:35', '2026-12-08'));
  frame(1);
  assert.ok(cleaner.visible && cleaner.getObjectByName('cart'));
  const skinned = [];
  cleaner.traverse(part => { if (part.isSkinnedMesh) skinned.push(part); });
  assert.equal(skinned.length, 1);
  const colours = new Set();
  const { color } = skinned[0].geometry.attributes;
  for (let i = 0; i < color.count; i++) colours.add(new Color().fromBufferAttribute(color, i).getHexString());
  assert.ok(colours.has(new Color('#98cee2').getHexString()), 'blue work shirt');
  assert.ok(colours.has(new Color('#394552').getHexString()), 'dark work trousers');
  assert.ok(!colours.has(new Color('#b7664a').getHexString()), 'not the model\'s own top');
});

test('Cleaner_Walking_PlaysTheWalkClipAndAtAStopTheIdleOne', () => {
  setOrganicAssets({ parts: {}, people: { person_ponytail: model } });
  const { cleaner, frame } = view(officeTime('07:30', '2026-12-08'));
  let isWalking = false, isStanding = false;
  for (let elapsed = 0; elapsed < 200 && !(isWalking && isStanding); elapsed += 0.5) {
    frame(elapsed);
    if (!cleaner.visible) continue;
    const { walk, idle } = weights(cleaner);
    if (cleaner.userData.activity === 'walking' && walk > 0.99) isWalking = true;
    if (cleaner.userData.activity === 'paused' && idle > 0.99) isStanding = true;
  }
  assert.ok(isWalking, 'walks on the walk clip');
  assert.ok(isStanding, 'stands on the idle clip');
});

test('Cleaner_WithoutTheModel_IsOnlyHerCart', () => {
  setOrganicAssets(null);
  const { cleaner, frame } = view(officeTime('07:35', '2026-12-08'));
  frame(1);
  assert.ok(cleaner.getObjectByName('cart'));
  assert.equal(body(cleaner), undefined);
});
