import { Vector2 } from 'three';
import { createPerfCounter } from '../ui/perf-counter.js';
import { text } from '../ui/strings.js';
import { createFrameSampler } from './frame-sampler.js';
import { createPerfReporter } from './perf-summary.js';

const dimensions = target => target ? `${target.width} × ${target.height}` : 'Off';

/** Starts rendering with the frame sampler and its session report; the on-screen counter only for an opted-in session. */
export function startPerformance(viewer, { showOverlay, isDebug = false, dprCap, getModelLoads }) {
  const { renderer } = viewer.rig;
  const sampler = createFrameSampler(renderer.info, getModelLoads);
  const updateCounter = showOverlay ? createCounter(viewer, sampler, dprCap) : null;
  const environment = {
    navigator, screen, get dpr() { return window.devicePixelRatio; },
    look: 'default', gl: renderer.getContext()
  };
  let report = createPerfReporter(sampler.snapshot, environment);
  let isPaused = false;
  function onHide() {
    isPaused = true;
    sampler.pause();
    if (location.protocol !== 'file:') report();
  }
  function onResume() {
    if (document.hidden) return;
    sampler.reset();
    report = createPerfReporter(sampler.snapshot, environment);
    isPaused = false;
    updateCounter?.(performance.now(), true);
  }
  document.addEventListener('visibilitychange', () => document.hidden ? onHide() : onResume());
  window.addEventListener('pagehide', onHide);
  window.addEventListener('pageshow', onResume);
  if (isDebug) Object.defineProperty(/** @type {any} */ (window).__dbg, 'perf', { get: sampler.snapshot });

  viewer.start((time, calls, work) => {
    if (isPaused || document.hidden) return;
    sampler.frame(time, calls, work);
    updateCounter?.(time);
  });
}

function createCounter(viewer, sampler, dprCap) {
  const { renderer, pixelArt } = viewer.rig;
  const buffer = new Vector2();
  const rayMode = text(viewer.scene.getObjectByName('sunbeams') ? 'perf_rays' : 'perf_off');
  const grass = text(viewer.scene.getObjectByName('grass') ? 'perf_on' : 'perf_off');
  return createPerfCounter(() => ({
    ...sampler.snapshot(),
    deviceDpr: window.devicePixelRatio || 1,
    rendererDpr: renderer.getPixelRatio(),
    buffer: dimensions(renderer.getDrawingBufferSize(buffer)),
    color: dimensions(pixelArt?.target),
    normals: dimensions(pixelArt?.normalsTarget),
    upscale: dimensions(pixelArt?.upscaleTarget),
    rayMode, grass, dprCap: dprCap ?? text('perf_auto')
  }));
}
