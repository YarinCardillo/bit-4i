// The player's own creature while their agent is not in the office: once per session it rides up from below into the
// pavilion while the camera already frames it, then steps out onto the lawn and waits there. Later loads and reduced
// motion skip the ride: it already stands on the lawn.
import { Group } from 'three';
import { walkOutPath, walkOutPoint } from '../shared/elevator.js';
import { addProps } from './agent-poses.js';
import { animate, creatureFigure } from './game-creatures.js';
import { createTwos } from './twos.js';

const POSE_HZ = 12; // on twos, as the game's figures
const STEP_OUT_SECONDS = 0.9;
const FRAME_BIAS = 0.3; // how far from the pavilion towards the stop the camera frames: both stay in the view
const STAND_HEADING = -0.65; // the heading of a game figure that stands still

/**
 * @param {any} viewer a viewer of the default look (it has an elevator)
 * @param {any} map the map, whose blocks the walk out goes round
 * @param {{ creature: any, isRiding: boolean }} options creature: see waitingCreature (agent-look.js), null for nobody
 * @returns the player's place on the lawn: show(creature) draws another one or nobody, figure is the one on it now;
 *   nothing on a map without the elevator
 */
export function arriveAsPlayer(viewer, map, { creature, isRiding }) {
  const { elevator, scene, rig, events, figureSpace } = viewer;
  if (!elevator) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const twos = createTwos(POSE_HZ);
  // The ride moves this group, so the creature on it can change at any time.
  const root = new Group();
  let figure = null, shown, phase = 'standing'; // or riding, walking

  function show(next) {
    const key = JSON.stringify(next);
    if (key === shown) return;
    shown = key;
    figure?.userData.dispose();
    figureSpace.remove(root);
    figure = next && creatureFigure(next);
    if (!figure) return;
    figure.name = 'player:' + next.agentId;
    figure.userData.props = addProps(figure.userData.agent);
    figure.rotation.y = STAND_HEADING;
    animate(figure, { seconds: 0, isMoving: false, dt: 0 });
    root.add(figure);
  }

  function step({ elapsed }) {
    if (!figure || document.hidden) return;
    // Every frame: where somebody stands in its place, it shows as soon as they leave.
    if (phase === 'standing') figureSpace.place(root);
    const isStill = motion.matches, posedAt = twos.advance(elapsed);
    if (posedAt !== null) animate(figure, { seconds: isStill ? 0 : posedAt, isMoving: phase === 'walking', dt: isStill ? 0 : 1 / POSE_HZ });
  }

  scene.add(root);
  events.addEventListener('frame', step);
  const place = { show, position: root.position, get figure() { return root.visible ? figure : null; } };
  const props = viewer.walkProps();
  if (!creature || !isRiding || motion.matches) {
    const { x, z } = walkOutPath(map, 'P1', props).at(-1);
    root.position.set(x, 0, z);
    show(creature);
    return place;
  }
  show(creature);
  phase = 'riding';
  const path = [];
  const { shaft: { id: shaftId } } = elevator.ride({ kind: 'player', direction: 'up', figure: root, onDone() {
    let start, previous;
    phase = 'walking';
    events.addEventListener('frame', function stepOut({ elapsed }) {
      start ??= elapsed;
      const t = Math.min(1, (elapsed - start) / STEP_OUT_SECONDS);
      const { x, z } = walkOutPoint(path, t);
      if (figure) figure.rotation.y = t === 1 ? STAND_HEADING : Math.atan2(x - root.position.x, z - root.position.z);
      root.position.set(x, 0, z);
      const accepted = !figure || figureSpace.place(root);
      if (!accepted) start += elapsed - (previous ?? elapsed);
      previous = elapsed;
      if (t === 1 && accepted) {
        phase = 'standing';
        events.removeEventListener('frame', stepOut);
      }
    });
  } });
  // At once, before the first frame: the camera frames the pavilion and the spot where the creature will stand.
  path.push(...walkOutPath(map, shaftId, props));
  const stop = path[path.length - 1];
  rig.setPose(elevator.centre.clone().set(elevator.centre.x + (stop.x - elevator.centre.x) * FRAME_BIAS, 0, elevator.centre.z + (stop.z - elevator.centre.z) * FRAME_BIAS));
  return place;
}
