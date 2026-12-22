// The name a model is cached under: it changes when the file's content does.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

export const modelVersion = body => createHash('sha256').update(body).digest('hex').slice(0, 12);

/** The version of every model in a folder, by the path the page asks for it under. */
export const modelVersions = (publicDir, folder) => Object.fromEntries(readdirSync(new URL(`${folder}/`, publicDir))
  .filter(name => name.endsWith('.glb'))
  .map(name => [`${folder}/${name}`, modelVersion(readFileSync(new URL(`${folder}/${name}`, publicDir)))]));
