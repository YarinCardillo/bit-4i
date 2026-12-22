import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { COLUMNS, DOTS, GREY, LILAC, ROWS, YELLOW, modeFor, fallOffset, mountWordmark, scheduleBuild, wordmarkSvg } from '../../src/brand/wordmark.js';
import { createResendSender } from '../../server/invite-mail.js';
import { office } from '../support/office.js';

const root = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

/** A host of the given width in a browser that only counts the frames asked for. */
function browser({ width, ratio = 2, isReduced = false }) {
  const frames = [], seen = [];
  const context = new Proxy({}, { get: (target, key) => target[key] ?? (() => {}), set: (target, key, value) => { target[key] = value; return true; } });
  Object.assign(globalThis, {
    devicePixelRatio: ratio,
    matchMedia: () => ({ matches: isReduced, addEventListener() {}, removeEventListener() {} }),
    ResizeObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { constructor(report) { seen.push(report); } observe() {} disconnect() {} },
    requestAnimationFrame: callback => frames.push(callback),
    cancelAnimationFrame: () => {},
    document: { hidden: false, addEventListener() {}, removeEventListener() {}, createElement: () => ({ style: {}, setAttribute() {}, getContext: () => context }) }
  });
  const host = { clientWidth: width, innerHTML: '', child: null, replaceChildren(child) { this.child = child; } };
  const show = isIntersecting => seen.forEach(report => report([{ isIntersecting }]));
  return { host, frames, show };
}

test('Wordmark_FixedDrawing_LightsAboutSixDotsInTenMostlyAtTheBottom', () => {
  const share = dots => dots.filter(dot => dot.isLit).length / dots.length;
  assert.equal(ROWS, 19);
  assert.ok(Math.abs(share(DOTS) - 0.6) < 0.06, `lit share ${share(DOTS)}`);
  assert.ok(share(DOTS.filter(dot => dot.y >= 13)) > share(DOTS.filter(dot => dot.y < 6)));
});

test('Wordmark_Words_AreYellowBitAndLilac4I', () => {
  const rightmost = ink => Math.max(...DOTS.filter(dot => dot.ink === ink).map(dot => dot.x));
  const leftmost = ink => Math.min(...DOTS.filter(dot => dot.ink === ink).map(dot => dot.x));
  assert.deepEqual([...new Set(DOTS.map(dot => dot.ink))].sort(), [LILAC, YELLOW].sort());
  assert.ok(rightmost(YELLOW) < leftmost(LILAC));
  assert.ok(rightmost(YELLOW) > COLUMNS / 2, 'BIT is three of the five capitals');
  const solid = wordmarkSvg();
  assert.deepEqual([...solid.matchAll(/stroke="(#\w+)"/g)].map(m => m[1]).sort(), [LILAC, YELLOW].sort());
  assert.ok(wordmarkSvg({ isDrawn: true }).includes(`stroke="${GREY}"`));
  assert.match(solid, /aria-hidden="true"/);
});

test('Wordmark_BelowFourDevicePixelsPerDot_IsSolidWithNoTimer', () => {
  assert.equal(modeFor(COLUMNS * 2 - 1, 2, false), 'solid');
  assert.equal(modeFor(COLUMNS * 2, 2, false), 'live');
  const { host, frames, show } = browser({ width: 70 });
  mountWordmark(host);
  show(true);
  assert.equal(host.innerHTML, wordmarkSvg());
  assert.equal(frames.length, 0);
});

test('Wordmark_ReducedMotion_IsTheFixedDrawingWithNoTimer', () => {
  const { host, frames, show } = browser({ width: 560, isReduced: true });
  mountWordmark(host);
  show(true);
  assert.equal(host.innerHTML, wordmarkSvg({ isDrawn: true }));
  assert.equal(frames.length, 0);
});

test('Wordmark_Large_MovesOnlyWhileOnScreen', () => {
  const { host, frames, show } = browser({ width: 560 });
  const stop = mountWordmark(host);
  assert.ok(host.child, 'a canvas takes the place of the still mark');
  assert.equal(frames.length, 0, 'not seen yet');
  show(true);
  assert.equal(frames.length, 1);
  frames[0](0);
  assert.equal(frames.length, 2);
  frames.length = 0;
  show(false);
  stop();
  assert.equal(frames.length, 0);
});

