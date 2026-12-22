// Places to stop on the roof's open stretches, baked into the opaque roof geometry.
// Each piece's seeded random varies sizes, spacing, turns and value. A solid carries its piece name
// for the tests that check where these fixtures stand.

const TAU = Math.PI * 2;
const VALUE_SPREAD = 0.07;
const ROSE = [1.55, 1.3, 1.35]; // the plain red, lightened and dusted
const TERRACOTTA = [0.8, 0.46, 0.36]; // the beige tinted to muted terracotta: the gazebo's and the hotel's roofs
const WATER = [1.3, 0.77, 0.88]; // the teal tinted to the pond's soft blue-green
const jitterTurn = (random, spread) => (random() * 2 - 1) * spread;

/**
 * A piece standing at x, z turned by `turn`: its boxes are given in its own axes (x across, z toward its front).
 * @param {string} name
 * @param {number} x
 * @param {number} z
 * @param {number} turn
 * @param {number} top the lawn's top
 * @param {() => number} random
 */
function pieceAt(name, x, z, turn, top, random) {
  const boxes = [];
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const rand = (lo, hi) => lo + random() * (hi - lo);
  const jitter = (value, spread) => value + (random() * 2 - 1) * spread;
  // size [w, d], y0 above the lawn, height h; the local turn adds to the piece's own.
  /** @type {(material: string, lx: number, lz: number, size: number[], span: number[], options?: { spin?: number, shade?: number[], role?: string, strip?: { corners: number[][], sides: number[] } }) => void} */
  const add = (material, lx, lz, [w, d], [y0, h], { spin = 0, shade, role, strip } = {}) => {
    const v = 1 + (random() * 2 - 1) * VALUE_SPREAD;
    boxes.push({ piece: name, material, size: [w, h, d], at: [x + lx * cos + lz * sin, top + y0 + h / 2, z - lx * sin + lz * cos], rotY: turn + spin,
      shade: shade ? shade.map(s => s * v) : [v, v, v], ...(role && { role }), ...(strip && { strip }) });
  };
  const world = (lx, lz) => [x + lx * cos + lz * sin, z - lx * sin + lz * cos];
  return { add, rand, jitter, world, boxes };
}

