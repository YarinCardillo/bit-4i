// Keeps the labels over the agents apart: each takes the free place nearest to where it wants to be.

const GAP = 4;

const overlaps = (a, b) => a.x < b.x + b.width + GAP && b.x < a.x + a.width + GAP
  && a.y < b.y + b.height + GAP && b.y < a.y + a.height + GAP;

/**
 * @param {{ x: number, y: number, width: number, height: number }[]} wanted boxes by their top left
 *   corner, the most important first
 * @param {{ left: number, top: number, right: number, bottom: number }} area they must stay in
 * @param {{ x: number, y: number, width: number, height: number }[]} fixed boxes already on screen that stay where they are
 * @returns {({ x: number, y: number } | null)[]} a place for each, or null when there is no room left
 */
export function placeLabels(wanted, { left, top, right, bottom }, fixed = []) {
  const placed = [...fixed];
  return wanted.map(({ x, y, width, height }) => {
    const clampX = value => Math.max(left, Math.min(right - width, value));
    const clampY = value => Math.max(top, Math.min(bottom - height, value));
    const home = { x: clampX(x), y: clampY(y), width, height };
    const isClear = box => !placed.some(other => overlaps(box, other));
    let best = isClear(home) ? home : null;
    if (!best) {
      // The nearest free place always touches the edges of other labels, so only those are tried.
      const xs = [home.x, ...placed.flatMap(other => [clampX(other.x - width - GAP), clampX(other.x + other.width + GAP)])];
      const ys = [home.y, ...placed.flatMap(other => [clampY(other.y - height - GAP), clampY(other.y + other.height + GAP)])];
      let least = Infinity;
      for (const tryX of xs) {
        for (const tryY of ys) {
          const box = { x: tryX, y: tryY, width, height };
          const moved = Math.hypot(tryX - home.x, tryY - home.y);
          if (moved < least && isClear(box)) { least = moved; best = box; }
        }
      }
    }
    if (!best) return null;
    placed.push(best);
    return { x: best.x, y: best.y };
  });
}

/**
 * Where a tooltip goes: beside its target, on the right when it fits, never over it while either side has room.
 * @param {{ x: number, y: number, width: number }} target its anchor (horizontal centre) and width
 * @param {{ width: number, height: number }} tip
 * @param {{ width: number, height: number }} view the screen
 */
export function besideTarget(target, tip, view) {
  const edge = 8, reach = target.width / 2 + edge;
  const right = target.x + reach;
  const x = right + tip.width <= view.width - edge ? right : target.x - reach - tip.width;
  const clamp = (value, max) => Math.max(edge, Math.min(max - edge, value));
  return { x: clamp(x, view.width - tip.width), y: clamp(target.y - 40, view.height - tip.height) };
}
