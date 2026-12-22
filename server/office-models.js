// The models of an office's models/ folder: their checks and the address each one answers at.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { OFFICE_MODELS } from '../src/shared/office.js';
import { MODELS, PEOPLE_MODELS } from '../src/scene/organic.js';
import { modelVersion } from './model-version.js';

const MAX_BYTES = 2 * 1024 * 1024;
const FILE_NAME = /^([a-z0-9][a-z0-9_-]{0,39})\.glb$/;
const GLB_MAGIC = 'glTF', GLB_VERSION = 2, JSON_CHUNK = 'JSON', CHUNK_AT = 20;
// Furniture names are not here: an office's model of the same name replaces the engine's drawing of it (modelFor).
const ENGINE_NAMES = new Set([...MODELS, ...PEOPLE_MODELS]);

const LISTS = ['accessors', 'animations', 'buffers', 'bufferViews', 'images', 'materials', 'meshes', 'nodes', 'skins'];
const COMPONENT_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }, COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const CHUNK_HEAD = 8;

/** What a .glb says it holds, or undefined when the bytes are not a whole one. */
function contentOf(bytes) {
  if (bytes.length < CHUNK_AT || bytes.toString('latin1', 0, 4) !== GLB_MAGIC || bytes.readUInt32LE(4) !== GLB_VERSION
    || bytes.readUInt32LE(8) !== bytes.length || bytes.toString('latin1', 16, CHUNK_AT) !== JSON_CHUNK) return undefined;
  try { return JSON.parse(bytes.toString('utf8', CHUNK_AT, CHUNK_AT + bytes.readUInt32LE(12))); } catch { return undefined; }
}

/** How many bytes of buffers the file carries, after its description. */
function heldBytes(bytes) {
  const at = CHUNK_AT + bytes.readUInt32LE(12);
  return bytes.length < at + CHUNK_HEAD ? 0 : Math.min(bytes.readUInt32LE(at), bytes.length - at - CHUNK_HEAD);
}

/** Why the page could not draw a model, with what to do, or undefined when it can. */
function faultOf(content, held) {
  const isList = value => Array.isArray(value) && value.every(item => item !== null && typeof item === 'object');
  const odd = LISTS.find(key => content[key] !== undefined && !isList(content[key])) ?? (content.meshes?.every(({ primitives }) => isList(primitives)) === false ? 'primitives' : undefined);
  if (odd) return `its "${odd}" is not a list of objects, export it again`;
  const { buffers = [], bufferViews = [], accessors = [], images = [], materials = [], meshes = [], extensionsRequired } = content;
  if ([...buffers, ...images].some(({ uri }) => uri)) return 'must hold its buffers and pictures itself';
  if (extensionsRequired?.length) return `needs ${[extensionsRequired].flat().join(', ')}, which the page does not read: export it again without compression or extensions`;
  const parts = meshes.flatMap(({ primitives }) => primitives);
  if (!parts.length) return 'has no mesh to draw, export it again with one';
  for (const { attributes, material } of parts) {
    if (!accessors[attributes?.POSITION]) return 'a part has no positions, export it again';
    if (!accessors[attributes.NORMAL]) return 'a part has no normals, export it again with them';
    if (!materials[material]) return 'a part has no material, give it one of those in docs/making-models.md';
  }
  const past = what => `${what} goes past the data the file holds, export it again`;
  const isWithin = (from, length, end) => from >= 0 && length >= 0 && from + length <= end;
  const buffer = buffers.findIndex(({ byteLength }, i) => i > 0 || !isWithin(0, byteLength, held)); // a GLB holds one
  if (buffer >= 0) return past(`buffer ${buffer}`);
  const view = bufferViews.findIndex(({ buffer: of, byteOffset = 0, byteLength }) => !isWithin(byteOffset, byteLength, buffers[of]?.byteLength));
  if (view >= 0) return past(`buffer view ${view}`);
  const accessor = accessors.findIndex(({ bufferView, byteOffset = 0, componentType, type, count }) => {
    const size = COMPONENT_BYTES[componentType] * COMPONENTS[type], { byteLength, byteStride = size } = bufferViews[bufferView] ?? {};
    return !(count > 0) || (bufferView !== undefined && !isWithin(byteOffset, byteStride * (count - 1) + size, byteLength));
  });
  if (accessor >= 0) return past(`accessor ${accessor}`);
}

/**
 * @param {string} directory the office folder
 * @param {(line: string) => void} complain
 * @returns {{ versions: Record<string, string>, contents: Record<string, any>, files: Record<string, string> }}
 *   by name: the content hash and the glTF description; by address: the file. All empty when the folder has no models/
 */
export function readModelsFolder(directory, complain) {
  const folder = join(directory, 'models'), versions = {}, contents = {}, files = {};
  if (!existsSync(folder)) return { versions, contents, files };
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const file = `models/${entry.name}`, path = join(folder, entry.name), name = FILE_NAME.exec(entry.name)?.[1];
    if (entry.name.startsWith('.')) continue;
    if (entry.isSymbolicLink()) { complain(`${file}: is a symbolic link, put the file itself there`); continue; }
    if (!name || !entry.isFile()) { complain(`${file}: must be named with lowercase letters, digits, dashes and underscores, and end in .glb`); continue; }
    if (ENGINE_NAMES.has(name)) { complain(`${file}: is the name of a model of the engine, choose another`); continue; }
    if (statSync(path).size > MAX_BYTES) { complain(`${file}: is over ${MAX_BYTES} bytes`); continue; }
    const bytes = readFileSync(path), content = contentOf(bytes);
    if (!content) { complain(`${file}: is not a GLB`); continue; }
    const fault = faultOf(content, heldBytes(bytes));
    if (fault) { complain(`${file}: ${fault}`); continue; }
    versions[name] = modelVersion(bytes);
    contents[name] = content;
    files[`/${OFFICE_MODELS}${name}.glb`] = path;
  }
  return { versions, contents, files };
}
