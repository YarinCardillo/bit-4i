// How often TV mode draws: 20 frames a second at most, and none during a still screen.
// Every third refresh of a 60 Hz display, so the gaps stay even: frames at uneven gaps look worse than fewer even ones.
// Go back to 30 when the TV's report shows the 95th percentile of work under 25 ms.
export const TV_FPS = 20;
/** Without a conversation for this long, the TV shows the still screen. */
export const QUIET_MS = 300_000;
/** The still screen stays this long, unless a conversation starts. */
export const STILL_MS = 60_000;
// Frames drawn under the still screen before it fades out, so the view is fresh when it shows.
const WAKE_MS = 500;
// The office keeps going under the still screen, at this pace, so a conversation can start without drawing.
const STILL_UPDATE_MS = 100;
// A 60 Hz display delivers 33.3 ms in steps of 16.7 ms; the slack keeps its jitter from costing a frame.
const SLACK_MS = 4;

/**
 * What the viewer does on each animation frame: 'draw', 'update' (the office moves, nothing is drawn) or 'skip'.
 * @param {{ quietMs?: number, stillMs?: number }} [options]
 */
export function createTvPace({ quietMs = QUIET_MS, stillMs = STILL_MS } = {}) {
  /** @type {'live' | 'still' | 'waking'} */
  let phase = 'live';
  let since = null, now = 0, lastDraw = -Infinity, lastUpdate = -Infinity;

  function enter(next) {
    phase = next;
    since = now;
  }

  return {
    get phase() { return phase; },
    /** A conversation or an announcement: the view stays live, or comes back. */
    activity() {
      if (phase === 'live') since = now;
      else if (phase === 'still') { enter('waking'); lastDraw = -Infinity; }
    },
    /** @param {number} time milliseconds, as the animation frame gives it */
    tick(time) {
      now = time;
      since ??= time; // the page may load for a long while before its first frame
      if (phase === 'live' && now - since >= quietMs) enter('still');
      else if (phase === 'still' && now - since >= stillMs) { enter('waking'); lastDraw = -Infinity; }
      else if (phase === 'waking' && now - since >= WAKE_MS) enter('live');
      if (phase === 'still') {
        if (now - lastUpdate < STILL_UPDATE_MS - SLACK_MS) return 'skip';
        lastUpdate = now;
        return 'update';
      }
      if (now - lastDraw < 1000 / TV_FPS - SLACK_MS) return 'skip';
      lastDraw = now;
      return 'draw';
    }
  };
}
