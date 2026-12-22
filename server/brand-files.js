// The pictures of an office's brand/ folder: which files it may hold, the address each one answers at, and their checks.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX_BYTES = 1024 * 1024;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const PNG = 'image/png', SVG = 'image/svg+xml';

/** File of the folder: the address it answers at, its type and, for a picture of a fixed size, that size. */
export const BRAND_FILES = {
  'mark.svg': { url: '/mark.svg', type: SVG },
  'mark.png': { url: '/mark.png', type: PNG },
  'favicon.svg': { url: '/favicon.svg', type: SVG },
  'favicon.png': { url: '/favicon-32.png', type: PNG, size: [32, 32] },
  'touch-icon.png': { url: '/apple-touch-icon.png', type: PNG, size: [180, 180] },
  'share.png': { url: '/link-preview-mark.png', type: PNG, size: [1200, 630] },
  'mail.png': { url: '/mail-mark.png', type: PNG, size: [472, 152] }
};
const MARKS = ['mark.svg', 'mark.png'];

/** The width and height of a PNG, or undefined when the bytes are not one. */
export function pngSize(bytes) {
  if (bytes.subarray(0, 8).toString('hex') !== PNG_SIGNATURE || bytes.subarray(12, 16).toString('latin1') !== 'IHDR') return undefined;
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

/**
 * @param {string} directory the office folder
 * @param {(line: string) => void} complain
 * @returns {Record<string, { path: string, type: string }>} by address; empty when the folder has no brand/
 */
export function readBrandFolder(directory, complain) {
  const folder = join(directory, 'brand'), files = {};
  if (!existsSync(folder)) return files;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const file = `brand/${entry.name}`, known = BRAND_FILES[entry.name], path = join(folder, entry.name);
    if (!known || !entry.isFile()) { complain(`${file}: is not a known file (${Object.keys(BRAND_FILES).join(', ')})`); continue; }
    if (statSync(path).size > MAX_BYTES) { complain(`${file}: is over ${MAX_BYTES} bytes`); continue; }
    const bytes = readFileSync(path);
    if (known.type === PNG) {
      const size = pngSize(bytes);
      if (!size) complain(`${file}: is not a PNG`);
      else if (known.size && (size[0] !== known.size[0] || size[1] !== known.size[1])) complain(`${file}: must be ${known.size.join(' by ')} pixels, not ${size.join(' by ')}`);
    } else if (!/<svg[\s>]/.test(bytes.toString('utf8')) || /<script|<foreignObject|\son\w+\s*=/i.test(bytes.toString('utf8'))) {
      complain(`${file}: must be an SVG without scripts`);
    }
    files[known.url] = { path, type: known.type };
  }
  if (MARKS.every(name => Object.hasOwn(files, BRAND_FILES[name].url))) complain('brand/mark.svg and brand/mark.png: only one of them');
  return files;
}
