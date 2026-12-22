import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../support/office.js';
import { LAWN_TOP, PERGOLA_FRAME } from '../../src/scene/roof-props.js';
import { isOpaqueLeafUv, roofLeafCutout } from '../../src/scene/roof-leaf-cards.js';
import { VIEW_FROM } from '../../src/viewer/camera-rig.js';
import { createPergola } from '../../src/viewer/roof-pergola.js';

const placement = { at: [20, 0.01, 34], scale: [1, 1, 1], rotY: 0 };
const matrix = new THREE.Matrix4();
const OVERHEAD_Y = PERGOLA_FRAME.beamY + 0.48;
const isOverhead = (position, first, baseY) => (position.getY(first) + position.getY(first + 2)) / 2 >= baseY + OVERHEAD_Y;

function climberCards(geometry, baseY = placement.at[1]) {
  const { position, color, flower } = geometry.attributes;
  return Array.from({ length: position.count / 4 }, (_, card) => {
    const first = card * 4;
    const corners = Array.from({ length: 4 }, (_, corner) => new THREE.Vector3().fromBufferAttribute(position, first + corner));
    return {
      corners,
      centre: corners[0].clone().lerp(corners[2], 0.5).sub(new THREE.Vector3(...placement.at)),
      color: new THREE.Color().fromBufferAttribute(color, first),
      isFlower: Boolean(flower.getX(first)),
      isOverhead: isOverhead(position, first, baseY),
      width: corners[0].distanceTo(corners[1]),
      height: corners[0].distanceTo(corners[3])
    };
  });
}

test('PergolaClimbers_ShareTheTreeAtlasAndOneDraw', () => {
  const { climbers } = createPergola(placement);
  const second = createPergola({ at: placement.at }).climbers;
  const shifted = createPergola({ ...placement, at: [placement.at[0] - 1, placement.at[1], placement.at[2]] }).climbers;
  assert.ok(climbers.material.map === roofLeafCutout().map, "shared tree atlas");
  assert.ok(climbers.material.vertexColors);
  assert.ok(climbers.userData.noOutline);
  assert.equal(climbers.geometry.groups.length, 0);
  assert.deepEqual(climbers.geometry.attributes.position.array, second.geometry.attributes.position.array);
  assert.notDeepEqual(climbers.geometry.attributes.color.array, shifted.geometry.attributes.color.array);
});

test('PergolaClimbers_UseTheTreeBandsWithCoolGreenGapsAndRaisedTops', () => {
  const { climbers } = createPergola(placement);
  const canopy = climberCards(climbers.geometry).filter(card => card.isOverhead && !card.isFlower);
  const tones = Map.groupBy(canopy, card => card.color.getHexString());
  assert.deepEqual([...tones.keys()].sort(), ['2c4d42', '35594a', '4d7d55', '86b05e', 'c4d75a']);
  const meanHeight = cards => cards.reduce((sum, card) => sum + card.centre.y, 0) / cards.length;
  assert.ok(meanHeight(tones.get('c4d75a')) - meanHeight(tones.get('2c4d42')) > 0.17);
  assert.ok(canopy.some(card => card.width < 0.16), 'tree-style small leaflets');
});

test('PergolaCover_RecognizesACharacterUnderTheRotatedAndScaledFrame', () => {
  const { isAbove } = createPergola({ ...placement, scale: [0.5, 1, 2], rotY: Math.PI / 2 });
  const centre = new THREE.Vector3(...placement.at);
  assert.ok(isAbove(centre));
  assert.ok(isAbove(centre.clone().add(new THREE.Vector3(8, 0, 0))));
  assert.equal(isAbove(centre.clone().add(new THREE.Vector3(0, 0, 3))), false);
  assert.equal(isAbove(centre.clone().add(new THREE.Vector3(0, 3, 0))), false);
  assert.equal(isAbove(centre.clone().add(new THREE.Vector3(0, -2, 0))), false);
});

