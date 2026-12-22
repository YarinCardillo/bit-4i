/** A stable 32-bit hash of a text: seeds each choice of a day separately, so one missing stop cannot change the others. */
export function hash(text) {
  let value = 2166136261;
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  return value >>> 0;
}
