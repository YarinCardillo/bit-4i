import { Vector2 } from 'three';

// TV mode measures itself: once a minute it tells the server its mean fps, 95th percentile frame
// time and render resolution, so a lighter TV can be judged on the real screen.
const REPORT_MS = 60_000;
const P95_RANK = 0.95;
const MEDIAN_RANK = 0.5;
const HALF_REFRESH_MS = 1000 / 60 / 2;
const GPU_SAMPLE_MS = 1000;
const LONGEST_GPU_MS = 5000; // a fence older than this was lost with the graphics context, or waited behind a hidden page
const ENDPOINT = '/api/game/tv-stats';
const MB = 2 ** 20;
const tenth = value => Math.round(value * 10) / 10;

const rankOf = (values, rank) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * rank) - 1];

/** Mean fps and 95th percentile frame time (ms) of frame intervals in milliseconds; null without frames. */
export function summarizeFrames(intervals) {
  if (!intervals.length) return null;
  const total = intervals.reduce((sum, ms) => sum + ms, 0);
  return { fps: tenth(intervals.length * 1000 / total), p95Ms: tenth(rankOf(intervals, P95_RANK)) };
}

/**
 * How long the graphics chip takes to finish a frame, to the precision of one display refresh. It asks about the
 * fence on each animation frame and never waits for it.
 * @param {WebGL2RenderingContext} gl
 */
export function createGpuTimer(gl) {
  const samples = [];
  let fence = null, issuedAt = 0, lastIssuedAt = -Infinity;
  return {
    /** Right after a frame's last draw; one fence at a time, about one a second. @param {number} now milliseconds */
    issue(now) {
      if (fence || now - lastIssuedAt < GPU_SAMPLE_MS) return;
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) return;
      gl.flush();
      issuedAt = lastIssuedAt = now;
    },
    /** On every animation frame, skipped ones too. @param {number} now milliseconds */
    poll(now) {
      if (!fence) return;
      const waited = now - issuedAt, isLate = waited > LONGEST_GPU_MS;
      if (!isLate && gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) return;
      if (!isLate) samples.push(waited);
      gl.deleteSync(fence);
      fence = null;
    },
    /** The median wait since the last call, in milliseconds; undefined without a sample. */
    take() {
      const median = samples.length ? rankOf(samples, MEDIAN_RANK) : undefined;
      samples.length = 0;
      return median;
    }
  };
}

/**
 * @param {{ resolution: () => { width: number, height: number, pixelRatio: number }, gpuMs?: () => number | undefined, send: (report: object) => void }} io
 */
export function createTvStats({ resolution, gpuMs = () => undefined, send }) {
  const intervals = [], works = [], gaps = [];
  let sums = {};
  let previous, previousFrameTime;
  return {
    /**
     * @param {number} elapsed seconds, as the viewer's `rendered` event carries it
     * @param {number} [workMs] how long the page itself was busy with the frame: the rest is the graphics chip's
     * @param {Record<string, number>} [parts] where that time went, in milliseconds: reported as means
     * @param {number} [frameTime] milliseconds, as the animation frame gives it: the display's own beat, which the clock's is not
     */
    frame(elapsed, workMs, parts = {}, frameTime) {
      for (const [name, ms] of Object.entries(parts)) sums[name] = (sums[name] ?? 0) + ms;
      if (workMs !== undefined) works.push(workMs);
      const ms = (elapsed - (previous ?? elapsed)) * 1000;
      previous = elapsed;
      if (ms > 0) intervals.push(ms);
      if (frameTime !== undefined && previousFrameTime !== undefined) gaps.push(frameTime - previousFrameTime);
      previousFrameTime = frameTime;
    },
    /** The page is hidden or the still screen is up: the gap to the next frame is not a frame time. */
    idle() { previous = previousFrameTime = undefined; },
    flush() {
      const summary = summarizeFrames(intervals);
      const work = works.length ? { workMs: tenth(works.reduce((sum, ms) => sum + ms, 0) / works.length), workP95Ms: tenth(rankOf(works, P95_RANK)) } : {};
      const parts = Object.fromEntries(Object.entries(sums).map(([name, sum]) => [name, tenth(sum / works.length)]));
      // Even: as many refreshes of the display as the usual gap, whatever its rate (50 Hz or 60).
      const usual = gaps.length ? rankOf(gaps, MEDIAN_RANK) : 0;
      const even = gaps.length ? { evenGapPct: tenth(gaps.filter(gap => Math.abs(gap - usual) < HALF_REFRESH_MS).length * 100 / gaps.length) } : {};
      const gpu = gpuMs();
      intervals.length = works.length = gaps.length = 0;
      sums = {};
      if (summary) send({ ...summary, ...work, ...parts, ...even, ...(gpu !== undefined && { gpuMs: tenth(gpu) }), ...resolution() });
    }
  };
}

function post(report) {
  fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...report, sentAt: Date.now() }), keepalive: true })
    .then(response => { if (!response.ok) console.warn('tv frame stats refused:', response.status); })
    .catch(error => console.warn('tv frame stats not sent:', error.message));
}

/** @param {any} viewer */
export function installTvStats(viewer, send = post) {
  const { renderer } = viewer.rig;
  const size = new Vector2();
  const gpu = createGpuTimer(renderer.getContext());
  const stats = createTvStats({
    gpuMs: gpu.take,
    resolution: () => {
      renderer.getDrawingBufferSize(size);
      const heap = /** @type {any} */ (performance).memory?.usedJSHeapSize; // Chromium only
      return { width: size.x, height: size.y, pixelRatio: renderer.getPixelRatio(),
        ...(heap && { heapMb: Math.round(heap / MB), tilesMb: Math.round((viewer.rig.pixelArt.backdrop?.heldBytes ?? 0) / MB) }) };
    },
    send
  });
  const onRendered = ({ elapsed, time, workMs, logicMs, stepsMs, roofMs }) => {
    const { pictures, colour, normals } = viewer.rig.pixelArt.times;
    stats.frame(elapsed, workMs, { logicMs, stepsMs, roofMs, picturesMs: pictures, colourMs: colour, normalsMs: normals }, time);
    gpu.issue(performance.now());
  };
  const onAnimationFrame = () => gpu.poll(performance.now());
  const onHidden = () => { if (document.hidden) stats.idle(); };
  viewer.events.addEventListener('rendered', onRendered);
  viewer.events.addEventListener('animationframe', onAnimationFrame);
  viewer.events.addEventListener('tvidle', stats.idle);
  document.addEventListener('visibilitychange', onHidden);
  const timer = setInterval(stats.flush, REPORT_MS);
  return () => {
    clearInterval(timer);
    viewer.events.removeEventListener('rendered', onRendered);
    viewer.events.removeEventListener('animationframe', onAnimationFrame);
    viewer.events.removeEventListener('tvidle', stats.idle);
    document.removeEventListener('visibilitychange', onHidden);
  };
}