test('PergolaCanopy_MeetsCoverageOverhangBeamBulbAndBlossomLimits', async t => {
  const { climbers, bulbs, shade } = createPergola({ ...placement, at: [placement.at[0], LAWN_TOP, placement.at[2]] });
  const { width, depth, beamY } = PERGOLA_FRAME;
  // The actual outer faces and tails from the pergola timber model.
  const beamHalfWidth = 0.21, beamTail = 0.5;
  const offset = new THREE.Vector3(placement.at[0], LAWN_TOP, placement.at[2]);
  const cards = climberCards(climbers.geometry, LAWN_TOP);
  const ray = new THREE.Raycaster();
  const away = VIEW_FROM.clone().negate();
  const screenRight = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), VIEW_FROM).normalize();
  const screenUp = new THREE.Vector3().crossVectors(VIEW_FROM, screenRight);
  const { flower, position } = climbers.geometry.attributes;
  const foliageInView = (point, distance, overheadOnly = false) => {
    ray.set(point.clone().addScaledVector(VIEW_FROM, 20), away);
    ray.far = 20 + distance;
    return ray.intersectObject(climbers).filter(({ face, uv }) => !flower.getX(face.a) &&
      (!overheadOnly || isOverhead(position, Math.floor(face.a / 4) * 4, LAWN_TOP)) && isOpaqueLeafUv(climbers.material.map, uv.x, uv.y));
  };
  const describePercent = ratio => `${(100 * ratio).toFixed(1)}%`;

  await t.test('covers 60% to 72% of the footprint in plan', t => {
    const { samples } = shadeSamples(shade, offset.x, offset.z);
    const coverage = samples.filter(sample => sample.shaded).length / samples.length;
    t.diagnostic(describePercent(coverage));
    assert.ok(coverage >= 0.60 && coverage <= 0.72, `footprint coverage ${describePercent(coverage)}`);
  });

  await t.test('overhangs the outer beams by at most 0.5 m', t => {
    let overhang = 0;
    for (const { corners } of cards.filter(card => card.isOverhead || card.isFlower)) {
      for (const point of corners) {
        const pastSide = Math.max(0, Math.abs(point.x - offset.x) - (width / 2 + beamHalfWidth));
        const pastEnd = Math.max(0, Math.abs(point.z - offset.z) - (depth / 2 + beamTail));
        overhang = Math.max(overhang, Math.hypot(pastSide, pastEnd));
      }
    }
    t.diagnostic(`${overhang.toFixed(3)} m`);
    assert.ok(overhang <= 0.5, `overhang ${overhang.toFixed(3)} m`);
  });

  await t.test('exposes at least 30% of each outer beam to the game camera', t => {
    // Sample the centreline of each camera-facing timber face, inset past the bevelled tails.
    const samples = 120;
    const visible = [-width / 2, width / 2].map(x => {
      let uncovered = 0;
      for (let i = 0; i < samples; i++) {
        const z = ((i + 0.5) / samples - 0.5) * (depth + 0.6);
        const beam = new THREE.Vector3(x + Math.sign(VIEW_FROM.x) * beamHalfWidth, beamY + 0.24, z).add(offset);
        if (foliageInView(beam, 0).length === 0) uncovered++;
      }
      return uncovered / samples;
    });
    t.diagnostic(visible.map(describePercent).join(' / '));
    assert.ok(visible.every(ratio => ratio >= 0.30), `visible beam lengths ${visible.map(describePercent).join(' / ')}`);
  });

  await t.test('leaves camera-facing holes for at least 40% of the bulbs', t => {
    let uncovered = 0;
    for (let i = 0; i < bulbs.count; i++) {
      bulbs.getMatrixAt(i, matrix);
      if (foliageInView(new THREE.Vector3().setFromMatrixPosition(matrix), 0).length === 0) uncovered++;
    }
    const ratio = uncovered / bulbs.count;
    t.diagnostic(`${uncovered}/${bulbs.count}, ${describePercent(ratio)}`);
    assert.ok(ratio >= 0.40, `bulbs with clear sightlines ${describePercent(ratio)}`);
  });

  await t.test('grows eight visible clusters of five to seven pale pink and peach blossoms above the canopy', t => {
    const petals = cards.filter(card => card.isFlower).map(card => {
      const centre = card.corners[0].clone().lerp(card.corners[2], 0.5);
      return { ...card, centre, screen: new THREE.Vector2(centre.dot(screenRight), centre.dot(screenUp)) };
    });
    const pending = new Set(petals);
    const clusters = [];
    for (const first of pending) {
      const cluster = [first];
      pending.delete(first);
      for (const petal of cluster) {
        for (const neighbour of pending) {
          if (petal.screen.distanceTo(neighbour.screen) > 0.21) continue;
          cluster.push(neighbour);
          pending.delete(neighbour);
        }
      }
      clusters.push(cluster);
    }
    const sizes = clusters.map(cluster => cluster.length);
    t.diagnostic(`${sizes.length} clusters, blossoms per cluster ${sizes.join(', ')}`);
    assert.equal(sizes.length, 8);
    assert.ok(sizes.every(size => size >= 5 && size <= 7), `blossoms per cluster: ${sizes}`);

    const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' };
    climbers.material.onBeforeCompile(shader);
    const { data, width: maskWidth, height: maskHeight } = shader.uniforms.pergolaBlossoms.value.image;
    const rows = Array.from({ length: maskHeight }, (_, y) => Array.from(data.subarray(y * maskWidth, (y + 1) * maskWidth)));
    const columns = rows[0].map((_, x) => rows.map(row => row[x]));
    const solidRun = stripes => Math.max(...stripes.flatMap(stripe =>
      stripe.map(alpha => alpha === 255 ? '#' : ' ').join('').split(' ').map(run => run.length)));
    const horizontal = solidRun(rows) / maskWidth, vertical = solidRun(columns) / maskHeight;
    const pixelRuns = petals.flatMap(petal => [petal.width * horizontal * 48, petal.height * vertical * 48]);
    t.diagnostic(`${Math.min(...pixelRuns).toFixed(2)} to ${Math.max(...pixelRuns).toFixed(2)} solid art pixels`);
    assert.ok(pixelRuns.every(pixels => pixels >= 3 && pixels <= 4));
    assert.deepEqual(new Set(petals.map(petal => petal.color.getHexString())), new Set(['ffd4da', 'ffc3a5']));
    for (const cluster of clusters) {
      assert.ok(cluster.some(petal => foliageInView(petal.centre, 0.30, true)
        .some(hit => hit.distance >= 20)), 'cluster has no canopy immediately behind it');
      for (const petal of cluster) {
        assert.ok(petal.centre.y > offset.y + beamY + 0.48, 'blossom sits below the canopy');
        for (const x of [-0.025, 0, 0.025]) {
          for (const y of [-0.025, 0, 0.025]) {
            const sample = petal.centre.clone().addScaledVector(screenRight, x).addScaledVector(screenUp, y);
            assert.equal(foliageInView(sample, -0.001).length, 0, 'foliage blocks a blossom');
          }
        }
      }
    }
  });
});

