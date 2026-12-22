import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptTvStats, tvStatsError, tvStatsLine } from '../../server/tv-stats.js';
import { createGpuTimer, createTvStats, summarizeFrames } from '../../src/viewer/tv-stats.js';
import { TV_FPS } from '../../src/viewer/tv-pace.js';

const report = { fps: 29.8, p95Ms: 36.2, width: 1920, height: 1080, pixelRatio: 1 };

test('SummarizeFrames_SteadyThirtyFps_ReportsMeanFpsAndP95', () => {
  assert.deepEqual(summarizeFrames(Array(60).fill(1000 / 30)), { fps: 30, p95Ms: 33.3 });
});

test('SummarizeFrames_OneSlowFrameInTwenty_P95IsTheNinetyFifthRank', () => {
  const times = [...Array(19).fill(16), 100];
  assert.equal(summarizeFrames(times).p95Ms, 16);
  assert.equal(summarizeFrames([...times, 100]).p95Ms, 100);
});

test('SummarizeFrames_NoFrames_ReturnsNull', () => {
  assert.equal(summarizeFrames([]), null);
});

test('TvStats_Flush_SendsFramesWithTheResolutionAndStartsAgain', () => {
  const sent = [];
  const stats = createTvStats({ resolution: () => ({ width: 1920, height: 1080, pixelRatio: 2 }), send: body => sent.push(body) });
  for (let i = 0; i <= 30; i++) stats.frame(i / 30);
  stats.flush();
  assert.deepEqual(sent, [{ fps: 30, p95Ms: 33.3, width: 1920, height: 1080, pixelRatio: 2 }]);
  stats.flush();
  assert.equal(sent.length, 1, 'nothing to say without frames');
});

test('TvStats_IdleGap_IsNotAFrameTime', () => {
  const sent = [];
  const stats = createTvStats({ resolution: () => ({ width: 1, height: 1, pixelRatio: 1 }), send: body => sent.push(body) });
  for (const at of [0, 0.05, 0.1]) stats.frame(at);
  stats.idle();
  for (const at of [600, 600.05]) stats.frame(at);
  stats.flush();
  assert.deepEqual([sent[0].fps, sent[0].p95Ms], [20, 50]);
});

test('TvStats_SlowLiveFrame_IsCountedEvenOverASecond', () => {
  const sent = [];
  const stats = createTvStats({ resolution: () => ({ width: 1, height: 1, pixelRatio: 1 }), send: body => sent.push(body) });
  for (const at of [0, 0.1, 2.1, 2.2]) stats.frame(at);
  stats.flush();
  assert.deepEqual([sent[0].fps, sent[0].p95Ms], [1.4, 2000]);
});

test('TvStatsError_ValidReport_IsAccepted', () => {
  assert.equal(tvStatsError(report), null);
});

test('TvStatsError_OutOfRangeMissingOrExtraFields_AreRefused', () => {
  for (const change of [
    { fps: -1 }, { fps: 1001 }, { fps: '30' }, { fps: NaN }, { p95Ms: 60001 }, { p95Ms: null },
    { width: 0 }, { width: 1920.5 }, { height: 32769 }, { pixelRatio: 0 }, { pixelRatio: 33 },
    { extra: 1 }, { fps: undefined }
  ]) assert.notEqual(tvStatsError({ ...report, ...change }), null, JSON.stringify(change));
  for (const body of [null, [], 'x', 3]) assert.notEqual(tvStatsError(body), null);
});

test('AcceptTvStats_SignedInValidReport_LogsOneLine', () => {
  const lines = [];
  assert.equal(acceptTvStats({ agentId: 'a' }, report, line => lines.push(line)), null);
  assert.deepEqual(lines, ['tv frame stats: 29.8 fps, p95 36.2 ms, buffer 1920x1080 at pixel ratio 1']);
  assert.equal(tvStatsLine(report), lines[0]);
});

test('AcceptTvStats_NoSession_Is401AndLogsNothing', () => {
  const lines = [];
  assert.deepEqual(acceptTvStats(undefined, report, line => lines.push(line)), { status: 401, error: 'sign-in required' });
  assert.deepEqual(lines, []);
});

test('AcceptTvStats_InvalidReport_Is400AndLogsNothing', () => {
  const lines = [];
  assert.equal(acceptTvStats({ agentId: 'a' }, { ...report, fps: -1 }, line => lines.push(line)).status, 400);
  assert.deepEqual(lines, []);
});

