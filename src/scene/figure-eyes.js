// Where the eyes of a figure are, and what they look like. Each eye is its own point on the surface of the head, a set
// distance either side of where the head looks, projected through the camera: it follows the head as it turns,
// narrows as it turns away, keeps inside the head's outline, and is not drawn once it is edge-on.
// Sizes are in metres: a unit is 4 pixels at 48 px per metre, and sizes are rounded to whole art pixels at the pixel density in use.
import * as THREE from 'three';

export const EYE_UNIT = 1 / 12; // metres
const SURFACE_STEPS = 28, NORMAL_STEP = 0.002;
const OUTLINE_POINTS = 16; // of the ellipse a head casts
export const CELL = 52; // px: the largest eye (a chevron, 3 units at 192 px/m, is 48) and its glasses

const SHINE = '#fff3df', FRAME = '#6d7394';

/** The sizes in units of the shapes an eye takes besides open (which is the spec's own size). */
export const CAPSULE_SHAPES = { dot: [1, 1], slit: [1.5, 0.5], arc: [1.8, 1], closed: [1.8, 1] };
export const SCREEN_SHAPES = { dot: [1.5, 1.5], slit: [2, 0.5], arc: [2.4, 1], closed: [2.4, 1], glyph: [1.5, 3] };

/**
 * The shapes a head surface can have, in the head joint's space:
 *   ellipsoid  { centre, radii }
 *   rounded    { centre, half, radius }  a rounded box (the Germoglio's head, the Macchinetta's screen)
 * @typedef {{ type: string, centre: number[], radii?: number[], half?: number[], radius?: number }} HeadSurface
 * @typedef {{ name: string, x: number, y: number, units: number[], colour: string }} Decal
 * @typedef {{ surface: HeadSurface, row: number, apart: number, ink: string, units: number[], shapes: Record<string, number[]>, working: string, hasTwinShine?: boolean, decals?: Decal[] }} EyeSpec
 * row is the height of the eyes on the head and apart the distance of each from where the head looks, both in metres;
 * working is the shape of the eyes at work (a chevron on a screen, a dot on a face)
 */

const roundedDistance = ([x, y, z], [cx, cy, cz], half, radius) => {
  const q = [Math.abs(x - cx) - (half[0] - radius), Math.abs(y - cy) - (half[1] - radius), Math.abs(z - cz) - (half[2] - radius)];
  return Math.hypot(...q.map(v => Math.max(v, 0))) + Math.min(Math.max(...q), 0) - radius;
};

function frontOf(surface, x, y) {
  const [cx, cy, cz] = surface.centre;
  if (surface.type === 'ellipsoid') {
    const [a, b, c] = surface.radii, k = 1 - ((x - cx) / a) ** 2 - ((y - cy) / b) ** 2;
    if (k <= 0) throw new RangeError(`point ${x},${y} is beside the head`);
    return cz + c * Math.sqrt(k);
  }
  let inside = cz, outside = cz + surface.half[2] + 0.1;
  for (let i = 0; i < SURFACE_STEPS; i++) {
    const middle = (inside + outside) / 2;
    if (roundedDistance([x, y, middle], surface.centre, surface.half, surface.radius) <= 0) inside = middle; else outside = middle;
  }
  return inside;
}

const normalAt = (surface, x, y, z) => {
  if (surface.type === 'ellipsoid') {
    const [cx, cy, cz] = surface.centre, [a, b, c] = surface.radii;
    return new THREE.Vector3((x - cx) / a ** 2, (y - cy) / b ** 2, (z - cz) / c ** 2).normalize();
  }
  const distance = p => roundedDistance(p, surface.centre, surface.half, surface.radius), e = NORMAL_STEP;
  return new THREE.Vector3(distance([x + e, y, z]) - distance([x - e, y, z]), distance([x, y + e, z]) - distance([x, y - e, z]),
    distance([x, y, z + e]) - distance([x, y, z - e])).normalize();
};

/** A point of the head surface where a feature sits at x and y on the head's front, with the direction the surface faces. */
export function surfacePoint(surface, x, y) {
  const z = frontOf(surface, x, y);
  return { at: new THREE.Vector3(x, y, z), normal: normalAt(surface, x, y, z) };
}

