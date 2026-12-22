import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTvVeil } from '../../src/viewer/tv-veil.js';

function openVeil(t) {
  const placed = [];
  const still = { style: {}, listeners: {}, addEventListener(type, listener) { this.listeners[type] = listener; }, remove() { placed.push('removed'); } };
  globalThis.document = { createElement: tag => (placed.push(tag), still) };
  t.after(() => { delete globalThis.document; });
  const pixelArt = { backdrop: { isAwaited: false }, copyTo: target => placed.push(['copied', target === still]) };
  const canvas = { after: element => placed.push(['after', element === still]) };
  return { veil: createTvVeil(pixelArt, canvas), still, pixelArt, placed };
}

test('TvVeil_Cover_LaysACopyOfTheLastFrameOverTheCanvas', t => {
  const { veil, still, placed } = openVeil(t);
  veil.cover();
  assert.deepEqual(placed, ['canvas', ['copied', true], ['after', true]]);
  assert.deepEqual([still.id, still.style.opacity, still.style.transition], ['tv-veil', '1', 'none']);
});

test('TvVeil_NewViewDrawn_FadesTheCopyOutOnceAndRemovesItWhenDone', t => {
  const { veil, still, placed } = openVeil(t);
  veil.cover();
  veil.step();
  assert.deepEqual([still.style.opacity, still.style.transition], ['0', 'opacity 500ms linear']);
  still.style.opacity = '0.5';
  veil.step();
  assert.equal(still.style.opacity, '0.5', 'the fade is started once');
  still.listeners.transitionend();
  assert.equal(placed.at(-1), 'removed');
});

test('TvVeil_PicturesStillLoading_KeepsTheCopyUp', t => {
  const { veil, still, pixelArt } = openVeil(t);
  veil.cover();
  pixelArt.backdrop.isAwaited = true;
  veil.step();
  assert.equal(still.style.opacity, '1');
  pixelArt.backdrop = null; // the live office has no pictures to wait for
  veil.step();
  assert.equal(still.style.opacity, '0');
});

test('TvVeil_CoverDuringAFade_StartsOverAtFullOpacity', t => {
  const { veil, still } = openVeil(t);
  veil.cover();
  veil.step();
  veil.cover();
  assert.deepEqual([still.style.opacity, still.style.transition], ['1', 'none']);
});

test('TvVeil_CoverAndStepInOneFrame_IsSeenOpaqueBeforeItFades', t => {
  const { veil, still } = openVeil(t);
  const seen = [];
  Object.defineProperty(still, 'offsetWidth', { get: () => { seen.push(still.style.opacity); return 1; } });
  veil.cover();
  veil.step();
  assert.deepEqual(seen, ['1'], 'the browser has to work the opaque style out, or nothing fades');
});

test('TvVeil_StepWithoutACover_DoesNothing', t => {
  const { veil, placed } = openVeil(t);
  veil.step();
  veil.remove();
  assert.deepEqual(placed, []);
});
