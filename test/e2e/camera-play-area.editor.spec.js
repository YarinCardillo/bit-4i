import { devices, test, expect } from '@playwright/test';
import { routeOffice } from '../support/office.js';

const MARGIN = 2; // metres beyond the map's edge that the view centre may reach (viewport-pan.js)
const FAR = 6; // drags of several screens, repeated, so any leak past the edge shows

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ status: 404 }));
  await page.goto('/?debug&draw=off&clock=2026-12-14T12:00&weather=clear');
  await page.waitForFunction(() => window.__dbg?.viewer.clockState);
});

/** The map's footprint (roof deck and office) and the view centre, in metres. */
function footprint() {
  const { viewer, scene, controls } = window.__dbg;
  const deck = scene.getObjectByName('roof').getObjectByName('ground');
  const box = deck.children[0].geometry.boundingBox ?? (deck.children[0].geometry.computeBoundingBox(), deck.children[0].geometry.boundingBox);
  const bounds = box.clone().setFromObject(deck).union(box.clone().setFromObject(viewer.registry.worldGroup));
  return { min: [bounds.min.x, bounds.min.z], max: [bounds.max.x, bounds.max.z], target: [controls.target.x, controls.target.z] };
}

/** Where a footprint corner sits on screen, as a fraction of the half viewport from the centre. */
function cornerOnScreen([isMaxX, isMaxZ]) {
  const { viewer, activeCamera: camera, controls } = window.__dbg;
  const deck = window.__dbg.scene.getObjectByName('roof').getObjectByName('ground');
  deck.children[0].geometry.computeBoundingBox();
  const bounds = deck.children[0].geometry.boundingBox.clone().setFromObject(deck).union(
    deck.children[0].geometry.boundingBox.clone().setFromObject(viewer.registry.worldGroup));
  camera.updateMatrixWorld();
  const point = controls.target.clone().set(isMaxX ? bounds.max.x : bounds.min.x, bounds.min.y, isMaxZ ? bounds.max.z : bounds.min.z).project(camera);
  return { x: point.x, y: point.y };
}

async function setZoom(page, isMinimum) {
  await page.evaluate(isMinimum => {
    const { viewer } = window.__dbg;
    viewer.tour.focusOverview();
    if (!isMinimum) viewer.rig.pixelArt.setDensity(48, false);
  }, isMinimum);
}

async function expectInsideFootprint(page, message) {
  const { min, max, target } = await page.evaluate(footprint);
  for (const axis of [0, 1]) {
    expect(target[axis], `${message} (axis ${axis})`).toBeGreaterThanOrEqual(min[axis] - MARGIN - 0.01);
    expect(target[axis], `${message} (axis ${axis})`).toBeLessThanOrEqual(max[axis] + MARGIN + 0.01);
  }
}

/** drag(dx, dy) pulls the map by that many screen pixels, from the screen centre. */
async function expectEveryCornerReachable(page, drag, size, isMinimum) {
  for (const corner of [[false, false], [true, false], [false, true], [true, true]]) {
    await setZoom(page, isMinimum);
    let screen;
    for (let attempt = 0; attempt < 8; attempt++) {
      screen = await page.evaluate(cornerOnScreen, corner);
      if (Math.abs(screen.x) < 0.08 && Math.abs(screen.y) < 0.08) break;
      // Pull the corner exactly onto the centre; the pan stops at the margin if it cannot get there.
      const pull = value => Math.max(-2500, Math.min(2500, value));
      await drag(pull(-screen.x * size.width / 2), pull(screen.y * size.height / 2));
    }
    // Either the corner is at the centre, or the view centre is on the map's edge plus the margin at that corner.
    const { min, max, target } = await page.evaluate(footprint);
    const expected = [corner[0] ? max[0] + MARGIN : min[0] - MARGIN, corner[1] ? max[1] + MARGIN : min[1] - MARGIN];
    const isCentred = Math.abs(screen.x) < 0.08 && Math.abs(screen.y) < 0.08;
    const isAtMargin = Math.abs(target[0] - expected[0]) < 1 && Math.abs(target[1] - expected[1]) < 1;
    expect(isCentred || isAtMargin, `corner ${corner}: on screen ${JSON.stringify(screen)}, view centre ${target}, margin point ${expected}`).toBe(true);
  }
}

const DIRECTIONS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1]];

async function expectInsideAfterFarDrags(page, drag, isMinimum) {
  for (const direction of DIRECTIONS) {
    await setZoom(page, isMinimum);
    for (let i = 0; i < FAR; i++) await drag(...direction);
    await expectInsideFootprint(page, `view centre after dragging far ${direction}`);
    expect(await page.evaluate(() => window.__dbg.viewer.rig.pixelArt.pixelsPerMetre)).toBeGreaterThanOrEqual(12);
  }
}

const mouseDrag = page => async (dx, dy) => {
  await page.mouse.move(720, 450);
  await page.mouse.down();
  await page.mouse.move(720 + dx, 450 + dy, { steps: 20 });
  await page.mouse.up();
};

