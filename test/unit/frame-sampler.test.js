import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFrameSampler } from '../../src/viewer/frame-sampler.js';

function rig() {
  const info = { programs: [], memory: { textures: 0, geometries: 0 } };
  let modelLoads = 0;
  const sampler = createFrameSampler(info, () => modelLoads);
  return { info, sampler, completeModel() { modelLoads++; } };
}

test('warmup and hidden gaps do not count toward session time or draw calls', () => {
  const { sampler } = rig();
  for (let time = 10; time <= 2010; time += 20) sampler.frame(time, 90);
  assert.equal(sampler.snapshot().seconds, 0);
  for (let time = 2030; time <= 3010; time += 20) sampler.frame(time, 7);
  sampler.pause();
  sampler.frame(20000, 99);
  sampler.frame(20020, 4);
  assert.deepEqual(sampler.snapshot(), {
    seconds: 1.02, fps: 50, avgFps: 50, lowFps: 50, minFps: 50,
    frameMs: 20, peakFrameMs: 20, drawCalls: 4, maxDrawCalls: 7,
    stalls: [], stallCounts: { compile: 0, load: 0, model: 0, other: 0, screen: 0, canvas: 0 }
  });
});

test('the 99th percentile uses the newest 600 frames while the average spans the session', () => {
  const { sampler } = rig();
  let time = 2000;
  sampler.frame(time, 0);
  function frames(count, ms) {
    for (let i = 0; i < count; i++) sampler.frame(time += ms, 5);
  }
  frames(600, 40);
  frames(593, 10);
  assert.equal(sampler.snapshot().lowFps, 25);
  frames(1, 10);
  assert.equal(sampler.snapshot().lowFps, 100);
  assert.equal(sampler.snapshot().avgFps, 1194 * 1000 / 29940);
  assert.equal(sampler.snapshot().minFps, 25);
});

test('minimum includes sliding one-second windows that straddle second boundaries', () => {
  const { sampler } = rig();
  for (let time = 2000; time <= 2500; time += 10) sampler.frame(time, 1);
  for (let time = 2600; time <= 3500; time += 100) sampler.frame(time, 1);
  for (let time = 3510; time <= 4000; time += 10) sampler.frame(time, 1);
  assert.equal(sampler.snapshot().minFps, 10);
  sampler.frame(5100, 1);
  assert.equal(sampler.snapshot().minFps, 0);
});

test('frame peaks expire after two seconds and are cleared when the viewer is hidden', () => {
  const { sampler } = rig();
  sampler.frame(2000, 1);
  sampler.frame(2500, 1);
  for (let time = 2590; time <= 4480; time += 90) sampler.frame(time, 1);
  sampler.frame(4500, 1);
  assert.equal(sampler.snapshot().peakFrameMs, 500);
  sampler.frame(4510, 1);
  assert.equal(sampler.snapshot().peakFrameMs, 90);
  sampler.pause();
  sampler.frame(7000, 1);
  assert.equal(sampler.snapshot().peakFrameMs, 0);
});

test('a late frame attributes its interval to the work submitted by the preceding frame', () => {
  const { sampler, info, completeModel } = rig();
  sampler.frame(100, 1);
  info.programs.push({});
  info.memory.textures++;
  completeModel();
  sampler.frame(160, 1);
  info.memory.textures++;
  completeModel();
  sampler.frame(240, 1);
  info.memory.geometries++;
  sampler.frame(330, 1);
  completeModel();
  sampler.frame(430, 1);
  info.programs.length = 0;
  sampler.frame(550, 1);
  info.memory.textures++;
  completeModel();
  sampler.frame(600, 1);
  sampler.frame(660, 1);
  const { stalls, stallCounts, avgFps } = sampler.snapshot();
  assert.deepEqual(stalls, [
    { ms: 60, cause: 'other', atSeconds: 0.06 },
    { ms: 80, cause: 'compile', atSeconds: 0.14 },
    { ms: 90, cause: 'load', atSeconds: 0.23 },
    { ms: 100, cause: 'load', atSeconds: 0.33 },
    { ms: 120, cause: 'model', atSeconds: 0.45 },
    { ms: 60, cause: 'load', atSeconds: 0.56 }
  ]);
  assert.deepEqual(stallCounts, { compile: 1, load: 3, model: 1, other: 1, screen: 0, canvas: 0 });
  assert.equal(avgFps, 0);
});

test('film and canvas work are attributed even when renderer counters do not change', () => {
  const { sampler } = rig();
  sampler.frame(2000, 5, { isScreen: true });
  sampler.frame(2060, 5, { isCanvas: true });
  sampler.frame(2140, 5);
  sampler.frame(2210, 5);
  assert.deepEqual(sampler.snapshot().stalls.map(({ cause }) => cause), ['screen', 'canvas', 'other']);
});

test('the ten most recent stalls are kept and cause counts include earlier stalls', () => {
  const { sampler } = rig();
  sampler.frame(2000, 1);
  for (let ms = 100; ms <= 1200; ms += 100) sampler.frame(2000 + ms, 1);
  const { stalls, stallCounts } = sampler.snapshot();
  assert.equal(stallCounts.other, 12);
  assert.equal(stalls.length, 10);
  assert.equal(stalls[0].atSeconds, 0.3);
  assert.equal(stalls.at(-1).atSeconds, 1.2);
});

test('reset clears the foreground session and starts a fresh interval and resource baseline', () => {
  const { sampler, info, completeModel } = rig();
  const empty = sampler.snapshot();
  sampler.frame(2000, 5);
  sampler.frame(3100, 10);
  sampler.reset();
  assert.deepEqual(sampler.snapshot(), empty);
  info.memory.geometries++;
  completeModel();
  sampler.frame(6000, 12);
  assert.deepEqual(sampler.snapshot(), empty);
  sampler.frame(6080, 3);
  assert.deepEqual(sampler.snapshot().stalls, [{ ms: 80, cause: 'other', atSeconds: 0.08 }]);
  assert.equal(sampler.snapshot().maxDrawCalls, 3);
  assert.equal(sampler.snapshot().seconds, 0.08);
});
