import { test, expect } from '@playwright/test';
import { office } from '../support/office.js';

// Past the page's 10 s model deadline: the local, fast e2e network never reaches it by itself.
const DELAY_MS = 12_000;
// Plan rectangles in map metres (x0, z0, x1, z1), see src/scene/roof-zones.js.
const { outline, zones: { northLawn, eastPiazza } } = office.roof;
const ZONES = { roofGarden: northLawn, plaza: eastPiazza, offices: outline };

/** Organic model triangles per zone: the roof's merged scenery, and the fitted models of the office blocks. */
function countModels(zones) {
  const dbg = window.__dbg;
  const counts = Object.fromEntries(Object.keys(zones).map(name => [name, 0]));
  const add = (x, z) => {
    for (const [name, [x0, z0, x1, z1]] of Object.entries(zones)) if (x >= x0 && x <= x1 && z >= z0 && z <= z1) counts[name]++;
  };
  // Only the models' opaque surface is painted per vertex; the mapped (toon) material keeps no name to go by.
  const isModel = o => o.isMesh && o.material?.vertexColors === true;
  dbg.scene.getObjectByName('roof')?.traverse(o => {
    if (!isModel(o) || o.isInstancedMesh) return;
    const { index, attributes: { position } } = o.geometry;
    const length = index?.count ?? position.count;
    for (let i = 0; i < length; i += 3) {
      const corners = [0, 1, 2].map(k => (index ? index.getX(i + k) : i + k));
      add(corners.reduce((sum, c) => sum + position.getX(c), 0) / 3, corners.reduce((sum, c) => sum + position.getZ(c), 0) / 3);
    }
  });
  for (const block of dbg.viewer.registry.blocks) {
    block.traverse(o => { if (isModel(o)) add(block.position.x, block.position.z); });
  }
  return counts;
}

const open = async page => {
  await page.goto('/?debug');
  await page.waitForFunction(() => window.__dbg?.viewer && !document.querySelector('.loading-screen'), null, { timeout: 90_000 });
};

test('models that arrive after the deadline appear in every zone without a reload', async ({ page }) => {
  await open(page);
  const normal = await page.evaluate(countModels, ZONES);
  for (const [zone, count] of Object.entries(normal)) expect(count, zone).toBeGreaterThan(0);

  let release;
  await page.route('**/models/organico/*.glb*', async route => {
    release ??= new Promise(resolve => setTimeout(resolve, DELAY_MS));
    await release;
    await route.continue();
  });
  await open(page);
  await expect.poll(() => page.evaluate(countModels, ZONES), { timeout: 60_000 }).toEqual(normal);
});
