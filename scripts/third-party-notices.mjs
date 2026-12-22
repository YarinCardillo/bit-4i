// The notices of the packages that end in the build or that the server needs to run (the dependencies of package.json and
// theirs, fonts included: Geist comes as packages), read from node_modules. `npm run build` writes them to
// dist/THIRD_PARTY_NOTICES.txt; a package with no licence, or one outside the allowed list, stops the build.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Tools of the build whose own code ends in it (not the tools they need). */
export const ALSO_IN_BUILD = ['tailwindcss', 'vite'];
/** Code copied into this repository, with the file that holds its licence. */
export const COPIED_CODE = [
  { name: 'shadcn/ui', license: 'MIT', file: 'src/admin/components/ui/LICENSE' },
  { name: 'Lucide icons', license: 'ISC', file: 'LICENSES/lucide.txt' }
];

const ALLOWED = /^(MIT|ISC|BSD(-[1-4]-Clause)?|0BSD|Apache-2\.0|OFL-1\.1|CC0-1\.0|BlueOak-1\.0\.0|Python-2\.0)$/;
const LICENCE_FILE = /^(licen[cs]e|copying)(\.|$|-)/i;

/** True when an SPDX expression is covered: every AND needs all its ids allowed, an OR needs one of its sides. */
const isAllowed = expression => expression.replace(/[()]/g, '').split(/\s+OR\s+/).some(side => side.split(/\s+AND\s+/).every(id => ALLOWED.test(id.trim())));

function packageFolder(name, from) {
  for (let folder = from; ; folder = dirname(folder)) {
    const candidate = join(folder, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (dirname(folder) === folder) return undefined;
  }
}

/**
 * @param {string} root the project folder, with its node_modules
 * @param {{ also?: string[], copied?: typeof COPIED_CODE }} [more] packages to add by name, alone; code copied in
 * @returns {{ name: string, version: string, license: string, text: string }[]} by name, then version
 * @throws {Error} naming the first package that has no licence, an unallowed one or no licence file
 */
export function collectNotices(root, { also = [], copied = [] } = {}) {
  const found = new Map();
  const visit = (name, from, isOptional, isAlone = false) => {
    const folder = packageFolder(name, from);
    if (!folder) {
      if (isOptional) return; // a platform's own build of a tool, not installed here
      throw new Error(`${name}: is not in node_modules, run npm ci`);
    }
    const { version, license, licenses, dependencies, optionalDependencies } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    const id = `${name}@${version}`;
    if (found.has(id)) return;
    const expression = typeof license === 'string' ? license : Array.isArray(licenses) ? licenses.map(({ type }) => type).join(' OR ') : undefined;
    if (!expression) throw new Error(`${id}: has no licence, replace the package`);
    if (!isAllowed(expression)) throw new Error(`${id}: ${expression} is not an allowed licence, replace the package`);
    const file = readdirSync(folder).find(entry => LICENCE_FILE.test(entry));
    if (!file) throw new Error(`${id}: has no licence file, replace the package`);
    found.set(id, { name, version, license: expression, text: readFileSync(join(folder, file), 'utf8').trim() });
    if (isAlone) return;
    for (const need of Object.keys(dependencies ?? {})) visit(need, folder, false);
    for (const need of Object.keys(optionalDependencies ?? {})) visit(need, folder, true);
  };
  for (const name of Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies ?? {})) visit(name, root, false);
  for (const name of also) visit(name, root, false, true);
  for (const { name, license, file } of copied) {
    const path = join(root, file);
    if (!existsSync(path)) throw new Error(`${name}: has no licence file, add ${file}`);
    found.set(name, { name, version: 'copied', license, text: readFileSync(path, 'utf8').trim() });
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** The text of the notices file. */
export const renderNotices = notices => 'Third-party notices\n\nThe packages this build holds or runs on, with their licences.\n\n'
  + notices.map(({ name, version, license, text }) => `${'-'.repeat(72)}\n${name} ${version}\nLicense: ${license}\n\n${text}\n`).join('\n');