// 1 Kitchen garden: a raised timber bed with three loose rows (lettuce, cabbages, staked tomatoes) and a watering can.
// Rows wander, plants differ in size, spacing, turn and colour; each plant's main box carries its role for the test.
function kitchenGarden(x, z, top, random) {
  const p = pieceAt('kitchenGarden', x, z, jitterTurn(random, 0.2), top, random);
  const [W, D] = [3, 2];
  const soil = 0.08;
  // Sink the base into its support so the contact faces sit on separate planes.
  const jointInset = 0.004;
  const insetBase = (base, height) => [base - jointInset, height + jointInset];
  p.add('brown', 0, 0, [W - 0.1, D - 0.1], insetBase(0, soil));
  for (const side of [-1, 1]) {
    p.add('oak', 0, side * (D / 2 - 0.05), [W, 0.1], insetBase(0, p.jitter(0.24, 0.03)), { spin: p.jitter(0, 0.02) });
    p.add('oak', side * (W / 2 - 0.05), 0, [0.1, D], insetBase(0, p.jitter(0.24, 0.03)), { spin: p.jitter(0, 0.02) });
  }
  const tone = (lo, hi) => [p.rand(lo, hi), p.rand(lo, hi), p.rand(lo, hi) * 0.95];
  // A row: soil ridge in pieces, plants at uneven gaps along a wandering line; a lettuce is skipped now and then.
  const row = (z0, x0, x1, gap, plant, skip = 0) => {
    const drift = p.rand(0, TAU);
    const line = lx => z0 + 0.09 * Math.sin(lx * 1.7 + drift) + p.jitter(0, 0.04);
    for (let lx = x0; lx < x1; lx += p.rand(gap * 0.6, gap * 1.5)) p.add('brown', lx, line(lx), [p.rand(0.3, 0.5), p.rand(0.2, 0.3)], insetBase(soil, 0.04), { spin: p.jitter(0, 0.2), shade: [0.78, 0.76, 0.74] });
    for (let lx = x0 + p.rand(0, 0.1); lx < x1; lx += p.rand(gap * 0.7, gap * 1.4)) if (random() >= skip) plant(lx, line(lx));
  };
  const lettuce = (lx, lz) => {
    const s = p.rand(0.2, 0.34), red = random() < 0.25, turn = p.rand(0, TAU);
    const shade = red ? [1.15, 0.7, 0.8] : tone(0.92, 1.12);
    p.add('leaf_light', lx, lz, [s, s], insetBase(soil + 0.04, 0.07), { spin: turn, shade, role: 'lettuce' });
    p.add('leaf_light', lx + p.jitter(0, 0.02), lz + p.jitter(0, 0.02), [s * 0.78, s * 0.78], insetBase(soil + 0.11, 0.06), { spin: turn + 0.8, shade: shade.map(v => v * 1.08) });
    p.add('leaf_light', lx + p.jitter(0, 0.02), lz + p.jitter(0, 0.02), [s * 0.45, s * 0.45], insetBase(soil + 0.17, 0.05), { spin: turn + 0.4, shade: [1.22, 1.22, 1.05] });
  };
  const cabbage = (lx, lz) => {
    const s = p.rand(0.32, 0.44), turn = p.rand(0, TAU);
    p.add('leaf_dark', lx, lz, [s * 1.3, s * 1.3], [soil + 0.02, 0.04], { spin: turn + 0.5, shade: tone(1, 1.2) });
    p.add('leaf', lx, lz, [s, s], insetBase(soil + 0.06, 0.1), { spin: turn, shade: tone(0.95, 1.15), role: 'cabbage' });
    p.add('leaf', lx + p.jitter(0, 0.02), lz + p.jitter(0, 0.02), [s * 0.78, s * 0.78], insetBase(soil + 0.16, 0.08), { spin: turn + 0.8, shade: [1.2, 1.2, 1.15] });
    p.add('leaf', lx + p.jitter(0, 0.02), lz + p.jitter(0, 0.02), [s * 0.5, s * 0.5], insetBase(soil + 0.24, 0.06), { spin: turn + 0.4, shade: [1.5, 1.55, 1.4] });
  };
  const tomato = (lx, lz) => {
    // The stake in three segments, each shifted a little further: a lean.
    const [lean, heading] = [p.rand(0.025, 0.06), p.rand(0, TAU)];
    const [tx, tz] = [lean * Math.cos(heading), lean * Math.sin(heading)];
    const segment = 0.26;
    const at = (i, along = 1) => /** @type {[number, number]} */ ([lx + tx * (i + along), lz + tz * (i + along)]);
    for (let i = 0; i < 3; i++) p.add('oak', ...at(i, 0.5), [0.05, 0.05], [soil + i * segment, segment + 0.1], { spin: p.rand(0, 1), role: i === 2 ? 'tomato' : 'stake' });
    for (const height of [0.2, 0.4, 0.58]) {
      const [fx, fz] = at(Math.floor(height / segment), 1);
      p.add('leaf', fx + p.jitter(0, 0.04), fz + p.jitter(0, 0.04), [p.rand(0.15, 0.25), p.rand(0.15, 0.25)], [soil + height, p.rand(0.1, 0.15)], { spin: p.rand(0, TAU), shade: tone(1.05, 1.3) });
    }
    const fruit = Math.round(p.rand(4, 6));
    for (let i = 0; i < fruit; i++) {
      const height = p.rand(0.14, 0.55), [fx, fz] = at(Math.floor(height / segment), 1), size = p.rand(0.09, 0.13);
      p.add(random() < 0.2 ? 'orange' : 'red', fx + p.jitter(0, 0.1), fz + p.jitter(0, 0.1), [size, size], [soil + height, size * 0.9], { spin: p.rand(0, TAU), shade: [1.1, 1, 1], role: 'fruit' });
    }
  };
  const can = (lx, lz) => {
    const turn = p.rand(0, TAU), [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const part = (dx, dz, size, span, role) => p.add('blue', lx + dx * cos + dz * sin, lz - dx * sin + dz * cos, size, span, { spin: turn, shade: [0.95, 1, 1.1], role });
    part(0, 0, [0.2, 0.17], [soil, 0.17], 'can');
    part(0, 0, [0.22, 0.19], [soil + 0.17, 0.02], 'can-part');
    for (let i = 0; i < 3; i++) part(0.15 + i * 0.07, 0, [0.07, 0.035], [soil + 0.04 + i * 0.07, 0.04], 'can-part'); // the spout climbs
    part(0.34, 0, [0.1, 0.08], [soil + 0.2, 0.04], 'can-part');
    part(-0.12, 0, [0.03, 0.05], [soil + 0.04, 0.16], 'can-part'); // the handle
    part(-0.06, 0, [0.12, 0.05], [soil + 0.2, 0.03], 'can-part');
  };
  row(0.62, -1.2, 1.15, 0.38, lettuce, 0.1);
  row(0.0, -0.8, 0.7, 0.55, cabbage);
  row(-0.62, -1.1, 1.15, 0.5, tomato);
  can(p.jitter(-1.1, 0.04), p.jitter(0.0, 0.08));
  return p.boxes;
}

// 2 Crescent flower bed: a low limestone rim round a half-ellipse of soil, in three blocks of yellow and rose flowers.
function crescentBed(x, z, top, random) {
  const p = pieceAt('crescentBed', x, z, jitterTurn(random, 0.15), top, random);
  const [rx, rz] = [1.7, 1.55], inner = 0.42;
  const blocks = [{ at: 0.18, colour: 'yellow' }, { at: 0.5, colour: 'red', shade: ROSE }, { at: 0.82, colour: 'yellow' }];
  const arc = (t, r) => [Math.cos(Math.PI * t) * rx * r, -Math.sin(Math.PI * t) * rz * r + rz / 2];
  for (let i = 0; i < 16; i++) {
    const t = (i + p.rand(0.1, 0.9)) / 16;
    const [sx, sz] = arc(t, (1 + inner) / 2);
    p.add('brown', sx, sz, [p.rand(0.34, 0.42), p.rand(0.5, 0.6)], [0, 0.06], { spin: Math.PI * t + Math.PI / 2 });
  }
  for (let i = 0; i < 13; i++) {
    const t = (i + p.rand(0.2, 0.8)) / 13;
    const [rimX, rimZ] = arc(t, 1.02);
    p.add('beech', rimX, rimZ, [p.rand(0.26, 0.36), p.rand(0.12, 0.16)], [0, p.rand(0.14, 0.2)], { spin: -Math.PI * t, shade: [1.1, 1.08, 1] });
  }
  for (const { at, colour, shade } of blocks) {
    for (let i = 0; i < 9; i++) {
      const [fx, fz] = arc(p.jitter(at, 0.07), p.rand(0.55, 0.9));
      p.add('leaf', fx, fz, [0.05, 0.05], [0.06, p.rand(0.12, 0.2)]);
      p.add(colour, fx, fz, [p.rand(0.1, 0.17), p.rand(0.1, 0.17)], [0.2, p.rand(0.07, 0.1)], { spin: p.rand(0, TAU), shade });
    }
  }
  return p.boxes;
}

// A hexagon of radius r as three turned rectangles, each a hair apart in height so the tops do not fight.
function hexagon(p, material, cx, cz, r, y0, h, shade, role) {
  for (let i = 0; i < 3; i++) p.add(material, cx, cz, [2 * r * Math.cos(Math.PI / 6), r], [y0 + i * 0.004, h], { spin: i * Math.PI / 3, shade, role });
}

// 3 Reading gazebo: an open cedar hexagon under a muted terracotta roof, a ring of seats inside leaving the front edge open, a back
// rail on the opposite side and a dim lantern hanging at the middle.
function readingGazebo(x, z, top, random) {
  const p = pieceAt('readingGazebo', x, z, random() * TAU, top, random);
  const r = 1.55, apothem = r * Math.cos(Math.PI / 6);
  hexagon(p, 'beech', 0, 0, r, 0, 0.1);
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    p.add('oak', Math.sin(a) * r * 0.97, Math.cos(a) * r * 0.97, [0.13, 0.13], [0.1, p.jitter(2.2, 0.05)]);
  }
  const back = Math.PI + Math.PI / 6; // an edge's middle: the seat's side
  const edge = (a, radius, width, thickness, y0, h, options) =>
    p.add('oak', Math.sin(a) * radius, Math.cos(a) * radius, [width, thickness], [y0, h], { spin: a, ...options });
  for (let k = 0; k < 6; k++) {
    const a = Math.PI / 6 + k * Math.PI / 3;
    if (k === 0) continue; // the open front, across from the back
    edge(a, apothem - 0.27, r * p.jitter(0.8, 0.04), 0.36, 0.4, 0.07, { role: 'seat' });
    edge(a, apothem - 0.27, r * 0.7, 0.12, 0.1, 0.3, { shade: [0.8, 0.78, 0.76] });
  }
  edge(back, apothem - 0.06, r * 0.95, 0.07, 0.55, 0.3);
  edge(back, apothem - 0.06, r * 0.95, 0.07, 0.98, 0.06);
  [[1.75, 2.3, 0.08], [1.25, 2.38, 0.08], [0.75, 2.46, 0.08], [0.3, 2.54, 0.1]].forEach(([radius, y0, h], i) => {
    hexagon(p, 'beech', 0, 0, radius, y0, h, TERRACOTTA.map(s => s * (1 + i * 0.04)), 'roof');
  });
  p.add('oak', 0, 0, [0.07, 0.07], [2.64, 0.25]);
  p.add('brown', 0, 0, [0.02, 0.02], [2.0, 0.34]);
  p.add('yellow', 0, 0, [0.15, 0.15], [1.84, 0.16], { shade: [0.8, 0.7, 0.5] });
  const [lx, lz] = p.world(0, 0);
  return { boxes: p.boxes, lanterns: [{ at: [lx, top + 1.92, lz] }] };
}

