import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createTvPace, QUIET_MS, STILL_MS, TV_FPS } from '../../src/viewer/tv-pace.js';
import { installTvLight } from '../../src/viewer/tv-light.js';

const REFRESH_MS = 1000 / 60;

/** Runs a 60 Hz display for `ms` and counts what the pace asked for. */
function run(pace, from, ms, onTick = () => {}) {
  const counts = { draw: 0, update: 0, skip: 0 };
  for (let time = from; time < from + ms; time += REFRESH_MS) {
    const frame = pace.tick(time);
    counts[frame]++;
    onTick(time, frame);
  }
  return counts;
}

test('TvPace_LiveOnA60HzDisplay_DrawsTwentyFramesASecond', () => {
  const seconds = 10;
  const { draw } = run(createTvPace(), 0, seconds * 1000);
  assert.ok(Math.abs(draw - TV_FPS * seconds) <= 1, String(draw));
});

test('TvPace_NoConversationForTheQuietTime_DrawsNothingMoreDuringTheStillScreen', () => {
  const pace = createTvPace();
  run(pace, 0, QUIET_MS + 1000);
  assert.equal(pace.phase, 'still');
  const counts = run(pace, QUIET_MS + 1000, STILL_MS - 2000);
  assert.equal(counts.draw, 0);
  assert.ok(counts.update > 0, 'the office goes on, so a conversation can start');
});

test('TvPace_ConversationDuringTheStillScreen_DrawsAgainAtOnceThenGoesLive', () => {
  const pace = createTvPace();
  run(pace, 0, QUIET_MS + 1000);
  pace.activity();
  assert.equal(pace.phase, 'waking');
  assert.equal(run(pace, QUIET_MS + 1000, 100).draw > 0, true);
  run(pace, QUIET_MS + 1100, 2000);
  assert.equal(pace.phase, 'live');
});

test('TvPace_FirstFrameComesLate_TheQuietTimeStartsThere', () => {
  const pace = createTvPace();
  pace.tick(QUIET_MS + 30_000);
  assert.equal(pace.phase, 'live');
});

test('TvPace_StillIntervalOver_ReturnsToLiveByItself', () => {
  const pace = createTvPace();
  run(pace, 0, QUIET_MS + STILL_MS + 3000);
  assert.equal(pace.phase, 'live');
});

test('TvPace_ConversationEvents_KeepTheViewLive', () => {
  const pace = createTvPace();
  for (let at = 0; at < 3 * QUIET_MS; at += QUIET_MS / 2) {
    pace.tick(at);
    pace.activity();
    run(pace, at, QUIET_MS / 2);
    assert.equal(pace.phase, 'live');
  }
});

function openLight(t, options = { quietMs: 1000, stillMs: 5000 }) {
  const events = new THREE.EventDispatcher();
  const viewer = { events: new THREE.EventDispatcher(), setFramePace(gate) { this.gate = gate; } };
  const shown = [];
  const still = { show: info => shown.push(['show', info]), refresh: info => shown.push(['refresh', info]), hide: () => shown.push(['hide']), remove() {} };
  const agents = { events, list: () => [{ name: 'Moka' }, { name: 'Pixel' }] };
  globalThis.window = new EventTarget();
  const light = installTvLight(viewer, agents, { ...options, still });
  t.after(() => { light.stop(); delete globalThis.window; });
  return { viewer, events, shown, send: event => events.dispatchEvent(event) };
}

test('TvLight_StillScreen_RendersNoFrameAndNamesWhoIsConnected', t => {
  const { viewer, shown } = openLight(t);
  const draws = run({ tick: viewer.gate }, 0, 1500);
  assert.ok(draws.draw > 0);
  const during = run({ tick: viewer.gate }, 1500, 3000);
  assert.equal(during.draw, 0);
  assert.deepEqual(shown.find(([kind]) => kind === 'show')[1].names, ['Moka', 'Pixel']);
});

test('TvLight_CreaturesOnTheMap_AreNamedOnTheStillScreenToo', t => {
  const { viewer, shown } = openLight(t, { quietMs: 1000, stillMs: 5000, namesNow: () => ['Nova'] });
  run({ tick: viewer.gate }, 0, 3000);
  assert.deepEqual(shown.find(([kind]) => kind === 'show')[1].names, ['Moka', 'Pixel', 'Nova']);
});

test('TvLight_ConversationStarts_EndsTheStillScreenAndDrawsAgain', t => {
  const { viewer, shown, send } = openLight(t);
  run({ tick: viewer.gate }, 0, 2000);
  send({ type: 'meetstart', aId: 'a', bId: 'b' });
  assert.ok(run({ tick: viewer.gate }, 2000, 200).draw > 0);
  run({ tick: viewer.gate }, 2200, 1000);
  assert.equal(shown.at(-1)[0], 'hide');
});

test('TvLight_StillScreenStarts_TellsTheViewerOnceItIsIdle', t => {
  const { viewer } = openLight(t);
  let idled = 0;
  viewer.events.addEventListener('tvidle', () => idled++);
  for (let at = 0; at <= 3000; at += 100) viewer.gate(at);
  assert.equal(idled, 1);
});

test('TvLight_SomethingWorthWatchingGoesOn_NoStillScreenUntilItIsOver', t => {
  let isBusy = true;
  const { viewer, shown } = openLight(t, { quietMs: 1000, stillMs: 5000, isBusy: () => isBusy });
  run({ tick: viewer.gate }, 0, 5000);
  assert.deepEqual(shown, []);
  isBusy = false;
  run({ tick: viewer.gate }, 5000, 2000);
  assert.equal(shown[0][0], 'show');
});
