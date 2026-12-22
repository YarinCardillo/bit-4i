// The office TV shows the office: a second fixed isometric camera films the map a few times a second
// onto the blue screen. The TV is in its own picture, showing the previous one, and so on inwards.
import * as THREE from 'three';
import { VIEW_FROM } from './camera-rig.js';
import { createPictureView } from './map-screen-view.js';

/** The material that marks a part of a block as the live screen. */
const SCREEN_MATERIAL = 'blueTv';
const PICTURE_WIDTH = 160; // art pixels across; the height follows the screen's shape
const PICTURE_HZ = 6;
const REDUCED_MOTION_HZ = 1;
// On fewer art pixels than this the screen is a speck: it keeps its last picture.
const MIN_READABLE_PX = 12;
export const DRAW_CEILING = 300;
// Metres the lit face stands out of the screen part it covers, so the two never fight for depth.
const LIFT = 0.004;
const CAMERA_DISTANCE = 70;
// The picture's framing: it holds on the TV (close enough to see the TV inside the TV), backs off
// to the whole office, holds there and comes back.
const CLOSE_METRES = 2.6;
// Up close the TV sits up and left of the middle, as a fraction of the picture: furniture in front of
// a screen covers its lower part first, and the TV inside should stay in sight.
const CLOSE_OFFSET = { x: 0.2, y: 0.16 };
const WIDE_MARGIN = 1.04;
const CLOSE_SECONDS = 12, GLIDE_SECONDS = 5, WIDE_SECONDS = 8;
// A lit screen outshines the dark room. Applied only in the main view, so it never compounds inwards.
const NIGHT_GAIN = 2.4;

/** Every live screen of the map: { id, size, at } of its block and part. */
export function findScreens(map) {
  const screens = [];
  for (const { blocks } of map.zones) {
    for (const { id, parts } of blocks) {
      const part = parts?.find(p => p.mat === SCREEN_MATERIAL);
      if (part) screens.push({ id, size: part.size, at: part.at });
    }
  }
  return screens;
}

/** How far the framing is from the TV (0) to the whole office (1) at this time. */
export function framingAt(seconds) {
  const t = seconds % (CLOSE_SECONDS + WIDE_SECONDS + 2 * GLIDE_SECONDS);
  const { smoothstep } = THREE.MathUtils;
  return smoothstep(t, CLOSE_SECONDS, CLOSE_SECONDS + GLIDE_SECONDS)
    - smoothstep(t, CLOSE_SECONDS + GLIDE_SECONDS + WIDE_SECONDS, CLOSE_SECONDS + WIDE_SECONDS + 2 * GLIDE_SECONDS);
}

/**
 * Whether a new picture is worth drawing. box: the screen's bounds in the main view (NDC, -1 to 1);
 * frameDraws: what the frame has drawn so far, pictureDraws: what a picture costs.
 */
export function isPictureDue({ sinceLast, box, viewWidth, isFacing, isReduced, frameDraws = 0, pictureDraws = 0 }) {
  return frameDraws + pictureDraws < DRAW_CEILING
    && sinceLast >= 1 / (isReduced ? REDUCED_MOTION_HZ : PICTURE_HZ) && isFacing
    && box.max.x > -1 && box.min.x < 1 && box.max.y > -1 && box.min.y < 1
    && (box.max.x - box.min.x) / 2 * viewWidth >= MIN_READABLE_PX;
}

/** Films the scene into picture.texture in one colour pass. */
function createFilm(renderer) {
  const pictureOptions = { minFilter: THREE.NearestMipmapNearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: true };
  // The TV samples the previous picture while the scene draws into raw. Swap the targets
  // so the raw colour becomes the next picture without a blit.
  let raw = new THREE.WebGLRenderTarget(1, 1, pictureOptions);
  let picture = new THREE.WebGLRenderTarget(1, 1, pictureOptions);
  raw.texture.colorSpace = picture.texture.colorSpace = THREE.SRGBColorSpace;

  function shoot(scene, camera) {
    const { autoUpdate } = renderer.shadowMap;
    const previousTarget = renderer.getRenderTarget();
    // Motes are one art pixel at any zoom (snow at this one); lines and helpers belong to the editor.
    const hidden = scene.children.filter(o => o.visible && (o.isPoints || o.isLine || o.userData.isEditorHelper || o.userData.isOffTvShot));
    for (const o of hidden) o.visible = false;
    renderer.shadowMap.autoUpdate = false;
    const before = renderer.info.render.calls;
    renderer.setRenderTarget(raw);
    renderer.render(scene, camera);
    [raw, picture] = [picture, raw];
    renderer.setRenderTarget(previousTarget);
    renderer.shadowMap.autoUpdate = autoUpdate;
    for (const o of hidden) o.visible = true;
    return renderer.info.render.calls - before;
  }

  return {
    get picture() { return picture; },
    setSize(width, height) { raw.setSize(width, height); picture.setSize(width, height); },
    shoot
  };
}

/**
 * Puts the live picture on every screen of the map. One picture for all of them: a single render per
 * update, framed on the first screen in view, whatever the number of screens. Default look only.
 * @param {any} viewer
 * @param {any} initialMap
 */
