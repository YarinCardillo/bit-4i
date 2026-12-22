// What a page gives away of the office before anybody signs in: its words, its blocks' ids and its places.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { office, map, settings } from './office.js';

const ROOT = new URL('../../', import.meta.url);
const SHORTEST = 8; // a shorter word may be anybody's

const textOf = folder => readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(file => /\.(m?js|jsx|css|html|json)$/.test(file))
  .map(file => readFileSync(join(folder, file), 'utf8')).join('\n');
export const sourcesOf = folders => folders.map(folder => textOf(fileURLToPath(new URL(folder, ROOT)))).join('\n');

export async function buildText(t) {
  const outDir = mkdtempSync(join(tmpdir(), 'bit4i-build-'));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  await build({ root: fileURLToPath(ROOT), logLevel: 'error', build: { outDir, copyPublicDir: false } });
  const text = textOf(outDir);
  assert.ok(text.includes('createViewer'), 'the build was read');
  return text;
}

const blocks = map.zones.flatMap(zone => zone.blocks);

export function wordsIn(text) {
  const words = [office.name, office.caption, ...office.bannerWords, ...Object.values(office.strings).flatMap(Object.values), ...Object.keys(office.panels), ...Object.values(office.panels).flatMap(({ words = [] }) => words), ...Object.keys(settings.companyNames), ...Object.values(settings.companyNames), ...map.zones.map(({ name }) => name), ...blocks.flatMap(({ id, label }) => [id, label]), ...office.tour.stops.map(({ title }) => title),
    ...Object.values(office.tour.titlesEn), ...office.tour.trail.map(({ note }) => note)];
  const whole = word => new RegExp(`(?<![A-Za-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`);
  return [...new Set(words)].filter(word => word?.length >= SHORTEST && whole(word).test(text));
}

/** Two words of an id in a row say more than one, which may be anybody's; the block's own model or kind is the engine's word. */
export function idPartsIn(text) {
  const parts = new Set(blocks.flatMap(({ id, model, kind }) => { const words = id.split('-'); return words.slice(1).map((word, i) => `${words[i]}-${word}`).filter(part => !(model ?? kind).includes(part)); }));
  return [...parts].filter(part => part.length >= SHORTEST && /[a-z]/.test(part) && text.includes(part));
}

export function placesIn(text) {
  const { outline, zones, elevator, lawnProps = [] } = office.roof;
  return [outline, ...Object.values(zones), elevator.landing, elevator.exitDoors, ...lawnProps.map(({ at }) => at)].filter(Boolean).map(place => place.join(', ')).filter(place => text.includes(place));
}
