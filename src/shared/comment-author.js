/** The characters a typed name may hold: letters with their accents, digits, spaces, apostrophes, dots and hyphens. No markup, no controls. */
export const NAME_CHARS = String.raw`\p{L}\p{M}\p{Nd} .'’\-‐‑`;
const COMMENT_NAME = new RegExp(`^[${NAME_CHARS}_]{1,40}$`, 'u');

/** Return a trimmed comment name, or null if it is outside the allowed character set or length. */
export function commentName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return COMMENT_NAME.test(name) ? name : null;
}
