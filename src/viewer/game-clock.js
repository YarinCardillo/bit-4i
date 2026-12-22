/** The game clock as the browser sees it: the server's time at the last fetch, then its rate until the next one. */
export function createViewerClock(real = Date.now) {
  let game = real(), anchor = game, scale = 1;
  const now = () => game + (real() - anchor) * scale;
  return {
    now,
    sync(serverTime, serverScale) {
      game = serverTime;
      anchor = real();
      scale = serverScale >= 1 ? serverScale : 1;
    },
    /** Real milliseconds until a game time. */
    realDelay: gameTime => (gameTime - now()) / scale
  };
}
