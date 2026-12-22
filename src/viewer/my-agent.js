import { h } from '../ui/dom.js';
import { text } from '../ui/strings.js';
import { createBuzzCounter } from './buzz-counter.js';
import { takeFirstArrival } from './first-arrival.js';

const FRAMED_STORAGE_KEY = 'bit-4i.framed-agent';

/**
 * The player's "My agent" and "Follow" controls.
 * @param {any} viewer
 * @param {{ getPoint: () => (import('three').Vector3 | undefined), isAway: () => boolean, isFollowRequested: boolean, isFramingAgent: boolean }} options
 *   getPoint is where the player's agent stands now, or their creature that waits by the elevator while it is away; isFollowRequested turns Follow on at the first chance;
 *   isFramingAgent brings the agent into view the first time in a browser session it is on the map.
 */
export function createMyAgent(viewer, { getPoint, isAway, isFollowRequested, isFramingAgent }) {
  const { rig, tour } = viewer;
  let isFollowing = false, isRequested = isFollowRequested;
  function frameAgent() {
    const point = getPoint();
    if (!point || isFollowing) return;
    tour.stopAutoTour();
    rig.glideTo(null, point.clone().setY(0), 0.45, rig.pixelArt.pixelsPerMetre);
  }
  const centre = h('button', { type: 'button', onClick: frameAgent }, text('myAgent'));
  const toggle = h('button', { type: 'button', 'aria-pressed': 'false', onClick: () => (isFollowing ? rig.unfollow() : start()) }, text('follow'));
  const buzz = createBuzzCounter();
  const balance = h('span', { class: 'my-agent-balance', hidden: true }, text('buzz'), ' ', buzz.el);
  const el = h('div', { class: 'pill my-agent', hidden: true }, centre, toggle, balance);
  // The same slot «Connect your agent» holds in the toast stack: only one of the two shows, notices stack above.
  document.getElementById('toast-root').append(el);

  function show(isOn) {
    isFollowing = isOn;
    toggle.setAttribute('aria-pressed', String(isOn));
  }

  function start() {
    tour.stopAutoTour();
    rig.follow(getPoint, () => show(false));
    show(true);
  }

  function update(hasAgent, total) {
    el.hidden = !hasAgent;
    balance.hidden = !Number.isFinite(total);
    if (!balance.hidden) buzz.update(total);
    if (!hasAgent) {
      rig.unfollow();
      return;
    }
    centre.disabled = !getPoint();
    centre.title = isAway() ? text('followNone') : '';
    if (isRequested) {
      isRequested = false;
      start();
    }
    if (isFramingAgent && !isAway() && takeFirstArrival(globalThis.sessionStorage, FRAMED_STORAGE_KEY)) frameAgent();
  }
  return { update, buzz };
}