// 6 Pear espalier: a clipped fan of pear branches on a dark timber frame.
function pearEspalier(x, z, top, random) {
  const p = pieceAt('pearEspalier', x, z, jitterTurn(random, 0.18), top, random);
  const [W, D] = [2.2, 0.4];
  for (const side of [-1, 1]) p.add('brown', side * (W / 2 - 0.05), 0, [0.09, 0.09], [0, p.jitter(1.6, 0.05)]);
  [0.5, 0.9, 1.3].forEach(height => p.add('brown', 0, 0, [W, 0.03], [p.jitter(height, 0.02), 0.03]));
  p.add('trunk', p.jitter(0, 0.05), 0, [0.09, 0.09], [0, 1.45]);
  for (const side of [-1, 1]) {
    for (let tier = 0; tier < 4; tier++) {
      const reach = p.rand(0.55, 0.95) - tier * 0.06, lift = 0.1 + tier * 0.32;
      for (let step = 1; step * 0.1 <= reach; step++) {
        const px = side * step * 0.1 * 1.08 * (1.05 - tier * 0.05), py = lift + step * 0.1 * (0.15 + tier * 0.06);
        p.add('trunk', px, 0, [0.07, 0.05], [py, 0.05]);
        if (step % 2 === 0 || random() > 0.6) p.add(random() > 0.5 ? 'leaf' : 'leaf_dark', px, p.jitter(0, 0.04), [p.rand(0.14, 0.22), p.rand(0.14, 0.2)], [py + 0.04, p.rand(0.08, 0.15)], { spin: p.rand(0, TAU) });
      }
    }
  }
  for (let i = 0; i < 6; i++) p.add('yellow', p.rand(-0.8, 0.8), p.rand(-0.06, 0.06) + D / 4, [0.1, 0.1], [p.rand(0.45, 1.2), 0.12]);
  return p.boxes;
}