const touchDrag = page => {
  const sent = page.context().newCDPSession(page);
  const send = async (type, x, y) => (await sent).send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }]
  });
  return async (dx, dy) => {
    await send('touchStart', 195, 422);
    for (let step = 1; step <= 20; step++) await send('touchMove', 195 + dx * step / 20, 422 + dy * step / 20);
    await send('touchEnd');
  };
};

for (const isMinimum of [true, false]) {
  const label = isMinimum ? 'at minimum zoom' : 'at maximum zoom';

  test(`mouse: every roof corner reaches the view centre ${label}`, async ({ page }) => {
    await setZoom(page, isMinimum);
    await expectEveryCornerReachable(page, mouseDrag(page), { width: 1440, height: 900 }, isMinimum);
  });

  test(`mouse drags very far ${label} keep the view centre on the map`, async ({ page }) => {
    await expectInsideAfterFarDrags(page, async (dx, dy) => mouseDrag(page)(4000 * dx, 4000 * dy), isMinimum);
  });

  test.describe(`iPhone ${label}`, () => {
    test.use(Object.fromEntries(Object.entries(devices['iPhone 13']).filter(([key]) => key !== 'defaultBrowserType')));

    test(`touch: every roof corner reaches the view centre ${label}`, async ({ page }) => {
      await setZoom(page, isMinimum);
      await expectEveryCornerReachable(page, touchDrag(page), { width: 390, height: 844 }, isMinimum);
    });

    test(`touch drags very far ${label} keep the view centre on the map`, async ({ page }) => {
      await expectInsideAfterFarDrags(page, async (dx, dy) => touchDrag(page)(3000 * dx, 3000 * dy), isMinimum);
    });
  });
}

test.describe('phone gestures', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('two fingers pan by their midpoint, stay on the map, and pinch zoom in whole steps', async ({ page }) => {
    const client = await page.context().newCDPSession(page);
    const send = (type, x = 195, y = 422, spread = 50) => client.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x: x - spread, y, id: 1 }, { x: x + spread, y, id: 2 }]
    });
    const density = () => page.evaluate(() => window.__dbg.viewer.rig.pixelArt.pixelsPerMetre);
    await setZoom(page, false);
    const start = (await page.evaluate(footprint)).target;
    await send('touchStart', 195, 422);
    for (let step = 1; step <= 16; step++) await send('touchMove', 195 - 8 * step, 422 + 4 * step, 50);
    await send('touchEnd');
    const end = (await page.evaluate(footprint)).target;
    expect(Math.hypot(end[0] - start[0], end[1] - start[1])).toBeGreaterThan(1);
    expect(await density()).toBe(48);
    await expectInsideFootprint(page, 'after a two-finger pan');

    await send('touchStart');
    await send('touchMove', 195, 422, 90);
    await send('touchEnd');
    await expect.poll(density).toBeGreaterThan(0);
    for (let i = 0; i < 12; i++) {
      await send('touchStart', 195, 422, 72);
      await send('touchMove', 195, 422, 30);
      await send('touchEnd');
    }
    await expect.poll(density).toBe(await page.evaluate(() => window.__dbg.viewer.rig.overviewDensity));
    expect(await density()).toBeGreaterThanOrEqual(12);
  });
});

