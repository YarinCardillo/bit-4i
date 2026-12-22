const CHECK_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const RELOAD_RETRY_MS = 5 * 60_000;
const RELOAD_KEY = 'bit-4i.tv-reload';

/**
 * Reloads for a new build, but only every five minutes for the same id: during a release the
 * server can name the new build while still serving the old page.
 * @returns {boolean} false when it is too early, so that the watcher asks again.
 */
export function reloadForBuild(id, { storage, reload }) {
  const [lastId, at] = JSON.parse(storage.getItem(RELOAD_KEY) ?? '[]');
  if (lastId === id && Date.now() - at < RELOAD_RETRY_MS) return false;
  storage.setItem(RELOAD_KEY, JSON.stringify([id, Date.now()]));
  reload();
  return true;
}

/**
 * Watches the current origin for a new build while the page is visible.
 * onUpdate gets the new id once; returning false asks to be called again at the next check.
 */
export function watchVersion(buildId, onUpdate) {
  let checking = false;
  let updateFound = false;

  async function check() {
    if (document.hidden || checking) return;
    checking = true;
    let version;
    try {
      const response = await fetch('/version.json', { cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!response.ok) return;
      version = await response.json();
    } catch {
      // Offline or a partially published build: try again at the next check.
    } finally {
      checking = false;
    }
    if (!updateFound && typeof version?.id === 'string' && version.id.trim() !== '' && version.id !== buildId) {
      updateFound = onUpdate(version.id) !== false;
    }
  }

  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', event => { if (event.persisted) check(); });
  setInterval(check, CHECK_INTERVAL_MS);
  check();
}
