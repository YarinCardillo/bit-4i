// Two days in a row of a page left open, on any map: whoever `watch` follows never jumps, pops in or out, crosses a wall or
// walks on the spot, and the elevator is always free again.
import assert from 'node:assert/strict';
import { buildWallGrid, crossesWall } from '../../src/shared/walk-grid.js';
import { boneOf } from '../support/crowd-bones.js';
import { at, office } from './office-fixture.js';

const { createFigureSpace } = await import('../../src/viewer/figure-space.js');
const { installOfficeStaff } = await import('../../src/viewer/office-staff.js');
const { installVisitors } = await import('../../src/viewer/visitors.js');

const DAY_SECONDS = 86_400, STEP = 0.2;
const MOST_STEP = 0.6, MOST_ON_THE_SPOT = 10, MOST_LOCKED = 20;
const SETTLE = 25; // seconds a page takes to find everybody's way when it opens, one a frame
const CUT_EVERY = 17, CUT_SETTLE = 1; // a view that has just come still puts people where they are by now
const HALF = { x: 11, z: 8 };

/**
 * @param {any} map
 * @param {number} days
 * @param {number} minutes of each day
 * @param {{ isTv?: boolean, views?: number[][], isExit?: (point: { x: number, z: number }) => boolean, from?: string, isWalled?: (name: string) => boolean }} [options] the views a TV cuts
 *   between; where a wall of the map is open to whoever walks; the hour it begins; who is held to the walls
 */
export function watch(map, days, minutes, { isTv = false, views: VIEWS = [[0, 0]], isExit = () => false, from: hour = '12:00:00', isWalled = name => name.startsWith('visitor') } = {}) {
  let skipped = 0, cutAt = 0, cuts = 0, view = VIEWS[0], busySince = null;
  const isNear = ({ x, z }, margin = 0) => Math.abs(x - view[0]) < HALF.x - margin && Math.abs(z - view[1]) < HALF.z - margin;
  const { scene, run, inTheCabin, viewer, now } = office(at(hour, '2026-12-21'), (viewer, options) => {
    const getTime = () => new Date(+options.getTime() + skipped * 1000);
    viewer.figureSpace = createFigureSpace(map);
    if (isTv) viewer.isInView = isNear;
    const { crowd } = installOfficeStaff(viewer, map, { getTime });
    installVisitors(viewer, map, { getTime, crowd });
    return { viewer };
  }, STEP, map);
  run(0);
  viewer.events.dispatchEvent({ type: 'frame', elapsed: 0 }); // the crowd's mesh is made
  const walls = buildWallGrid(map), seen = scene.children.filter(({ name }) => /^(staff|visitor)-/.test(name) && name !== 'staff-crowd')
    .map(figure => ({ figure, foot: boneOf(scene, 'staff-crowd', figure, 'foot_l'), x: 0, z: 0, step: 0, stillFor: 0, isVisible: false }));
  let moves = 0;
  for (let day = 0; day < days; day++) {
    const from = now();
    run(from + minutes * 60, seconds => {
      if (isTv && seconds >= cutAt) {
        view = VIEWS[cuts++ % VIEWS.length];
        cutAt = seconds + CUT_EVERY;
      }
      const isSettled = seconds - from > SETTLE && (!isTv || seconds - (cutAt - CUT_EVERY) > CUT_SETTLE);
      for (const person of seen) {
        const { figure, foot, isVisible } = person, { x, z } = figure.position, metres = Math.hypot(x - person.x, z - person.z);
        const where = `${figure.name} on day ${day + 1} at ${(seconds - from).toFixed(1)} s, ${person.x.toFixed(1)}, ${person.z.toFixed(1)} to ${x.toFixed(1)}, ${z.toFixed(1)}`;
        const height = foot.matrixWorld.elements[13], isStepping = Math.abs(height - person.step) > 0.01;
        person.stillFor = figure.visible && metres < 0.01 && isStepping ? person.stillFor + STEP : 0;
        if (isSettled && (!isTv || isNear(figure.position, 3))) {
          if (figure.visible !== isVisible) assert.ok(inTheCabin(figure), `${where}: ${isVisible ? 'vanished' : 'appeared'}`);
          else if (figure.visible && metres > 0) {
            moves++;
            assert.ok(metres < MOST_STEP, `${where}: a jump`);
            if (isWalled(figure.name) && !isExit(figure.position)) assert.ok(!crossesWall(walls, person, { x, z }), `${where}: through a wall`);
          }
          assert.ok(person.stillFor < MOST_ON_THE_SPOT, `${where}: walks on the spot`);
        }
        Object.assign(person, { x, z, step: height, isVisible: figure.visible });
      }
      busySince = viewer.elevator.isRiding ? busySince ?? seconds : null;
      assert.ok(busySince === null || seconds - busySince < MOST_LOCKED, `the elevator is locked at ${seconds}`);
    });
    skipped += DAY_SECONDS - (now() - from);
  }
  assert.ok(moves > 100, `${moves} steps seen`);
}
