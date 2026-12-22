import { test, expect } from '@playwright/test';
import { indoorFloorRects } from '../../src/shared/floor-footprints.js';
import { roomRegions } from '../../src/shared/room-regions.js';
import { installFakeFrames } from '../support/page-hooks.js';
import { map, office, officeTime, routeOffice } from '../support/office.js';

const NIGHT = '/?debug&clock=2026-12-14T21:00&weather=clear&screen=on&rooms=lit'; // how a lit office looks, whoever is in
const DAY = NIGHT.replace('21:00', '12:00');

test.use({ viewport: { width: 940, height: 600 }, timezoneId: 'Europe/Paris', reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(officeTime('21:00', '2026-12-14'));
  await page.addInitScript(installFakeFrames);
});

test('at 21:00 the ceiling lights the offices and the corridor alike, and no office is left out', async ({ page }) => {
  const { regions, centre, labelAt } = roomRegions(map, indoorFloorRects(map));
  const desks = map.zones.flatMap(zone => zone.blocks.filter(block => block.kind === 'desk'));
  const deskRooms = [...new Set(desks.map(({ pos: [x, , z] }) => labelAt(x, z)))];
  expect(deskRooms).not.toContain(0);
  expect(deskRooms.length).toBeGreaterThanOrEqual(8);

  // Sample an independent half-metre lattice of floor patches, inset from wall boundaries.
  const probes = deskRooms.map(label => regions[label - 1].map(centre).filter(([x, z]) =>
    Math.abs(x * 2 - Math.round(x * 2)) < 0.11 && Math.abs(z * 2 - Math.round(z * 2)) < 0.11
    && [[0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]].every(([dx, dz]) => labelAt(x + dx, z + dz) === label)));
  const { pos: [x, , z], parts: [{ size: [length] }] } = map.zones.flatMap(zone => zone.blocks).find(({ id }) => id === office.people.stops.mainCorridor.block);
  const corridor = [-0.35, -0.1, 0.15, 0.4].map(share => [x + share * length, z]);
  await page.setViewportSize({ width: 4080, height: 2280 });
  // Keep the real floor materials and light the complete map, with furniture and walls out of the samples.
  const floorOnly = { ...map, zones: map.zones.map(zone => ({ ...zone, blocks: zone.blocks.filter(block => block.isFloor) })) };
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ json: { map: floorOnly, office, canEdit: false } }));
  await page.goto(NIGHT);
  await page.waitForFunction(() => window.__dbg?.viewer.clockState, null, { polling: 100 });

  const { hallway, floors } = await page.evaluate(({ map, probes, corridor }) => {
    const { viewer, renderer, scene } = window.__dbg;
    const { rig } = viewer;
    viewer.mapChanged(map);
    scene.getObjectByName('motes').visible = false;
    rig.cancelGlide();
    viewer.setTrailVisible(false);
    rig.pixelArt.setDensity(8, false);
    rig.setPose(rig.middle);
    window.__step(4, 100);
    const { upscaleTarget: target } = rig.pixelArt;
    const pixels = new Uint8Array(target.width * target.height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, pixels);
    const point = rig.controls.target.clone();
    function luma([x, z]) {
      point.set(x, 0, z).project(rig.camera);
      const col = Math.floor((point.x + 1) * target.width / 2);
      const row = Math.floor((point.y + 1) * target.height / 2);
      if (col < 2 || row < 2 || col > target.width - 3 || row > target.height - 3) return null;
      let total = 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const index = ((row + dy) * target.width + col + dx) * 4;
          total += 0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2];
        }
      }
      return total / 25;
    }
    const median = values => values.filter(value => value !== null).sort((a, b) => a - b)[Math.floor(values.length / 2)];
    return { floors: probes.map(points => median(points.map(luma))), hallway: corridor.map(luma) };
  }, { map, probes, corridor });

  expect(hallway.every(Number.isFinite)).toBe(true);
  expect(floors.every(Number.isFinite)).toBe(true);
  const corridorLuma = hallway.reduce((sum, sample) => sum + sample, 0) / hallway.length;
  const readings = JSON.stringify({ corridorLuma, floors });
  await test.info().attach('office floor brightness', { body: readings, contentType: 'application/json' });
  expect(corridorLuma, readings).toBeGreaterThan(90);
  for (const floor of floors) expect(Math.abs(floor / corridorLuma - 1), readings).toBeLessThan(0.2);
});