test('PergolaClimbers_ReachBothBeamEndsAndCoverHalfOfEveryPost', () => {
  const { climbers } = createPergola(placement);
  const cards = climberCards(climbers.geometry).filter(card => !card.isFlower).map(card => card.centre);
  const { width, depth, beamY } = PERGOLA_FRAME;
  for (const x of [-width / 2, width / 2]) {
    const longitudinal = cards.filter(at => Math.abs(at.x - x) <= 0.45 && at.y > beamY + 0.1)
      .map(at => at.z).sort((a, b) => a - b);
    assert.ok(longitudinal[0] < -depth / 2 && longitudinal.at(-1) > depth / 2);
    for (const z of [-depth / 4, 0, depth / 4]) assert.ok(longitudinal.some(card => Math.abs(card - z) < 1));
    for (const z of [-depth / 2, depth / 2]) {
      const vertical = cards.filter(at => Math.hypot(at.x - x, at.z - z) < 0.45 && at.y <= beamY)
        .map(at => at.y).sort((a, b) => a - b);
      assert.ok(vertical.at(-1) >= beamY - 0.26);
      assert.ok(vertical.at(-1) - vertical[0] >= (beamY - 0.62) / 2);
      assert.ok(vertical.slice(1).every((y, i) => y - vertical[i] <= 0.4));
    }
  }
});

