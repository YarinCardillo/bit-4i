import { test, expect } from '@playwright/test';
import png from 'upng-js';

// Pictures of our own in place of the office's: two rooms side by side, nearer than anything drawn live.
const WIDTH = 900, HEIGHT = 700, STEP = 16;
const LIT = [200, 120, 37], UNLIT = [11, 64, 93], ROOMS = [1, 2];
const picture = texelAt => Buffer.from(png.encode([Uint8Array.from({ length: WIDTH * HEIGHT * 4 }, (_, i) => texelAt((i >> 2) % WIDTH)[i % 4]).buffer], WIDTH, HEIGHT, 0));
const pictures = {
  colour: picture(() => [...LIT, 255]), unlit: picture(x => [...UNLIT, ROOMS[x < WIDTH / 2 ? 0 : 1]]),
  normals: picture(() => [128, 128, 255, 255]), depth: picture(() => [0, 0, 0, 0])
};

test('TvPictures_ARoomsLightChanges_EveryFrameShowsIt_AndComesBackToTheSameColours', async ({ page }) => {
  const url = '/?tv=1&debug&clock=2026-12-21T21:00&weather=clear';
  await page.goto(url);
  await page.waitForFunction(() => window.__dbg?.viewer.clockState);
  const { quaternion, mapKey } = await page.evaluate(() => ({ quaternion: window.__dbg.activeCamera.quaternion.toArray(), mapKey: window.__dbg.tvOffice.mapKey }));
  await page.route('**/tv-office/**', route => {
    const kind = /-(\w+)\.png/.exec(route.request().url())?.[1];
    if (kind) return route.fulfill({ contentType: 'image/png', body: pictures[kind] });
    return route.fulfill({ json: { id: 'test', builtOn: '2026-12-21', states: ['21'], aliases: {}, plain: { 21: [] }, mapKey, quaternion, parity: [1, 0],
      steps: { [STEP]: { size: [WIDTH, HEIGHT], origin: [-WIDTH / 2, -HEIGHT / 2], tile: 1024, depthFrom: -1000, depthRange: 1 } } } });
  });
  await page.goto(url);
  await page.waitForFunction(() => window.__dbg?.viewer.rig.pixelArt.backdrop?.misses.reason === '' && !window.__dbg.viewer.rig.pixelArt.backdrop.isAwaited);
  const seen = await page.evaluate(step => {
    const { viewer, renderer, controls } = window.__dbg, { rig, scene } = viewer, { pixelArt } = rig, { roomLevel } = viewer.localLights;
    pixelArt.setDensity(step, false);
    rig.setPose(controls.target.clone().set(0, 0, 0));
    const { target } = pixelArt, texel = new Uint8Array(4);
    // One texel of each room, above and below the middle: the strips of a tile reach them in different frames.
    const look = () => [0.25, 0.75].flatMap(x => [0.1, 0.9].map(y => {
      renderer.readRenderTargetPixels(target, Math.round(target.width * x), Math.round(target.height * y), 1, 1, texel);
      return [...texel];
    }));
    return [[1, 1], [0, 1], [0, 0], [1, 0], [0, 1], [1, 1]].map(levels => {
      [roomLevel[1], roomLevel[2]] = levels;
      const frames = Array.from({ length: 30 }, () => { pixelArt.render(scene); return look(); });
      return { levels, frames };
    });
  }, STEP);
  for (const { levels, frames } of seen) {
    const colours = levels.flatMap(level => Array(2).fill([...(level ? LIT : UNLIT), 255]));
    for (const frame of frames) expect(frame).toEqual(colours);
  }
});