// 10 Drinking fountain: a two-tier stone basin about two metres across, a turned column with a small upper bowl, the water in teal.
function drinkingFountain(x, z, top, random) {
  const p = pieceAt('drinkingFountain', x, z, jitterTurn(random, 0.2), top, random);
  const stone = 'pot_grey', pale = [1.12, 1.08, 1.0];
  // An octagon of apothem a as four bars turned 45 degrees apart, a hair apart in height.
  const octagon = (material, a, y0, h, options) => [0, 1, 2, 3].forEach(i =>
    p.add(material, 0, 0, [2 * a, 2 * a * Math.tan(Math.PI / 8)], [y0 + i * 0.004, h], { spin: i * Math.PI / 4, ...options }));
  octagon('beech', 1.1, 0, 0.08, { shade: [0.95, 0.93, 0.9] });
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, reach = 0.95 * Math.tan(Math.PI / 8) * 2 + 0.04;
    p.add(stone, Math.sin(a) * 0.95, Math.cos(a) * 0.95, [reach, 0.18], [0.08, p.jitter(0.36, 0.015)], { spin: a, shade: pale });
  }
  octagon('status', 0.84, 0.3, 0.06, { shade: WATER, role: 'water' });
  p.add(stone, 0, 0, [0.34, 0.34], [0.08, 0.82], { shade: [0.9, 0.9, 0.88] });
  p.add(stone, 0, 0, [0.52, 0.52], [0.86, 0.08], { spin: Math.PI / 4, shade: pale });
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    p.add(stone, Math.sin(a) * 0.4, Math.cos(a) * 0.4, [0.64, 0.1], [0.94, 0.15], { spin: a, shade: pale });
  }
  octagon('status', 0.34, 1.0, 0.04, { shade: WATER, role: 'water' });
  p.add('steel', 0, 0, [0.07, 0.07], [1.04, 0.14]);
  return p.boxes;
}