test('every desktop stays below the glare limit at 21:00', async ({ page }) => {
  await page.setViewportSize({ width: 4080, height: 2280 });
  // Keep the desks unobstructed while deriving the ceiling light from the complete layout.
  const desksAndFloors = { ...map, zones: map.zones.map(zone => ({ ...zone,
    blocks: zone.blocks.filter(block => block.isFloor || block.kind === 'desk') })) };
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ json: { map: desksAndFloors, office, canEdit: false } }));
  await page.goto(NIGHT);
  await page.waitForFunction(() => window.__dbg?.viewer.clockState, null, { polling: 100 });

  const peaks = await page.evaluate(map => {
    const { viewer, renderer, scene } = window.__dbg;
    const { rig, registry } = viewer;
    viewer.mapChanged(map);
    scene.getObjectByName('motes').visible = false;
    rig.cancelGlide();
    viewer.setTrailVisible(false);
    rig.pixelArt.setDensity(8, false);
    rig.setPose(rig.middle.setY(0.76));
    window.__step(4, 100);
    const { upscaleTarget: target } = rig.pixelArt;
    const pixels = new Uint8Array(target.width * target.height * 4);
    renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, pixels);
    const point = rig.controls.target.clone();
    return registry.blocks.filter(block => block.userData.kind === 'desk').map(desk => {
      const { localMinY, localSize: size } = desk.userData;
      const readings = [];
      for (const x of [-0.3, 0, 0.3]) {
        for (const z of [-0.2, 0, 0.2]) {
          desk.localToWorld(point.set(x * size.x, localMinY + size.y, z * size.z)).project(rig.camera);
          const col = Math.floor((point.x + 1) * target.width / 2);
          const row = Math.floor((point.y + 1) * target.height / 2);
          if (col < 0 || col >= target.width || row < 0 || row >= target.height) return null;
          const index = (row * target.width + col) * 4;
          readings.push(0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2]);
        }
      }
      return Math.max(...readings);
    });
  }, map);

  expect(peaks).toHaveLength(desksAndFloors.zones.flatMap(zone => zone.blocks.filter(block => block.kind === 'desk')).length);
  expect(peaks.every(Number.isFinite), JSON.stringify({ peaks })).toBe(true);
  await test.info().attach('desktop luminance', {
    body: JSON.stringify({ peaks }), contentType: 'application/json'
  });
  expect(Math.max(...peaks), JSON.stringify({ peaks })).toBeLessThanOrEqual(225);
});

test('at 21:00 only the offices where somebody still works are lit', async ({ page }) => {
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ status: 404 }));
  await page.goto(NIGHT.replace('&rooms=lit', ''));
  await page.waitForFunction(() => window.__dbg?.viewer.clockState, null, { polling: 100 });
  const rooms = await page.evaluate(() => {
    const { viewer, renderer } = window.__dbg, { rig, localLights, registry } = viewer;
    window.__step(12, 100);
    const { target } = rig.pixelArt, pixels = new Uint8Array(target.width * target.height * 4), middle = rig.controls.target.clone();
    const seen = {};
    for (const { position, userData } of registry.blocks) {
      if (userData.kind !== 'chair') continue;
      const room = localLights.roomAt(position.x, position.y, position.z), isLit = localLights.roomLevel[room] === 1;
      if (!localLights.deskRooms().has(room) || seen[isLit]) continue;
      rig.pixelArt.setDensity(24, false);
      rig.setPose(middle.copy(position).setY(0));
      window.__step(2, 100);
      const size = 60; // about two metres and a half of the office round the chair
      renderer.readRenderTargetPixels(target, Math.floor(target.width / 2) - size / 2, Math.floor(target.height / 2) - size / 2, size, size, pixels);
      let total = 0;
      for (let i = 0; i < size * size * 4; i += 4) total += 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
      seen[isLit] = total / size ** 2;
    }
    return seen;
  });
  expect(rooms.true, 'some offices are lit, some are dark').toBeGreaterThan(0);
  expect(rooms.false).toBeGreaterThan(0);
  expect(rooms.true).toBeGreaterThan(1.5 * rooms.false);
});

