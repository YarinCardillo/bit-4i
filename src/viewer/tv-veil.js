// TV mode's cut from one shot to the next: a still of the last frame stays over the new view until
// that one is drawn, then fades out.
const FADE_MS = 500;

/**
 * @param {{ copyTo: (still: HTMLCanvasElement) => void, backdrop: { isAwaited: boolean } | null }} pixelArt
 * @param {HTMLCanvasElement} canvas the one the pixel art draws on
 */
export function createTvVeil(pixelArt, canvas) {
  let still = null, isCovering = false;
  return {
    /** Lays a copy of what the canvas shows now over it. */
    cover() {
      if (!still) {
        still = document.createElement('canvas');
        still.id = 'tv-veil';
        still.addEventListener('transitionend', () => still.remove());
      }
      pixelArt.copyTo(still);
      Object.assign(still.style, { transition: 'none', opacity: '1' });
      canvas.after(still);
      isCovering = true;
    },
    /** After each frame drawn (none is under the still screen): the copy fades out once the view behind it has its pictures. */
    step() {
      if (!isCovering || pixelArt.backdrop?.isAwaited) return;
      isCovering = false;
      void still.offsetWidth; // laid in this same frame, it has to be seen opaque once or it would vanish without a fade
      Object.assign(still.style, { transition: `opacity ${FADE_MS}ms linear`, opacity: '0' });
    },
    remove() { still?.remove(); }
  };
}
