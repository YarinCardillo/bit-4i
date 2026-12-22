import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { haloSources, flicker, MAX_HALOS } from '../../src/viewer/halos.js';

const block = (kind, at) => ({ userData: { kind }, updateMatrixWorld() {}, localToWorld(v) { return v.add(new Vector3(...at)); } });

test('halos: lit screens glow only while the screens are on, exterior lamps always, other blocks never', () => {
  const blocks = [block('monitor', [1, 0.75, 2]), block('laptop', [3, 0.75, 4]), block('chair', [0, 0, 0])];
  const on = haloSources({ blocks, lampLights: [[5, 2.8, 6]], screensOn: true });
  assert.equal(on.length, 3);
  assert.deepEqual(on.map(s => s.y), [1.08, 0.89, 2.8]);
  const off = haloSources({ blocks, lampLights: [[5, 2.8, 6]], screensOn: false });
  assert.equal(off.length, 1);
  assert.equal(off[0].y, 2.8, 'an exterior glow stays centred on the rendered shade');
  assert.ok(off[0].radius < 0.5, 'the bloom stays near the lamp head');
  assert.equal(off[0].x, 5);
});

test('halos: the list never exceeds the capacity of the instanced mesh', () => {
  const blocks = Array.from({ length: MAX_HALOS + 20 }, () => block('monitor', [0, 0, 0]));
  assert.equal(haloSources({ blocks, lampLights: [], screensOn: true }).length, MAX_HALOS);
});

test('flicker: slow, bounded, different per light, and exactly 1 when motion is reduced', () => {
  for (let t = 0; t < 20; t += 0.1) {
    const v = flicker(t, 0.3, 0.06);
    assert.ok(v >= 0.94 - 1e-9 && v <= 1.06 + 1e-9);
  }
  assert.notEqual(flicker(1, 0.1, 0.06), flicker(1, 0.6, 0.06));
  assert.equal(flicker(1.234, 0.3, 0.06, true), 1);
  assert.ok(Math.abs(flicker(0.1, 0.3, 0.06) - flicker(0, 0.3, 0.06)) < 0.03, 'it drifts, it does not jump');
});

test('halos: each lamp tone shares the small head glow', () => {
  const [warm, amber, cool] = haloSources({ blocks: [], lampLights: [[0, 1.6, 0, 'warm'], [3, 0.8, 0, 'amber'], [6, 1.6, 0, 'cool']], screensOn: false });
  assert.ok(warm.radius === amber.radius && amber.radius === cool.radius, 'same size for all');
  assert.ok(cool.alpha < warm.alpha && cool.alpha > 0.5 * warm.alpha, 'cool is moderate, not faint');
  assert.ok(cool.color.b > cool.color.r, 'cool is bluish');
  assert.ok(amber.color.g >= 0.55 * amber.color.r, 'amber is golden');
  assert.ok(warm.color.g >= 0.55 * warm.color.r, 'warm is golden');
});

test('halos: with a list of monitors only those screens glow', () => {
  const named = (id, at) => ({ userData: { kind: 'monitor', id }, updateMatrixWorld() {}, localToWorld(v) { return v.add(new Vector3(...at)); } });
  const blocks = [named('a', [1, 0.75, 2]), named('b', [3, 0.75, 4])];
  const lit = haloSources({ blocks, lampLights: [], screensOn: true, monitors: new Set(['b']) });
  assert.deepEqual(lit.map(s => s.x), [3]);
});
