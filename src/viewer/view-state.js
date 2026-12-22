// The view settings (camera, walls, light, pixel size, overlays) as one JSON object, so a
// page can start from a chosen view and remember the last one.

import { getOffice } from '../shared/office.js';
import { MIN_DENSITY, ZOOM_STEPS } from './pixel-art.js';

// No target of its own: pixelPose opens on the reception desk, or on the middle of a building without one.
export const DEFAULT_VIEW = { wallMode: 'low', trailVisible: true, pinsVisible: false, camTarget: null };

/** Older perspective poses, unknown zoom levels and views saved further out than the minimum
 * step open at the current reception desk. */
export function pixelPose(reception, saved, density) {
  const target = saved.camTarget;
  if (ZOOM_STEPS.includes(saved.pixelsPerMetre) && saved.pixelsPerMetre >= MIN_DENSITY && Array.isArray(target)
      && target.length === 3 && target.every(Number.isFinite)) {
    return { target, density: saved.pixelsPerMetre };
  }
  return { target: reception.toArray?.() ?? reception, density };
}

const round4 = (n) => Math.round(n * 10000) / 10000;

/** The viewer's current view settings. */
export function serializeView(viewer) {
  const { rig } = viewer;
  return {
    pixelsPerMetre: rig.pixelArt.pixelsPerMetre,
    wallMode: viewer.wallMode,
    isNight: viewer.lightMode === 'auto' ? false : viewer.isNight,
    ...(viewer.lightMode ? { lightMode: viewer.lightMode } : {}),
    ...(viewer.saturation ? { saturation: viewer.saturation } : {}),
    trailVisible: viewer.isTrailVisible,
    pinsVisible: viewer.pinsVisible,
    camTarget: [round4(rig.controls.target.x), round4(rig.controls.target.y), round4(rig.controls.target.z)]
  };
}

/** Applies view settings; missing or malformed fields are left as they are. */
export function applyView(viewer, v) {
  if (!v || typeof v !== 'object') return;
  const { rig } = viewer;
  if (v.wallMode) viewer.setWallMode(v.wallMode);
  if (viewer.lightMode && v.lightMode) viewer.setLightMode(v.lightMode);
  else if (typeof v.isNight === 'boolean' && (viewer.lightMode || v.isNight !== viewer.isNight)) viewer.setNight(v.isNight);
  if (Number.isFinite(v.saturation)) viewer.setSaturation(v.saturation);
  if (typeof v.trailVisible === 'boolean') viewer.setTrailVisible(v.trailVisible);
  if (typeof v.pinsVisible === 'boolean') viewer.setPinsVisible(v.pinsVisible);
  if (!('camTarget' in v || 'pixelsPerMetre' in v)) return;
  const reception = viewer.registry.byId.get(getOffice().people.receptionist?.desk)?.position ?? rig.middle;
  const pose = pixelPose(reception, v, rig.pixelArt.startDensity);
  rig.pixelArt.setDensity(pose.density, false);
  rig.setPose(rig.controls.target.clone().fromArray(pose.target));
}
