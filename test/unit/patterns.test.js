import { test } from 'node:test';
import assert from 'node:assert/strict';

for (const name of ['parquet', 'tiles', 'carpet', 'wall', 'frost', 'lawn', 'pavers']) {
  test(name + ' repeats its motif across both seams at 24 texels per metre', async () => {
    const { patternTone, tileSizeOf, TILE_SIZE, TILE_METRES } = await import('../../src/scene/patterns.js');
    assert.equal(TILE_SIZE / TILE_METRES, 24);
    const size = tileSizeOf(name);
    const tones = new Set();
    for (let y = -2; y <= size; y++) for (let x = -2; x <= size; x++) {
      const tone = patternTone(name, x, y);
      tones.add(tone);
      assert.equal(patternTone(name, x + size, y), tone);
      assert.equal(patternTone(name, x, y + size), tone);
    }
    // Calm textures: carpet is a flat fill, tiles and pavers keep only their joints.
    assert.ok(tones.size >= (name === 'carpet' ? 1 : 2));
  });
}
