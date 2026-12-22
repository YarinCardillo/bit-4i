import { Box3 } from 'three';
import { createFamilyFigure } from '../scene/figure-families.js';
import { addEmberMotes, floatCrown, wearOnHead } from '../scene/figure-headwear.js';
import { COLOURS } from '../shared/agent-look.js';
import { gaitOf } from '../shared/agent-gait.js';
import { momentAt } from '../shared/agent-moments.js';
import { applyPose } from './agent-poses.js';
import { buildWalkGrid, findPath } from '../shared/walk-grid.js';
import { departureRoute, smooth } from '../shared/elevator.js';
import { HOP_METRES, WALK_SPEED } from '../shared/script-walk.js';

const MONITOR_RANGE = 1.6;
// Metres over the figure's highest part: the tilted camera draws the back of the head higher than its centre.
const SPEECH_CLEARANCE = .3;
// The body colour of each game form, taken from the colours the agent figures already have.
const FORM_COLOUR = { mint: COLOURS[3], coral: COLOURS[0], ink: COLOURS[1], golden: COLOURS[2] };
const GERMOGLIO = { family: 'germoglio', species: 'cat' };

/** The shared agent figure, with the game's headwear, effect and crown as separate layers. userData.arms and userData.legs are its limb joints, userData.agent the figure to pose. */
export function creatureFigure({ agentId, equippedBySlot, crowned, model = GERMOGLIO }, patchLocalReceiver) {
  const { form, head, effect } = equippedBySlot;
  const agent = createFamilyFigure(model, { colour: FORM_COLOUR[form], seed: agentId }, patchLocalReceiver);
  const figure = agent.root;
  figure.name = 'agent:' + agentId;
  figure.userData.color = agent.nameColour;
  figure.userData.head = agent.head;
  figure.userData.arms = agent.arms;
  figure.userData.agent = agent;
  figure.userData.legs = agent.legs;
  figure.userData.dispose = agent.dispose;
  if (effect === 'emberMotes') addEmberMotes(figure);
  wearOnHead(agent, head);
  if (crowned) floatCrown(agent);
  figure.userData.speechHeight = new Box3().setFromObject(figure, true).max.y + SPEECH_CLEARANCE;
  return figure;
}

/**
 * Legs, arms and idle glances of a game figure, which walk() only moves about. seconds is the clock the poses
 * run on and dt the time since the last pose; reduced motion passes 0 for both and gets the still pose.
 * activity is the pose of a figure that stands still (code, reward, sink: see agent-poses.js), idle when there is none;
 * now and then one of its moments (agent-moments.js) breaks it up.
 */
export function animate(figure, { seconds, isMoving, dt, activity = 'idle', isSeated = false }) {
  const agent = figure.userData.agent;
  agent.gait ??= gaitOf({ id: figure.name, look: { species: agent.species } }).walk;
  const moment = isMoving || !seconds ? null : momentAt(figure.name, activity, seconds);
  applyPose(agent, figure.userData.props ?? {}, { activity: isMoving ? 'walk' : activity, moment, time: seconds, cycle: (seconds * WALK_SPEED / agent.gait.stride) % 1,
    gait: agent.gait, isMoving, isSeated, lookYaw: null, dt });
}

/** Interpolate only along the server's walkable segments. Return true at the destination. */
export function walk(figure, script, now, reduced) {
  const { route, startedAt } = script;
  let left = Math.max(0, now - startedAt) * WALK_SPEED / 1000;
  if (!reduced) {
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i];
      if (b.warp) {
        // The fade is a shrink: the crowd draws every figure with shared materials, which carry no opacity per figure.
        if (left < 2 * HOP_METRES) {
          const isOut = left < HOP_METRES;
          const spot = isOut ? a : b;
          figure.position.set(spot.x, 0, spot.z);
          figure.scale.setScalar(isOut ? 1 - smooth(left / HOP_METRES) : smooth((left - HOP_METRES) / HOP_METRES));
          return false;
        }
        left -= 2 * HOP_METRES;
        continue;
      }
      const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
      if (left < length) {
        figure.scale.setScalar(1);
        figure.position.set(a.x + dx * left / length, 0, a.z + dz * left / length);
        figure.rotation.y = Math.atan2(dx, dz);
        return false;
      }
      left -= length;
    }
  }
  const end = route.at(-1);
  figure.scale.setScalar(1);
  figure.position.set(end.x, 0, end.z);
  figure.rotation.y = -.65;
  return true;
}

/**
 * A departed script has already released its seat. Walk the remaining figure out to entry, or with byLift to the
 * doors of the bot shaft (which the caller then rides down); a figure the shaft cannot be reached from walks to entry.
 */
export function exitRoute(map, figure, event, { byLift = false } = {}) {
  if (!event?.place?.point) return;
  const lift = byLift && departureRoute(map, figure.position);
  if (lift) return { route: lift, startedAt: event.at, byLift: true };
  const route = findPath(buildWalkGrid(map), figure.position, event.place.point);
  if (route) return { route, startedAt: event.at };
}

/** A seat can be a desk or chair. Use only its nearest adjacent monitor. */
export function seatMonitor(registry, id) {
  const seat = registry.byId.get(id);
  if (!seat) return;
  let best, distance = MONITOR_RANGE;
  for (const block of registry.blocks) {
    if (block.userData.kind !== 'monitor') continue;
    const d = Math.hypot(block.position.x - seat.position.x, block.position.z - seat.position.z);
    if (d < distance) {
      best = block.userData.id;
      distance = d;
    }
  }
  return best;
}

/** Turn a figure toward a point on the floor. */
export function face(figure, point) {
  figure.rotation.y = Math.atan2(point.x - figure.position.x, point.z - figure.position.z);
}