test('Wordmark_MailImage_IsTheLoginPageDrawingAtTwiceTheMailSize', async () => {
  const { markPng, MARK_CELL } = await import('../../scripts/mail-mark.mjs');
  assert.deepEqual(await readFile(new URL('public/mail-mark.png', root)), markPng(), 'public/mail-mark.png is current: run node scripts/mail-mark.mjs');
  const { default: upng } = await import('upng-js');
  const image = upng.decode(markPng());
  assert.deepEqual([image.width, image.height], [COLUMNS * MARK_CELL, ROWS * MARK_CELL]);
  const [pixels] = upng.toRGBA8(image).map(frame => new Uint8Array(frame));
  const at = ({ x, y }) => { const i = (Math.round((y + 0.5) * MARK_CELL) * image.width + Math.round((x + 0.5) * MARK_CELL)) * 4; return [...pixels.slice(i, i + 3)]; };
  const hex = ([r, g, b]) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  for (const dot of DOTS.filter((_, i) => i % 37 === 0)) assert.equal(hex(at(dot)), dot.isLit ? dot.ink : GREY);
});

test('Wordmark_Mail_CarriesTheMarkImageAndBothThemes', async () => {
  let html;
  const send = createResendSender({ RESEND_API_KEY: 'k', BIT4I_MAIL_FROM: 'a@b.test' }, async (url, init) => { html = JSON.parse(init.body).html; return { ok: true }; });
  await send({ to: 'x@y.test', link: 'https://g/invito/T' });
  assert.match(html, new RegExp(`<img src="https://g/mail-mark\\.png" width="240" [^>]*alt="${office.name}"`));
  assert.match(html, /<meta name="color-scheme" content="light dark">/);
  assert.match(html, /@media \(prefers-color-scheme: dark\)/);
  assert.match(html, /<body class="bg" bgcolor="#ffffff"/, 'a client that ignores the media query gets the light mail');
  assert.doesNotMatch(html, /<table [^>]*>(<tr>)?<td width="\d+" height="2"/, 'no dot cells');
});

test('Wordmark_ReadmeTitles_AreTheModulesOwnDrawing', async () => {
  assert.equal(await read('docs/assets/title-dark.svg'), `${wordmarkSvg({ isDrawn: true })}\n`.replace('style="display:block;width:100%;height:auto"', 'height="64"'));
  assert.equal(await read('docs/assets/title-light.svg'), `${wordmarkSvg({ isDrawn: true, background: '#000000' })}\n`.replace('style="display:block;width:100%;height:auto"', 'height="64"'));
});

test('Wordmark_Build_SpreadsEveryDotsEntryOverTheBuildTimeAndEndsWithIt', () => {
  const dots = DOTS.map(dot => ({ ...dot, greyAt: 0, start: 0, end: 0 }));
  let i = 0;
  scheduleBuild(dots, 2000, () => (i++ % dots.length) / dots.length); // evenly spaced, so the check does not depend on luck
  assert.ok(dots.every(dot => dot.greyAt >= 0 && dot.start >= dot.greyAt && dot.end <= 2000));
  assert.ok(dots.some(dot => dot.greyAt < 100) && dots.some(dot => dot.end > 1900), 'it starts at once and ends at the build time');
  const builtBy = ms => dots.filter(dot => dot.end <= ms).length / dots.length;
  // A dot's fall and lighting take time, so fewer than half are done at half the time, and more than a quarter.
  assert.ok(builtBy(1000) > 0.25 && builtBy(1000) < 0.5, `built at half the time: ${builtBy(1000)}`);
});

test('Wordmark_Build_LitDotsLightAfterTheirGreyGrowsIn', () => {
  const dots = DOTS.map(dot => ({ ...dot, greyAt: 0, start: 0, end: 0 }));
  scheduleBuild(dots, 2000, () => 0.5);
  assert.ok(dots.filter(dot => dot.isLit).every(dot => dot.start > dot.greyAt));
});

test('Wordmark_Build_DotFallsFromAboveAndLandsOnItsCellAtItsEndTime', () => {
  const dots = DOTS.map(dot => ({ ...dot, greyAt: 0, start: 0, end: 0 }));
  scheduleBuild(dots, 2000, () => 0.5);
  for (const dot of dots) {
    const fallMs = dot.isLit ? dot.start - dot.greyAt : dot.end - dot.greyAt;
    assert.ok(fallOffset(dot, dot.greyAt) < 0, 'it starts above its cell');
    const mid = fallOffset(dot, dot.greyAt + fallMs / 2);
    assert.ok(mid < 0 && mid > fallOffset(dot, dot.greyAt), 'it comes down');
    assert.equal(fallOffset(dot, dot.greyAt + fallMs), 0, 'it is on its cell when it lands');
    assert.equal(fallOffset(dot, dot.end), 0);
  }
});
