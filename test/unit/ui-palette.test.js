import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../src/styles.css', import.meta.url), 'utf8');
const root = css.match(/:root\s*{([^}]*)}/)[1];
const token = name => root.match(new RegExp(`--${name}:\\s*([^;]+);`))[1].trim();
const rgba = value => value.match(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/).slice(1).map(Number);
const hex = value => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
const linear = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
// The brightest thing the map can put behind a panel: its white wall (src/scene/vivid-palette.js).
const BRIGHTEST_MAP = hex('#fbf6ec');

for (const name of ['float', 'float-strong']) {
  test(`${name} surface is a translucent night tint, not black, and keeps the text readable`, () => {
    const [r, g, b, alpha] = rgba(token(name));
    assert.ok(alpha >= 0.7 && alpha <= 0.78, `alpha ${alpha}`);
    assert.ok(b > r && b > g, 'tinted toward the night blue');
    assert.ok(Math.max(r, g, b) > 8, 'not pure black');
    const worst = [r, g, b].map((v, i) => v * alpha + BRIGHTEST_MAP[i] * (1 - alpha));
    for (const ink of ['ink', 'ink-2']) assert.ok(contrast(hex(token(ink)), worst) >= 4.5, `${ink} on ${name}`);
    // The save-error icon (editor undo pill, on --float) is the only error cue there: a meaningful icon needs 3:1.
    if (name === 'float') assert.ok(contrast(hex(token('error')), worst) >= 3, 'error icon on float');
    else assert.ok(contrast(hex(token('error')), worst) >= 4.5, 'danger text on float-strong');
  });
}

test('hairlines are a low-alpha tint', () => {
  assert.ok(rgba(token('line'))[3] <= 0.2);
});

test('inner surfaces are not near-black', () => {
  for (const name of ['canvas', 'raised', 'control']) assert.ok(Math.max(...hex(token(name))) > 16, name);
});

test('the auth pages use the night tint, not pure black', () => {
  const auth = readFileSync(new URL('../../server/owner-auth.js', import.meta.url), 'utf8');
  assert.doesNotMatch(auth, /body\{background:#000[;}]/);
});

test('the TV caption keeps its own near-black panel', () => {
  assert.match(css, /\.tv-text\s*{[^}]*background:\s*rgba\(11, 11, 12, 0\.94\)/);
});

test('the sheet grip stays visible on the float surface over both the brightest and the darkest map', () => {
  const [r, g, b, alpha] = rgba(token('float-strong'));
  for (const behind of [BRIGHTEST_MAP, [0, 0, 0]]) {
    const surface = [r, g, b].map((v, i) => v * alpha + behind[i] * (1 - alpha));
    assert.ok(contrast(hex(token('grip')), surface) >= 3, `grip over ${behind}`);
  }
  assert.match(css, /\.sheet-grip\s*{[^}]*background:\s*var\(--grip\)/);
});
