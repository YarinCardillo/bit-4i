#!/usr/bin/env node
// Writes the map operations that name the furniture model of every block of a map from before the `model` field, from the
// rules in models.json of the office folder (BIT4I_OFFICE). Nothing is changed: apply them with scripts/bit4i.mjs.
//
//   node scripts/set-models.mjs <map.json> > ops.json     the operations; on stderr, the custom blocks no rule names
import { readFileSync } from 'node:fs';
import { modelOps } from '../server/map-models.js';

const [file] = process.argv.slice(2);
if (!file) {
  console.error('usage: node scripts/set-models.mjs <map.json> > ops.json');
  process.exit(2);
}
const map = JSON.parse(readFileSync(file, 'utf8'));
const ops = modelOps(map);
const named = new Set(ops.map(({ id }) => id));
const unnamed = map.zones.flatMap(({ blocks }) => blocks).filter(({ id, kind, model }) => kind === 'custom' && !model && !named.has(id));
console.log(JSON.stringify(ops, null, 2));
console.error(`${ops.length} operations. ${unnamed.length} custom blocks without a model keep their own parts:`);
for (const { id, label } of unnamed) console.error(`  ${id}  "${label}"`);
