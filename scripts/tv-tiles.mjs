// Build time: what is stored of a tile's unlit picture (see render-tv-office.mjs).

/**
 * The unlit colour picture of one tile as stored: its alpha holds the room of each texel (the lit picture keeps the alpha
 * the outline pass reads). Null when it is the lit picture, which is then stored once.
 * @param {Uint8Array} lit RGBA
 * @param {Uint8Array} unlit RGBA, same size
 * @param {Uint8Array} rooms one room (0 to 255) a texel
 */
export function unlitTile(lit, unlit, rooms) {
  if (Buffer.compare(lit, unlit) === 0) return null;
  const stored = Uint8Array.from(unlit);
  rooms.forEach((room, i) => { stored[i * 4 + 3] = room; });
  return stored;
}
