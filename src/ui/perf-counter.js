import { h } from './dom.js';
import { STALL_THRESHOLD_MS } from '../shared/perf.js';
import { LANGUAGE, text } from './strings.js';

const PANEL_STALL_LIMIT = 5;

/** Refreshes the performance readout twice a second and immediately on resume. */
export function createPerfCounter(snapshot) {
  const labels = Object.fromEntries([
    ...['fps', 'avgFps', 'lowFps', 'minFps', 'frameMs', 'drawCalls'].map(key => [key, text(key)]),
    ...['peakFrameMs', 'deviceDpr', 'rendererDpr', 'buffer', 'color', 'normals', 'upscale', 'rayMode', 'grass', 'dprCap']
      .map(key => [key, text('perf_' + key)])
  ]);
  const values = {};
  const rows = Object.entries(labels).map(([key, label]) => {
    values[key] = h('dd', {});
    return [h('dt', {}, label), values[key]];
  });
  const stallRows = h('tbody');
  const stallTable = h('table', { class: 'perf-stalls', hidden: true },
    h('caption', {}, `${text('perf_stallsOver')} ${STALL_THRESHOLD_MS} ms`),
    h('thead', {}, h('tr', {}, ['perf_stallTime', 'perf_stallDuration', 'perf_stallCause'].map(key => h('th', { scope: 'col' }, text(key))))),
    stallRows);
  const panel = h('section', { class: 'perf-counter tabular', 'aria-label': text('perfPanel') }, h('dl', {}, rows), stallTable);
  document.getElementById('overlay-root').append(panel);
  const format = new Intl.NumberFormat(LANGUAGE, { maximumFractionDigits: 1 });
  let nextUpdate = 0, lastStall;
  return (time, force = false) => {
    if (!force && time < nextUpdate) return;
    nextUpdate = time + 500;
    const metrics = snapshot();
    for (const [key, output] of Object.entries(values)) {
      const value = metrics[key];
      output.textContent = typeof value === 'number' ? format.format(value) : value;
    }
    if (metrics.stalls.at(-1) !== lastStall) {
      lastStall = metrics.stalls.at(-1);
      stallTable.hidden = metrics.stalls.length === 0;
      stallRows.replaceChildren(...metrics.stalls.slice(-PANEL_STALL_LIMIT).reverse().map(({ ms, cause, atSeconds }) =>
        h('tr', {}, h('td', {}, `+${format.format(atSeconds)} s`), h('td', {}, `${format.format(ms)} ms`),
          h('td', {}, text('perf_cause_' + cause)))));
    }
  };
}
