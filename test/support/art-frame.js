/**
 * Page-side helpers for the pixel specs that read the art-pixel frame (one texel per art pixel) and pan it by
 * whole art pixels. They run in the page, so each is self-contained; the page needs installFakeFrames and ?debug.
 */

/** Points the camera at (x, y, z) at a density and draws; panArt shifts it that many art pixels to the screen right. */
export function aim({ x, y, z, density, panArt = 0 }) {
  const { viewer } = window.__dbg;
  const { rig } = viewer;
  rig.cancelGlide();
  rig.pixelArt.setDensity(density, false);
  const target = rig.controls.target.clone().set(x, y, z);
  rig.setPose(target);
  if (panArt) {
    const right = target.clone().set(1, 0, 0).applyQuaternion(rig.camera.quaternion);
    rig.setPose(target.addScaledVector(right, panArt / rig.pixelArt.displayedArtPerMetre));
  }
  for (let frame = 0; frame < 6; frame++) window.__step(1, 100);
}

/** The drawn frame as { width, height, luma[] } (luma is Rec. 709 of the sRGB levels, row 0 at the bottom). */
export function readFrame() {
  const { renderer, viewer } = window.__dbg;
  const { upscaleTarget: target } = viewer.rig.pixelArt;
  const data = new Uint8Array(target.width * target.height * 4);
  renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, data);
  const luma = [];
  for (let i = 0; i < data.length; i += 4) luma.push(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
  return { width: target.width, height: target.height, luma };
}

/** Art pixels (column, row from the bottom) of world points [x, y, z] in the current frame. */
export function pixelsOf(points) {
  const { viewer } = window.__dbg;
  const { rig } = viewer;
  const { upscaleTarget: target } = rig.pixelArt;
  return points.map(([x, y, z]) => {
    const point = rig.controls.target.clone().set(x, y, z).project(rig.camera);
    return [Math.floor((point.x + 1) * target.width / 2), Math.floor((point.y + 1) * target.height / 2)];
  });
}
