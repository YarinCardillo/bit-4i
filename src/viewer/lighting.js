// Daylight and evening office ambience.
import * as THREE from 'three';
import { CEILING_HEIGHT } from '../shared/light-points.js';
import { createClockBlend } from './clock-lighting.js';

const DAY = { background: '#182238', hemi: 0.95, dir: 1.25, dirColor: '#fff7ed', indoor: 0.45 };
const NIGHT = { background: '#0b1021', hemi: 0.42, dir: 0.35, dirColor: '#818cf8', indoor: 1.25 };

// Measured on t3ssel8r's daylight frames: sunlit grass #aac372 falls to #648a73 in shadow, red to
// 59%, green to 71%, blue almost unchanged. The sky light carries the blue, the sun only warmth.
const TOON_DAY = { background: '#8faac5', hemiColor: '#cadeff', groundColor: '#9a91a6', hemi: 2.72, dir: 1.6, dirColor: '#ffe295', indoor: 0 };
// The clock blend reads sky and ground colours from both ends.
// The night follows the Godot remake of t3ssel8r's scene (waterisblue_mm, r/godot): a dark teal
// ground (#144150) under a cool moon that still casts shadows, so stone reads blue grey, plus warm lamps.
const TOON_NIGHT = { ...NIGHT, background: '#144150', hemiColor: '#1288ff', groundColor: '#123a48', hemi: 0.7, dir: 0.55, dirColor: '#7fa6ff', indoor: 4.5 };
// The moon rises over this many degrees of sun below the horizon, from half strength at the horizon (it lights
// the floors from above with the full toon band where the low sun gave half), so sunset neither drops nor flares.
const MOONRISE_DEGREES = 6;
const MOON_AT_HORIZON = 0.3;
const TOON_LAMP = '#ffa65c';
const LAMP_COLOURS = { amber: '#ffd68a', cool: '#eef2ff' };
const COOL_SHARE = 0.9;
const SUN_AXIS = new THREE.Vector3(-0.3, 0.84, -0.46).normalize();

/** Centre the hard shadow on the visible floor, in whole shadow-map texels. */
export function createShadowFit(sun, axis = SUN_AXIS) {
  const horizontal = new THREE.Vector3(), vertical = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const shadow = sun.shadow.camera;
  return (camera, target, density) => {
    horizontal.set(axis.z, 0, -axis.x).normalize();
    vertical.crossVectors(axis, horizontal);
    camera.getWorldDirection(forward);
    const floorHeight = (camera.top - camera.bottom) / Math.max(0.1, -forward.y);
    const diameter = Math.hypot(camera.right - camera.left, floorHeight) + 8;
    const texel = Math.max(1 / density, diameter / sun.shadow.mapSize.x);
    const radius = texel * sun.shadow.mapSize.x / 2;
    if (radius !== shadow.right) {
      shadow.left = shadow.bottom = -radius;
      shadow.right = shadow.top = radius;
      shadow.far = 4 * radius + 24;
      shadow.updateProjectionMatrix();
    }
    const centre = sun.target.position.copy(target).addScaledVector(forward, -target.y / forward.y);
    for (const axis of [horizontal, vertical]) {
      const along = centre.dot(axis);
      centre.addScaledVector(axis, Math.round(along / texel) * texel - along);
    }
    sun.position.copy(centre).addScaledVector(axis, 2 * radius + 12);
    sun.target.updateMatrixWorld();
  };
}

/**
 * Adds the lights to the scene.
 * @param {THREE.Scene} scene
 * @param {any[][]} lightPositions [x, y, z, tone?] light points (src/shared/light-points.js)
 * @param {{ isFlat?: boolean }} [look] isFlat selects the banded daylight and clock of the default look
 */
