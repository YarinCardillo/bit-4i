import { mountWordmark } from '../brand/wordmark.js';
import { isTv, start } from '../main.js';
import { forgetFailedStarts, reloadWhenBack } from './ask-map.js';
import { h } from '../ui/dom.js';
import { text } from '../ui/strings.js';

// One line of status per real loading stage.
const STAGES = { start: 'loadingStart', map: 'loadingMap', assets: 'loadingAssets', scene: 'loadingScene' };
const LEAVE_MS = 360;
const OFFER_RELOAD_MS = 60_000;
const PAGE_TIMEOUT_MS = 10_000;
// Measured loads (local server): the screen is up 1.9 s on a desktop and 7.4 s on a phone at 4x CPU slowdown. The mark builds
// on its own clock in 2 s: nearly whole at a desktop's average load, and at rest for the rest of a slow one.
const BUILD_MS = 2000;

const screen = /** @type {HTMLElement} */ (document.querySelector('.loading-screen'));
const status = screen.querySelector('.loading-status');
const stopMark = mountWordmark(screen.querySelector('.loading-mark'), { buildMs: BUILD_MS });
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function offerReload() {
  if (!screen.querySelector('.loading-reload')) screen.append(h('button', { class: 'btn loading-reload', type: 'button', onClick: () => location.reload() }, text('reload')));
}
// The map can be a while in coming (ask-map.js goes on asking); nobody can press a button on a TV.
const slowStart = isTv ? undefined : setTimeout(offerReload, OFFER_RELOAD_MS);

function showStage(stage) {
  if (stage === 'map') {
    clearTimeout(slowStart);
    screen.querySelector('.loading-reload')?.remove();
  }
  if (stage === 'ready') {
    if (isTv) forgetFailedStarts(sessionStorage);
    leave();
    return;
  }
  if (stage !== 'start') screen.dataset.stage = stage;
  status.textContent = text(STAGES[stage]);
}

function remove() {
  stopMark();
  screen.remove();
}

/** The screen dissolves into the map as soon as it is ready. */
function leave() {
  if (reducedMotion.matches) return remove();
  screen.classList.add('is-leaving');
  setTimeout(remove, LEAVE_MS);
}

/** Whether the server answers for this page: anything but its own failure, a sign-in page too. */
const isBack = () => fetch(location.href, { cache: 'no-store', signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) }).then(({ status }) => status < 500, () => false);

showStage('start');
start({ onStage: showStage }).catch(error => {
  clearTimeout(slowStart);
  status.textContent = text('mapUnavailable');
  offerReload();
  console.error('Map startup failed', error);
  if (isTv) reloadWhenBack({ storage: sessionStorage, reload: () => location.reload(), isBack });
});
