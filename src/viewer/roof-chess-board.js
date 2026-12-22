import { Matrix4, Quaternion, Vector3 } from 'three';
import { squareCentre, squaresAfter } from '../scene/roof-chess.js';

const MOVE_MS = 900;
const LIFT = 0.35; // a moved piece passes over the others
const UP = new Vector3(0, 1, 0), ONE = new Vector3(1, 1, 1);

/**
 * Moves the pieces of the giant chess set, the first objects of the roof's batch.
 * @param {import('three').BatchedMesh} batch
 * @param {{ at: number[], rotY: number }[]} set the pieces as the batch holds them, in squaresAfter's order
 * @param {{ x: number, z: number }} centre
 */
export function createChessBoard(batch, set, centre) {
  const floor = set[0].at[1], matrix = new Matrix4(), turn = new Quaternion(), spot = new Vector3();
  let squares = squaresAfter([]), isKnown = false;
  /** @type {{ index: number, from: { x: number, z: number }, to: { x: number, z: number }, startedAt: number }[]} */
  let moving = [];
  /** @type {number[]} */
  let leaving = [];

  function put(index, { x, z }, lift = 0) {
    batch.setMatrixAt(index, matrix.compose(spot.set(x, floor + lift, z), turn.setFromAxisAngle(UP, set[index].rotY), ONE));
  }

  function settle() {
    for (const { index, to } of moving) put(index, to);
    for (const index of leaving) batch.setVisibleAt(index, false);
    moving = [];
    leaving = [];
  }

  const onBoard = () => set.map((_, index) => squares[index] !== null || leaving.includes(index));
  onBoard().forEach((isShown, index) => batch.setVisibleAt(index, isShown));

  // On a TV the rest of the batch comes from its ready-made pictures, and only the pieces are drawn (tv-office.js).
  batch.userData.showParts = part => {
    onBoard().forEach((isShown, index) => batch.setVisibleAt(index, isShown && part !== 'still'));
    for (let index = set.length; index < batch.maxGeometryCount; index++) batch.setVisibleAt(index, part !== 'moving');
  };

  return {
    /** The first position, and every one with reduced motion, is simply there. */
    setMoves(moves, isStill) {
      const next = squaresAfter(moves);
      if (isKnown && next.every((square, index) => square === squares[index])) return;
      settle();
      const startedAt = performance.now();
      next.forEach((square, index) => {
        const before = squares[index];
        if (square === before) return;
        if (square === null) leaving.push(index);
        else {
          const to = squareCentre(centre, square);
          batch.setVisibleAt(index, true);
          moving.push({ index, from: before ? squareCentre(centre, before) : to, to, startedAt });
        }
      });
      squares = next;
      if (!isKnown || isStill) settle();
      isKnown = true;
    },
    update() {
      if (!moving.length && !leaving.length) return;
      const now = performance.now();
      if (!moving.some(({ startedAt }) => now - startedAt < MOVE_MS)) return settle();
      for (const { index, from, to, startedAt } of moving) {
        const t = (now - startedAt) / MOVE_MS, eased = t * t * (3 - 2 * t);
        put(index, { x: from.x + (to.x - from.x) * eased, z: from.z + (to.z - from.z) * eased }, LIFT * Math.sin(Math.PI * t));
      }
    }
  };
}