export function createLighting(scene, lightPositions, { isFlat = false } = {}) {
  const day = isFlat ? TOON_DAY : DAY;
  const nightLook = isFlat ? TOON_NIGHT : NIGHT;
  scene.background = new THREE.Color(day.background);

  const hemiLight = new THREE.HemisphereLight(isFlat ? '#d2e0fa' : '#ffffff', isFlat ? '#9a91a6' : '#3b496b', day.hemi);
  hemiLight.position.set(0, 30, 0);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(day.dirColor, day.dir);
  if (isFlat) dirLight.position.copy(SUN_AXIS).multiplyScalar(50);
  else dirLight.position.set(-24, 38, 28);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(1024, 1024);
  dirLight.shadow.camera.left = -34;
  dirLight.shadow.camera.right = 34;
  dirLight.shadow.camera.top = 34;
  dirLight.shadow.camera.bottom = -34;
  dirLight.shadow.camera.near = 2;
  dirLight.shadow.camera.far = 120;
  dirLight.shadow.bias = -0.0015;
  if (isFlat) {
    dirLight.shadow.mapSize.set(512, 512);
    dirLight.shadow.bias = -0.00012;
    dirLight.shadow.normalBias = 0.012;
  }
  scene.add(dirLight);

  const lamps = lightPositions.map(([lx, ly, lz, tone]) => {
    const color = LAMP_COLOURS[tone] ?? (isFlat ? TOON_LAMP : '#fef08a');
    const pl = new THREE.PointLight(color, day.indoor, 16, 1.5);
    pl.position.set(lx, Math.max(ly, CEILING_HEIGHT), lz);
    // Only cool lights carry a share.
    if (tone === 'cool') pl.userData.share = COOL_SHARE;
    scene.add(pl);
    return pl;
  });

  let isNight = false;

  function setNight(night) {
    isNight = night;
    apply(night ? nightLook : day);
  }

  function apply(look) {
    /** @type {THREE.Color} */ (scene.background).set(look.background);
    if (isFlat) {
      hemiLight.color.set(look.hemiColor);
      hemiLight.groundColor.set(look.groundColor);
    }
    hemiLight.intensity = look.hemi;
    dirLight.intensity = dirLight.castShadow ? look.dir : 0;
    dirLight.color.set(look.dirColor);
    lamps.forEach((pl) => { pl.intensity = look.indoor * (pl.userData.share ?? 1); });
  }

  /** Queue work with night lights, leaving the live clock and its colour blend intact. */
  function withNight(queue) {
    const background = /** @type {THREE.Color} */ (scene.background);
    const savedBackground = background.clone();
    const groundColor = hemiLight.groundColor.clone();
    const hadShadow = dirLight.castShadow;
    const lights = [hemiLight, dirLight, ...lamps];
    const savedLights = lights.map(({ color, intensity }) => ({ color: color.clone(), intensity }));
    try {
      dirLight.castShadow = true;
      apply(nightLook);
      return queue();
    } finally {
      background.copy(savedBackground);
      hemiLight.groundColor.copy(groundColor);
      dirLight.castShadow = hadShadow;
      for (const [index, light] of lights.entries()) {
        light.color.copy(savedLights[index].color);
        light.intensity = savedLights[index].intensity;
      }
    }
  }

  const axis = SUN_AXIS.clone();
  const blend = isFlat && createClockBlend(apply, day, nightLook);

  function setClock(state, mode) {
    const isMoonlit = mode === 'night' || (mode === 'auto' && state.sunElevation <= 0);
    dirLight.castShadow = mode === 'day' || isMoonlit || (mode === 'auto' && state.sunElevation > 0);
    if (mode === 'auto' && !isMoonlit) {
      // The map has east on +X and north on -Z. Azimuth runs clockwise from north.
      const azimuth = THREE.MathUtils.degToRad(state.sunAzimuth);
      const elevation = THREE.MathUtils.degToRad(state.sunElevation);
      axis.set(Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation),
        -Math.cos(elevation) * Math.cos(azimuth));
    } else {
      axis.copy(SUN_AXIS);
    }
    blend(state, mode);
    if (mode === 'auto' && isMoonlit) dirLight.intensity *= THREE.MathUtils.lerp(MOON_AT_HORIZON, 1, THREE.MathUtils.smoothstep(-state.sunElevation, 0, MOONRISE_DEGREES));
  }

  return {
    get isNight() { return isNight; },
    /** The sun light and the unit vector towards it, for the ridge light. */
    sun: dirLight,
    sunAxis: axis,
    fitShadow: isFlat ? createShadowFit(dirLight, axis) : undefined,
    withNight,
    setNight,
    setClock: isFlat ? setClock : undefined
  };
}
