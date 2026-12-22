// The roof the office stands on: twelve zones of garden, paving and water round the building (the plan
// is in src/scene/roof-zones.js, what stands in each in roof-props.js), the glass parapet, the tower's
// facade and the cloud sea with a lit city below. Built in code, never in the map data. It replaces the
// map's park ground, draws in a handful of meshes (merged per material, one pass for the water's
// mirror) and follows the clock: lanterns and the city glow at night, the sky takes the golden hour.
// The water, sky and facade shaders began as a throwaway trial.
import * as THREE from 'three';
import { LANTERN } from '../scene/light-profile.js';
import { LIGHT_GAIN, localSource } from '../scene/local-lights.js';
import { exposedBoxFaces } from '../scene/box-faces.js';
import { buildGround } from '../scene/map.js';
import { buildGrass } from '../scene/grass.js';
import { batchModels, buildStatic, organicAssets, organicSurface, releaseStatic } from '../scene/organic.js';
import { phaseWeights } from '../scene/time-palettes.js';
import { buildingOutline, roofLayout, solidsOfBlocks } from '../scene/roof-zones.js';
import { DECK_TOP, LAWN_TOP, LIGHT_PAVERS, PAVERS, WATER_Y, roofScenery } from '../scene/roof-props.js';
import { withoutBuriedGreenery } from '../scene/roof-footprints.js';
import { isOpaqueLeafUv, roofLeafCutout } from '../scene/roof-leaf-cards.js';
import { HALO, additive, createMirrorPass, waterMaterial } from './roof-water.js';
import { createBrazierFire } from './roof-brazier.js';
import { createRoofAc, isGrillBreak } from './roof-ac.js';
import { buildTower, towerPlan } from './roof-tower.js';
import { createPool } from './roof-pool.js';
import { createRoofGlass } from './roof-glass.js';
import { buildCloudsAndCity } from './roof-clouds.js';
import { isMeshInView, isOnlyRoofInView } from './roof-view.js';
import { createShrineLight } from './roof-shrine.js';
import { SPARE_MODELS } from '../scene/roof-chess.js';
import { createChessBoard } from './roof-chess-board.js';
import { createFountain } from './roof-fountain.js';
import { createPergola, PERGOLA_BULB_COLOUR } from './roof-pergola.js';
import { coverPicks, createCoverFade, patchCoverFade, PERGOLA_COVER_ID } from './roof-cover-fade.js';

const FACADE_DROP = 14; // metres from the deck to the main cloud sea
const CLOUD_Y = DECK_TOP - FACADE_DROP;
const GRASS_REACH = 70;
const LAWN_SINK = 0.02; // metres
const HALO_SIZE = 0.9;
const LANTERN_COLOUR = '#ffd183';
const GARLAND_REACH = 2.75;
const WARMUP_NIGHT = { daylight: 0, sunElevation: -15 };
const INITIAL_DAY = { daylight: 1, sunElevation: 45 };
const BULB_HALO_SIZE = 0.5;
const BULB_HALO_STRENGTH = 0.46;
const DAYLIGHT_NIGHT_FROM = 0.05, DAYLIGHT_DAY_FROM = 0.4;
// Colour multipliers of the unlit sky pieces, by phase of the day.
const TINTS = { day: '#ffffff', golden: '#ffd6a8', dusk: '#c9a8d8', night: '#4f6aa0' };
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
const colour = (hex) => ({ value: new THREE.Color(hex) });
const noPoolLights = material => {
  material.fragmentShader = 'vec3 poolLight(vec3 world, float pixelsPerMetre, out float fixture) { fixture = 0.0; return vec3(0.0); }\n'
    + material.fragmentShader;
};