test('seated figures and the monitor remain readable at 21:00', async ({ page }) => {
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ status: 404 }));
  async function open(url) {
    await page.goto(url);
    await page.waitForFunction(() => window.__dbg?.viewer.clockState, null, { polling: 100 });
    await page.evaluate(() => { for (let frame = 0; frame < 24; frame++) window.__step(1, 100); });
  }
  /** Who is at a desk now, and the lit monitors that face the camera: [name, x, y, z]. */
  const inView = () => page.evaluate(() => {
    const { viewer, scene } = window.__dbg, { rig, registry } = viewer, toCamera = rig.camera.position.clone().sub(rig.controls.target).normalize();
    const people = scene.children.filter(({ name, visible }) => visible && /^(staff|colleague)-(?!crowd)/.test(name)).map(({ name, position: { x, z } }) => [name, x, 0.85, z]);
    const screens = registry.blocks.filter(({ userData }) => userData.kind === 'monitor').flatMap(monitor => {
      const face = monitor.children.find(part => part.material.emissive?.getHex()), centre = rig.controls.target.clone(), normal = centre.clone().set(0, 0, 1).transformDirection(monitor.matrixWorld);
      if (!face || normal.dot(toCamera) < 0.4) return [];
      face.geometry.computeBoundingBox();
      return [[monitor.userData.id, ...face.localToWorld(face.geometry.boundingBox.getCenter(centre)).toArray()]];
    });
    return { people, screens };
  });
  const sample = (points, size) => page.evaluate(({ points, size }) => {
    const { viewer, renderer, controls } = window.__dbg, { rig } = viewer, gl = renderer.getContext();
    viewer.setPinsVisible(false);
    rig.cancelGlide();
    rig.pixelArt.setDensity(32, false);
    return points.map(([, x, y, z]) => {
      rig.setPose(controls.target.clone().set(x, y, z));
      window.__step(1, 0);
      const data = new Uint8Array(size * size * 4);
      gl.readPixels((gl.drawingBufferWidth - size) >> 1, (gl.drawingBufferHeight - size) >> 1, size, size, gl.RGBA, gl.UNSIGNED_BYTE, data);
      let luma = 0, saturation = 0;
      for (let i = 0; i < data.length; i += 4) {
        luma += data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
        const high = Math.max(data[i], data[i + 1], data[i + 2]);
        saturation += (high - Math.min(data[i], data[i + 1], data[i + 2])) / Math.max(1, high);
      }
      return { luma: luma / size ** 2, saturation: saturation / size ** 2 };
    });
  }, { points, size });

  await open(DAY);
  const day = await inView();
  await open(NIGHT);
  const night = await inView();
  const seated = night.people.filter(([name, x, , z]) => day.people.some(([other, dayX, , dayZ]) => other === name && Math.hypot(x - dayX, z - dayZ) < 0.05));
  expect(seated.length, 'people at their desk at noon and at night').toBeGreaterThanOrEqual(2);
  expect(night.screens.length).toBeGreaterThan(0);
  const figures = await sample(seated, 18), [display] = await sample(night.screens.slice(0, 1), 9);
  await open(DAY);
  const daylight = await sample(seated, 18);
  const retained = daylight.map(({ saturation }, i) => figures[i].saturation / saturation), brightness = daylight.map(({ luma }, i) => figures[i].luma / luma);
  const readings = JSON.stringify({ seated, daylight, figures, display, retained, brightness });
  await test.info().attach('figure and monitor readings', { body: readings, contentType: 'application/json' });
  expect.soft(Math.min(...brightness), readings).toBeGreaterThanOrEqual(0.5);
  expect.soft(display.luma, readings).toBeGreaterThanOrEqual(40);
  expect(Math.min(...retained), readings).toBeGreaterThanOrEqual(0.7);
});

test('an office monitor emits light at 21:00 without a ceiling lamp', async ({ page }) => {
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ json: { map: {
    ground: [], indoorLights: [], zones: [{ name: 'Room', blocks: [
      { id: 'office-floor', kind: 'custom', isFloor: true, pos: [0, 0, 0],
        parts: [{ mat: 'oakFloor', size: [8, 0.16, 8], at: [0, -0.08, 0] }] },
      { id: 'monitor', kind: 'monitor', pos: [0, 0.76, 0], rot: -45 }
    ] }]
  }, office, canEdit: false } }));
  await page.goto(NIGHT);
  await page.waitForFunction(() => window.__dbg?.viewer.clockState, null, { polling: 100 });

  const screen = await page.evaluate(() => {
    const { viewer, renderer } = window.__dbg;
    const { rig, registry } = viewer;
    const monitor = registry.byId.get('monitor');
    const face = monitor.children.find(part => part.material.emissive?.getHex());
    const centre = rig.controls.target.clone();
    face.geometry.computeBoundingBox();
    face.localToWorld(face.geometry.boundingBox.getCenter(centre));
    rig.pixelArt.setDensity(48, false);
    rig.setPose(centre);
    window.__step(4, 100);

    const { target } = rig.pixelArt;
    const data = new Uint8Array(5 * 5 * 4);
    renderer.readRenderTargetPixels(target, Math.floor(target.width / 2) - 2, Math.floor(target.height / 2) - 2, 5, 5, data);
    let total = 0;
    for (let i = 0; i < data.length; i += 4) {
      total += data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
    }
    return { luma: total / 25, isEmissive: Boolean(face.material.emissiveMap) };
  });

  expect.soft(screen.isEmissive).toBe(true);
  expect(screen.luma).toBeGreaterThanOrEqual(40);
});
