import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { KINDS } from '../../src/shared/kinds-schema.js';
import { FURNITURE } from '../../src/shared/furniture.js';
import { STRINGS } from '../../src/ui/strings.js';

const FILES = ['src/editor', 'src/ui'].flatMap(dir => readdirSync(dir).filter(name => name.endsWith('.js') && name !== 'strings.js').map(name => `${dir}/${name}`));
// Names the browser gives to keys, not words a person reads.
const KEY_NAMES = new Set(['Escape', 'Enter', 'Delete', 'Backspace', 'Claude']);
// A stored name (the category 'Arredo') may be written in the code as data: shown() translates it when it is shown.
// A visible word starts with a capital then lower case letters: "Salvato", "Est / Ovest (x)", "Modifica non valida: ".
const LOOKS_VISIBLE = /^[A-Z][a-zà-ù]{2,}(?![A-Za-z])/;

const withoutComments = source => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/ \/\/ .*$/gm, '');
const literalsOf = source => [...source.matchAll(/'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g)].map(([, quoted, template]) => quoted ?? template.replace(/\$\{[^}]*\}/g, ''));

test('Editor_NoVisibleWordIsWrittenInTheComponents', () => {
  const found = FILES.flatMap(file => literalsOf(withoutComments(readFileSync(file, 'utf8')))
    .filter(literal => LOOKS_VISIBLE.test(literal.trim()) && !KEY_NAMES.has(literal) && !STRINGS[`word:${literal}`])
    .map(literal => `${file}: ${literal}`));
  assert.deepEqual(found, [], 'these words belong in src/ui/strings.js, read with text()');
});

test('Editor_EveryNameOfTheSchemaHasAnEnglishVersion', () => {
  const words = new Set();
  for (const { name, category, fields } of [...Object.values(KINDS), ...Object.values(FURNITURE)]) {
    words.add(name).add(category);
    for (const field of Object.values(fields ?? {})) {
      words.add(field.label);
      Object.values(field.options ?? {}).forEach(option => words.add(option));
    }
  }
  const missing = [...words].filter(word => !STRINGS[`word:${word}`]);
  assert.deepEqual(missing, []);
});