export function installMapScreen({ scene, rig, registry, events }, initialMap) {
  const { pixelArt, renderer } = rig;
  const film = createFilm(renderer);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.4, 300);
  const view = createPictureView(scene, camera, false);
  // Faces of their own, outside the blocks: picking still finds the TV, batches stay as they are.
  const lit = new THREE.MeshBasicMaterial({ map: film.picture.texture });
  // Put the plane at the front of the screen part, keeping the camera target at its centre.
  const geometry = new THREE.PlaneGeometry().translate(0, 0, 0.5);
  let faces = [];

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const right = new THREE.Vector3(), up = new THREE.Vector3(), normal = new THREE.Vector3();
  const tv = new THREE.Vector3(), close = new THREE.Vector3(), centre = new THREE.Vector3(), corner = new THREE.Vector3();
  const bounds = new THREE.Box3(), box = new THREE.Box2();
  camera.position.copy(VIEW_FROM);
  camera.lookAt(0, 0, 0);
  camera.matrixWorld.extractBasis(right, up, normal);
  let screen, wide, drawnAt = -Infinity;
  let checkedAt = -Infinity;

  function mapChanged(map) {
    for (const { face } of faces) scene.remove(face);
    faces = findScreens(map).map(s => {
      const face = new THREE.Mesh(geometry, lit);
      face.name = 'map-screen';
      face.matrixAutoUpdate = false;
      face.visible = false;
      scene.add(face);
      const [width, height, depth] = s.size;
      return { screen: s, face, local: new THREE.Matrix4().makeScale(width, height, depth + 2 * LIFT).setPosition(s.at[0], s.at[1], s.at[2]) };
    });
    // The picture takes the first screen's shape; the others are close enough to it (16:9 TVs).
    screen = faces[0]?.screen;
    wide = null;
    if (screen) film.setSize(PICTURE_WIDTH, Math.round(PICTURE_WIDTH * screen.size[1] / screen.size[0]));
    view.reset();
    checkedAt = -Infinity;
  }

  /** The whole office in the picture's shape: its centre and the metres across. */
  function wideFraming(aspect) {
    bounds.setFromObject(registry.worldGroup);
    const size = bounds.getSize(corner);
    const span = axis => Math.abs(axis.x) * size.x + Math.abs(axis.y) * size.y + Math.abs(axis.z) * size.z;
    return { metres: WIDE_MARGIN * Math.max(span(right), span(up) * aspect), centre: bounds.getCenter(new THREE.Vector3()) };
  }

  function frameCamera(seconds) {
    const aspect = screen.size[0] / screen.size[1];
    wide ??= wideFraming(aspect);
    const metres = CLOSE_METRES * (wide.metres / CLOSE_METRES) ** framingAt(seconds);
    // The centre moves with the width, so the glide is a straight zoom on one point.
    close.copy(tv).addScaledVector(right, CLOSE_OFFSET.x * CLOSE_METRES).addScaledVector(up, -CLOSE_OFFSET.y * CLOSE_METRES / aspect);
    centre.lerpVectors(close, wide.centre, (metres - CLOSE_METRES) / (wide.metres - CLOSE_METRES));
    camera.right = metres / 2;
    camera.top = metres / aspect / 2;
    camera.left = -camera.right;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    camera.position.copy(centre).addScaledVector(VIEW_FROM, CAMERA_DISTANCE);
    camera.updateMatrixWorld();
  }

  /** Puts a face on its block (followed on every frame: the block may be under the editor's drag); true if due. */
  function follow({ screen: { id }, face, local }, elapsed, isReduced) {
    const block = registry.byId.get(id);
    if (!block) return false;
    block.updateWorldMatrix(true, false);
    face.matrix.multiplyMatrices(block.matrixWorld, local);
    face.updateMatrixWorld(true);
    normal.setFromMatrixColumn(face.matrixWorld, 2);
    box.makeEmpty();
    for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) {
      box.expandByPoint(/** @type {any} */ (corner.set(x, y, 0.5).applyMatrix4(face.matrixWorld).project(rig.camera)));
    }
    return isPictureDue({ sinceLast: elapsed - drawnAt, box, viewWidth: pixelArt.viewport.width, isFacing: normal.dot(VIEW_FROM) > 0, isReduced });
  }

  function step({ elapsed, draws, isBusy }) {
    if (!screen || document.hidden) return;
    const isReduced = motion.matches;
    // One picture for every screen, drawn when at least one of them is due, framed on the first one due.
    const due = faces.filter(entry => follow(entry, elapsed, isReduced));
    if (!due.length) return;
    // Reduced motion slows the drawing (isPictureDue), not the looking: a change shows within one check.
    if (isBusy || draws >= DRAW_CEILING || elapsed - checkedAt < 1 / PICTURE_HZ) return;
    checkedAt = elapsed;
    tv.setFromMatrixPosition(due[0].face.matrixWorld);
    frameCamera(isReduced ? 0 : elapsed);
    if (!view.shouldDraw(lit, DRAW_CEILING - draws)) return;
    drawnAt = elapsed;
    lit.color.setScalar(1);
    film.shoot(scene, camera);
    lit.map = film.picture.texture;
    lit.color.setScalar(THREE.MathUtils.lerp(1, NIGHT_GAIN, pixelArt.outlineUniforms.nightTint.value));
    for (const { face } of faces) face.visible = true;
  }

  /** Initializes both picture buffers and the film's passes while the loader is still visible. */
  function warmUp() {
    if (!screen || !registry.byId.has(screen.id)) return;
    for (const entry of faces) follow(entry, 0, false);
    tv.setFromMatrixPosition(faces[0].face.matrixWorld);
    frameCamera(0);
    film.shoot(scene, camera);
    lit.map = film.picture.texture;
    const hidden = faces.filter(({ face }) => !face.visible);
    for (const { face } of hidden) face.visible = true;
    try {
      film.shoot(scene, camera);
      lit.map = film.picture.texture;
    } finally {
      for (const { face } of hidden) face.visible = false;
    }
  }

  mapChanged(initialMap);
  events.addEventListener('rendered', step);
  return {
    get picture() { return film.picture; },
    warmUp,
    mapChanged
  };
}