// 11 Windbreak seat: a curved timber seat of short planks, a slatted back on the west, open toward the pool on the east.
function windbreakSeat(x, z, top, random) {
  const p = pieceAt('windbreakSeat', x, z, jitterTurn(random, 0.12), top, random);
  const radius = 1.15, spread = 1.05, offset = 0.75;
  // The point at `depth` metres out from the seat's circle, at angle a; planks and slats lie along it (their x is the radial axis).
  const out = (a, depth) => [-Math.cos(a) * (radius + depth) + offset, Math.sin(a) * (radius + depth) * 1.12];
  for (let i = 0; i < 8; i++) {
    const a = -spread + (i + 0.5) * 2 * spread / 8 + p.jitter(0, 0.02), spin = a + Math.PI;
    const [cx, cz] = out(a, 0);
    p.add('oak', cx, cz, [0.4, 0.36], [0.4, 0.07], { spin });
    p.add('brown', cx, cz, [0.3, 0.1], [0, 0.4], { spin });
    for (const [y, h] of [[0.5, 0.17], [0.74, 0.17]]) {
      const [sx, sz] = out(a, 0.2);
      p.add('oak', sx, sz, [0.07, 0.4], [y + p.jitter(0, 0.015), h], { spin, shade: [0.95, 0.95, 0.95] });
    }
  }
  return p.boxes;
}

// 13 Removed: brook and stepping stones.

// 14 Pollinator hotel: a timber shelter under a terracotta roof, staggered nesting cells facing the lawn (local +z).
function pollinatorHotel(x, z, top, random) {
  const p = pieceAt('pollinatorHotel', x, z, jitterTurn(random, 0.2), top, random);
  const [W, D, legs, H] = [1.5, 0.5, 0.28, 1.0];
  for (const side of [-1, 1]) p.add('oak', side * (W / 2 - 0.1), 0, [0.12, 0.12], [0, legs]);
  p.add('oak', 0, 0, [W, D], [legs, H], { shade: [0.85, 0.82, 0.8] });
  p.add('beech', 0, 0.02, [W + 0.14, D + 0.2], [legs + H, 0.06], { shade: TERRACOTTA, role: 'roof' });
  p.add('beech', 0, -0.05, [W + 0.08, D + 0.06], [legs + H + 0.06, 0.05], { shade: TERRACOTTA.map(s => s * 1.06), role: 'roof' });
  const rows = [3, 4, 3];
  const cell = ['brown', 'yellow', 'beech', 'trunk', 'brown'];
  rows.forEach((count, row) => {
    for (let i = 0; i < count; i++) {
      const lx = (i - (count - 1) / 2) * 0.3 + p.jitter(0, 0.015);
      p.add(cell[Math.floor(random() * cell.length)], lx, D / 2 + 0.01, [0.22, 0.04], [legs + 0.12 + row * 0.26, 0.2], { shade: [0.8, 0.8, 0.8] });
    }
  });
  return p.boxes;
}

