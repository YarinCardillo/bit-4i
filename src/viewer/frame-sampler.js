import { SESSION_STALL_LIMIT, STALL_CAUSES, STALL_THRESHOLD_MS } from '../shared/perf.js';

const WARMUP_MS = 2000;
const WINDOW_MS = 1000;
const PEAK_WINDOW_MS = 2000;
const RECENT_FRAMES = 600;

// Just before a new frame, the trailing second has its lowest count since the last frame.
function frameWindow() {
  const times = [];
  let started;
  let minimum = Infinity;
  return {
    add(now) {
      if (!times.length) started = now;
      while (times.length && times[0] < now - WINDOW_MS) times.shift();
      if (now - started >= WINDOW_MS) minimum = Math.min(minimum, times.length);
      times.push(now);
    },
    pause() { times.length = 0; },
    reset() { times.length = 0; minimum = Infinity; },
    get minimum() { return Number.isFinite(minimum) ? minimum : 0; }
  };
}

function lowFps(recent, frames) {
  const sorted = recent.slice(0, Math.min(frames, RECENT_FRAMES)).sort();
  const p99 = sorted[Math.ceil(sorted.length * 0.99) - 1];
  return p99 ? 1000 / p99 : 0;
}

/** Samples visible frame intervals using timestamps relative to page load, in milliseconds. */
export function createFrameSampler(rendererInfo, getModelLoads) {
  const recent = new Float64Array(RECENT_FRAMES);
  const peakFrames = [];
  const window = frameWindow();
  const stalls = [];
  const stallCounts = { compile: 0, load: 0, model: 0, other: 0, screen: 0, canvas: 0 };
  let firstFrame, lastFrame;
  let previousCause = 'other';
  let previousPrograms, previousTextures, previousGeometries, previousModelLoads;
  let previous, frames = 0, totalMs = 0, frameMs = 0;
  let drawCalls = 0, maxDrawCalls = 0;

  function trackStall(now, { isScreen = false, isCanvas = false }) {
    const programs = rendererInfo.programs?.length ?? 0;
    const { textures, geometries } = rendererInfo.memory;
    const modelLoads = getModelLoads();
    const ms = now - (lastFrame ?? now);
    firstFrame ??= now;
    if (ms > STALL_THRESHOLD_MS) {
      const cause = previousCause;
      if (stalls.length === SESSION_STALL_LIMIT) stalls.shift();
      stalls.push({ ms, cause, atSeconds: (now - firstFrame) / 1000 });
      stallCounts[cause]++;
    }
    // The interval ending here includes the work submitted at the previous animation callback.
    previousCause = 'other';
    if (lastFrame !== undefined) {
      if (programs > previousPrograms) previousCause = 'compile';
      else if (textures > previousTextures || geometries > previousGeometries) previousCause = 'load';
      else if (modelLoads > previousModelLoads) previousCause = 'model';
    }
    if (previousCause === 'other') {
      if (isCanvas) previousCause = 'canvas';
      else if (isScreen) previousCause = 'screen';
    }
    lastFrame = now;
    previousPrograms = programs;
    previousTextures = textures;
    previousGeometries = geometries;
    previousModelLoads = modelLoads;
  }

  function pause() {
    previous = lastFrame = undefined;
    peakFrames.length = 0;
    window.pause();
  }

  return {
    frame(now, calls, work = {}) {
      if (now === lastFrame) return;
      trackStall(now, work);
      if (now < WARMUP_MS) return;
      window.add(now);
      if (previous !== undefined) {
        frameMs = now - previous;
        while (peakFrames.length && peakFrames[0].time < now - PEAK_WINDOW_MS) peakFrames.shift();
        peakFrames.push({ time: now, ms: frameMs });
        recent[frames % RECENT_FRAMES] = frameMs;
        frames++;
        totalMs += frameMs;
        drawCalls = calls;
        maxDrawCalls = Math.max(maxDrawCalls, calls);
      }
      previous = now;
    },
    pause,
    reset() {
      pause();
      window.reset();
      firstFrame = undefined;
      frames = totalMs = frameMs = drawCalls = maxDrawCalls = 0;
      stalls.length = 0;
      for (const cause of STALL_CAUSES) stallCounts[cause] = 0;
    },
    snapshot() {
      return {
        seconds: totalMs / 1000, fps: frameMs ? 1000 / frameMs : 0,
        avgFps: frames ? frames * 1000 / totalMs : 0, lowFps: lowFps(recent, frames),
        minFps: window.minimum, frameMs,
        peakFrameMs: peakFrames.reduce((peak, frame) => Math.max(peak, frame.ms), 0),
        drawCalls, maxDrawCalls, stalls: stalls.slice(), stallCounts: { ...stallCounts }
      };
    }
  };
}