test('PergolaClimbers_TrailFromUnevenHeightsAlongTheBeams', () => {
  const { climbers } = createPergola(placement);
  const { width, depth, beamY } = PERGOLA_FRAME;
  const trails = climberCards(climbers.geometry).filter(({ centre: at, height, isFlower }) =>
    !isFlower && Math.abs(Math.abs(at.x) - width / 2) < 0.5 && Math.abs(at.z) < depth / 2 - 0.7 &&
    at.y > beamY - 0.55 && at.y < beamY + 0.28 && height > 0.7).map(card => card.height);
  assert.ok(trails.length >= 4, 'several hanging shoots');
  assert.ok(Math.max(...trails) - Math.min(...trails) > 0.4, 'shoots hang at different lengths');
});

test('PergolaClimbers_UseSolidCutoutsInsideTheFrameWithAtMostHalfAMetreOfOverhang', () => {
  const scale = new THREE.Vector3(1.12, 1, 1.23);
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.27);
  const { climbers } = createPergola({ ...placement, scale: scale.toArray(), rotY: 0.27 });
  const origin = new THREE.Vector3(...placement.at);
  const inverseTurn = turn.invert();
  const { width, depth } = PERGOLA_FRAME;
  assert.equal(climbers.material.alphaTest, 0.5);
  assert.equal(climbers.material.transparent, false);
  assert.equal(climbers.material.depthWrite, true);
  const positions = climbers.geometry.getAttribute('position');
  for (let vertex = 0; vertex < positions.count; vertex++) {
    const local = new THREE.Vector3().fromBufferAttribute(positions, vertex).sub(origin).applyQuaternion(inverseTurn);
    const pastSide = Math.max(0, Math.abs(local.x) - (width / 2 + 0.5) * scale.x);
    const pastEnd = Math.max(0, Math.abs(local.z) - (depth / 2 + 0.5) * scale.z);
    assert.ok(Math.hypot(pastSide, pastEnd) <= 0.5, `vertex ${vertex} overhangs the frame`);
  }
});

function shadeSamples(shade, centreX, centreZ, sunAxis = new THREE.Vector3()) {
  const material = new THREE.MeshToonMaterial();
  shade.applyTo(material, sunAxis);
  const shader = { uniforms: {}, vertexShader: '#include <project_vertex>', fragmentShader: '#include <lights_fragment_end>' };
  material.onBeforeCompile(shader);
  const { data, width, height } = shader.uniforms.pergolaShade.value.image;
  const origin = shader.uniforms.pergolaShadeOrigin.value;
  const span = shader.uniforms.pergolaShadeSpan.value;
  const { width: frameWidth, depth } = PERGOLA_FRAME;
  const samples = [];
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const dx = origin.x + (x + 0.5) * span.x / width - centreX;
      const dz = origin.y + (z + 0.5) * span.y / height - centreZ;
      if (Math.abs(dx) < frameWidth / 2 && Math.abs(dz) < depth / 2) {
        samples.push({ dx, dz, shaded: Boolean(data[z * width + x]) });
      }
    }
  }
  return { samples, shader };
}

