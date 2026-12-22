const MAX_FPS = 1000;
const MAX_P95_MS = 60_000;
const MAX_MB = 65_536;
const MAX_BUFFER_PX = 32768;
const MAX_PIXEL_RATIO = 32;

const inRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const isPixels = value => Number.isInteger(value) && inRange(value, 1, MAX_BUFFER_PX);
const checks = {
  fps: value => inRange(value, 0, MAX_FPS),
  p95Ms: value => inRange(value, 0, MAX_P95_MS),
  workMs: value => value === undefined || inRange(value, 0, MAX_P95_MS), // absent from a page older than this server
  ...Object.fromEntries(['workP95Ms', 'gpuMs', 'logicMs', 'stepsMs', 'roofMs', 'picturesMs', 'colourMs', 'normalsMs'].map(part => [part, value => value === undefined || inRange(value, 0, MAX_P95_MS)])),
  ...Object.fromEntries(['heapMb', 'tilesMb'].map(part => [part, value => value === undefined || inRange(value, 0, MAX_MB)])),
  evenGapPct: value => value === undefined || inRange(value, 0, 100),
  sentAt: value => value === undefined || inRange(value, 0, Number.MAX_SAFE_INTEGER),
  width: isPixels,
  height: isPixels,
  pixelRatio: value => inRange(value, Number.EPSILON, MAX_PIXEL_RATIO)
};

/** Returns a short rejection reason, or null for a valid TV frame report. */
export function tvStatsError(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'expected a report';
  if (Object.keys(body).some(key => !Object.hasOwn(checks, key))) return 'unexpected report field';
  for (const [field, isValid] of Object.entries(checks)) if (!isValid(body[field])) return 'invalid ' + field;
  return null;
}

/**
 * @param {any} report
 * @param {number} [now] the server's clock, to tell how far off the screen's is
 */
export function tvStatsLine({ fps, p95Ms, workMs, workP95Ms, evenGapPct, gpuMs, logicMs, stepsMs, roofMs, picturesMs, colourMs, normalsMs, heapMb, tilesMb, sentAt, width, height, pixelRatio }, now = Date.now()) {
  const parts = logicMs === undefined ? '' : ` (logic ${logicMs}, of it steps ${stepsMs} and roof ${roofMs}, pictures ${picturesMs}, colour ${colourMs}, normals ${normalsMs})`;
  const memory = heapMb === undefined && tilesMb === undefined ? '' : `, memory ${heapMb} MB of page and ${tilesMb} MB of pictures`;
  const clock = sentAt === undefined ? '' : `, clock ${((sentAt - now) / 1000).toFixed(1)} s off`;
  const work = workMs === undefined ? '' : ` work ${workMs} ms${workP95Ms === undefined ? '' : ` (p95 ${workP95Ms} ms)`}${parts},`;
  const smoothness = (evenGapPct === undefined ? '' : ` ${evenGapPct}% even gaps,`) + (gpuMs === undefined ? '' : ` graphics ${gpuMs} ms,`);
  return `tv frame stats: ${fps} fps, p95 ${p95Ms} ms,${work}${smoothness} buffer ${width}x${height} at pixel ratio ${pixelRatio}${memory}${clock}`;
}

/** Logs one line for a report from a signed-in session; returns null, or the HTTP status and message to refuse with. */
export function acceptTvStats(player, body, log) {
  if (!player) return { status: 401, error: 'sign-in required' };
  const error = tvStatsError(body);
  if (error) return { status: 400, error };
  log(tvStatsLine(body));
  return null;
}
