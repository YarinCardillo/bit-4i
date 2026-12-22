// Whether a person of the scene stands between the camera and an agent, so the agent can be drawn through them.
import { Vector3 } from 'three';

// Metres on the screen plane: how far apart two figures still overlap, sideways and from the person's feet to their head.
const WIDTH = 0.5, HEIGHT = 1.2;
const at = new Vector3(), from = new Vector3();

/**
 * @param {Vector3} person feet, in the world
 * @param {Vector3} agent feet, in the world
 * @param {import('three').Camera} camera with an up to date world matrix
 */
export function isCovering(person, agent, camera) {
  at.copy(person).applyMatrix4(camera.matrixWorldInverse);
  from.copy(agent).applyMatrix4(camera.matrixWorldInverse);
  // The camera looks down -z: a larger z is nearer, and a nearer figure on the same floor sits lower on screen.
  return at.z > from.z && Math.abs(at.x - from.x) < WIDTH && from.y - at.y < HEIGHT;
}