// The building floats when the tower under the roof stops short of the city: open sky under or through it.
test('the tower carries the roof down to the city on all four sides, so the building never floats', async ({ page }) => {
  await page.waitForFunction(() => window.__dbg.scene.getObjectByName('roof-tower-deep'));
  const { deckBottom, towerTop, towerBottom, cityY, samples, holes } = await page.evaluate(() => {
    const { scene, controls } = window.__dbg;
    scene.updateMatrixWorld();
    const roof = scene.getObjectByName('roof');
    const isShown = object => !object || (object.visible && isShown(object.parent));
    const city = roof.children.find(o => o.material?.fragmentShader?.includes('cNightHaze') && isShown(o));
    const triangles = [];
    for (const mesh of ['roof-tower', 'roof-tower-deep'].map(name => roof.getObjectByName(name)).filter(isShown)) {
      const { position } = (mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry).attributes;
      for (let i = 0; i < position.count; i += 3) {
        triangles.push([0, 1, 2].map(k => controls.target.clone().fromBufferAttribute(position, i + k).applyMatrix4(mesh.matrixWorld)));
      }
    }
    const heights = triangles.flat().map(p => p.y);
    const deck = roof.getObjectByName('ground').children[0];
    deck.geometry.computeBoundingBox();
    const box = deck.geometry.boundingBox.clone().setFromObject(roof.getObjectByName('ground'));
    const liningBottom = box.clone().setFromObject(roof.getObjectByName('roof-pool-lining')).min.y;

    // Is (u, y) inside the triangle seen along the wall's normal?
    const covers = ([a, b, c], u, along, y) => {
      const side = (p, q) => (q[along] - p[along]) * (y - p.y) - (q.y - p.y) * (u - p[along]);
      const signs = [side(a, b), side(b, c), side(c, a)];
      const area = (b[along] - a[along]) * (c.y - a.y) - (b.y - a.y) * (c[along] - a[along]);
      return Math.abs(area) > 1e-6 && (signs.every(s => s >= -1e-6) || signs.every(s => s <= 1e-6));
    };
    let samples = 0;
    const holes = [];
    for (const [along, across] of [['x', 'z'], ['z', 'x']]) {
      for (const edge of [box.min[across], box.max[across]]) {
        // Faces of this wall: flat in `across`, on this half of the building.
        const wall = triangles.filter(t => t.every(p => Math.abs(p[across] - t[0][across]) < 1e-3) && Math.abs(t[0][across] - edge) < 5);
        for (let u = box.min[along] + 0.53; u < box.max[along]; u += 1.9) {
          for (let y = liningBottom - 0.13; y > city.position.y; y -= 0.7) {
            samples++;
            if (!wall.some(t => covers(t, u, along, y))) holes.push(`${across}=${edge} ${along}=${u.toFixed(1)} y=${y.toFixed(1)}`);
          }
        }
      }
    }
    return { deckBottom: box.min.y, towerTop: Math.max(...heights), towerBottom: Math.min(...heights), cityY: city.position.y, samples, holes };
  });
  expect(towerTop, 'the tower meets the deck').toBeGreaterThanOrEqual(deckBottom);
  expect(towerBottom, 'the tower reaches the city').toBeLessThanOrEqual(cityY + 0.01);
  expect(samples).toBeGreaterThan(1000);
  expect(holes.slice(0, 5), `${holes.length} holes in the facade`).toEqual([]);
});

// The tower is cut where it meets the city plane, far under the clouds: the building floats when that base is on
// screen, or when the screen edge looks past the city into empty sky.
function cutOnScreen() {
  const { scene, activeCamera: camera, controls } = window.__dbg;
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  const roof = scene.getObjectByName('roof');
  const city = roof.children.find(o => o.material?.fragmentShader?.includes('cNightHaze'));
  const tower = roof.getObjectByName('roof-tower-deep');
  tower.geometry.computeBoundingBox();
  const { min, max } = tower.geometry.boundingBox.clone().applyMatrix4(tower.matrixWorld);
  const point = (x, y, z) => controls.target.clone().set(x, y, z);
  // The camera sees the west and south walls.
  const base = [];
  for (let z = min.z; z <= max.z; z += 1) base.push(point(min.x, min.y, z));
  for (let x = min.x; x <= max.x; x += 1) base.push(point(x, min.y, max.z));
  const baseOnScreen = base.map(p => p.project(camera)).filter(p => Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1).length;
  const half = city.geometry.boundingBox ?? (city.geometry.computeBoundingBox(), city.geometry.boundingBox);
  const sky = [-1, 0, 1].flatMap(x => [-1, 0, 1].map(y => [x, y])).filter(([x, y]) => {
    const from = point(x, y, -1).unproject(camera), along = point(x, y, 1).unproject(camera).sub(from);
    const hit = from.addScaledVector(along, (city.position.y - from.y) / along.y).sub(city.position);
    return !(along.y < 0 && Math.abs(hit.x) <= half.max.x && Math.abs(hit.z) <= half.max.z);
  });
  return { baseSamples: base.length, baseOnScreen, sky };
}

async function expectBuildingNeverFloats(page, drag) {
  const { width, height } = page.viewportSize();
  await page.waitForFunction(() => window.__dbg.scene.getObjectByName('roof-tower-deep'));
  const expectGrounded = async message => {
    const { baseSamples, baseOnScreen, sky } = await page.evaluate(cutOnScreen);
    expect(baseSamples).toBeGreaterThan(100);
    expect(baseOnScreen, `${message}: points of the tower's base on screen`).toBe(0);
    expect(sky, `${message}: screen points that see past the city`).toEqual([]);
  };
  for (const [dx, dy] of DIRECTIONS) {
    await setZoom(page, true);
    await expectGrounded('at minimum zoom');
    // One screen at a time, so a base that shows on the way to the limit is caught too.
    for (let step = 1; step <= 4; step++) {
      await drag(dx * width, dy * height);
      await expectGrounded(`after ${step} drags towards ${[dx, dy]}`);
    }
  }
}

test.describe('the cut under the building, desktop', () => {
  test.use({ viewport: { width: 1126, height: 900 } });

  test('at minimum zoom and the drag limits the desktop view never shows where the building is cut', async ({ page }) => {
    await expectBuildingNeverFloats(page, mouseDrag(page));
  });
});

test.describe('the cut under the building, phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

  test('at minimum zoom and the drag limits the phone view never shows where the building is cut', async ({ page }) => {
    await expectBuildingNeverFloats(page, touchDrag(page));
  });
});