test('TvStats_WorkOfEachFrame_IsReportedAsAMeanAndLogged', () => {
  const sent = [];
  const stats = createTvStats({ resolution: () => ({ width: 1, height: 1, pixelRatio: 1 }), send: body => sent.push(body) });
  for (const [at, work] of [[0, 10], [0.1, 20], [0.2, 30]]) stats.frame(at, work);
  stats.flush();
  assert.equal(sent[0].workMs, 20);
  assert.equal(tvStatsError(sent[0]), null);
  assert.match(tvStatsLine(sent[0]), /p95 100 ms, work 20 ms \(p95 30 ms\), buffer 1x1/);
  assert.notEqual(tvStatsError({ ...report, workMs: -1 }), null);
});

test('TvStats_PartsAndClock_AreReportedAsMeansAndLogged', () => {
  const sent = [];
  const stats = createTvStats({ resolution: () => ({ width: 1, height: 1, pixelRatio: 1 }), send: body => sent.push(body) });
  const parts = ms => ({ logicMs: ms, stepsMs: 1, roofMs: 0, picturesMs: 1, colourMs: 2 * ms, normalsMs: 3 });
  stats.frame(0, 10, parts(2));
  stats.frame(0.1, 20, parts(4));
  stats.flush();
  const report = { ...sent[0], sentAt: 5_000 };
  assert.equal(tvStatsError(report), null);
  assert.match(tvStatsLine(report, 3_500), /work 15 ms \(p95 20 ms\) \(logic 3, of it steps 1 and roof 0, pictures 1, colour 6, normals 3\), buffer 1x1 at pixel ratio 1, clock 1\.5 s off$/);
  for (const change of [{ logicMs: -1 }, { sentAt: 'now' }]) assert.notEqual(tvStatsError({ ...report, ...change }), null);
});

test('TvStats_Memory_IsLoggedWhenTheBrowserTellsIt', () => {
  const report = { fps: 25, p95Ms: 50, width: 1, height: 1, pixelRatio: 1, heapMb: 120, tilesMb: 88 };
  assert.equal(tvStatsError(report), null);
  assert.match(tvStatsLine(report), /pixel ratio 1, memory 120 MB of page and 88 MB of pictures$/);
  assert.notEqual(tvStatsError({ ...report, heapMb: -1 }), null);
});

const REFRESH_MS = 1000 / 60;
const FRAME_REFRESHES = Math.round(60 / TV_FPS);
const quietStats = send => createTvStats({ resolution: () => ({ width: 1, height: 1, pixelRatio: 1 }), send });

test('TvStats_GapsOfTheIntendedRefreshCount_AreReportedAsAShareOfTheAnimationFramesOwnTime', () => {
  const sent = [];
  const stats = quietStats(body => sent.push(body));
  const gapsInRefreshes = [FRAME_REFRESHES, FRAME_REFRESHES, FRAME_REFRESHES, FRAME_REFRESHES + 1];
  let time = 1000;
  stats.frame(time / 1000, 1, {}, time);
  for (const refreshes of gapsInRefreshes) stats.frame((time += refreshes * REFRESH_MS + 1.2) / 1000, 1, {}, time); // vsync jitter stays inside the rounding
  stats.flush();
  assert.equal(sent[0].evenGapPct, 75);
  assert.equal(tvStatsError(sent[0]), null);
});

test('TvStats_AFiftyHertzTv_HasEvenGapsToo', () => {
  const sent = [];
  const stats = quietStats(body => sent.push(body));
  let time = 0;
  stats.frame(0, 1, {}, 0);
  for (const refreshes of [3, 3, 4, 3, 3]) stats.frame((time += refreshes * 20) / 1000, 1, {}, time);
  stats.flush();
  assert.equal(sent[0].evenGapPct, 80);
});

test('TvStats_IdleGap_IsNotCountedAsAnUnevenGap', () => {
  const sent = [];
  const stats = quietStats(body => sent.push(body));
  stats.frame(0, 1, {}, 0);
  stats.frame(FRAME_REFRESHES * REFRESH_MS / 1000, 1, {}, FRAME_REFRESHES * REFRESH_MS);
  stats.idle();
  stats.frame(600, 1, {}, 600_000);
  stats.flush();
  assert.equal(sent[0].evenGapPct, 100);
});

test('TvStats_FramesWithoutAnimationFrameTime_ReportNoShare', () => {
  const sent = [];
  const stats = quietStats(body => sent.push(body));
  stats.frame(0, 1);
  stats.frame(0.05, 1);
  stats.flush();
  assert.equal('evenGapPct' in sent[0], false);
});

