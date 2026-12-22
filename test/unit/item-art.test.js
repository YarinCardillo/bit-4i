import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_ART } from '../../src/viewer/item-art.js';
import { SLOTS } from '../../server/cosmetics.js';
import { STRINGS } from '../../src/ui/strings.js';

test('EveryDroppableItem_HasAPictureANameAndALine', () => {
  for (const id of Object.keys(SLOTS)) {
    const { rows, colours } = ITEM_ART[id];
    assert.equal(rows.length, 12, id);
    for (const row of rows) assert.equal(row.length, 12, id);
    for (const cell of rows.join('')) assert.ok(cell === '.' || colours[cell], `${id}: no colour for ${cell}`);
    assert.ok(STRINGS[id] && STRINGS['lore_' + id], id);
  }
});
