import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { createOutlineRenderer } from './outline.js';
import { ART_PIXEL_DEVICE_PX } from './nitido.js';

export const ZOOM_STEPS = [1, 2, 3, 4, 5, 6, 8, 12, 16, 20, 24, 32, 48];
/** The farthest whole step: below it desks, chairs and people blur into specks. Chosen
 * by comparing 5, 6, 8 and 12 on a 390x844 phone. */
export const MIN_DENSITY = 12;
const right = new THREE.Vector3(), up = new THREE.Vector3();
// One texel covers the camera snap and one covers the ridge shader's neighbour sample.
const UPSCALE_MARGIN = 2;
// TV mode draws one art pixel more past each edge, so the finished picture can be moved over it by whole screen pixels.
const TV_MARGIN = 1;

/** Art texels cover the viewport; the container clips the final partial row or column. */
export function artSize(w, h, k = Math.max(3, Math.min(6, Math.round(Math.min(w, h * 1.6) / 360)))) {
  return { width: Math.ceil(w / k), height: Math.ceil(h / k), k };
}

/** TV mode's own grid, the one its pictures are made on: one odd and one even side, on any screen. */
export function tvArtSize(w, h, pixelSize) {
  const { width, height, k } = artSize(w, h, pixelSize);
  return { width: width + (1 - width % 2), height: height + height % 2, k };
}

/** Close framing in art pixels per metre. */
export const initialDensity = width => width < 200 ? 20 : 24;

/** Move one step, stopping at the widest useful overview. */
export function stepDensity(current, direction, minimum = MIN_DENSITY) {
  const index = THREE.MathUtils.clamp(ZOOM_STEPS.indexOf(current) + direction, 0, ZOOM_STEPS.length - 1);
  return Math.max(minimum, MIN_DENSITY, ZOOM_STEPS[index]);
}

/** Snap only the two coordinates visible to the camera. The residual is in art texels. */
export function snapCamera(camera, snapped, density, residual) {
  snapped.position.copy(camera.position);
  snapped.quaternion.copy(camera.quaternion);
  if (snapped.near !== camera.near || snapped.far !== camera.far) {
    snapped.near = camera.near;
    snapped.far = camera.far;
    snapped.updateProjectionMatrix();
  }
  right.set(1, 0, 0).applyQuaternion(camera.quaternion);
  up.set(0, 1, 0).applyQuaternion(camera.quaternion);
  const x = right.dot(camera.position) * density, y = up.dot(camera.position) * density;
  residual.set(x - Math.round(x), y - Math.round(y));
  snapped.position.addScaledVector(right, -residual.x / density).addScaledVector(up, -residual.y / density);
  snapped.updateMatrixWorld();
}

// A zoom between two steps takes this long unless setDensity is given another time.
const STEP_SECONDS = 0.16;

// fine: art pixels per logical step pixel, so a step keeps its framing in metres.
function cameraScale(camera, viewport, snapped, target, startDensity, fine) {
  let density = startDensity, displayed = density, from = density, progress = 1, duration = STEP_SECONDS;

  function frame(view, size) {
    view.right = size.width / (2 * displayed * fine);
    view.top = size.height / (2 * displayed * fine);
    view.left = -view.right;
    view.bottom = -view.top;
    view.updateProjectionMatrix();
  }

  function project() {
    frame(camera, viewport);
    frame(snapped, target);
  }

  function setDensity(value, animate = true, seconds = STEP_SECONDS) {
    if (!ZOOM_STEPS.includes(value)) return;
    duration = seconds;
    density = value;
    from = displayed;
    progress = animate ? 0 : 1;
    if (!animate) { displayed = value; project(); }
  }

  function step(dt, reduced) {
    if (progress === 1) return;
    progress = reduced ? 1 : Math.min(1, progress + dt / duration);
    displayed = THREE.MathUtils.lerp(from, density, THREE.MathUtils.smoothstep(progress, 0, 1));
    project();
  }

  return { project, setDensity, step, get density() { return density; }, get displayed() { return displayed; } };
}

/** The CSS move that puts a picture drawn on whole art pixels where the camera is, in whole screen pixels (k: CSS pixels to an art pixel). */
export function shiftOf(residual, k, pixelRatio) {
  const snap = value => Math.round(value * k * pixelRatio) / pixelRatio;
  return `translate3d(${snap(-residual.x)}px, ${snap(residual.y)}px, 0)`;
}

