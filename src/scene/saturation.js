// The viewer's saturation slider: how much more HSL saturation every outdoor and shared colour gets.
import { Color } from 'three';

let extra = 0;

/** Sets the extra saturation in percent (0 is the palette as drawn); negative or malformed values count as 0. */
export function setSaturation(percent) {
  extra = Math.max(0, Number(percent) || 0) / 100;
}

export const getSaturation = () => extra * 100;

/** N% more HSL saturation, so greys barely move. Returns a new Color. */
export function saturate(color) {
  const c = new Color(color);
  if (!extra) return c;
  const hsl = c.getHSL({ h: 0, s: 0, l: 0 });
  return c.setHSL(hsl.h, Math.min(1, hsl.s * (1 + extra)), hsl.l);
}
