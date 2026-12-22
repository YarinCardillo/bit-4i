// What must be true of the repository before it is public. Reads the tracked files; prints one line for each mistake, with
// where it is and what to do, never the text it found. Exit 1 when there is any.
//   node scripts/publish-check.mjs
// BIT4I_PUBLISH_ALLOW_OFFICES=1 lets offices other than offices/demo stay (their files are left to the private check).
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { extname, posix } from 'node:path';

const BINARY_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.svg', '.glb', '.gltf', '.wav', '.mp3', '.ogg', '.m4a', '.woff', '.woff2', '.ttf', '.otf', '.mp4', '.webm', '.pdf']);
const NUL_SCAN_BYTES = 8000;
const EXAMPLE_DOMAIN = /(^|\.)(example(\.(com|org|net))?|test|invalid|localhost)$/i;
const TEST_FILE = /(^|\/)(tests?\/.*|[^/]*\.(test|spec))\.[cm]?[jt]sx?$/;
const LINE_RULES = [
  ['a home folder path', /((?<![\w.])\/(Users|home)\/[A-Za-z0-9._-]+|[A-Za-z]:\\Users\\[A-Za-z0-9._-]+)/, 'use a path relative to the repository or a placeholder'],
  // Four numbers are an address, not a version: a version has a "v", a "version" or an "@" before it, or more numbers after it.
  ['a private network address', /(?<![\w.@-])(?<!\bversion\s)(10\.\d{1,3}|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}(?!\.?\d)|\bfd7a:115c:a1e0\b|\.ts\.net\b/, 'use 127.0.0.1 or a name from configuration'],
  ['a key or token shaped string', /(-----BEGIN [A-Z ]*PRIVATE KEY-----|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_\w{20,}|\bxox[abprs]-[\w-]{10,}|\bsk-[A-Za-z0-9_-]{20,}|\bsk_(live|test)_[A-Za-z0-9]{16,}|\bre_[A-Za-z0-9_]{20,}|\bAIza[\w-]{30,}|\bBearer\s+(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{20,}|hooks\.slack\.com\/services\/|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}|\b(token|secret|password|api[_-]?key)\w*["']?\s*[:=]\s*["'](?=[^"']*\d)[A-Za-z0-9+/_=]{24,}["']|\b\w*(key|token|secret|password)\w*\s*=\s*(?=[A-Za-z0-9+/_=-]*\d)[A-Za-z0-9+/_=-]{20,}(?![\w(.[\\]]))/i, 'remove it, revoke the key, read it from the environment'],
];
const MAIL = /[\w.+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b(?!:)/g;
// Where a name after an at sign is a file or a unit, not a mail domain.
const NOT_A_DOMAIN = /\.(png|jpe?g|gif|webp|svg|ico|css|m?js|json|md|txt|service|socket|timer|target|mount|path|slice|scope)$/i;

const tracked = () => execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(file => file && lstatSync(file, { throwIfNoEntry: false })); // a tracked file deleted in the working tree is not there to check
const isBinary = (file, bytes) => BINARY_EXTENSIONS.has(extname(file).toLowerCase()) || bytes.subarray(0, NUL_SCAN_BYTES).includes(0);

/** @returns {string[]} the lines to print */
export function publishMistakes(files, { isOfficesAllowed = false } = {}) {
  const mistakes = [];
  const offices = [...new Set(files.filter(file => /^offices\/[^/]+\//.test(file)).map(file => file.split('/')[1]))].filter(name => name !== 'demo');
  const inOthers = file => offices.some(name => file.startsWith(`offices/${name}/`));
  if (!isOfficesAllowed) for (const name of offices) mistakes.push(`offices/${name}: an office other than offices/demo, move it to its own repository (or set BIT4I_PUBLISH_ALLOW_OFFICES=1 until then)`);
  const credits = files.filter(file => /(^|\/)CREDITS\.md$/.test(file)).map(file => ({ folder: posix.dirname(file), text: readFileSync(file, 'utf8') }));
  const isCredited = file => credits.some(({ folder, text }) => {
    const relative = folder === '.' ? file : file.startsWith(`${folder}/`) ? file.slice(folder.length + 1) : undefined;
    return relative !== undefined && text.split(/[\s()|[\]`]+/).some(word => word && (word === relative || (word.endsWith('/') && relative.startsWith(word)) || (word.startsWith('./') && word.slice(2) === relative)));
  });
  for (const file of files) {
    if (inOthers(file)) continue;
    const stat = lstatSync(file);
    if (stat.isSymbolicLink()) { // read by where it points, which may be nowhere
      const target = readlinkSync(file);
      for (const [kind, pattern] of LINE_RULES) if (pattern.test(target)) mistakes.push(`${file}: a symbolic link whose target is ${kind}, point it inside the repository or remove it`);
      continue;
    }
    if (!stat.isFile()) continue;
    const bytes = readFileSync(file);
    if (isBinary(file, bytes)) {
      if (!isCredited(file)) mistakes.push(`${file}: a picture, model, sound or font that is not credited, add a line for it or its folder to CREDITS.md`);
      continue;
    }
    const text = bytes.toString('utf8');
    if (TEST_FILE.test(file) && !text.trim()) mistakes.push(`${file}: an empty test file, write its tests or delete it`);
    text.split('\n').forEach((line, index) => {
      for (const [kind, pattern, todo] of LINE_RULES) if (pattern.test(line)) mistakes.push(`${file}:${index + 1}: ${kind}, ${todo}`);
      if ([...line.matchAll(MAIL)].some(([, domain]) => !EXAMPLE_DOMAIN.test(domain) && !NOT_A_DOMAIN.test(domain))) mistakes.push(`${file}:${index + 1}: a mail address outside example domains, use name@example.com`);
    });
  }
  return mistakes;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const mistakes = publishMistakes(tracked(), { isOfficesAllowed: process.env.BIT4I_PUBLISH_ALLOW_OFFICES === '1' });
  console.log(mistakes.length ? mistakes.join('\n') : 'ok');
  process.exitCode = mistakes.length ? 1 : 0;
}
