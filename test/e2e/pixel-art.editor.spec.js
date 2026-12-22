import { test, expect } from '@playwright/test';
import { Color } from 'three';
import { office } from '../support/office.js';
import { samplePosition } from '../support/upscale.js';

async function openReception(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?debug&clock=2026-06-22T12:00&weather=clear');
  await page.waitForFunction(() => window.__dbg?.editor);
}

// One art pixel is 3 device pixels on every screen (at DPR 1, 3 CSS pixels).
for (const [width, height, k] of [[1440, 900, 3], [390, 844, 3]]) {
  test('reception framing and integer upscale at ' + width, async ({ page }, info) => {
    const shaderErrors = [];
    page.on('console', message => {
      if (message.type() === 'error' && message.text().includes('WebGLProgram')) shaderErrors.push(message.text());
    });
    await page.setViewportSize({ width, height });
    await openReception(page);
    const metrics = await page.evaluate(deskId => {
      const { viewer, renderer, controls, activeCamera } = window.__dbg;
      const { viewport } = viewer.rig.pixelArt;
      const desk = viewer.registry.byId.get(deskId);
      const rect = renderer.domElement.getBoundingClientRect();
      return { x: rect.width / viewport.width, y: rect.height / viewport.height,
        width: rect.width, height: rect.height, orthographic: activeCamera.isOrthographicCamera,
        distance: controls.target.distanceTo(desk.position), metres: activeCamera.right - activeCamera.left };
    }, office.people.receptionist.desk);
    expect(metrics).toMatchObject({ x: k, y: k, orthographic: true });
    expect(metrics.distance).toBeLessThan(1);
    expect(metrics.width).toBeGreaterThanOrEqual(width);
    expect(metrics.height).toBeGreaterThanOrEqual(height);
    expect(metrics.metres).toBeCloseTo(width === 390 ? 6.5 : 15, 1);
    expect(shaderErrors).toEqual([]);
    const screenshot = info.outputPath('reception-' + width + '.png');
    await page.screenshot({ path: screenshot });
    await info.attach('noon-reception', { path: screenshot, contentType: 'image/png' });
  });
}

test('wheel and Vista zoom in whole steps, and the overview stops at 12 px/m on the building', async ({ page }) => {
  await openReception(page);
  const reading = () => page.evaluate(() => [window.__dbg.pixelsPerMetre, window.__dbg.viewer.rig.pixelScale]);
  await page.mouse.move(450, 320);
  await page.mouse.wheel(0, -100);
  await expect.poll(reading).toEqual([32, 3]);
  await page.mouse.wheel(0, 100);
  await expect.poll(reading).toEqual([24, 3]);
  await page.getByRole('button', { name: 'Vista', exact: true }).click();
  await page.getByRole('button', { name: 'Avvicina' }).click();
  await expect.poll(reading).toEqual([32, 3]);
  await page.getByRole('button', { name: 'Allontana' }).click();
  await expect.poll(reading).toEqual([24, 3]);
  await page.getByRole('button', { name: 'Panoramica' }).click();
  // The lower limit: the overview never goes below 12 art pixels per metre.
  await expect.poll(reading).toEqual([12, 3]);
  // Zooming out from there changes nothing.
  await page.getByRole('button', { name: 'Allontana' }).click();
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(400);
  expect(await reading()).toEqual([12, 3]);
});

test('static low-resolution frames move only in whole texels', async ({ page }) => {
  await openReception(page);
  const errors = await page.evaluate(async () => {
    const { controls, activeCamera, renderer, viewer } = window.__dbg;
    const { rig } = viewer, { target } = rig.pixelArt;
    const axis = controls.target.clone().set(1, 0, 0).applyQuaternion(activeCamera.quaternion);
    const start = activeCamera.position.clone(), aim = controls.target.clone();
    // The texel grid is the art density (pixelsPerMetre * fine).
    const phase = start.dot(axis) * rig.pixelArt.artPerMetre;
    const frame = async (fraction) => {
      const delta = (Math.round(phase) - phase + fraction) / rig.pixelArt.artPerMetre;
      activeCamera.position.copy(start).addScaledVector(axis, delta);
      controls.target.copy(aim).addScaledVector(axis, delta);
      await new Promise(requestAnimationFrame);
      const rgba = new Uint8Array(4 * target.width * target.height);
      renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, rgba);
      return rgba;
    };
    const base = await frame(0);
    if (new Set(base).size < 20) throw new Error('Empty reception frame');
    const differences = [];
    for (const f of [0.2, 0.4, 0.6, 1.2]) {
      const next = await frame(f);
      let mismatches = 0, count = 0;
      for (let y = 2; y < target.height - 2; y++) for (let x = 2; x < target.width - 2; x++) {
        const i = 4 * (y * target.width + x), j = i + 4 * Math.round(f);
        if ([0, 1, 2].some(c => Math.abs(next[i + c] - base[j + c]) > 1)) mismatches++;
        count++;
      }
      differences.push(mismatches / count);
    }
    return differences;
  });
  for (const fraction of errors) expect(fraction).toBeLessThan(0.001);
});