test('TvStats_WorkOfEachFrame_ReportsItsNinetyFifthPercentile', () => {
  const sent = [];
  const stats = quietStats(body => sent.push(body));
  [...Array(19).fill(10), 90].forEach((work, i) => stats.frame(i, work));
  stats.flush();
  assert.deepEqual([sent[0].workMs, sent[0].workP95Ms], [14, 10]);
});

test('TvStats_GpuTime_IsReportedWhenTheTimerHasASample', () => {
  const sent = [];
  const stats = createTvStats({ resolution: () => ({ width: 1, height: 1, pixelRatio: 1 }), gpuMs: () => 31.4, send: body => sent.push(body) });
  stats.frame(0, 1);
  stats.frame(1, 1);
  stats.flush();
  assert.equal(sent[0].gpuMs, 31.4);
  assert.match(tvStatsLine(sent[0]), /graphics 31\.4 ms/);
});

function fakeGl() {
  const calls = [];
  let isSignalled = false;
  return {
    calls,
    SYNC_GPU_COMMANDS_COMPLETE: 'complete', SYNC_STATUS: 'status', SIGNALED: 'signaled',
    signal() { isSignalled = true; },
    fenceSync: (...args) => (calls.push(['fence', ...args]), { id: calls.length }),
    flush: () => calls.push(['flush']),
    getSyncParameter: () => (calls.push(['status']), isSignalled ? 'signaled' : 'unsignaled'),
    deleteSync: () => { calls.push(['delete']); isSignalled = false; }
  };
}

test('GpuTimer_FenceSignalledLater_ReportsTheMedianWaitAndDeletesTheFence', () => {
  const gl = fakeGl();
  const timer = createGpuTimer(gl);
  assert.equal(timer.take(), undefined, 'no sample, no number');
  for (const [issuedAt, signalledAt] of [[0, 30], [1000, 1050], [2000, 2040]]) {
    timer.issue(issuedAt);
    timer.poll(issuedAt + 10);
    gl.signal();
    timer.poll(signalledAt);
  }
  assert.equal(timer.take(), 40);
  assert.equal(gl.calls.filter(([name]) => name === 'delete').length, 3);
  assert.equal(timer.take(), undefined, 'taken samples start again');
});

test('GpuTimer_OnePendingFenceOrARecentOne_BlocksANewFence', () => {
  const gl = fakeGl();
  const timer = createGpuTimer(gl);
  const fences = () => gl.calls.filter(([name]) => name === 'fence').length;
  timer.issue(0);
  timer.issue(5000);
  assert.equal(fences(), 1, 'never queues behind one that has not signalled');
  gl.signal();
  timer.poll(5010);
  timer.issue(5100);
  assert.equal(fences(), 2);
  gl.signal();
  timer.poll(5110);
  timer.issue(5600);
  assert.equal(fences(), 2, 'about once a second');
  timer.issue(6100);
  assert.equal(fences(), 3);
});

test('GpuTimer_AFenceThatNeverAnswers_IsGivenUpWithoutASample', () => {
  const gl = fakeGl(); // as after a lost graphics context, or behind a hidden page
  const timer = createGpuTimer(gl);
  timer.issue(0);
  timer.poll(6000);
  assert.equal(gl.calls.at(-1)[0], 'delete');
  assert.equal(timer.take(), undefined);
  timer.issue(6001);
  gl.signal();
  timer.poll(6031);
  assert.equal(timer.take(), 30, 'and the next one is measured');
});

test('GpuTimer_PollWithoutAFence_AsksTheGraphicsChipNothing', () => {
  const gl = fakeGl();
  createGpuTimer(gl).poll(10);
  assert.deepEqual(gl.calls, []);
});

test('TvStatsError_ReportFromAPageOneReleaseOld_IsAcceptedAndNewFieldsAreChecked', () => {
  const old = { fps: 25, p95Ms: 50, workMs: 22, logicMs: 5, stepsMs: 3, roofMs: 0, picturesMs: 4, colourMs: 9, normalsMs: 7, heapMb: 100, tilesMb: 80, sentAt: 1, width: 639, height: 336, pixelRatio: 1 };
  assert.equal(tvStatsError(old), null);
  const current = { ...old, workP95Ms: 40, evenGapPct: 72, gpuMs: 31 };
  assert.equal(tvStatsError(current), null);
  assert.match(tvStatsLine(current, 1), /work 22 ms \(p95 40 ms\) \(logic 5.*normals 7\), 72% even gaps, graphics 31 ms, buffer 639x336/);
  for (const change of [{ workP95Ms: -1 }, { evenGapPct: 101 }, { evenGapPct: -1 }, { gpuMs: -1 }, { gpuMs: '3' }]) assert.notEqual(tvStatsError({ ...current, ...change }), null, JSON.stringify(change));
});
