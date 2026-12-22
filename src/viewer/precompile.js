const PRECOMPILE_TIMEOUT_MS = 5_000;
const GPU_POLL_MS = 16;

async function waitForGpu(gl, deadline) {
  const fence = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return;
  try {
    gl.flush();
    while (!gl.isContextLost()) {
      const status = gl.clientWaitSync(fence, 0, 0);
      if (status === gl.WAIT_FAILED) throw new Error('GPU warm-up fence failed');
      if (status !== gl.TIMEOUT_EXPIRED) return;
      if (performance.now() >= deadline) throw new Error('GPU warm-up timed out');
      await new Promise(resolve => setTimeout(resolve, GPU_POLL_MS));
    }
  } finally {
    gl.deleteSync(fence);
  }
}

/** Visits the textures on scene materials, including custom shader uniforms. */
export function visitSceneTextures(scene, visit) {
  const materials = new Set();
  scene.traverse(({ material }) => {
    if (Array.isArray(material)) material.forEach(item => materials.add(item));
    else if (material) materials.add(material);
  });
  const textures = new Set();
  function collect(value) {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value?.isTexture && !value.isRenderTargetTexture && !value.isDepthTexture) textures.add(value);
  }
  for (const material of materials) {
    Object.values(material).forEach(collect);
    for (const { value } of Object.values(material.uniforms ?? {})) collect(value);
  }
  textures.forEach(visit);
}

/** Upload textures, compile both colour variants, and submit the real render passes during loading. */
export async function precompileScene(scene, { renderer, camera, pixelArt }, lighting, registry, areScreensOn, draw,
  { textures = [], withNightEmitters = run => run(), timeoutMs = PRECOMPILE_TIMEOUT_MS } = {}) {
  const gl = renderer.getContext();
  if (gl.isContextLost()) return;
  const uploaded = new Set();

  for (const texture of textures) {
    renderer.initTexture(texture);
    uploaded.add(texture);
  }

  function compileColour() {
    registry.batches.flush();
    visitSceneTextures(scene, texture => {
      if (uploaded.has(texture)) return;
      uploaded.add(texture);
      renderer.initTexture(texture);
    });
    const target = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const level = renderer.getActiveMipmapLevel();
    try {
      // Three r160 keys programs on the active target. The colour pass uses an offscreen target.
      renderer.setRenderTarget(pixelArt.target);
      return renderer.compileAsync(scene, camera);
    } finally {
      renderer.setRenderTarget(target, face, level);
    }
  }

  function withAlternateLighting(run) {
    const wereScreensOn = areScreensOn();
    try {
      registry.setScreensOn(!wereScreensOn);
      registry.batches.flush();
      return lighting.withNight(() => withNightEmitters(run));
    } finally {
      registry.setScreensOn(wereScreensOn);
      registry.batches.flush();
    }
  }

  // r160 queues programs synchronously and then polls for readiness, so each pass can restore
  // its temporary state before yielding to the clock or any other startup work.
  const deadlineAt = performance.now() + timeoutMs;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Shader precompilation timed out')), timeoutMs);
  });
  try {
    await Promise.race([compileColour(), deadline]);
    if (!gl.isContextLost()) await Promise.race([withAlternateLighting(compileColour), deadline]);
  } finally {
    clearTimeout(timer);
  }
  if (!gl.isContextLost() && draw) {
    withAlternateLighting(draw);
    draw();
    await waitForGpu(gl, deadlineAt);
  }
}