const spotsCache = new WeakMap();
/** The points of a spec on its head, in the head's space: both eyes (left first), and its decals. Worked out once. */
export function spotsOf(spec) {
  let spots = spotsCache.get(spec);
  if (!spots) {
    spots = {
      eyes: [-1, 1].map(side => surfacePoint(spec.surface, side * spec.apart, spec.row)),
      decals: (spec.decals ?? []).map(decal => ({ ...decal, ...surfacePoint(spec.surface, decal.x, decal.y) }))
    };
    spotsCache.set(spec, spots);
  }
  return spots;
}

/** How far towards the camera the head reaches from its centre, along unit direction `sight` in the head's space. */
export function reachAlong({ type, radii, half, radius }, sight) {
  if (type === 'ellipsoid') return Math.hypot(sight.x * radii[0], sight.y * radii[1], sight.z * radii[2]);
  const inner = half.map(size => size - radius);
  return Math.abs(sight.x) * inner[0] + Math.abs(sight.y) * inner[1] + Math.abs(sight.z) * inner[2] + radius;
}

/** The point of the head's surface nearest the camera is reached from this one: the head's centre in its space. */
export function centreOf({ centre }) {
  return new THREE.Vector3(...centre);
}

const cosines = Array.from({ length: OUTLINE_POINTS }, (_, i) => Math.cos(2 * Math.PI * i / OUTLINE_POINTS));
const sines = Array.from({ length: OUTLINE_POINTS }, (_, i) => Math.sin(2 * Math.PI * i / OUTLINE_POINTS));

