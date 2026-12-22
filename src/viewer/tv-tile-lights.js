// Which of a tile's two looks (lit, unlit) each room shows, kept in the tile's own textures: `colour` holds the look every
// room has now and `unlit` the other one, so a frame reads one picture. When a room's light changes, the two looks change
// places in its texels, a strip a frame: no more memory is held, and nothing is loaded again to put them back.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { MAX_ROOM_LEVELS } from '../shared/room-occupancy.js';

/** Rows of a tile done in one frame: a whole tile has five times the texels of a TV's frame. */
const SWAP_ROWS = 64;

/**
 * Levels are 1 (lit) or 0 (dark), one a room. `textures` are a tile's, as createPictures gives them.
 * @param {(textures: any, row: number, rows: number, changed: Float32Array) => void} swapRows exchanges the two looks of the changed rooms (1) in these rows
 */
export function createTileLights(swapRows) {
  const states = new WeakMap(), changed = new Float32Array(MAX_ROOM_LEVELS);
  // shown: the look in `colour` now; next: the one it is being given, there already in the first `row` rows.
  function stateOf(textures) {
    let state = states.get(textures);
    if (!state) states.set(textures, state = { shown: new Float32Array(MAX_ROOM_LEVELS).fill(1), next: new Float32Array(MAX_ROOM_LEVELS), row: 0 });
    return state;
  }
  function isSettled(textures, levels) {
    if (!textures.unlit) return true;
    const { shown, row } = stateOf(textures);
    return row === 0 && shown.every((level, room) => level === levels[room]);
  }
  return {
    /** `colour` alone is the tile's picture. */
    isSettled,
    /** One strip of the first of these tiles that needs it. A change that comes halfway waits for the end of the tile. */
    step(tiles, levels) {
      const textures = tiles.find(tile => !isSettled(tile, levels));
      if (!textures) return;
      const state = stateOf(textures), { shown, next } = state;
      if (state.row === 0) next.set(levels);
      for (let room = 0; room < MAX_ROOM_LEVELS; room++) changed[room] = shown[room] === next[room] ? 0 : 1;
      swapRows(textures, state.row, SWAP_ROWS, changed);
      state.row += SWAP_ROWS;
      if (state.row < textures.unlit.image.height) return;
      shown.set(next);
      state.row = 0;
    },
    /**
     * For a tile that is not settled: how much of `colour`, the rest being `unlit`, each room takes, in the rows still to
     * do (roomLevel) and in those done (swappedLevel). Answers how many are done.
     */
    fill(textures, levels, roomLevel, swappedLevel) {
      const { shown, next, row } = stateOf(textures);
      for (let room = 0; room < MAX_ROOM_LEVELS; room++) {
        roomLevel[room] = shown[room] === levels[room] ? 1 : 0;
        swappedLevel[room] = next[room] === levels[room] ? 1 : 0;
      }
      return row;
    }
  };
}

const vertexShader = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const fragmentShader = /* glsl */ `
uniform sampler2D tRooms, tFrom;
uniform float changed[${MAX_ROOM_LEVELS}];
uniform int row, fromRow;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  int room = int(texelFetch(tRooms, at - ivec2(0, row), 0).a * 255.0 + 0.5);
  if (room >= ${MAX_ROOM_LEVELS} || changed[room] < 0.5) discard;
  gl_FragColor = texelFetch(tFrom, at - ivec2(0, fromRow), 0);
}`;

/** The exchange on the graphics card, for createTileLights. Each texture is a render target's, kept in its userData.target. */
export function createRowSwap(renderer, tileWidth) {
  const kept = new THREE.FramebufferTexture(tileWidth, SWAP_ROWS); // the strip of `unlit` as it was, with the rooms in its alpha
  kept.colorSpace = THREE.SRGBColorSpace;
  const uniforms = { tRooms: { value: kept }, tFrom: { value: null }, changed: { value: null }, row: { value: 0 }, fromRow: { value: 0 } };
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false,
    // The colour is replaced and the alpha stays: the rooms in one texture, what the outline pass reads in the other.
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.ZeroFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor
  }));
  const from = new THREE.Vector2();
  return ({ colour, unlit }, row, rows, changed) => {
    const before = renderer.getRenderTarget(), { autoClear } = renderer;
    const write = (texture, source, fromRow) => {
      const { target } = texture.userData;
      target.viewport.set(0, row, target.width, Math.min(rows, target.height - row));
      uniforms.tFrom.value = source;
      uniforms.fromRow.value = fromRow;
      renderer.setRenderTarget(target);
      quad.render(renderer);
    };
    renderer.autoClear = false;
    uniforms.changed.value = changed;
    uniforms.row.value = row;
    renderer.setRenderTarget(unlit.userData.target);
    renderer.copyFramebufferToTexture(from.set(0, row), kept);
    write(unlit, colour, 0);
    write(colour, kept, row);
    renderer.setRenderTarget(before);
    renderer.autoClear = autoClear;
  };
}
