import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Color, Mesh, BoxGeometry, ShaderLib } from 'three';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildGrass, bladeAtlas, patchBladeShader, lawnToneAt, FLOWER_COLOURS, FLOWER_SPRITE, SPRITE_WIDTH, SPRITE_HEIGHT } = await import('../../src/scene/grass.js');
const { toonMaterial } = await import('../../src/scene/toon.js');
const { vividGroundColor } = await import('../../src/scene/vivid-palette.js');

const lawn = { color: '#243b2f', at: [0, 0, 0], size: [40, 1, 40] };

test('a map with no ground returns an empty grass group', () => {
  const grass = buildGrass([], [], vividGroundColor, toonMaterial);
  assert.ok(grass.isGroup);
  assert.equal(grass.children.length, 0);
});

test('the blade atlas has opaque blades and clear gaps in every sprite', () => {
  const { image } = bladeAtlas();
  const width = image.width;
  for (let s = 0; s <= FLOWER_SPRITE; s++) {
    let opaque = 0;
    for (let y = 0; y < SPRITE_HEIGHT; y++) for (let x = 0; x < SPRITE_WIDTH; x++) opaque += image.data[(y * width + s * SPRITE_WIDTH + x) * 4 + 3] === 255;
    assert.ok(opaque > 4 && opaque < SPRITE_WIDTH * SPRITE_HEIGHT / 2, `sprite ${s} has ${opaque} opaque texels`);
  }
});

test('grass blades take the lawn texel under their root, flowers come last in two colours', () => {
  const mesh = buildGrass([lawn], [], vividGroundColor, toonMaterial);
  const sprites = mesh.geometry.attributes.sprite.array;
  const firstFlower = sprites.indexOf(FLOWER_SPRITE);
  assert.ok(firstFlower > 0, 'some flowers');
  assert.ok(sprites.slice(firstFlower).every((s) => s === FLOWER_SPRITE), 'flowers after the grass');
  const petals = new Set();
  for (let i = firstFlower; i < mesh.count; i++) {
    const c = new Color().fromArray(mesh.instanceColor.array, i * 3);
    petals.add(FLOWER_COLOURS.findIndex((hex) => Math.abs(c.g / c.b - new Color(hex).g / new Color(hex).b) < 0.1));
  }
  assert.deepEqual([...petals].sort(), [0, 1]);
  // Lightness jitter aside, a blade's green/red ratio is the lawn's at its root.
  const at = mesh.instanceMatrix.array.slice(12, 15);
  const expected = new Color(lawnToneAt(lawn, at[0], at[2])).multiply(new Color(vividGroundColor(lawn.color)));
  const got = new Color().fromArray(mesh.instanceColor.array, 0);
  assert.ok(Math.abs(got.g / got.r - expected.g / expected.r) / (expected.g / expected.r) < 0.15);
});

test('no tuft grows inside a block footprint', () => {
  const desk = new Mesh(new BoxGeometry(2, 1, 2));
  desk.position.set(3, 1, 3);
  desk.updateMatrixWorld();
  const mesh = buildGrass([lawn], [desk], vividGroundColor, toonMaterial);
  for (let i = 0; i < mesh.count; i++) {
    const [x, , z] = mesh.instanceMatrix.array.slice(i * 16 + 12, i * 16 + 15);
    assert.ok(!(Math.abs(x - 3) < 1.1 && Math.abs(z - 3) < 1.1), `tuft at ${x}, ${z}`);
  }
});

test('the blade shader finds every anchor in three\'s toon shader and lights the blade at its root', () => {
  const shader = { vertexShader: ShaderLib.toon.vertexShader };
  patchBladeShader(shader);
  assert.match(shader.vertexShader, /vec4 worldPosition = vec4\(root, 1\.0\);/);
  assert.match(shader.vertexShader, /vViewPosition = - \(viewMatrix \* vec4\(root, 1\.0\)\)\.xyz;/);
  assert.throws(() => patchBladeShader({ vertexShader: 'void main() {}' }), /anchor/);
});
