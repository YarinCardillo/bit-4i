import { appendFile, readFile } from 'node:fs/promises';
import { LEGACY_STALL_CAUSES, SESSION_STALL_LIMIT, STALL_CAUSES, STALL_THRESHOLD_MS } from '../src/shared/perf.js';

const MAX_SESSIONS = 5000;
const MAX_SESSION_SECONDS = 366 * 24 * 3600;
const MAX_STALL_MS = MAX_SESSION_SECONDS * 1000;
const MAX_STALL_COUNT = Math.floor(MAX_STALL_MS / STALL_THRESHOLD_MS);
const inRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const isFps = value => inRange(value, 0, 2000);
const checks = {
  v: value => value === 1 || value === 2,
  device: value => ['desktop', 'tablet', 'phone'].includes(value),
  os: value => ['iOS', 'macOS', 'Android', 'Windows', 'Linux', 'Other'].includes(value),
  browser: value => ['Chrome', 'Firefox', 'Safari', 'Edge', 'Other'].includes(value),
  gpu: value => typeof value === 'string' && value.trim().length > 0 && value.length <= 120 && !/\p{Cc}/u.test(value),
  screen: value => Array.isArray(value) && value.length === 2
    && value.every(n => Number.isInteger(n) && inRange(n, 1, 32768)),
  dpr: value => inRange(value, Number.EPSILON, 32),
  look: value => value === 'default',
  seconds: value => inRange(value, 10, MAX_SESSION_SECONDS),
  avgFps: isFps, lowFps: isFps, minFps: isFps,
  drawCalls: value => Number.isInteger(value) && inRange(value, 0, 1_000_000)
};

const stallChecks = {
  stalls: value => Array.isArray(value) && value.length <= SESSION_STALL_LIMIT && value.every(stall =>
    stall && typeof stall === 'object' && !Array.isArray(stall) && Object.keys(stall).length === 3
    && inRange(stall.ms, 0, MAX_STALL_MS) && stall.ms > STALL_THRESHOLD_MS
    && inRange(stall.atSeconds, stall.ms / 1000, MAX_SESSION_SECONDS) && STALL_CAUSES.includes(stall.cause)),
  stallCounts: value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const causes = Object.hasOwn(value, 'screen') || Object.hasOwn(value, 'canvas') ? STALL_CAUSES : LEGACY_STALL_CAUSES;
    return Object.keys(value).length === causes.length
      && causes.every(cause => Number.isInteger(value[cause]) && inRange(value[cause], 0, MAX_STALL_COUNT));
  }
};

/** Returns a short rejection reason, or null for a supported summary. */
export function summaryError(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'expected a summary';
  const fields = body.v === 2 ? { ...checks, ...stallChecks } : checks;
  if (Object.keys(body).some(key => !Object.hasOwn(fields, key))) return 'unexpected summary field';
  for (const [field, valid] of Object.entries(fields)) if (!valid(body[field])) return 'invalid ' + field;
  if (body.v === 2 && STALL_CAUSES.some(cause =>
    (body.stallCounts[cause] ?? 0) < body.stalls.filter(stall => stall.cause === cause).length)) return 'invalid stallCounts';
  return null;
}

async function lines(file) {
  try {
    const text = await readFile(file, 'utf8');
    return text.trimEnd() ? text.trimEnd().split('\n') : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

/** Appends a validated summary, replacing the file atomically when its oldest line expires. */
export async function appendSummary(file, summary, writeAtomic) {
  const existing = await lines(file);
  const line = JSON.stringify({ ...summary, day: new Date().toISOString().slice(0, 10) });
  if (existing.length < MAX_SESSIONS) await appendFile(file, line + '\n');
  else await writeAtomic(file, [...existing.slice(1 - MAX_SESSIONS), line].join('\n') + '\n');
}

function median(records, field) {
  const values = records.map(record => record[field]).sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

/** One row per device class and GPU, with equally weighted sessions. */
export async function aggregatePerf(file) {
  const groups = new Map();
  for (const line of await lines(file)) {
    const record = JSON.parse(line);
    const key = JSON.stringify([record.device, record.gpu]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  return Array.from(groups.values(), records => ({
    device: records[0].device, gpu: records[0].gpu, sessions: records.length,
    avgFps: median(records, 'avgFps'), lowFps: median(records, 'lowFps'),
    drawCalls: median(records, 'drawCalls'),
    lastDay: records.reduce((latest, row) => row.day > latest ? row.day : latest, '')
  }));
}
