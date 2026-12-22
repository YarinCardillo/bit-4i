import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = { addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }), addEventListener() {} };
const { cardsWith } = await import('../../src/editor/catalogue.js');

test('Catalogue_AnOfficeModelNamedLikeEngineFurniture_ReplacesItsCard', () => {
  const engine = [{ key: 'chair', name: 'Sedia' }, { key: 'christmas-tree', name: 'Albero di Natale' }];
  const own = [{ key: 'christmas-tree', name: 'christmas-tree' }, { key: 'our-lamp', name: 'our-lamp' }];
  assert.deepEqual(cardsWith(engine, own).map(({ key }) => key), ['chair', 'christmas-tree', 'our-lamp']);
  assert.equal(cardsWith(engine, own).find(({ key }) => key === 'christmas-tree'), own[0]);
});