function createUpscalePass(outline, texture, residual) {
  const { texel } = outline.uniforms;
  return new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: { picture: { value: texture }, texel, residual: { value: residual } },
    depthTest: false, depthWrite: false, extensions: { derivatives: true },
    vertexShader: outline.vertexShader,
    fragmentShader: /* glsl */ `
      uniform sampler2D picture;
      uniform vec2 texel;
      uniform vec2 residual;
      varying vec2 vUv;

      void main() {
        const float margin = ${UPSCALE_MARGIN.toFixed(1)};
        vec2 p = margin + vUv * (1.0 / texel - 2.0 * margin) + residual;
        // Only a screen pixel straddling a boundary samples between texel centres.
        vec2 edge = floor(p + 0.5);
        vec2 sampleAt = edge + clamp((p - edge) / fwidth(p), -0.5, 0.5);
        gl_FragColor = texture2D(picture, sampleAt * texel);
        #include <colorspace_fragment>
      }`
  }));
}

/** Low-resolution scene with ridge lighting and optional subpixel camera correction. */
export function createPixelArt(renderer, container, camera, pixelSize, { isSmooth = true, dprCap = Infinity, isTv = false } = {}) {
  renderer.info.autoReset = false;
  const base = artSize(container.clientWidth, container.clientHeight, pixelSize);
  const startDensity = initialDensity(base.width);
  const pixelRatio = () => Math.min(window.devicePixelRatio || 1, dprCap);
  const k = Math.min(base.k, ART_PIXEL_DEVICE_PX / pixelRatio());
  const fine = base.k / k;
  const viewport = { width: 0, height: 0 };
  const snapped = camera.clone(), residual = new THREE.Vector2();
  const target = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  target.texture.colorSpace = THREE.SRGBColorSpace;
  const scale = cameraScale(camera, viewport, snapped, target, startDensity, fine);
  // Light the ridges on the snapped grid before filtering. Apply the camera offset exactly once: the upscale pass or the TV's CSS does.
  const outline = createOutlineRenderer(renderer, target, isSmooth || isTv ? new THREE.Vector2() : residual);
  const quad = new FullScreenQuad(outline.material);
  // A TV's browser stretches the small picture by itself (.pixel-art in the CSS): filling the whole screen here costs it frames.
  const picture = isSmooth && !isTv ? new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false }) : null;
  if (picture) picture.texture.colorSpace = THREE.SRGBColorSpace;
  const upscale = picture ? createUpscalePass(outline.material, picture.texture, residual) : null;

  function resize() {
    const { width, height } = (isTv ? tvArtSize : artSize)(container.clientWidth, container.clientHeight, k);
    viewport.width = width;
    viewport.height = height;
    const border = upscale ? 2 * UPSCALE_MARGIN : isTv ? 2 * TV_MARGIN : 0;
    target.setSize(width + border, height + border);
    outline.resize();
    picture?.setSize(target.width, target.height);
    renderer.setPixelRatio(isTv ? (1 + 1e-6) / k : pixelRatio()); // the hair more keeps the rounding down from losing a column
    const canvas = isTv ? target : viewport; // the TV's canvas is the whole picture, shifted over the screen
    renderer.setSize(canvas.width * k, canvas.height * k);
    if (isTv) {
      renderer.domElement.style.margin = `${-TV_MARGIN * k}px`;
      // The vignette keeps the viewport's shape, not the larger picture's.
      outline.material.uniforms.viewSpan.value.set(target.width / width, target.height / height);
    }
    scale.project();
  }
  renderer.domElement.classList.add('pixel-art');
  resize();

  /** Current scene camera, including the overscan projection and subpixel snap. */
  function snapView() {
    camera.updateMatrixWorld();
    snapCamera(camera, snapped, scale.displayed * fine, residual);
    return snapped;
  }

  function present() {
    renderer.setRenderTarget(picture);
    quad.render(renderer);
    if (isTv) renderer.domElement.style.transform = shiftOf(residual, k, pixelRatio());
  }

  /** TV mode only: a still of the last frame. The canvas is drawn again and copied in the same task, as it is empty once shown. */
  function copyTo(still) {
    const { domElement } = renderer;
    present();
    still.width = domElement.width;
    still.height = domElement.height;
    still.style.cssText = domElement.style.cssText;
    still.getContext('2d').drawImage(domElement, 0, 0);
  }

  /** TV mode only: pictures of the static office, drawn under what moves (see tv-office.js). */
  let backdrop = null;

  /** keepCounts: the frame's counters already hold earlier passes of this frame (they count in its total). */
  const times = { pictures: 0, colour: 0, normals: 0 }; // milliseconds of the last frame, for TV mode's report
  function render(scene, keepCounts = false) {
    const started = performance.now();
    if (!keepCounts) renderer.info.reset();
    const view = snapView();
    const density = scale.displayed * fine;
    const isBacked = backdrop?.begin(scene, view, { density, width: target.width, height: target.height }) ?? false;
    // The pictures of this view are on their way: the last frame stays, as drawing the whole office takes a TV seconds.
    if (!isBacked && backdrop?.isAwaited) return;
    const placed = performance.now();
    let coloured;
    try {
      renderer.setRenderTarget(target);
      if (isBacked) backdrop.draw('colour');
      // A colour background would clear the pictures just drawn.
      const background = scene.background;
      if (isBacked) scene.background = null;
      renderer.render(scene, view);
      scene.background = background;
      coloured = performance.now();
      outline.renderNormals(scene, view, density, isBacked ? backdrop : null);
    } finally {
      if (isBacked) backdrop.end();
    }
    Object.assign(times, { pictures: placed - started, colour: coloured - placed, normals: performance.now() - coloured });
    present();
    if (upscale) {
      renderer.setRenderTarget(null);
      upscale.render(renderer);
    }
  }
  return { copyTo, target, normalsTarget: outline.normals, upscaleTarget: picture, isSmooth,
    viewport, k, fine, startDensity, get artPerMetre() { return scale.density * fine; },
    get displayedArtPerMetre() { return scale.displayed * fine; },
    /** Device pixels to a metre at a zoom step (the present one without an argument). */
    screenPerMetre: (density = scale.density) => density * fine * k * pixelRatio(),
    outlineUniforms: outline.material.uniforms, get pixelsPerMetre() { return scale.density; },
    times, setDensity: scale.setDensity, step: scale.step, resize, snapView, render,
    get backdrop() { return backdrop; },
    setBackdrop(value) { backdrop = value; } };
}

