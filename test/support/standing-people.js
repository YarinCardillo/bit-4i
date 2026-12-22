// The office with people whose place is on their feet: the invented office has everybody at a desk.
import { createAgentPlaces } from '../../src/shared/agent-places.js';
import { map } from './office.js';

/** The office's map with this many people standing on its open floor, the same ones each time. */
export function withStanding(count) {
  const places = createAgentPlaces(map, { x: -1, z: 1 });
  let turn = 0;
  const random = () => (turn = (turn + 0.618) % 1), spots = [];
  while (spots.length < count) spots.push(places.stroll(null, spots, random));
  const blocks = spots.map(({ x, z }, i) => ({ id: `standing-${i + 1}`, kind: 'person', label: 'Standing', pos: [x, 0, z], rot: 0 }));
  return { ...map, zones: [...map.zones, { name: 'Standing people', blocks }] };
}
