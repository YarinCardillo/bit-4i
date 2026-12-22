import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Color } from 'three';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { setSaturation, getSaturation, saturate } = await import('../../src/scene/saturation.js');
const { recolourVividPalette, recolourGround, vividGroundColor } = await import('../../src/scene/vivid-palette.js');
const { MAT } = await import('../../src/scene/materials.js');

const saturationOf = (color) => new Color(color).getHSL({}).s;
beforeEach(() => setSaturation(0));

test('the palette uses the measured lawn, paving, and foliage colours', () => {
  recolourVividPalette();
  assert.equal(vividGroundColor('#243b2f'), '#ceddb1');
  assert.equal(vividGroundColor('#334155'), '#c8baa2');
  assert.equal(MAT.plantGreen.color.getHexString(), 'b6d399');
});

test('setSaturation(50) raises saturation by half, greys barely move, and bad values count as 0', () => {
  setSaturation(50);
  assert.equal(getSaturation(), 50);
  assert.ok(Math.abs(saturationOf(saturate('#a2ba70')) - saturationOf('#a2ba70') * 1.5) < 0.01);
  assert.ok(saturationOf(saturate('#808080')) < 0.01);
  for (const bad of [-20, 'abc', undefined]) { setSaturation(bad); assert.equal(getSaturation(), 0); }
});

test('recolouring follows the slider both ways: shared materials and ground return to the palette as drawn', () => {
  recolourVividPalette();
  const drawn = MAT.plantGreen.color.clone();
  const drawnGround = vividGroundColor('#243b2f');
  setSaturation(100);
  recolourVividPalette();
  assert.ok(saturationOf(MAT.plantGreen.color) > saturationOf(drawn) + 0.05);
  assert.notEqual(vividGroundColor('#243b2f'), drawnGround);
  const ground = { userData: { groundHex: '#243b2f' }, color: new Color(drawnGround) };
  recolourGround([{ source: ground }, { source: { userData: {}, color: new Color('#123456') } }]);
  assert.equal('#' + ground.color.getHexString(), vividGroundColor('#243b2f'));
  setSaturation(0);
  recolourVividPalette();
  recolourGround([{ source: ground }]);
  assert.ok(MAT.plantGreen.color.equals(drawn));
  assert.equal('#' + ground.color.getHexString(), drawnGround);
});

test('the tufts are recoloured from the ground colour when the slider moves', async () => {
  const { buildGrass } = await import('../../src/scene/grass.js');
  const { toonMaterial } = await import('../../src/scene/toon.js');
  const lawn = { color: '#243b2f', at: [0, 0, 0], size: [8, 1, 8] };
  const tufts = buildGrass([lawn], [], vividGroundColor, toonMaterial);
  const first = () => new Color().fromArray(tufts.instanceColor.array, 0);
  const drawn = first();
  setSaturation(100);
  tufts.userData.recolour();
  assert.ok(saturationOf(first()) > saturationOf(drawn));
  setSaturation(0);
  tufts.userData.recolour();
  assert.ok(first().equals(drawn));
});
