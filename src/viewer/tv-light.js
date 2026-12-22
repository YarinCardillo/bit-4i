// TV mode, lightened: a frame cap, and a still screen (wordmark, time, who is connected) when nobody is talking,
// during which nothing is drawn. The pace is decided in tv-pace.js; the viewer only asks it what to do each frame.
import { createTvPace } from './tv-pace.js';

const MOST_NAMES = 12;
const CONVERSATION_EVENTS = ['meetstart', 'line', 'announce'];

/**
 * @param {{ setFramePace: (pace: (time: number) => 'draw' | 'update' | 'skip') => void, events: import('three').EventDispatcher<any> }} viewer
 * @param {{ list: () => { name: string }[], events: import('three').EventDispatcher<any> } | undefined} agents
 * @param {{ still: { show: Function, refresh: Function, hide: Function, remove: Function }, isBusy?: () => boolean, namesNow?: () => string[], quietMs?: number, stillMs?: number }} options
 *   isBusy: something else worth watching goes on, so no still screen; namesNow: who else is connected, beside the agents
 * @returns {{ stop: () => void }}
 */
export function installTvLight(viewer, agents, { still, isBusy = () => false, namesNow = () => [], ...intervals }) {
  const pace = createTvPace(intervals);
  const names = () => [...(agents?.list() ?? []).map(agent => agent.name), ...namesNow()].slice(0, MOST_NAMES);
  let isShown = false;
  const conversation = () => pace.activity();

  viewer.setFramePace(time => {
    if (isBusy()) pace.activity();
    const frame = pace.tick(time);
    const isStill = pace.phase !== 'live';
    if (isStill && !isShown) {
      still.show({ names: names() });
      viewer.events.dispatchEvent({ type: 'tvidle' });
    } else if (!isStill && isShown) still.hide();
    else if (pace.phase === 'still' && frame === 'update') still.refresh({ names: names() });
    isShown = isStill;
    return frame;
  });
  for (const type of CONVERSATION_EVENTS) agents?.events.addEventListener(type, conversation);

  function stop() {
    viewer.setFramePace(() => 'draw');
    for (const type of CONVERSATION_EVENTS) agents?.events.removeEventListener(type, conversation);
    window.removeEventListener('keydown', onKey);
    still.remove();
  }
  function onKey(event) { if (event.key === 'Escape') stop(); }
  window.addEventListener('keydown', onKey);
  return { stop };
}
