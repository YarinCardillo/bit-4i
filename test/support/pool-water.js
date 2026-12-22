/** Read the composited pool surface from the game camera, in 8-bit sRGB art pixels. */
export function samplePoolWater(isCheckingLights = false) {
  const { renderer, viewer, scene } = window.__dbg;
  const { pixelArt } = viewer.rig;
  const { target } = pixelArt;
  const { width, height } = target;
  const water = scene.getObjectByName('roof-pool');
  const material = water.material;
  const marker = material.clone();
  // An opaque marker with the same geometry, depth test and draw order gives the visible water mask.
  marker.fragmentShader = 'void main() { gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0); }';
  const frame = new Uint8Array(width * height * 4);
  const mask = new Uint8Array(frame.length);
  try {
    pixelArt.render(scene);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, frame);
    water.material = marker;
    pixelArt.render(scene);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, mask);
  } finally {
    water.material = material;
    marker.dispose();
    pixelArt.render(scene);
  }

  const totals = [0, 0, 0];
  const regions = [];
  if (isCheckingLights) {
    // Two neighbouring fixtures and their midpoint, just inside the long wall: the fixtures share it evenly, about 3.6 m each.
    const wall = material.uniforms.shore.value[1];
    const length = wall.z - wall.x, share = length / Math.round(length / 3.6);
    const project = x => viewer.rig.camera.position.clone()
      .set(x, water.geometry.attributes.position.getY(0), wall.y + 0.85).project(viewer.rig.camera);
    for (const x of [1.5, 2, 2.5].map(shares => wall.x + shares * share)) {
      const point = project(x);
      regions.push({ x: (point.x + 1) * width / 2, y: (point.y + 1) * height / 2, sum: 0, pixels: 0 });
    }
  }
  let pixels = 0, greenerPixels = 0, redderPixels = 0;
  for (let i = 0; i < mask.length; i += 4) {
    if (mask[i] !== 255 || mask[i + 1] !== 0 || mask[i + 2] !== 255) continue;
    pixels++;
    for (let channel = 0; channel < totals.length; channel++) totals[channel] += frame[i + channel];
    if (frame[i + 1] > frame[i + 2]) greenerPixels++;
    if (frame[i] > frame[i + 1]) redderPixels++;
    for (const region of regions) {
      const x = i / 4 % width + 0.5, y = Math.floor(i / 4 / width) + 0.5;
      if (Math.hypot(x - region.x, y - region.y) > 3) continue;
      region.sum += frame[i] * 0.2126 + frame[i + 1] * 0.7152 + frame[i + 2] * 0.0722;
      region.pixels++;
    }
  }
  const mean = totals.map(total => total / pixels);
  const meanLuma = mean[0] * 0.2126 + mean[1] * 0.7152 + mean[2] * 0.0722;
  return { pixels, greenerPixels, redderPixels, mean, meanLuma,
    patches: regions.map(({ sum, pixels }) => ({ luma: sum / pixels, pixels })) };
}