// 16 Stone listening chair: warm light limestone, a flat seat at mid height, arms and a tall back that leans away in steps,
// turned toward `facing`.
function listeningChair(x, z, top, random, facing) {
  const turn = Math.atan2(facing[0] - x, facing[1] - z) + jitterTurn(random, 0.1);
  const p = pieceAt('listeningChair', x, z, turn, top, random);
  const warm = [1.0, 0.93, 0.8];
  p.add('beech', 0, 0, [1.15, 1.05], [0, 0.07], { shade: [0.82, 0.76, 0.66] });
  p.add('beech', 0, 0.1, [0.92, 0.74], [0.07, 0.38], { shade: [0.94, 0.87, 0.75] });
  p.add('beech', 0, 0.1, [0.96, 0.78], [0.45, 0.05], { shade: [1.1, 1.04, 0.92], role: 'seat' });
  [[0.95, 0.45, 0.32, -0.42], [0.9, 0.75, 0.27, -0.5], [0.82, 1.02, 0.27, -0.58], [0.64, 1.29, 0.14, -0.66]].forEach(([w, y0, h, lz], i) =>
    p.add('beech', 0, lz, [w, 0.2], [y0, h + 0.02], { shade: warm.map(s => s * (1.04 - i * 0.03)), role: 'back' }));
  for (const side of [-1, 1]) p.add('beech', side * 0.52, 0.1, [0.15, 0.76], [0.07, 0.5], { shade: [0.9, 0.84, 0.72], role: 'arm' });
  p.add('beech', p.jitter(0, 0.04), 0.1, [0.6, 0.5], [0.5, 0.09], { spin: p.jitter(0, 0.1), shade: [0.88, 0.5, 0.45] }); // a rose fabric cushion, to read at phone scale
  return p.boxes;
}

/**
 * The boxes of the active clearings, and the lanterns that hang in them (lit like the roof's others). Each stands at its patch's centre, given as metres from the north-west corner of its zone.
 * @param {Record<string, import('./roof-zones.js').Rect>} zones
 * @param {number} top the lawn's top
 * @param {(seed: number) => () => number} seeded the roof's seeded random
 */
export function clearingScenery(zones, top, seeded) {
  const at = (zone, dx, dz) => [zones[zone].x0 + dx, zones[zone].z0 + dz];
  const stand = (build, seed, zone, dx, dz, ...extra) => build(...at(zone, dx, dz), top, seeded(seed), ...extra);
  const west = zones.westLawn;
  const gazebo = stand(readingGazebo, 103, 'northLawn', 34, 13);
  const boxes = [
    ...stand(kitchenGarden, 101, 'northLawn', 5, 11.5),
    ...stand(crescentBed, 102, 'northLawn', 20.5, 12.5),
    ...gazebo.boxes,
    ...stand(pearEspalier, 106, 'eastLawn', 3.1, 13),
    ...stand(drinkingFountain, 110, 'eastPiazza', 8.1, 14.5),
    ...stand(windbreakSeat, 111, 'southGarden', 32, 9.8),
    ...stand(pollinatorHotel, 114, 'southGarden', 2.5, 6.6),
    ...stand(listeningChair, 116, 'westLawn', 3.5, 36.3, [west.x0 + 9, west.z0 + 40.8])
  ];
  return { boxes, lanterns: gazebo.lanterns };
}
