// The start of a page that cannot have its map yet: during a release the server is away for a while, or an old one answers.
const ASK_TIMEOUT_MS = 10_000;
const ASK_AGAIN_MS = 3000;
const MOST_REFUSALS = 10; // then a server that was not started again after a build is taken as it is
const FIRST_RELOAD_MS = 30_000;
const LONGEST_RELOAD_MS = 5 * 60_000;
const FAILED_STARTS_KEY = 'bit-4i.failed-starts';
const UNAUTHORIZED = 401, NOT_FOUND = 404;

const pause = ms => new Promise(resolve => { setTimeout(resolve, ms); });

/**
 * The map and the office. A page built for a server asks it again until it answers with both; the office folder is for a
 * page without a server.
 * @param {{ getMap: (timeoutMs: number) => Promise<any>, getFolder: () => Promise<any>, isServed: boolean, buildId?: string, wait?: (ms: number) => Promise<void> }} options
 *   isServed: the page was built for a server; buildId: its version, as during a release the server of before serves the new page for a moment
 * @returns {Promise<{ server?: any, local?: any }>} the server's answer, or the folder
 * @throws the server's 401: asking again does not sign anybody in
 */
export async function askForMap({ getMap, getFolder, isServed, buildId, wait = pause }) {
  for (let refusals = 0; ;) {
    let status;
    try {
      const server = await getMap(ASK_TIMEOUT_MS);
      const isOfAnotherVersion = isServed && server?.build && buildId && server.build !== buildId;
      if (server?.office && Array.isArray(server.map?.zones) && !(isOfAnotherVersion && refusals++ < MOST_REFUSALS)) return { server };
    } catch (error) { status = error.status; }
    if (!isServed) return { local: await getFolder() };
    if (status === UNAUTHORIZED) throw Object.assign(new Error('The map needs a sign-in'), { status });
    // The server always has a map: a host without one only serves files (vite preview).
    const local = status === NOT_FOUND && await getFolder().catch(() => null);
    if (local) return { local };
    await wait(ASK_AGAIN_MS);
  }
}

/**
 * For a TV, where nobody can press a button: reloads after a delay that grows with every failed start, and only once the
 * page can be had, or the browser's own error page would stay up.
 * @param {{ storage: Pick<Storage, 'getItem' | 'setItem'>, isBack: () => Promise<boolean>, reload: () => void, wait?: (ms: number) => Promise<void> }} options
 */
export async function reloadWhenBack({ storage, isBack, reload, wait = pause }) {
  do {
    const failed = Number(storage.getItem(FAILED_STARTS_KEY));
    storage.setItem(FAILED_STARTS_KEY, String(failed + 1));
    await wait(Math.min(FIRST_RELOAD_MS * 2 ** failed, LONGEST_RELOAD_MS));
  } while (!await isBack());
  reload();
}

/** The page started: the next failure waits the shortest delay again. */
export const forgetFailedStarts = storage => storage.removeItem(FAILED_STARTS_KEY);