// One soft camera-facing quad per lantern or bulb, in one draw.
const HALO_VERTEX = /* glsl */ `
uniform vec3 camRight, camUp;
varying vec2 vUv; varying float vBulb;
void main() {
  vUv = uv;
  vec3 centre = instanceMatrix[3].xyz;
  float size = instanceMatrix[0][0];
  vBulb = instanceMatrix[1][1];
  // Nudged toward the camera so a quad never cuts into its own lamp; the depth test still hides it behind parasols and trees.
  float offset = vBulb > 0.0 ? 0.14 : 0.4;
  vec3 vWorld = centre + (camRight * position.x + camUp * position.y) * size + cross(camRight, camUp) * offset;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

/**
 * The roof of the default look. It follows the building: refresh() reads the floors and walls as built and
 * lays the roof out again when their outline moves; when the plan does not fit the map (no building, or a
 * compact one) the map's own ground stays.
 * @param {{ scene: THREE.Scene, rig: any, groundColor: (hex: string) => string,
 *   mapMaterial: (m: THREE.Material) => THREE.Material, hasGrass: boolean, sunAxis: THREE.Vector3,
 *   localGain?: Float32Array, patchLocalLights?: (shader: any) => void,
 *   patchPoolLights?: (material: THREE.ShaderMaterial) => void, releaseMaterial?: (source: THREE.Material) => void }} context
 */
export function createRoof({ scene, rig, groundColor, mapMaterial, hasGrass, sunAxis, localGain, patchLocalLights, patchPoolLights = noPoolLights, releaseMaterial = () => {} }) {
  let ritualGlow = 0, ritualAnswer = 0, crowd = 0;
  /** @type {{ san: string, from: string, to: string }[]} */
  let chessMoves = [];
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)');
  const tints = Object.fromEntries(Object.entries(TINTS).map(([phase, hex]) => [phase, new THREE.Color(hex)]));
  const mix = new THREE.Color();
  /** @type {ReturnType<typeof buildRoof> | null} */
  let built = null;
  let signature = '';
  let lastClock = null, lastElapsed = 0;

  // The map's park is not there on a roof: its ground and tufts give way to the roof's own.
  function setParkVisible(isVisible) {
    const park = scene.getObjectByName('ground');
    if (park) park.visible = isVisible;
    const grass = scene.getObjectByName('grass');
    if (grass && grass.parent === scene) grass.visible = isVisible;
  }

  function buildRoof(layout, blocks) {
    const { roof } = layout;
    const scenery = roofScenery(layout);
    const { placements, blockers } = withoutBuriedGreenery(scenery);
    const group = new THREE.Group();
    group.name = 'roof';
    group.userData.isOffTvShot = true; // the office TV films the office, never the roof round it
    const add = (mesh, { isInked = false } = {}) => { mesh.userData.noOutline = !isInked; group.add(mesh); return mesh; };
    // Surfaces the roof makes itself (ground, grass) are released with it; the toon materials mapped from shared sources stay.
    const mapped = new Set(), ownSources = [];
    const mapRoof = (source, isOwn = false) => {
      const material = mapMaterial(source);
      mapped.add(material);
      if (isOwn) ownSources.push(source);
      return material;
    };

    const pergolaPlacement = placements.find(p => p.model === 'pergola');
    const pergola = pergolaPlacement && organicAssets()?.parts.pergola && createPergola(pergolaPlacement, patchLocalLights);
    const { pool, panes } = scenery;
    const common = { time: { value: 0 }, density: { value: 12 }, night: { value: 0 }, tint: colour('#ffffff'),
      skyReflection: colour('#c8d8e4'), camRight: { value: new THREE.Vector3() }, camUp: { value: new THREE.Vector3() } };
    const { meshes: sky3d, cityY } = buildCloudsAndCity(common, roof, CLOUD_Y, rig.viewFrom);
    const liningBoxes = pool.lining.map(({ bottom: y0, top: y1, ...rect }) => ({ ...rect, y0, y1 }));
    const deck = scenery.ground.map(({ at: [x, y, z], size: [w, h, d] }) =>
      ({ x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2, z0: z - d / 2, z1: z + d / 2 }));
    const towerPlanBoxes = towerPlan(roof, { deckTop: DECK_TOP, bottom: cityY, recess: pool });
    const deckStart = liningBoxes.length, towerStart = deckStart + deck.length;
    const faces = exposedBoxFaces([...liningBoxes, ...deck, ...towerPlanBoxes]);
    const ground = buildGround(scenery.ground, groundColor, source => {
      const material = mapRoof(source, true);
      if (source.name === 'pavers') pergola?.shade.applyTo(material, sunAxis);
      return material;
    }, faces.slice(deckStart, towerStart));
    group.add(ground);
    if (hasGrass) group.add(buildGrass(scenery.ground.map(g => (g.color === LIGHT_PAVERS ? { ...g, color: PAVERS } : g)), blocks, groundColor, source => mapRoof(source, true), GRASS_REACH, blockers));
    const { basin, sanctuary } = scenery;

    // Everything that stands: one mesh of opaque pieces, one of lit pieces.
    const trees = placements.filter(p => p.model === 'tree_1' || p.model === 'tree_2');
    const coverIds = new Map(trees.map((tree, index) => [tree, PERGOLA_COVER_ID + 1 + index]));
    if (pergola) coverIds.set(pergolaPlacement, PERGOLA_COVER_ID);
    // A box standing on the lawn reaches a little into it, so its hidden underside never shares the lawn's plane.
    const sunk = scenery.boxes.map(box => {
      const { at: [x, y, z], size: [w, h, d] } = box;
      if (Math.abs(y - h / 2 - LAWN_TOP) > 1e-6) return box;
      return { ...box, at: [x, y - LAWN_SINK / 2, z], size: [w, h + LAWN_SINK, d] };
    });
    const standing = buildStatic(placements, sunk, coverIds);
    // The chess pieces join the opaque scenery in one BatchedMesh, no draw of their own: each piece an object a
    // move can set (roof-chess-board.js). The scenery's own mesh stays for the mirror.
    const opaque = standing.find(mesh => mesh.material === organicSurface);
    const leafCards = standing.find(mesh => mesh.userData.isLeafCards);
    const leafMask = leafCards && roofLeafCutout().map;
    const treePicks = coverPicks(leafCards?.geometry);
    const framePick = pergola && coverPicks(opaque?.geometry).get(PERGOLA_COVER_ID);
    const coverage = createCoverFade([
      pergola && {
        isAbove: pergola.isAbove,
        picks: [{ mesh: pergola.climbers, isOpaque: pergola.isOpaque }, { mesh: pergola.cables },
          ...(framePick ? [{ mesh: framePick }] : [])],
      },
      ...trees.map(tree => {
        const mesh = treePicks.get(coverIds.get(tree));
        if (!mesh) return null;
        const { min, max } = mesh.geometry.boundingBox;
        const x = (min.x + max.x) / 2, z = (min.z + max.z) / 2;
        const rx = (max.x - min.x) / 2, rz = (max.z - min.z) / 2;
        return {
          isAbove: at => at.y >= tree.at[1] - 0.5 && at.y < min.y
            && ((at.x - x) / rx) ** 2 + ((at.z - z) / rz) ** 2 <= 1,
          picks: [{ mesh, isOpaque: ({ uv }) => isOpaqueLeafUv(leafMask, uv.x, uv.y) }],
        };
      }),
    ]);
    const chessSet = !scenery.chess.length ? [] : [...scenery.chess, ...SPARE_MODELS.map(model => ({ ...scenery.chess[0], model, shade: 1 }))];
    const pieces = opaque ? batchModels(chessSet, opaque.geometry, leafCards?.geometry) : null;
    let roofFurniture;
    if (pieces) {
      pieces.name = 'roof-chess';
      pieces.userData.noEdgeLightBelow = chessSet.length; // small turned pieces: the edge light only speckles them
    }
    for (const mesh of [...standing.filter(mesh => mesh !== leafCards && (!pieces || mesh !== opaque)), ...(pieces ? [pieces] : [])]) {
      mesh.material = mapRoof(/** @type {THREE.Material} */ (mesh.material));
      if (mesh.geometry.hasAttribute('coverId') && (mesh === pieces || mesh === opaque)) {
        const shared = mesh.material;
        roofFurniture = shared.clone();
        roofFurniture.customProgramCacheKey = shared.customProgramCacheKey;
        roofFurniture.onBeforeCompile = shared.onBeforeCompile;
        pergola?.shade.applyTo(roofFurniture, sunAxis);
        patchCoverFade(roofFurniture, coverage.opacity);
        mesh.material = roofFurniture;
        mesh.userData.coverOpacity = coverage.opacity;
      }
      mesh.frustumCulled = false;
      add(mesh, { isInked: true });
    }

    const board = pieces && layout.spots.chess && createChessBoard(pieces, chessSet, layout.spots.chess);
    const glass = createRoofGlass(panes, pool, common);
    patchPoolLights(glass.material);
    add(glass);
    for (const mesh of sky3d) add(mesh);
    const tower = buildTower(towerPlanBoxes.map(({ kind }, index) => ({
      kind, faces: faces[towerStart + index].filter(face => face.axis !== 'y' || face.plane !== cityY)
    })), common, DECK_TOP);
    add(tower.inked, { isInked: true });
    add(tower.plain);
    const showOutside = isShown => { for (const mesh of [...sky3d, tower.inked, tower.plain]) mesh.visible = isShown; };
    const { surface, lining, sources: poolSources } = createPool(pool, common, faces.slice(0, deckStart));
    patchPoolLights(surface.material);
    patchPoolLights(lining.material);
    add(lining);
    add(surface);

    // Water: the pond, with a mirror of what stands by it (one extra pass). The mirror
    // belongs to the main view's pixel grid, so other passes (the office TV) draw the water without it.
    const water = {
      ...common, tMirror: { value: null }, resolution: { value: new THREE.Vector2(1, 1) },
      towardCamera: { value: new THREE.Vector2(rig.viewFrom.x, rig.viewFrom.z).normalize() },
      cFoam: colour('#e8f6f4'), cShallow: colour('#8fe0d0'), cMid: colour('#6cc3c6'), cDeep: colour('#58a3b8'), cCore: colour('#4a8aa4'),
      cBedDark: colour('#3f7a92'), cWall: colour('#7fb5b8'), cGlow: colour('#2399aa')
    };
    const waterMesh = (geometry, uniforms) => {
      const material = waterMaterial({ ...uniforms, mirrorOn: { value: 1 } });
      const mesh = add(new THREE.Mesh(geometry, material));
      mesh.onBeforeRender = (renderer) => { material.uniforms.mirrorOn.value = renderer.getRenderTarget() === rig.pixelArt.target ? 1 : 0; };
      return mesh;
    };
    const { pond } = scenery;
    const pondWater = waterMesh(new THREE.CircleGeometry(1.25, 48).rotateX(-Math.PI / 2), {
      ...water, radii: { value: new THREE.Vector2(pond.rx, pond.rz) }, wallOn: { value: 0 },
      cGlow: colour('#000000'), cFoam: colour('#e4f2e6'), cShallow: colour('#86c6b8'), cMid: colour('#6a9fae'), cDeep: colour('#527f93'), cCore: colour('#406379')
    });
    pondWater.scale.set(pond.rx, 1, pond.rz);
    pondWater.position.set(pond.x, WATER_Y, pond.z);
    const fountain = createFountain(basin, water, add, WATER_Y);
    const shrineLight = createShrineLight(sanctuary, water, add);

    const mirrorScene = new THREE.Scene();
    mirrorScene.background = scene.background;
    const mirrored = new THREE.Group();
    mirrored.scale.y = -1;
    mirrored.position.y = 2 * WATER_Y;
    mirrorScene.add(mirrored);
    for (const mesh of standing.filter(mesh => mesh !== leafCards)) {
      const copy = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ vertexColors: !!mesh.geometry.attributes.color, color: mesh.geometry.attributes.color ? '#ffffff' : /** @type {any} */ (mesh.material).color, side: THREE.DoubleSide }));
      if (mesh === opaque && framePick) patchCoverFade(copy.material, coverage.opacity);
      copy.frustumCulled = false;
      mirrored.add(copy);
    }
    const mirror = createMirrorPass(rig, mirrorScene, water, coverage.opacity);

    if (pergola) for (const mesh of [pergola.climbers, pergola.cables, pergola.bulbs]) {
      patchCoverFade(mesh.material, coverage.opacity, String(PERGOLA_COVER_ID));
      add(mesh);
    }

    // One halo draw for the roof's lanterns and garlands. The brazier has its own flame.
    const lamps = scenery.lanterns.filter(l => !l.isFire).map(lamp => ({ at: lamp.at, size: HALO_SIZE, strength: 0 }));
    const garlands = (pergola?.halos ?? []).map(bulb => ({ ...bulb, size: BULB_HALO_SIZE }));
    const haloStrength = { value: 0 };
    const halos = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), additive({
      time: common.time, strength: haloStrength, colour: colour(LANTERN_COLOUR),
      bulbColour: { value: new THREE.Color(PERGOLA_BULB_COLOUR).multiplyScalar(BULB_HALO_STRENGTH) },
      camRight: common.camRight, camUp: common.camUp
    }, HALO_VERTEX, HALO), lamps.length + garlands.length);
    const at = new THREE.Matrix4();
    [...lamps, ...garlands].forEach(({ at: [x, y, z], size, strength }, i) => {
      halos.setMatrixAt(i, at.makeScale(size, strength, 1).setPosition(x, y, z));
    });
    halos.count = lamps.length;
    halos.name = 'roof-halos';
    halos.frustumCulled = false;
    add(halos);

    const ac = createRoofAc({ placements, camera: rig.camera, material: mapRoof(organicSurface), common });
    for (const mesh of ac.objects) add(mesh);
    const fire = createBrazierFire(placements.find(p => p.model === 'brazier').at, common);
    add(fire.flame);
    const sources = [...lamps.map(lamp => localSource(lamp.at, LANTERN.reach, LANTERN_COLOUR, LANTERN.energy, LIGHT_GAIN.lantern)),
      ...(pergola?.segments ?? []).map(({ at, halfSpan, strength }) =>
        localSource(at, GARLAND_REACH, PERGOLA_BULB_COLOUR, 1.05 * strength, LIGHT_GAIN.garland, halfSpan)),
      fire.source, ...fountain.sources, ...shrineLight.sources, ...poolSources];

    // The roof's footprint, deck slabs included: the view centre stays over it (plus a margin) and the office.
    const playBounds = new THREE.Box3(new THREE.Vector3(roof.x0, DECK_TOP, roof.z0), new THREE.Vector3(roof.x1, DECK_TOP, roof.z1))
      .union(new THREE.Box3().setFromObject(ground));

    scene.add(group);
    return {
      group,
      playBounds,
      sources,
      fireflyHabitat: { ground: scenery.ground, blockers, trees: [...trees, ...placements.filter(p => p.model === 'bush')].map(tree => tree.at), pond },
      /** For the shader warm-up: everything shows, whatever the view. */
      warmMirror() { showOutside(true); mirror.render(water); },
      updateCoverFade(pointer, characters, dt) { coverage.update(pointer, characters, dt, Boolean(still?.matches)); },
      setChessMoves(moves) { board?.setMoves(moves, Boolean(still?.matches)); },
      /** Whether the mirror was drawn (its draws count in this frame's total). */
      update(elapsed, clock, isDrawing) {
        const { daylight, sunElevation } = clock;
        const weights = phaseWeights(sunElevation);
        const night = 1 - smooth(DAYLIGHT_NIGHT_FROM, DAYLIGHT_DAY_FROM, daylight);
        common.time.value = still?.matches ? 0 : elapsed;
        common.density.value = rig.pixelArt.displayedArtPerMetre;
        common.night.value = night;
        mix.setRGB(0, 0, 0);
        for (const phase of Object.keys(TINTS)) mix.r += tints[phase].r * weights[phase], mix.g += tints[phase].g * weights[phase], mix.b += tints[phase].b * weights[phase];
        common.tint.value.copy(mix);
        if (scene.background instanceof THREE.Color) common.skyReflection.value.copy(scene.background);
        const areGarlandsLit = pergola?.setSunElevation(sunElevation);
        halos.count = areGarlandsLit ? lamps.length + garlands.length : lamps.length;
        haloStrength.value = night;
        board?.update();
        ac.update({ elapsed, crowd, isBreak: isGrillBreak(clock.time), isStill: Boolean(still?.matches) });
        const fireGain = fire.update(night, Boolean(still?.matches));
        const fountainGain = fountain.update(night, common.time.value);
        const shrineGain = shrineLight.update(Math.max(night, ritualGlow), common.time.value, ritualAnswer);
        if (localGain) {
          localGain[LIGHT_GAIN.lantern] = night;
          localGain[LIGHT_GAIN.garland] = areGarlandsLit ? night : 0;
          localGain[LIGHT_GAIN.fire] = fireGain;
          localGain[LIGHT_GAIN.fountain] = fountainGain;
          localGain[LIGHT_GAIN.shrine] = shrineGain;
          localGain[LIGHT_GAIN.pool] = night;
        }
        if (!isDrawing) return false;
        // A third of a TV's triangles were clouds under the building, and another third the mirror of a pond out of view.
        const view = rig.pixelArt.snapView();
        common.camRight.value.setFromMatrixColumn(view.matrixWorld, 0);
        common.camUp.value.setFromMatrixColumn(view.matrixWorld, 1);
        showOutside(!isOnlyRoofInView(view, roof, DECK_TOP, pool.floorY));
        if (!isMeshInView(view, pondWater)) return false;
        return mirror.render(water);
      },
      dispose() {
        scene.remove(group);
        mirror.dispose();
        pergola?.dispose();
        roofFurniture?.dispose();
        halos.dispose();
        halos.material.dispose();
        for (const mesh of standing) releaseStatic(mesh);
        if (pieces) { releaseStatic(pieces); pieces.dispose(); }
        for (const source of ownSources) releaseMaterial(source);
        group.traverse((/** @type {any} */ o) => {
          if (!(o.isMesh || o.isPoints) || standing.includes(o)) return;
          o.geometry.dispose();
          for (const material of [].concat(o.material)) if (!mapped.has(material)) material.dispose();
        });
      }
    };
  }

  return {
    get sources() { return built?.sources ?? []; },
    get fireflyHabitat() { return built?.fireflyHabitat; },
    warmMirror() { built?.warmMirror(); return Boolean(built); },
    withNight(run) {
      try {
        built?.update(lastElapsed, WARMUP_NIGHT, false);
        return run();
      } finally {
        built?.update(lastElapsed, lastClock ?? INITIAL_DAY, false);
      }
    },
    get layout() { return built?.layout ?? null; },
    get playBounds() { return built?.playBounds ?? null; },
    setRitualGlow(glow, answer) { ritualGlow = glow; ritualAnswer = answer; },
    /** The moves of the match on the giant chess board so far: a new one is seen as the piece moving. */
    setChessMoves(moves) { chessMoves = moves; built?.setChessMoves(moves); },
    /** How many agents are in the office now: the roof's air conditioning fans turn faster with more. */
    setCrowd(count) { crowd = count; },
    updateCoverFade(pointer, characters, dt) { built?.updateCoverFade(pointer, characters, dt); },
    /** The next refresh builds the roof again even where the building stands: its models arrived. */
    invalidate() { signature = null; },
    /**
     * Lays the roof out for the blocks as built now: nothing changes while the building's outline stays where it was.
     * @param {THREE.Object3D[]} blocks the registry's blocks
     */
    refresh(blocks) {
      const outline = buildingOutline(solidsOfBlocks(blocks));
      const layout = roofLayout(outline);
      const next = layout ? JSON.stringify(layout.zones) : '';
      if (next === signature && (built !== null) === Boolean(layout)) return false;
      signature = next;
      built?.dispose();
      built = layout ? Object.assign(buildRoof(layout, blocks), { layout }) : null;
      built?.setChessMoves(chessMoves);
      setParkVisible(!built);
      if (lastClock) built?.update(lastElapsed, lastClock, false);
      return true;
    },
    /** @returns {boolean} whether the water's mirror was drawn into the frame's counters */
    update(elapsed, clock, isDrawing = true) {
      lastClock = clock;
      lastElapsed = elapsed;
      return built ? built.update(elapsed, clock, isDrawing) : false;
    }
  };
}
