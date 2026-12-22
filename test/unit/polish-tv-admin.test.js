import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = path => readFile(new URL('../../' + path, import.meta.url), 'utf8');
const rule = (css, selector) => css.match(new RegExp(`${selector.replace(/[.[\]()]/g, '\\$&')} \\{[^}]*\\}`))?.[0] ?? '';

test('AdminBuzz_LargeAmount_ReadsWithSeparatorsAndNeverBreaksMidNumber', async () => {
  const main = await source('src/admin/main.jsx');
  assert.match(main, /<Cell label="buzz" className="whitespace-nowrap[^"]*">[^\n]*number\.format\(account\.buzz\)/);
  // "1,284,000" in 14 px figures needs about 66 px; w-24 is 96 px, 32 of them the cell's padding.
  assert.match(main, /\['buzz', 'w-24 text-right'\]/);
});

test('AdminLists_OnAPhone_PutEveryRowsMenuTopRightAndItsButtonsBelowItsText', async () => {
  const main = await source('src/admin/main.jsx');
  assert.match(main, /const ACTIONS = '[^']*max-\[899px\]:absolute max-\[899px\]:top-1\.5 max-\[899px\]:right-0/);
  // A request's two buttons are a cell of their own under the address: a stacked row is a column.
  assert.match(main, /const ROW = '[^']*max-\[899px\]:flex max-\[899px\]:flex-col/);
});

test('AdminSignIn_LabelAndFieldSitCloserThanSections', async () => {
  const main = await source('src/admin/main.jsx');
  assert.match(main, /<div className="flex flex-col gap-2">\s*<Label htmlFor="token">/);
  assert.match(main, /<main className=\{cn\('[^']*flex-col gap-10/);
});

test('AdminFields_ClickedOrTypedIn_DrawNoRingButButtonsKeepTheKeyboardOne', async () => {
  assert.doesNotMatch(await source('src/admin/components/ui/input.jsx'), /focus(-visible)?:(ring|border)/);
  assert.match(await source('src/admin/components/ui/button.jsx'), /focus-visible:ring-/);
});

test('TvStill_ManyConnectedNames_EndInAnEllipsisNotAHalfCutLine', async () => {
  const css = await source('src/styles.css'), who = rule(css, '.tv-still-who');
  assert.match(who, /-webkit-line-clamp: 3/);
  assert.doesNotMatch(who, /max-height/);
});

test('TvHint_IsReadableAcrossARoom_AndFitsItsBar', async () => {
  const css = await source('src/styles.css'), hint = rule(css, '.tv-hint');
  // The bar is 5 vh high: a 2 vh line fits it with room; 1.6 vh was 11 px on a 720 p screen.
  assert.match(hint, /font-size: 2vh/);
  assert.match(css, /\.tv-screen \{[^}]*--bar: 5%/);
});

test('LoadingReload_OnTheBlackScreen_IsInkOnBlackNotTheMapsNavy', async () => {
  const css = await source('src/loading/screen.css');
  assert.match(css.match(/\.loading-reload \{[^}]*\}/)[0], /--control: rgba\(255, 255, 255, 0\.09\)/);
});