test('PergolaShade_BakesBrokenLeafCoverIntoTheExistingPaverMaterial', () => {
  const [centreX, , centreZ] = placement.at;
  const { shade, climbers } = createPergola({ at: [centreX, LAWN_TOP, centreZ] });
  const sunAxis = new THREE.Vector3(0.3, 0.5, 0.8);
  const { samples, shader } = shadeSamples(shade, centreX, centreZ, sunAxis);
  const cover = region => region.filter(({ shaded }) => shaded).length / region.length;
  const sideCover = [-1, 1].map(side => cover(samples.filter(({ dx }) => dx * side > 0)));
  assert.ok(Math.abs(sideCover[1] - sideCover[0]) > 0.05, `uneven growth: ${sideCover}`);
  const { depth } = PERGOLA_FRAME;
  for (let z = -depth / 2; z < depth / 2 - 1; z += 1) {
    const strip = samples.filter(({ dz }) => dz >= z && dz < z + 1);
    assert.ok(cover(strip) > 0.45, `foliage bridges the rafter bays near z = ${z}`);
  }
  assert.equal(shader.uniforms.pergolaSunAxis.value, sunAxis);
  assert.match(shader.fragmentShader, /reflectedLight\.directDiffuse \*=/);
  assert.match(shader.fragmentShader, /reflectedLight\.indirectDiffuse \*=/);
  assert.match(shader.vertexShader, /batchingMatrix \* pergolaWorld/);
  assert.equal(climbers.castShadow, false);
});

test('PergolaGarlands_SpanEveryRafterBayWithBulbsSpacedByHalfAMetreOrLess', () => {
  const scale = [1.12, 1, 1.23];
  const { halos } = createPergola({ ...placement, scale });
  const { width, depth } = PERGOLA_FRAME;
  const rafterStart = -depth / 2 + 0.2;
  const bayWidth = -2 * rafterStart / 5;
  const bays = Map.groupBy(halos, ({ at: [, , z] }) =>
    Math.floor(((z - placement.at[2]) / scale[2] - rafterStart) / bayWidth));
  assert.deepEqual([...bays.keys()], [0, 1, 2, 3, 4]);
  for (const bulbs of bays.values()) {
    const halfSpan = width * scale[0] / 2;
    assert.ok(bulbs[0].at[0] - (placement.at[0] - halfSpan) < 0.25);
    assert.ok(placement.at[0] + halfSpan - bulbs.at(-1).at[0] < 0.25);
    for (let i = 1; i < bulbs.length; i++) {
      const gap = Math.hypot(...bulbs[i].at.map((axis, j) => axis - bulbs[i - 1].at[j]));
      assert.ok(gap >= 0.4 && gap <= 0.5, `bulb gap: ${gap}`);
    }
  }
});

test('PergolaGarlands_HaveOneSaggingCableMeshAndStaticWarmBulbsFromSunsetToDawn', () => {
  const { bulbs, cables, halos, setSunElevation } = createPergola(placement);
  assert.ok(cables.isMesh && !cables.isInstancedMesh && cables.userData.noOutline);
  assert.ok(bulbs.isInstancedMesh && bulbs.userData.noOutline);
  assert.equal(bulbs.count, halos.length);
  const left = new THREE.Vector3(), middle = new THREE.Vector3(), right = new THREE.Vector3();
  bulbs.getMatrixAt(0, matrix);
  left.setFromMatrixPosition(matrix);
  const firstSwag = halos.filter(halo => halo.at[2] === halos[0].at[2]);
  bulbs.getMatrixAt(Math.floor(firstSwag.length / 2), matrix);
  middle.setFromMatrixPosition(matrix);
  bulbs.getMatrixAt(firstSwag.length - 1, matrix);
  right.setFromMatrixPosition(matrix);
  assert.ok(middle.y < left.y && middle.y < right.y);
  assert.equal(left.z, right.z);
  assert.ok(new Set(halos.map(halo => halo.strength)).size > 1);
  const colors = bulbs.instanceColor.array.slice();
  const positions = bulbs.instanceMatrix.array.slice();
  for (const [elevation, isLit] of [[40, false], [0.01, false], [0, true], [-35, true], [0.01, false]]) {
    assert.equal(setSunElevation(elevation), isLit);
    assert.equal(bulbs.visible, true, 'a lamp that is off is still seen');
    assert.equal(cables.visible, true);
    assert.deepEqual(bulbs.instanceColor.array, colors);
    assert.deepEqual(bulbs.instanceMatrix.array, positions);
  }
});