test('a quarter-screen-pixel pan blends just the edge of a three-pixel texel', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?debug&clock=2026-06-22T12:00&weather=clear');
  await page.waitForFunction(() => window.__dbg?.viewer.clockState);
  const [still, moved] = await page.evaluate(() => {
    const { viewer, renderer, activeCamera: camera, controls } = window.__dbg;
    const { rig } = viewer, density = rig.pixelArt.artPerMetre;
    const axis = controls.target.clone().set(1, 0, 0).applyQuaternion(camera.quaternion);
    const phase = camera.position.dot(axis) * density;
    const aim = controls.target.clone().addScaledVector(axis, (Math.round(phase) - phase) / density);
    const gl = renderer.getContext();
    return [0, 0.25].map(px => {
      rig.setPose(aim.clone().addScaledVector(axis, px / (3 * density)));
      rig.render();
      const row = new Uint8Array(gl.drawingBufferWidth * 4);
      gl.readPixels(0, Math.floor(gl.drawingBufferHeight / 2), row.length / 4, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
      return Array.from(row);
    });
  });
  // Find a high-contrast boundary. Compare the rendered result in linear light.
  const red = (row, x) => new Color().setScalar(row[x * 4] / 255).convertSRGBToLinear().r;
  let x = 2;
  const contrast = i => Math.abs(red(still, i) - red(still, i + 1));
  for (let i = 5; i + 1 < still.length / 4; i += 3) if (contrast(i) > contrast(x)) x = i;
  expect(contrast(x)).toBeGreaterThan(0.2);
  const weight = samplePosition((2.5 + 0.25) / 3, 1 / 3) - 0.5;
  const expected = red(still, x) * (1 - weight) + red(still, x + 1) * weight;
  expect(Math.abs(red(moved, x) - expected)).toBeLessThan(0.02);
  expect(Math.abs(red(moved, x - 1) - red(still, x - 1))).toBeLessThan(0.01);
});

test('only performance diagnostics can bypass the padded upscale pass', async ({ page }) => {
  const hasPadding = async (flags) => {
    await page.goto(`/?debug&clock=2026-06-22T12:00&weather=clear&${flags}`);
    await page.waitForFunction(() => window.__dbg?.editor);
    return page.evaluate(() => {
      const { target, viewport } = window.__dbg.viewer.rig.pixelArt;
      return target.width > viewport.width && target.height > viewport.height;
    });
  };

  expect(await hasPadding('perf=1&upscale=0')).toBe(false);
  expect(await hasPadding('upscale=0')).toBe(true);
  expect(await hasPadding('perf=1&upscale=off')).toBe(true);
});

test('blocks cast hard sun shadows onto the reception floor', async ({ page }) => {
  await openReception(page);
  const flags = await page.evaluate(() => {
    const { viewer, scene, renderer } = window.__dbg;
    const sun = scene.children.find(o => o.isDirectionalLight);
    return [renderer.shadowMap.enabled, renderer.shadowMap.type === 0, sun.castShadow, !!sun.shadow.map,
      viewer.registry.blocks.filter(b => !b.children.every(p => p.userData.isDrawnApart)).every(b => b.children.some(p => p.castShadow)),
      viewer.registry.blocks.filter(b => b.userData.isFloor).every(b => b.children.every(p => p.receiveShadow))];
  });
  expect(flags.every(Boolean)).toBe(true);
});

test.describe('touch zoom', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test('pinching changes density while the backing buffer keeps three device pixels per texel', async ({ page }) => {
    await openReception(page);
    const client = await page.context().newCDPSession(page);
    const pinch = (type, gap) => client.send('Input.dispatchTouchEvent', {
      type, touchPoints: gap ? [{ x: 195 - gap, y: 380, id: 1 }, { x: 195 + gap, y: 380, id: 2 }] : []
    });
    const density = () => page.evaluate(() => window.__dbg.pixelsPerMetre);
    await pinch('touchStart', 40);
    await pinch('touchMove', 50);
    await expect.poll(density).toBe(24);
    await pinch('touchMove', 40);
    await expect.poll(density).toBe(20);
    await pinch('touchEnd', 0);
    expect(await page.evaluate(() => window.__dbg.renderer.domElement.width / window.__dbg.viewer.rig.pixelArt.viewport.width)).toBe(3);
  });
});

test('returning to a saved pixel view restores the pan and zoom', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('camera-seeded')) {
      localStorage.setItem('bit-4i.view', JSON.stringify({ pixelsPerMetre: 16, camTarget: [7, 1, 2] }));
      sessionStorage.setItem('camera-seeded', '1');
    }
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?clock=2026-06-22T12:00&weather=clear');
  await page.getByRole('button', { name: 'Vista', exact: true }).click();
  await page.getByRole('button', { name: 'Avvicina' }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bit-4i.view'))))
    .toMatchObject({ pixelsPerMetre: 20, camTarget: [7, 1, 2] });
  await page.reload();
  await page.getByRole('button', { name: 'Vista', exact: true }).click();
  await page.getByRole('button', { name: 'Allontana' }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bit-4i.view'))))
    .toMatchObject({ pixelsPerMetre: 16, camTarget: [7, 1, 2] });
});
