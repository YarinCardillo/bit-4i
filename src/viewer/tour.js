// Tour: the stops (the office's tour.json, or the map's own), camera glides to them and the automatic
// walkthrough. The interface listens to 'tourchange' ({ index, auto }) on the events.
import * as THREE from 'three';
import { stopTitle } from '../ui/strings.js';

const TOUR_STOP_SECONDS = 3.8;
const STOP_GLIDE_SECONDS = 1.05;

/**
 * @param {any} rig camera rig
 * @param {any} stopsData tour stops
 * @param {THREE.EventDispatcher<any>} events
 */
export function createTour(rig, stopsData, events) {
  const stops = stopsData.map((s) => ({
    ...s,
    title: stopTitle(s.title),
    target: new THREE.Vector3(...s.target),
    camOffset: new THREE.Vector3(...s.camOffset),
    pinPos: new THREE.Vector3(...s.pinPos)
  }));

  let index = -1;
  let auto = false;
  let timer = 0;
  const changed = () => events.dispatchEvent({ type: 'tourchange', index, auto });

  function glideTo(i) {
    const stop = stops[i];
    rig.glideTo(stop.target.clone().add(stop.camOffset), stop.target.clone(), STOP_GLIDE_SECONDS);
  }

  function focusStop(i) {
    if (!stops[i]) return;
    auto = false;
    index = i;
    glideTo(i);
    changed();
  }

  function focusOverview() {
    auto = false;
    index = -1;
    rig.glideHome();
    changed();
  }

  function clearFocus() {
    index = -1;
    changed();
  }

  function startAutoTour() {
    auto = true;
    timer = 0;
    index = 0;
    glideTo(0);
    changed();
  }

  function stopAutoTour() {
    auto = false;
    changed();
  }

  /** Advances the automatic tour while the camera is not gliding. */
  function step(dt, isGliding) {
    if (!auto || isGliding) return;
    timer += dt;
    if (timer >= TOUR_STOP_SECONDS) {
      timer = 0;
      index = (index + 1) % stops.length;
      glideTo(index);
      changed();
    }
  }

  return {
    stops,
    get index() { return index; },
    get isActive() { return auto; },
    focusStop,
    focusOverview,
    clearFocus,
    startAutoTour,
    stopAutoTour,
    step
  };
}