/** Fit the building bounds in screen space, rounding down to an available whole density. */
export function overviewDensity(bounds, camera, target) {
  const size = bounds.getSize(new THREE.Vector3());
  const span = (x, y) => {
    const axis = new THREE.Vector3(x, y, 0).applyQuaternion(camera.quaternion);
    return Math.abs(axis.x) * size.x + Math.abs(axis.y) * size.y + Math.abs(axis.z) * size.z;
  };
  const fit = 0.9 * Math.min(target.width / span(1, 0), target.height / span(0, 1));
  // Never further than the minimum step: on a phone the floor does not fit, and that is accepted.
  return Math.max(MIN_DENSITY, ZOOM_STEPS.filter(value => value <= fit).at(-1) ?? ZOOM_STEPS[0]);
}

/** Wheel and pinch select discrete scales while two-finger translation follows the midpoint. */
export function installStepZoom(canvas, controls, zoom, pan) {
  canvas.addEventListener('wheel', event => {
    if (!controls.enabled || !event.deltaY) return;
    event.preventDefault();
    zoom(-Math.sign(event.deltaY));
  }, { passive: false });
  const fingers = new Map();
  let anchor = 0;
  const distance = () => {
    const [a, b] = fingers.values();
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  };
  const midpoint = () => {
    const [a, b] = fingers.values();
    return { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 };
  };
  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    fingers.set(e.pointerId, e);
    if (fingers.size === 2) anchor = distance();
  });
  canvas.addEventListener('pointermove', e => {
    if (!fingers.has(e.pointerId)) return;
    const previous = controls.enabled && fingers.size === 2 ? midpoint() : null;
    fingers.set(e.pointerId, e);
    if (!previous) return;
    pan(previous, midpoint());
    const span = distance();
    const ratio = span / anchor;
    if (ratio > 1.18 || ratio < 1 / 1.18) {
      zoom(ratio > 1 ? 1 : -1);
      anchor = span;
    }
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, e => {
      fingers.delete(e.pointerId);
      if (fingers.size === 2) anchor = distance();
    });
  }
}
