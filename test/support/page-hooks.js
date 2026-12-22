/** Browser-side helpers shared by the app's tests, so all are driven and measured the same way. */

/** Init script: deterministic time. rAF callbacks run only on window.__step(). */
export function installFakeFrames() {
  let now = 0;
  const queue = [];
  performance.now = () => now;
  window.requestAnimationFrame = (cb) => { queue.push(cb); return queue.length; };
  window.cancelAnimationFrame = () => {};
  window.__step = (frames = 1, dtMs = 1000 / 60) => {
    for (let i = 0; i < frames; i++) {
      now += dtMs;
      const callbacks = queue.splice(0);
      callbacks.forEach((cb) => cb(now));
    }
  };
}