function hullOf(points) { // monotone chain
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => {
    const out = [];
    for (const point of list) { while (out.length > 1 && cross(out.at(-2), out.at(-1), point) <= 0) out.pop(); out.push(point); }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/**
 * The head's outline on screen, as a polygon of pixels from the camera. `project` takes a point of the head's space;
 * `axes` are the camera's right and up in the head's space and `scale` the head's size in pixels per metre.
 */
export function outlineOf(surface, project, axes, scale) {
  if (surface.type === 'rounded') { // the box's inner corners, each swollen by the radius
    const [hx, hy, hz] = surface.half.map(size => size - surface.radius), swell = surface.radius * scale, corners = [], points = [];
    for (const x of [-hx, hx]) for (const y of [-hy, hy]) for (const z of [-hz, hz]) {
      corners.push(project(new THREE.Vector3(surface.centre[0] + x, surface.centre[1] + y, surface.centre[2] + z)));
    }
    for (const [px, py] of hullOf(corners)) for (let i = 0; i < OUTLINE_POINTS; i++) points.push([px + swell * cosines[i], py + swell * sines[i]]); // only the hull's corners reach the swollen edge
    return hullOf(points);
  }
  const radii = surface.radii.map(r => r * scale);
  const [u, v] = axes, centre = project(new THREE.Vector3(...surface.centre));
  const sum = (p, q) => radii.reduce((total, r, i) => total + r * r * p[i] * q[i], 0);
  const uu = sum(u, u), uv = sum(u, v), vv = sum(v, v);
  const l11 = Math.sqrt(uu), l21 = uv / l11, l22 = Math.sqrt(Math.max(0, vv - l21 * l21));
  return cosines.map((cos, i) => [centre[0] + l11 * cos, centre[1] + l21 * cos + l22 * sines[i]]);
}

/** The horizontal stretch of a convex polygon at one height: [left, right], or null. */
function acrossAt(polygon, y) {
  let left = Infinity, right = -Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const [ax, ay] = polygon[i], [bx, by] = polygon[(i + 1) % polygon.length];
    if ((ay > y) === (by > y)) continue;
    const x = ax + (bx - ax) * (y - ay) / (by - ay);
    left = Math.min(left, x);
    right = Math.max(right, x);
  }
  return right >= left ? [left, right] : null;
}

/** The horizontal stretch that is inside a convex polygon all the way from bottom to top: [left, right], or null. Its left edge only bends right and its right edge left, so the two ends of the height are enough. */
function clearAcross(outline, bottom, top) {
  const low = acrossAt(outline, bottom), high = low && acrossAt(outline, top);
  if (!high) return null;
  const left = Math.max(low[0], high[0]), right = Math.min(low[1], high[1]);
  return right >= left ? [left, right] : null;
}

/**
 * Where a feature of w by h pixels centred at (x, y) goes on the art pixel grid (whole pixels plus `phase`) to lie
 * inside the outline: its lower left corner, at most `reach` pixels from its own place, or null when there is no room.
 */
export function placeInside(outline, { x, y, w, h }, phase, reach) {
  const left = Math.round(x - w / 2 - phase[0]) + phase[0], bottom = Math.round(y - h / 2 - phase[1]) + phase[1];
  let best = null, nearest = Infinity;
  for (let dy = -reach; dy <= reach; dy++) {
    const span = clearAcross(outline, bottom + dy, bottom + dy + h);
    if (!span) continue;
    const least = Math.ceil(span[0] - phase[0]) + phase[0], most = Math.floor(span[1] - w - phase[0]) + phase[0];
    if (least > most) continue;
    const at = Math.min(most, Math.max(least, left)), distance = Math.hypot(at - left, dy);
    if (distance < nearest && distance <= reach) { nearest = distance; best = { x: at, y: bottom + dy }; }
  }
  return best;
}

/**
 * Paints one eye or decal into a context whose origin is its top left: w by h pixels, inside a margin all round;
 * unit is the pixels of one unit (a twelfth of a metre).
 * Shapes: open (a capsule with a catchlight), dot, slit (a blink), closed (a sleeping curve), arc (a happy curve), glyph (a chevron).
 */
export function drawFeature(g, { name, shape, w, h, unit, margin = 0, ink, colour, hasTwinShine, side }) {
  const px = (fill, x, y, width, height) => { g.fillStyle = fill; g.fillRect(margin + x, margin + y, width, height); };
  const clear = (x, y) => g.clearRect(margin + x, margin + y, 1, 1);
  if (name === 'cheek') { g.globalAlpha = 0.85; px(colour, 0, 0, w, h); g.globalAlpha = 1; return; }
  if (name === 'mouth') { // a small smile: two corners and a floor
    const m = Math.max(1, Math.min(Math.round(h / 2), Math.floor(w / 3)));
    px(ink, 0, 0, m, m);
    px(ink, w - m, 0, m, m);
    px(ink, m, m, w - 2 * m, m);
    return;
  }
  const rows = Math.max(1, Math.round(unit / 2)); // the stroke of a curve or a chevron: half a unit
  if (shape === 'closed' || shape === 'arc') { // ∪ asleep, ∩ happy: the middle one row up or down, the ends the other way
    const isArc = shape === 'arc';
    for (let k = 0; k < w; k++) {
      const isEnd = w > 2 * rows && (k < rows || k >= w - rows);
      px(ink, k, isEnd === isArc ? rows : 0, 1, rows);
    }
  } else if (shape === 'glyph') { // a chevron, > on the left eye and < on the right: they point at each other
    for (let k = 0; k < h; k++) {
      const step = Math.min(k, h - 1 - k) * (w - rows) / Math.max(1, (h - 1) / 2);
      px(ink, side < 0 ? Math.round(step) : w - rows - Math.round(step), k, rows, 1);
    }
  } else { // open, dot or slit: a block with soft corners once there are pixels to spare
    px(ink, 0, 0, w, h);
    const least = Math.min(w, h), cut = least < 4 ? 0 : Math.floor(least / (hasTwinShine ? 4 : 3)); // three pixels without their corners are a plus sign
    for (let k = 0; k < cut; k++) for (const y of [k, h - 1 - k]) { for (let x = 0; x < cut - k; x++) { clear(x, y); clear(w - 1 - x, y); } }
    if (shape === 'open' && unit >= 2 && h >= 3) { // a catchlight half a unit square, so an open eye is never empty
      const shine = Math.max(1, Math.floor(unit / 2));
      px(SHINE, cut, cut, shine, shine);
      if (hasTwinShine && w >= 4) px(SHINE, w - 2, h - 3, 1, 1);
    }
  }
}

/** The rims of glasses round a w by h eye, drawn in a margin m all round it (see drawFeature). */
export function drawRim(g, { w, h, margin }) {
  const t = Math.max(1, Math.round(w / 4)), x = margin - 2 * t, y = margin - 2 * t, width = w + 4 * t, height = h + 4 * t;
  g.fillStyle = FRAME;
  g.fillRect(x, y, width, t);
  g.fillRect(x, y + height - t, width, t);
  g.fillRect(x, y, t, height);
  g.fillRect(x + width - t, y, t, height);
}

/** Margin to leave round an eye of this width so that its glasses fit. */
export const rimMargin = w => 2 * Math.max(1, Math.round(w / 4));
