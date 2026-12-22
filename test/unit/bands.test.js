import assert from 'node:assert/strict';
import test from 'node:test';
import { bandCopies, DESKTOP_CELL, PHONE_CELL } from '../../src/brand/bands.js';

for (const [width, height, cell, rows] of [[390, 844, PHONE_CELL, 8], [1280, 800, DESKTOP_CELL, 4]]) {
  test(`Bands_At${width}_EveryRowStartsAtItsOwnOffsetEdgeToEdge`, () => {
    const copies = bandCopies(width, height);
    const starts = new Map();
    for (const { row, x } of copies) starts.set(row, [...starts.get(row) ?? [], x]);
    assert.ok(starts.size >= rows, `${starts.size} rows`);
    assert.equal(new Set([...starts.values()].map(xs => xs[0])).size, starts.size);
    for (const xs of starts.values()) {
      assert.ok(xs[0] <= 10 * cell /* the gap between copies */ && xs.at(-1) < width && xs.at(-1) + 69 * cell >= width);
    }
  });
}

test('Bands_Phone_HasSmallerAndMoreCopiesThanDesktop', () => {
  assert.ok(PHONE_CELL < DESKTOP_CELL);
  assert.ok(bandCopies(390, 844).length > bandCopies(1280, 800).length);
});
