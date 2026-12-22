import { createHash } from 'node:crypto';
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OFFICE_DIR } from './office.js';

const root = new URL('../', import.meta.url);
export const OFFICE_SNAPSHOT = new URL('server/widget/office.json', root);

/** Fingerprint the game source and assets the release renderer can load. */
export function officeInputHash() {
  const inputs = [
    'index.html', 'package-lock.json', 'vite.config.js', 'scripts/render-widget-office.mjs',
    'scripts/draws.mjs', 'test/support/page-hooks.js', ...globSync(['src/**/*', 'public/**/*'], { cwd: fileURLToPath(root) })
  ].filter(path => statSync(new URL(path, root)).isFile());
  const hash = createHash('sha256');
  for (const path of inputs.sort()) {
    const content = readFileSync(new URL(path, root));
    hash.update(JSON.stringify([path, content.length])).update(content);
  }
  for (const file of globSync(['*.json', 'models/*.glb'], { cwd: OFFICE_DIR }).sort()) hash.update(file).update(readFileSync(join(OFFICE_DIR, file)));
  return hash.digest('hex');
}

/** A source checkout can serve tool results and card controls before its office is built. */
export function officeSnapshot() {
  return existsSync(OFFICE_SNAPSHOT) ? JSON.parse(readFileSync(OFFICE_SNAPSHOT, 'utf8')) : null;
}
