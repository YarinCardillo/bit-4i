/** One axis of the upscale shader, in art texels. Width is the footprint of one screen pixel. */
export function samplePosition(position, width) {
  const edge = Math.floor(position + 0.5);
  return edge + Math.max(-0.5, Math.min(0.5, (position - edge) / width));
}
