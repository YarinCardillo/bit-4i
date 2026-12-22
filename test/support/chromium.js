import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * CHROMIUM_PATH if set; otherwise the newest headless shell already in Playwright's cache on a Mac
 * (so tests run offline); otherwise undefined, for Playwright's own managed browser.
 */
export function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (!existsSync(cache)) return undefined;
  const shells = readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse();
  for (const dir of shells) {
    const bin = join(cache, dir, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell');
    if (existsSync(bin)) return bin;
  }
  return undefined;
}
